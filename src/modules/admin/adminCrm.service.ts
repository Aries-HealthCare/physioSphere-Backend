import mongoose from "mongoose";
import { checkDatabasePing, withTransaction } from "../../config/database";
import {
  buildGenericTransactionalEmail,
  buildVerificationEmail,
  getEmailDiagnostics,
  sendTransactionalEmail,
} from "../../config/email";
import { env } from "../../config/env";
import {
  COUNTRY_TO_DEFAULT_PATHWAY,
  UAE_AUTHORITIES,
  UAE_AUTHORITY_EXAMS,
  type AuthorityCode,
  type DestinationCountryCode,
  type UaeAuthorityCode,
} from "../../constants/destinations";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AuditLogModel, recordAuditLog } from "../../database/models/auditLog.model";
import { isGoogleCalendarConfigured } from "../../services/googleCalendar.service";
import { isWhatsAppConfigured } from "../../services/whatsapp.service";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { getNextStudentId } from "../../database/models/counter.model";
import { ExaminationModel } from "../../database/models/examination.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import {
  InterventionTaskModel,
  type InterventionPriority,
  type InterventionStatus,
} from "../../database/models/interventionTask.model";
import { LeadModel } from "../../database/models/lead.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { NotificationModel } from "../../database/models/notification.model";
import { OrderModel } from "../../database/models/order.model";
import { PackageItemModel } from "../../database/models/packageItem.model";
import { PasswordResetTokenModel } from "../../database/models/passwordResetToken.model";
import { PathwayTemplateModel } from "../../database/models/pathwayTemplate.model";
import { RoleModel } from "../../database/models/role.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentPathwayModel } from "../../database/models/studentPathway.model";
import {
  composeResidentialAddress,
  StudentProfileModel,
  type DestinationDecision,
  type GenderOption,
  type IStudentAcademicProfile,
  type VerificationStatusValue,
} from "../../database/models/studentProfile.model";
import {
  type ISegmentRule,
} from "../../database/models/studentSegment.model";
import { StudentTagModel } from "../../database/models/studentTag.model";
import { StudyPlanModel } from "../../database/models/studyPlan.model";
import { UserModel } from "../../database/models/user.model";
import { VerificationTokenModel } from "../../database/models/verificationToken.model";
import { hasPermission } from "../../middleware/rbac";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from "../../utils/appError";
import { hashPassword } from "../../utils/password";
import { generateOpaqueToken, sha256Hex } from "../../utils/tokens";
import { instantiateStudentPathway } from "../pathways/pathways.service";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slugifyTag(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
}

export async function assertNotLastActiveSuperAdmin(targetUserId: string): Promise<void> {
  const activeSupers = await UserModel.countDocuments({
    accountType: "admin",
    roleKeys: "super_admin",
    status: "active",
    isHiddenOwner: { $ne: true },
    _id: { $ne: new mongoose.Types.ObjectId(targetUserId) },
  });

  if (activeSupers === 0) {
    throw ConflictError(
      "LAST_SUPER_ADMIN_PROTECTED",
      "The last active Super Admin account cannot be suspended or demoted."
    );
  }
}

export async function createAdminAccount(params: {
  actorUserId: string;
  actorRoleKeys: string[];
  email: string;
  password: string;
  fullName: string;
  employeeCode?: string | null;
  username?: string | null;
  phone?: string | null;
  department: string;
  designation: string;
  roleKeys: string[];
  assignedCountryCodes?: string[];
  assignedStudentUserIds?: string[];
  requestId?: string;
  ipAddress?: string;
}) {
  const email = params.email.trim().toLowerCase();
  const existing = await UserModel.findOne({ email }).lean();
  if (existing) {
    throw ConflictError("EMAIL_ALREADY_EXISTS", "An account with this email already exists.");
  }

  if (params.roleKeys.includes("super_admin") && !params.actorRoleKeys.includes("super_admin")) {
    throw ForbiddenError(
      "SUPER_ADMIN_REQUIRED",
      "Only an existing Super Admin can create another Super Admin account."
    );
  }

  const validRoles = await RoleModel.find({ key: { $in: params.roleKeys } })
    .select("key")
    .lean();
  if (validRoles.length !== params.roleKeys.length) {
    throw BadRequestError("INVALID_ROLE_KEYS", "One or more role keys are invalid.");
  }

  const studentObjectIds = (params.assignedStudentUserIds ?? [])
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const passwordHash = await hashPassword(params.password);
  const user = await withTransaction(async (session) => {
    const [created] = await UserModel.create(
      [
        {
          email,
          passwordHash,
          accountType: "admin",
          roleKeys: params.roleKeys,
          emailVerified: true,
          emailVerifiedAt: new Date(),
          status: "active",
          mfaRequired: true,
          mfaEnabled: false,
        },
      ],
      session ? { session } : undefined
    );

    await AdminProfileModel.create(
      [
        {
          userId: created._id,
          employeeCode: params.employeeCode?.trim() || null,
          username: params.username?.trim().toLowerCase() || null,
          fullName: params.fullName.trim(),
          phone: params.phone?.trim() || null,
          department: params.department.trim(),
          designation: params.designation.trim(),
          assignedCountryCodes: params.assignedCountryCodes ?? [],
          assignedStudentUserIds: studentObjectIds,
          isActive: true,
        },
      ],
      session ? { session } : undefined
    );

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        actorAccountType: "admin",
        action: "ADMIN_ACCOUNT_CREATED",
        resourceType: "user",
        resourceId: String(created._id),
        requestId: params.requestId,
        ipAddress: params.ipAddress,
        metadata: {
          email,
          roleKeys: params.roleKeys,
          department: params.department,
          employeeCode: params.employeeCode ?? null,
        },
      },
      session
    );

    return created;
  });

  return {
    id: String(user._id),
    email: user.email,
    roleKeys: user.roleKeys,
    fullName: params.fullName,
    employeeCode: params.employeeCode?.trim() || null,
    department: params.department,
    designation: params.designation,
  };
}

export async function updateAdminEmployeeProfile(params: {
  actorUserId: string;
  actorIsHiddenOwner?: boolean;
  targetUserId: string;
  fullName?: string;
  employeeCode?: string | null;
  username?: string | null;
  phone?: string | null;
  department?: string;
  designation?: string;
  assignedCountryCodes?: string[];
  assignedStudentUserIds?: string[];
  requestId?: string;
  ipAddress?: string;
}) {
  const user = await UserModel.findById(params.targetUserId).lean();
  if (!user || user.accountType !== "admin" || (user.isHiddenOwner && !params.actorIsHiddenOwner)) {
    throw NotFoundError("ADMIN_USER_NOT_FOUND", "Administrator account not found.");
  }

  const updateFields: Record<string, unknown> = {};
  if (params.fullName !== undefined) updateFields.fullName = params.fullName.trim();
  if (params.employeeCode !== undefined) updateFields.employeeCode = params.employeeCode?.trim() || null;
  if (params.username !== undefined) updateFields.username = params.username?.trim().toLowerCase() || null;
  if (params.phone !== undefined) updateFields.phone = params.phone?.trim() || null;
  if (params.department !== undefined) updateFields.department = params.department.trim();
  if (params.designation !== undefined) updateFields.designation = params.designation.trim();
  if (params.assignedCountryCodes !== undefined) {
    updateFields.assignedCountryCodes = params.assignedCountryCodes.map((c) => c.toUpperCase());
  }
  if (params.assignedStudentUserIds !== undefined) {
    updateFields.assignedStudentUserIds = params.assignedStudentUserIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
  }

  const profile = await AdminProfileModel.findOneAndUpdate(
    { userId: user._id },
    { $set: updateFields },
    { new: true, upsert: true }
  ).lean();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ADMIN_PROFILE_UPDATED",
    resourceType: "admin_profile",
    resourceId: String(user._id),
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: updateFields,
  });

  return profile;
}

