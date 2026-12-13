import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { seedM2Data } from "../../src/database/seeds/seedPathways";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Module 18 — Complete Bidirectional Admin & Student Portal Integration Certification", () => {
  const app = createApp();
  let superAdminId = "";
  let superAdminToken = "";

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
    await seedM3Data();
    await seedM4Data();

    const adminPass = await hashPassword("Admin#Strong2026");
    const superAdmin = await UserModel.create({
      email: "admin.m18@physiosphere.in",
      passwordHash: adminPass,
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: superAdmin._id,
      fullName: "Super Admin M18",
      department: "Platform",
      designation: "Chief Operating Officer",
      qualifications: "MPT, PhD",
      supportedCountryCodes: ["CA", "AU", "UK", "US", "AE"],
      supportedExamCategories: ["CPTE_WRITTEN", "APC_WRITTEN", "NPTE", "DHA"],
    });
    superAdminId = String(superAdmin._id);
    superAdminToken = signAccessToken({
      sub: superAdminId,
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("certifies bidirectional synchronization across all Admin -> Student, Student -> Admin, and session-persistence workflows", async () => {
    const syncResults: Array<{ flow: string; latencyMs: number }> = [];
    const measure = async (flow: string, fn: () => Promise<void>) => {
      const t0 = Date.now();
      await fn();
      syncResults.push({ flow, latencyMs: Date.now() - t0 });
    };

    // --- W10 (Student -> Admin): Free Student Registration & Email Verification ---
    let studentUserId = "";
    let studentId = "";
    let studentToken = "";
    let qrCode = "";

    await measure("Student->Admin: Free registration & email verification", async () => {
      const regRes = await request(app).post("/api/v1/auth/register").send({
        fullName: "Riya Deshmukh",
        age: 25,
        gender: "female",
        residentialAddress: "22 FC Road, Pune",
        residentialCountry: "India",
        phoneCountryCode: "+91",
        phoneNumber: "9822011223",
        email: "riya.m18@example.com",
        destinationDecision: "decided",
        targetCountryCode: "CA",
        password: "Student#Strong2026",
        confirmPassword: "Student#Strong2026",
        termsAccepted: true,
        privacyAccepted: true,
      });
      expect(regRes.status).toBe(201);

      const emails = getSentEmails();
      const verifyToken = emails[emails.length - 1].metadata!.token as string;
      const verRes = await request(app)
        .post("/api/v1/auth/verify-email")
        .send({ token: verifyToken });
      expect(verRes.status).toBe(200);

      const loginRes = await request(app).post("/api/v1/auth/login").send({
        email: "riya.m18@example.com",
        password: "Student#Strong2026",
      });
      expect(loginRes.status).toBe(200);
      studentToken = loginRes.body.data.accessToken as string;
      studentUserId = loginRes.body.data.user.id as string;

      const adminStudentsRes = await request(app)
        .get("/api/v1/dashboard/crm/students")
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(adminStudentsRes.status).toBe(200);
      const found = (adminStudentsRes.body.data.students as Array<{ studentUserId: string; studentId: string }>).find(
        (s) => String(s.studentUserId) === studentUserId
      );
      expect(found).toBeDefined();
      studentId = found!.studentId;

      const crmDetail = await request(app)
        .get(`/api/v1/students/${studentId}`)
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(crmDetail.status).toBe(200);
      qrCode = crmDetail.body.data.profile.qrVerificationCode as string;
    });

    // --- W11 (Student -> Admin): Student updates own profile -> Admin Student 360 reflects update ---
    await measure("Student->Admin: Profile update sync", async () => {
      const patchRes = await request(app)
        .patch("/api/v1/students/me/profile")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({ residentialAddress: "404 Bandra West, Mumbai" });
      expect(patchRes.status).toBe(200);

      const crmRes = await request(app)
        .get(`/api/v1/students/${studentId}`)
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(crmRes.status).toBe(200);
      expect(crmRes.body.data.profile.residentialAddress).toBe("404 Bandra West, Mumbai");
    });

    // --- W1 (Admin -> Student): Admin edits student profile -> Student Portal reflects edit ---
    await measure("Admin->Student: Student 360 profile edit sync", async () => {
      const adminPatch = await request(app)
        .patch(`/api/v1/admin/students/${studentUserId}`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          fullName: "Dr. Riya Deshmukh",
          academicProfile: { university: "Maharashtra University of Health Sciences" },
          reason: "Verified academic credential certificate from student",
        });
      expect(adminPatch.status).toBe(200);

      const meRes = await request(app)
        .get("/api/v1/students/me/profile")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.profile.fullName).toBe("Dr. Riya Deshmukh");
      expect(meRes.body.data.profile.academicProfile.university).toBe(
        "Maharashtra University of Health Sciences"
      );
    });

    // --- W4 (Admin -> Student): Admin publishes new service + discount rule -> Student Custom Package & Catalogue sync ---
    await measure("Admin->Student: Service & threshold discount rule sync", async () => {
      const svcRes = await request(app)
        .post("/api/v1/services")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          code: "SVC-M18-AU-PREP",
          name: "Australia APC Written Intensive Coaching",
          category: "Coaching & Preparation",
          countryCode: "AU",
          authorityCode: "APC",
          examCategory: "APC_WRITTEN",
          description: "Comprehensive APC written cohort coaching with case feedback.",
          validityDays: 120,
          prices: [{ currency: "INR", amountMinorUnits: 3200000, taxRateBps: 1800 }],
        });
      expect(svcRes.status).toBe(201);

      const pubRes = await request(app)
        .patch("/api/v1/services/SVC-M18-AU-PREP/status")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({ status: "published" });
      expect(pubRes.status).toBe(200);

      const ruleRes = await request(app)
        .put("/api/v1/coupons/admin/discount-rules")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          rules: [
            {
              id: "CUSTOM_30K_10PCT",
              name: "10% Custom Bundle Reward (>= INR 30,000)",
              isActive: true,
              priority: 1,
              minSubtotalMinorUnits: 3000000,
              minDistinctServices: 1,
              discountType: "percentage",
              discountValue: 10,
              maxDiscountCapMinorUnits: 5000000,
              applicableCurrencies: ["INR", "USD"],
              applicableCountries: [],
              includedServiceCodes: [],
              excludedServiceCodes: [],
              allowCouponStacking: true,
            },
          ],
        });
      expect(ruleRes.status).toBe(200);

      // Temporarily verify AU service visibility once we switch destination to AU in W2 below!
    });

    // --- W2 (Admin -> Student): Admin switches student destination CA -> AU & preserves permanent Student ID ---
    await measure("Admin->Student: Destination switch CA->AU + ID preservation + strict isolation", async () => {
      const destRes = await request(app)
        .patch(`/api/v1/admin/students/${studentUserId}/destination`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          destinationDecision: "decided",
          targetCountryCode: "AU",
          reason: "Student opted to pursue Australian APC licensing instead of Canada",
        });
      expect(destRes.status).toBe(200);

      const meRes = await request(app)
        .get("/api/v1/students/me/profile")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(meRes.body.data.profile.studentId).toBe(studentId);
      expect(meRes.body.data.profile.targetCountryCode).toBe("AU");

      const pathwayRes = await request(app)
        .get("/api/v1/pathways/me")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(pathwayRes.status).toBe(200);
      expect(pathwayRes.body.data.pathway.countryCode).toBe("AU");

      const qrRes = await request(app).get(`/api/v1/public/verify-student-id/${qrCode}`);
      expect(qrRes.status).toBe(200);
      expect(qrRes.body.data.targetDestination).toContain("Australia");

      // Strict country isolation: Canadian CPTE exam must be rejected (403) now!
      const caAttemptDenied = await request(app)
        .post("/api/v1/exam-attempts/start")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({ examCode: "CPTE-DIAG-01", confirmedAttemptConsumption: true });
      expect(caAttemptDenied.status).toBe(403);

      // Australia service created in W4 is now visible & automatic discount applies in calculate
      const catRes = await request(app)
        .get("/api/v1/services")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(
        (catRes.body.data.services as Array<{ code: string }>).some((s) => s.code === "SVC-M18-AU-PREP")
      ).toBe(true);

      const calcRes = await request(app)
        .post("/api/v1/custom-packages/calculate")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          countryCode: "AU",
          currency: "INR",
          items: [{ serviceCode: "SVC-M18-AU-PREP", quantity: 1 }],
        });
      expect(calcRes.status).toBe(200);
      expect(calcRes.body.data.calculation.bundleDiscountMinorUnits).toBeGreaterThan(0);
    });

    // --- W12 (Student -> Admin): Student creates custom package & checkout order -> Admin Orders reflects it ---
    let createdOrderNumber = "";
    await measure("Student->Admin: Custom package & order creation sync", async () => {
      const draftRes = await request(app)
        .post("/api/v1/custom-packages")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          countryCode: "AU",
          currency: "INR",
          name: "Riya Custom AU Bundle",
          items: [{ serviceCode: "SVC-M18-AU-PREP", quantity: 1 }],
        });
      expect(draftRes.status).toBe(201);
      const pkgCode = draftRes.body.data.customPackage.packageCode as string;

      const checkoutRes = await request(app)
        .post(`/api/v1/custom-packages/${pkgCode}/checkout`)
        .set("Authorization", `Bearer ${studentToken}`)
        .send({ acknowledgeDependencies: true });
      expect([200, 201]).toContain(checkoutRes.status);
      createdOrderNumber = checkoutRes.body.data.order.orderNumber as string;

      const adminOrdersRes = await request(app)
        .get("/api/v1/orders/admin/all")
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(adminOrdersRes.status).toBe(200);
      expect(
        (adminOrdersRes.body.data.orders as Array<{ orderNumber: string }>).some(
          (o) => o.orderNumber === createdOrderNumber
        )
      ).toBe(true);
    });

    // --- W3 (Admin -> Student): Admin updates pathway stage -> Student Pathway & Flight UI state updates ---
    await measure("Admin->Student: Pathway milestone status update sync", async () => {
      const pwRes = await request(app)
        .get("/api/v1/pathways/me")
        .set("Authorization", `Bearer ${studentToken}`);
      const firstStageKey = pwRes.body.data.pathway.stages[0].stageKey as string;

      const stagePatch = await request(app)
        .patch(`/api/v1/pathways/students/${studentId}/stages/${firstStageKey}`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          reason: "Initial AU eligibility dossier verified by admin",
          stageStatus: "Completed",
          serviceStatus: "completed",
          studentVisibleNotes: "Great start — moving to APC assessment stage.",
          confidentialInternalNotes: "Internal verification ref #AU-912",
        });
      expect(stagePatch.status).toBe(200);

      const updatedPw = await request(app)
        .get("/api/v1/pathways/me")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(updatedPw.body.data.pathway.stages[0].stageStatus).toBe("Completed");
      expect(updatedPw.body.data.pathway.stages[0].confidentialInternalNotes).toBeUndefined();
    });

    // --- W5 (Admin -> Student): Publish CMS Announcement -> Public feed reflects immediately ---
    await measure("Admin->Public/Student: CMS Announcement live publication sync", async () => {
      const cmsRes = await request(app)
        .post("/api/v1/content")
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          contentType: "announcement",
          title: "APC May Cohort Live Notice",
          category: "Platform Updates",
          summary: "Bookings now open for Australian candidates.",
          body: "Join live APC clinical vignette workshops.",
          targetCountries: ["AU"],
          status: "draft",
        });
      expect(cmsRes.status).toBe(201);
      await request(app)
        .post(`/api/v1/content/${cmsRes.body.data.item._id}/publish`)
        .set("Authorization", `Bearer ${superAdminToken}`);

      const publicRes = await request(app).get("/api/v1/public/content?country=AU");
      expect(publicRes.status).toBe(200);
      expect(
        (publicRes.body.data.items as Array<{ title: string }>).some(
          (c) => c.title === "APC May Cohort Live Notice"
        )
      ).toBe(true);
    });

    // --- W13 & W6 (Student <-> Admin): Student uploads document -> Admin reviews/requests correction -> Student sees feedback & notification ---
    await measure("Student<->Admin: Document upload & correction review notification sync", async () => {
      const docCreate = await request(app)
        .post("/api/v1/documents")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          category: "degree_certificate",
          title: "BPT Degree Certificate",
          fileName: "bpt-degree.pdf",
          mimeType: "application/pdf",
          sizeBytes: 245000,
        });
      expect([200, 201]).toContain(docCreate.status);
      const docId = docCreate.body.data.document._id as string;

      const queueRes = await request(app)
        .get("/api/v1/documents/admin/all")
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(queueRes.status).toBe(200);
      expect(
        (queueRes.body.data.documents as Array<{ _id: string }>).some((d) => String(d._id) === docId)
      ).toBe(true);

      const revRes = await request(app)
        .patch(`/api/v1/documents/${docId}/review`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          status: "correction_required",
          reviewerComments: "Please upload clear colour scan of reverse attestation stamp.",
        });
      expect(revRes.status).toBe(200);

      const myDocs = await request(app)
        .get("/api/v1/documents/me")
        .set("Authorization", `Bearer ${studentToken}`);
      const docItem = (myDocs.body.data.documents as Array<{ _id: string; status: string; correctionRequestReason: string }>).find(
        (d) => String(d._id) === docId
      );
      expect(docItem?.status).toBe("correction_required");

      const notifRes = await request(app)
        .get("/api/v1/notifications/me")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(
        (notifRes.body.data.notifications as Array<{ eventType: string }>).some(
          (n) => n.eventType === "document_reviewed"
        )
      ).toBe(true);
    });

    // --- W15 & W7 (Student <-> Admin): Student books consultation -> Admin/Faculty publishes report -> Student StudyPlan syncs & internalNotes stripped ---
    await measure("Student<->Admin: Appointment booking & report StudyPlan sync", async () => {
      await EntitlementModel.create({
        studentUserId,
        studentId,
        sourceItemCode: "CONS-CREDIT-M18",
        entitlementType: "service",
        deliveryWorkflowType: "consultation",
        examCategory: "APC_WRITTEN",
        countryCode: "AU",
        totalCredits: 2,
        usedCredits: 0,
        remainingCredits: 2,
        purchasedQuantity: 1,
        validUntil: new Date(Date.now() + 90 * 86400_000),
        status: "active",
      });

      const futureSlot = new Date(Date.now() + 3 * 86400_000).toISOString();
      const bookRes = await request(app)
        .post("/api/v1/appointments")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          hostUserId: superAdminId,
          consultationType: "exam_strategy",
          topic: "APC Written Vignette Strategy",
          scheduledFor: futureSlot,
          durationMinutes: 45,
          useConsultationCredit: true,
        });
      expect(bookRes.status).toBe(201);
      const apptId = bookRes.body.data.appointment._id as string;

      const repRes = await request(app)
        .post(`/api/v1/appointments/${apptId}/report`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          studentVisibleRecommendations: "Complete 25 cardiopulmonary red-flag questions this week.",
          internalNotes: "CONFIDENTIAL STAFF NOTE — student needs pacing drill.",
          weakSubjects: ["Cardiopulmonary"],
          assignedTasks: ["Review ICU ABG threshold table"],
          createStudyTasks: true,
        });
      expect(repRes.status).toBe(200);

      const studentAppt = await request(app)
        .get("/api/v1/appointments")
        .set("Authorization", `Bearer ${studentToken}`);
      const matched = (studentAppt.body.data.appointments as Array<{ _id: string; consultationReport?: { studentVisibleRecommendations: string }; internalNotes?: string }>).find(
        (a) => String(a._id) === apptId
      );
      expect(matched?.consultationReport?.studentVisibleRecommendations).toContain("cardiopulmonary");
      expect(matched?.internalNotes).toBeUndefined();

      const plannerRes = await request(app)
        .get("/api/v1/study-planner/me")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(plannerRes.status).toBe(200);
      expect(
        JSON.stringify(plannerRes.body.data).includes("Review ICU ABG threshold table")
      ).toBe(true);
    });

    // --- W14 (Student -> Admin): Paid Australian Exam Start -> Answer Save -> Submit -> Admin Engine Monitor sync ---
    await measure("Student->Admin: Exam attempt start, answer autosave, submit & Admin monitor sync", async () => {
      await EntitlementModel.create({
        studentUserId,
        studentId,
        sourceItemCode: "APC-MOCK-PACK-M18",
        entitlementType: "mock_exam",
        examCategory: "APC_WRITTEN",
        countryCode: "AU",
        totalCredits: 2,
        usedCredits: 0,
        remainingCredits: 2,
        purchasedQuantity: 1,
        validUntil: new Date(Date.now() + 90 * 86400_000),
        status: "active",
      });

      const startRes = await request(app)
        .post("/api/v1/exam-attempts/start")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({ examCode: "APC-DIAG-01", confirmedAttemptConsumption: true });
      expect(startRes.status).toBe(200);
      const attemptId = startRes.body.data.attempt.id as string;
      const attemptCode = startRes.body.data.attempt.attemptCode as string;
      const sessionToken = startRes.body.data.attempt.activeSessionToken as string;
      const firstQid = startRes.body.data.attempt.questions[0].questionId as string;

      const saveRes = await request(app)
        .patch(`/api/v1/exam-attempts/${attemptId}/answers`)
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          sessionToken,
          questionId: firstQid,
          sectionIndex: 0,
          selectedOptionKey: "A",
          questionTimeDeltaMs: 15000,
        });
      expect(saveRes.status).toBe(200);

      const subRes = await request(app)
        .post(`/api/v1/exam-attempts/${attemptId}/submit`)
        .set("Authorization", `Bearer ${studentToken}`)
        .send({ sessionToken });
      expect(subRes.status).toBe(200);

      const adminAttempts = await request(app)
        .get("/api/v1/exam-attempts/admin/list")
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(adminAttempts.status).toBe(200);
      const row = (adminAttempts.body.data.attempts as Array<{ attemptCode: string; status: string; answeredCount: number }>).find(
        (a) => a.attemptCode === attemptCode
      );
      expect(row?.status).toBe("submitted");
      expect(row?.answeredCount).toBe(1);
    });

    // --- W16 & W8 (Student <-> Admin): Support Ticket & Reply bidirectional sync ---
    let ticketId = "";
    await measure("Student<->Admin: Support ticket creation & reply sync", async () => {
      const tRes = await request(app)
        .post("/api/v1/support/tickets")
        .set("Authorization", `Bearer ${studentToken}`)
        .send({
          category: "examination",
          subject: "Question on APC Paper 2 Break",
          message: "Checking scheduled break policy between sections.",
        });
      expect(tRes.status).toBe(201);
      ticketId = tRes.body.data.ticket._id as string;

      const adminList = await request(app)
        .get("/api/v1/support/tickets")
        .set("Authorization", `Bearer ${superAdminToken}`);
      expect(
        (adminList.body.data.tickets as Array<{ _id: string }>).some((t) => String(t._id) === ticketId)
      ).toBe(true);

      const replyRes = await request(app)
        .post(`/api/v1/support/tickets/${ticketId}/reply`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          body: "APC Written Paper 2 allows a scheduled break between Part 1 and Part 2.",
          isInternal: false,
        });
      expect(replyRes.status).toBe(200);

      const myTickets = await request(app)
        .get("/api/v1/support/tickets/me")
        .set("Authorization", `Bearer ${studentToken}`);
      const myT = (myTickets.body.data.tickets as Array<{ _id: string; messages: Array<{ body: string }> }>).find(
        (t) => String(t._id) === ticketId
      );
      expect(
        myT?.messages.some((m) => m.body.includes("scheduled break between Part 1 and Part 2"))
      ).toBe(true);
    });

    // --- W9 (Admin -> Student): Admin extends entitlement validity -> Student Entitlements immediately reflect updated validUntil ---
    await measure("Admin->Student: Entitlement extension & validity sync", async () => {
      const studentEnt = await EntitlementModel.findOne({ studentUserId }).lean();
      expect(studentEnt).toBeDefined();
      const extRes = await request(app)
        .patch(`/api/v1/entitlements/admin/${studentEnt!._id}/extend`)
        .set("Authorization", `Bearer ${superAdminToken}`)
        .send({
          additionalDays: 30,
          reason: "Goodwill 30-day cohort extension granted",
        });
      expect(extRes.status).toBe(200);

      const myEntRes = await request(app)
        .get("/api/v1/entitlements/me")
        .set("Authorization", `Bearer ${studentToken}`);
      expect(myEntRes.status).toBe(200);
      const updated = (myEntRes.body.data.entitlements as Array<{ _id: string; validUntil: string }>).find(
        (e) => String(e._id) === String(studentEnt!._id)
      );
      expect(new Date(updated!.validUntil).getTime()).toBeGreaterThan(
        new Date(studentEnt!.validUntil).getTime()
      );
    });

    // --- Persistence Check After Fresh Login / Session Restart ---
    await measure("Persistence: Fresh student login preserves all synced state", async () => {
      const freshLogin = await request(app).post("/api/v1/auth/login").send({
        email: "riya.m18@example.com",
        password: "Student#Strong2026",
      });
      expect(freshLogin.status).toBe(200);
      const freshToken = freshLogin.body.data.accessToken as string;

      const freshProfile = await request(app)
        .get("/api/v1/students/me/profile")
        .set("Authorization", `Bearer ${freshToken}`);
      expect(freshProfile.body.data.profile.fullName).toBe("Dr. Riya Deshmukh");
      expect(freshProfile.body.data.profile.targetCountryCode).toBe("AU");
      expect(freshProfile.body.data.profile.studentId).toBe(studentId);
    });

    expect(syncResults.length).toBeGreaterThanOrEqual(11);
    for (const r of syncResults) {
      expect(r.latencyMs).toBeLessThan(5000);
    }
    console.info("[M18-SYNC-LATENCY]", JSON.stringify(syncResults));
  });
});
