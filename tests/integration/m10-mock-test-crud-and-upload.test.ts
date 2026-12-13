import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { ExaminationModel } from "../../src/database/models/examination.model";
import { QuestionModel } from "../../src/database/models/question.model";
import { ServiceItemModel } from "../../src/database/models/serviceItem.model";
import { UserModel } from "../../src/database/models/user.model";
import { ensureBundledXmlMockTestsImported } from "../../src/modules/imports/mockTestAndCatalogueImporter.service";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createExamManager() {
  const user = await UserModel.create({
    email: "exam-crud-mgr@physiosphere.in",
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: ["examination_manager"],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: "Exam Manager CRUD" });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: ["examination_manager"],
  });
}

const VALID_MOODLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="category">
    <category><text>$course$/top/Musculoskeletal/Lumbar Spine</text></category>
  </question>
  <question type="multichoice">
    <name><text>NPTE-UPLOAD-001</text></name>
    <questiontext format="html"><text>A 42-year-old patient presents with positive straight leg raise at 35 degrees. Which nerve root is most likely involved?</text></questiontext>
    <generalfeedback format="html"><text>SLR between 30 and 70 degrees reproduces L4-S1 lumbosacral radiculopathy.</text></generalfeedback>
    <answer fraction="100"><text>L5-S1 nerve root</text></answer>
    <answer fraction="0"><text>C5-C6 nerve root</text></answer>
    <answer fraction="0"><text>T2-T4 nerve root</text></answer>
    <answer fraction="0"><text>C1-C2 nerve root</text></answer>
  </question>
  <question type="multichoice">
    <name><text>NPTE-UPLOAD-002</text></name>
    <questiontext format="html"><text>Which special test specifically assesses ACL anteromedial bundle integrity at 20-30 degrees knee flexion?</text></questiontext>
    <generalfeedback format="html"><text>Lachman test is the gold standard for ACL integrity at 20-30 degrees flexion.</text></generalfeedback>
    <answer fraction="0"><text>McMurray test</text></answer>
    <answer fraction="100"><text>Lachman test</text></answer>
    <answer fraction="0"><text>Apley grind test</text></answer>
    <answer fraction="0"><text>Valgus stress test at 0 degrees</text></answer>
  </question>
