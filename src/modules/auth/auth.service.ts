import crypto from "crypto";
import type { ClientSession } from "mongoose";
import { env } from "../../config/env";
import { withTransaction } from "../../config/database";
import {
  buildActivationConfirmationEmail,
  buildPasswordResetEmail,
  buildVerificationEmail,
  sendTransactionalEmail,
} from "../../config/email";
import {
  COUNTRY_TO_DEFAULT_PATHWAY,
  UAE_AUTHORITY_EXAMS,
  type AuthorityCode,
  type DestinationCountryCode,
} from "../../constants/destinations";
import { PRIVILEGED_ADMIN_ROLES } from "../../constants/roles";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { getNextStudentId } from "../../database/models/counter.model";
import { LeadModel } from "../../database/models/lead.model";
import { PasswordResetTokenModel } from "../../database/models/passwordResetToken.model";
import { SessionModel } from "../../database/models/session.model";
import {
  composeResidentialAddress,
  StudentProfileModel,
  type IStudentProfile,
} from "../../database/models/studentProfile.model";
import { UserModel, type IUser } from "../../database/models/user.model";
import { VerificationTokenModel } from "../../database/models/verificationToken.model";
import { resolvePermissionsForRoles } from "../../middleware/auth";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "../../utils/appError";
import { logger } from "../../utils/logger";
import { decryptText, encryptText } from "../../utils/crypto";
import { hashPassword, verifyPassword } from "../../utils/password";
import {
  generateOpaqueToken,
  parseDurationToMs,
  sha256Hex,
  signAccessToken,
  signMfaChallengeToken,
  verifyMfaChallengeToken,
} from "../../utils/tokens";
import {
  generateRecoveryCodes,
  generateTotpEnrollment,
  verifyTotpCode,
} from "../../utils/totp";
import type { RegisterStudentInput } from "./auth.validation";

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export interface RequestMeta {
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
}

function resolveDestinationAssignment(input: RegisterStudentInput): {
  targetCountryCode: DestinationCountryCode | null;
  targetAuthorityCode: AuthorityCode | null;
  targetExamCode: string | null;
} {
  if (input.destinationDecision === "not_decided" || !input.targetCountryCode) {
    return {
      targetCountryCode: null,
      targetAuthorityCode: null,
      targetExamCode: null,
    };
  }

  const country = input.targetCountryCode;
  if (country === "AE") {
    const auth = input.targetAuthorityCode ?? null;
    return {
      targetCountryCode: "AE",
      targetAuthorityCode: auth,
      targetExamCode: auth ? UAE_AUTHORITY_EXAMS[auth] : null,
    };
  }

  const mapping = COUNTRY_TO_DEFAULT_PATHWAY[country];
  return {
    targetCountryCode: country,
    targetAuthorityCode: mapping.authorityCode,
    targetExamCode: mapping.examCode,
  };
}

function sanitizeUserResponse(user: IUser) {
  return {
    id: String(user._id),
    email: user.email,
    accountType: user.accountType,
    roleKeys: user.roleKeys,
    emailVerified: user.emailVerified,
    status: user.status,
    mfaEnabled: user.mfaEnabled,
    mfaRequired: user.mfaRequired,
    lastLoginAt: user.lastLoginAt,
  };
}

function sanitizeStudentProfileResponse(profile: IStudentProfile) {
  return {
    id: String(profile._id),
    studentId: profile.studentId,
    fullName: profile.fullName,
    age: profile.age,
    gender: profile.gender,
    residentialAddress: profile.residentialAddress,
    addressLine1: profile.addressLine1 ?? null,
    streetAddress: profile.streetAddress ?? null,
    city: profile.city ?? null,
    state: profile.state ?? null,
    pinCode: profile.pinCode ?? null,
    residentialCountry: profile.residentialCountry,
    phoneCountryCode: profile.phoneCountryCode,
    phoneNumber: profile.phoneNumber,
    avatarDataUrl: profile.avatarDataUrl,
    destinationDecision: profile.destinationDecision,
    targetCountryCode: profile.targetCountryCode,
    targetAuthorityCode: profile.targetAuthorityCode,
    targetExamCode: profile.targetExamCode,
    qrVerificationCode: profile.qrVerificationCode,
    firstLoginCompleted: profile.firstLoginCompleted,
    memberSince: profile.createdAt,
  };
}

