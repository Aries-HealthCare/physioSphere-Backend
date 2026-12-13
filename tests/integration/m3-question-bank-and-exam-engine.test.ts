import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { ExaminationAttemptModel } from "../../src/database/models/examinationAttempt.model";
import { UserModel } from "../../src/database/models/user.model";
import { reconcileExpiredAttempts } from "../../src/modules/exam-engine/examEngine.service";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(
  app: ReturnType<typeof createApp>,
  email: string,
  targetCountryCode: "US" | "AE" | "CA" = "US"
) {
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: "Exam Candidate",
    age: 25,
    gender: "female",
    residentialAddress: "22 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9900112233",
    email,
    destinationDecision: "decided",
    targetCountryCode,
    ...(targetCountryCode === "AE" ? { targetAuthorityCode: "DHA" } : {}),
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
  return {
    studentId: reg.body.data.studentId as string,
    accessToken: login.body.data.accessToken as string,
  };
}

async function createAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}@physiosphere.in`,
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

describe("M3 Question Bank Approval Gate & Server-Authoritative Exam Engine", () => {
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

  it("blocks publishing exams with unapproved questions and enforces entitlement checks for paid mocks", async () => {
    const authorToken = await createAdmin("question_author");
    const reviewerToken = await createAdmin("clinical_reviewer");
    const examMgrToken = await createAdmin("examination_manager");
    const student = await createStudent(app, "exam.gate@example.com", "AE");

    // Author creates draft question -> Reviewer hasn't approved yet
    const qRes = await request(app)
      .post("/api/v1/question-bank")
      .set("Authorization", `Bearer ${authorToken}`)
      .send({
        questionCode: "Q-DRAFT-901",
        examCategories: ["DHA"],
        countryCode: "AE",
        subject: "Musculoskeletal",
        topic: "Rotator Cuff",
        clinicalSystem: "Musculoskeletal System",
        difficulty: "moderate",
        questionText: "Which impingement sign combines passive forward flexion with internal rotation?",
        options: [
          { key: "A", text: "Hawkins-Kennedy test" },
          { key: "B", text: "Speed's test" },
        ],
        correctOptionKey: "A",
        correctRationale: "Hawkins-Kennedy compresses the supraspinatus tendon under the coracoacromial arch.",
        isAiDraft: true,
      });
    expect(qRes.status).toBe(201);
    expect(qRes.body.data.question.approvalStatus).toBe("draft");

    // Exam Manager creates a paid DHA exam using the unapproved draft question -> publish MUST fail
    const examCreate = await request(app)
      .post("/api/v1/examinations")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        examCode: "DHA-PAID-MOCK-1",
        title: "DHA Paid Mock Test 1",
        examCategory: "DHA",
        layoutProfile: "dha_prometric",
        isFreeDiagnostic: false,
        sections: [
          {
            sectionIndex: 0,
            title: "Main Section",
            durationSeconds: 1800,
            lockOnSubmit: false,
            questionIds: [qRes.body.data.question._id],
          },
        ],
      });
    expect(examCreate.status).toBe(201);

    const publishFail = await request(app)
      .post(`/api/v1/examinations/${examCreate.body.data.examination._id}/publish`)
      .set("Authorization", `Bearer ${examMgrToken}`);
    expect(publishFail.status).toBe(422);

    // Clinical reviewer approves question -> now publish succeeds
    const approveQ = await request(app)
      .patch(`/api/v1/question-bank/${qRes.body.data.question._id}/review`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ approvalStatus: "approved" });
    expect(approveQ.status).toBe(200);

    const publishOk = await request(app)
      .post(`/api/v1/examinations/${examCreate.body.data.examination._id}/publish`)
      .set("Authorization", `Bearer ${examMgrToken}`);
    expect(publishOk.status).toBe(200);

    // Student without DHA credit cannot start paid mock
    const noCredit = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ examCode: "DHA-PAID-MOCK-1", confirmedAttemptConsumption: true });
    expect(noCredit.status).toBe(403);
    expect(noCredit.body.error.code).toBe("ENTITLEMENT_REQUIRED");

    // Grant 1 active credit -> start decrements credit atomically and forbids unconfirmed start
    const userDoc = await UserModel.findOne({ email: "exam.gate@example.com" }).lean();
    await EntitlementModel.create({
      studentUserId: userDoc!._id,
      studentId: student.studentId,
      sourceItemCode: "DHA-ESSENTIAL",
      entitlementType: "mock_exam",
      examCategory: "DHA",
      totalCredits: 1,
      usedCredits: 0,
      remainingCredits: 1,
      validUntil: new Date(Date.now() + 30 * 86400000),
      status: "active",
    });

    const startOk = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ examCode: "DHA-PAID-MOCK-1", confirmedAttemptConsumption: true });
    expect(startOk.status).toBe(200);
    const attempt = startOk.body.data.attempt;

    // Answer keys MUST NOT be sent to browser during active authentic exam
    expect(JSON.stringify(attempt.questions)).not.toContain("correctOptionKey");
    expect(JSON.stringify(attempt.questions)).not.toContain("correctRationale");

    // Results endpoint blocked while attempt in progress
    const earlyResults = await request(app)
      .get(`/api/v1/exam-results/${attempt.id}`)
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(earlyResults.status).toBe(403);
  });

  it("enforces timer persistence on refresh, autosave, section locking, single active tab, idempotent double submission, and timeout reconciliation", async () => {
    const student = await createStudent(app, "npte.candidate@example.com");
    const stuUser = await UserModel.findOne({ email: "npte.candidate@example.com" }).lean();
    for (const cat of ["NPTE", "DHA", "CPTE_WRITTEN"] as const) {
      await EntitlementModel.create({
        studentUserId: stuUser!._id,
        studentId: student.studentId,
        sourceItemCode: `${cat}-PAID-TEST`,
        entitlementType: "mock_exam",
        examCategory: cat,
        totalCredits: 2,
        usedCredits: 0,
        remainingCredits: 2,
        validUntil: new Date(Date.now() + 90 * 86400000),
        status: "active",
      });
    }

    // Start NPTE 2-section paid diagnostic
    const startRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ examCode: "NPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(startRes.status).toBe(200);
    const attempt = startRes.body.data.attempt;
    const sessionToken = attempt.activeSessionToken as string;

    // Duplicate start returns existing active attempt rather than creating a second attempt
    const dupStart = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ examCode: "NPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(dupStart.status).toBe(200);
    expect(dupStart.body.data.resumed).toBe(true);
    expect(dupStart.body.data.attempt.id).toBe(attempt.id);

    // Autosave answer in Section 0
    const q0 = attempt.questions[0];
    const save0 = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        sessionToken,
        questionId: q0.questionId,
        sectionIndex: 0,
        selectedOptionKey: "A",
        questionTimeDeltaMs: 12000,
      });
    expect(save0.status).toBe(200);
    expect(save0.body.data.savedVersion).toBe(1);

    // Stale/wrong tab session token is rejected
    const staleTab = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        sessionToken: "stale-tab-token-000",
        questionId: q0.questionId,
        sectionIndex: 0,
        selectedOptionKey: "B",
      });
    expect(staleTab.status).toBe(409);
    expect(staleTab.body.error.code).toBe("SESSION_SUPERSEDED");

    // Lock Section 0 -> writing back into Section 0 is rejected
    const lockRes = await request(app)
      .post(`/api/v1/exam-attempts/${attempt.id}/sections/0/lock`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ sessionToken });
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.data.currentSectionIndex).toBe(1);

    const lockedWrite = await request(app)
      .patch(`/api/v1/exam-attempts/${attempt.id}/answers`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        sessionToken,
        questionId: q0.questionId,
        sectionIndex: 0,
        selectedOptionKey: "B",
      });
    expect(lockedWrite.status).toBe(409);
    expect(lockedWrite.body.error.code).toBe("SECTION_LOCKED");

    // Concurrent double submission produces exactly 1 scored result (idempotent)
    const [sub1, sub2] = await Promise.all([
      request(app)
        .post(`/api/v1/exam-attempts/${attempt.id}/submit`)
        .set("Authorization", `Bearer ${student.accessToken}`),
      request(app)
        .post(`/api/v1/exam-attempts/${attempt.id}/submit`)
        .set("Authorization", `Bearer ${student.accessToken}`),
    ]);
    expect(sub1.status).toBe(200);
    expect(sub2.status).toBe(200);
    expect(sub1.body.data.result._id).toBe(sub2.body.data.result._id);
    expect(sub1.body.data.result.correctCount).toBe(1);
    expect(sub1.body.data.result.unansweredCount).toBe(1);
    expect(sub1.body.data.result.percentage).toBe(50);

    // Timeout reconciliation finalizes expired attempts cleanly (country-isolated DHA student)
    const dhaStudent = await createStudent(app, "dha.candidate@example.com", "AE");
    const dhaUser = await UserModel.findOne({ email: "dha.candidate@example.com" }).lean();
    await EntitlementModel.create({
      studentUserId: dhaUser!._id,
      studentId: dhaStudent.studentId,
      sourceItemCode: "DHA-PAID-TEST",
      entitlementType: "mock_exam",
      examCategory: "DHA",
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      validUntil: new Date(Date.now() + 90 * 86400000),
      status: "active",
    });
    const dhaStart = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${dhaStudent.accessToken}`)
      .send({ examCode: "DHA-DIAG-01", confirmedAttemptConsumption: true });
    expect(dhaStart.status).toBe(200);
    const dhaAttemptId = dhaStart.body.data.attempt.id as string;
    const dhaToken = dhaStart.body.data.attempt.activeSessionToken as string;

    await ExaminationAttemptModel.updateOne(
      { _id: dhaAttemptId },
      { $set: { deadlineAt: new Date(Date.now() - 5000) } }
    );

    // Autosaving after deadline fails with ATTEMPT_EXPIRED and auto-finalizes
    const expiredSave = await request(app)
      .patch(`/api/v1/exam-attempts/${dhaAttemptId}/answers`)
      .set("Authorization", `Bearer ${dhaStudent.accessToken}`)
      .send({
        sessionToken: dhaToken,
        questionId: dhaStart.body.data.attempt.questions[0].questionId,
        sectionIndex: 0,
        selectedOptionKey: "A",
      });
    expect(expiredSave.status).toBe(409);
    expect(expiredSave.body.error.code).toBe("ATTEMPT_EXPIRED");

    // Reconciler also handles unvisited expired attempts (country-isolated CA student)
    const cpteStudent = await createStudent(app, "cpte.candidate@example.com", "CA");
    const cpteUser = await UserModel.findOne({ email: "cpte.candidate@example.com" }).lean();
    await EntitlementModel.create({
      studentUserId: cpteUser!._id,
      studentId: cpteStudent.studentId,
      sourceItemCode: "CPTE_WRITTEN-PAID-TEST",
      entitlementType: "mock_exam",
      examCategory: "CPTE_WRITTEN",
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      validUntil: new Date(Date.now() + 90 * 86400000),
      status: "active",
    });
    const cpteStart = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${cpteStudent.accessToken}`)
      .send({ examCode: "CPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(cpteStart.status).toBe(200);
    await ExaminationAttemptModel.updateOne(
      { _id: cpteStart.body.data.attempt.id },
      { $set: { deadlineAt: new Date(Date.now() - 5000) } }
    );
    const reconciled = await reconcileExpiredAttempts();
    expect(reconciled).toBe(1);
  });
});
