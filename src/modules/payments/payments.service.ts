import crypto from "crypto";
import type { ClientSession } from "mongoose";
import { withTransaction } from "../../config/database";
import { paymentConfig } from "../../config/payment";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CouponModel } from "../../database/models/coupon.model";
import { CounterModel } from "../../database/models/counter.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { InvoiceModel } from "../../database/models/invoice.model";
import { OrderModel, type IOrderLineSnapshot } from "../../database/models/order.model";
import { PackageItemModel } from "../../database/models/packageItem.model";
import { PaymentEventModel, PaymentModel } from "../../database/models/payment.model";
import { RefundModel } from "../../database/models/refund.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from "../../utils/appError";

async function nextSequence(prefix: string): Promise<string> {
  const year = new Date().getFullYear();
  const key = `${prefix.toLowerCase()}_${year}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const updated = await CounterModel.findOneAndUpdate(
        { key },
        { $inc: { seq: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();
      return `${prefix}-${year}-${String(updated?.seq ?? 1).padStart(6, "0")}`;
    } catch (err) {
      const isDup =
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: number }).code === 11000;
      if (!isDup || attempt === 2) throw err;
    }
  }
  throw new Error(`Unable to generate ${prefix} sequence`);
}

async function createGatewayOrder(params: {
  amountMinorUnits: number;
  currency: "INR" | "USD";
  receipt: string;
}): Promise<string> {
  if (paymentConfig.isConfigured && process.env.NODE_ENV !== "test") {
    const auth = Buffer.from(`${paymentConfig.keyId}:${paymentConfig.keySecret}`).toString(
      "base64"
    );
    const resp = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: params.amountMinorUnits,
        currency: params.currency,
        receipt: params.receipt,
      }),
    });
    if (!resp.ok) {
      throw new Error("Failed to create Razorpay gateway order.");
    }
    const json = (await resp.json()) as { id: string };
    return json.id;
  }

  return `order_rzp_${crypto.randomBytes(8).toString("hex")}`;
}

export async function createOrderForStudent(params: {
  studentUserId: string;
  currency: "INR" | "USD";
  items: { itemType: "package" | "service"; code: string; quantity: number }[];
  couponCode?: string;
  idempotencyKey?: string;
}) {
  if (params.idempotencyKey) {
    const existing = await OrderModel.findOne({
      idempotencyKey: params.idempotencyKey,
      studentUserId: params.studentUserId,
    }).lean();
    if (existing) {
      return { order: existing, deduplicated: true };
    }
  }

  const profile = await StudentProfileModel.findOne({
    userId: params.studentUserId,
  }).lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const lineSnapshots: IOrderLineSnapshot[] = [];
  let subtotalMinorUnits = 0;
  let weightedTaxSum = 0;

  for (const item of params.items) {
    const code = item.code.trim().toUpperCase();
    if (item.itemType === "package") {
      const pkg = await PackageItemModel.findOne({ code, status: "published" }).lean();
      if (!pkg) {
        throw BadRequestError(
          "PACKAGE_UNAVAILABLE",
          `Package '${code}' is unavailable or not yet published.`
        );
      }
      const price = pkg.prices.find((p) => p.currency === params.currency);
      if (!price) {
        throw BadRequestError(
          "CURRENCY_NOT_SUPPORTED",
          `Package '${code}' has no price configured for ${params.currency}.`
        );
      }
      const lineTotal = price.amountMinorUnits * item.quantity;
      subtotalMinorUnits += lineTotal;
      weightedTaxSum += Math.round((lineTotal * price.taxRateBps) / 10000);

      lineSnapshots.push({
        itemType: "package",
        itemCode: pkg.code,
        itemName: pkg.name,
        quantity: item.quantity,
        unitAmountMinorUnits: price.amountMinorUnits,
        taxRateBps: price.taxRateBps,
        examCategory: pkg.examCategory,
        mockCredits: pkg.mockCredits * item.quantity,
        validityDays: pkg.validityDays,
      });
    } else {
      const svc = await ServiceItemModel.findOne({ code, status: "published" }).lean();
      if (!svc) {
        throw BadRequestError(
          "SERVICE_UNAVAILABLE",
          `Service '${code}' is unavailable or not yet published.`
        );
      }
      const price = svc.prices.find((p) => p.currency === params.currency);
      if (!price) {
        throw BadRequestError(
          "CURRENCY_NOT_SUPPORTED",
          `Service '${code}' has no price configured for ${params.currency}.`
        );
      }
      const lineTotal = price.amountMinorUnits * item.quantity;
      subtotalMinorUnits += lineTotal;
      weightedTaxSum += Math.round((lineTotal * price.taxRateBps) / 10000);

      lineSnapshots.push({
        itemType: "service",
        itemCode: svc.code,
        itemName: svc.name,
        quantity: item.quantity,
        unitAmountMinorUnits: price.amountMinorUnits,
        taxRateBps: price.taxRateBps,
        examCategory: svc.examCategory,
        mockCredits: 0,
        validityDays: svc.validityDays,
      });
    }
  }

  let discountMinorUnits = 0;
  let appliedCoupon: string | null = null;
  if (params.couponCode) {
    const cleanCode = params.couponCode.trim().toUpperCase();
    const coupon = await CouponModel.findOne({
      code: cleanCode,
      isActive: true,
      validFrom: { $lte: new Date() },
      validUntil: { $gte: new Date() },
    });
    if (!coupon) {
      throw BadRequestError("COUPON_INVALID", "Coupon code is invalid or expired.");
    }
    if (coupon.redemptionCount >= coupon.maxRedemptions) {
      throw BadRequestError("COUPON_EXHAUSTED", "Coupon redemption limit reached.");
    }
    if (coupon.currency !== "ALL" && coupon.currency !== params.currency) {
      throw BadRequestError(
        "COUPON_CURRENCY_MISMATCH",
        `Coupon '${cleanCode}' is valid only for ${coupon.currency}.`
      );
    }

    discountMinorUnits =
      coupon.discountType === "percentage"
        ? Math.round((subtotalMinorUnits * coupon.discountValue) / 100)
        : Math.min(subtotalMinorUnits, coupon.discountValue);
    appliedCoupon = coupon.code;
  }

  const discountedBase = Math.max(0, subtotalMinorUnits - discountMinorUnits);
  const taxRatio = subtotalMinorUnits > 0 ? discountedBase / subtotalMinorUnits : 0;
  const taxMinorUnits = Math.round(weightedTaxSum * taxRatio);
  const totalMinorUnits = discountedBase + taxMinorUnits;

  const orderNumber = await nextSequence("ORD");
  const gatewayOrderId =
    totalMinorUnits > 0
      ? await createGatewayOrder({
          amountMinorUnits: totalMinorUnits,
          currency: params.currency,
          receipt: orderNumber,
        })
      : null;

  const order = await OrderModel.create({
    orderNumber,
    idempotencyKey: params.idempotencyKey ?? null,
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    currency: params.currency,
    items: lineSnapshots,
    subtotalMinorUnits,
    discountMinorUnits,
    taxMinorUnits,
    totalMinorUnits,
    couponCode: appliedCoupon,
    gatewayProvider: "razorpay",
    gatewayOrderId,
    status: totalMinorUnits === 0 ? "paid" : "payment_pending",
    paidAt: totalMinorUnits === 0 ? new Date() : null,
  });

  if (totalMinorUnits === 0) {
    await fulfillPaidOrder(String(order._id), profile.fullName);
  }

  return {
    order: order.toObject(),
    deduplicated: false,
    checkoutConfig: {
      provider: "razorpay",
      keyId: paymentConfig.keyId || null,
      gatewayOrderId,
      amountMinorUnits: totalMinorUnits,
      currency: params.currency,
    },
  };
}

async function fulfillPaidOrder(
  orderId: string,
  studentName: string,
  session?: ClientSession | null
) {
  const order = await OrderModel.findById(orderId).session(session ?? null);
  if (!order) {
    throw NotFoundError("ORDER_NOT_FOUND", "Order not found.");
  }

  // Idempotent fulfillment: create entitlements with unique (sourceOrderId, sourceItemCode)
  const now = new Date();
  for (const item of order.items) {
    const validUntil = new Date(now.getTime() + item.validityDays * 86400000);
    await EntitlementModel.updateOne(
      { sourceOrderId: order._id, sourceItemCode: item.itemCode },
      {
        $setOnInsert: {
          studentUserId: order.studentUserId,
          studentId: order.studentId,
          sourceOrderId: order._id,
          sourceItemCode: item.itemCode,
          entitlementType: item.itemType === "package" ? "mock_exam" : "service",
          examCategory: item.examCategory,
          totalCredits: item.mockCredits || 1,
          usedCredits: 0,
          remainingCredits: item.mockCredits || 1,
          validFrom: now,
          validUntil,
          status: "active",
        },
      },
      { upsert: true, ...(session ? { session } : {}) }
    );
  }

  const existingInvoice = await InvoiceModel.findOne({ orderId: order._id })
    .session(session ?? null)
    .lean();

  if (!existingInvoice) {
    const invoiceNumber = await nextSequence("INV");
    await InvoiceModel.create(
      [
        {
          invoiceNumber,
          orderId: order._id,
          studentUserId: order.studentUserId,
          studentId: order.studentId,
          studentName,
          currency: order.currency,
          lineItems: order.items.map((i) => ({
            description: i.itemName,
            quantity: i.quantity,
            unitAmountMinorUnits: i.unitAmountMinorUnits,
            taxRateBps: i.taxRateBps,
          })),
          subtotalMinorUnits: order.subtotalMinorUnits,
          discountMinorUnits: order.discountMinorUnits,
          taxMinorUnits: order.taxMinorUnits,
          totalMinorUnits: order.totalMinorUnits,
          issuedAt: new Date(),
        },
      ],
      session ? { session } : undefined
    );
  }

  if (order.couponCode) {
    await CouponModel.updateOne(
      { code: order.couponCode },
      { $inc: { redemptionCount: 1 } },
      session ? { session } : undefined
    );
  }
}

export function verifyRazorpaySignature(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string
): boolean {
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(signatureHeader.trim(), "utf8");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export async function processRazorpayWebhook(params: {
  rawBody: Buffer;
  signature: string;
  eventId: string;
  payload: {
    event: string;
    payload?: {
      payment?: {
        entity?: {
          id: string;
          order_id: string;
          amount: number;
          currency: string;
          method?: string;
          fee?: number;
        };
      };
    };
  };
}) {
  const secret = paymentConfig.webhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET || "";
  if (!verifyRazorpaySignature(params.rawBody, params.signature, secret)) {
    throw UnauthorizedError("INVALID_WEBHOOK_SIGNATURE", "Invalid Razorpay webhook signature.");
  }

  const gatewayEventId = params.eventId.trim();
  if (!gatewayEventId) {
    throw BadRequestError("EVENT_ID_REQUIRED", "x-razorpay-event-id header is required.");
  }

  const alreadyProcessed = await PaymentEventModel.findOne({ gatewayEventId }).lean();
  if (alreadyProcessed) {
    return { status: "duplicate_ignored", gatewayEventId };
  }

  const paymentEntity = params.payload.payload?.payment?.entity;
  if (!paymentEntity) {
    await PaymentEventModel.create({
      gatewayEventId,
      eventType: params.payload.event,
      verifiedSignature: true,
    });
    return { status: "ignored_unhandled_event", gatewayEventId };
  }

  const order = await OrderModel.findOne({ gatewayOrderId: paymentEntity.order_id });
  if (!order) {
    throw NotFoundError("ORDER_NOT_FOUND", "Order matching gateway order ID not found.");
  }

  if (params.payload.event === "payment.failed") {
    await withTransaction(async (session) => {
      await PaymentEventModel.create(
        [
          {
            gatewayEventId,
            eventType: params.payload.event,
            orderId: order._id,
            gatewayPaymentId: paymentEntity.id,
            verifiedSignature: true,
          },
        ],
        session ? { session } : undefined
      );

      await PaymentModel.updateOne(
        { gatewayPaymentId: paymentEntity.id },
        {
          $setOnInsert: {
            gatewayPaymentId: paymentEntity.id,
            orderId: order._id,
            orderNumber: order.orderNumber,
            studentUserId: order.studentUserId,
            amountMinorUnits: paymentEntity.amount,
            currency: order.currency,
            method: paymentEntity.method || "unknown",
            status: "failed",
          },
        },
        { upsert: true, ...(session ? { session } : {}) }
      );

      if (order.status === "payment_pending" || order.status === "created") {
        await OrderModel.updateOne(
          { _id: order._id },
          { $set: { status: "failed" } },
          session ? { session } : undefined
        );
      }
    });

    return { status: "payment_failed_recorded", orderNumber: order.orderNumber };
  }

  if (params.payload.event === "payment.captured") {
    if (paymentEntity.amount !== order.totalMinorUnits) {
      throw BadRequestError(
        "AMOUNT_MISMATCH",
        "Captured payment amount does not match server order total."
      );
    }

    const profile = await StudentProfileModel.findOne({ userId: order.studentUserId }).lean();
    const studentName = profile?.fullName ?? order.studentId;

    await withTransaction(async (session) => {
      await PaymentEventModel.create(
        [
          {
            gatewayEventId,
            eventType: params.payload.event,
            orderId: order._id,
            gatewayPaymentId: paymentEntity.id,
            verifiedSignature: true,
          },
        ],
        session ? { session } : undefined
      );

      await PaymentModel.updateOne(
        { gatewayPaymentId: paymentEntity.id },
        {
          $setOnInsert: {
            gatewayPaymentId: paymentEntity.id,
            orderId: order._id,
            orderNumber: order.orderNumber,
            studentUserId: order.studentUserId,
            amountMinorUnits: paymentEntity.amount,
            currency: order.currency,
            method: paymentEntity.method || "unknown",
            status: "captured",
            gatewayFeeMinorUnits: paymentEntity.fee ?? 0,
            capturedAt: new Date(),
          },
        },
        { upsert: true, ...(session ? { session } : {}) }
      );

      await OrderModel.updateOne(
        { _id: order._id },
        { $set: { status: "paid", paidAt: new Date() } },
        session ? { session } : undefined
      );

      await fulfillPaidOrder(String(order._id), studentName, session);
    });

    await recordAuditLog({
      actorUserId: order.studentUserId,
      actorAccountType: "system",
      action: "PAYMENT_CAPTURED",
      resourceType: "order",
      resourceId: order.orderNumber,
      metadata: { gatewayPaymentId: paymentEntity.id, totalMinorUnits: order.totalMinorUnits },
    });

    return { status: "captured_and_fulfilled", orderNumber: order.orderNumber };
  }

  return { status: "ignored_event", gatewayEventId };
}

export async function reconcileOrderPayment(params: {
  orderNumber: string;
  gatewayPaymentId: string;
  amountMinorUnits: number;
  method?: string;
  actorUserId: string;
}) {
  const order = await OrderModel.findOne({ orderNumber: params.orderNumber });
  if (!order) {
    throw NotFoundError("ORDER_NOT_FOUND", "Order not found.");
  }
  if (params.amountMinorUnits !== order.totalMinorUnits) {
    throw BadRequestError("AMOUNT_MISMATCH", "Reconciled amount does not match order total.");
  }

  const profile = await StudentProfileModel.findOne({ userId: order.studentUserId }).lean();
  const studentName = profile?.fullName ?? order.studentId;

  await withTransaction(async (session) => {
    await PaymentModel.updateOne(
      { gatewayPaymentId: params.gatewayPaymentId },
      {
        $setOnInsert: {
          gatewayPaymentId: params.gatewayPaymentId,
          orderId: order._id,
          orderNumber: order.orderNumber,
          studentUserId: order.studentUserId,
          amountMinorUnits: params.amountMinorUnits,
          currency: order.currency,
          method: params.method || "reconciled",
          status: "captured",
          capturedAt: new Date(),
        },
      },
      { upsert: true, ...(session ? { session } : {}) }
    );

    await OrderModel.updateOne(
      { _id: order._id },
      { $set: { status: "paid", paidAt: order.paidAt ?? new Date() } },
      session ? { session } : undefined
    );

    await fulfillPaidOrder(String(order._id), studentName, session);
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "PAYMENT_RECONCILED",
    resourceType: "order",
    resourceId: order.orderNumber,
    metadata: { gatewayPaymentId: params.gatewayPaymentId },
  });

  return OrderModel.findById(order._id).lean();
}

export async function issueRefundForOrder(params: {
  orderNumber: string;
  amountMinorUnits: number;
  reason: string;
  actorUserId: string;
}) {
  const order = await OrderModel.findOne({ orderNumber: params.orderNumber });
  if (!order) {
    throw NotFoundError("ORDER_NOT_FOUND", "Order not found.");
  }
  if (order.status !== "paid" && order.status !== "partially_refunded") {
    throw BadRequestError("ORDER_NOT_REFUNDABLE", "Order has no captured payment available for refund.");
  }

  const payment = await PaymentModel.findOne({ orderId: order._id, status: "captured" });
  if (!payment) {
    throw NotFoundError("PAYMENT_NOT_FOUND", "Captured payment record not found.");
  }

  const priorRefunds = await RefundModel.find({ orderId: order._id, status: "processed" }).lean();
  const alreadyRefunded = priorRefunds.reduce((acc, r) => acc + r.amountMinorUnits, 0);

  if (alreadyRefunded + params.amountMinorUnits > order.totalMinorUnits) {
    throw BadRequestError(
      "REFUND_EXCEEDS_PAID_AMOUNT",
      "Refund amount exceeds remaining refundable balance."
    );
  }

  const isFull = alreadyRefunded + params.amountMinorUnits === order.totalMinorUnits;
  const refundNumber = await nextSequence("REF");

  const refund = await withTransaction(async (session) => {
    const [created] = await RefundModel.create(
      [
        {
          refundNumber,
          orderId: order._id,
          paymentId: payment._id,
          amountMinorUnits: params.amountMinorUnits,
          currency: order.currency,
          type: isFull ? "full" : "partial",
          reason: params.reason,
          status: "processed",
          processedBy: params.actorUserId,
        },
      ],
      session ? { session } : undefined
    );

    await OrderModel.updateOne(
      { _id: order._id },
      { $set: { status: isFull ? "refunded" : "partially_refunded" } },
      session ? { session } : undefined
    );

    if (isFull) {
      await PaymentModel.updateOne(
        { _id: payment._id },
        { $set: { status: "refunded" } },
        session ? { session } : undefined
      );
      await EntitlementModel.updateMany(
        { sourceOrderId: order._id, status: "active" },
        { $set: { status: "revoked", remainingCredits: 0 } },
        session ? { session } : undefined
      );
    }

    return created;
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "REFUND_ISSUED",
    resourceType: "refund",
    resourceId: refundNumber,
    metadata: {
      orderNumber: order.orderNumber,
      amountMinorUnits: params.amountMinorUnits,
      type: isFull ? "full" : "partial",
    },
  });

  return refund.toObject();
}

export async function claimFreeDiagnosticEntitlement(params: {
  studentUserId: string;
  packageCode: string;
}) {
  const pkg = await PackageItemModel.findOne({
    code: params.packageCode.trim().toUpperCase(),
    isFreeDiagnostic: true,
    status: "published",
  }).lean();

  if (!pkg) {
    throw NotFoundError("DIAGNOSTIC_NOT_FOUND", "Free diagnostic package not found.");
  }

  const profile = await StudentProfileModel.findOne({ userId: params.studentUserId }).lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const existing = await EntitlementModel.findOne({
    studentUserId: params.studentUserId,
    sourceItemCode: pkg.code,
    entitlementType: "diagnostic",
    status: "active",
  }).lean();

  if (existing) {
    return { entitlement: existing, alreadyActive: true };
  }

  const validUntil = new Date(Date.now() + pkg.validityDays * 86400000);
  const created = await EntitlementModel.create({
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    sourceOrderId: null,
    sourceItemCode: pkg.code,
    entitlementType: "diagnostic",
    examCategory: pkg.examCategory,
    totalCredits: pkg.mockCredits || 1,
    usedCredits: 0,
    remainingCredits: pkg.mockCredits || 1,
    validFrom: new Date(),
    validUntil,
    status: "active",
  });

  return { entitlement: created.toObject(), alreadyActive: false };
}

export async function cancelPendingOrder(studentUserId: string, orderNumber: string) {
  const order = await OrderModel.findOne({ orderNumber, studentUserId });
  if (!order) {
    throw NotFoundError("ORDER_NOT_FOUND", "Order not found.");
  }
  if (order.status === "paid" || order.status === "refunded") {
    throw ConflictError("ORDER_ALREADY_PAID", "Paid orders cannot be cancelled; request a refund instead.");
  }
  order.status = "cancelled";
  await order.save();
  return order.toObject();
}