async function createVerificationTokenForUser(
  userId: string,
  session?: ClientSession | null
): Promise<string> {
  await VerificationTokenModel.updateMany(
    { userId, usedAt: null },
    { $set: { usedAt: new Date() } },
    session ? { session } : undefined
  );

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + env.EMAIL_VERIFICATION_TOKEN_EXPIRY * 1000);

  await VerificationTokenModel.create(
    [
      {
        userId,
        tokenHash,
        expiresAt,
      },
    ],
    session ? { session } : undefined
  );

  return rawToken;
}

async function issueAuthSession(
  user: IUser,
  meta: RequestMeta,
  existingFamilyId?: string
) {
  const rawRefreshToken = generateOpaqueToken(48);
  const refreshTokenHash = sha256Hex(rawRefreshToken);
  const tokenFamilyId = existingFamilyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + parseDurationToMs(env.REFRESH_TOKEN_EXPIRY));

  await SessionModel.create({
    userId: user._id,
    tokenFamilyId,
    refreshTokenHash,
    userAgent: (meta.userAgent || "unknown").slice(0, 300),
    ipAddress: (meta.ipAddress || "unknown").slice(0, 64),
    expiresAt,
  });

  const accessToken = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: user.accountType,
    roleKeys: user.roleKeys,
  });

  const permissions = await resolvePermissionsForRoles(user.roleKeys);
  let studentProfile: ReturnType<typeof sanitizeStudentProfileResponse> | null = null;
  let adminProfile: Record<string, unknown> | null = null;
  let redirectTo = "/student/";

  if (user.accountType === "student") {
    const sp = await StudentProfileModel.findOne({ userId: user._id });
    if (sp) {
      studentProfile = sanitizeStudentProfileResponse(sp);
      if (!sp.firstLoginCompleted) {
        redirectTo = "/student/profile/";
        await StudentProfileModel.updateOne(
          { _id: sp._id },
          { $set: { firstLoginCompleted: true } }
        );
      }
    }
  } else {
    redirectTo = "/admin/";
    const ap = await AdminProfileModel.findOne({ userId: user._id }).lean();
    if (ap) {
      adminProfile = {
        id: String(ap._id),
        fullName: ap.fullName,
        department: ap.department,
        designation: ap.designation,
        assignedCountryCodes: ap.assignedCountryCodes,
      };
    }
  }

  return {
    accessToken,
    rawRefreshToken,
    user: sanitizeUserResponse(user),
    studentProfile,
    adminProfile,
    permissions,
    redirectTo,
  };
}

