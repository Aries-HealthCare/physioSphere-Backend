import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { CoachingProgrammeModel } from "../../src/database/models/coachingProgramme.model";
import { CustomPackageModel } from "../../src/database/models/customPackage.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function registerStudent(
  app: ReturnType<typeof createApp>,
  email: string,
  opts: {
    decision: "decided" | "not_decided";
    country?: "UK" | "US" | "CA" | "AU" | "IE" | "AE";
    authority?: "DHA" | "DOH" | "MOHAP";
  }
) {
  const reg = await request(app)
    .post("/api/v1/auth/register")
    .send({
      fullName: "Personalisation Scholar",
      age: 25,
      gender: "female",
      residentialAddress: "14 Marine Lines, Mumbai",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876543210",
      email,
      destinationDecision: opts.decision,
      ...(opts.decision === "decided" ? { targetCountryCode: opts.country } : {}),
      ...(opts.authority ? { targetAuthorityCode: opts.authority } : {}),
      password: "StrongPassword#2026",
      confirmPassword: "StrongPassword#2026",
      termsAccepted: true,
      privacyAccepted: true,
    });
  expect(reg.status).toBe(201);

  const emails = getSentEmails();
  const token = emails[emails.length - 1].metadata!.token as string;
  await request(app).post("/api/v1/auth/verify-email").send({ token });

  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });
  expect(login.status).toBe(200);

  return {
    studentId: reg.body.data.studentId as string,
    userId: login.body.data.user.id as string,
    accessToken: login.body.data.accessToken as string,
  };
}

function signWebhook(body: object, secret: string) {
  const raw = JSON.stringify(body);
  const sig = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  return { raw, sig };
}

