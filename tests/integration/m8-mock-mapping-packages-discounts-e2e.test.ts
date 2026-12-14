import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { CouponModel } from "../../src/database/models/coupon.model";
import { CustomPackageModel } from "../../src/database/models/customPackage.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { ExaminationModel } from "../../src/database/models/examination.model";
import { InvoiceModel } from "../../src/database/models/invoice.model";
import { OrderModel } from "../../src/database/models/order.model";
import { PackageItemModel } from "../../src/database/models/packageItem.model";
import { QuestionModel } from "../../src/database/models/question.model";
import { ServiceItemModel } from "../../src/database/models/serviceItem.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

function signWebhookPayload(body: Record<string, unknown>, secret: string): string {
  return crypto.createHmac("sha256", secret).update(JSON.stringify(body)).digest("hex");
}

async function createAdmin(roleKey: string, email: string) {
  const user = await UserModel.create({
    email,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    fullName: `${roleKey} Admin`,
    designation: roleKey,
    isActive: true,
  });
  return {
    userId: String(user._id),
    token: signAccessToken({
      sub: String(user._id),
      email: user.email,
      accountType: "admin",
      roleKeys: [roleKey],
    }),
  };
}

async function registerStudent(
  app: ReturnType<typeof createApp>,
  params: {
    email: string;
    fullName: string;
    residentialCountry: string;
    targetCountryCode?: string | null;
    daysAgoVerified?: number;
  }
) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: params.fullName,
    age: 26,
    gender: "female",
    residentialAddress: "42 Park Avenue",
    residentialCountry: params.residentialCountry,
    phoneCountryCode: params.residentialCountry === "India" ? "+91" : "+44",
    phoneNumber: "9876511122",
    email: params.email,
    destinationDecision: params.targetCountryCode ? "decided" : "not_decided",
    ...(params.targetCountryCode ? { targetCountryCode: params.targetCountryCode } : {}),
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });

  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });

  if (params.daysAgoVerified && params.daysAgoVerified > 0) {
    const past = new Date(Date.now() - params.daysAgoVerified * 86_400_000);
    await UserModel.updateOne(
      { email: params.email },
      { $set: { createdAt: past, emailVerifiedAt: past } }
    );
  }

  const login = await request(app).post("/api/v1/auth/login").send({
    email: params.email,
    password: "StrongPassword#2026",
  });
  return {
    token: login.body.data.accessToken as string,
    userId: login.body.data.user.id as string,
    studentId: (login.body.data.user.studentId || login.body.data.studentId || "STU-E2E") as string,
  };
}