export async function registerStudent(
  input: RegisterStudentInput,
  meta: RequestMeta
) {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await UserModel.findOne({ email: normalizedEmail }).lean();
  if (existing) {
    throw ConflictError(
      "EMAIL_ALREADY_EXISTS",
      "An account with this email address already exists. Please sign in or verify your email."
    );
  }

  const passwordHash = await hashPassword(input.password);
  const destination = resolveDestinationAssignment(input);
  const studentId = await getNextStudentId();
  const qrVerificationCode = `PSV-${generateOpaqueToken(12).toUpperCase()}`;
  const now = new Date();

  const hasStructuredAddress = Boolean(
    input.addressLine1 ||
      input.streetAddress ||
      input.city ||
      input.state ||
      input.pinCode
  );
  const resolvedResidentialAddress = hasStructuredAddress
    ? composeResidentialAddress({
        addressLine1: input.addressLine1,
        streetAddress: input.streetAddress,
        city: input.city,
        state: input.state,
        pinCode: input.pinCode,
        fallback: input.residentialAddress,
      })
    : (input.residentialAddress ?? "").trim();

  const { user, rawVerificationToken } = await withTransaction(async (session) => {
    const [createdUser] = await UserModel.create(
      [
        {
          email: normalizedEmail,
          passwordHash,
          accountType: "student",
          roleKeys: ["student"],
          emailVerified: false,
          status: "pending_verification",
          mfaRequired: false,
          mfaEnabled: false,
        },
      ],
      session ? { session } : undefined
    );

    await StudentProfileModel.create(
      [
        {
          userId: createdUser._id,
          studentId,
          fullName: input.fullName,
          age: input.age,
          gender: input.gender,
          residentialAddress: resolvedResidentialAddress,
          addressLine1: input.addressLine1?.trim() || null,
          streetAddress: input.streetAddress?.trim() || null,
          city: input.city?.trim() || null,
          state: input.state?.trim() || null,
          pinCode: input.pinCode?.trim() || null,
          residentialCountry: input.residentialCountry,
          phoneCountryCode: input.phoneCountryCode,
          phoneNumber: input.phoneNumber.replace(/\s+/g, " ").trim(),
          avatarDataUrl: input.avatarDataUrl || null,
          destinationDecision: input.destinationDecision,
          targetCountryCode: destination.targetCountryCode,
          targetAuthorityCode: destination.targetAuthorityCode,
          targetExamCode: destination.targetExamCode,
          qrVerificationCode,
          termsAcceptedAt: now,
          privacyAcceptedAt: now,
          marketingConsent: Boolean(input.marketingConsent),
          registrationAttribution: input.registrationAttribution
            ? {
                source: input.registrationAttribution.source ?? "Website",
                campaign:
                  input.registrationAttribution.campaign ?? "Free Student Registration",
                component: input.registrationAttribution.component ?? null,
                originatingPage: input.registrationAttribution.originatingPage ?? null,
                careerInterest: input.registrationAttribution.careerInterest ?? null,
                utmSource: input.registrationAttribution.utmSource ?? null,
                utmMedium: input.registrationAttribution.utmMedium ?? null,
                utmCampaign: input.registrationAttribution.utmCampaign ?? null,
                referrer: input.registrationAttribution.referrer ?? null,
                deviceType: input.registrationAttribution.deviceType ?? null,
              }
            : null,
          firstLoginCompleted: false,
        },
      ],
      session ? { session } : undefined
    );

    const token = await createVerificationTokenForUser(
      String(createdUser._id),
      session
    );

    await recordAuditLog(
      {
        actorUserId: createdUser._id,
        actorAccountType: "student",
        action: "STUDENT_REGISTERED",
        resourceType: "student",
        resourceId: studentId,
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        metadata: {
          destinationDecision: input.destinationDecision,
          targetCountryCode: destination.targetCountryCode,
          targetAuthorityCode: destination.targetAuthorityCode,
        },
      },
      session
    );

    return { user: createdUser, rawVerificationToken: token };
  });

  const verificationUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/verify-email/?token=${encodeURIComponent(rawVerificationToken)}`;

  const normalizedPhoneDigits = `${input.phoneCountryCode || ""}${input.phoneNumber || ""}`.replace(
    /[^\d+]/g,
    ""
  );
  try {
    const phoneOrEmailFilter = normalizedPhoneDigits
      ? {
          status: { $ne: "Archived" },
          linkedStudentUserId: null,
          $or: [{ email: user.email.toLowerCase() }, { normalizedPhone: normalizedPhoneDigits }],
        }
      : {
          email: user.email.toLowerCase(),
          linkedStudentUserId: null,
        };

    await LeadModel.updateMany(phoneOrEmailFilter, [
      {
        $set: {
          linkedStudentUserId: user._id,
          linkedStudentId: studentId,
          registrationStatus: "registered_unverified",
          registeredAt: now,
          pipelineStatus: {
            $cond: [{ $eq: ["$status", "Converted"] }, "$pipelineStatus", "Student Registered"],
          },
          stageHistory: {
            $concatArrays: [
              { $ifNull: ["$stageHistory", []] },
              [
                {
                  fromStage: "$pipelineStatus",
                  toStage: "Student Registered",
                  changedByUserId: null,
                  changedByName: "Student Registration",
                  reason: `Auto-linked on free registration (${studentId})`,
                  changedAt: now,
                },
              ],
            ],
          },
        },
      },
    ]);
  } catch {
    // Non-blocking: lead linkage never impedes free registration
  }

  await sendTransactionalEmail(
    buildVerificationEmail({
      to: user.email,
      fullName: input.fullName,
      studentId,
      verificationUrl,
      token: rawVerificationToken,
    })
  );

  return {
    studentId,
    email: user.email,
    destinationDecision: input.destinationDecision,
    targetCountryCode: destination.targetCountryCode,
    targetAuthorityCode: destination.targetAuthorityCode,
    verificationRequired: true,
    message:
      "Registration successful. Please verify your email address using the link sent to your inbox to activate your PhysioSphere Student ID.",
  };
}

export async function verifyStudentEmail(rawToken: string, meta: RequestMeta) {
  const tokenHash = sha256Hex(rawToken.trim());
  const tokenDoc = await VerificationTokenModel.findOne({ tokenHash });

  if (!tokenDoc) {
    throw BadRequestError(
      "VERIFICATION_TOKEN_INVALID",
      "This verification link is invalid or has already expired."
    );
  }

  if (tokenDoc.usedAt) {
    throw BadRequestError(
      "VERIFICATION_TOKEN_USED",
      "This verification link has already been used."
    );
  }

  if (tokenDoc.expiresAt.getTime() < Date.now()) {
    throw BadRequestError(
      "VERIFICATION_TOKEN_EXPIRED",
      "This verification link has expired. Please request a new verification email."
    );
  }

  const user = await UserModel.findById(tokenDoc.userId);
  if (!user) {
    throw NotFoundError("ACCOUNT_NOT_FOUND", "Associated user account not found.");
  }

  const profile = await StudentProfileModel.findOne({ userId: user._id }).lean();
  const studentId = profile?.studentId ?? "";

  await withTransaction(async (session) => {
    const claimed = await VerificationTokenModel.findOneAndUpdate(
      { _id: tokenDoc._id, usedAt: null },
      { $set: { usedAt: new Date() } },
      { new: true, ...(session ? { session } : {}) }
    );

    if (!claimed) {
      throw BadRequestError(
        "VERIFICATION_TOKEN_USED",
        "This verification link has already been used."
      );
    }

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          emailVerified: true,
          emailVerifiedAt: new Date(),
          status: user.status === "suspended" ? "suspended" : "active",
        },
      },
      session ? { session } : undefined
    );

    await recordAuditLog(
      {
        actorUserId: user._id,
        actorAccountType: user.accountType,
        action: "EMAIL_VERIFIED",
        resourceType: "user",
        resourceId: String(user._id),
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        metadata: { studentId },
      },
      session
    );
  });

  try {
    await LeadModel.updateMany(
      {
        $or: [{ linkedStudentUserId: user._id }, { email: user.email.toLowerCase() }],
      },
      {
        $set: {
          linkedStudentUserId: user._id,
          ...(studentId ? { linkedStudentId: studentId } : {}),
          registrationStatus: "registered_verified",
          emailVerifiedStatus: "verified",
        },
      }
    );
  } catch {
    // Non-blocking
  }

  if (profile) {
    const loginUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/login/`;
    try {
      await sendTransactionalEmail(
        buildActivationConfirmationEmail({
          to: user.email,
          fullName: profile.fullName,
          studentId: profile.studentId,
          loginUrl,
        })
      );
    } catch (err) {
      logger.warn(
        { err, userId: String(user._id), provider: env.EMAIL_PROVIDER },
        "Failed to deliver activation confirmation email after verification"
      );
    }
  }

  return {
    verified: true,
    studentId,
    redirectTo: "/login/",
    message:
      "Congratulations! Your email address has been verified and your PhysioSphere Student ID is now active.",
  };
}

