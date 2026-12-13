import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { LeadModel } from "../../src/database/models/lead.model";
import { OrderModel } from "../../src/database/models/order.model";
import { PaymentModel } from "../../src/database/models/payment.model";
import { RefundModel } from "../../src/database/models/refund.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { SystemSettingModel } from "../../src/database/models/systemSetting.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStaff(roleKey: string, emailPrefix: string, fullName: string) {
  const user = await UserModel.create({
    email: `${emailPrefix}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    fullName,
    designation: roleKey,
    department: "Operations",
    isActive: true,
  });
  const token = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
  return { token, userId: String(user._id) };
}

async function createStudent(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName: string,
  residentialCountry: string,
  targetCountryCode: "CA" | "UK"
) {
  await request(app).post("/api/v1/auth/register").send({
    fullName,
    age: 26,
    gender: "female",
    residentialAddress: "14 MG Road, Bengaluru",
    residentialCountry,
    phoneCountryCode: "+91",
    phoneNumber: "9845099887",
    email,
    destinationDecision: "decided",
    targetCountryCode,
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });

  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });

  const user = await UserModel.findOne({ email }).lean();
  const profile = await StudentProfileModel.findOne({ userId: user!._id }).lean();
  return { userId: String(user!._id), studentId: profile!.studentId };
}

describe("M14 Enterprise Reports & Analytics", () => {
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

  it("reconciles DB metrics, separates residence country from destination, computes P&L, and leaves empty custom ranges at zero", async () => {
    const superAdmin = await createStaff("super_admin", "sa.m14", "Super Admin");
    const caStudent = await createStudent(app, "ca.m14@example.com", "Aarav M14", "India", "CA");
    await createStudent(app, "uk.m14@example.com", "Priya M14", "United Arab Emirates", "UK");

    await SystemSettingModel.findOneAndUpdate(
      { key: "monthly_operating_expenses_inr_minor" },
      { $set: { value: 5_000_000 } }, // ₹50,000
      { upsert: true }
    );

    await LeadModel.create({
      leadId: "LD-M14-01",
      status: "Converted",
      leadSource: "direct_website",
      fullName: "=cmd|' /C calc'!A0", // Formula-injection payload to test neutralization in exports
      normalizedPhone: "+919845099887",
      email: "lead.m14@example.com",
      cityState: "Bengaluru, KA",
      qualification: "BPT",
      preferredPathway: "CA",
      fingerprint: "fp-m14-01",
      assignedToUserId: superAdmin.userId,
      assignedToName: "=SUM(1+1)",
    });

    const now = new Date();
    const order = await OrderModel.create({
      orderNumber: "ORD-M14-001",
      studentUserId: caStudent.userId,
      studentId: caStudent.studentId,
      currency: "INR",
      purchaseModel: "predefined_package",
      items: [
        {
          itemType: "package",
          itemCode: "CA-CPTE-COMPLETE",
          itemName: "Canada CPTE Complete Package",
          quantity: 1,
          unitAmountMinorUnits: 3_000_000, // ₹30,000
          taxRateBps: 0,
          examCategory: "CPTE_WRITTEN",
          mockCredits: 5,
          validityDays: 180,
        },
      ],
      subtotalMinorUnits: 3_000_000,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: 3_000_000,
      gatewayProvider: "razorpay",
      status: "partially_refunded",
      paidAt: now,
    });

    const payment = await PaymentModel.create({
      gatewayPaymentId: "pay_m14_001",
      orderId: order._id,
      orderNumber: order.orderNumber,
      studentUserId: caStudent.userId,
      amountMinorUnits: 3_000_000,
      currency: "INR",
      method: "upi",
      status: "captured",
      gatewayFeeMinorUnits: 60_000, // ₹600
      capturedAt: now,
    });

    await RefundModel.create({
      refundNumber: "RFND-M14-001",
      orderId: order._id,
      paymentId: payment._id,
      amountMinorUnits: 500_000, // ₹5,000
      currency: "INR",
      type: "partial",
      reason: "Partial adjustment",
      status: "processed",
      processedBy: superAdmin.userId,
      processedAt: now,
    });

    const res = await request(app)
      .get("/api/v1/reports/enterprise?period=monthly")
      .set("Authorization", `Bearer ${superAdmin.token}`);

    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.executive.totalLeads).toBe(1);
    expect(data.executive.websiteLeads).toBe(1);
    expect(data.executive.convertedLeads).toBe(1);
    expect(data.executive.studentRegistrations).toBe(2);
    expect(data.executive.paidStudents).toBe(1);

    // Residence country MUST NOT be confused with career destination
    const resCountries = data.countries.byResidenceCountry.map((r: { country: string }) => r.country);
    expect(resCountries).toContain("India");
    expect(resCountries).toContain("United Arab Emirates");
    expect(resCountries).not.toContain("CA");

    const destCodes = data.countries.bySelectedDestination.map(
      (d: { destinationCode: string }) => d.destinationCode
    );
    expect(destCodes).toContain("CA");
    expect(destCodes).toContain("UK");
    expect(destCodes).not.toContain("India");

    // Finance reconciliation: 30000 gross - 5000 refund = 25000 net; - 600 gateway - 50000 expenses = -25600
    expect(data.financeRestricted).toBe(false);
    expect(data.finance.grossCollectionsInr).toBe(30000);
    expect(data.finance.refundsInr).toBe(5000);
    expect(data.finance.netCollectionsInr).toBe(25000);
    expect(data.finance.gatewayFeesInr).toBe(600);
    expect(data.finance.operatingExpensesInr).toBe(50000);
    expect(data.finance.estimatedOperatingProfitInr).toBe(-25600);
    expect(data.metricDefinitions.length).toBeGreaterThanOrEqual(4);

    // Historical empty window returns genuine zeroes, never fabricated numbers
    const emptyRes = await request(app)
      .get("/api/v1/reports/enterprise?period=custom&startDate=2020-01-01&endDate=2020-01-31")
      .set("Authorization", `Bearer ${superAdmin.token}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.data.executive.totalLeads).toBe(0);
    expect(emptyRes.body.data.executive.studentRegistrations).toBe(0);
    expect(emptyRes.body.data.finance.grossCollectionsInr).toBe(0);
  });

  it("enforces RBAC on financial views/exports and neutralizes formula injection in CSV & Excel outputs", async () => {
    const teacher = await createStaff("teacher", "teacher.m14", "Teacher Analytics");
    const accountant = await createStaff("accountant", "acc.m14", "Accountant Exports");
    const sa = await createStaff("super_admin", "sa.exp", "Super Admin");

    await LeadModel.create({
      leadId: "LD-FORM-01",
      status: "Converted",
      leadSource: "whatsapp",
      fullName: "Candidate Safe",
      normalizedPhone: "+919800000001",
      email: "safe@example.com",
      cityState: "Mumbai, MH",
      qualification: "BPT",
      preferredPathway: "CA",
      fingerprint: "fp-m14-02",
      assignedToUserId: null,
      assignedToName: "=HYPERLINK(\"http://evil\",\"Click\")",
    });

    // Teacher can view operational /enterprise (finance stripped), rejected 403 on P&L export
    const teacherReport = await request(app)
      .get("/api/v1/reports/enterprise?period=monthly")
      .set("Authorization", `Bearer ${teacher.token}`);
    expect(teacherReport.status).toBe(200);
    expect(teacherReport.body.data.financeRestricted).toBe(true);
    expect(teacherReport.body.data.finance).toBeNull();

    const teacherFinanceExport = await request(app)
      .get("/api/v1/reports/export?reportType=pnl&format=csv&period=monthly")
      .set("Authorization", `Bearer ${teacher.token}`);
    expect(teacherFinanceExport.status).toBe(403);

    // Super Admin exports employees CSV & verifies formula injection prefix (')
    const empCsv = await request(app)
      .get("/api/v1/reports/export?reportType=employees&format=csv&period=monthly")
      .set("Authorization", `Bearer ${sa.token}`);
    expect(empCsv.status).toBe(200);
    expect(empCsv.headers["content-type"]).toContain("text/csv");
    expect(empCsv.text).toContain("'=HYPERLINK");

    // Accountant exports P&L in CSV & Excel SpreadsheetML XML
    const pnlCsv = await request(app)
      .get("/api/v1/reports/export?reportType=pnl&format=csv&period=monthly")
      .set("Authorization", `Bearer ${accountant.token}`);
    expect(pnlCsv.status).toBe(200);
    expect(pnlCsv.text).toContain("EstimatedOperatingProfitINR");

    const pnlExcel = await request(app)
      .get("/api/v1/reports/export?reportType=pnl&format=excel&period=monthly")
      .set("Authorization", `Bearer ${accountant.token}`);
    expect(pnlExcel.status).toBe(200);
    expect(pnlExcel.headers["content-type"]).toContain("application/vnd.ms-excel");
    expect(pnlExcel.text).toContain("<Workbook");
    expect(pnlExcel.text).toContain("EstimatedOperatingProfitINR");
  });
});
