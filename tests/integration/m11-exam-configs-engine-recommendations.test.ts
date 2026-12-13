import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedMasterCatalogue } from "../../src/database/seeds/seedCatalogue";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}-m11@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: roleKey });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

async function createPaidUsStudent(app: ReturnType<typeof createApp>, email: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: "M11 Candidate",
    age: 26,
    gender: "female",
    residentialAddress: "24 Park Street, Kolkata",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9830011223",
    email,
    destinationDecision: "decided",
    targetCountryCode: "US",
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
  const accessToken = login.body.data.accessToken as string;
  const user = await UserModel.findOne({ email }).lean();
  const studentProf = await StudentProfileModel.findOne({ userId: user!._id }).lean();

  await EntitlementModel.create({
    studentUserId: user!._id,
    studentId: studentProf!.studentId,
    entitlementType: "mock_exam",
    sourceItemCode: "NPTE-ESSENTIAL",
    examCategory: "NPTE",
    totalCredits: 2,
    remainingCredits: 2,
    validityDays: 90,
    validFrom: new Date(),
    validUntil: new Date(Date.now() + 90 * 86400000),
    activatedAt: new Date(),
    status: "active",
  });

  return accessToken;
}

describe("M11 Exam Configurations, Server-Authoritative CBT Engine & Evidence-Based Coaching Recommendations", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedMasterCatalogue();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("serves 6 verified exam profiles (no UK HCPC written exam), allows RBAC-guarded config updates, executes full CBT session lifecycle with coaching recommendations, and exposes admin attempts monitor", async () => {
    const examMgrToken = await createAdmin("examination_manager");
    const supportToken = await createAdmin("support_executive");
    const studentToken = await createPaidUsStudent(app, "m11.npte@example.com");

    // 1. All 6 verified profiles returned, no invented HCPC exam
    const profilesRes = await request(app).get("/api/v1/examinations/profiles");
    expect(profilesRes.status).toBe(200);
    const cats = (profilesRes.body.data.profiles as { examCategory: string }[]).map(
      (p) => p.examCategory
    );
    expect(cats).toHaveLength(6);
    expect(cats).toEqual(
      expect.arrayContaining(["NPTE", "CPTE_WRITTEN", "APC_WRITTEN", "DHA", "DOH", "MOHAP"])
    );
    expect(cats).not.toContain("HCPC");

    // 2. PATCH /profiles/NPTE updates config for examination_manager & rejects support_executive
    const patchRes = await request(app)
      .patch("/api/v1/examinations/profiles/NPTE")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        defaultDurationMinutes: 275,
        breakPolicy: "Scheduled 15-minute midpoint break plus optional unscheduled breaks.",
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.profile.defaultDurationMinutes).toBe(275);

    const supportPatch = await request(app)
      .patch("/api/v1/examinations/profiles/NPTE")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ defaultDurationMinutes: 120 });
    expect(supportPatch.status).toBe(403);

    // 3. Student starts NPTE-DIAG-01 -> gets deadline & sessionToken, zero answer keys leaked
    const startRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({ examCode: "NPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(startRes.status).toBe(200);

    const attempt = startRes.body.data.attempt;
    expect(attempt.activeSessionToken).toBeTruthy();
    expect(attempt.deadlineAt).toBeTruthy();
    expect(attempt.questions.length).toBeGreaterThanOrEqual(1);
    const firstQuestion = attempt.questions[0];
    expect(firstQuestion.correctOptionKey).toBeUndefined();

    // 4. Autosave answer with per-question timing & check refresh persistence
    const saveRes = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        sessionToken: attempt.activeSessionToken,
        questionId: firstQuestion.questionId,
        sectionIndex: firstQuestion.sectionIndex ?? 0,
        selectedOptionKey: "B",
        isFlagged: true,
        questionTimeDeltaMs: 12000,
        isNewVisit: true,
        currentQuestionIndex: 0,
      });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.answer.selectedOptionKey).toBe("B");

    const stateRes = await request(app)
      .get(`/api/v1/exam-attempts/${attempt.id}/state`)
      .set("Authorization", `Bearer ${studentToken}`);
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.data.timing.remainingExamSeconds).toBeGreaterThan(0);

    // 5. Concurrent session protection: takeover invalidates old sessionToken
    const takeoverRes = await request(app)
      .post(`/api/v1/exam-attempts/${attempt.id}/takeover-session`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({});
    expect(takeoverRes.status).toBe(200);
    const newSessionToken = takeoverRes.body.data.activeSessionToken as string;
    expect(newSessionToken).not.toBe(attempt.activeSessionToken);

    const staleSave = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        sessionToken: attempt.activeSessionToken,
        questionId: firstQuestion.questionId,
        sectionIndex: 0,
        selectedOptionKey: "A",
      });
    expect(staleSave.status).toBe(409);

    // 6. Submit attempt & verify result + priced coaching recommendations + disclaimer
    const submitRes = await request(app)
      .post(`/api/v1/exam-attempts/${attempt.id}/submit`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({});
    expect(submitRes.status).toBe(200);

    const resultRes = await request(app)
      .get(`/api/v1/exam-results/${attempt.id}`)
      .set("Authorization", `Bearer ${studentToken}`);
    expect(resultRes.status).toBe(200);
    expect(resultRes.body.data.result.scoredQuestions).toBeGreaterThanOrEqual(1);
    expect(resultRes.body.data.result.readinessDisclaimer).toContain("does not guarantee");
    expect(Array.isArray(resultRes.body.data.result.coachingRecommendations)).toBe(true);
    expect(resultRes.body.data.result.coachingRecommendations.length).toBeGreaterThan(0);
    expect(resultRes.body.data.result.coachingRecommendations[0].prices.length).toBeGreaterThan(0);

    // 7. Admin attempts monitor returns submitted attempt for examination_manager & 403 for support
    const adminAttempts = await request(app)
      .get("/api/v1/exam-attempts/admin/list")
      .set("Authorization", `Bearer ${examMgrToken}`);
    expect(adminAttempts.status).toBe(200);
    expect(adminAttempts.body.data.summary.submitted).toBeGreaterThanOrEqual(1);
    expect(
      (adminAttempts.body.data.attempts as { attemptCode: string }[]).some(
        (a) => a.attemptCode === attempt.attemptCode
      )
    ).toBe(true);

    const supportAttempts = await request(app)
      .get("/api/v1/exam-attempts/admin/list")
      .set("Authorization", `Bearer ${supportToken}`);
    expect(supportAttempts.status).toBe(403);
  });
});
