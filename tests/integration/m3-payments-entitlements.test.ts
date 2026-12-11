import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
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
    fullName: "Commerce Student",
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
    email: `${roleKey}@physiosphere.in`,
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

describe("M3 Regional Pricing, Razorpay Webhooks, Entitlements, Invoices & Refunds", () => {
  const app = createApp();
  const WEBHOOK_SECRET = "test-razorpay-webhook-secret-2026";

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

  it("blocks publishing unverified paid packages, validates server prices, rejects invalid webhooks, enforces idempotent capture, and revokes entitlements on full refund", async () => {
    const financeToken = await createAdmin("finance_manager");
    const studentToken = await createStudent(app, "buyer@example.com");

    // Draft paid package cannot be published without clinical verification
    const unverifiedPub = await request(app)
      .patch("/api/v1/packages/NPTE-ESSENTIAL")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({ status: "published" });
    expect(unverifiedPub.status).toBe(400);
    expect(unverifiedPub.body.error.code).toBe("CLINICAL_VERIFICATION_REQUIRED");

    // Verify and publish NPTE-ESSENTIAL (₹999 -> 99900 paise + 18% GST = 117882)
    const publishOk = await request(app)
      .patch("/api/v1/packages/NPTE-ESSENTIAL")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({ clinicallyVerified: true, status: "published" });
    expect(publishOk.status).toBe(200);

    // Create order with idempotencyKey -> duplicate key returns same order
    const order1 = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "package", code: "NPTE-ESSENTIAL", quantity: 1 }],
        idempotencyKey: "idem-order-key-001",
      });
    expect(order1.status).toBe(201);
    expect(order1.body.data.order.subtotalMinorUnits).toBe(99900);
    expect(order1.body.data.order.totalMinorUnits).toBe(117882);

    const orderDup = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        currency: "INR",
        items: [{ itemType: "package", code: "NPTE-ESSENTIAL", quantity: 1 }],
        idempotencyKey: "idem-order-key-001",
      });
    expect(orderDup.status).toBe(200);
    expect(orderDup.body.data.deduplicated).toBe(true);
    expect(orderDup.body.data.order.orderNumber).toBe(
      order1.body.data.order.orderNumber
    );

    const gatewayOrderId = order1.body.data.order.gatewayOrderId as string;
    const totalMinorUnits = order1.body.data.order.totalMinorUnits as number;

    // Invalid webhook signature is rejected and creates zero entitlements
    const webhookBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rzp_001",
            order_id: gatewayOrderId,
            amount: totalMinorUnits,
            currency: "INR",
            method: "upi",
          },
        },
      },
    };
    const badWebhook = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", "invalid_sig")
      .set("x-razorpay-event-id", "evt_001")
      .send(webhookBody);
    expect(badWebhook.status).toBe(401);

    const entsBefore = await EntitlementModel.find().lean();
    expect(entsBefore).toHaveLength(0);

    // Valid webhook captures payment, creates invoice, and activates 1 NPTE credit
    const sig = signWebhookPayload(webhookBody, WEBHOOK_SECRET);
    const goodWebhook = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_001")
      .send(webhookBody);
    expect(goodWebhook.status).toBe(200);
    expect(goodWebhook.body.data.status).toBe("captured_and_fulfilled");

    // Duplicate webhook event is safely ignored without double-granting credits
    const dupWebhook = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_001")
      .send(webhookBody);
    expect(dupWebhook.status).toBe(200);
    expect(dupWebhook.body.data.status).toBe("duplicate_ignored");

    const entsAfter = await request(app)
      .get("/api/v1/entitlements/me")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(entsAfter.body.data.entitlements).toHaveLength(1);
    expect(entsAfter.body.data.entitlements[0].remainingCredits).toBe(1);

    const invoices = await request(app)
      .get("/api/v1/invoices/me")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(invoices.body.data.invoices).toHaveLength(1);

    // Partial refund followed by remaining refund revokes unused entitlement
    const partialRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({
        orderNumber: order1.body.data.order.orderNumber,
        amountMinorUnits: 50000,
        reason: "Partial adjustment",
      });
    expect(partialRefund.status).toBe(201);
    expect(partialRefund.body.data.refund.type).toBe("partial");

    const fullBalanceRefund = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({
        orderNumber: order1.body.data.order.orderNumber,
        amountMinorUnits: totalMinorUnits - 50000,
        reason: "Full cancellation",
      });
    expect(fullBalanceRefund.status).toBe(201);
    expect(fullBalanceRefund.body.data.refund.type).toBe("full");

    const entsRevoked = await request(app)
      .get("/api/v1/entitlements/me")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(entsRevoked.body.data.entitlements[0].status).toBe("revoked");
  });

  it("handles failed payment webhooks without activating entitlements and supports free diagnostic claims", async () => {
    const financeToken = await createAdmin("finance_manager");
    const studentToken = await createStudent(app, "diag@example.com");

    await request(app)
      .patch("/api/v1/packages/DHA-ESSENTIAL")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({ clinicallyVerified: true, status: "published" });

    const orderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        currency: "USD",
        items: [{ itemType: "package", code: "DHA-ESSENTIAL", quantity: 1 }],
      });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.order.totalMinorUnits).toBe(1200);

    const failedBody = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_fail_001",
            order_id: orderRes.body.data.order.gatewayOrderId,
            amount: 1200,
            currency: "USD",
          },
        },
      },
    };
    const sig = signWebhookPayload(failedBody, WEBHOOK_SECRET);
    const failRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", sig)
      .set("x-razorpay-event-id", "evt_fail_001")
      .send(failedBody);
    expect(failRes.status).toBe(200);
    expect(failRes.body.data.status).toBe("payment_failed_recorded");

    const entsAfterFail = await request(app)
      .get("/api/v1/entitlements/me")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(entsAfterFail.body.data.entitlements).toHaveLength(0);

    // Student claims free diagnostic directly without documentation prerequisite
    const diagClaim = await request(app)
      .post("/api/v1/entitlements/claim-diagnostic")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({ packageCode: "DIAG-NPTE" });
    expect(diagClaim.status).toBe(201);
    expect(diagClaim.body.data.entitlement.entitlementType).toBe("diagnostic");
  });
});