export async function resendVerificationEmail(email: string, meta: RequestMeta) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail });

  if (!user || user.emailVerified || user.accountType !== "student") {
    return {
      sent: true,
      message:
        "If an unverified account exists for this email address, a new verification link has been sent.",
    };
  }

  const profile = await StudentProfileModel.findOne({ userId: user._id }).lean();
  if (!profile) {
    return {
      sent: true,
      message:
        "If an unverified account exists for this email address, a new verification link has been sent.",
    };
  }

  const rawToken = await createVerificationTokenForUser(String(user._id));
  const verificationUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/verify-email/?token=${encodeURIComponent(rawToken)}`;

  try {
    await sendTransactionalEmail(
      buildVerificationEmail({
        to: user.email,
        fullName: profile.fullName,
        studentId: profile.studentId,
        verificationUrl,
        token: rawToken,
      })
    );
  } catch (err) {
    logger.error(
      { err, userId: String(user._id), provider: env.EMAIL_PROVIDER },
      "Failed to deliver verification email"
    );
    throw ServiceUnavailableError(
      "EMAIL_DELIVERY_FAILED",
      "We could not deliver the verification email right now. Please try again in a few minutes or contact PhysioSphere support."
    );
  }

  await recordAuditLog({
    actorUserId: user._id,
    actorAccountType: "student",
    action: "VERIFICATION_RESENT",
    resourceType: "user",
    resourceId: String(user._id),
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  return {
    sent: true,
    message:
      "If an unverified account exists for this email address, a new verification link has been sent.",
  };
}

export async function loginUser(
  input: { email: string; password: string },
  meta: RequestMeta
) {
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail }).select(
    "+passwordHash +mfaSecretEncrypted"
  );

  if (!user) {
    throw UnauthorizedError("INVALID_CREDENTIALS", "Invalid email address or password.");
  }

  if (user.status === "suspended") {
    throw ForbiddenError(
      "ACCOUNT_SUSPENDED",
      "Your account has been suspended. Please contact PhysioSphere support."
    );
  }

  if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
    throw ForbiddenError(
      "ACCOUNT_LOCKED",
      "Too many failed sign-in attempts. Please try again in 15 minutes or reset your password."
    );
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    const attempts = user.failedLoginAttempts + 1;
    const lockUntil =
      attempts >= MAX_FAILED_LOGIN_ATTEMPTS
        ? new Date(Date.now() + LOCK_DURATION_MS)
        : null;

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          failedLoginAttempts: attempts,
          ...(lockUntil ? { lockUntil } : {}),
        },
      }
    );

    await recordAuditLog({
      actorUserId: user._id,
      actorAccountType: user.accountType,
      action: lockUntil ? "LOGIN_LOCKED" : "LOGIN_FAILED",
      resourceType: "user",
      resourceId: String(user._id),
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      metadata: { attempts },
    });

    if (lockUntil) {
      throw ForbiddenError(
        "ACCOUNT_LOCKED",
        "Account temporarily locked due to repeated failed sign-in attempts."
      );
    }

    throw UnauthorizedError("INVALID_CREDENTIALS", "Invalid email address or password.");
  }

  if (!user.emailVerified || user.status === "pending_verification") {
    throw ForbiddenError(
      "EMAIL_NOT_VERIFIED",
      "Please verify your email address before signing in."
    );
  }

  await UserModel.updateOne(
    { _id: user._id },
    {
      $set: {
        failedLoginAttempts: 0,
        lockUntil: null,
      },
    }
  );

  const requiresMfa =
    user.accountType === "admin" &&
    (user.mfaRequired ||
      user.roleKeys.some((r) => PRIVILEGED_ADMIN_ROLES.has(r)));

  if (requiresMfa) {
    const mfaToken = signMfaChallengeToken({
      sub: String(user._id),
      email: user.email,
    });

    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      return {
        mfaSetupRequired: true,
        mfaRequired: true,
        mfaToken,
        message: "Multi-factor authentication setup is mandatory for administrator accounts.",
      };
    }

    return {
      mfaSetupRequired: false,
      mfaRequired: true,
      mfaToken,
      message: "Enter the 6-digit code from your authenticator app to complete sign-in.",
    };
  }

  user.lastLoginAt = new Date();
  await UserModel.updateOne(
    { _id: user._id },
    { $set: { lastLoginAt: user.lastLoginAt } }
  );

  const sessionData = await issueAuthSession(user, meta);

  await recordAuditLog({
    actorUserId: user._id,
    actorAccountType: user.accountType,
    action: "LOGIN_SUCCESS",
    resourceType: "session",
    resourceId: String(user._id),
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  return {
    mfaRequired: false,
    mfaSetupRequired: false,
    ...sessionData,
  };
}

async function resolveMfaUser(params: {
  mfaToken?: string;
  authenticatedUserId?: string;
}) {
  let userId = params.authenticatedUserId;
  if (params.mfaToken) {
    try {
      const payload = verifyMfaChallengeToken(params.mfaToken);
      userId = payload.sub;
    } catch {
      throw UnauthorizedError("MFA_TOKEN_INVALID", "MFA session has expired. Please sign in again.");
    }
  }
  if (!userId) {
    throw UnauthorizedError("AUTH_REQUIRED", "Authentication or MFA challenge token is required.");
  }

  const user = await UserModel.findById(userId).select(
    "+mfaSecretEncrypted +mfaRecoveryCodesHash"
  );
  if (!user) {
    throw NotFoundError("ACCOUNT_NOT_FOUND", "User account not found.");
  }
  return user;
}

export async function initiateMfaSetup(params: {
  mfaToken?: string;
  authenticatedUserId?: string;
}) {
  const user = await resolveMfaUser(params);
  const enrollment = await generateTotpEnrollment(user.email);

  await UserModel.updateOne(
    { _id: user._id },
    { $set: { mfaSecretEncrypted: encryptText(enrollment.secretBase32) } }
  );

  return {
    otpauthUri: enrollment.otpauthUri,
    qrDataUrl: enrollment.qrDataUrl,
    secretManual: enrollment.secretBase32,
  };
}

export async function verifyAndEnableMfaSetup(
  params: {
    mfaToken?: string;
    authenticatedUserId?: string;
    code: string;
  },
  meta: RequestMeta
) {
  const user = await resolveMfaUser(params);
  if (!user.mfaSecretEncrypted) {
    throw BadRequestError("MFA_NOT_INITIATED", "Please initiate MFA setup first.");
  }

  const secretBase32 = decryptText(user.mfaSecretEncrypted);
  const valid = verifyTotpCode(secretBase32, params.code);
  if (!valid) {
    throw UnauthorizedError("MFA_CODE_INVALID", "Invalid 6-digit authenticator code.");
  }

  const recoveryCodes = generateRecoveryCodes(8);
  const recoveryHashes = recoveryCodes.map((c) => sha256Hex(c));

  user.mfaEnabled = true;
  user.mfaRequired = true;
  user.lastLoginAt = new Date();
  await UserModel.updateOne(
    { _id: user._id },
    {
      $set: {
        mfaEnabled: true,
        mfaRequired: true,
        mfaRecoveryCodesHash: recoveryHashes,
        lastLoginAt: user.lastLoginAt,
      },
    }
  );

  await recordAuditLog({
    actorUserId: user._id,
    actorAccountType: user.accountType,
    action: "MFA_ENABLED",
    resourceType: "user",
    resourceId: String(user._id),
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  if (params.mfaToken) {
    const sessionData = await issueAuthSession(user, meta);
    return {
      mfaEnabled: true,
      recoveryCodes,
      ...sessionData,
    };
  }

  return {
    mfaEnabled: true,
    recoveryCodes,
  };
}

export async function verifyMfaLogin(
  params: { mfaToken: string; code: string },
  meta: RequestMeta
) {
  const user = await resolveMfaUser({ mfaToken: params.mfaToken });
  if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
    throw BadRequestError("MFA_NOT_ENABLED", "MFA is not enabled for this account.");
  }

  const secretBase32 = decryptText(user.mfaSecretEncrypted);
  const normalizedCode = params.code.trim().toUpperCase();
  let verified = verifyTotpCode(secretBase32, normalizedCode);

  if (!verified) {
    const candidateHash = sha256Hex(normalizedCode);
    const matchIdx = user.mfaRecoveryCodesHash.indexOf(candidateHash);
    if (matchIdx !== -1) {
      verified = true;
      const remaining = [...user.mfaRecoveryCodesHash];
      remaining.splice(matchIdx, 1);
      await UserModel.updateOne(
        { _id: user._id },
        { $set: { mfaRecoveryCodesHash: remaining } }
      );
    }
  }

  if (!verified) {
    await recordAuditLog({
      actorUserId: user._id,
      actorAccountType: user.accountType,
      action: "MFA_LOGIN_FAILED",
      resourceType: "user",
      resourceId: String(user._id),
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    });
    throw UnauthorizedError("MFA_CODE_INVALID", "Invalid authenticator or recovery code.");
  }

  user.lastLoginAt = new Date();
  await UserModel.updateOne(
    { _id: user._id },
    { $set: { lastLoginAt: user.lastLoginAt } }
  );

  const sessionData = await issueAuthSession(user, meta);

  await recordAuditLog({
    actorUserId: user._id,
    actorAccountType: user.accountType,
    action: "MFA_LOGIN_SUCCESS",
    resourceType: "session",
    resourceId: String(user._id),
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  return sessionData;
}

export async function rotateRefreshToken(rawRefreshToken: string, meta: RequestMeta) {
  if (!rawRefreshToken) {
    throw UnauthorizedError("REFRESH_TOKEN_MISSING", "Refresh session token is missing.");
  }

  const tokenHash = sha256Hex(rawRefreshToken);
  const existingSession = await SessionModel.findOne({ refreshTokenHash: tokenHash });

  if (!existingSession) {
    throw UnauthorizedError("REFRESH_TOKEN_INVALID", "Invalid refresh session.");
  }

  // Refresh token reuse detection: revoke the entire token family immediately
  if (existingSession.revokedAt) {
    await SessionModel.updateMany(
      { tokenFamilyId: existingSession.tokenFamilyId, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revokedReason: "security_reuse_detected",
        },
      }
    );

    await recordAuditLog({
      actorUserId: existingSession.userId,
      actorAccountType: "system",
      action: "SECURITY_REFRESH_TOKEN_REUSE",
      resourceType: "session_family",
      resourceId: existingSession.tokenFamilyId,
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
    });

    throw UnauthorizedError(
      "REFRESH_TOKEN_REUSED",
      "Security warning: refresh token reuse detected. All sessions in this family have been revoked."
    );
  }

  if (existingSession.expiresAt.getTime() < Date.now()) {
    throw UnauthorizedError("REFRESH_TOKEN_EXPIRED", "Session has expired. Please sign in again.");
  }

  const user = await UserModel.findById(existingSession.userId);
  if (!user || user.status === "suspended" || !user.emailVerified) {
    throw UnauthorizedError("SESSION_USER_INACTIVE", "Account is inactive or suspended.");
  }

  const claimed = await SessionModel.findOneAndUpdate(
    { _id: existingSession._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: "rotated" } },
    { new: true }
  );

  if (!claimed) {
    throw UnauthorizedError("REFRESH_TOKEN_REUSED", "Session token was already rotated.");
  }

  return issueAuthSession(user, meta, existingSession.tokenFamilyId);
}

export async function logoutCurrentSession(rawRefreshToken?: string, meta?: RequestMeta) {
  if (!rawRefreshToken) {
    return { loggedOut: true };
  }
  const tokenHash = sha256Hex(rawRefreshToken);
  const session = await SessionModel.findOneAndUpdate(
    { refreshTokenHash: tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: "user_logout" } }
  );

  if (session) {
    await recordAuditLog({
      actorUserId: session.userId,
      actorAccountType: "system",
      action: "LOGOUT",
      resourceType: "session",
      resourceId: String(session._id),
      requestId: meta?.requestId,
      ipAddress: meta?.ipAddress,
    });
  }

  return { loggedOut: true };
}

export async function revokeAllUserSessions(userId: string, reason: string, meta?: RequestMeta) {
  await SessionModel.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } }
  );

  await recordAuditLog({
    actorUserId: userId,
    actorAccountType: "system",
    action: "SESSIONS_REVOKED_ALL",
    resourceType: "user",
    resourceId: userId,
    requestId: meta?.requestId,
    ipAddress: meta?.ipAddress,
    metadata: { reason },
  });

  return { revokedAll: true };
}

export async function listUserSessions(userId: string) {
  const sessions = await SessionModel.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .select("_id userAgent ipAddress createdAt expiresAt")
    .lean();

  return sessions.map((s) => ({
    id: String(s._id),
    userAgent: s.userAgent,
    ipAddress: s.ipAddress,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
  }));
}

export async function revokeSpecificSession(userId: string, sessionId: string) {
  const updated = await SessionModel.findOneAndUpdate(
    { _id: sessionId, userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: "user_revoked" } }
  );

  if (!updated) {
    throw NotFoundError("SESSION_NOT_FOUND", "Active session not found.");
  }
  return { revoked: true };
}

export async function requestPasswordReset(email: string, meta: RequestMeta) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail });

  if (!user || user.status === "suspended") {
    return {
      sent: true,
      message:
        "If an active account exists for this email address, a password reset link has been sent.",
    };
  }

  await PasswordResetTokenModel.updateMany(
    { userId: user._id, usedAt: null },
    { $set: { usedAt: new Date() } }
  );

  const rawToken = generateOpaqueToken(32);
  await PasswordResetTokenModel.create({
    userId: user._id,
    tokenHash: sha256Hex(rawToken),
    expiresAt: new Date(Date.now() + env.PASSWORD_RESET_TOKEN_EXPIRY * 1000),
  });

  const resetUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/reset-password/?token=${encodeURIComponent(rawToken)}`;
  try {
    await sendTransactionalEmail(
      buildPasswordResetEmail({
        to: user.email,
        resetUrl,
        token: rawToken,
      })
    );
  } catch (err) {
    logger.error(
      { err, userId: String(user._id), provider: env.EMAIL_PROVIDER },
      "Failed to deliver password reset email"
    );
    throw ServiceUnavailableError(
      "EMAIL_DELIVERY_FAILED",
      "We could not deliver the password reset email right now. Please try again in a few minutes or contact PhysioSphere support."
    );
  }

  await recordAuditLog({
    actorUserId: user._id,
    actorAccountType: user.accountType,
    action: "PASSWORD_RESET_REQUESTED",
    resourceType: "user",
    resourceId: String(user._id),
    requestId: meta.requestId,
    ipAddress: meta.ipAddress,
  });

  return {
    sent: true,
    message:
      "If an active account exists for this email address, a password reset link has been sent.",
  };
}

