import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { ClinicalCaseModel } from "../../src/database/models/clinicalCase.model";
import { ExaminationModel } from "../../src/database/models/examination.model";
import { QuestionModel } from "../../src/database/models/question.model";
import { UserModel } from "../../src/database/models/user.model";
import { parseMoodleXml } from "../../src/modules/question-bank/moodleImport";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}-m10@physiosphere.in`,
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

describe("M10 XML Import Security, 22-File Reconciliation, Clinical Cases & Paid Mock Builder", () => {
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

  it("rejects XML containing DOCTYPE/ENTITY (XXE prevention) in parser and API route", async () => {
    const examMgrToken = await createAdmin("examination_manager");
    const countBefore = await QuestionModel.countDocuments();
    const maliciousXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<quiz>
  <question type="multichoice">
    <name><text>XXE Test</text></name>
    <questiontext format="html"><text>Clinical scenario with &xxe; injection payload?</text></questiontext>
    <answer fraction="100"><text>Option A</text></answer>
    <answer fraction="0"><text>Option B</text></answer>
  </question>
</quiz>`;

    const parsed = parseMoodleXml(maliciousXml, {
      examCategories: ["NPTE"],
      countryCode: "US",
      subject: "MSK",
      topic: "Safety",
      clinicalSystem: "MSK",
    });
    expect(parsed.questions).toHaveLength(0);
    expect(parsed.errors[0]?.reason).toContain("UNSAFE_XML_ENTITY_REJECTED");

    const apiRes = await request(app)
      .post("/api/v1/question-bank/import/moodle")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        format: "moodle_xml",
        content: maliciousXml,
        examCategories: ["NPTE"],
        countryCode: "US",
        dryRun: false,
      });
    expect(apiRes.status).toBe(400);
    expect(apiRes.body.error.code).toBe("UNSAFE_XML_ENTITY_REJECTED");
    expect(await QuestionModel.countDocuments()).toBe(countBefore);
  });

  it(
    "reconciles all 22 XML files via dry-run preview, full import, APC case linking, image extraction, idempotency, and safe rollback",
    async () => {
      const superAdminToken = await createAdmin("super_admin");
      const countBefore = await QuestionModel.countDocuments();

      // 1. Dry-run preview parses all 22 files (3,195 questions) without modifying DB
      const previewRes = await request(app)
        .post("/api/v1/imports/xml-batch")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({ dryRun: true, publishExams: true });
      expect(previewRes.status).toBe(200);
      expect(previewRes.body.data.batch.status).toBe("preview");
      expect(previewRes.body.data.batch.summary.filesProcessed).toBe(22);
      expect(previewRes.body.data.batch.summary.questionsParsed).toBe(3195);
      expect(await QuestionModel.countDocuments()).toBe(countBefore);

      // 2. Execute full paid import across all 22 XML files
      const importRes = await request(app)
        .post("/api/v1/imports/xml-batch")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({ dryRun: false, publishExams: true });
      expect(importRes.status).toBe(201);

      const batch = importRes.body.data.batch;
      expect(batch.summary.filesProcessed).toBe(22);
      expect(batch.summary.questionsParsed).toBe(3195);
      expect(batch.summary.questionsInserted + batch.summary.questionsDeduplicated).toBe(3195);
      expect(batch.summary.questionsDeduplicated).toBe(47);
      expect(batch.summary.examsUpserted).toBe(22);
      expect(batch.summary.servicesUpserted).toBe(22);
      expect(batch.fileLogs).toHaveLength(22);

      for (const fl of batch.fileLogs) {
        expect(fl.fileChecksum).toMatch(/^[a-f0-9]{64}$/);
        expect(fl.priceInrMinor).toBeGreaterThan(0);
      }

      // Check APC clinical cases created & linked
      const apcCases = await ClinicalCaseModel.find({ examCategory: "APC_WRITTEN" }).lean();
      expect(apcCases.length).toBeGreaterThanOrEqual(30);
      const linkedCaseQuestions = await QuestionModel.countDocuments({
        questionType: "case_based",
        clinicalCaseId: { $ne: null },
      });
      expect(linkedCaseQuestions).toBeGreaterThanOrEqual(120);

      // Check embedded raster images preserved & no SVG data URIs allowed
      const mediaQuestions = await QuestionModel.find({
        mediaUrls: { $exists: true, $not: { $size: 0 } },
      })
        .select("mediaUrls")
        .lean();
      expect(mediaQuestions.length).toBeGreaterThan(0);
      for (const mq of mediaQuestions) {
        for (const u of mq.mediaUrls) {
          expect(u).toMatch(/^data:image\/(png|jpeg|gif|webp);base64,/);
        }
      }

      // 3. Re-running import is safely idempotent (0 newly inserted, 3,195 deduplicated)
      const reimportRes = await request(app)
        .post("/api/v1/imports/xml-batch")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({ dryRun: false, publishExams: true });
      expect(reimportRes.status).toBe(201);
      expect(reimportRes.body.data.batch.summary.questionsInserted).toBe(0);
      expect(reimportRes.body.data.batch.summary.questionsDeduplicated).toBe(3195);
      expect(reimportRes.body.data.batch.summary.examsUpserted).toBe(22);

      // 4. Rollback removes batch-owned questions & exams cleanly
      const rollbackRes = await request(app)
        .post(`/api/v1/imports/batches/${batch.batchCode}/rollback`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({});
      expect(rollbackRes.status).toBe(200);
      expect(rollbackRes.body.data.rollback.status).toBe("rolled_back");
      expect(rollbackRes.body.data.rollback.deletedQuestions).toBe(batch.summary.questionsInserted);
      expect(await ExaminationModel.countDocuments({ importBatchId: batch._id })).toBe(0);
    },
    60_000
  );

  it("enforces paid-only examination policy, draft->approved question review gate before publish, and strict RBAC", async () => {
    const examMgrToken = await createAdmin("examination_manager");
    const reviewerToken = await createAdmin("clinical_reviewer");
    const supportToken = await createAdmin("support_executive");

    // 1. Support Executive cannot run XML import, rollback, or create questions
    const supportImport = await request(app)
      .post("/api/v1/imports/xml-batch")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ dryRun: true });
    expect(supportImport.status).toBe(403);

    const supportQ = await request(app)
      .post("/api/v1/question-bank")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ questionCode: "BAD-1" });
    expect(supportQ.status).toBe(403);

    // 2. Manual question creation starts strictly as draft
    const qRes = await request(app)
      .post("/api/v1/question-bank")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        questionCode: "M10-TEST-Q1",
        examCategories: ["NPTE"],
        countryCode: "US",
        subject: "Cardiopulmonary",
        topic: "ABG Interpretation",
        clinicalSystem: "Cardiopulmonary",
        difficulty: "moderate",
        questionText: "A post-operative patient presents with pH 7.30, PaCO2 52 mmHg, HCO3 25 mEq/L. What is the acid-base status?",
        options: [
          { key: "A", text: "Acute uncompensated respiratory acidosis" },
          { key: "B", text: "Compensated metabolic alkalosis" },
          { key: "C", text: "Acute respiratory alkalosis" },
          { key: "D", text: "Uncompensated metabolic acidosis" },
        ],
        correctOptionKey: "A",
        correctRationale: "Low pH with elevated PaCO2 and normal HCO3 indicates acute respiratory acidosis.",
      });
    expect(qRes.status).toBe(201);
    expect(qRes.body.data.question.approvalStatus).toBe("draft");
    const questionId = qRes.body.data.question._id as string;

    // 3. Reject free/zero-price mock examination creation
    const freeExamRes = await request(app)
      .post("/api/v1/examinations")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        examCode: "FREE-NPTE-01",
        title: "Disallowed Free Mock",
        examCategory: "NPTE",
        layoutProfile: "npte_fsbpt",
        isFreeDiagnostic: true,
        prices: [{ currency: "INR", amountMinorUnits: 99900, taxRateBps: 1800 }],
        sections: [{ sectionIndex: 0, title: "S1", durationSeconds: 300, questionIds: [questionId] }],
      });
    expect(freeExamRes.status).toBe(400);

    // 4. Create valid paid draft mock exam containing draft question -> publish blocked until question approved
    const draftExamRes = await request(app)
      .post("/api/v1/examinations")
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({
        examCode: "NPTE-M10-PAID-1",
        title: "USA NPTE Cardiopulmonary Focused Mock",
        examCategory: "NPTE",
        countryCode: "US",
        layoutProfile: "npte_fsbpt",
        validityDays: 90,
        isFreeDiagnostic: false,
        prices: [
          { currency: "INR", amountMinorUnits: 149900, taxRateBps: 1800 },
          { currency: "USD", amountMinorUnits: 2200, taxRateBps: 0 },
        ],
        sections: [
          {
            sectionIndex: 0,
            title: "Section 1",
            durationSeconds: 300,
            questionIds: [questionId],
          },
        ],
      });
    expect(draftExamRes.status).toBe(201);
    const examId = draftExamRes.body.data.examination._id as string;

    const blockedPublish = await request(app)
      .post(`/api/v1/examinations/${examId}/publish`)
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({});
    expect(blockedPublish.status).toBe(422);

    // Approve question -> now publish succeeds cleanly
    const approveRes = await request(app)
      .patch(`/api/v1/question-bank/${questionId}/review`)
      .set("Authorization", `Bearer ${reviewerToken}`)
      .send({ approvalStatus: "approved" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.question.approvalStatus).toBe("approved");

    const publishOk = await request(app)
      .post(`/api/v1/examinations/${examId}/publish`)
      .set("Authorization", `Bearer ${examMgrToken}`)
      .send({});
    expect(publishOk.status).toBe(200);
    expect(publishOk.body.data.examination.status).toBe("published");
    expect(publishOk.body.data.examination.frozenQuestionsSnapshot).toHaveLength(1);
  });
});
