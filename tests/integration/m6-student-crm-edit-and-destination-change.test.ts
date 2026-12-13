import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { ExaminationResultModel } from "../../src/database/models/examinationResult.model";
import { NotificationModel } from "../../src/database/models/notification.model";
import { OrderModel } from "../../src/database/models/order.model";
import { StudentDocumentModel } from "../../src/database/models/studentDocument.model";
import { StudentPathwayModel } from "../../src/database/models/studentPathway.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM2Data } from "../../src/database/seeds/seedPathways";
import { instantiateStudentPathway } from "../../src/modules/pathways/pathways.service";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Module 06 — Student CRM Editable Profile, Safe Destination Change & ID Validity", () => {
  const app = createApp();
  let superAdminToken = "";
  let supportToken = "";
  let studentToken = "";
  let studentUserId = "";
  let studentPermanentId = "PS-2026-009001";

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

    const pwHash = await hashPassword("Pass#2026");

    const superAdmin = await UserModel.create({
      email: "super.m6edit@physiosphere.test",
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
      fullName: "Super Admin M6",
      department: "Executive",
      designation: "Super Administrator",
      assignedCountryCodes: [],
      isActive: true,
    });
    superAdminToken = signAccessToken({
      sub: String(superAdmin._id),
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const support = await UserModel.create({
      email: "support.m6edit@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["support_executive"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: support._id,
      fullName: "Support Exec",
      department: "Support",
      designation: "Support Executive",
      assignedCountryCodes: [],
      isActive: true,
    });
    supportToken = signAccessToken({
      sub: String(support._id),
      email: support.email,
      accountType: "admin",
      roleKeys: ["support_executive"],
    });

    const studentUser = await UserModel.create({
      email: "aarav.m6@physiosphere.test",
      passwordHash: pwHash,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    studentUserId = String(studentUser._id);
    studentToken = signAccessToken({
      sub: studentUserId,
      email: studentUser.email,
      accountType: "student",
      roleKeys: ["student"],
    });

    await StudentProfileModel.create({
      userId: studentUser._id,
      studentId: studentPermanentId,
      fullName: "Aarav Mehta",
      age: 26,
      gender: "male",
      residentialAddress: "12 MG Road, Pune",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876543210",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
      targetExamCode: "CPTE Written",
      qrVerificationCode: "PSV-M6EDIT-9001",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
      academicProfile: {
        qualification: "BPT",
        college: "Sancheti College of Physiotherapy",
        university: "MUHS",
        graduationYear: 2022,
      },
    });

    await instantiateStudentPathway({
      studentUserId,
      studentId: studentPermanentId,
      countryCode: "CA",
      authorityCode: "CAPR",
    });

    const order = await OrderModel.create({
      orderNumber: "ORD-M6-CA-001",
      studentUserId: studentUser._id,
      studentId: studentPermanentId,
      currency: "INR",
      purchaseModel: "individual_service",
      items: [
        {
          itemType: "service",
          itemCode: "CA_CPTE_MOCK_01",
          itemName: "CPTE Written Mock Pack",
          quantity: 1,
          unitAmountMinorUnits: 500000,
          taxRateBps: 1800,
          examCategory: "CPTE_WRITTEN",
          mockCredits: 2,
          validityDays: 90,
        },
      ],
      subtotalMinorUnits: 500000,
      discountMinorUnits: 0,
      taxMinorUnits: 90000,
      totalMinorUnits: 590000,
      status: "paid",
      paidAt: new Date(),
    });

    await EntitlementModel.create({
      studentUserId: studentUser._id,
      studentId: studentPermanentId,
      sourceOrderId: order._id,
      sourceItemCode: "CA_CPTE_MOCK_01",
      serviceName: "CPTE Written Mock Pack",
      entitlementType: "mock_exam",
      examCategory: "CPTE_WRITTEN",
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      purchasedQuantity: 1,
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 90 * 86400_000),
      status: "active",
    });

    await ExaminationResultModel.create({
      attemptId: new mongoose.Types.ObjectId(),
      studentUserId: studentUser._id,
      studentId: studentPermanentId,
      examCode: "CPTE-SIM-01",
      examTitle: "CPTE Practice Exam 1",
      examCategory: "CPTE_WRITTEN",
      mode: "authentic",
      totalQuestions: 100,
      scoredQuestions: 100,
      correctCount: 74,
      incorrectCount: 26,
      unansweredCount: 0,
      rawScore: 74,
      percentage: 74,
      internalBenchmarkPercent: 68,
      meetsInternalBenchmark: true,
      totalDurationSeconds: 5400,
      averageQuestionTimeSec: 54,
      fastestQuestionTimeSec: 18,
      slowestQuestionTimeSec: 110,
      scoredAt: new Date(),
    });

    await StudentDocumentModel.create({
      studentUserId: studentUser._id,
      studentId: studentPermanentId,
      category: "degree_certificate",
      title: "BPT Degree Certificate",
      status: "approved",
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: "bpt-degree.pdf",
          mimeType: "application/pdf",
          sizeBytes: 102400,
          sha256Checksum: "abc123checksum",
          storageProvider: "local",
          storageKey: "docs/bpt-degree.pdf",
          scanStatus: "clean",
          uploadedBy: studentUser._id,
          uploadedAt: new Date(),
        },
      ],
    });
  });

  it("allows authorised admin to edit student personal/academic info and persists it in 360° CRM readback", async () => {
    const patchRes = await request(app)
      .patch(`/api/v1/admin/students/${studentUserId}`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        fullName: "Dr. Aarav Mehta",
        age: 27,
        gender: "male",
        residentialAddress: "48 Koregaon Park, Lane 7, Pune",
        academicProfile: {
          qualification: "MPT Musculoskeletal",
          college: "KLE Institute of Physiotherapy",
          university: "KAHER",
          graduationYear: 2024,
        },
        reason: "Updated post-convocation qualification and address",
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.studentProfile.fullName).toBe("Dr. Aarav Mehta");
    expect(patchRes.body.data.studentProfile.age).toBe(27);

    const crmRes = await request(app)
      .get(`/api/v1/dashboard/crm/students/${studentUserId}`)
      .set("Authorization", `Bearer ${superAdminToken}`);

    expect(crmRes.status).toBe(200);
    expect(crmRes.body.data.overview.fullName).toBe("Dr. Aarav Mehta");
    expect(crmRes.body.data.personalInfo.residentialAddress).toBe("48 Koregaon Park, Lane 7, Pune");
    expect(crmRes.body.data.personalInfo.academicProfile.college).toBe(
      "KLE Institute of Physiotherapy"
    );
  });

  it("switches destination CA->AU safely, preserves ID/orders/results/docs/CPTE credits, archives CA pathway, and updates ID card", async () => {
    const destRes = await request(app)
      .patch(`/api/v1/admin/students/${studentUserId}/destination`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        destinationDecision: "decided",
        targetCountryCode: "AU",
        targetAuthorityCode: "APC",
        reason: "Student switched from Canada CAPR to Australia APC pathway",
      });

    expect(destRes.status).toBe(200);
    expect(destRes.body.data.profile.studentId).toBe(studentPermanentId);
    expect(destRes.body.data.profile.targetCountryCode).toBe("AU");
    expect(destRes.body.data.profile.targetAuthorityCode).toBe("APC");
    expect(destRes.body.data.profile.targetExamCode).toBe("APC Written");

    // 1. Old CA pathway archived, new AU pathway active
    const pathways = await StudentPathwayModel.find({ studentUserId }).lean();
    const caPathway = pathways.find((p) => p.countryCode === "CA");
    const auPathway = pathways.find((p) => p.countryCode === "AU");
    expect(caPathway?.status).toBe("archived");
    expect(auPathway?.status).toBe("active");
    expect(auPathway?.authorityCode).toBe("APC");

    // 2. Orders, exam results, documents & untransferred CPTE credits preserved intact
    const orders = await OrderModel.find({ studentUserId }).lean();
    expect(orders.length).toBe(1);
    expect(orders[0].orderNumber).toBe("ORD-M6-CA-001");

    const results = await ExaminationResultModel.find({ studentUserId }).lean();
    expect(results.length).toBe(1);
    expect(results[0].examCode).toBe("CPTE-SIM-01");

    const docs = await StudentDocumentModel.find({ studentUserId }).lean();
    expect(docs.length).toBe(1);
    expect(docs[0].title).toBe("BPT Degree Certificate");

    const entitlements = await EntitlementModel.find({ studentUserId }).lean();
    expect(entitlements.length).toBe(1);
    expect(entitlements[0].examCategory).toBe("CPTE_WRITTEN");
    expect(entitlements[0].remainingCredits).toBe(2);

    // 3. Audit log & student notification recorded
    const audit = await AuditLogModel.findOne({
      action: "ADMIN_STUDENT_DESTINATION_CHANGED",
      resourceId: studentPermanentId,
    }).lean();
    expect(audit).toBeTruthy();

    const notif = await NotificationModel.findOne({
      recipientUserId: studentUserId,
      eventType: "destination_changed",
    }).lean();
    expect(notif?.title).toMatch(/Destination/i);

    // 4. Student ID Card reflects Australia (APC) and packageValidityUntil immediately
    const idCardRes = await request(app)
      .get("/api/v1/students/me/id-card")
      .set("Authorization", `Bearer ${studentToken}`);

    expect(idCardRes.status).toBe(200);
    expect(idCardRes.body.data.card.studentId).toBe(studentPermanentId);
    expect(idCardRes.body.data.card.destinationLabel).toBe("Australia (APC)");
    expect(idCardRes.body.data.card.targetExamination).toBe("APC Written");
    expect(idCardRes.body.data.card.packageValidityUntil).toBeTruthy();
  });

  it("rejects unauthorised Support Executive edits & destination changes with HTTP 403", async () => {
    const editForbidden = await request(app)
      .patch(`/api/v1/admin/students/${studentUserId}`)
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ fullName: "Unauthorized Edit" });
    expect(editForbidden.status).toBe(403);

    const destForbidden = await request(app)
      .patch(`/api/v1/admin/students/${studentUserId}/destination`)
      .set("Authorization", `Bearer ${supportToken}`)
      .send({
        destinationDecision: "decided",
        targetCountryCode: "UK",
        reason: "Unauthorized destination change",
      });
    expect(destForbidden.status).toBe(403);
  });
});
