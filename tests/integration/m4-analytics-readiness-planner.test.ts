import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { ExaminationResultModel } from "../../src/database/models/examinationResult.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(app: ReturnType<typeof createApp>, email: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: "Readiness Planner Student",
    age: 25,
    gender: "female",
    residentialAddress: "21 Koregaon Park, Pune",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9822012345",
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
  return {
    token: login.body.data.accessToken as string,
    userId: login.body.data.user.id as string,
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
  await AdminProfileModel.create({ userId: user._id, fullName: `Faculty ${roleKey}` });
  return {
    token: signAccessToken({
      sub: String(user._id),
      email: user.email,
      accountType: "admin",
      roleKeys: [roleKey],
    }),
    userId: String(user._id),
  };
}

describe("M4: Performance Analytics, Explainable Readiness & Intelligent Study Planner", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("evaluates insufficient_data initially, computes explainable readiness + analytics after a real exam attempt, preserves original scores when mentor adds an assessment, and supports mentor-editable study plans", async () => {
    const student = await createStudent(app, "readiness-student@example.com");
    const superAdmin = await createAdmin("super_admin");
    const mentor = await createAdmin("clinical_mentor");

    // 1. Initial readiness is insufficient_data with zero fictional numbers
    const initialReadiness = await request(app)
      .get("/api/v1/readiness/me?examCategory=NPTE")
      .set("Authorization", `Bearer ${student.token}`);
    expect(initialReadiness.status).toBe(200);
    expect(initialReadiness.body.data.assessment.classification).toBe("insufficient_data");
    expect(initialReadiness.body.data.assessment.disclaimer).toContain(
      "not an official pass probability"
    );

    // 2. Grant paid NPTE diagnostic credit, start NPTE simulation, autosave answer, submit
    const stuUser = await UserModel.findOne({ email: "readiness-student@example.com" }).lean();
    const stuProfile = await StudentProfileModel.findOne({ userId: stuUser!._id }).lean();
    await EntitlementModel.create({
      studentUserId: stuUser!._id,
      studentId: stuProfile!.studentId,
      sourceItemCode: "DIAG-NPTE",
      entitlementType: "mock_exam",
      examCategory: "NPTE",
      totalCredits: 1,
      usedCredits: 0,
      remainingCredits: 1,
      validUntil: new Date(Date.now() + 90 * 86400000),
      status: "active",
    });

    const startRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${student.token}`)
      .send({ examCode: "NPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(startRes.status).toBe(200);
    const attemptId = startRes.body.data.attempt.id;
    const sessionToken = startRes.body.data.attempt.activeSessionToken;
    const firstQ = startRes.body.data.attempt.questions[0];

    await request(app)
      .patch(`/api/v1/exam-attempts/${attemptId}/answers`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        sessionToken,
        questionId: firstQ.questionId,
        sectionIndex: firstQ.sectionIndex ?? 0,
        selectedOptionKey: "A",
        questionTimeDeltaMs: 42_000,
      });

    const submitRes = await request(app)
      .post(`/api/v1/exam-attempts/${attemptId}/submit`)
      .set("Authorization", `Bearer ${student.token}`)
      .send();
    expect(submitRes.status).toBe(200);
    const originalScore = submitRes.body.data.result.rawScore;
    const originalPct = submitRes.body.data.result.percentage;

    // 3. Re-evaluate readiness + check analytics endpoint
    const evaluatedRes = await request(app)
      .get("/api/v1/readiness/me?examCategory=NPTE")
      .set("Authorization", `Bearer ${student.token}`);
    expect(evaluatedRes.status).toBe(200);
    expect(evaluatedRes.body.data.assessment.factors.completedAttempts).toBe(1);
    expect(evaluatedRes.body.data.assessment.factorExplanations.length).toBeGreaterThan(1);
    expect(["foundation_required", "needs_improvement", "progressing"]).toContain(
      evaluatedRes.body.data.assessment.classification
    );

    const analyticsRes = await request(app)
      .get("/api/v1/analytics/me?examCategory=NPTE")
      .set("Authorization", `Bearer ${student.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.summary.authenticCompletedCount).toBe(1);
    expect(analyticsRes.body.data.scoreTrend).toHaveLength(1);

    // 4. Assign mentor, add separate mentor readiness assessment, confirm exam result untouched
    await request(app)
      .post("/api/v1/mentors/assignments")
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({
        studentUserId: student.userId,
        mentorUserId: mentor.userId,
        assignmentRole: "clinical_mentor",
      });

    const mentorAssessRes = await request(app)
      .post(`/api/v1/readiness/${student.userId}/mentor-assessment`)
      .set("Authorization", `Bearer ${mentor.token}`)
      .send({
        examCategory: "NPTE",
        assessmentLabel: "Needs Cardiopulmonary Drill",
        comments: "Strong MSK reasoning; reinforce cardiopulmonary contraindication thresholds.",
      });
    expect(mentorAssessRes.status).toBe(200);
    expect(mentorAssessRes.body.data.assessment.mentorAssessment.assessmentLabel).toBe(
      "Needs Cardiopulmonary Drill"
    );

    const dbResult = await ExaminationResultModel.findOne({ attemptId }).lean();
    expect(dbResult?.rawScore).toBe(originalScore);
    expect(dbResult?.percentage).toBe(originalPct);

    // 5. Generate Study Plan, student completes a task, mentor adds a custom task
    const genPlanRes = await request(app)
      .post("/api/v1/study-planner/generate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({ examCategory: "NPTE", availableHoursPerWeek: 16 });
    expect(genPlanRes.status).toBe(201);
    const planId = genPlanRes.body.data.plan._id;
    const firstTaskId = genPlanRes.body.data.plan.tasks[0]._id;

    const completeTaskRes = await request(app)
      .patch(`/api/v1/study-planner/${planId}/tasks/${firstTaskId}`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({ status: "completed" });
    expect(completeTaskRes.status).toBe(200);
    expect(completeTaskRes.body.data.task.status).toBe("completed");

    const mentorAddTaskRes = await request(app)
      .post(`/api/v1/study-planner/${planId}/tasks`)
      .set("Authorization", `Bearer ${mentor.token}`)
      .send({
        title: "Cardiopulmonary Red-Flag Case Review",
        subject: "Cardiopulmonary",
        topic: "Exercise Contraindications",
        taskType: "mentor_task",
        priority: "high",
        dueDate: new Date(Date.now() + 86400_000).toISOString(),
        estimatedMinutes: 60,
      });
    expect(mentorAddTaskRes.status).toBe(201);

    // 6. Admin exam analytics reflects the completed attempt
    const adminExamAnalytics = await request(app)
      .get("/api/v1/analytics/examinations?examCategory=NPTE")
      .set("Authorization", `Bearer ${superAdmin.token}`);
    expect(adminExamAnalytics.status).toBe(200);
    expect(adminExamAnalytics.body.data.attemptsSummary.submitted).toBe(1);
    expect(adminExamAnalytics.body.data.scoreStats.evaluatedResults).toBe(1);
  });
});