</quiz>`;

describe("M10 Mock Test Check/Edit/Archive, Question Pagination/Edit, XML Upload & Startup Auto-Import", () => {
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

  it("auto-imports all 22 bundled XML mock tests when directory exists and skips idempotently on second run", async () => {
    const first = await ensureBundledXmlMockTestsImported();
    expect(first.skipped).toBe(false);
    expect(first.batchCode).toBeTruthy();

    const importedExamsCount = await ExaminationModel.countDocuments({
      sourceFileName: { $ne: null },
    });
    expect(importedExamsCount).toBe(22);

    const second = await ensureBundledXmlMockTestsImported();
    expect(second.skipped).toBe(true);
    expect(second.existingImportedExams).toBe(22);
  }, 60_000);

  it("uploads browser XML mock tests, inspects resolved questions, edits question + propagates frozen snapshot, edits mock test, paginates/searches bank, and archives mock", async () => {
    const token = await createExamManager();

    // 1. Reject XXE in /imports/xml-upload
    const xxeRes = await request(app)
      .post("/api/v1/imports/xml-upload")
      .set("Authorization", `Bearer ${token}`)
      .send({
        files: [
          {
            fileName: "BUCKET 1 EASY NPTE_TEST_99.xml",
            content: '<!DOCTYPE foo [<!ENTITY xxe "bad">]><quiz><question type="multichoice"></question></quiz>',
          },
        ],
      });
    expect(xxeRes.status).toBe(400);
    expect(xxeRes.body.error.code).toBe("UNSAFE_XML_ENTITY_REJECTED");

    // 2. Upload valid XML file and publish paid mock test
    const uploadRes = await request(app)
      .post("/api/v1/imports/xml-upload")
      .set("Authorization", `Bearer ${token}`)
      .send({
        files: [{ fileName: "BUCKET 1 EASY NPTE_TEST_99.xml", content: VALID_MOODLE_XML }],
        dryRun: false,
        publishExams: true,
      });
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.data.batch.summary.examsUpserted).toBe(1);
    expect(uploadRes.body.data.batch.summary.questionsInserted).toBe(2);

    const listRes = await request(app)
      .get("/api/v1/examinations?includeAll=true")
      .set("Authorization", `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    const uploadedExam = listRes.body.data.examinations.find(
      (e: { examCode: string }) => e.examCode === "NPTE-B1-EASY-99"
    );
    expect(uploadedExam).toBeTruthy();

    // 3. Check / Inspect Mock Test (GET /examinations/:id)
    const inspectRes = await request(app)
      .get(`/api/v1/examinations/${uploadedExam._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.data.sections).toHaveLength(1);
    expect(inspectRes.body.data.sections[0].questions).toHaveLength(2);
    const firstQ = inspectRes.body.data.sections[0].questions[0];

    // 4. Question Bank server search & pagination
    const qBankRes = await request(app)
      .get("/api/v1/question-bank?search=NPTE-B1-EASY-99&limit=1&page=1")
      .set("Authorization", `Bearer ${token}`);
    expect(qBankRes.status).toBe(200);
    expect(qBankRes.body.data.total).toBe(2);
    expect(qBankRes.body.data.approvedTotal).toBe(2);
    expect(qBankRes.body.data.totalPages).toBe(2);
    expect(qBankRes.body.data.questions).toHaveLength(1);
    expect(qBankRes.body.data.questions[0].questionCode).toContain("NPTE-B1-EASY-99");

    // 5. Edit Question & confirm propagation to frozenQuestionsSnapshot
    const qEditRes = await request(app)
      .patch(`/api/v1/question-bank/${firstQ._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        questionText: `${firstQ.questionText} [Clinical Review Verified]`,
        correctRationale: "Verified L5-S1 nerve root compression correlation.",
      });
    expect(qEditRes.status).toBe(200);

    const refreshedExamDoc = await ExaminationModel.findById(uploadedExam._id).lean();
    expect(refreshedExamDoc?.frozenQuestionsSnapshot[0].questionText).toContain(
      "[Clinical Review Verified]"
    );

    // 6. Edit Mock Test metadata & prices + sync MOCK-* ServiceItem
    const patchExamRes = await request(app)
      .patch(`/api/v1/examinations/${uploadedExam._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        title: "USA NPTE Custom Edited Mock 99",
        validityDays: 120,
        prices: [
          { currency: "INR", amountMinorUnits: 249900, taxRateBps: 1800 },
          { currency: "USD", amountMinorUnits: 3400, taxRateBps: 0 },
        ],
      });
    expect(patchExamRes.status).toBe(200);
    expect(patchExamRes.body.data.examination.title).toBe("USA NPTE Custom Edited Mock 99");
    expect(patchExamRes.body.data.examination.validityDays).toBe(120);

    const linkedService = await ServiceItemModel.findOne({ code: "MOCK-NPTE-B1-EASY-99" }).lean();
    expect(linkedService?.name).toBe("USA NPTE Custom Edited Mock 99");
    expect(linkedService?.prices[0]?.amountMinorUnits).toBe(249900);

    // 7. Archive Mock Test (DELETE /examinations/:id)
    const archRes = await request(app)
      .delete(`/api/v1/examinations/${uploadedExam._id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(archRes.status).toBe(200);
    expect(archRes.body.data.archived).toBe(true);

    const archivedDb = await ExaminationModel.findById(uploadedExam._id).lean();
    expect(archivedDb?.status).toBe("archived");
    const dbQ = await QuestionModel.findById(firstQ._id).lean();
    expect(dbQ?.version).toBe(2);
  });
});