describe("M8 Personalisation Engine, Master Catalogue, Custom & Predefined Packages & Entitlements", () => {
  const app = createApp();
  let adminToken = "";
  let staffUserId = "";
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "test-razorpay-webhook-secret-change-in-production";

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
    await seedM3Data();
    await seedM4Data();

    const admin = await UserModel.create({
      email: "admin-m8@physiosphere.test",
      passwordHash: await hashPassword("AdminStrongPass#2026"),
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: admin._id,
      fullName: "M8 Super Admin",
      department: "Executive",
      designation: "Super Administrator",
    });
    staffUserId = String(admin._id);
    adminToken = signAccessToken({
      sub: staffUserId,
      email: admin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("generates goal- & country-isolated dynamic sidebars and dashboards across personas", async () => {
    // 1. Undecided student
    const undecided = await registerStudent(app, "undecided.m8@physiosphere.test", {
      decision: "not_decided",
    });
    const navUndecided = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${undecided.accessToken}`);
    expect(navUndecided.status).toBe(200);
    const uPers = navUndecided.body.data.personalisation;
    expect(uPers.dashboardVariant).toBe("destination_undecided");
    expect(uPers.showExamStats).toBe(false);
    expect(uPers.showJourney).toBe(false);
    expect(uPers.sidebar.some((s: { key: string }) => s.key === "countries")).toBe(true);
    expect(uPers.sidebar.some((s: { key: string }) => s.key === "performance")).toBe(false);

    // 2. DHA Mock-Test-Only student
    const dhaMock = await registerStudent(app, "dhamock.m8@physiosphere.test", {
      decision: "decided",
      country: "AE",
      authority: "DHA",
    });
    const goalDha = await request(app)
      .patch("/api/v1/students/me/goals")
      .set("Authorization", `Bearer ${dhaMock.accessToken}`)
      .send({ primaryGoal: "mock_exams_only" });
    expect(goalDha.status).toBe(200);
    const dPers = goalDha.body.data.personalisation;
    expect(dPers.dashboardVariant).toBe("mock_exam_prep");
    expect(dPers.showDocumentationChecklist).toBe(false);
    expect(dPers.showJourney).toBe(false);
    // Hasn't purchased or attempted exam yet -> performance stats hidden initially!
    expect(dPers.showExamStats).toBe(false);
    expect(JSON.stringify(dPers.sidebar)).not.toContain("HCPC SOP Mapping");
    expect(JSON.stringify(dPers.sidebar)).not.toContain("CORU Assistance");

    // 3. UK HCPC Documentation-Only student -> sees Documents & HCPC SOP, NOT exam centre or stats
    const ukDoc = await registerStudent(app, "ukdoc.m8@physiosphere.test", {
      decision: "decided",
      country: "UK",
    });
    const goalUk = await request(app)
      .patch("/api/v1/students/me/goals")
      .set("Authorization", `Bearer ${ukDoc.accessToken}`)
      .send({ primaryGoal: "documentation_only" });
    expect(goalUk.status).toBe(200);
    const ukPers = goalUk.body.data.personalisation;
    expect(ukPers.dashboardVariant).toBe("documentation_assistance");
    expect(ukPers.showJourney).toBe(true);
    expect(ukPers.showDocumentationChecklist).toBe(true);
    expect(ukPers.showExamStats).toBe(false);
    expect(ukPers.activeFeatures).toContain("hcpc_sop_workspace");
    expect(ukPers.activeFeatures).not.toContain("coru_workspace");
    expect(ukPers.activeFeatures).not.toContain("exam_centre");

    // 4. Ireland CORU student -> sees CORU Assistance, NOT HCPC SOP
    const ieCoru = await registerStudent(app, "iecoru.m8@physiosphere.test", {
      decision: "decided",
      country: "IE",
    });
    const navIe = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${ieCoru.accessToken}`);
    expect(navIe.body.data.personalisation.activeFeatures).toContain("coru_workspace");
    expect(navIe.body.data.personalisation.activeFeatures).not.toContain("hcpc_sop_workspace");

    // 5. Canada CPTE Coaching student
    const caCoach = await registerStudent(app, "cacoach.m8@physiosphere.test", {
      decision: "decided",
      country: "CA",
    });
    const goalCa = await request(app)
      .patch("/api/v1/students/me/goals")
      .set("Authorization", `Bearer ${caCoach.accessToken}`)
      .send({ primaryGoal: "exam_coaching" });
    expect(goalCa.body.data.personalisation.dashboardVariant).toBe("coaching_prep");
    expect(goalCa.body.data.personalisation.activeFeatures).toContain("coaching_programme");
    expect(goalCa.body.data.personalisation.activeFeatures).toContain("topic_practice");

    // 6. Changing destination preserves student entitlements while updating navigation
    await request(app)
      .post("/api/v1/students/me/destination")
      .set("Authorization", `Bearer ${ukDoc.accessToken}`)
      .send({ targetCountryCode: "US", targetState: "Texas" });
    const afterMove = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${ukDoc.accessToken}`);
    expect(afterMove.body.data.personalisation.targetCountryCode).toBe("US");
    expect(afterMove.body.data.personalisation.activeFeatures).not.toContain("hcpc_sop_workspace");
  });

  it("supports Master Service Catalogue versioning while preserving historical purchase prices", async () => {
    // Create new service
    const createSvc = await request(app)
      .post("/api/v1/services")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        code: "AU-APC-STUDY-PREP",
        name: "APC Written Focused Case Drill Pack",
        category: "Topic Preparation",
        countryCode: "AU",
        authorityCode: "APC",
        examCategory: "APC_WRITTEN",
        applicableGoals: ["topic_preparation", "complete_licensing", "custom_package"],
        description: "Targeted 2-paper APC written case preparation bank.",
        deliverables: ["120 written clinical vignettes"],
        validityDays: 90,
        validityModel: "fixed_period",
        validityStartTrigger: "confirmed_payment",
        serviceDeliveryDurationDays: 7,
        usageLimit: 1,
        minQuantity: 1,
        maxQuantity: 3,
        portalFeatures: ["topic_practice", "study_planner"],
        deliveryWorkflowType: "topic_practice",
        prices: [
          { currency: "INR", amountMinorUnits: 400000, taxRateBps: 1800 },
          { currency: "USD", amountMinorUnits: 5000, taxRateBps: 0 },
        ],
      });
    expect(createSvc.status).toBe(201);
    expect(createSvc.body.data.service.status).toBe("draft");
    expect(createSvc.body.data.service.version).toBe(1);

    // Publish service
    const pubSvc = await request(app)
      .patch("/api/v1/services/AU-APC-STUDY-PREP/status")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "published" });
    expect(pubSvc.status).toBe(200);
    expect(pubSvc.body.data.service.status).toBe("published");

    // Student buys individual service at initial price ₹4,000 (+18% GST = ₹4,720)
    const student = await registerStudent(app, "au.m8@physiosphere.test", {
      decision: "decided",
      country: "AU",
    });
    const ordRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "service", code: "AU-APC-STUDY-PREP", quantity: 1 }],
      });
    expect(ordRes.status).toBe(201);
    expect(ordRes.body.data.order.purchaseModel).toBe("individual_service");
    expect(ordRes.body.data.order.totalMinorUnits).toBe(472000);

    // Capture webhook
    const whPayload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_m8_svc_001",
            order_id: ordRes.body.data.order.gatewayOrderId,
            amount: ordRes.body.data.order.totalMinorUnits,
            currency: "INR",
            method: "upi",
          },
        },
      },
    };
    const { raw, sig } = signWebhook(whPayload, webhookSecret);
    const whRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_m8_svc_001")
      .send(JSON.parse(raw));
    expect(whRes.status).toBe(200);

    // Admin updates published price to ₹6,000 -> version becomes 2
    const bumpRes = await request(app)
      .patch("/api/v1/services/AU-APC-STUDY-PREP")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        prices: [{ currency: "INR", amountMinorUnits: 600000, taxRateBps: 1800 }],
        versionNote: "2027 annual price revision",
      });
    expect(bumpRes.status).toBe(200);
    expect(bumpRes.body.data.service.version).toBe(2);
    expect(bumpRes.body.data.service.versionHistory).toHaveLength(2);

    // Historical entitlement retains v1 purchase price snapshot (400000 paise)
    const entRes = await request(app)
      .get("/api/v1/entitlements/me")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(entRes.status).toBe(200);
    expect(entRes.body.data.active[0].serviceVersion).toBe(1);
    expect(entRes.body.data.active[0].purchasePriceMinorUnits).toBe(400000);

    // Renewal order uses NEW published price ₹6,000 (+18% GST = ₹7,080)
    const renewRes = await request(app)
      .post(`/api/v1/entitlements/me/${entRes.body.data.active[0]._id}/renew`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ currency: "INR" });
    expect(renewRes.status).toBe(201);
    expect(renewRes.body.data.order.totalMinorUnits).toBe(708000);
  });

  it("expands Predefined Multi-Service Packages into independent entitlements and ignores duplicate webhooks", async () => {
    const student = await registerStudent(app, "ukbundle.m8@physiosphere.test", {
      decision: "decided",
      country: "UK",
    });

    // Initially mock_exams_only -> no SOP workspace
    await request(app)
      .patch("/api/v1/students/me/goals")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ primaryGoal: "custom_package" });

    const beforeNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(beforeNav.body.data.personalisation.activeFeatures).not.toContain("hcpc_sop_workspace");

    // Admin creates & publishes a custom predefined bundle without mockCredits (no clinical review needed)
    const pkgCreate = await request(app)
      .post("/api/v1/packages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        code: "UK-HCPC-FAST-TRACK",
        name: "UK HCPC CIF + SOP Predefined Bundle",
        tier: "Professional",
        examCategory: "MULTI",
        countryCode: "UK",
        authorityCode: "HCPC",
        targetGoals: ["documentation_only", "complete_licensing"],
        mockCredits: 0,
        validityDays: 150,
        prices: [{ currency: "INR", amountMinorUnits: 2000000, taxRateBps: 1800 }],
        includedServices: [
          { serviceCode: "UK-HCPC-CIF-ASSIST", quantity: 1 },
          { serviceCode: "UK-HCPC-SOP-MAPPING", quantity: 1 },
        ],
        deliverables: ["CIF + SOP Mapping"],
      });
    expect(pkgCreate.status).toBe(201);

    const pkgPub = await request(app)
      .patch("/api/v1/packages/UK-HCPC-FAST-TRACK")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "published" });
    expect(pkgPub.status).toBe(200);

    // Purchase predefined package
    const ordRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "package", code: "UK-HCPC-FAST-TRACK", quantity: 1 }],
      });
    expect(ordRes.status).toBe(201);

    const whPayload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_m8_bundle_001",
            order_id: ordRes.body.data.order.gatewayOrderId,
            amount: ordRes.body.data.order.totalMinorUnits,
            currency: "INR",
          },
        },
      },
    };
    const { raw, sig } = signWebhook(whPayload, webhookSecret);
    const wh1 = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_m8_bundle_dup")
      .send(JSON.parse(raw));
    expect(wh1.status).toBe(200);
    expect(wh1.body.data.status).toBe("captured_and_fulfilled");

    // Duplicate webhook with same event ID -> ignored cleanly without duplicate entitlements
    const wh2 = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_m8_bundle_dup")
      .send(JSON.parse(raw));
    expect(wh2.status).toBe(200);
    expect(wh2.body.data.status).toBe("duplicate_ignored");

    // Verify 2 independent service entitlements created (CIF + SOP) and dynamic sidebar updated!
    const afterNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(afterNav.body.data.personalisation.activeServices).toHaveLength(2);
    expect(afterNav.body.data.personalisation.activeFeatures).toContain("hcpc_sop_workspace");
  });

  it("validates Custom Package Builder server-side rules, dependencies, checkout, expiry & student isolation", async () => {
    const studentA = await registerStudent(app, "customA.m8@physiosphere.test", {
      decision: "decided",
      country: "UK",
    });
    const studentB = await registerStudent(app, "customB.m8@physiosphere.test", {
      decision: "decided",
      country: "AE",
      authority: "DHA",
    });

    // Enforce quantity limits (MENTOR-PERSONAL-SESSIONS maxQuantity = 5)
    const tooMany = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        countryCode: "UK",
        authorityCode: "HCPC",
        currency: "INR",
        items: [{ serviceCode: "MENTOR-PERSONAL-SESSIONS", quantity: 9 }],
      });
    expect(tooMany.status).toBe(400);

    // Selecting SOP mapping without CIF returns dependency prompt without auto-inserting CIF!
    const depCheck = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        countryCode: "UK",
        authorityCode: "HCPC",
        currency: "INR",
        items: [{ serviceCode: "UK-HCPC-SOP-MAPPING", quantity: 1 }],
      });
    expect(depCheck.status).toBe(200);
    expect(depCheck.body.data.calculation.items).toHaveLength(1); // Not auto-inserted!
    expect(depCheck.body.data.calculation.dependencyPrompts).toHaveLength(1);
    expect(depCheck.body.data.calculation.dependencyPrompts[0].missingPrerequisiteCode).toBe(
      "UK-HCPC-CIF-ASSIST"
    );

    // Student creates 2-service Custom Package Draft (below ₹30,000 threshold -> 0% discount + milestone prompt)
    const draftRes = await request(app)
      .post("/api/v1/custom-packages")
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        name: "My Tailored UK Mentorship & Consultation Pack",
        countryCode: "UK",
        authorityCode: "HCPC",
        currency: "INR",
        items: [
          { serviceCode: "CONSULT-COUNTRY-GUIDANCE", quantity: 1 },
          { serviceCode: "MENTOR-PERSONAL-SESSIONS", quantity: 2 },
        ],
      });
    expect(draftRes.status).toBe(201);
    const pkgCode = draftRes.body.data.customPackage.packageCode as string;
    expect(draftRes.body.data.customPackage.bundleDiscountPercent).toBe(0);
    expect(draftRes.body.data.customPackage.status).toBe("draft");

    // Student B cannot edit Student A's custom package draft!
    const crossEdit = await request(app)
      .patch(`/api/v1/custom-packages/${pkgCode}`)
      .set("Authorization", `Bearer ${studentB.accessToken}`)
      .send({
        name: "Hijacked",
        currency: "INR",
        items: [{ serviceCode: "MENTOR-PERSONAL-SESSIONS", quantity: 1 }],
      });
    expect(crossEdit.status).toBe(403);

    // Student A updates draft (adding UK-HCPC-SOP-MAPPING; still below ₹30,000 threshold)
    const editRes = await request(app)
      .patch(`/api/v1/custom-packages/${pkgCode}`)
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        name: "Updated 3-Service UK Custom Pack",
        countryCode: "UK",
        authorityCode: "HCPC",
        currency: "INR",
        items: [
          { serviceCode: "CONSULT-COUNTRY-GUIDANCE", quantity: 1 },
          { serviceCode: "MENTOR-PERSONAL-SESSIONS", quantity: 2 },
          { serviceCode: "UK-HCPC-SOP-MAPPING", quantity: 1 },
        ],
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.customPackage.bundleDiscountPercent).toBe(0);

    // Checkout fails cleanly unless dependency prompt acknowledged when CIF missing
    const blockedCheckout = await request(app)
      .post(`/api/v1/custom-packages/${pkgCode}/checkout`)
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({ acknowledgeDependencies: false });
    expect(blockedCheckout.status).toBe(400);

    // Checkout succeeds with explicit acknowledgement
    const checkoutRes = await request(app)
      .post(`/api/v1/custom-packages/${pkgCode}/checkout`)
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({ acknowledgeDependencies: true });
    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.data.order.purchaseModel).toBe("custom_package");

    // Paid via webhook
    const whPayload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_m8_custom_001",
            order_id: checkoutRes.body.data.order.gatewayOrderId,
            amount: checkoutRes.body.data.order.totalMinorUnits,
            currency: "INR",
          },
        },
      },
    };
    const { raw, sig } = signWebhook(whPayload, webhookSecret);
    const whRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_m8_custom_001")
      .send(JSON.parse(raw));
    expect(whRes.status).toBe(200);

    // Purchased custom package is locked from further student edits (409)
    const lockedRes = await request(app)
      .patch(`/api/v1/custom-packages/${pkgCode}`)
      .set("Authorization", `Bearer ${studentA.accessToken}`)
      .send({
        name: "Attempt Post-Payment Change",
        currency: "INR",
        items: [{ serviceCode: "MENTOR-PERSONAL-SESSIONS", quantity: 1 }],
      });
    expect(lockedRes.status).toBe(409);

    // Admin views & assigns staff on Custom Package CRM + extends entitlement + Coaching auto-enroll test
    const adminList = await request(app)
      .get("/api/v1/custom-packages/admin/all")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.customPackages.some((p: { packageCode: string }) => p.packageCode === pkgCode)).toBe(true);

    const adminPatch = await request(app)
      .patch(`/api/v1/custom-packages/admin/${pkgCode}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ assignedEmployeeId: staffUserId, adminNotes: "Assigned UK Mentor specialist" });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.data.customPackage.adminNotes).toContain("Assigned UK Mentor");

    // Simulate entitlement expiry -> expires automatically on next navigation check
    await EntitlementModel.updateOne(
      { studentUserId: studentA.userId, serviceCode: "UK-HCPC-SOP-MAPPING" },
      { $set: { validUntil: new Date(Date.now() - 3600_000) } }
    );
    const afterExpireNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(afterExpireNav.body.data.personalisation.expiredServices.some((s: { serviceCode: string }) => s.serviceCode === "UK-HCPC-SOP-MAPPING")).toBe(true);

    // Admin extends expired entitlement -> reactivates cleanly!
    const expiredId = afterExpireNav.body.data.personalisation.expiredServices.find(
      (s: { serviceCode: string }) => s.serviceCode === "UK-HCPC-SOP-MAPPING"
    ).id;
    const extRes = await request(app)
      .patch(`/api/v1/entitlements/admin/${expiredId}/extend`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ additionalDays: 30, reason: "Document university verification delay" });
    expect(extRes.status).toBe(200);
    expect(extRes.body.data.entitlement.status).toBe("active");

    // Verify full refund revokes active entitlements cleanly
    const refundRes = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        orderNumber: checkoutRes.body.data.order.orderNumber,
        amountMinorUnits: checkoutRes.body.data.order.totalMinorUnits,
        reason: "Full refund requested in test",
      });
    expect(refundRes.status).toBe(201);
    const activeAfterRefund = await EntitlementModel.countDocuments({
      sourceCustomPackageId: (await CustomPackageModel.findOne({ packageCode: pkgCode }))!._id,
      status: "active",
    });
    expect(activeAfterRefund).toBe(0);

    // Verify Coaching purchase workflow auto-enrolls student into matching active cohort
    const coachStudent = await registerStudent(app, "coachflow.m8@physiosphere.test", {
      decision: "decided",
      country: "US",
    });
    const coachOrd = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${coachStudent.accessToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "service", code: "US-NPTE-COACHING-COHORT", quantity: 1 }],
      });
    const { raw: cRaw, sig: cSig } = signWebhook(
      {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_m8_coach_001",
              order_id: coachOrd.body.data.order.gatewayOrderId,
              amount: coachOrd.body.data.order.totalMinorUnits,
              currency: "INR",
            },
          },
        },
      },
      webhookSecret
    );
    await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", cSig)
      .set("x-razorpay-event-id", "evt_m8_coach_001")
      .send(JSON.parse(cRaw));
    const enrolledCohort = await CoachingProgrammeModel.findOne({
      examCategory: "NPTE",
      enrolledStudentUserIds: coachStudent.userId,
    }).lean();
    expect(enrolledCohort).toBeDefined();
  });
});
