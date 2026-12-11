import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { InternalNoteModel } from "../../src/database/models/internalNote.model";
import { QuestionModel } from "../../src/database/models/question.model";
import { StudentGuidanceModel } from "../../src/database/models/studentGuidance.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function registerAndVerifyStudent(
  app: ReturnType<typeof createApp>,
  email: string,
  decision: "decided" | "not_decided" = "decided",
  targetCountryCode: "US" | "UK" | "CA" | "AU" | "IE" | "AE" = "US"
) {
  const reg = await request(app)
    .post("/api/v1/auth/register")
    .send({
      fullName: "Aarav Sharma",
      age: 25,
      gender: "male",
      residentialAddress: "42 Park Street, Mumbai",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876543210",
      email,
      destinationDecision: decision,
      ...(decision === "decided" ? { targetCountryCode } : {}),
      password: "StrongPassword#2026",
      confirmPassword: "StrongPassword#2026",
      termsAccepted: true,
      privacyAccepted: true,
    });
  expect(reg.status).toBe(201);

  const emails = getSentEmails();
  const token = emails[emails.length - 1].metadata!.token as string;
  const verify = await request(app).post("/api/v1/auth/verify-email").send({ token });
  expect(verify.status).toBe(200);

  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });
  expect(login.status).toBe(200);

  const profile = await StudentProfileModel.findOne({ studentId: reg.body.data.studentId }).lean();
  return {
    studentId: reg.body.data.studentId as string,
    userId: String(profile!.userId),
    accessToken: login.body.data.accessToken as string,
  };
}