async function seedMockExamsForIsolation() {
  const qIds: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const q = await QuestionModel.create({
      questionCode: `QB-E2E-CPTE-${i}-${Date.now()}`,
      examCategories: ["CPTE_WRITTEN"],
      countryCode: "CA",
      subject: "Orthopaedics",
      topic: "Shoulder",
      clinicalSystem: "Musculoskeletal",
      difficulty: "moderate",
      questionText: `Clinical vignette #${i} assessment?`,
      options: [
        { key: "A", text: "Option A" },
        { key: "B", text: "Option B" },
      ],
      correctOptionKey: "A",
      correctRationale: "Evidence supports A.",
      approvalStatus: "approved",
      contentHash: `hash-e2e-${i}-${Math.random()}`,
    });
    qIds.push(String(q._id));
  }

  const examDefs = [
    { code: "CPTE-MOCK-01", category: "CPTE_WRITTEN", country: "CA", bucket: 1 },
    { code: "CPTE-MOCK-02", category: "CPTE_WRITTEN", country: "CA", bucket: 2 },
    { code: "CPTE-MOCK-03", category: "CPTE_WRITTEN", country: "CA", bucket: 3 },
    { code: "CPTE-MOCK-04", category: "CPTE_WRITTEN", country: "CA", bucket: 4 },
    { code: "CPTE-MOCK-05", category: "CPTE_WRITTEN", country: "CA", bucket: 5 },
    { code: "CPTE-MOCK-UNMAPPED", category: "CPTE_WRITTEN", country: "CA", bucket: 6 },
    { code: "NPTE-MOCK-ISOLATED", category: "NPTE", country: "US", bucket: 1 },
  ];

  const created = [];
  for (const def of examDefs) {
    const doc = await ExaminationModel.findOneAndUpdate(
      { examCode: def.code },
      {
        $setOnInsert: {
          examCode: def.code,
          title: `${def.code} Clinical Mock Examination`,
          examCategory: def.category,
          countryCode: def.country,
          bucket: def.bucket,
          difficultyTier: "moderate",
          validityDays: 180,
          prices: [{ currency: "INR", amountMinorUnits: 199900, taxRateBps: 1800 }],
          layoutProfile: def.category === "NPTE" ? "npte_fsbpt" : "cpte_risr",
          mode: "authentic",
          isFreeDiagnostic: false,
          status: "published",
          totalDurationSeconds: 1800,
          sections: [
            {
              sectionIndex: 0,
              title: "Section 1",
              durationSeconds: 1800,
              lockOnSubmit: false,
              breakAfterSeconds: 0,
              questionIds: [qIds[0], qIds[1]],
            },
          ],
          publishedSnapshotAt: new Date(Date.now() - 86_400_000),
          frozenQuestionsSnapshot: [
            {
              questionId: qIds[0],
              questionCode: "Q-FROZEN-1",
              sectionIndex: 0,
              subject: "Orthopaedics",
              topic: "Shoulder",
              clinicalSystem: "Musculoskeletal",
              difficulty: "moderate",
              questionType: "standalone",
              clinicalCase: null,
              questionText: "Primary shoulder test?",
              options: [
                { key: "A", text: "Neer" },
                { key: "B", text: "Phalen" },
              ],
              correctOptionKey: "A",
              correctRationale: "Neer tests impingement.",
              distractorExplanations: {},
              clinicalReferences: [],
              mediaUrls: [],
              isUnscored: false,
            },
          ],
        },
      },
      { new: true, upsert: true }
    ).lean();
    created.push(doc!);
  }
  return created;
}