export async function createCustomRole(params: {
  actorUserId: string;
  key: string;
  name: string;
  description: string;
  requiresMfa: boolean;
  permissions: string[];
  requestId?: string;
  ipAddress?: string;
}) {
  const normalizedKey = params.key.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
  if (!normalizedKey || normalizedKey.length < 2) {
    throw BadRequestError("INVALID_ROLE_KEY", "Role key must contain at least 2 alphanumeric characters.");
  }
  const existing = await RoleModel.findOne({ key: normalizedKey }).lean();
  if (existing) {
    throw ConflictError("ROLE_KEY_EXISTS", `Role '${normalizedKey}' already exists.`);
  }
  if (params.permissions.includes("*")) {
    throw ForbiddenError("WILDCARD_RESTRICTED", "Custom roles cannot be granted unrestricted '*' wildcard.");
  }

  const role = await RoleModel.create({
    key: normalizedKey,
    name: params.name.trim(),
    description: params.description.trim(),
    requiresMfa: params.requiresMfa,
    isSystem: false,
    permissions: Array.from(new Set(params.permissions)),
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "CUSTOM_ROLE_CREATED",
    resourceType: "role",
    resourceId: normalizedKey,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: { name: role.name, permissions: role.permissions, requiresMfa: role.requiresMfa },
  });

  return role.toObject();
}

export async function updateRolePermissions(params: {
  actorUserId: string;
  key: string;
  name?: string;
  description?: string;
  permissions: string[];
  requestId?: string;
  ipAddress?: string;
}) {
  const normalizedKey = params.key.trim().toLowerCase();
  const role = await RoleModel.findOne({ key: normalizedKey });
  if (!role) {
    throw NotFoundError("ROLE_NOT_FOUND", `Role '${normalizedKey}' was not found.`);
  }
  if (role.key === "super_admin") {
    throw ForbiddenError("SUPER_ADMIN_ROLE_LOCKED", "Super Admin role permissions cannot be modified.");
  }
  if (params.permissions.includes("*")) {
    throw ForbiddenError("WILDCARD_RESTRICTED", "Wildcard '*' cannot be assigned via role update.");
  }

  const previousPermissions = [...role.permissions];
  if (params.name !== undefined) role.name = params.name.trim();
  if (params.description !== undefined) role.description = params.description.trim();
  role.permissions = Array.from(new Set(params.permissions));
  await role.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ROLE_PERMISSIONS_UPDATED",
    resourceType: "role",
    resourceId: normalizedKey,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: { previousPermissions, updatedPermissions: role.permissions },
  });

  return role.toObject();
}

export async function updateAdminUserRoles(params: {
  actorUserId: string;
  actorRoleKeys: string[];
  actorIsHiddenOwner?: boolean;
  targetUserId: string;
  roleKeys: string[];
  reason?: string;
  requestId?: string;
  ipAddress?: string;
}) {
  const target = await UserModel.findById(params.targetUserId);
  if (!target || (target.isHiddenOwner && !params.actorIsHiddenOwner)) {
    throw NotFoundError("USER_NOT_FOUND", "User account not found.");
  }
  if (target.accountType !== "admin") {
    throw BadRequestError(
      "ROLE_SCOPE_RESTRICTED",
      "Admin roles can only be assigned to administrative accounts."
    );
  }

  const isGrantingSuperAdmin =
    params.roleKeys.includes("super_admin") && !target.roleKeys.includes("super_admin");
  if (isGrantingSuperAdmin && !params.actorRoleKeys.includes("super_admin")) {
    throw ForbiddenError(
      "SUPER_ADMIN_REQUIRED",
      "Only Super Admin may grant Super Admin privileges."
    );
  }

  const isRemovingSuperAdmin =
    target.roleKeys.includes("super_admin") && !params.roleKeys.includes("super_admin");
  if (isRemovingSuperAdmin && target.status === "active") {
    await assertNotLastActiveSuperAdmin(String(target._id));
  }

  const validRoles = await RoleModel.find({ key: { $in: params.roleKeys } })
    .select("key")
    .lean();
  if (validRoles.length !== params.roleKeys.length) {
    throw BadRequestError("INVALID_ROLE_KEYS", "One or more specified role keys do not exist.");
  }

  const previousRoles = [...target.roleKeys];
  target.roleKeys = params.roleKeys;
  await target.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "USER_ROLES_UPDATED",
    resourceType: "user",
    resourceId: String(target._id),
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: {
      previousRoles,
      updatedRoles: params.roleKeys,
      reason: params.reason ?? null,
    },
  });

  return {
    userId: String(target._id),
    roleKeys: target.roleKeys,
  };
}