describe("M7 Student Portal Intelligence APIs, Topic Practice & Native Moodle Import", () => {
  const app = createApp();
  let superAdminToken = "";
  let superAdminUserId = "";
  let mentorToken = "";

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
      email: "super-m7@physiosphere.test",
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
      fullName: "Super Admin M7",
      department: "Executive",
      designation: "Super Administrator",
    });
    superAdminUserId = String(superAdmin._id);
    superAdminToken = signAccessToken({
      sub: superAdminUserId,
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const mentor = await UserModel.create({
      email: "mentor-m7@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["clinical_mentor"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    mentorToken = signAccessToken({
      sub: String(mentor._id),
      email: mentor.email,
      accountType: "admin",
      roleKeys: ["clinical_mentor"],
    });
  });

  it("aggregates student dashboard summary without leaking confidential internal notes", async () => {
    const student = await registerAndVerifyStudent(app, "aarav.m7@physiosphere.test", "decided", "US");

    await InternalNoteModel.create({
      studentUserId: student.userId,
      authorUserId: superAdminUserId,
      authorName: "Super Admin M7",
      confidentialityLevel: "clinical_confidential",
      body: "CONFIDENTIAL_STAFF_SECRET_STRING_DO_NOT_LEAK",
      tags: ["internal"],
    });

    await StudentGuidanceModel.create({
      studentUserId: student.userId,
      authorUserId: superAdminUserId,
      authorName: "Dr. Khyati Shah",
      category: "exam_prep",
      title: "Focus on Cardiopulmonary Differential Diagnosis",
      body: "Complete 20 timed questions on acute heart failure management this week.",
      recommendedExamCode: "NPTE",
    });

    const res = await request(app)
      .get("/api/v1/students/me/dashboard-summary")
      .set("Authorization", `Bearer ${student.accessToken}`);

    expect(res.status).toBe(200);
    const { summary } = res.body.data;
    expect(summary.student.studentId).toBe(student.studentId);
    expect(summary.student.emailVerified).toBe(true);
    expect(summary.nextRecommendedAction.type).toBe("complete_academic_profile");
    expect(summary.studyAndCoaching.latestGuidance.title).toContain("Cardiopulmonary");

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain("CONFIDENTIAL_STAFF_SECRET_STRING_DO_NOT_LEAK");
    expect(serialized).not.toContain("confidentialInternalNotes");

    // Admin cannot hit student-only dashboard summary
    const adminRes = await request(app)
      .get("/api/v1/students/me/dashboard-summary")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(adminRes.status).toBe(403);
  });

  it("updates student extended profile, country shortlist, and question bookmarks", async () => {
    const student = await registerAndVerifyStudent(app, "undecided.m7@physiosphere.test", "not_decided");

    // Undecided student shortlists countries for comparison
    const shortlistRes = await request(app)
      .patch("/api/v1/students/me/shortlist")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ countryCodes: ["UK", "AU", "UK", "US"] });

    expect(shortlistRes.status).toBe(200);
    expect(shortlistRes.body.data.shortlistedCountries).toEqual(["UK", "AU", "US"]);

    // Update extended academic profile & target exam date
    const patchRes = await request(app)
      .patch("/api/v1/students/me/profile")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        targetState: "New York",
        targetExamDate: "2027-04-28T09:00:00.000Z",
        academicProfile: {
          qualification: "BPT",
          university: "MUHS",
          graduationYear: 2023,
          internshipStatus: "Completed",
          experienceYears: "2 years",
          englishTest: "IELTS",
          englishScore: "7.5",
        },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.profile.targetState).toBe("New York");
    expect(patchRes.body.data.profile.academicProfile.qualification).toBe("BPT");

    // Create an approved question and bookmark it
    await QuestionModel.create({
      questionCode: "NPTE-MSK-BM1",
      examCategories: ["NPTE"],
      countryCode: "US",
      subject: "Musculoskeletal",
      topic: "Shoulder Impingement",
      clinicalSystem: "Musculoskeletal",
      difficulty: "moderate",
      questionText: "Which special test best reproduces subacromial impingement pain in 90 degrees of shoulder flexion?",
      options: [
        { key: "A", text: "Hawkins-Kennedy test" },
        { key: "B", text: "Lachman test" },
        { key: "C", text: "Thompson squeeze test" },
        { key: "D", text: "Phalen test" },
      ],
      correctOptionKey: "A",
      correctRationale: "Hawkins-Kennedy compresses the supraspinatus tendon against the coracoacromial ligament.",
      approvalStatus: "approved",
      contentHash: "hash-bm1-unique-998877",
    });

    const toggleAdd = await request(app)
      .post("/api/v1/students/me/bookmarks")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ questionCode: "NPTE-MSK-BM1", action: "toggle" });
    expect(toggleAdd.status).toBe(200);
    expect(toggleAdd.body.data.bookmarked).toBe(true);

    const bookmarksRes = await request(app)
      .get("/api/v1/students/me/bookmarks")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(bookmarksRes.status).toBe(200);
    expect(bookmarksRes.body.data.bookmarkedQuestionCodes).toEqual(["NPTE-MSK-BM1"]);
    expect(bookmarksRes.body.data.questions[0].correctOptionKey).toBeUndefined();
  });

  it("serves Topic-Wise Practice Sets without answer keys and checks answers on demand", async () => {
    const student = await registerAndVerifyStudent(app, "topic.m7@physiosphere.test", "decided", "US");

    await QuestionModel.create({
      questionCode: "NPTE-NEURO-APPROVED-1",
      examCategories: ["NPTE"],
      countryCode: "US",
      subject: "Neuromuscular",
      topic: "Stroke Rehabilitation",
      clinicalSystem: "Neurological",
      difficulty: "moderate",
      questionText: "A patient post-MCA stroke exhibits contralateral hemiparesis predominantly affecting which extremity?",
      options: [
        { key: "A", text: "Upper extremity and face" },
        { key: "B", text: "Lower extremity only" },
        { key: "C", text: "Ipsilateral cranial nerves only" },
        { key: "D", text: "Bilateral sacral dermatomes" },
      ],
      correctOptionKey: "A",
      correctRationale: "Middle cerebral artery (MCA) cortical distribution predominantly supplies lateral hemisphere face and arm regions.",
      distractorExplanations: {
        B: "Lower extremity predominance is classic for Anterior Cerebral Artery (ACA) infarction.",
      },
      clinicalReferences: ["O'Sullivan Physical Rehabilitation, 7th Ed."],
      approvalStatus: "approved",
      contentHash: "hash-neuro-app-1",
    });

    // Draft question must NEVER appear in student topic practice
    await QuestionModel.create({
      questionCode: "NPTE-NEURO-DRAFT-SECRET",
      examCategories: ["NPTE"],
      countryCode: "US",
      subject: "Neuromuscular",
      topic: "Stroke Rehabilitation",
      clinicalSystem: "Neurological",
      difficulty: "hard",
      questionText: "Unapproved draft question stem that must never leak to student topic sets.",
      options: [
        { key: "A", text: "Draft Option A" },
        { key: "B", text: "Draft Option B" },
      ],
      correctOptionKey: "A",
      correctRationale: "Draft rationale.",
      approvalStatus: "draft",
      contentHash: "hash-neuro-draft-secret",
    });

    const summaryRes = await request(app)
      .get("/api/v1/examinations/topics/summary?examCategory=NPTE")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(summaryRes.status).toBe(200);
    const strokeTopic = summaryRes.body.data.topics.find(
      (t: { topic: string; questionCount: number }) => t.topic === "Stroke Rehabilitation"
    );
    expect(strokeTopic).toBeDefined();
    expect(strokeTopic.questionCount).toBe(1);

    const practiceSetRes = await request(app)
      .post("/api/v1/examinations/topics/practice-set")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ examCategory: "NPTE", topic: "Stroke Rehabilitation", limit: 5 });
    expect(practiceSetRes.status).toBe(200);
    expect(practiceSetRes.body.data.questions).toHaveLength(1);

    const serializedPractice = JSON.stringify(practiceSetRes.body);
    expect(serializedPractice).not.toContain("NPTE-NEURO-DRAFT-SECRET");
    expect(serializedPractice).not.toContain("correctOptionKey");
    expect(serializedPractice).not.toContain("correctRationale");

    const checkWrong = await request(app)
      .post("/api/v1/examinations/topics/practice-check")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ questionCode: "NPTE-NEURO-APPROVED-1", selectedOptionKey: "B" });
    expect(checkWrong.status).toBe(200);
    expect(checkWrong.body.data.isCorrect).toBe(false);
    expect(checkWrong.body.data.correctOptionKey).toBe("A");
    expect(checkWrong.body.data.correctRationale).toContain("Middle cerebral artery");
    expect(checkWrong.body.data.distractorExplanations.B).toContain("Anterior Cerebral Artery");
  });

  it("imports Moodle XML and GIFT into draft questions with dry-run, duplicate skip, RBAC, and audit logging", async () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="category">
    <category><text>$course$/Cardiopulmonary/Spirometry Interpretation</text></category>
  </question>
  <question type="multichoice">
    <name><text>FEV1-FVC Obstructive Pattern</text></name>
    <questiontext format="html">
      <text><![CDATA[<p>Which spirometry finding characterizes an obstructive pulmonary disorder such as COPD?</p>]]></text>
    </questiontext>
    <generalfeedback format="html">
      <text><![CDATA[Obstructive disease reduces airflow rate disproportionately, lowering FEV1/FVC below 70%.]]></text>
    </generalfeedback>
    <answer fraction="100" format="html">
      <text>Decreased FEV1/FVC ratio (&lt; 0.70)</text>
      <feedback><text>Correct: Airflow limitation drops FEV1 more than FVC.</text></feedback>
    </answer>
    <answer fraction="0" format="html">
      <text>Elevated FEV1/FVC ratio (&gt; 0.90)</text>
      <feedback><text>More typical of restrictive patterns where FVC drops proportionally or more.</text></feedback>
    </answer>
    <answer fraction="0" format="html">
      <text>Reduced total lung capacity with normal RV</text>
    </answer>
  </question>
  <question type="shortanswer">
    <name><text>Unsupported Short Answer</text></name>
    <questiontext format="plain"><text>Define vital capacity in one sentence.</text></questiontext>
  </question>
</quiz>`;

    const sampleGift = `// PhysioSphere GIFT import sample
$CATEGORY: Musculoskeletal / Knee Ligaments

::ACL Mechanism:: During non-contact pivoting on a planted foot with valgus knee stress, which structure is most commonly ruptured? {
  =Anterior cruciate ligament #Correct: Valgus + external rotation/pivot frequently tears the ACL.
  ~Posterior cruciate ligament #Incorrect: PCL usually tears from posterior tibial translation (dashboard injury).
  ~Fibular collateral ligament #Incorrect: LCL resists varus stress rather than valgus collapse.
}

::Broken Block Without Choices:: Missing braces entirely`;

    // RBAC check: clinical_mentor lacks questions:write
    const forbiddenRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${mentorToken}`)
      .send({
        format: "moodle_xml",
        content: sampleXml,
        examCategories: ["NPTE"],
        countryCode: "US",
      });
    expect(forbiddenRes.status).toBe(403);

    // Dry-run Moodle XML does not write to database
    const initialCount = await QuestionModel.countDocuments();
    const dryRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        format: "moodle_xml",
        content: sampleXml,
        examCategories: ["NPTE"],
        countryCode: "US",
        dryRun: true,
      });
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.data.dryRun).toBe(true);
    expect(dryRes.body.data.summary.importedCount).toBe(1);
    expect(dryRes.body.data.summary.errorCount).toBe(1);
    expect(await QuestionModel.countDocuments()).toBe(initialCount);

    // Real Moodle XML import -> saved strictly as approvalStatus: "draft"
    const xmlRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        format: "moodle_xml",
        content: sampleXml,
        examCategories: ["NPTE", "DHA"],
        countryCode: "US",
        codePrefix: "MOODLECP",
      });
    expect(xmlRes.status).toBe(201);
    expect(xmlRes.body.data.summary.importedCount).toBe(1);
    expect(xmlRes.body.data.imported[0].approvalStatus).toBe("draft");
    expect(xmlRes.body.data.imported[0].subject).toBe("Cardiopulmonary");
    expect(xmlRes.body.data.imported[0].topic).toBe("Spirometry Interpretation");

    const storedXmlQ = await QuestionModel.findOne({
      questionCode: xmlRes.body.data.imported[0].questionCode,
    }).lean();
    expect(storedXmlQ!.approvalStatus).toBe("draft");
    expect(storedXmlQ!.correctOptionKey).toBe("A");
    expect(storedXmlQ!.correctRationale).toContain("FEV1/FVC");

    // Re-importing identical XML skips duplicate cleanly
    const dupRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        format: "moodle_xml",
        content: sampleXml,
        examCategories: ["NPTE"],
        countryCode: "US",
      });
    expect(dupRes.status).toBe(201);
    expect(dupRes.body.data.summary.importedCount).toBe(0);
    expect(dupRes.body.data.summary.duplicateCount).toBe(1);

    // Real Moodle GIFT import
    const giftRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        format: "moodle_gift",
        content: sampleGift,
        examCategories: ["CPTE_WRITTEN", "APC_WRITTEN"],
        countryCode: "CA",
      });
    expect(giftRes.status).toBe(201);
    expect(giftRes.body.data.summary.importedCount).toBe(1);
    expect(giftRes.body.data.summary.errorCount).toBe(1);
    expect(giftRes.body.data.imported[0].subject).toBe("Musculoskeletal");
    expect(giftRes.body.data.imported[0].topic).toBe("Knee Ligaments");
    expect(giftRes.body.data.imported[0].approvalStatus).toBe("draft");

    const auditCount = await AuditLogModel.countDocuments({ action: "MOODLE_QUESTIONS_IMPORTED" });
    expect(auditCount).toBe(2);
  });
});
