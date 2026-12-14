import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AppointmentModel } from "../../src/database/models/appointment.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { CouponModel, PromotionRedemptionModel } from "../../src/database/models/coupon.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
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
    residentialAddress: "123 Clinic Enclave",
    residentialCountry: params.residentialCountry,
    phoneCountryCode: params.residentialCountry === "India" ? "+91" : "+1",
    phoneNumber: "9876501234",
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
  };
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
    fullName: roleKey,
    designation: roleKey === "counsellor" ? "International Career Counsellor" : "Super Admin",
    availabilitySlots: [{ dayOfWeek: 1, startTime: "09:00", endTime: "18:00", isActive: true }],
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

describe("Master Service Catalogue Simplification, Dynamic Regional/Promo Pricing & Consultation Flow", () => {
  const app = createApp();
  const WEBHOOK_SECRET = "test-consult-promo-webhook-secret";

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

  it("seeds GLOBAL-1ON1-CONSULT as draft, enforces INR ₹999/₹1599 and flat USD $59 without FX conversion, guards billing country & duplicate/failed redemptions, and runs end-to-end booking + credit policy + refund restoration", async () => {
    const admin = await createAdmin("super_admin", "super.dyn@physiosphere.test");
    const counsellor = await createAdmin("counsellor", "counsellor.dyn@physiosphere.test");

    // 1. GLOBAL-1ON1-CONSULT seeded as DRAFT with exact specs & synced CouponModel
    const seededDraft = await ServiceItemModel.findOne({ code: "GLOBAL-1ON1-CONSULT" }).lean();
    expect(seededDraft).toBeTruthy();
    expect(seededDraft!.status).toBe("draft");
    expect(seededDraft!.validityDays).toBe(30);
    expect(seededDraft!.consultationConfig?.sessionDurationMinutes).toBe(30);
    expect(seededDraft!.consultationConfig?.platform).toBe("google_meet");
    const syncedCoupon = await CouponModel.findOne({ code: "WELCOME-CONSULT-999" }).lean();
    expect(syncedCoupon).toBeTruthy();
    expect(syncedCoupon!.isActive).toBe(true);

    // Before publication, welcome-offer does not expose unpublished draft
    const prePubOffer = await request(app).get("/api/v1/services/welcome-offer");
    expect(prePubOffer.status).toBe(200);
    expect(prePubOffer.body.data.welcomeOffer).toBeNull();

    // Admin publishes GLOBAL-1ON1-CONSULT
    const pubRes = await request(app)
      .patch("/api/v1/services/GLOBAL-1ON1-CONSULT/status")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "published" });
    expect(pubRes.status).toBe(200);

    // Admin live pricing preview endpoint works cleanly
    const previewRes = await request(app)
      .post("/api/v1/services/preview-pricing")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        code: seededDraft!.code,
        name: seededDraft!.name,
        prices: seededDraft!.prices,
        promotionalOffer: seededDraft!.promotionalOffer,
      });
    expect(previewRes.status).toBe(200);
    const pNewIn = previewRes.body.data.previews.find((p: { key: string }) => p.key === "new_verified_india");
    const pExistIn = previewRes.body.data.previews.find((p: { key: string }) => p.key === "existing_india");
    const pIntl = previewRes.body.data.previews.find((p: { key: string }) => p.key === "international_usd");
    expect(pNewIn.quote.promoUnitMinorUnits).toBe(99900);
    expect(pExistIn.quote.promoUnitMinorUnits).toBe(159900);
    expect(pIntl.quote.promoUnitMinorUnits).toBe(5900);
    expect(pIntl.quote.currency).toBe("USD");

    // 2. New Indian verified student targeting Canada -> gets INR ₹999 (Save ₹600), genuine expiry
    const newIndianCanada = await registerStudent(app, {
      email: "new.in.ca@physiosphere.test",
      fullName: "Aarav Verma",
      residentialCountry: "India",
      targetCountryCode: "CA",
    });
    const offerNewIn = await request(app)
      .get("/api/v1/services/welcome-offer")
      .set("Authorization", `Bearer ${newIndianCanada.token}`);
    expect(offerNewIn.status).toBe(200);
    expect(offerNewIn.body.data.welcomeOffer.heading).toBe("Your Global Career Starts Here.");
    expect(offerNewIn.body.data.welcomeOffer.currency).toBe("INR");
    expect(offerNewIn.body.data.welcomeOffer.originalAmountMinorUnits).toBe(159900);
    expect(offerNewIn.body.data.welcomeOffer.finalAmountMinorUnits).toBe(99900);
    expect(offerNewIn.body.data.welcomeOffer.savingsMinorUnits).toBe(60000);
    expect(offerNewIn.body.data.welcomeOffer.promoApplied).toBe(true);
    expect(offerNewIn.body.data.welcomeOffer.promoExpiresAt).toBeTruthy();

    // 3. Existing Indian student (registered 45 days ago) -> gets ₹1,599 (offer expired)
    const existingIndian = await registerStudent(app, {
      email: "old.in@physiosphere.test",
      fullName: "Meera Nair",
      residentialCountry: "India",
      daysAgoVerified: 45,
    });
    const offerOldIn = await request(app)
      .get("/api/v1/services/welcome-offer")
      .set("Authorization", `Bearer ${existingIndian.token}`);
    expect(offerOldIn.status).toBe(200);
    expect(offerOldIn.body.data.welcomeOffer.currency).toBe("INR");
    expect(offerOldIn.body.data.welcomeOffer.originalAmountMinorUnits).toBe(159900);
    expect(offerOldIn.body.data.welcomeOffer.finalAmountMinorUnits).toBe(159900);
    expect(offerOldIn.body.data.welcomeOffer.savingsMinorUnits).toBe(0);
    expect(offerOldIn.body.data.welcomeOffer.promoApplied).toBe(false);

    // 4. International student (USA) -> gets flat $59 USD, blocked from spoofing INR
    const intlStudent = await registerStudent(app, {
      email: "intl.us@physiosphere.test",
      fullName: "Emma Johnson",
      residentialCountry: "United States",
    });
    const offerIntl = await request(app)
      .get("/api/v1/services/welcome-offer")
      .set("Authorization", `Bearer ${intlStudent.token}`);
    expect(offerIntl.status).toBe(200);
    expect(offerIntl.body.data.welcomeOffer.currency).toBe("USD");
    expect(offerIntl.body.data.welcomeOffer.finalAmountMinorUnits).toBe(5900);

    const spoofInrRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${intlStudent.token}`)
      .send({
        currency: "INR",
        items: [{ itemType: "service", code: "GLOBAL-1ON1-CONSULT", quantity: 1 }],
      });
    expect(spoofInrRes.status).toBe(400);
    expect(spoofInrRes.body.error.code).toBe("BILLING_COUNTRY_CURRENCY_MISMATCH");

    // 5. Failed payment does NOT consume promo offer; retry STILL gets ₹999
    const failedOrderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({
        items: [{ itemType: "service", code: "GLOBAL-1ON1-CONSULT", quantity: 1 }],
      });
    expect(failedOrderRes.status).toBe(201);
    expect(failedOrderRes.body.data.order.currency).toBe("INR");
    expect(failedOrderRes.body.data.order.totalMinorUnits).toBe(99900);

    const failWebhook = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_fail_consult_1",
            order_id: failedOrderRes.body.data.order.gatewayOrderId,
            amount: 99900,
            currency: "INR",
          },
        },
      },
    };
    const failWhRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(failWebhook, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_fail_consult_1")
      .send(failWebhook);
    expect(failWhRes.status).toBe(200);
    expect(await PromotionRedemptionModel.countDocuments({ studentUserId: newIndianCanada.userId })).toBe(0);

    // Retry still gets ₹999!
    const retryOrderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({
        currency: "USD", // tampered client currency overridden back to INR by billingCountry rules!
        items: [{ itemType: "service", code: "GLOBAL-1ON1-CONSULT", quantity: 1 }],
      });
    expect(retryOrderRes.status).toBe(201);
    expect(retryOrderRes.body.data.order.currency).toBe("INR");
    expect(retryOrderRes.body.data.order.totalMinorUnits).toBe(99900);

    // 6. Successful payment capture creates 1 consultation entitlement + atomic redemption
    const captureWebhook = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_ok_consult_1",
            order_id: retryOrderRes.body.data.order.gatewayOrderId,
            amount: 99900,
            currency: "INR",
            method: "upi",
          },
        },
      },
    };
    const capRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(captureWebhook, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_ok_consult_1")
      .send(captureWebhook);
    expect(capRes.status).toBe(200);
    expect(capRes.body.data.status).toBe("captured_and_fulfilled");

    const ents = await EntitlementModel.find({
      studentUserId: newIndianCanada.userId,
      serviceCode: "GLOBAL-1ON1-CONSULT",
    }).lean();
    expect(ents).toHaveLength(1);
    expect(ents[0].totalCredits).toBe(1);
    expect(ents[0].remainingCredits).toBe(1);
    expect(ents[0].status).toBe("active");

    const redemptions = await PromotionRedemptionModel.find({
      studentUserId: newIndianCanada.userId,
      couponCode: "WELCOME-CONSULT-999",
    }).lean();
    expect(redemptions).toHaveLength(1);
    expect(redemptions[0].status).toBe("redeemed");

    // 7. Duplicate promo redemption prevented: next order is ₹1,599
    const secondOrderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({
        items: [{ itemType: "service", code: "GLOBAL-1ON1-CONSULT", quantity: 1 }],
      });
    expect(secondOrderRes.status).toBe(201);
    expect(secondOrderRes.body.data.order.totalMinorUnits).toBe(159900);
    expect(secondOrderRes.body.data.order.discountMinorUnits).toBe(0);

    // 8. Appointment booking + conflict guard + cancel release + completion consume policy
    const slotStart = new Date(Date.now() + 48 * 60 * 60_000).toISOString();
    const book1 = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({
        hostUserId: counsellor.userId,
        consultationType: "country_guidance",
        serviceCode: "GLOBAL-1ON1-CONSULT",
        topic: "1-on-1 International Career Consultation",
        scheduledFor: slotStart,
        durationMinutes: 30,
        useConsultationCredit: true,
      });
    expect(book1.status).toBe(201);
    const apptId1 = book1.body.data.appointment._id as string;

    const apptDoc1 = await AppointmentModel.findById(apptId1).lean();
    expect(apptDoc1!.creditState).toBe("reserved");
    expect(apptDoc1!.creditConsumptionPolicy).toBe("on_completion_or_no_show");

    // Conflict guard prevents double booking at same slot
    const bookConflict = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${existingIndian.token}`)
      .send({
        hostUserId: counsellor.userId,
        consultationType: "country_guidance",
        topic: "Conflicting slot",
        scheduledFor: slotStart,
        durationMinutes: 30,
      });
    expect(bookConflict.status).toBe(409);
    expect(bookConflict.body.error.code).toBe("APPOINTMENT_TIME_CONFLICT");

    // Cancel appointment 1 -> releases reserved credit back to student
    const cancelRes = await request(app)
      .patch(`/api/v1/appointments/${apptId1}`)
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({ status: "cancelled", cancellationReason: "Rescheduling for next day" });
    expect(cancelRes.status).toBe(200);
    const entAfterCancel = await EntitlementModel.findById(ents[0]._id).lean();
    expect(entAfterCancel!.reservedQuantity).toBe(0);
    expect(entAfterCancel!.remainingCredits).toBe(1);

    // Rebook using released credit, then complete -> consumes credit cleanly
    const slot2 = new Date(Date.now() + 72 * 60 * 60_000).toISOString();
    const book2 = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${newIndianCanada.token}`)
      .send({
        hostUserId: counsellor.userId,
        consultationType: "country_guidance",
        serviceCode: "GLOBAL-1ON1-CONSULT",
        topic: "1-on-1 International Career Consultation",
        scheduledFor: slot2,
        durationMinutes: 30,
        useConsultationCredit: true,
      });
    expect(book2.status).toBe(201);
    const apptId2 = book2.body.data.appointment._id as string;

    const completeRes = await request(app)
      .patch(`/api/v1/appointments/${apptId2}`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ status: "completed", summaryNotes: "Recommended Canada CAPR pathway." });
    expect(completeRes.status).toBe(200);

    const entAfterComplete = await EntitlementModel.findById(ents[0]._id).lean();
    expect(entAfterComplete!.usedCredits).toBe(1);
    expect(entAfterComplete!.remainingCredits).toBe(0);
    expect(entAfterComplete!.status).toBe("exhausted");

    // 9. Admin Duplicate + Extend Entitlement + Financial Reconciliation clean
    const dupRes = await request(app)
      .post("/api/v1/services/GLOBAL-1ON1-CONSULT/duplicate")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(dupRes.status).toBe(201);
    expect(dupRes.body.data.service.status).toBe("draft");

    const reconRes = await request(app)
      .get("/api/v1/payments/admin/reconciliation")
      .set("Authorization", `Bearer ${admin.token}`);
    expect(reconRes.status).toBe(200);
    expect(reconRes.body.data.summary.discrepantOrders).toBe(0);

    // 10. Full refund respects restoreOnRefund policy (false keeps redeemed; true restores eligibility)
    const refundRes = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({
        orderNumber: retryOrderRes.body.data.order.orderNumber,
        amountMinorUnits: 99900,
        reason: "Student requested refund test",
      });
    expect(refundRes.status).toBe(201);

    const redAfterRefund = await PromotionRedemptionModel.findOne({
      orderId: retryOrderRes.body.data.order._id,
    }).lean();
    expect(redAfterRefund!.status).toBe("redeemed"); // restoreOnRefund was false

    const auditRetained = await AuditLogModel.findOne({
      action: "PROMOTION_ELIGIBILITY_RETAINED_ON_REFUND",
    }).lean();
    expect(auditRetained).toBeTruthy();
  }, 60_000);
});
