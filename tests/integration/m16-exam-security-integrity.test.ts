import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(app: ReturnType<typeof createApp>, email: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: "Security Candidate",
    age: 26,
    gender: "female",
    residentialAddress: "14 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9845011223",
    email,
    destinationDecision: "decided",
    targetCountryCode: "CA",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });

  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });

  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });

  const profile = await StudentProfileModel.findOne({
    userId: login.body.data.user.id,
  }).lean();

  return {
    token: login.body.data.accessToken as string,
    userId: login.body.data.user.id as string,
    studentId: profile!.studentId,
  };
}

async function createStaff(roleKey: string, emailPrefix: string) {
  const user = await UserModel.create({
    email: `${emailPrefix}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    fullName: `Staff ${emailPrefix}`,
    designation: roleKey,
    department: "Exams",
    isActive: true,
  });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

describe("M16 Examination Security, Anti-Cache & Human Integrity Review", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedM3Data();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("sets no-store/X-Frame-Options headers, avoids auto-cheating flags on single focus loss, tracks concurrent sessions, and enforces audited human integrity review", async () => {
    const examMgrToken = await createStaff("examination_manager", "mgr.m16");
    const student = await createStudent(app, "sec.ca@example.com");

    await EntitlementModel.create({
      studentUserId: student.userId,
      studentId: student.studentId,
      sourceItemCode: "CPTE-SEC-PACK",
      entitlementType: "mock_exam",
      examCategory: "CPTE_WRITTEN",
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      purchasedQuantity: 1,
      validUntil: new Date(Date.now() + 90 * 86400_000),
      status: "active",
    });

    const startRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.token}`)
      .send({ examCode: "CPTE-DIAG-01", confirmedAttemptConsumption: true });

    expect(startRes.status).toBe(200);
    expect(startRes.headers["cache-control"]).toContain("no-store");
    expect(startRes.headers["x-frame-options"]).toBe("DENY");

    const attempt = startRes.body.data.attempt;
    expect(attempt.studentId).toBe(student.studentId);

    // 1. Single ordinary focus loss MUST NOT auto-classify as cheating
    const firstBlur = await request(app)
      .post(`/api/v1/exam-attempts/${attempt.id}/security-event`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        sessionToken: attempt.activeSessionToken,
        eventType: "window_blur",
        detail: "OS notification momentarily stole focus",
      });
    expect(firstBlur.status).toBe(200);
    expect(firstBlur.body.data.warningCount).toBe(1);
    expect(firstBlur.body.data.flaggedForReview).toBe(false);
    expect(firstBlur.body.data.reviewStatus).toBe("unreviewed");

    // 2. Stale session token triggers 409 SESSION_SUPERSEDED + logs concurrent session attempt
    const staleRes = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        sessionToken: "stale-tab-token-xyz",
        questionId: attempt.questions[0].questionId,
        sectionIndex: 0,
        selectedOptionKey: "A",
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe("SESSION_SUPERSEDED");

    // 3. Additional protection events accumulate until threshold >= 5 triggers review flag
    for (const ev of ["tab_switch", "fullscreen_exit", "copy_attempt", "screenshot_shortcut"] as const) {
      const evRes = await request(app)
        .post(`/api/v1/exam-attempts/${attempt.id}/security-event`)
        .set("Authorization", `Bearer ${student.token}`)
        .send({ sessionToken: attempt.activeSessionToken, eventType: ev });
      expect(evRes.status).toBe(200);
    }

    const adminList = await request(app)
      .get("/api/v1/exam-attempts/admin/list")
      .set("Authorization", `Bearer ${examMgrToken}`);
    expect(adminList.status).toBe(200);
    const row = adminList.body.data.attempts.find(
      (a: { _id: string }) => a._id === attempt.id
    );
    expect(row).toBeTruthy();
    expect(row.integritySummary.concurrentSessionCount).toBe(1);
    expect(row.integritySummary.warningCount).toBeGreaterThanOrEqual(5);
    expect(row.integritySummary.flaggedForReview).toBe(true);

    // 4. Student cannot invoke admin integrity review (403)
    const stuReview = await request(app)
      .post(`/api/v1/exam-attempts/admin/${attempt.id}/integrity-review`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({ reviewStatus: "cleared", reviewerNotes: "Self clearing attempt" });
    expect(stuReview.status).toBe(403);

    // 5. Examination Manager completes human integrity review ("cleared") & creates audit log
    const adminReview = await request(app)
      .post(`/api/v1/exam-attempts/admin/${attempt.id}/integrity-review`)
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        reviewStatus: "cleared",
        reviewerNotes: "Verified benign focus loss from OS system notification.",
      });
    expect(adminReview.status).toBe(200);
    expect(adminReview.body.data.integritySummary.reviewStatus).toBe("cleared");
    expect(adminReview.body.data.integritySummary.flaggedForReview).toBe(false);

    const auditEntry = await AuditLogModel.findOne({
      action: "EXAM_INTEGRITY_REVIEWED",
      resourceId: attempt.attemptCode,
    }).lean();
    expect(auditEntry).toBeTruthy();
  });
});
