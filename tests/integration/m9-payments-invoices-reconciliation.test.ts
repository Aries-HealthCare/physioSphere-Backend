import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { RefundModel } from "../../src/database/models/refund.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

function signWebhookPayload(body: Record<string, unknown>, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(JSON.stringify(body))
    .digest("hex");
}

async function createStudent(app: ReturnType<typeof createApp>, email: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: "M9 Commerce Student",
    age: 26,
    gender: "female",
    residentialAddress: "15 Juhu Tara Road, Mumbai",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9812345678",
    email,
    destinationDecision: "decided",
    targetCountryCode: "US",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });
  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });
  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });
  return login.body.data.accessToken as string;
}

async function createAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}-m9@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: roleKey });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

describe("M9 Payments, Branded Invoices, Refunds & Reconciliation", () => {
  const app = createApp();
  const WEBHOOK_SECRET = "test-m9-razorpay-webhook-secret-2026";

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("reconciles paid orders across payment, invoice, and entitlements; renders branded invoice with student ownership guard; reconciles partial refunds; and enforces finance RBAC", async () => {
    const superAdminToken = await createAdmin("super_admin");
    const financeToken = await createAdmin("finance_manager");
    const supportToken = await createAdmin("support_executive");
    const buyerToken = await createStudent(app, "m9.buyer@example.com");
    const otherStudentToken = await createStudent(app, "m9.other@example.com");

    // Verify & publish NPTE-ESSENTIAL
    const pub = await request(app)
      .patch("/api/v1/packages/NPTE-ESSENTIAL")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({ clinicallyVerified: true, status: "published" });
    expect(pub.status).toBe(200);

    // 1. Create order -> Razorpay webhook capture -> Invoice & Entitlement created
    const orderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${buyerToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "package", code: "NPTE-ESSENTIAL", quantity: 1 }],
        idempotencyKey: "m9-idem-order-001",
      });
    expect(orderRes.status).toBe(201);
    const orderNumber = orderRes.body.data.order.orderNumber as string;
    const gatewayOrderId = orderRes.body.data.order.gatewayOrderId as string;
    const totalMinorUnits = orderRes.body.data.order.totalMinorUnits as number;

    const webhookBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_m9_rzp_001",
            order_id: gatewayOrderId,
            amount: totalMinorUnits,
            currency: "INR",
            method: "upi",
          },
        },
      },
    };
    const sig = signWebhookPayload(webhookBody, WEBHOOK_SECRET);
    const captureRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_m9_001")
      .send(webhookBody);
    expect(captureRes.status).toBe(200);
    expect(captureRes.body.data.status).toBe("captured_and_fulfilled");

    // Verify reconciliation report reflects >= 1 clean matched order & 0 discrepancies
    const reconBefore = await request(app)
      .get("/api/v1/payments/admin/reconciliation")
      .set("Authorization", `Bearer ${financeToken}`);
    expect(reconBefore.status).toBe(200);
    expect(reconBefore.body.data.summary.cleanMatchedOrders).toBeGreaterThanOrEqual(1);
    expect(reconBefore.body.data.summary.discrepantOrders).toBe(0);
    expect(reconBefore.body.data.summary.grossCollectedInrMinorUnits).toBe(totalMinorUnits);
    expect(reconBefore.body.data.gatewayStatus.webhookSecretConfigured).toBe(true);

    // 2. Fetch invoice number and verify branded invoice document access control & fields
    const myInvoices = await request(app)
      .get("/api/v1/invoices/me")
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(myInvoices.status).toBe(200);
    expect(myInvoices.body.data.invoices).toHaveLength(1);
    const invoiceNumber = myInvoices.body.data.invoices[0].invoiceNumber as string;

    const studentDoc = await request(app)
      .get(`/api/v1/invoices/${invoiceNumber}/document`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(studentDoc.status).toBe(200);
    expect(studentDoc.body.data.invoice.invoiceNumber).toBe(invoiceNumber);
    expect(studentDoc.body.data.payment.gatewayPaymentId).toBe("pay_m9_rzp_001");
    expect(studentDoc.body.data.company.legalName).toContain("PhysioSphere");
    expect(studentDoc.body.data.company.taxRegistrationNote).toBeTruthy();

    const adminDoc = await request(app)
      .get(`/api/v1/invoices/${invoiceNumber}/document`)
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(adminDoc.status).toBe(200);
    expect(adminDoc.body.data.invoice.invoiceNumber).toBe(invoiceNumber);

    const forbiddenDoc = await request(app)
      .get(`/api/v1/invoices/${invoiceNumber}/document`)
      .set("Authorization", `Bearer ${otherStudentToken}`);
    expect(forbiddenDoc.status).toBe(403);
    expect(forbiddenDoc.body.error.code).toBe("INVOICE_ACCESS_DENIED");

    // 3. Partial refund reconciles order status, RefundModel, creditNoteMinorUnits & reconciliation totals
    const refundAmount = 40000;
    const partialRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({
        orderNumber,
        amountMinorUnits: refundAmount,
        reason: "M9 partial fee adjustment",
      });
    expect(partialRefund.status).toBe(201);
    expect(partialRefund.body.data.refund.type).toBe("partial");
    expect(partialRefund.body.data.refund.amountMinorUnits).toBe(refundAmount);

    const savedRefund = await RefundModel.findOne({
      refundNumber: partialRefund.body.data.refund.refundNumber,
    }).lean();
    expect(savedRefund).toBeTruthy();
    expect(savedRefund!.amountMinorUnits).toBe(refundAmount);

    const docAfterRefund = await request(app)
      .get(`/api/v1/invoices/${invoiceNumber}/document`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(docAfterRefund.status).toBe(200);
    expect(docAfterRefund.body.data.order.status).toBe("partially_refunded");
    expect(docAfterRefund.body.data.creditNoteMinorUnits).toBe(refundAmount);
    expect(docAfterRefund.body.data.netPaidMinorUnits).toBe(totalMinorUnits - refundAmount);

    const reconAfter = await request(app)
      .get("/api/v1/payments/admin/reconciliation")
      .set("Authorization", `Bearer ${financeToken}`);
    expect(reconAfter.status).toBe(200);
    expect(reconAfter.body.data.summary.totalRefundedInrMinorUnits).toBe(refundAmount);
    expect(reconAfter.body.data.summary.netCollectedInrMinorUnits).toBe(totalMinorUnits - refundAmount);

    // 4. Support Executive is rejected with 403 on finance reconciliation & refunds
    const supportRecon = await request(app)
      .get("/api/v1/payments/admin/reconciliation")
      .set("Authorization", `Bearer ${supportToken}`);
    expect(supportRecon.status).toBe(403);

    const supportRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({
        orderNumber,
        amountMinorUnits: 1000,
        reason: "Unauthorized attempt",
      });
    expect(supportRefund.status).toBe(403);
  });
});