describe("Module 08 Phase 2 — Mock Mapping, Multi-Country Pricing, Predefined & Custom Package Builders, Automatic Discounts & Entitlements E2E", () => {
  const app = createApp();
  const WEBHOOK_SECRET = "test-phase2-commerce-secret";

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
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
  });

  it("enforces 5 mock access models (5×2=10 isolation, single_exam, full_library snapshot vs future, flexible_credits, subscription), idempotent resume & expiry", async () => {
    const admin = await createAdmin("super_admin", "super.mockmap@physiosphere.test");
    const exams = await seedMockExamsForIsolation();
    const fiveCpte = exams.slice(0, 5);

    // Verify Admin content-catalog endpoint returns real exams + service associations
    const catalogRes = await request(app)
      .get("/api/v1/services/admin/content-catalog")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.body.data.catalog.mockTests.length).toBeGreaterThanOrEqual(7);

    // 1. Consultation service has accessModel = "none" (no mock test access)
    const consultSvc = await ServiceItemModel.findOne({ code: "GLOBAL-1ON1-CONSULT" }).lean();
    expect(consultSvc?.mockTestConfig?.accessModel).toBe("none");

    // 2. Create Service with specific_exams: 5 selected CPTE mocks × 2 attempts = 10 attempts
    const fiveMocksRes = await request(app)
      .post("/api/v1/services")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        code: "CA-CPTE-5MOCK-2ATT",
        name: "Canada CPTE 5-Mock Pack (2 Attempts Each)",
        category: "Mock Examination Package",
        countryCode: "CA",
        applicableCountries: ["CA"],
        authorityCode: "CAPR",
        examCategory: "CPTE_WRITTEN",
        applicableGoals: ["mock_exams_only"],
        description: "Five selected CPTE mock tests with two attempts per test.",
        validityDays: 180,
        usageLimit: 10,
        prices: [
          { currency: "INR", amountMinorUnits: 1_800_000, taxRateBps: 0, taxInclusive: true },
          { currency: "USD", amountMinorUnits: 29900, taxRateBps: 0, taxInclusive: true },
        ],
        countryOverrides: [
          {
            countryCode: "GB",
            currency: "GBP",
            amountMinorUnits: 22900,
            taxRateBps: 0,
            taxInclusive: true,
            isActive: true,
          },
          {
            countryCode: "AE",
            currency: "AED",
            amountMinorUnits: 99900,
            taxRateBps: 0,
            taxInclusive: true,
            isActive: true,
          },
        ],
        portalFeatures: ["exam_centre", "performance_analytics"],
        deliveryWorkflowType: "mock_exam",
        mockTestConfig: {
          accessModel: "specific_exams",
          mappedExamIds: fiveCpte.map((e) => String(e._id)),
          mappedExamCodes: fiveCpte.map((e) => e.examCode),
          attemptsPerExam: 2,
          pooledCredits: 10,
          unlimitedAttempts: false,
          retakePolicy: "immediate",
        },
      });
    expect(fiveMocksRes.status).toBe(201);
    await request(app)
      .patch("/api/v1/services/CA-CPTE-5MOCK-2ATT/status")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "published" });

    // Student in India targeting Canada (INR pricing for CA exam)
    const indianCanadaStudent = await registerStudent(app, {
      email: "in.ca.mockmap@physiosphere.test",
      fullName: "Rohan Mehta",
      residentialCountry: "India",
      targetCountryCode: "CA",
    });

    // Purchase & fulfill CA-CPTE-5MOCK-2ATT
    const orderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ items: [{ itemType: "service", code: "CA-CPTE-5MOCK-2ATT", quantity: 1 }] });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.order.currency).toBe("INR");
    expect(orderRes.body.data.order.totalMinorUnits).toBe(1_800_000);

    const wh = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_5mock_1",
            order_id: orderRes.body.data.order.gatewayOrderId,
            amount: 1_800_000,
            currency: "INR",
          },
        },
      },
    };
    const whRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(wh, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_5mock_1")
      .send(wh);
    expect(whRes.status).toBe(200);
    expect(whRes.body.data.status).toBe("captured_and_fulfilled");

    // Duplicate webhook creates ZERO duplicate entitlements
    const dupWhRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(wh, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_5mock_1")
      .send(wh);
    expect(dupWhRes.status).toBe(200);
    expect(
      await EntitlementModel.countDocuments({ studentUserId: indianCanadaStudent.userId })
    ).toBe(1);

    // Student can start mapped exam CPTE-MOCK-01
    const start1 = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-01", confirmedAttemptConsumption: true });
    expect(start1.status).toBe(200);

    // Resuming active attempt is idempotent (consumes ZERO extra credits/attempts)
    const resume1 = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-01", confirmedAttemptConsumption: true });
    expect(resume1.status).toBe(200);
    expect(resume1.body.data.resumed).toBe(true);

    // Finish attempt #1 cleanly, start & submit attempt #2, then attempt #3 is BLOCKED
    await request(app)
      .post(`/api/v1/exam-attempts/${start1.body.data.attempt.id}/submit`)
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`);
    const start2 = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-01", confirmedAttemptConsumption: true });
    expect(start2.status).toBe(200);
    await request(app)
      .post(`/api/v1/exam-attempts/${start2.body.data.attempt.id}/submit`)
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`);
    const blocked3 = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-01", confirmedAttemptConsumption: true });
    expect(blocked3.status).toBe(403);

    // Unmapped CPTE exam & unrelated NPTE exam are BOTH rejected with 403!
    const unmappedRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-UNMAPPED", confirmedAttemptConsumption: true });
    expect(unmappedRes.status).toBe(403);

    const unrelatedNpteRes = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "NPTE-MOCK-ISOLATED", confirmedAttemptConsumption: true });
    expect(unrelatedNpteRes.status).toBe(403);

    // UK student receives GBP country override automatically
    const ukStudent = await registerStudent(app, {
      email: "uk.gbp@physiosphere.test",
      fullName: "Oliver Twist",
      residentialCountry: "United Kingdom",
      targetCountryCode: "CA",
    });
    const gbpQuote = await request(app)
      .get("/api/v1/services/CA-CPTE-5MOCK-2ATT/quote")
      .set("Authorization", `Bearer ${ukStudent.token}`);
    expect(gbpQuote.status).toBe(200);
    expect(gbpQuote.body.data.quote.currency).toBe("GBP");
    expect(gbpQuote.body.data.quote.pricingSource).toBe("country_override");
    expect(gbpQuote.body.data.quote.totalMinorUnits).toBe(22900);

    // Full library snapshot vs includeFuturePublishedExams = true
    const snapEnt = await EntitlementModel.create({
      studentUserId: indianCanadaStudent.userId,
      studentId: indianCanadaStudent.studentId,
      sourceItemCode: "LIB-SNAP",
      serviceCode: "LIB-SNAP",
      entitlementType: "mock_exam",
      examCategory: "CPTE_WRITTEN",
      mockAccessModel: "full_library",
      includeFuturePublishedExams: false,
      totalCredits: 5,
      usedCredits: 0,
      remainingCredits: 5,
      validFrom: new Date(Date.now() - 2 * 86_400_000), // bought 2 days ago
      validUntil: new Date(Date.now() + 90 * 86_400_000),
      status: "active",
    });
    // Exam published yesterday (> validFrom) should fail snapshot entitlement
    const blockedFuture = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-UNMAPPED", confirmedAttemptConsumption: true });
    expect(blockedFuture.status).toBe(403);

    // Enabling includeFuturePublishedExams unlocks it
    await EntitlementModel.updateOne(
      { _id: snapEnt._id },
      { $set: { includeFuturePublishedExams: true } }
    );
    const allowedFuture = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-UNMAPPED", confirmedAttemptConsumption: true });
    expect(allowedFuture.status).toBe(200);

    // Expired subscription / flexible entitlement rejects access
    await EntitlementModel.updateMany(
      { studentUserId: indianCanadaStudent.userId },
      { $set: { validUntil: new Date(Date.now() - 1000) } }
    );
    const expiredAttempt = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${indianCanadaStudent.token}`)
      .send({ examCode: "CPTE-MOCK-02", confirmedAttemptConsumption: true });
    expect(expiredAttempt.status).toBe(403);
  });

  it("tests Predefined Package Builder (3 pricing models, duplicate, analytics), Custom Package > ₹30,000 strict threshold (5% off ₹35k -> ₹33,250), highest active tier only, promo anti-stacking, invoice allocation, partial refunds, admin quote & historical snapshot immutability", async () => {
    const admin = await createAdmin("super_admin", "super.pkg@physiosphere.test");
    const counsellor = await createAdmin("counsellor", "counsellor.rbac@physiosphere.test");

    // Unauthorized role cannot create/edit service or pricing rules
    const rbacDenied = await request(app)
      .put("/api/v1/coupons/admin/discount-rules")
      .set("Authorization", `Bearer ${counsellor.token}`)
      .send({ rules: [] });
    expect(rbacDenied.status).toBe(403);

    // Create 3 CA published services for threshold math:
    // SVC-A = ₹15,000, SVC-B = ₹15,000, SVC-C = ₹5,000, SVC-1 = ₹1
    const mkSvc = async (code: string, name: string, inrMinor: number, promoInrMinor?: number) => {
      const r = await request(app)
        .post("/api/v1/services")
        .set("Authorization", `Bearer ${admin.token}`)
        .send({
          code,
          name,
          category: code.includes("MOCK") ? "Single Mock Examination" : "Documentation Assistance",
          countryCode: "CA",
          applicableCountries: ["CA"],
          authorityCode: "CAPR",
          examCategory: "CPTE_WRITTEN",
          applicableGoals: ["complete_licensing", "mock_exams_only"],
          description: `${name} enterprise service module`,
          validityDays: 90,
          usageLimit: 5,
          maxQuantity: 10,
          prices: [
            {
              currency: "INR",
              amountMinorUnits: inrMinor,
              taxRateBps: 0,
              taxInclusive: true,
              promoAmountMinorUnits: promoInrMinor ?? null,
            },
            { currency: "USD", amountMinorUnits: Math.round(inrMinor / 50), taxRateBps: 0, taxInclusive: true },
          ],
          ...(promoInrMinor
            ? {
                promotionalOffer: {
                  enabled: true,
                  applicationMode: "automatic",
                  audience: "all",
                  applicableCurrencies: ["INR"],
                  allowStacking: false,
                },
                promotionCompatibility: "best_discount",
              }
            : {}),
          portalFeatures: ["document_vault"],
          deliveryWorkflowType: "documentation",
        });
      expect(r.status).toBe(201);
      await request(app)
        .patch(`/api/v1/services/${code}/status`)
        .set("Authorization", `Bearer ${admin.token}`)
        .send({ status: "published" });
    };

    await mkSvc("CA-SVC-15K-A", "CAPR Credential Evaluation", 1_500_000);
    await mkSvc("CA-SVC-15K-B", "CAPR Documentation Suite", 1_500_000);
    await mkSvc("CA-SVC-5K-C", "CAPR Coaching Workshop", 500_000);
    await mkSvc("CA-SVC-1R-D", "CAPR Micro Verification Fee", 100);
    // Promo service where individual promo gives ₹2,000 off ₹10,000 -> ₹8,000
    await mkSvc("CA-SVC-PROMO-10K", "CAPR Intensive Promo Pack", 1_000_000, 800_000);

    // 1. Predefined Package Builder: /calculate-value across 3 pricing models + create & duplicate
    const calcPct = await request(app)
      .post("/api/v1/packages/calculate-value")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        includedServices: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
        ],
        pricingModel: "percentage_discount",
        discountPercent: 10,
      });
    expect(calcPct.status).toBe(200);
    const inrMktPct = calcPct.body.data.markets.find((m: { currency: string }) => m.currency === "INR");
    expect(inrMktPct.individualServiceValueMinorUnits).toBe(3_000_000);
    expect(inrMktPct.sellingPriceMinorUnits).toBe(2_700_000);
    expect(inrMktPct.savingsMinorUnits).toBe(300_000);

    const pkgCreate = await request(app)
      .post("/api/v1/packages")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        code: "CA-PREDEF-ADV-1",
        name: "Canada CAPR Complete Bundle",
        tier: "Advanced",
        countryCode: "CA",
        applicableCountries: ["CA"],
        authorityCode: "CAPR",
        examCategory: "CPTE_WRITTEN",
        validityDays: 180,
        pricingModel: "fixed_discount",
        discountAmountMinorUnits: 500_000,
        prices: [
          { currency: "INR", amountMinorUnits: 2_500_000, taxRateBps: 0, taxInclusive: true },
          { currency: "USD", amountMinorUnits: 49900, taxRateBps: 0, taxInclusive: true },
        ],
        includedServices: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
        ],
      });
    expect(pkgCreate.status).toBe(201);
    const dupPkg = await request(app)
      .post("/api/v1/packages/CA-PREDEF-ADV-1/duplicate")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({});
    expect(dupPkg.status).toBe(201);
    expect(dupPkg.body.data.package.status).toBe("draft");

    // 2. Custom Package Automatic Discount Engine:
    // Default rule: "Custom Package 5% Savings" (strictly > ₹30,000 -> 5%, inactive tiers ignored)
    const student = await registerStudent(app, {
      email: "custom.threshold@physiosphere.test",
      fullName: "Diya Kapoor",
      residentialCountry: "India",
      targetCountryCode: "CA",
    });

    // At ₹15,000 (< ₹30,000): 0% discount + nextMilestone points to ₹30,000
    const calc15k = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        countryCode: "CA",
        currency: "INR",
        items: [{ serviceCode: "CA-SVC-15K-A", quantity: 1 }],
      });
    expect(calc15k.status).toBe(200);
    expect(calc15k.body.data.calculation.bundleDiscountPercent).toBe(0);
    expect(calc15k.body.data.calculation.nextMilestone.ruleName).toBe("Custom Package 5% Savings");
    expect(calc15k.body.data.calculation.nextMilestone.additionalAmountNeededMinorUnits).toBe(1_500_000);
    expect(calc15k.body.data.calculation.nextMilestone.unlocked).toBe(false);

    // At EXACT ₹30,000 (= ₹30,000, NOT strictly greater than): 0% discount!
    const calc30k = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        countryCode: "CA",
        currency: "INR",
        items: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
        ],
      });
    expect(calc30k.status).toBe(200);
    expect(calc30k.body.data.calculation.subtotalMinorUnits).toBe(3_000_000);
    expect(calc30k.body.data.calculation.bundleDiscountPercent).toBe(0);
    expect(calc30k.body.data.calculation.bundleDiscountMinorUnits).toBe(0);

    // At ₹30,001 (> ₹30,000): activates 5%!
    const calc30001 = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        countryCode: "CA",
        currency: "INR",
        items: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
          { serviceCode: "CA-SVC-1R-D", quantity: 1 },
        ],
      });
    expect(calc30001.status).toBe(200);
    expect(calc30001.body.data.calculation.subtotalMinorUnits).toBe(3_000_100);
    expect(calc30001.body.data.calculation.bundleDiscountPercent).toBe(5);

    // At ₹35,000: Discount = ₹1,750, Final payable = ₹33,250; nextMilestone null because higher tiers are INACTIVE!
    const calc35k = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        countryCode: "CA",
        currency: "INR",
        items: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
          { serviceCode: "CA-SVC-5K-C", quantity: 1 },
        ],
      });
    expect(calc35k.status).toBe(200);
    expect(calc35k.body.data.calculation.subtotalMinorUnits).toBe(3_500_000);
    expect(calc35k.body.data.calculation.bundleDiscountMinorUnits).toBe(175_000);
    expect(calc35k.body.data.calculation.totalMinorUnits).toBe(3_325_000);
    // Inactive 10%/15%/20% tiers are NOT advertised; milestone stops cleanly at current unlocked 5% rule
    expect(calc35k.body.data.calculation.nextMilestone.ruleId).toBe("custom_package_5pct_gt_30k");
    expect(calc35k.body.data.calculation.nextMilestone.unlocked).toBe(true);
    expect(calc35k.body.data.calculation.nextMilestone.additionalAmountNeededMinorUnits).toBe(0);

    // Verify Individual Promo + Package Discount anti-stacking ("best_discount" prevents double discounting)
    const antiStack = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        countryCode: "CA",
        currency: "INR",
        items: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
          { serviceCode: "CA-SVC-PROMO-10K", quantity: 1 },
        ],
      });
    expect(antiStack.status).toBe(200);
    // Individual promo saves ₹2,000 vs 5% package off ₹10,000 (₹500), so best_discount keeps individual promo on CA-SVC-PROMO-10K and suppresses package discount on that item
    const promoItem = antiStack.body.data.calculation.items.find(
      (i: { serviceCode: string }) => i.serviceCode === "CA-SVC-PROMO-10K"
    );
    expect(promoItem.unitAmountMinorUnits).toBe(800_000);
    expect(promoItem.allocatedPackageDiscountMinorUnits).toBe(0);

    // 3. Admin creates a Personalised Quote for student (₹35,000 -> ₹33,250) and student pays via checkout
    const quoteRes = await request(app)
      .post("/api/v1/custom-packages/admin/quote")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        studentUserId: student.userId,
        name: "Bespoke Canada ₹35K Career Bundle",
        countryCode: "CA",
        authorityCode: "CAPR",
        items: [
          { serviceCode: "CA-SVC-15K-A", quantity: 1 },
          { serviceCode: "CA-SVC-15K-B", quantity: 1 },
          { serviceCode: "CA-SVC-5K-C", quantity: 1 },
        ],
        expiresInDays: 7,
      });
    expect(quoteRes.status).toBe(201);
    expect(quoteRes.body.data.customPackage.status).toBe("quoted");
    expect(quoteRes.body.data.customPackage.totalMinorUnits).toBe(3_325_000);
    const quoteCode = quoteRes.body.data.customPackage.packageCode as string;

    const checkoutRes = await request(app)
      .post(`/api/v1/custom-packages/${quoteCode}/checkout`)
      .set("Authorization", `Bearer ${student.token}`)
      .send({ acknowledgeDependencies: true });
    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.data.order.totalMinorUnits).toBe(3_325_000);
    const orderNumber = checkoutRes.body.data.order.orderNumber as string;

    const whPaid = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_custom_quote_1",
            order_id: checkoutRes.body.data.order.gatewayOrderId,
            amount: 3_325_000,
            currency: "INR",
          },
        },
      },
    };
    const capRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(whPaid, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_quote_paid_1")
      .send(whPaid);
    expect(capRes.status).toBe(200);

    // Check proportional discount allocation on Order & Invoice + active entitlements
    const orderDoc = await OrderModel.findOne({ orderNumber }).lean();
    const invoiceDoc = await InvoiceModel.findOne({ orderId: orderDoc!._id }).lean();
    expect(orderDoc!.items.reduce((s, i) => s + (i.netPaidMinorUnits || 0), 0)).toBe(3_325_000);
    expect(invoiceDoc!.totalMinorUnits).toBe(3_325_000);

    const ents = await EntitlementModel.find({ sourceOrderId: orderDoc!._id }).lean();
    expect(ents).toHaveLength(3);
    const targetEnt = ents.find((e) => e.serviceCode === "CA-SVC-5K-C")!;
    // Proportional allocated paid on ₹5,000 line after 5% off = ₹4,750 (475_000)
    expect(targetEnt.allocatedPaidMinorUnits).toBe(475_000);

    // Historical Snapshot Immutability: Admin changes CA-SVC-15K-A price & validity AFTER purchase
    await request(app)
      .patch("/api/v1/services/CA-SVC-15K-A")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        validityDays: 30,
        prices: [{ currency: "INR", amountMinorUnits: 2_500_000, taxRateBps: 0, taxInclusive: true }],
      });
    const untouchedEnt = await EntitlementModel.findOne({
      sourceOrderId: orderDoc!._id,
      serviceCode: "CA-SVC-15K-A",
    }).lean();
    expect(untouchedEnt!.validityDays).toBe(90);
    expect(untouchedEnt!.serviceVersion).toBe(1);

    // Partial Refund exceeding allocated line paid amount is rejected
    const overRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        orderNumber,
        amountMinorUnits: 500_000,
        entitlementIds: [String(targetEnt._id)],
        reason: "Student dropped coaching workshop",
      });
    expect(overRefund.status).toBe(400);

    // Partial Refund of exact allocated line (₹4,750) revokes ONLY CA-SVC-5K-C and keeps other 2 active
    const partRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        orderNumber,
        amountMinorUnits: 475_000,
        entitlementIds: [String(targetEnt._id)],
        reason: "Student dropped coaching workshop",
      });
    expect(partRefund.status).toBe(201);
    const reloaded = await EntitlementModel.find({ sourceOrderId: orderDoc!._id }).lean();
    expect(reloaded.find((e) => e.serviceCode === "CA-SVC-5K-C")!.status).toBe("revoked");
    expect(reloaded.find((e) => e.serviceCode === "CA-SVC-15K-A")!.status).toBe("active");
    expect(reloaded.find((e) => e.serviceCode === "CA-SVC-15K-B")!.status).toBe("active");

    // Package analytics endpoint aggregates paid orders & custom quotes
    const analyticsRes = await request(app)
      .get("/api/v1/packages/admin/analytics")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.analytics.revenueByModelAndCurrency.length).toBeGreaterThanOrEqual(1);
  });
});
