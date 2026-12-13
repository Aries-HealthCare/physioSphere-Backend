import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { LeadModel } from "../../src/database/models/lead.model";
import { OrderModel } from "../../src/database/models/order.model";
import { PaymentModel } from "../../src/database/models/payment.model";
import { RefundModel } from "../../src/database/models/refund.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { SystemSettingModel } from "../../src/database/models/systemSetting.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function seedAdminUser(email: string, roleKey: string) {
  const user = await UserModel.create({
    email,
    passwordHash: await hashPassword("AdminStrong#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    employeeCode: `EMP-${roleKey.toUpperCase()}`,
    fullName: `Staff ${roleKey}`,
    department: "Operations",
    designation: roleKey,
    assignedCountryCodes: [],
    isActive: true,
  });
  return {
    userId: String(user._id),
    accessToken: signAccessToken({
      sub: String(user._id),
      email: user.email,
      accountType: "admin",
      roleKeys: [roleKey],
    }),
  };
}

async function seedStudent(params: {
  email: string;
  studentId: string;
  fullName: string;
  residentialCountry: string;
  targetCountryCode: "CA" | "UK" | "AU";
  targetAuthorityCode: "CAPR" | "HCPC" | "APC";
  emailVerified: boolean;
}) {
  const user = await UserModel.create({
    email: params.email,
    passwordHash: await hashPassword("StudentStrong#2026"),
    accountType: "student",
    roleKeys: ["student"],
    emailVerified: params.emailVerified,
    emailVerifiedAt: params.emailVerified ? new Date() : null,
    status: params.emailVerified ? "active" : "pending_verification",
  });
  await StudentProfileModel.create({
    userId: user._id,
    studentId: params.studentId,
    fullName: params.fullName,
    age: 26,
    gender: "male",
    residentialAddress: "12 Clinic Street",
    residentialCountry: params.residentialCountry,
    phoneCountryCode: "+91",
    phoneNumber: "9898989898",
    destinationDecision: "decided",
    targetCountryCode: params.targetCountryCode,
    targetAuthorityCode: params.targetAuthorityCode,
    targetExamCode: params.targetCountryCode === "CA" ? "CPTE_WRITTEN" : null,
    qrVerificationCode: `QR-${params.studentId}`,
    termsAcceptedAt: new Date(),
    privacyAcceptedAt: new Date(),
  });
  return user._id;
}

describe("Module 04 — Executive Dashboard Intelligence, Multi-Dimensional Filters & Business Targets", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
  });

  it("computes real database metrics separating residence from destination, commerce mix, pending ageing, and operational priorities", async () => {
    const superAdmin = await seedAdminUser("sa.m4@physiosphere.in", "super_admin");

    const sCa = await seedStudent({
      email: "ca.india@physiosphere.in",
      studentId: "PS-M4-001",
      fullName: "Aarav Canada",
      residentialCountry: "India",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
      emailVerified: true,
    });
    const sUk = await seedStudent({
      email: "uk.uae@physiosphere.in",
      studentId: "PS-M4-002",
      fullName: "Sara UK",
      residentialCountry: "UAE",
      targetCountryCode: "UK",
      targetAuthorityCode: "HCPC",
      emailVerified: false,
    });

    await LeadModel.create([
      {
        leadId: "LD-M4-01",
        status: "Qualified",
        priority: "high",
        leadSource: "whatsapp",
        fullName: "Lead One",
        normalizedPhone: "+919000000001",
        email: "lead1@example.in",
        qualification: "BPT",
        preferredPathway: "CA CAPR",
        fingerprint: "m4-fp-1",
      },
      {
        leadId: "LD-M4-02",
        status: "Converted",
        priority: "medium",
        leadSource: "organic_search",
        fullName: "Lead Two",
        normalizedPhone: "+919000000002",
        email: "lead2@example.in",
        qualification: "MPT",
        preferredPathway: "UK HCPC",
        fingerprint: "m4-fp-2",
      },
    ]);

    const now = new Date();
    const paidOrder = await OrderModel.create({
      orderNumber: "ORD-M4-01",
      studentUserId: sCa,
      studentId: "PS-M4-001",
      currency: "INR",
      purchaseModel: "individual_service",
      items: [
        {
          itemType: "service",
          itemCode: "CA-MOCK-01",
          itemName: "CPTE Mock Pack",
          quantity: 2,
          unitAmountMinorUnits: 250_000,
          taxRateBps: 0,
          examCategory: "CPTE_WRITTEN",
          mockCredits: 2,
          validityDays: 90,
        },
      ],
      subtotalMinorUnits: 500_000,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: 500_000,
      status: "paid",
      paidAt: now,
    });

    await OrderModel.create({
      orderNumber: "ORD-M4-PEND",
      studentUserId: sUk,
      studentId: "PS-M4-002",
      currency: "INR",
      purchaseModel: "predefined_package",
      items: [
        {
          itemType: "package",
          itemCode: "UK-HCPC-PRO",
          itemName: "UK Documentation Pro",
          quantity: 1,
          unitAmountMinorUnits: 900_000,
          taxRateBps: 0,
          examCategory: null,
          mockCredits: 0,
          validityDays: 180,
        },
      ],
      subtotalMinorUnits: 900_000,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: 900_000,
      status: "payment_pending",
      createdAt: new Date(now.getTime() - 4 * 3600_000),
    });

    const payment = await PaymentModel.create({
      orderId: paidOrder._id,
      orderNumber: paidOrder.orderNumber,
      studentUserId: sCa,
      amountMinorUnits: 500_000,
      currency: "INR",
      gatewayPaymentId: "rzp_m4_pay_1",
      gatewayFeeMinorUnits: 10_000,
      status: "captured",
      capturedAt: now,
    });

    await RefundModel.create({
      refundNumber: "RFD-M4-01",
      orderId: paidOrder._id,
      paymentId: payment._id,
      amountMinorUnits: 100_000,
      currency: "INR",
      type: "partial",
      reason: "Partial adjustment",
      status: "processed",
      processedBy: sCa,
      processedAt: now,
    });

    await EntitlementModel.create({
      studentUserId: sCa,
      studentId: "PS-M4-001",
      sourceItemCode: "CA-MOCK-01",
      entitlementType: "mock_exam",
      examCategory: "CPTE_WRITTEN",
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      validFrom: new Date(now.getTime() - 10 * 86400_000),
      validUntil: new Date(now.getTime() + 3 * 86400_000),
      status: "active",
    });

    const res = await request(app)
      .get("/api/v1/dashboard/overview?range=30d")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);

    expect(res.status).toBe(200);
    const data = res.body.data;

    expect(data.leads.totalLeads).toBe(2);
    expect(data.leads.qualifiedLeads).toBe(1);
    expect(data.leads.convertedLeads).toBe(1);
    expect(data.leads.leadConversionRatePercent).toBe(50);

    expect(data.students.totalRegistrations).toBe(2);
    expect(data.students.verifiedStudents).toBe(1);
    expect(data.students.unverifiedStudents).toBe(1);

    // Residence vs Destination distinction
    expect(data.geo.byResidenceCountry).toEqual(
      expect.arrayContaining([
        { country: "India", count: 1 },
        { country: "UAE", count: 1 },
      ])
    );
    expect(data.geo.revenueByDestination).toEqual(
      expect.arrayContaining([
        { countryCode: "CA", inrEquivalentMinorUnits: 500_000, orderCount: 1 },
      ])
    );

    // Financial calculations (500k gross - 100k refund = 400k net - 10k fees = 390k operating profit)
    expect(data.financial.actualGrossCollectionsInrMinorUnits).toBe(500_000);
    expect(data.financial.refundsInrMinorUnits).toBe(100_000);
    expect(data.financial.netCollectionsInrMinorUnits).toBe(400_000);
    expect(data.financial.estimatedOperatingProfitInrMinorUnits).toBe(390_000);
    expect(data.financial.pendingPaymentsCount).toBe(1);
    expect(data.financial.pendingPaymentsMinorUnits).toBe(900_000);
    expect(data.financial.mockExamSalesCount).toBe(2);

    // Operational queues
    expect(data.operations.abandonedCheckoutsCount).toBe(1);
    expect(data.operations.expiringServicesCount).toBe(1);

    // Multi-dimensional filters narrow properly
    const filtered = await request(app)
      .get("/api/v1/dashboard/overview?range=30d&residenceCountry=UAE&leadSource=whatsapp")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.students.totalRegistrations).toBe(1);
    expect(filtered.body.data.leads.totalLeads).toBe(1);
  });

  it("persists editable multi-KPI business targets, syncs revenue target, writes audit log, and enforces RBAC 403", async () => {
    const superAdmin = await seedAdminUser("sa.targets@physiosphere.in", "super_admin");
    const supportStaff = await seedAdminUser("sup.targets@physiosphere.in", "support_executive");

    const forbidden = await request(app)
      .put("/api/v1/dashboard/business-targets")
      .set("Authorization", `Bearer ${supportStaff.accessToken}`)
      .send({
        monthlyRevenueTargetInr: 1_500_000,
        weeklyLeadTarget: 75,
        monthlyRegistrationTarget: 150,
        monthlyConsultationTarget: 45,
        monthlyMockExamSalesTarget: 60,
        monthlyPackageSalesTarget: 30,
        monthlyOperatingExpensesInr: 200_000,
      });
    expect(forbidden.status).toBe(403);

    const putRes = await request(app)
      .put("/api/v1/dashboard/business-targets")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({
        monthlyRevenueTargetInr: 1_250_000,
        weeklyLeadTarget: 65,
        monthlyRegistrationTarget: 120,
        monthlyConsultationTarget: 40,
        monthlyMockExamSalesTarget: 55,
        monthlyPackageSalesTarget: 25,
        monthlyOperatingExpensesInr: 150_000,
      });

    expect(putRes.status).toBe(200);
    expect(putRes.body.data.weeklyLeadTarget).toBe(65);

    const revSetting = await SystemSettingModel.findOne({
      key: "monthly_revenue_target_inr_minor",
    }).lean();
    expect(revSetting?.value).toBe(125_000_000);

    const audit = await AuditLogModel.findOne({ action: "BUSINESS_TARGETS_UPDATED" }).lean();
    expect(audit).toBeTruthy();

    const ovRes = await request(app)
      .get("/api/v1/dashboard/overview?range=30d")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.data.businessTargetsConfig.weeklyLeadTarget).toBe(65);
    expect(ovRes.body.data.financial.monthlyTargetInrMinorUnits).toBe(125_000_000);
  });
});
