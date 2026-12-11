import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { ExaminationAttemptModel } from "../../src/database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../src/database/models/examinationResult.model";
import { InternalNoteModel } from "../../src/database/models/internalNote.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("M6 Enterprise Super Admin CRM Backend APIs & Security", () => {
  const app = createApp();
  let superAdminToken = "";
  let superAdminUserId = "";
  let financeManagerToken = "";
  let srmToken = "";

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
    await seedM4Data();

    const pwHash = await hashPassword("AdminStrongPass#2026");

    const superAdmin = await UserModel.create({
      email: "super@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: superAdmin._id,
      fullName: "Super Admin Test",
      department: "Executive",
      designation: "Super Administrator",
      assignedCountryCodes: [],
      isActive: true,
    });
    superAdminUserId = String(superAdmin._id);
    superAdminToken = signAccessToken({
      sub: superAdminUserId,
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const finance = await UserModel.create({
      email: "finance@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["finance_manager"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    financeManagerToken = signAccessToken({
      sub: String(finance._id),
      email: finance.email,
      accountType: "admin",
      roleKeys: ["finance_manager"],
    });

    const srm = await UserModel.create({
      email: "srm@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["student_relationship_manager"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    srmToken = signAccessToken({
      sub: String(srm._id),
      email: srm.email,
      accountType: "admin",
      roleKeys: ["student_relationship_manager"],
    });
  });

  it("onboards decided & undecided students safely, updates separate verifications, executes safe bulk actions, and evaluates tags/segments", async () => {
    // 1. Onboard Decided UAE DHA student
    const createDecided = await request(app)
      .post("/api/v1/admin/students")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        fullName: "Dr. Aisha Nair",
        email: "aisha.nair@example.com",
        age: 26,
        gender: "female",
        residentialAddress: "MG Road, Kochi",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9876501234",
        destinationDecision: "decided",
        targetCountryCode: "AE",
        targetAuthorityCode: "DHA",
        tags: ["dha-aspirant"],
        onboardingNote: "Confidential staff note: BPT 2023 graduate.",
        sendInviteEmail: true,
      });

    expect(createDecided.status).toBe(201);
    const decidedStudent = createDecided.body.data.student;
    expect(decidedStudent.studentId).toMatch(/^PS-\d{4}-\d{6}$/);
    expect(decidedStudent.emailVerified).toBe(false);
    expect(decidedStudent.accountStatus).toBe("pending_verification");
    expect(decidedStudent.targetAuthorityCode).toBe("DHA");

    // Confirm role stays student in DB & invite email sent
    const userDoc = await UserModel.findById(decidedStudent.studentUserId).lean();
    expect(userDoc?.roleKeys).toEqual(["student"]);
    expect(userDoc?.accountType).toBe("student");
    expect(getSentEmails().some((e) => e.to === "aisha.nair@example.com")).toBe(true);
    const noteCount = await InternalNoteModel.countDocuments({
      studentUserId: decidedStudent.studentUserId,
    });
    expect(noteCount).toBe(1);

    // 2. Onboard Not Decided student — destination fields must stay cleared
    const createUndecided = await request(app)
      .post("/api/v1/admin/students")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        fullName: "Dr. Rohan Kulkarni",
        email: "rohan.k@example.com",
        age: 25,
        gender: "male",
        residentialAddress: "FC Road, Pune",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9811122233",
        destinationDecision: "not_decided",
        targetCountryCode: "US",
      });
    expect(createUndecided.status).toBe(201);
    const undecidedStudent = createUndecided.body.data.student;
    expect(undecidedStudent.targetCountryCode).toBeNull();
    expect(undecidedStudent.targetAuthorityCode).toBeNull();
    expect(undecidedStudent.tags).toContain("destination-undecided");

    // 3. Separate verification statuses (must NOT alter emailVerified!)
    const verifyUpdate = await request(app)
      .patch(`/api/v1/admin/students/${decidedStudent.studentUserId}/verifications`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        profileVerificationStatus: "verified",
        academicVerificationStatus: "correction_required",
        reason: "Degree transcript page 2 blurry; passport identity checked.",
      });
    expect(verifyUpdate.status).toBe(200);
    expect(verifyUpdate.body.data.profileVerificationStatus).toBe("verified");
    expect(verifyUpdate.body.data.academicVerificationStatus).toBe("correction_required");
    const stillUnverifiedEmail = await UserModel.findById(decidedStudent.studentUserId).lean();
    expect(stillUnverifiedEmail?.emailVerified).toBe(false);

    // 4. Bulk Preview + Execute (add_tags & reject unsupported delete)
    const previewRes = await request(app)
      .post("/api/v1/admin/students/bulk/preview")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        action: "add_tags",
        studentUserIds: [decidedStudent.studentUserId, undecidedStudent.studentUserId],
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.totalMatched).toBe(2);

    const execRes = await request(app)
      .post("/api/v1/admin/students/bulk/execute")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        action: "add_tags",
        studentUserIds: [decidedStudent.studentUserId, undecidedStudent.studentUserId],
        tags: ["priority-cohort"],
        reason: "Assign January coaching cohort tag",
      });
    expect(execRes.status).toBe(200);
    expect(execRes.body.data.succeeded).toBe(2);

    const badBulk = await request(app)
      .post("/api/v1/admin/students/bulk/execute")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        action: "delete_accounts",
        studentUserIds: [decidedStudent.studentUserId],
        reason: "Should be blocked",
      });
    expect(badBulk.status).toBe(422);

    // 5. Tags & Dynamic Segment Evaluation
    const tagCreate = await request(app)
      .post("/api/v1/admin/tags")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ name: "Priority Cohort", color: "#D4AF37", description: "Priority cohort tag" });
    expect(tagCreate.status).toBe(201);

    const tagsList = await request(app)
      .get("/api/v1/admin/tags")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(tagsList.status).toBe(200);
    const priorityTag = tagsList.body.data.tags.find(
      (t: { slug: string }) => t.slug === "priority-cohort"
    );
    expect(priorityTag?.studentCount).toBe(2);

    const evalRes = await request(app)
      .post("/api/v1/admin/segments/evaluate")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        matchMode: "all",
        rules: [
          { field: "tag", operator: "equals", value: "priority-cohort" },
          { field: "targetCountryCode", operator: "equals", value: "AE" },
        ],
      });
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.data.totalMatched).toBe(1);
    expect(evalRes.body.data.preview[0].studentId).toBe(decidedStudent.studentId);

    // 6. CRM filtered student list with KPIs
    const crmRes = await request(app)
      .get("/api/v1/dashboard/crm/students?tab=decided&tag=priority-cohort")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(crmRes.status).toBe(200);
    expect(crmRes.body.data.students).toHaveLength(1);
    expect(crmRes.body.data.kpis.total).toBe(2);
    expect(crmRes.body.data.kpis.decided).toBe(1);
    expect(crmRes.body.data.kpis.notDecided).toBe(1);
  });

  it("enforces last Super Admin protection, permission-scoped global search, interventions scan, honest system health, and revenue targets", async () => {
    // 1. Protect last active Super Admin from suspension or role removal
    const suspendLast = await request(app)
      .patch(`/api/v1/admin/users/${superAdminUserId}/status`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ status: "suspended", reason: "Self lock attempt" });
    expect(suspendLast.status).toBe(409);
    expect(suspendLast.body.error.code).toBe("LAST_SUPER_ADMIN_PROTECTED");

    const demoteLast = await request(app)
      .patch(`/api/v1/admin/users/${superAdminUserId}/roles`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ roleKeys: ["operations_admin"], reason: "Try removing super_admin" });
    expect(demoteLast.status).toBe(409);
    expect(demoteLast.body.error.code).toBe("LAST_SUPER_ADMIN_PROTECTED");

    // 2. Create a student to test permission-isolated search + intervention scan
    const createdStudentRes = await request(app)
      .post("/api/v1/admin/students")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        fullName: "Dr. Kabir Sharma",
        email: "kabir.sharma@example.com",
        age: 27,
        gender: "male",
        residentialAddress: "Bandra West, Mumbai",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9820098200",
        destinationDecision: "decided",
        targetCountryCode: "US",
      });
    const kabir = createdStudentRes.body.data.student;

    // Permission-scoped Global Search
    const finSearch = await request(app)
      .get("/api/v1/admin/search?q=Kabir")
      .set("Authorization", `Bearer ${financeManagerToken}`);
    expect(finSearch.status).toBe(200);
    // Finance manager lacks students:read so student matches must stay empty
    expect(finSearch.body.data.students).toEqual([]);

    const srmSearch = await request(app)
      .get("/api/v1/admin/search?q=Kabir")
      .set("Authorization", `Bearer ${srmToken}`);
    expect(srmSearch.status).toBe(200);
    expect(srmSearch.body.data.students).toHaveLength(1);
    expect(srmSearch.body.data.orders).toEqual([]);

    // 3. Intervention Scan on timed-out exam + low score result
    const sp = await StudentProfileModel.findOne({ studentId: kabir.studentId }).lean();
    expect(sp).toBeTruthy();

    const fakeExamId = kabir.studentUserId;
    const attempt = await ExaminationAttemptModel.create({
      attemptCode: "ATT-M6-001",
      studentUserId: kabir.studentUserId,
      studentId: kabir.studentId,
      examinationId: fakeExamId,
      examCode: "NPTE-MOCK-1",
      examCategory: "NPTE",
      layoutProfile: "npte_fsbpt",
      mode: "authentic",
      activeSessionToken: "tok-m6-1",
      status: "timed_out",
      startedAt: new Date(Date.now() - 3600_000),
      deadlineAt: new Date(Date.now() - 60_000),
      sectionsState: [],
      frozenQuestionsSnapshot: [],
    });

    await ExaminationResultModel.create({
      attemptId: attempt._id,
      studentUserId: kabir.studentUserId,
      studentId: kabir.studentId,
      examCode: "NPTE-MOCK-1",
      examTitle: "NPTE Mock Paper 1",
      examCategory: "NPTE",
      mode: "authentic",
      totalQuestions: 10,
      scoredQuestions: 10,
      correctCount: 4,
      incorrectCount: 6,
      unansweredCount: 0,
      rawScore: 4,
      percentage: 40,
      internalBenchmarkPercent: 70,
      meetsInternalBenchmark: false,
      totalDurationSeconds: 1200,
      averageQuestionTimeSec: 120,
      fastestQuestionTimeSec: 30,
      slowestQuestionTimeSec: 200,
      subjectBreakdown: [],
      clinicalSystemBreakdown: [],
      difficultyBreakdown: [],
      sectionBreakdown: [],
    });

    const scanRes = await request(app)
      .post("/api/v1/admin/interventions/scan")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(scanRes.status).toBe(200);
    expect(scanRes.body.data.createdCount).toBeGreaterThanOrEqual(2);

    const listIntRes = await request(app)
      .get("/api/v1/admin/interventions?status=open")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(listIntRes.status).toBe(200);
    expect(listIntRes.body.data.interventions[0].classification).toBe(
      "Additional Preparation Recommended"
    );

    const firstId = listIntRes.body.data.interventions[0]._id;
    const resolveRes = await request(app)
      .patch(`/api/v1/admin/interventions/${firstId}`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ status: "resolved", followUpNote: "Assigned pacing workshop." });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.intervention.status).toBe("resolved");

    // 4. Honest System Health & Dashboard Counters & Overview & Revenue Targets
    const healthRes = await request(app)
      .get("/api/v1/admin/system-health")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.database.connected).toBe(true);
    expect(["operational", "degraded"]).toContain(healthRes.body.data.overallStatus);
    expect(JSON.stringify(healthRes.body.data)).not.toContain("mongodb+srv");

    const countersRes = await request(app)
      .get("/api/v1/dashboard/admin/counters")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(countersRes.status).toBe(200);
    expect(countersRes.body.data.unverifiedStudents).toBeGreaterThanOrEqual(1);

    const overviewRes = await request(app)
      .get("/api/v1/dashboard/overview?range=this_month")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.charts.conversionFunnel).toHaveLength(4);

    const targetsUpdate = await request(app)
      .put("/api/v1/dashboard/admin/revenue/targets")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        monthlyTargetInr: 1500000,
        quarterlyTargetInr: 4500000,
        annualTargetInr: 18000000,
        countryTargetsInr: { AE: 700000, US: 500000 },
      });
    expect(targetsUpdate.status).toBe(200);
    expect(targetsUpdate.body.data.monthlyTargetInr).toBe(1500000);
  });
});