export async function authorisedGlobalSearch(params: {
  query: string;
  permissions: string[];
}) {
  const q = params.query.trim();
  if (!q) {
    return {
      students: [],
      leads: [],
      orders: [],
      services: [],
      packages: [],
      examinations: [],
      pathways: [],
    };
  }

  const rx = new RegExp(escapeRegex(q), "i");
  const p = params.permissions;

  const canStudents = hasPermission(p, "*") || hasPermission(p, "students:read");
  const canLeads = hasPermission(p, "*") || hasPermission(p, "leads:read");
  const canOrders = hasPermission(p, "*") || hasPermission(p, "finance:read");
  const canCommerce =
    hasPermission(p, "*") ||
    hasPermission(p, "packages:read") ||
    hasPermission(p, "pricing:read");
  const canExams = hasPermission(p, "*") || hasPermission(p, "exams:read");
  const canPathways = hasPermission(p, "*") || hasPermission(p, "pathways:read");

  const [students, leads, orders, services, packages, examinations, pathways] =
    await Promise.all([
      canStudents
        ? StudentProfileModel.find({
            $or: [{ fullName: rx }, { studentId: rx }, { targetCountryCode: rx }],
          })
            .select("userId studentId fullName targetCountryCode targetAuthorityCode destinationDecision")
            .limit(6)
            .lean()
        : Promise.resolve([]),
      canLeads
        ? LeadModel.find({
            $or: [{ fullName: rx }, { email: rx }, { leadId: rx }, { preferredPathway: rx }],
          })
            .select("leadId fullName email status preferredPathway")
            .limit(6)
            .lean()
        : Promise.resolve([]),
      canOrders
        ? OrderModel.find({
            $or: [{ orderNumber: rx }, { studentId: rx }],
          })
            .select("orderNumber studentId studentUserId currency totalMinorUnits status createdAt")
            .limit(6)
            .lean()
        : Promise.resolve([]),
      canCommerce
        ? ServiceItemModel.find({
            $or: [{ name: rx }, { code: rx }, { category: rx }],
          })
            .select("code name category countryCode status")
            .limit(5)
            .lean()
        : Promise.resolve([]),
      canCommerce
        ? PackageItemModel.find({
            $or: [{ name: rx }, { code: rx }, { examCategory: rx }],
          })
            .select("code name tier examCategory status")
            .limit(5)
            .lean()
        : Promise.resolve([]),
      canExams
        ? ExaminationModel.find({
            $or: [{ title: rx }, { examCode: rx }, { examCategory: rx }],
          })
            .select("examCode title examCategory status")
            .limit(5)
            .lean()
        : Promise.resolve([]),
      canPathways
        ? PathwayTemplateModel.find({
            $or: [{ name: rx }, { templateKey: rx }, { countryCode: rx }, { authorityCode: rx }],
          })
            .select("templateKey name countryCode authorityCode status version")
            .limit(5)
            .lean()
        : Promise.resolve([]),
    ]);

  return {
    students: students.map((s) => ({
      studentUserId: String(s.userId),
      studentId: s.studentId,
      fullName: s.fullName,
      targetCountryCode: s.targetCountryCode,
      targetAuthorityCode: s.targetAuthorityCode,
      destinationDecision: s.destinationDecision,
    })),
    leads,
    orders: orders.map((o) => ({
      ...o,
      studentUserId: String(o.studentUserId),
    })),
    services,
    packages,
    examinations,
    pathways,
  };
}

export async function getLiveSystemHealth() {
  const pingStart = Date.now();
  const dbConnected = await checkDatabasePing();
  const dbLatencyMs = Date.now() - pingStart;
  const email = getEmailDiagnostics();
  const googleConfigured = isGoogleCalendarConfigured();
  const whatsappConfigured = isWhatsAppConfigured();
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    jobStats,
    activeExamAttempts,
    openInterventions,
    connectedCalendarFaculty,
    failedNotifications,
    queuedNotifications,
    recentFailureLogs,
    webhookSuccessLogs,
    webhookFailureLogs,
  ] = await Promise.all([
    BackgroundJobModel.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    ExaminationAttemptModel.countDocuments({ status: "in_progress" }),
    InterventionTaskModel.countDocuments({ status: { $in: ["open", "in_progress"] } }),
    AdminProfileModel.countDocuments({ "googleCalendar.connected": true }),
    NotificationModel.countDocuments({ status: "failed" }),
    NotificationModel.countDocuments({ status: { $in: ["pending", "queued"] } }),
    AuditLogModel.find({ action: /_FAILED$/i })
      .sort({ createdAt: -1 })
      .limit(8)
      .select("action resourceType resourceId createdAt metadata")
      .lean(),
    AuditLogModel.countDocuments({
      createdAt: { $gte: last24h },
      action: { $in: ["PAYMENT_WEBHOOK_PROCESSED", "PAYMENT_VERIFIED"] },
    }),
    AuditLogModel.countDocuments({
      createdAt: { $gte: last24h },
      action: { $in: ["PAYMENT_WEBHOOK_FAILED", "PAYMENT_SIGNATURE_FAILED"] },
    }),
  ]);

  const counts = Object.fromEntries(jobStats.map((j) => [j._id, j.count]));
  const deadLetterJobs = counts.dead_letter ?? 0;

  const paymentConfigured = Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
  const webhookConfigured = Boolean(env.RAZORPAY_WEBHOOK_SECRET);
  const storageConfigured = Boolean(
    env.STORAGE_BUCKET && env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
  );

  const issues: string[] = [];
  if (!dbConnected) issues.push("MongoDB Atlas ping failed.");
  if (deadLetterJobs > 0) issues.push(`${deadLetterJobs} dead-letter background job(s) require inspection.`);
  if (email.provider === "console") {
    issues.push("Email provider is set to 'console' (transactional emails are not delivered externally).");
  }
  if (email.warnings.length > 0) {
    for (const w of email.warnings) {
      if (!issues.includes(w)) issues.push(w);
    }
  }
  if (!paymentConfigured) {
    issues.push("Razorpay payment gateway keys are not configured in this environment.");
  }
  if (!storageConfigured) {
    issues.push("Private object storage credentials (Backblaze B2 / S3) are not configured.");
  }
  if (!googleConfigured) {
    issues.push("Google Calendar / Meet OAuth credentials are not configured.");
  }
  if (!whatsappConfigured) {
    issues.push("WhatsApp Business Cloud API credentials are not configured.");
  }

  const criticalDegraded =
    !dbConnected ||
    deadLetterJobs > 0 ||
    email.provider === "console" ||
    (email.provider === "smtp" && email.warnings.length > 0);

  const mem = process.memoryUsage();

  return {
    checkedAt: new Date().toISOString(),
    overallStatus: criticalDegraded ? ("degraded" as const) : ("operational" as const),
    issues,
    frontend: {
      configuredOrigin: env.CORS_ALLOWED_ORIGINS.split(",")[0]?.trim() || "http://localhost:3000",
    },
    api: {
      status: "online",
      environment: env.NODE_ENV,
      apiVersion: env.API_VERSION,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      probeLatencyMs: Date.now() - pingStart,
      memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    },
    database: {
      connected: dbConnected,
      latencyMs: dbLatencyMs,
      databaseName:
        mongoose.connection.db?.databaseName || mongoose.connection.name || env.MONGODB_DB_NAME,
    },
    email,
    payments: {
      provider: "razorpay",
      configured: paymentConfigured,
      webhookConfigured,
    },
    googleCalendar: {
      configured: googleConfigured,
      connectedFacultyCount: connectedCalendarFaculty,
    },
    whatsapp: {
      configured: whatsappConfigured,
    },
    notifications: {
      failedCount: failedNotifications,
      queuedCount: queuedNotifications,
    },
    webhooks: {
      recentProcessed24h: webhookSuccessLogs,
      recentFailed24h: webhookFailureLogs,
    },
    storage: {
      provider: env.STORAGE_PROVIDER || "not_configured",
      configured: storageConfigured,
      bucket: env.STORAGE_BUCKET || null,
    },
    jobs: {
      pending: counts.pending ?? 0,
      leased: counts.leased ?? 0,
      completed: counts.completed ?? 0,
      deadLetter: deadLetterJobs,
    },
    examinationEngine: {
      activeInProgressAttempts: activeExamAttempts,
      openInterventions,
    },
    recentErrors: recentFailureLogs.map((log) => ({
      action: log.action,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      createdAt: log.createdAt,
      message:
        typeof (log.metadata as Record<string, unknown> | undefined)?.error === "string"
          ? String((log.metadata as Record<string, unknown>).error).slice(0, 220)
          : "Recorded failure event",
    })),
  };
}