export async function resetPasswordWithToken(
  params: { token: string; password: string },
  meta: RequestMeta
) {
  const tokenHash = sha256Hex(params.token.trim());
  const tokenDoc = await PasswordResetTokenModel.findOne({ tokenHash });

  if (!tokenDoc) {
    throw BadRequestError("RESET_TOKEN_INVALID", "Password reset link is invalid.");
  }
  if (tokenDoc.usedAt) {
    throw BadRequestError("RESET_TOKEN_USED", "This password reset link has already been used.");
  }
  if (tokenDoc.expiresAt.getTime() < Date.now()) {
    throw BadRequestError("RESET_TOKEN_EXPIRED", "This password reset link has expired.");
  }

  const passwordHash = await hashPassword(params.password);

  await withTransaction(async (session) => {
    const claimed = await PasswordResetTokenModel.findOneAndUpdate(
      { _id: tokenDoc._id, usedAt: null },
      { $set: { usedAt: new Date() } },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!claimed) {
      throw BadRequestError("RESET_TOKEN_USED", "This password reset link has already been used.");
    }

    await UserModel.updateOne(
      { _id: tokenDoc.userId },
      {
        $set: {
          passwordHash,
          failedLoginAttempts: 0,
          lockUntil: null,
        },
      },
      session ? { session } : undefined
    );

    await SessionModel.updateMany(
      { userId: tokenDoc.userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "password_reset" } },
      session ? { session } : undefined
    );

    await recordAuditLog(
      {
        actorUserId: tokenDoc.userId,
        actorAccountType: "system",
        action: "PASSWORD_RESET_COMPLETED",
        resourceType: "user",
        resourceId: String(tokenDoc.userId),
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
      },
      session
    );
  });

  return {
    reset: true,
    message: "Your password has been updated and all active sessions have been signed out.",
  };
}

export async function getAuthenticatedProfile(userId: string) {
  const user = await UserModel.findById(userId);
  if (!user) {
    throw NotFoundError("ACCOUNT_NOT_FOUND", "User not found.");
  }

  const permissions = await resolvePermissionsForRoles(user.roleKeys);
  let studentProfile = null;
  let adminProfile = null;

  if (user.accountType === "student") {
    const sp = await StudentProfileModel.findOne({ userId: user._id });
    if (sp) studentProfile = sanitizeStudentProfileResponse(sp);
  } else {
    const ap = await AdminProfileModel.findOne({ userId: user._id }).lean();
    if (ap) {
      adminProfile = {
        id: String(ap._id),
        fullName: ap.fullName,
        department: ap.department,
        designation: ap.designation,
        assignedCountryCodes: ap.assignedCountryCodes,
      };
    }
  }

  return {
    user: sanitizeUserResponse(user),
    studentProfile,
    adminProfile,
    permissions,
  };
}
