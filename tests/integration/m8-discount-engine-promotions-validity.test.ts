import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Module 08 — Configurable Threshold Discount Engine, Promotions & Service Validity", () => {
  const app = createApp();
  let adminToken = "";
  let supportToken = "";
  let studentToken = "";

  beforeAll(async () => {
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

    const pwHash = await hashPassword("Pass#2026");

    const superAdmin = await UserModel.create({
      email: "super.m8cfg@physiosphere.test",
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
      fullName: "Super Admin M8",
      department: "Executive",
      designation: "Super Administrator",
      assignedCountryCodes: [],
      isActive: true,
    });
    adminToken = signAccessToken({
      sub: String(superAdmin._id),
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const support = await UserModel.create({
      email: "support.m8cfg@physiosphere.test",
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
      fullName: "Support Exec M8",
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

    const student = await UserModel.create({
      email: "student.m8cfg@physiosphere.test",
      passwordHash: pwHash,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: student._id,
      studentId: "PS-2026-008001",
      fullName: "Neha Deshmukh",
      age: 25,
      gender: "female",
      residentialAddress: "Baner Road, Pune",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9890011223",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
      qrVerificationCode: "PSV-M8CFG-8001",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });
    studentToken = signAccessToken({
      sub: String(student._id),
      email: student.email,
      accountType: "student",
      roleKeys: ["student"],
    });

    // Create and publish a CA single high-value service for ₹18,000 (qty 2 = ₹36,000 -> crosses ₹30,000 threshold)
    const createSvc = await request(app)
      .post("/api/v1/services")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        code: "CA-CAPR-INTENSIVE-PRO",
        name: "CAPR Complete Coaching & Application Mentorship",
        category: "Coaching",
        countryCode: "CA",
        authorityCode: "CAPR",
        description: "Comprehensive CA CPTE coaching and credentialing support.",
        deliverables: ["12 Live Classes", "Application Review"],
        validityDays: 180,
        validityModel: "fixed_period",
        validityStartTrigger: "confirmed_payment",
        eligibleForCustomPackage: true,
        minQuantity: 1,
        maxQuantity: 3,
        prices: [
          { currency: "INR", amountMinorUnits: 1_800_000, taxRateBps: 1800 },
          { currency: "USD", amountMinorUnits: 25000, taxRateBps: 0 },
        ],
      });
    expect(createSvc.status).toBe(201);

    const pubSvc = await request(app)
      .patch("/api/v1/services/CA-CAPR-INTENSIVE-PRO/status")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "published" });
    expect(pubSvc.status).toBe(200);
  });

  it("triggers default ₹30,000+ 10% threshold discount and adapts immediately when Admin modifies rules", async () => {
    // Qty 1 = ₹18,000 (< ₹30,000) -> 0% discount
    const calcUnder = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        countryCode: "CA",
        authorityCode: "CAPR",
        currency: "INR",
        items: [{ serviceCode: "CA-CAPR-INTENSIVE-PRO", quantity: 1 }],
      });
    expect(calcUnder.status).toBe(200);
    expect(calcUnder.body.data.calculation.bundleDiscountPercent).toBe(0);
    expect(calcUnder.body.data.calculation.bundleDiscountMinorUnits).toBe(0);

    // Qty 2 = ₹36,000 (> ₹30,000 default threshold) -> 5% automatic discount!
    const calcOver = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        countryCode: "CA",
        authorityCode: "CAPR",
        currency: "INR",
        items: [{ serviceCode: "CA-CAPR-INTENSIVE-PRO", quantity: 2 }],
      });
    expect(calcOver.status).toBe(200);
    expect(calcOver.body.data.calculation.subtotalMinorUnits).toBe(3_600_000);
    expect(calcOver.body.data.calculation.bundleDiscountPercent).toBe(5);
    expect(calcOver.body.data.calculation.bundleDiscountMinorUnits).toBe(180_000);
    expect(calcOver.body.data.calculation.appliedDiscountRule.id).toBe("custom_package_5pct_gt_30k");

    // Admin modifies threshold to ₹15,000 and percentage to 15%
    const updateRules = await request(app)
      .put("/api/v1/coupons/admin/discount-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        rules: [
          {
            id: "custom_threshold_15k",
            name: "₹15,000+ Winter Campaign 15% Off",
            isActive: true,
            priority: 1,
            minSubtotalMinorUnits: 1_500_000,
            minDistinctServices: 1,
            discountType: "percentage",
            discountValue: 15,
            maxDiscountCapMinorUnits: null,
            applicableCurrencies: ["INR"],
            applicableCountries: ["CA"],
            includedServiceCodes: [],
            excludedServiceCodes: [],
            allowCouponStacking: true,
          },
        ],
      });
    expect(updateRules.status).toBe(200);

    // Immediately applied to qty 1 (₹18,000) -> 15% off!
    const calcUpdated = await request(app)
      .post("/api/v1/custom-packages/calculate")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        countryCode: "CA",
        authorityCode: "CAPR",
        currency: "INR",
        items: [{ serviceCode: "CA-CAPR-INTENSIVE-PRO", quantity: 1 }],
      });
    expect(calcUpdated.status).toBe(200);
    expect(calcUpdated.body.data.calculation.bundleDiscountPercent).toBe(15);
    expect(calcUpdated.body.data.calculation.bundleDiscountMinorUnits).toBe(270_000);
    expect(calcUpdated.body.data.calculation.appliedDiscountRule.id).toBe("custom_threshold_15k");

    const audit = await AuditLogModel.findOne({
      action: "COMMERCE_DISCOUNT_RULES_UPDATED",
    }).lean();
    expect(audit).toBeTruthy();
  });

  it("blocks >80% discounts, syncs editable ₹1,599->₹999 promotions, and enforces pricing RBAC", async () => {
    const reject100 = await request(app)
      .put("/api/v1/coupons/admin/discount-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        rules: [
          {
            id: "bad_100",
            name: "Unauthorised 100% Free Rule",
            isActive: true,
            priority: 1,
            minSubtotalMinorUnits: 0,
            minDistinctServices: 1,
            discountType: "percentage",
            discountValue: 100,
            applicableCurrencies: ["INR"],
          },
        ],
      });
    expect(reject100.status).toBe(400);

    // Default ₹1,599 -> ₹999 promotion visible cleanly
    const getDefaultPromo = await request(app).get("/api/v1/coupons/promotions");
    expect(getDefaultPromo.status).toBe(200);
    expect(getDefaultPromo.body.data.promotions[0].originalPriceMinorUnits).toBe(159900);
    expect(getDefaultPromo.body.data.promotions[0].promoPriceMinorUnits).toBe(99900);

    // Admin updates offer price to ₹899
    const updatePromo = await request(app)
      .put("/api/v1/coupons/admin/promotions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        promotions: [
          {
            ...getDefaultPromo.body.data.promotions[0],
            promoPriceMinorUnits: 89900,
            isPublished: true,
          },
        ],
      });
    expect(updatePromo.status).toBe(200);

    const getUpdatedPromo = await request(app).get("/api/v1/coupons/promotions");
    expect(getUpdatedPromo.body.data.promotions[0].promoPriceMinorUnits).toBe(89900);

    // Support Executive lacks pricing:write -> 403
    const deniedRule = await request(app)
      .put("/api/v1/coupons/admin/discount-rules")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ rules: [] });
    expect(deniedRule.status).toBe(403);

    const deniedPromo = await request(app)
      .put("/api/v1/coupons/admin/promotions")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ promotions: [] });
    expect(deniedPromo.status).toBe(403);
  });
});
