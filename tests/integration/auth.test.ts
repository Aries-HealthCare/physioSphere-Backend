import * as OTPAuth from "otpauth";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { VerificationTokenModel } from "../../src/database/models/verificationToken.model";
import { hashPassword } from "../../src/utils/password";
import { sha256Hex } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

function buildRegistrationPayload(overrides: Record<string, unknown> = {}) {
  return {
    fullName: "Dr. Aarav Deshmukh",
    age: 24,
    gender: "male",
    residentialAddress: "402 Marine Drive, Mumbai, Maharashtra",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9876543210",
    email: "aarav.physio@example.com",
    destinationDecision: "decided",
    targetCountryCode: "UK",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
    marketingConsent: false,
    ...overrides,
  };
}

describe("Authentication, Registration, Verification, Sessions & Admin MFA", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("registers Decided (UK & UAE DHA) and Not Decided students, clears target on Not Decided, and rejects duplicate emails", async () => {
    const uaeRes = await request(app)
      .post("/api/v1/auth/register")
      .send(
        buildRegistrationPayload({
          email: "uae.student@example.com",
          targetCountryCode: "AE",
          targetAuthorityCode: "DHA",
        })
      );
    expect(uaeRes.status).toBe(201);
    expect(uaeRes.body.data.studentId).toMatch(/^PS-\d{4}-\d{6}$/);
    expect(uaeRes.body.data.targetCountryCode).toBe("AE");
    expect(uaeRes.body.data.targetAuthorityCode).toBe("DHA");

    const notDecidedRes = await request(app)
      .post("/api/v1/auth/register")
      .send(
        buildRegistrationPayload({
          email: "undecided.student@example.com",
          destinationDecision: "not_decided",
          targetCountryCode: "UK",
          targetAuthorityCode: "DHA",
        })
      );
    expect(notDecidedRes.status).toBe(201);
    expect(notDecidedRes.body.data.targetCountryCode).toBeNull();
    expect(notDecidedRes.body.data.targetAuthorityCode).toBeNull();

    const dupRes = await request(app)
      .post("/api/v1/auth/register")
      .send(buildRegistrationPayload({ email: "UAE.Student@example.com" }));
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("EMAIL_ALREADY_EXISTS");
  });

  it("generates unique sequential PS-YYYY-XXXXXX Student IDs across 10 concurrent registrations", async () => {
    const requests = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .post("/api/v1/auth/register")
        .send(buildRegistrationPayload({ email: `concurrent${idx}@example.com` }))
    );

    const responses = await Promise.all(requests);
    const ids = responses.map((r) => {
      expect(r.status).toBe(201);
      return r.body.data.studentId as string;
    });

    expect(new Set(ids).size).toBe(10);
  });

  it("enforces email verification before login, handles resend invalidation, expired tokens, and token reuse", async () => {
    const reg = await request(app)
      .post("/api/v1/auth/register")
      .send(buildRegistrationPayload({ email: "verify.flow@example.com" }));
    expect(reg.status).toBe(201);

    // Unverified student cannot log in
    const blockedLogin = await request(app).post("/api/v1/auth/login").send({
      email: "verify.flow@example.com",
      password: "StrongPassword#2026",
    });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.error.code).toBe("EMAIL_NOT_VERIFIED");

    const firstToken = getSentEmails()[0].metadata!.token;

    // Resend invalidates previous token
    const resend = await request(app)
      .post("/api/v1/auth/resend-verification")
      .send({ email: "verify.flow@example.com" });
    expect(resend.status).toBe(200);

    const oldTokenTry = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: firstToken });
    expect(oldTokenTry.status).toBe(400);
    expect(oldTokenTry.body.error.code).toBe("VERIFICATION_TOKEN_USED");

    const secondToken = getSentEmails()[1].metadata!.token;
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: secondToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.message).toBe(
      "Congratulations! Your email address has been verified and your PhysioSphere Student ID is now active."
    );
    expect(verifyRes.body.data.studentId).toBe(reg.body.data.studentId);

    // Reuse fails
    const reuseRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: secondToken });
    expect(reuseRes.status).toBe(400);
    expect(reuseRes.body.error.code).toBe("VERIFICATION_TOKEN_USED");

    // Expired token check
    const expiredRaw = "a".repeat(64);
    const user = await UserModel.findOne({ email: "verify.flow@example.com" });
    await VerificationTokenModel.create({
      userId: user!._id,
      tokenHash: sha256Hex(expiredRaw),
      expiresAt: new Date(Date.now() - 10_000),
    });
    const expiredRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: expiredRaw });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
  });

  it("supports login, first-login profile redirect, refresh rotation, reuse detection, logout-all, lockout, and password reset", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .send(buildRegistrationPayload({ email: "session.student@example.com" }));
    const verifyToken = getSentEmails()[0].metadata!.token;
    await request(app).post("/api/v1/auth/verify-email").send({ token: verifyToken });

    // Login succeeds and sets refresh cookie; first login directs to /student/profile/
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: "session.student@example.com",
      password: "StrongPassword#2026",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.accessToken).toBeTruthy();
    expect(loginRes.body.data.redirectTo).toBe("/student/profile/");

    const initialCookie = loginRes.headers["set-cookie"][0];
    expect(initialCookie).toContain("ps_refresh_token=");

    // Rotate refresh token
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [initialCookie]);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeTruthy();
    const rotatedCookie = refreshRes.headers["set-cookie"][0];

    // Reusing initialCookie triggers security family revocation
    const reuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [initialCookie]);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("REFRESH_TOKEN_REUSED");

    // Subsequent refresh using rotatedCookie is now also revoked!
    const afterFamilyRevoke = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [rotatedCookie]);
    expect(afterFamilyRevoke.status).toBe(401);

    // Password reset revokes active sessions and accepts new password
    const newLogin = await request(app).post("/api/v1/auth/login").send({
      email: "session.student@example.com",
      password: "StrongPassword#2026",
    });
    expect(newLogin.body.data.redirectTo).toBe("/student/");
    const activeCookie = newLogin.headers["set-cookie"][0];

    await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "session.student@example.com" });
    const resetEmail = getSentEmails().find((e) => e.template === "password_reset");
    expect(resetEmail).toBeDefined();

    const resetRes = await request(app).post("/api/v1/auth/reset-password").send({
      token: resetEmail!.metadata!.token,
      password: "NewStrongPassword#2027",
      confirmPassword: "NewStrongPassword#2027",
    });
    expect(resetRes.status).toBe(200);

    // Prior session was revoked by password reset
    const staleRefresh = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", [activeCookie]);
    expect(staleRefresh.status).toBe(401);

    // Lockout after 5 failed password attempts
    for (let i = 0; i < 4; i += 1) {
      const fail = await request(app).post("/api/v1/auth/login").send({
        email: "session.student@example.com",
        password: "WrongPassword#123",
      });
      expect(fail.status).toBe(401);
    }
    const fifthFail = await request(app).post("/api/v1/auth/login").send({
      email: "session.student@example.com",
      password: "WrongPassword#123",
    });
    expect(fifthFail.status).toBe(403);
    expect(fifthFail.body.error.code).toBe("ACCOUNT_LOCKED");
  });

  it("enforces mandatory TOTP MFA setup and login for privileged admin accounts", async () => {
    const passwordHash = await hashPassword("AdminSecret#2026");
    const adminUser = await UserModel.create({
      email: "superadmin@physiosphere.in",
      passwordHash,
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      emailVerifiedAt: new Date(),
      status: "active",
      mfaRequired: true,
      mfaEnabled: false,
    });
    await AdminProfileModel.create({
      userId: adminUser._id,
      fullName: "Dr. Khyati Shah",
      department: "Executive",
      designation: "Founder & Super Admin",
    });

    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: "superadmin@physiosphere.in",
      password: "AdminSecret#2026",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.mfaRequired).toBe(true);
    expect(loginRes.body.data.mfaSetupRequired).toBe(true);
    expect(loginRes.body.data.accessToken).toBeUndefined();

    const mfaToken = loginRes.body.data.mfaToken as string;
    const setupRes = await request(app)
      .post("/api/v1/auth/mfa/setup")
      .send({ mfaToken });
    expect(setupRes.status).toBe(200);
    const secret = setupRes.body.data.secretManual as string;

    const totp = new OTPAuth.TOTP({
      issuer: "PhysioSphere Admin",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });
    const code = totp.generate();

    const verifySetupRes = await request(app)
      .post("/api/v1/auth/mfa/verify-setup")
      .send({ mfaToken, code });
    expect(verifySetupRes.status).toBe(200);
    expect(verifySetupRes.body.data.mfaEnabled).toBe(true);
    expect(verifySetupRes.body.data.recoveryCodes).toHaveLength(8);
    expect(verifySetupRes.body.data.accessToken).toBeTruthy();

    // Subsequent login requires MFA challenge and accepts recovery code once
    const login2 = await request(app).post("/api/v1/auth/login").send({
      email: "superadmin@physiosphere.in",
      password: "AdminSecret#2026",
    });
    expect(login2.body.data.mfaRequired).toBe(true);
    expect(login2.body.data.mfaSetupRequired).toBe(false);

    const recoveryCode = verifySetupRes.body.data.recoveryCodes[0] as string;
    const mfaLogin = await request(app)
      .post("/api/v1/auth/mfa/verify-login")
      .send({ mfaToken: login2.body.data.mfaToken, code: recoveryCode });
    expect(mfaLogin.status).toBe(200);
    expect(mfaLogin.body.data.accessToken).toBeTruthy();

    // Reusing the same recovery code fails
    const login3 = await request(app).post("/api/v1/auth/login").send({
      email: "superadmin@physiosphere.in",
      password: "AdminSecret#2026",
    });
    const reuseRecovery = await request(app)
      .post("/api/v1/auth/mfa/verify-login")
      .send({ mfaToken: login3.body.data.mfaToken, code: recoveryCode });
    expect(reuseRecovery.status).toBe(401);
  });

  it("persists public leads to MongoDB and blocks duplicate rapid submissions", async () => {
    const payload = {
      fullName: "Priya Nair",
      normalizedPhone: "+919820012345",
      email: "priya.nair@example.com",
      cityState: "Kochi, Kerala",
      qualification: "BPT Graduate",
      preferredPathway: "DHA",
    };

    const res1 = await request(app).post("/api/v1/leads").send(payload);
    expect(res1.status).toBe(201);
    expect(res1.body.data.persisted).toBe(true);
    expect(res1.body.data.leadId).toMatch(/^PS-/);

    const res2 = await request(app).post("/api/v1/leads").send(payload);
    expect(res2.status).toBe(409);
    expect(res2.body.error.code).toBe("DUPLICATE_LEAD");
  });

  it("validates and persists structured full address fields on student registration and login", async () => {
    // Rejects invalid 4-digit Indian PIN code and missing structured fields
    const badIndianPin = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Dr. Rohan Joshi",
        age: 26,
        gender: "male",
        addressLine1: "Flat 301, Sapphire Towers",
        streetAddress: "FC Road, Shivajinagar",
        city: "Pune",
        state: "Maharashtra",
        pinCode: "1234",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9876543210",
        email: "rohan.badpin@example.com",
        destinationDecision: "decided",
        targetCountryCode: "CA",
        password: "StrongPassword#2026",
        confirmPassword: "StrongPassword#2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(badIndianPin.status).toBe(422);

    // Rejects missing streetAddress when submitting structured fields
    const missingStreet = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Dr. Rohan Joshi",
        age: 26,
        gender: "male",
        addressLine1: "Flat 301, Sapphire Towers",
        city: "Pune",
        state: "Maharashtra",
        pinCode: "411004",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9876543210",
        email: "rohan.missingstreet@example.com",
        destinationDecision: "decided",
        targetCountryCode: "CA",
        password: "StrongPassword#2026",
        confirmPassword: "StrongPassword#2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(missingStreet.status).toBe(422);

    // Valid Indian registration with all 6 address fields
    const indiaReg = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Dr. Meera Iyer",
        age: 24,
        gender: "female",
        addressLine1: "Flat 301, Sapphire Towers",
        streetAddress: "FC Road, Shivajinagar",
        city: "Pune",
        state: "Maharashtra",
        pinCode: "411004",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9876500001",
        email: "meera.fulladdr@example.com",
        destinationDecision: "decided",
        targetCountryCode: "CA",
        password: "StrongPassword#2026",
        confirmPassword: "StrongPassword#2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(indiaReg.status).toBe(201);

    const verificationToken = getSentEmails()[0].metadata!.token as string;
    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: verificationToken });
    expect(verifyRes.status).toBe(200);

    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: "meera.fulladdr@example.com",
      password: "StrongPassword#2026",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.studentProfile).toMatchObject({
      addressLine1: "Flat 301, Sapphire Towers",
      streetAddress: "FC Road, Shivajinagar",
      city: "Pune",
      state: "Maharashtra",
      pinCode: "411004",
      residentialCountry: "India",
      residentialAddress:
        "Flat 301, Sapphire Towers, FC Road, Shivajinagar, Pune, Maharashtra, 411004",
    });

    // Valid Canadian registration with alphanumeric postal code
    const canadaReg = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Liam Patel",
        age: 27,
        gender: "male",
        addressLine1: "Unit 1408, Harbourview Condos",
        streetAddress: "215 Queens Quay W",
        city: "Toronto",
        state: "Ontario",
        pinCode: "M5V 2T6",
        residentialCountry: "Canada",
        phoneCountryCode: "+1",
        phoneNumber: "4165550199",
        email: "liam.fulladdr@example.com",
        destinationDecision: "not_decided",
        password: "StrongPassword#2026",
        confirmPassword: "StrongPassword#2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(canadaReg.status).toBe(201);
  });

  it("allows Admin to resend verification links for unverified students and rejects already-verified students", async () => {
    const adminUser = await UserModel.create({
      email: "admin.resend@physiosphere.in",
      passwordHash: await hashPassword("AdminSecret#2026"),
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: "admin.resend@physiosphere.in",
      password: "AdminSecret#2026",
    });
    expect(loginRes.status).toBe(200);

    // Wait: admin has mfaEnabled true with no secret -> set secret & get token via signAccessToken or createAdminSession helper
    const studentReg = await request(app)
      .post("/api/v1/auth/register")
      .send(buildRegistrationPayload({ email: "pending.student@example.com" }));
    expect(studentReg.status).toBe(201);
    const oldToken = getSentEmails()[0].metadata!.token as string;
    const studentUser = await UserModel.findOne({ email: "pending.student@example.com" }).lean();
    expect(studentUser).toBeTruthy();

    // Sign an access token for the seeded super_admin
    const { signAccessToken } = await import("../../src/utils/tokens");
    const adminToken = signAccessToken({
      sub: String(adminUser._id),
      email: adminUser.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const resendRes = await request(app)
      .post(`/api/v1/admin/students/${String(studentUser!._id)}/resend-verification`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(resendRes.status).toBe(200);
    expect(resendRes.body.data.sent).toBe(true);
    expect(resendRes.body.data.email).toBe("pending.student@example.com");

    const sent = getSentEmails();
    expect(sent).toHaveLength(2);
    const freshToken = sent[1].metadata!.token as string;
    expect(freshToken).not.toBe(oldToken);

    // Old token is invalidated
    const oldVerify = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: oldToken });
    expect(oldVerify.status).toBe(400);

    // Fresh token verifies student cleanly
    const freshVerify = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token: freshToken });
    expect(freshVerify.status).toBe(200);

    // Resending again after student is verified returns 400 EMAIL_ALREADY_VERIFIED
    const repeatResend = await request(app)
      .post(`/api/v1/admin/students/${String(studentUser!._id)}/resend-verification`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(repeatResend.status).toBe(400);
    expect(repeatResend.body.error.code).toBe("EMAIL_ALREADY_VERIFIED");
  });
});
