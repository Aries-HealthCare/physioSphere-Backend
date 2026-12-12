import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { ExaminationModel } from "../../src/database/models/examination.model";
import { ImportBatchModel } from "../../src/database/models/importBatch.model";
import { QuestionModel } from "../../src/database/models/question.model";
import { ServiceItemModel } from "../../src/database/models/serviceItem.model";
import { StudentPathwayModel } from "../../src/database/models/studentPathway.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM2Data } from "../../src/database/seeds/seedPathways";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("M1: Core Data Model, Isolated Pathways, 22-XML & Excel Importers, Paid-Only Tests", () => {
  const app = createApp();
  let adminToken = "";

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
    await seedM2Data();

    const admin = await UserModel.create({
      email: "admin-m1@physiosphere.test",
      passwordHash: await hashPassword("AdminStrongPass#2026"),
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });

    adminToken = signAccessToken({
      sub: String(admin._id),
      email: admin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("imports all 22 real XML mock test files with positive pricing, validity, country tags, and MongoDB readback", async () => {
    const res = await request(app)
      .post("/api/v1/imports/xml-batch")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(201);
    const batch = res.body.data.batch;
    expect(batch.summary.filesProcessed).toBe(22);
    expect(batch.summary.examsUpserted).toBe(22);
    expect(batch.summary.servicesUpserted).toBe(22);
    expect(batch.summary.errorCount).toBe(0);
    expect(batch.summary.questionsParsed).toBeGreaterThan(500);

    // Direct MongoDB readback of ImportBatch, Examinations, Questions, and Paid Services
    const dbBatch = await ImportBatchModel.findOne({ batchCode: batch.batchCode }).lean();
    expect(dbBatch).not.toBeNull();
    expect(dbBatch?.fileLogs).toHaveLength(22);

    const importedExams = await ExaminationModel.find({ importBatchId: dbBatch!._id }).lean();
    expect(importedExams).toHaveLength(22);

    for (const exam of importedExams) {
      expect(exam.isFreeDiagnostic).toBe(false);
      expect(["AU", "CA", "US", "AE"]).toContain(exam.countryCode);
      expect(exam.validityDays).toBeGreaterThan(0);
      expect(exam.prices[0].amountMinorUnits).toBeGreaterThanOrEqual(100);
      expect(exam.frozenQuestionsSnapshot.length).toBeGreaterThan(0);
      expect(exam.sourceFileName).toBeTruthy();

      const matchingService = await ServiceItemModel.findOne({
        code: `MOCK-${exam.examCode}`,
      }).lean();
      expect(matchingService).not.toBeNull();
      expect(matchingService?.countryCode).toBe(exam.countryCode);
      expect(matchingService?.prices[0].amountMinorUnits).toBe(exam.prices[0].amountMinorUnits);
    }

    // Confirm HTML hex entities (like &#x27;) are decoded cleanly
    const rawHexSample = await QuestionModel.findOne({
      questionText: /&#x27;/i,
    }).lean();
    expect(rawHexSample).toBeNull();

    // Idempotent second import yields 0 newly inserted questions
    const secondRun = await request(app)
      .post("/api/v1/imports/xml-batch")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(secondRun.status).toBe(201);
    expect(secondRun.body.data.batch.summary.questionsInserted).toBe(0);
    expect(secondRun.body.data.batch.summary.examsUpserted).toBe(22);
  }, 60_000);

  it("imports Excel service catalogue workbook into normalized paid services with validation logs", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ps-m1-xlsx-"));
    const xlsxPath = path.join(tmpDir, "physiosphere-catalogue.xlsx");

    try {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet([
        {
          Country: "United Kingdom",
          Authority: "HCPC",
          Service: "Course Information Form Drafting",
          Level: "Documentation",
          Scope: "Syllabus mapping and clinical hour structuring",
          Limitations: "HCPC scrutiny fee paid directly by candidate",
        },
        {
          Country: "Ireland",
          Authority: "CORU",
          Service: "CORU Qualification Recognition Filing",
          Level: "Recognition",
          Scope: "Educational equivalency dossier support",
          Limitations: "Official registration follows recognition separately",
        },
      ]);
      XLSX.utils.book_append_sheet(wb, ws, "Catalogue");
      XLSX.writeFile(wb, xlsxPath);

      const res = await request(app)
        .post("/api/v1/imports/excel-catalogue")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ filePath: xlsxPath });

      expect(res.status).toBe(201);
      expect(res.body.data.batch.summary.servicesUpserted).toBe(2);

      const ukSvc = await ServiceItemModel.findOne({
        countryCode: "UK",
        authorityCode: "HCPC",
        name: "Course Information Form Drafting",
      }).lean();
      expect(ukSvc).not.toBeNull();
      expect(ukSvc?.prices[0].amountMinorUnits).toBeGreaterThan(0);

      const logsRes = await request(app)
        .get("/api/v1/imports/batches")
        .set("Authorization", `Bearer ${adminToken}`);
      expect(logsRes.status).toBe(200);
      expect(logsRes.body.data.batches.length).toBeGreaterThanOrEqual(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces single active primary pathway per student, isolated additional paid pathways, and blocks free mock tests", async () => {
    const reg = await request(app)
      .post("/api/v1/auth/register")
      .send({
        fullName: "Nidhi Kulkarni",
        age: 26,
        gender: "female",
        residentialAddress: "42 FC Road, Pune",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9811223344",
        email: "nidhi.m1@physiosphere.test",
        destinationDecision: "decided",
        targetCountryCode: "UK",
        password: "StrongPassword#2026",
        confirmPassword: "StrongPassword#2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
    expect(reg.status).toBe(201);

    const stuUser = await UserModel.findOne({ email: "nidhi.m1@physiosphere.test" }).lean();
    await UserModel.updateOne(
      { _id: stuUser!._id },
      { $set: { emailVerified: true, status: "active" } }
    );
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "nidhi.m1@physiosphere.test", password: "StrongPassword#2026" });
    const stuToken = login.body.data.accessToken as string;
    const stuProfile = await StudentProfileModel.findOne({ userId: stuUser!._id }).lean();

    // Verify single active primary UK pathway auto-instantiated
    const meAll1 = await request(app)
      .get("/api/v1/pathways/me/all")
      .set("Authorization", `Bearer ${stuToken}`);
    expect(meAll1.status).toBe(200);
    expect(meAll1.body.data.primaryPathway.pathway.countryCode).toBe("UK");
    expect(meAll1.body.data.additionalPaidPathways).toHaveLength(0);

    // Unpaid additional pathway fails
    const expiredEnt = await EntitlementModel.create({
      studentUserId: stuUser!._id,
      studentId: stuProfile!.studentId,
      sourceItemCode: "AE-ADDON-EXP",
      entitlementType: "service",
      totalCredits: 1,
      usedCredits: 0,
      remainingCredits: 1,
      validUntil: new Date(Date.now() - 86400_000),
      status: "expired",
    });

    const unpaidAdd = await request(app)
      .post(`/api/v1/pathways/admin/students/${stuUser!._id}/additional`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        countryCode: "AE",
        authorityCode: "DHA",
        sourceEntitlementId: String(expiredEnt._id),
        reason: "Attempt unpaid addon",
      });
    expect(unpaidAdd.status).toBe(403);
    expect(unpaidAdd.body.error.code).toBe("PAID_PATHWAY_REQUIRED");

    // Paid active entitlement activates isolated AE/DHA additional pathway while UK remains primary
    const activeAddonEnt = await EntitlementModel.create({
      studentUserId: stuUser!._id,
      studentId: stuProfile!.studentId,
      sourceItemCode: "AE-DHA-ADDON",
      entitlementType: "service",
      totalCredits: 1,
      usedCredits: 0,
      remainingCredits: 1,
      validUntil: new Date(Date.now() + 90 * 86400_000),
      status: "active",
    });

    const paidAdd = await request(app)
      .post(`/api/v1/pathways/admin/students/${stuUser!._id}/additional`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        countryCode: "AE",
        authorityCode: "DHA",
        sourceEntitlementId: String(activeAddonEnt._id),
        reason: "Paid DHA dual-licensing addon purchased",
      });
    expect(paidAdd.status).toBe(201);

    const meAll2 = await request(app)
      .get("/api/v1/pathways/me/all")
      .set("Authorization", `Bearer ${stuToken}`);
    expect(meAll2.status).toBe(200);
    expect(meAll2.body.data.primaryPathway.pathway.countryCode).toBe("UK");
    expect(meAll2.body.data.additionalPaidPathways).toHaveLength(1);
    expect(meAll2.body.data.additionalPaidPathways[0].pathway.countryCode).toBe("AE");

    const dbPathways = await StudentPathwayModel.find({
      studentUserId: stuUser!._id,
      status: "active",
    }).lean();
    expect(dbPathways).toHaveLength(2);

    // Block creating any free diagnostic examination
    const qAny = await QuestionModel.create({
      questionCode: "M1-GUARD-Q1",
      examCategories: ["DHA"],
      countryCode: "AE",
      subject: "Musculoskeletal",
      topic: "Shoulder",
      clinicalSystem: "MSK",
      difficulty: "moderate",
      questionText: "Sample approved clinical question for paid-only guard check?",
      options: [
        { key: "A", text: "Option A" },
        { key: "B", text: "Option B" },
        { key: "C", text: "Option C" },
        { key: "D", text: "Option D" },
      ],
      correctOptionKey: "A",
      correctRationale: "Evidence-based physiotherapy rationale.",
      approvalStatus: "approved",
      contentHash: "m1-guard-q1-hash",
    });
    const freeExamAttempt = await request(app)
      .post("/api/v1/examinations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        examCode: "FREE-SAMPLE-NO",
        title: "Attempted Free Mock",
        examCategory: "DHA",
        layoutProfile: "dha_prometric",
        isFreeDiagnostic: true,
        sections: [
          {
            sectionIndex: 0,
            title: "Section 1",
            durationSeconds: 300,
            questionIds: [String(qAny!._id)],
          },
        ],
      });
    expect(freeExamAttempt.status).toBe(400);
    expect(freeExamAttempt.body.error.code).toBe("FREE_MOCK_TESTS_DISABLED");
  });
});
