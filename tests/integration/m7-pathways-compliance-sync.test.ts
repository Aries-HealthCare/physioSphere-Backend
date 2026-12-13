import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { NotificationModel } from "../../src/database/models/notification.model";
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

describe("Module 07 — Admin Pathways, Overdue Queue, Milestone Approvals & Document Reviews", () => {
  const app = createApp();
  let superAdminToken = "";
  let salesToken = "";
  let studentToken = "";
  let studentUserId = "";
  const studentId = "PS-2026-007001";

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
      email: "super.m7@physiosphere.test",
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
      assignedCountryCodes: [],
      isActive: true,
    });
    superAdminToken = signAccessToken({
      sub: String(superAdmin._id),
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const sales = await UserModel.create({
      email: "sales.m7@physiosphere.test",
      passwordHash: pwHash,
      accountType: "admin",
      roleKeys: ["sales_executive"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: sales._id,
      fullName: "Sales Exec M7",
      department: "Sales",
      designation: "Sales Executive",
      assignedCountryCodes: [],
      isActive: true,
    });
    salesToken = signAccessToken({
      sub: String(sales._id),
      email: sales.email,
      accountType: "admin",
      roleKeys: ["sales_executive"],
    });

    const studentUser = await UserModel.create({
      email: "student.uk.m7@physiosphere.test",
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
      studentId,
      fullName: "Dr. Meera Iyer",
      age: 26,
      gender: "female",
      residentialAddress: "21 Indiranagar, Bengaluru",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9845011223",
      destinationDecision: "decided",
      targetCountryCode: "UK",
      targetAuthorityCode: "HCPC",
      qrVerificationCode: "PSV-M7TEST-7001",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });

    const pw = await instantiateStudentPathway({
      studentUserId,
      studentId,
      countryCode: "UK",
      authorityCode: "HCPC",
    });

    if (pw && pw.stages.length > 0) {
      await StudentPathwayModel.updateOne(
        { _id: pw._id },
        {
          $set: {
            "stages.0.deadlineAt": new Date(Date.now() - 3 * 86400_000),
            "stages.0.stageStatus": "Documents Required",
          },
        }
      );
    }
  });

  it("lists student pathways, filters overdue activities, approves milestones with notifications, and syncs to student portal", async () => {
    const listRes = await request(app)
      .get("/api/v1/pathways/admin/student-pathways?overdueOnly=true")
      .set("Authorization", `Bearer ${superAdminToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.pathways.length).toBe(1);
    expect(listRes.body.data.summary.totalOverdueStages).toBeGreaterThanOrEqual(1);

    const firstStageKey = listRes.body.data.pathways[0].stages[0].stageKey;

    const patchRes = await request(app)
      .patch(`/api/v1/pathways/students/${studentId}/stages/${firstStageKey}`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        stageStatus: "Completed",
        paymentStatus: "paid",
        serviceStatus: "completed",
        regulatoryOutcomeStatus: "approved",
        studentVisibleNotes: "Milestone verified by compliance officer.",
        reason: "All eligibility evidence checked and approved",
      });

    expect(patchRes.status).toBe(200);

    const studentJourneyRes = await request(app)
      .get("/api/v1/pathways/me")
      .set("Authorization", `Bearer ${studentToken}`);

    expect(studentJourneyRes.status).toBe(200);
    const syncedStage = studentJourneyRes.body.data.pathway.stages.find(
      (s: { stageKey: string }) => s.stageKey === firstStageKey
    );
    expect(syncedStage.stageStatus).toBe("Completed");
    expect(syncedStage.paymentStatus).toBe("paid");
    expect(syncedStage.serviceStatus).toBe("completed");
    expect(syncedStage.regulatoryOutcomeStatus).toBe("approved");

    const notif = await NotificationModel.findOne({
      recipientUserId: studentUserId,
      eventType: "pathway_milestone_updated",
    }).lean();
    expect(notif?.title).toMatch(/Milestone Updated/i);
  });

  it("supports document upload -> correction request notification -> v2 resubmission -> approval", async () => {
    const uploadV1 = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        category: "degree_certificate",
        title: "BPT Degree Scan",
        fileName: "bpt-v1.pdf",
        mimeType: "application/pdf",
        sizeBytes: 150000,
      });

    expect(uploadV1.status).toBe(201);
    const docId = uploadV1.body.data.document._id;

    const fixReq = await request(app)
      .patch(`/api/v1/documents/${docId}/review`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        status: "correction_required",
        reviewerComments: "Watermark obscures university seal",
        correctionRequestReason: "Upload uncropped colour scan of back and front",
      });

    expect(fixReq.status).toBe(200);
    expect(fixReq.body.data.document.status).toBe("correction_required");

    const fixNotif = await NotificationModel.findOne({
      recipientUserId: studentUserId,
      eventType: "document_reviewed",
    }).lean();
    expect(fixNotif?.title).toMatch(/Correction Requested/i);

    const uploadV2 = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        documentId: docId,
        category: "degree_certificate",
        title: "BPT Degree Scan",
        fileName: "bpt-v2-clear.pdf",
        mimeType: "application/pdf",
        sizeBytes: 240000,
      });

    expect(uploadV2.status).toBe(201);
    expect(uploadV2.body.data.document.currentVersion).toBe(2);
    expect(uploadV2.body.data.document.status).toBe("uploaded");

    const approveRes = await request(app)
      .patch(`/api/v1/documents/${docId}/review`)
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        status: "approved",
        reviewerComments: "Verified both sides clearly.",
      });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.document.status).toBe("approved");

    const storedDoc = await StudentDocumentModel.findById(docId).lean();
    expect(storedDoc?.versions.length).toBe(2);
  });

  it("blocks unauthorised sales_executive from pathways queue and document reviews with HTTP 403", async () => {
    const pathwaysDenied = await request(app)
      .get("/api/v1/pathways/admin/student-pathways")
      .set("Authorization", `Bearer ${salesToken}`);
    expect(pathwaysDenied.status).toBe(403);

    const docReviewDenied = await request(app)
      .patch("/api/v1/documents/000000000000000000000001/review")
      .set("Authorization", `Bearer ${salesToken}`)
      .send({ status: "approved" });
    expect(docReviewDenied.status).toBe(403);
  });
});