export async function createStudentByAdmin(params: {
  actorUserId: string;
  actorName: string;
  fullName: string;
  email: string;
  age: number;
  gender: "female" | "male" | "non_binary" | "prefer_not_to_say";
  residentialAddress: string;
  addressLine1?: string | null;
  streetAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
  residentialCountry: string;
  phoneCountryCode: string;
  phoneNumber: string;
  avatarDataUrl?: string | null;
  destinationDecision: "decided" | "not_decided";
  targetCountryCode?: DestinationCountryCode | null;
  targetAuthorityCode?: AuthorityCode | null;
  targetState?: string | null;
  academicProfile?: Partial<IStudentAcademicProfile> | null;
  assignedMentorId?: string | null;
  assignedCounsellorId?: string | null;
  tags?: string[];
  onboardingNote?: string;
  sendInviteEmail?: boolean;
  requestId?: string;
  ipAddress?: string;
}) {
  const email = params.email.trim().toLowerCase();
  const existing = await UserModel.findOne({ email }).lean();
  if (existing) {
    throw ConflictError(
      "EMAIL_ALREADY_EXISTS",
      "A user account with this email address already exists."
    );
  }

  let targetCountryCode: DestinationCountryCode | null = null;
  let targetAuthorityCode: AuthorityCode | null = null;
  let targetExamCode: string | null = null;
  let targetState: string | null = null;

  if (params.destinationDecision === "decided") {
    if (!params.targetCountryCode) {
      throw BadRequestError(
        "DESTINATION_COUNTRY_REQUIRED",
        "Target destination country is required when destinationDecision is 'decided'."
      );
    }
    targetCountryCode = params.targetCountryCode;
    if (targetCountryCode === "AE") {
      if (
        !params.targetAuthorityCode ||
        !(UAE_AUTHORITIES as readonly string[]).includes(params.targetAuthorityCode)
      ) {
        throw BadRequestError(
          "UAE_AUTHORITY_REQUIRED",
          "Please select DHA, DOH, or MOHAP for United Arab Emirates."
        );
      }
      const uaeAuth = params.targetAuthorityCode as UaeAuthorityCode;
      targetAuthorityCode = uaeAuth;
      targetExamCode = UAE_AUTHORITY_EXAMS[uaeAuth];
    } else {
      const mapping = COUNTRY_TO_DEFAULT_PATHWAY[targetCountryCode];
      targetAuthorityCode = mapping.authorityCode;
      targetExamCode = mapping.examCode;
      targetState = params.targetState?.trim() || null;
    }
  }

  const studentId = await getNextStudentId();
  const qrVerificationCode = `PSV-${generateOpaqueToken(12).toUpperCase()}`;
  const tempRandomPassword = generateOpaqueToken(24);
  const passwordHash = await hashPassword(tempRandomPassword);
  const now = new Date();

  const mergedTags = Array.from(
    new Set([
      "new-registration",
      params.destinationDecision === "not_decided" ? "destination-undecided" : "",
      ...(params.tags ?? []).map(slugifyTag).filter(Boolean),
    ].filter(Boolean))
  );

  const { user, rawVerificationToken } = await withTransaction(async (session) => {
    const [createdUser] = await UserModel.create(
      [
        {
          email,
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
          fullName: params.fullName.trim(),
          age: params.age,
          gender: params.gender,
          residentialAddress: composeResidentialAddress({
            addressLine1: params.addressLine1,
            streetAddress: params.streetAddress,
            city: params.city,
            state: params.state,
            pinCode: params.pinCode,
            fallback: params.residentialAddress,
          }),
          addressLine1: params.addressLine1?.trim() || null,
          streetAddress: params.streetAddress?.trim() || null,
          city: params.city?.trim() || null,
          state: params.state?.trim() || null,
          pinCode: params.pinCode?.trim() || null,
          residentialCountry: params.residentialCountry.trim(),
          phoneCountryCode: params.phoneCountryCode.trim(),
          phoneNumber: params.phoneNumber.trim(),
          avatarDataUrl: params.avatarDataUrl || null,
          destinationDecision: params.destinationDecision,
          targetCountryCode,
          targetAuthorityCode,
          targetExamCode,
          targetState,
          qrVerificationCode,
          termsAcceptedAt: now,
          privacyAcceptedAt: now,
          marketingConsent: false,
          firstLoginCompleted: false,
          assignedMentorId: params.assignedMentorId
            ? new mongoose.Types.ObjectId(params.assignedMentorId)
            : null,
          assignedCounsellorId: params.assignedCounsellorId
            ? new mongoose.Types.ObjectId(params.assignedCounsellorId)
            : null,
          tags: mergedTags,
          academicProfile: params.academicProfile
            ? {
                qualification: params.academicProfile.qualification ?? null,
                university: params.academicProfile.university ?? null,
                college: params.academicProfile.college ?? null,
                graduationYear: params.academicProfile.graduationYear ?? null,
                internshipStatus: params.academicProfile.internshipStatus ?? null,
                experienceYears: params.academicProfile.experienceYears ?? null,
                registrationNumber: params.academicProfile.registrationNumber ?? null,
                englishTest: params.academicProfile.englishTest ?? null,
                englishScore: params.academicProfile.englishScore ?? null,
              }
            : null,
        },
      ],
      session ? { session } : undefined
    );

    const rawToken = generateOpaqueToken(32);
    await VerificationTokenModel.create(
      [
        {
          userId: createdUser._id,
          tokenHash: sha256Hex(rawToken),
          expiresAt: new Date(Date.now() + env.EMAIL_VERIFICATION_TOKEN_EXPIRY * 1000),
        },
      ],
      session ? { session } : undefined
    );

    // Also create password setup token so invited student never uses an admin-known password
    const resetRaw = generateOpaqueToken(32);
    await PasswordResetTokenModel.create(
      [
        {
          userId: createdUser._id,
          tokenHash: sha256Hex(resetRaw),
          expiresAt: new Date(Date.now() + 72 * 3600 * 1000),
        },
      ],
      session ? { session } : undefined
    );

    if (params.assignedMentorId) {
      await MentorAssignmentModel.create(
        [
          {
            studentUserId: createdUser._id,
            mentorUserId: new mongoose.Types.ObjectId(params.assignedMentorId),
            assignmentRole: "clinical_mentor",
            status: "active",
            assignedBy: new mongoose.Types.ObjectId(params.actorUserId),
          },
        ],
        session ? { session } : undefined
      );
    }

    if (params.onboardingNote?.trim()) {
      await InternalNoteModel.create(
        [
          {
            studentUserId: createdUser._id,
            authorUserId: new mongoose.Types.ObjectId(params.actorUserId),
            authorName: params.actorName,
            confidentialityLevel: "internal_staff",
            body: params.onboardingNote.trim(),
            tags: ["onboarding"],
          },
        ],
        session ? { session } : undefined
      );
    }

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        actorAccountType: "admin",
        action: "ADMIN_STUDENT_CREATED",
        resourceType: "student",
        resourceId: studentId,
        requestId: params.requestId,
        ipAddress: params.ipAddress,
        metadata: {
          destinationDecision: params.destinationDecision,
          targetCountryCode,
          targetAuthorityCode,
        },
      },
      session
    );

    return { user: createdUser, rawVerificationToken: rawToken };
  });

  if (params.sendInviteEmail !== false) {
    const verificationUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/verify-email/?token=${encodeURIComponent(rawVerificationToken)}`;
    await sendTransactionalEmail(
      buildVerificationEmail({
        to: user.email,
        fullName: params.fullName.trim(),
        studentId,
        verificationUrl,
        token: rawVerificationToken,
      })
    );
  }

  return {
    studentUserId: String(user._id),
    studentId,
    email: user.email,
    emailVerified: false,
    accountStatus: user.status,
    destinationDecision: params.destinationDecision,
    targetCountryCode,
    targetAuthorityCode,
    targetExamCode,
    tags: mergedTags,
  };
}

export async function updateStudentByAdmin(params: {
  actorUserId: string;
  studentUserId: string;
  updates: {
    fullName?: string;
    age?: number;
    gender?: GenderOption;
    residentialAddress?: string;
    addressLine1?: string | null;
    streetAddress?: string | null;
    city?: string | null;
    state?: string | null;
    pinCode?: string | null;
    residentialCountry?: string;
    phoneCountryCode?: string;
    phoneNumber?: string;
    targetState?: string | null;
    assignedMentorId?: string | null;
    assignedCounsellorId?: string | null;
    tags?: string[];
    archived?: boolean;
    academicProfile?: Partial<IStudentAcademicProfile> | null;
  };
  reason?: string;
  requestId?: string;
  ipAddress?: string;
}) {
  const profile = await StudentProfileModel.findOne({
    userId: new mongoose.Types.ObjectId(params.studentUserId),
  });
  if (!profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student profile not found.");
  }

  const u = params.updates;
  if (u.fullName !== undefined) profile.fullName = u.fullName.trim();
  if (u.age !== undefined) profile.age = u.age;
  if (u.gender !== undefined) profile.gender = u.gender;
  if (u.addressLine1 !== undefined) profile.addressLine1 = u.addressLine1 ? u.addressLine1.trim() : null;
  if (u.streetAddress !== undefined) profile.streetAddress = u.streetAddress ? u.streetAddress.trim() : null;
  if (u.city !== undefined) profile.city = u.city ? u.city.trim() : null;
  if (u.state !== undefined) profile.state = u.state ? u.state.trim() : null;
  if (u.pinCode !== undefined) profile.pinCode = u.pinCode ? u.pinCode.trim() : null;
  if (
    u.addressLine1 !== undefined ||
    u.streetAddress !== undefined ||
    u.city !== undefined ||
    u.state !== undefined ||
    u.pinCode !== undefined
  ) {
    profile.residentialAddress = composeResidentialAddress({
      addressLine1: profile.addressLine1,
      streetAddress: profile.streetAddress,
      city: profile.city,
      state: profile.state,
      pinCode: profile.pinCode,
      fallback: u.residentialAddress ?? profile.residentialAddress,
    });
  } else if (u.residentialAddress !== undefined) {
    profile.residentialAddress = u.residentialAddress.trim();
  }
  if (u.residentialCountry !== undefined) profile.residentialCountry = u.residentialCountry.trim();
  if (u.phoneCountryCode !== undefined) profile.phoneCountryCode = u.phoneCountryCode.trim();
  if (u.phoneNumber !== undefined) profile.phoneNumber = u.phoneNumber.trim();
  if (u.targetState !== undefined) profile.targetState = u.targetState ? u.targetState.trim() : null;
  if (u.assignedMentorId !== undefined) {
    profile.assignedMentorId = u.assignedMentorId
      ? new mongoose.Types.ObjectId(u.assignedMentorId)
      : null;
  }
  if (u.assignedCounsellorId !== undefined) {
    profile.assignedCounsellorId = u.assignedCounsellorId
      ? new mongoose.Types.ObjectId(u.assignedCounsellorId)
      : null;
  }
  if (u.tags !== undefined) {
    profile.tags = Array.from(new Set(u.tags.map(slugifyTag).filter(Boolean)));
  }
  if (u.archived !== undefined) {
    profile.archivedAt = u.archived ? new Date() : null;
  }
  if (u.academicProfile) {
    profile.academicProfile = {
      qualification: u.academicProfile.qualification ?? profile.academicProfile?.qualification ?? null,
      university: u.academicProfile.university ?? profile.academicProfile?.university ?? null,
      college: u.academicProfile.college ?? profile.academicProfile?.college ?? null,
      graduationYear: u.academicProfile.graduationYear ?? profile.academicProfile?.graduationYear ?? null,
      internshipStatus:
        u.academicProfile.internshipStatus ?? profile.academicProfile?.internshipStatus ?? null,
      experienceYears:
        u.academicProfile.experienceYears ?? profile.academicProfile?.experienceYears ?? null,
      registrationNumber:
        u.academicProfile.registrationNumber ?? profile.academicProfile?.registrationNumber ?? null,
      englishTest: u.academicProfile.englishTest ?? profile.academicProfile?.englishTest ?? null,
      englishScore: u.academicProfile.englishScore ?? profile.academicProfile?.englishScore ?? null,
    };
  }

  await profile.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ADMIN_STUDENT_UPDATED",
    resourceType: "student",
    resourceId: profile.studentId,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: {
      reason: params.reason ?? null,
      updatedFields: Object.keys(u),
    },
  });

  return profile;
}

export async function changeStudentDestinationByAdmin(params: {
  actorUserId: string;
  studentUserId: string;
  destinationDecision: DestinationDecision;
  targetCountryCode?: DestinationCountryCode | null;
  targetAuthorityCode?: AuthorityCode | null;
  targetExamCode?: string | null;
  targetState?: string | null;
  reason: string;
  requestId?: string;
  ipAddress?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.studentUserId)) {
    throw BadRequestError("INVALID_STUDENT_ID", "Invalid student user ID.");
  }
  const userObjId = new mongoose.Types.ObjectId(params.studentUserId);
  const profile = await StudentProfileModel.findOne({ userId: userObjId });
  if (!profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student profile not found.");
  }

  const previousDestination = {
    destinationDecision: profile.destinationDecision,
    targetCountryCode: profile.targetCountryCode,
    targetAuthorityCode: profile.targetAuthorityCode,
    targetExamCode: profile.targetExamCode,
    targetState: profile.targetState,
  };

  let resolvedAuthority: AuthorityCode | null = null;
  let resolvedExam: string | null = null;
  let resolvedCountry: DestinationCountryCode | null = null;

  if (params.destinationDecision === "decided") {
    if (!params.targetCountryCode) {
      throw BadRequestError("DESTINATION_COUNTRY_REQUIRED", "Select a target country when destination is decided.");
    }
    resolvedCountry = params.targetCountryCode;
    if (resolvedCountry === "AE") {
      if (
        !params.targetAuthorityCode ||
        !UAE_AUTHORITIES.includes(params.targetAuthorityCode as UaeAuthorityCode)
      ) {
        throw BadRequestError(
          "UAE_AUTHORITY_REQUIRED",
          "Select a UAE licensing authority (DHA, DOH, or MOHAP)."
        );
      }
      resolvedAuthority = params.targetAuthorityCode;
      resolvedExam =
        params.targetExamCode?.trim() || UAE_AUTHORITY_EXAMS[resolvedAuthority as UaeAuthorityCode];
    } else {
      const defaults = COUNTRY_TO_DEFAULT_PATHWAY[resolvedCountry];
      resolvedAuthority = params.targetAuthorityCode || defaults.authorityCode;
      resolvedExam = params.targetExamCode?.trim() || defaults.examCode;
    }
  }

  profile.destinationDecision = params.destinationDecision;
  profile.targetCountryCode = resolvedCountry;
  profile.targetAuthorityCode = resolvedAuthority;
  profile.targetExamCode = resolvedExam;
  profile.targetState =
    resolvedCountry === "US" ? params.targetState?.trim() || null : null;

  await profile.save();

  // Archive active primary pathways from other countries/authorities without deleting history
  await StudentPathwayModel.updateMany(
    {
      studentUserId: userObjId,
      pathwayRole: "primary",
      status: "active",
      ...(resolvedCountry && resolvedAuthority
        ? {
            $or: [
              { countryCode: { $ne: resolvedCountry } },
              { authorityCode: { $ne: resolvedAuthority } },
            ],
          }
        : {}),
    },
    { $set: { status: "archived" } }
  );

  let activePathway: unknown = null;
  if (resolvedCountry && resolvedAuthority) {
    activePathway = await instantiateStudentPathway({
      studentUserId: String(userObjId),
      studentId: profile.studentId,
      countryCode: resolvedCountry,
      authorityCode: resolvedAuthority,
    }).catch(() => null);
  }

  await Promise.all([
    recordAuditLog({
      actorUserId: params.actorUserId,
      actorAccountType: "admin",
      action: "ADMIN_STUDENT_DESTINATION_CHANGED",
      resourceType: "student",
      resourceId: profile.studentId,
      requestId: params.requestId,
      ipAddress: params.ipAddress,
      metadata: {
        previousCountryCode: previousDestination.targetCountryCode,
        newCountryCode: resolvedCountry,
        previousAuthorityCode: previousDestination.targetAuthorityCode,
        newAuthorityCode: resolvedAuthority,
        preservedStudentId: profile.studentId,
        incompatibleCreditsTransferred: false,
        reason: params.reason,
      },
    }),
    NotificationModel.create({
      recipientUserId: userObjId,
      channel: "in_app",
      category: "transactional",
      eventType: "destination_changed",
      title: resolvedCountry
        ? `Destination Updated to ${resolvedCountry} (${resolvedAuthority})`
        : "Destination Reset to Undecided",
      body: resolvedCountry
        ? `Your active destination pathway has been updated to ${resolvedCountry} · ${resolvedAuthority}. Your permanent Student ID (${profile.studentId}), historical orders, and prior records remain intact.`
        : `Your destination preference was updated to Not Decided. Previous records remain preserved under ${profile.studentId}.`,
      actionUrl: "/student/journey/",
      deliveryStatus: "sent",
    }),
  ]);

  return {
    profile,
    previousDestination,
    activePathway,
    preservedPolicy: {
      permanentStudentId: profile.studentId,
      incompatibleExamCreditsTransferred: false,
    },
  };
}

export async function updateStudentVerificationsByAdmin(params: {
  actorUserId: string;
  studentUserId: string;
  profileVerificationStatus?: VerificationStatusValue;
  academicVerificationStatus?: VerificationStatusValue;
  registrationVerificationStatus?: VerificationStatusValue;
  reason: string;
  requestId?: string;
  ipAddress?: string;
}) {
  const profile = await StudentProfileModel.findOne({
    userId: new mongoose.Types.ObjectId(params.studentUserId),
  });
  if (!profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student profile not found.");
  }

  const prev = {
    profileVerificationStatus: profile.profileVerificationStatus,
    academicVerificationStatus: profile.academicVerificationStatus,
    registrationVerificationStatus: profile.registrationVerificationStatus,
  };

  if (params.profileVerificationStatus) {
    profile.profileVerificationStatus = params.profileVerificationStatus;
  }
  if (params.academicVerificationStatus) {
    profile.academicVerificationStatus = params.academicVerificationStatus;
  }
  if (params.registrationVerificationStatus) {
    profile.registrationVerificationStatus = params.registrationVerificationStatus;
  }

  await profile.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "STUDENT_VERIFICATION_UPDATED",
    resourceType: "student",
    resourceId: profile.studentId,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: {
      previous: prev,
      updated: {
        profileVerificationStatus: profile.profileVerificationStatus,
        academicVerificationStatus: profile.academicVerificationStatus,
        registrationVerificationStatus: profile.registrationVerificationStatus,
      },
      reason: params.reason,
    },
  });

  return {
    studentId: profile.studentId,
    profileVerificationStatus: profile.profileVerificationStatus,
    academicVerificationStatus: profile.academicVerificationStatus,
    registrationVerificationStatus: profile.registrationVerificationStatus,
  };
}

export type BulkActionType =
  | "assign_mentor"
  | "assign_counsellor"
  | "add_tags"
  | "remove_tags"
  | "send_verification_reminder"
  | "archive_accounts";

export async function previewBulkAction(params: {
  action: BulkActionType;
  studentUserIds: string[];
}) {
  const ids = params.studentUserIds
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const [profiles, users] = await Promise.all([
    StudentProfileModel.find({ userId: { $in: ids } })
      .select("userId studentId fullName targetCountryCode tags archivedAt")
      .lean(),
    UserModel.find({ _id: { $in: ids }, accountType: "student" })
      .select("email emailVerified status")
      .lean(),
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const warnings: string[] = [];
  let alreadyVerifiedSkipped = 0;

  const previewRows = profiles.map((p) => {
    const u = userMap.get(String(p.userId));
    if (params.action === "send_verification_reminder" && u?.emailVerified) {
      alreadyVerifiedSkipped += 1;
    }
    return {
      studentUserId: String(p.userId),
      studentId: p.studentId,
      fullName: p.fullName,
      email: u?.email ?? "",
      emailVerified: Boolean(u?.emailVerified),
      accountStatus: u?.status ?? "active",
      targetCountryCode: p.targetCountryCode,
    };
  });

  if (alreadyVerifiedSkipped > 0) {
    warnings.push(
      `${alreadyVerifiedSkipped} student(s) are already email-verified and will be skipped during reminder dispatch.`
    );
  }

  return {
    action: params.action,
    totalMatched: previewRows.length,
    warnings,
    students: previewRows,
  };
}

export async function executeBulkAction(params: {
  actorUserId: string;
  action: BulkActionType;
  studentUserIds: string[];
  mentorUserId?: string;
  counsellorUserId?: string;
  tags?: string[];
  reason: string;
  requestId?: string;
  ipAddress?: string;
}) {
  const ids = params.studentUserIds
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const results: { studentUserId: string; status: "succeeded" | "skipped" | "failed"; detail: string }[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const id of ids) {
    const idStr = String(id);
    try {
      const profile = await StudentProfileModel.findOne({ userId: id });
      if (!profile) {
        failed += 1;
        results.push({ studentUserId: idStr, status: "failed", detail: "Student not found" });
        continue;
      }

      if (params.action === "assign_mentor") {
        if (!params.mentorUserId || !mongoose.Types.ObjectId.isValid(params.mentorUserId)) {
          throw new Error("Valid mentorUserId required.");
        }
        profile.assignedMentorId = new mongoose.Types.ObjectId(params.mentorUserId);
        await profile.save();
        await MentorAssignmentModel.updateOne(
          {
            studentUserId: id,
            mentorUserId: profile.assignedMentorId,
            assignmentRole: "clinical_mentor",
            status: "active",
          },
          {
            $setOnInsert: {
              assignedBy: new mongoose.Types.ObjectId(params.actorUserId),
              assignedAt: new Date(),
            },
          },
          { upsert: true }
        );
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Mentor assigned" });
      } else if (params.action === "assign_counsellor") {
        if (!params.counsellorUserId || !mongoose.Types.ObjectId.isValid(params.counsellorUserId)) {
          throw new Error("Valid counsellorUserId required.");
        }
        profile.assignedCounsellorId = new mongoose.Types.ObjectId(params.counsellorUserId);
        await profile.save();
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Counsellor assigned" });
      } else if (params.action === "add_tags") {
        const cleanTags = (params.tags ?? []).map(slugifyTag).filter(Boolean);
        profile.tags = Array.from(new Set([...(profile.tags ?? []), ...cleanTags]));
        await profile.save();
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Tags added" });
      } else if (params.action === "remove_tags") {
        const removeSet = new Set((params.tags ?? []).map(slugifyTag));
        profile.tags = (profile.tags ?? []).filter((t) => !removeSet.has(t));
        await profile.save();
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Tags removed" });
      } else if (params.action === "archive_accounts") {
        profile.archivedAt = new Date();
        await profile.save();
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Archived" });
      } else if (params.action === "send_verification_reminder") {
        const user = await UserModel.findById(id).select("email emailVerified").lean();
        if (!user || user.emailVerified) {
          results.push({ studentUserId: idStr, status: "skipped", detail: "Already verified" });
          continue;
        }
        await sendTransactionalEmail(
          buildGenericTransactionalEmail({
            to: user.email,
            subject: `Complete your PhysioSphere Student ID verification (${profile.studentId})`,
            body: `Hello ${profile.fullName}, please complete your PhysioSphere email verification using the verification link sent to your inbox to activate Student ID ${profile.studentId}.`,
            template: "general_transactional",
          })
        );
        succeeded += 1;
        results.push({ studentUserId: idStr, status: "succeeded", detail: "Reminder sent" });
      }
    } catch (err) {
      failed += 1;
      results.push({
        studentUserId: idStr,
        status: "failed",
        detail: err instanceof Error ? err.message : "Failed",
      });
    }
  }

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ADMIN_BULK_ACTION_EXECUTED",
    resourceType: "student",
    resourceId: params.action,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: {
      action: params.action,
      reason: params.reason,
      totalRequested: ids.length,
      succeeded,
      failed,
    },
  });

  return {
    action: params.action,
    totalRequested: ids.length,
    succeeded,
    failed,
    results,
  };
}

export async function listTagsWithCounts() {
  const [tags, counts] = await Promise.all([
    StudentTagModel.find().sort({ name: 1 }).lean(),
    StudentProfileModel.aggregate<{ _id: string; count: number }>([
      { $unwind: "$tags" },
      { $group: { _id: "$tags", count: { $sum: 1 } } },
    ]),
  ]);

  const countMap = new Map(counts.map((c) => [c._id, c.count]));
  return tags.map((t) => ({
    ...t,
    _id: String(t._id),
    studentCount: countMap.get(t.slug) ?? 0,
  }));
}

export async function createTag(params: {
  actorUserId: string;
  name: string;
  color: string;
  description?: string;
}) {
  const slug = slugifyTag(params.name);
  if (!slug) {
    throw BadRequestError("INVALID_TAG_NAME", "Tag name must contain alphanumeric characters.");
  }
  const existing = await StudentTagModel.findOne({ slug }).lean();
  if (existing) {
    throw ConflictError("TAG_ALREADY_EXISTS", `A tag with slug '${slug}' already exists.`);
  }

  return StudentTagModel.create({
    name: params.name.trim(),
    slug,
    color: params.color.trim(),
    description: params.description?.trim() ?? "",
    createdBy: new mongoose.Types.ObjectId(params.actorUserId),
  });
}

export async function deleteTagById(tagId: string) {
  const tag = await StudentTagModel.findByIdAndDelete(tagId).lean();
  if (!tag) {
    throw NotFoundError("TAG_NOT_FOUND", "Student tag not found.");
  }
  await StudentProfileModel.updateMany({ tags: tag.slug }, { $pull: { tags: tag.slug } });
  return tag;
}

async function buildSingleRuleFilter(rule: ISegmentRule): Promise<Record<string, unknown>> {
  const val = rule.value;
  switch (rule.field) {
    case "targetCountryCode":
      return { targetCountryCode: val === "UNDECIDED" ? null : String(val) };
    case "destinationDecision":
      return { destinationDecision: String(val) };
    case "tag":
      return rule.operator === "not_equals"
        ? { tags: { $ne: String(val) } }
        : { tags: String(val) };
    case "profileVerificationStatus":
      return { profileVerificationStatus: String(val) };
    case "academicVerificationStatus":
      return { academicVerificationStatus: String(val) };
    case "hasMentor":
      return val === true || val === "true"
        ? { assignedMentorId: { $ne: null } }
        : { assignedMentorId: null };
    case "archived":
      return val === true || val === "true"
        ? { archivedAt: { $ne: null } }
        : { archivedAt: null };
    case "emailVerified": {
      const userIds = await UserModel.find({
        accountType: "student",
        emailVerified: val === true || val === "true",
      })
        .select("_id")
        .lean();
      return { userId: { $in: userIds.map((u) => u._id) } };
    }
    case "paymentStatus": {
      const paidIds = await OrderModel.distinct("studentUserId", {
        status: { $in: ["paid", "partially_refunded"] },
      });
      return String(val) === "paid"
        ? { userId: { $in: paidIds } }
        : { userId: { $nin: paidIds } };
    }
    default:
      return {};
  }
}

export async function evaluateSegmentRules(params: {
  matchMode: "all" | "any";
  rules: ISegmentRule[];
}) {
  const clauses = (
    await Promise.all(params.rules.map((r) => buildSingleRuleFilter(r)))
  ).filter((c) => Object.keys(c).length > 0);

  const filter: Record<string, unknown> =
    clauses.length === 0
      ? {}
      : params.matchMode === "any"
      ? { $or: clauses }
      : { $and: clauses };

  const [totalMatched, sampleProfiles] = await Promise.all([
    StudentProfileModel.countDocuments(filter),
    StudentProfileModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(25)
      .select("userId studentId fullName targetCountryCode destinationDecision tags createdAt")
      .lean(),
  ]);

  const userIds = sampleProfiles.map((p) => p.userId);
  const users = await UserModel.find({ _id: { $in: userIds } })
    .select("email emailVerified status")
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return {
    totalMatched,
    preview: sampleProfiles.map((p) => ({
      studentUserId: String(p.userId),
      studentId: p.studentId,
      fullName: p.fullName,
      email: userMap.get(String(p.userId))?.email ?? "",
      emailVerified: Boolean(userMap.get(String(p.userId))?.emailVerified),
      targetCountryCode: p.targetCountryCode,
      destinationDecision: p.destinationDecision,
      tags: p.tags ?? [],
    })),
  };
}

export async function scanAndCreateInterventions() {
  const candidates: {
    studentUserId: mongoose.Types.ObjectId;
    category: "exam_performance" | "incomplete_exams" | "documentation" | "study_tasks";
    reason: string;
    priority: InterventionPriority;
    recommendedAction: string;
  }[] = [];

  const [lowResults, timedOutAttempts, docCorrections, missedPlans] = await Promise.all([
    ExaminationResultModel.find({ percentage: { $lt: 60 } })
      .sort({ scoredAt: -1 })
      .limit(50)
      .select("studentUserId examCode percentage")
      .lean(),
    ExaminationAttemptModel.find({ status: "timed_out" })
      .sort({ updatedAt: -1 })
      .limit(50)
      .select("studentUserId examCode")
      .lean(),
    StudentDocumentModel.find({ status: "correction_required" })
      .select("studentUserId title")
      .limit(50)
      .lean(),
    StudyPlanModel.find({ status: "active", "tasks.status": "missed" })
      .select("studentUserId examCategory")
      .limit(50)
      .lean(),
  ]);

  for (const r of lowResults) {
    candidates.push({
      studentUserId: r.studentUserId,
      category: "exam_performance",
      reason: `Mock examination score below 60% (${r.percentage}% on ${r.examCode}).`,
      priority: r.percentage < 45 ? "high" : "medium",
      recommendedAction: "Schedule clinical mentor debrief and assign targeted topic-wise revision.",
    });
  }

  for (const a of timedOutAttempts) {
    candidates.push({
      studentUserId: a.studentUserId,
      category: "incomplete_exams",
      reason: `Timed out before submitting ${a.examCode} attempt.`,
      priority: "medium",
      recommendedAction: "Review question-level pacing and assign timed practice sets.",
    });
  }

  for (const d of docCorrections) {
    candidates.push({
      studentUserId: d.studentUserId,
      category: "documentation",
      reason: `Document requires correction: ${d.title}.`,
      priority: "high",
      recommendedAction: "Follow up with student to upload corrected document version.",
    });
  }

  for (const sp of missedPlans) {
    candidates.push({
      studentUserId: sp.studentUserId,
      category: "study_tasks",
      reason: `Overdue missed study tasks detected in ${sp.examCategory} study plan.`,
      priority: "medium",
      recommendedAction: "Review weekly study capacity with student and rebalance overdue tasks.",
    });
  }

  const uniqueUserIds = Array.from(new Set(candidates.map((c) => String(c.studentUserId)))).map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const profiles = await StudentProfileModel.find({ userId: { $in: uniqueUserIds } })
    .select("userId studentId fullName assignedMentorId")
    .lean();
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

  let createdCount = 0;
  for (const cand of candidates) {
    const profile = profileMap.get(String(cand.studentUserId));
    if (!profile) continue;

    const existingOpen = await InterventionTaskModel.findOne({
      studentUserId: cand.studentUserId,
      category: cand.category,
      status: { $in: ["open", "in_progress"] },
    }).lean();

    if (existingOpen) continue;

    await InterventionTaskModel.create({
      studentUserId: cand.studentUserId,
      studentId: profile.studentId,
      studentName: profile.fullName,
      reason: cand.reason,
      category: cand.category,
      classification: "Additional Preparation Recommended",
      priority: cand.priority,
      assignedMentorId: profile.assignedMentorId ?? null,
      recommendedAction: cand.recommendedAction,
      status: "open",
    });
    createdCount += 1;
  }

  return { scannedCandidates: candidates.length, createdCount };
}

export async function listInterventions(params: {
  status?: InterventionStatus;
  priority?: InterventionPriority;
  assignedMentorId?: string;
}) {
  const filter: Record<string, unknown> = {};
  if (params.status) filter.status = params.status;
  if (params.priority) filter.priority = params.priority;
  if (params.assignedMentorId && mongoose.Types.ObjectId.isValid(params.assignedMentorId)) {
    filter.assignedMentorId = new mongoose.Types.ObjectId(params.assignedMentorId);
  }

  return InterventionTaskModel.find(filter).sort({ createdAt: -1 }).limit(100).lean();
}

export async function resendStudentVerificationByAdmin(params: {
  actorUserId: string;
  studentUserId: string;
  requestId?: string;
  ipAddress?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.studentUserId)) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student account not found.");
  }

  const targetId = new mongoose.Types.ObjectId(params.studentUserId);
  const [user, profile] = await Promise.all([
    UserModel.findOne({ _id: targetId, accountType: "student" }),
    StudentProfileModel.findOne({ userId: targetId }).lean(),
  ]);

  if (!user || !profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student account not found.");
  }

  if (user.emailVerified) {
    throw BadRequestError(
      "EMAIL_ALREADY_VERIFIED",
      "This student's email address is already verified."
    );
  }

  await VerificationTokenModel.updateMany(
    { userId: user._id, usedAt: null },
    { $set: { usedAt: new Date() } }
  );

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + env.EMAIL_VERIFICATION_TOKEN_EXPIRY * 1000);

  await VerificationTokenModel.create({
    userId: user._id,
    tokenHash,
    expiresAt,
  });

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
  } catch {
    throw ServiceUnavailableError(
      "EMAIL_DELIVERY_FAILED",
      "Could not deliver the verification email right now. Please check email settings or try again."
    );
  }

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ADMIN_RESENT_VERIFICATION_EMAIL",
    resourceType: "student",
    resourceId: profile.studentId,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
    metadata: {
      studentUserId: String(user._id),
      email: user.email,
    },
  });

  return {
    sent: true,
    studentId: profile.studentId,
    email: user.email,
    message: `Verification link sent to ${user.email}.`,
  };
}
