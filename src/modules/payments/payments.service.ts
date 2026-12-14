import crypto from "crypto";
import mongoose, { type ClientSession } from "mongoose";
import type { PortalFeatureKey } from "../../constants/personalisation";
import { withTransaction } from "../../config/database";
import { env } from "../../config/env";
import { paymentConfig } from "../../config/payment";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { CouponModel, PromotionRedemptionModel } from "../../database/models/coupon.model";
import { CounterModel } from "../../database/models/counter.model";
import { CustomPackageModel } from "../../database/models/customPackage.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { InvoiceModel } from "../../database/models/invoice.model";
import { LeadModel } from "../../database/models/lead.model";
import { OrderModel, type IOrderLineSnapshot } from "../../database/models/order.model";
import { PackageItemModel } from "../../database/models/packageItem.model";
import { PaymentEventModel, PaymentModel } from "../../database/models/payment.model";
import { RefundModel } from "../../database/models/refund.model";
import { ServiceItemModel, type SupportedCurrency } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { hasPermission } from "../../middleware/rbac";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../utils/appError";
import {
  allocateProportionalDiscounts,
  calculateTaxSplit,
  evaluateServicePriceForStudent,
  findActiveCountryOverride,
  resolveStudentBillingContext,
} from "../commerce/pricingEngine.service";
import { createNotification } from "../notifications/notification.service";

export async function nextSequence(prefix: string): Promise<string> {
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
  currency: SupportedCurrency;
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

function inferPortalFeaturesFromOrderLine(item: IOrderLineSnapshot): PortalFeatureKey[] {
  if (item.portalFeatures && item.portalFeatures.length > 0) {
    return item.portalFeatures as PortalFeatureKey[];
  }
  if (item.mockCredits > 0 || item.itemType === "package") {
    return ["exam_centre", "performance_analytics"];
  }
  return [];
}

async function applyCouponIfProvided(
  couponCode: string | undefined,
  subtotalMinorUnits: number,
  currency: SupportedCurrency
) {
  if (!couponCode) {
    return { discountMinorUnits: 0, appliedCoupon: null as string | null };
  }
  const cleanCode = couponCode.trim().toUpperCase();
  const coupon = await CouponModel.findOne({
    code: cleanCode,
    isActive: true,
    validFrom: { $lte: new Date() },
    $or: [{ validUntil: null }, { validUntil: { $gte: new Date() } }],
  });
  if (!coupon) {
    throw BadRequestError("COUPON_INVALID", "Coupon code is invalid or expired.");
  }
  if (coupon.redemptionCount >= coupon.maxRedemptions) {
    throw BadRequestError("COUPON_EXHAUSTED", "Coupon redemption limit reached.");
  }
  if (coupon.currency !== "ALL" && coupon.currency !== currency) {
    throw BadRequestError(
      "COUPON_CURRENCY_MISMATCH",
      `Coupon '${cleanCode}' is valid only for ${coupon.currency}.`
    );
  }

  const discountMinorUnits =
    coupon.discountType === "percentage"
      ? Math.round((subtotalMinorUnits * coupon.discountValue) / 100)
      : Math.min(subtotalMinorUnits, coupon.discountValue);

  return { discountMinorUnits, appliedCoupon: coupon.code };
}

export async function createOrderForStudent(params: {
  studentUserId: string;
  currency?: SupportedCurrency;
  billingCountry?: string;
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

  const billingCtx = await resolveStudentBillingContext(
    params.studentUserId,
    params.billingCountry
  );

  const requestedServiceCodes = params.items
    .filter((i) => i.itemType === "service")
    .map((i) => i.code.trim().toUpperCase());
  const requestedServices =
    requestedServiceCodes.length > 0
      ? await ServiceItemModel.find({
          code: { $in: requestedServiceCodes },
          status: "published",
        }).lean()
      : [];
  const requestedSvcMap = new Map(requestedServices.map((s) => [s.code, s]));

  const requestedPackageCodes = params.items
    .filter((i) => i.itemType === "package")
    .map((i) => i.code.trim().toUpperCase());
  const requestedPackages =
    requestedPackageCodes.length > 0
      ? await PackageItemModel.find({
          code: { $in: requestedPackageCodes },
          status: "published",
        }).lean()
      : [];
  const requestedPkgMap = new Map(requestedPackages.map((p) => [p.code, p]));

  if (
    params.currency === "INR" &&
    !params.billingCountry &&
    billingCtx.billingCountryCode !== "IN"
  ) {
    throw BadRequestError(
      "BILLING_COUNTRY_CURRENCY_MISMATCH",
      "INR pricing applies exclusively to students billed in India."
    );
  }

  // Resolve country override currency if active on requested services or packages
  let effectiveCurrency: SupportedCurrency = params.currency ?? billingCtx.currency;
  if (params.billingCountry) {
    effectiveCurrency = billingCtx.currency;
  }

  let activeOverrideCurrency: SupportedCurrency | null = null;
  for (const svc of requestedServices) {
    const ov = findActiveCountryOverride(svc.countryOverrides, billingCtx.billingCountryCode);
    if (ov) {
      activeOverrideCurrency = ov.currency;
      break;
    }
  }
  if (!activeOverrideCurrency) {
    for (const pkg of requestedPackages) {
      const ov = findActiveCountryOverride(pkg.countryOverrides, billingCtx.billingCountryCode);
      if (ov) {
        activeOverrideCurrency = ov.currency;
        break;
      }
    }
  }

  const hasRegionalPromoService = requestedServices.some(
    (s) =>
      s.code === "GLOBAL-1ON1-CONSULT" ||
      Boolean(s.promotionalOffer?.enabled) ||
      Boolean(s.countryOverrides && s.countryOverrides.length > 0)
  );

  if (activeOverrideCurrency) {
    effectiveCurrency = activeOverrideCurrency;
  } else if (hasRegionalPromoService) {
    effectiveCurrency = billingCtx.currency;
  }

  if (effectiveCurrency === "INR" && billingCtx.billingCountryCode !== "IN") {
    throw BadRequestError(
      "BILLING_COUNTRY_CURRENCY_MISMATCH",
      "INR pricing applies exclusively to students billed in India."
    );
  }

  const lineSnapshots: IOrderLineSnapshot[] = [];
  let originalSubtotalMinorUnits = 0;
  let lineDiscountTotalMinorUnits = 0;
  let netExclusiveSubtotal = 0;
  let weightedExclusiveTaxSum = 0;
  let inclusiveTaxSum = 0;
  let anyTaxInclusive = false;
  let appliedServicePromoCode: string | null = null;
  let consumedManualCouponInService = false;
  let hasPackage = false;
  let hasService = false;

  for (const item of params.items) {
    const code = item.code.trim().toUpperCase();
    if (item.itemType === "package") {
      hasPackage = true;
      const pkg = requestedPkgMap.get(code) || (await PackageItemModel.findOne({ code, status: "published" }).lean());
      if (!pkg) {
        throw BadRequestError(
          "PACKAGE_UNAVAILABLE",
          `Package '${code}' is unavailable or not yet published.`
        );
      }
      const pkgOv = findActiveCountryOverride(pkg.countryOverrides, billingCtx.billingCountryCode);
      const regionalPkgPrice = pkg.prices.find((p) => p.currency === effectiveCurrency);
      const price =
        pkgOv && pkgOv.currency === effectiveCurrency ? pkgOv : regionalPkgPrice;
      if (!price) {
        throw BadRequestError(
          "CURRENCY_NOT_SUPPORTED",
          `Package '${code}' has no price configured for ${effectiveCurrency}.`
        );
      }
      const unitAmt =
        typeof price.promoAmountMinorUnits === "number" &&
        price.promoAmountMinorUnits >= 0 &&
        price.promoAmountMinorUnits < price.amountMinorUnits
          ? price.promoAmountMinorUnits
          : price.amountMinorUnits;
      const taxInc = Boolean(price.taxInclusive);
      const lineTotal = unitAmt * item.quantity;
      originalSubtotalMinorUnits += lineTotal;
      if (taxInc) {
        anyTaxInclusive = true;
        inclusiveTaxSum += calculateTaxSplit(lineTotal, price.taxRateBps ?? 0, true).taxMinorUnits;
      } else {
        netExclusiveSubtotal += lineTotal;
        weightedExclusiveTaxSum += Math.round((lineTotal * (price.taxRateBps ?? 0)) / 10000);
      }

      lineSnapshots.push({
        itemType: "package",
        itemCode: pkg.code,
        itemName: pkg.name,
        quantity: item.quantity,
        unitAmountMinorUnits: unitAmt,
        originalUnitAmountMinorUnits: price.amountMinorUnits,
        discountMinorUnits: Math.max(0, (price.amountMinorUnits - unitAmt) * item.quantity),
        allocatedPackageDiscountMinorUnits: 0,
        allocatedCouponDiscountMinorUnits: 0,
        netPaidMinorUnits: lineTotal,
        taxRateBps: price.taxRateBps ?? 0,
        taxInclusive: taxInc,
        appliedPromotionCode: null,
        examCategory: pkg.examCategory ?? "MULTI",
        mockCredits: pkg.mockCredits * item.quantity,
        validityDays: pkg.validityDays,
        sourcePackageCode: pkg.code,
        portalFeatures:
          pkg.portalFeatures && pkg.portalFeatures.length > 0
            ? pkg.portalFeatures
            : pkg.mockCredits > 0
            ? ["exam_centre", "performance_analytics"]
            : [],
      });
    } else {
      hasService = true;
      const svc = requestedSvcMap.get(code);
      if (!svc) {
        throw BadRequestError(
          "SERVICE_UNAVAILABLE",
          `Service '${code}' is unavailable or not yet published.`
        );
      }
      if (svc.eligibleForIndividualPurchase === false) {
        throw BadRequestError(
          "SERVICE_NOT_INDIVIDUALLY_PURCHASABLE",
          `Service '${code}' can only be obtained inside an approved package.`
        );
      }
      const minQty = svc.minQuantity ?? 1;
      const maxQty = svc.maxQuantity ?? 10;
      if (item.quantity < minQty || item.quantity > maxQty) {
        throw BadRequestError(
          "QUANTITY_OUT_OF_RANGE",
          `Quantity for '${svc.name}' must be between ${minQty} and ${maxQty}.`
        );
      }

      const evaluated = await evaluateServicePriceForStudent({
        service: svc,
        studentContext: billingCtx,
        forceCurrency: effectiveCurrency,
        allowExplicitCurrencyOverride: true,
        couponCode: params.couponCode,
        quantity: item.quantity,
      });

      originalSubtotalMinorUnits += evaluated.lineOriginalMinorUnits;
      lineDiscountTotalMinorUnits += evaluated.lineDiscountMinorUnits;
      if (evaluated.appliedCouponCode) {
        appliedServicePromoCode = evaluated.appliedCouponCode;
        if (
          params.couponCode &&
          evaluated.appliedCouponCode === params.couponCode.trim().toUpperCase()
        ) {
          consumedManualCouponInService = true;
        }
      }

      if (evaluated.taxInclusive) {
        anyTaxInclusive = true;
        inclusiveTaxSum += evaluated.taxMinorUnits;
      } else {
        const exclusiveNet = Math.max(
          0,
          evaluated.lineOriginalMinorUnits - evaluated.lineDiscountMinorUnits
        );
        netExclusiveSubtotal += exclusiveNet;
        weightedExclusiveTaxSum += Math.round((exclusiveNet * evaluated.taxRateBps) / 10000);
      }

      const mt = svc.mockTestConfig;
      const computedMockCredits =
        svc.deliveryWorkflowType === "mock_exam" || (mt && mt.accessModel !== "none")
          ? mt?.accessModel === "specific_exams"
            ? (mt.mappedExamCodes?.length || 1) * (mt.attemptsPerExam || 1) * item.quantity
            : mt?.accessModel === "single_exam"
              ? (mt.attemptsPerExam || 1) * item.quantity
              : mt?.accessModel === "flexible_credits"
                ? (mt.pooledCredits || svc.usageLimit || 1) * item.quantity
                : (svc.usageLimit || 1) * item.quantity
          : 0;

      lineSnapshots.push({
        itemType: "service",
        itemCode: svc.code,
        itemName: svc.name,
        quantity: item.quantity,
        unitAmountMinorUnits: evaluated.originalUnitMinorUnits,
        originalUnitAmountMinorUnits: evaluated.originalUnitMinorUnits,
        discountMinorUnits: evaluated.lineDiscountMinorUnits,
        allocatedPackageDiscountMinorUnits: 0,
        allocatedCouponDiscountMinorUnits: 0,
        netPaidMinorUnits: Math.max(
          0,
          evaluated.lineOriginalMinorUnits - evaluated.lineDiscountMinorUnits
        ),
        taxRateBps: evaluated.taxRateBps,
        taxInclusive: evaluated.taxInclusive,
        appliedPromotionCode: evaluated.appliedCouponCode,
        examCategory: svc.examCategory,
        mockCredits: computedMockCredits,
        validityDays: svc.validityDays,
        serviceVersion: svc.version || 1,
        deliveryDurationDays: svc.serviceDeliveryDurationDays || 30,
        validityModel: svc.validityModel || "fixed_period",
        validityStartTrigger: svc.validityStartTrigger || "confirmed_payment",
        usageLimit: Math.max(svc.usageLimit ?? 1, computedMockCredits) * (computedMockCredits > 0 ? 1 : item.quantity),
        portalFeatures: svc.portalFeatures || [],
        deliveryWorkflowType: svc.deliveryWorkflowType || "general",
      });
    }
  }

  let orderLevelCouponDiscount = 0;
  let appliedOrderCoupon: string | null = null;
  if (params.couponCode && !consumedManualCouponInService && netExclusiveSubtotal > 0) {
    const couponEval = await applyCouponIfProvided(
      params.couponCode,
      netExclusiveSubtotal,
      effectiveCurrency
    );
    orderLevelCouponDiscount = couponEval.discountMinorUnits;
    appliedOrderCoupon = couponEval.appliedCoupon;

    const lineBases = lineSnapshots.map((l) =>
      Math.max(0, (l.originalUnitAmountMinorUnits ?? l.unitAmountMinorUnits) * l.quantity - (l.discountMinorUnits ?? 0))
    );
    const allocCoupon = allocateProportionalDiscounts(lineBases, orderLevelCouponDiscount);
    lineSnapshots.forEach((l, idx) => {
      l.allocatedCouponDiscountMinorUnits = allocCoupon[idx] ?? 0;
      l.netPaidMinorUnits = Math.max(0, lineBases[idx] - (allocCoupon[idx] ?? 0));
    });
  }

  const totalDiscountMinorUnits = Math.min(
    originalSubtotalMinorUnits,
    lineDiscountTotalMinorUnits + orderLevelCouponDiscount
  );

  const discountedExclusive = Math.max(0, netExclusiveSubtotal - orderLevelCouponDiscount);
  const exclTaxRatio =
    netExclusiveSubtotal > 0 ? discountedExclusive / netExclusiveSubtotal : 0;
  const exclusiveTaxMinorUnits = Math.round(weightedExclusiveTaxSum * exclTaxRatio);
  const taxMinorUnits = inclusiveTaxSum + exclusiveTaxMinorUnits;

  const netPayableMinorUnits = Math.max(0, originalSubtotalMinorUnits - totalDiscountMinorUnits);
  // For tax-inclusive lines, tax is already included inside netPayableMinorUnits;
  // only exclusive tax is added on top.
  const totalMinorUnits = netPayableMinorUnits + exclusiveTaxMinorUnits;

  const purchaseModel =
    hasPackage && hasService
      ? "mixed"
      : hasService
      ? "individual_service"
      : "predefined_package";

  const orderNumber = await nextSequence("ORD");
  const gatewayOrderId =
    totalMinorUnits > 0
      ? await createGatewayOrder({
          amountMinorUnits: totalMinorUnits,
          currency: effectiveCurrency,
          receipt: orderNumber,
        })
      : null;

  const order = await OrderModel.create({
    orderNumber,
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    billingCountry: billingCtx.billingCountryCode,
    currency: effectiveCurrency,
    purchaseModel,
    customPackageId: null,
    items: lineSnapshots,
    subtotalMinorUnits: originalSubtotalMinorUnits,
    discountMinorUnits: totalDiscountMinorUnits,
    taxMinorUnits,
    taxInclusive: anyTaxInclusive,
    totalMinorUnits,
    couponCode: appliedOrderCoupon,
    appliedPromotionCode: appliedServicePromoCode || appliedOrderCoupon,
    gatewayProvider: "razorpay",
    ...(gatewayOrderId ? { gatewayOrderId } : {}),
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
      currency: effectiveCurrency,
    },
  };
}

export async function createOrderForCustomPackage(params: {
  studentUserId: string;
  customPackageId: string;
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

  const [profile, customPkg] = await Promise.all([
    StudentProfileModel.findOne({ userId: params.studentUserId }).lean(),
    CustomPackageModel.findById(params.customPackageId).lean(),
  ]);

  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }
  if (!customPkg || String(customPkg.studentUserId) !== params.studentUserId) {
    throw NotFoundError("CUSTOM_PACKAGE_NOT_FOUND", "Custom package draft not found.");
  }
  if (customPkg.status === "purchased") {
    throw ConflictError("CUSTOM_PACKAGE_ALREADY_PURCHASED", "This custom package is already paid.");
  }

  const { discountMinorUnits: couponDiscount, appliedCoupon } = await applyCouponIfProvided(
    params.couponCode,
    customPkg.subtotalMinorUnits,
    customPkg.currency
  );

  const lineBases = customPkg.items.map((item) =>
    Math.max(
      0,
      item.unitAmountMinorUnits * item.quantity - (item.allocatedPackageDiscountMinorUnits ?? 0)
    )
  );
  const couponAlloc = allocateProportionalDiscounts(lineBases, couponDiscount);

  const customLineSnapshots: IOrderLineSnapshot[] = customPkg.items.map((item, idx) => {
    const pkgDisc = item.allocatedPackageDiscountMinorUnits ?? 0;
    const cpnDisc = couponAlloc[idx] ?? 0;
    const netPaid = Math.max(0, lineBases[idx] - cpnDisc);
    return {
      itemType: "service",
      itemCode: item.serviceCode,
      itemName: item.serviceName,
      quantity: item.quantity,
      unitAmountMinorUnits: item.unitAmountMinorUnits,
      originalUnitAmountMinorUnits:
        item.originalUnitAmountMinorUnits || item.unitAmountMinorUnits,
      discountMinorUnits: pkgDisc + cpnDisc,
      allocatedPackageDiscountMinorUnits: pkgDisc,
      allocatedCouponDiscountMinorUnits: cpnDisc,
      netPaidMinorUnits: netPaid,
      taxRateBps: item.taxRateBps,
      taxInclusive: false,
      examCategory: item.examCategory,
      mockCredits:
        item.deliveryWorkflowType === "mock_exam"
          ? (item.usageLimit || 1) * item.quantity
          : 0,
      validityDays: item.validityDays,
      serviceVersion: item.serviceVersion,
      sourcePackageCode: customPkg.packageCode,
      deliveryDurationDays: item.deliveryDurationDays,
      validityModel: item.validityModel,
      validityStartTrigger: item.validityStartTrigger,
      usageLimit: (item.usageLimit || 1) * item.quantity,
      portalFeatures: item.portalFeatures || [],
      deliveryWorkflowType: item.deliveryWorkflowType || "general",
    };
  });

  const weightedTaxSum = customPkg.items.reduce(
    (sum, item) =>
      sum + Math.round((item.unitAmountMinorUnits * item.quantity * item.taxRateBps) / 10000),
    0
  );

  const totalDiscountMinorUnits = Math.min(
    customPkg.subtotalMinorUnits,
    customPkg.bundleDiscountMinorUnits + couponDiscount
  );
  const discountedBase = Math.max(0, customPkg.subtotalMinorUnits - totalDiscountMinorUnits);
  const taxRatio =
    customPkg.subtotalMinorUnits > 0 ? discountedBase / customPkg.subtotalMinorUnits : 0;
  const taxMinorUnits = Math.round(weightedTaxSum * taxRatio);
  const totalMinorUnits = discountedBase + taxMinorUnits;

  const orderNumber = await nextSequence("ORD");
  const gatewayOrderId =
    totalMinorUnits > 0
      ? await createGatewayOrder({
          amountMinorUnits: totalMinorUnits,
          currency: customPkg.currency,
          receipt: orderNumber,
        })
      : null;

  const order = await OrderModel.create({
    orderNumber,
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    billingCountry: customPkg.billingCountry ?? null,
    currency: customPkg.currency,
    purchaseModel: "custom_package",
    customPackageId: customPkg._id,
    items: customLineSnapshots,
    subtotalMinorUnits: customPkg.subtotalMinorUnits,
    discountMinorUnits: totalDiscountMinorUnits,
    taxMinorUnits,
    totalMinorUnits,
    couponCode: appliedCoupon,
    appliedPromotionCode: customPkg.appliedDiscountRuleName || appliedCoupon || null,
    gatewayProvider: "razorpay",
    ...(gatewayOrderId ? { gatewayOrderId } : {}),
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
      currency: customPkg.currency,
    },
  };
}

async function triggerServiceDeliveryWorkflows(params: {
  studentUserId: string;
  orderNumber: string;
  entitlementsCreated: {
    deliveryWorkflowType: string | null;
    examCategory: string | null;
    serviceName: string | null;
  }[];
}) {
  const userObjId = new mongoose.Types.ObjectId(params.studentUserId);

  for (const ent of params.entitlementsCreated) {
    const wf = ent.deliveryWorkflowType;
    if (wf === "coaching" && ent.examCategory) {
      await CoachingProgrammeModel.updateMany(
        { examCategory: ent.examCategory, status: "active" },
        { $addToSet: { enrolledStudentUserIds: userObjId } }
      );
    }
  }

  await createNotification({
    recipientUserId: params.studentUserId,
    category: "transactional",
    eventType: "entitlements_activated",
    title: `Order ${params.orderNumber} Activated`,
    body: `Your purchased services and portal features (${params.entitlementsCreated
      .map((e) => e.serviceName || "Service")
      .join(", ")}) are now provisioned in your Student Portal.`,
    actionUrl: "/student/my-services/",
    dedupeKey: `order_fulfilled_${params.orderNumber}`,
  });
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

  if (order.customPackageId) {
    await CustomPackageModel.updateOne(
      { _id: order.customPackageId },
      { $set: { status: "purchased", orderId: order._id, orderNumber: order.orderNumber } },
      session ? { session } : undefined
    );
  }

  const now = new Date();
  const createdSummaries: {
    deliveryWorkflowType: string | null;
    examCategory: string | null;
    serviceName: string | null;
  }[] = [];

  for (const item of order.items) {
    let expandedPackage = false;

    if (item.itemType === "package") {
      const pkg = await PackageItemModel.findOne({ code: item.itemCode })
        .session(session ?? null)
        .lean();

      if (pkg && pkg.includedServices && pkg.includedServices.length > 0) {
        expandedPackage = true;
        const incCodes = pkg.includedServices.map((s) => s.serviceCode.toUpperCase());
        const svcs = await ServiceItemModel.find({ code: { $in: incCodes } })
          .session(session ?? null)
          .lean();
        const svcMap = new Map(svcs.map((s) => [s.code, s]));

        // Proportional paid allocation across expanded services inside this predefined package
        const linePaidTotal =
          item.netPaidMinorUnits && item.netPaidMinorUnits > 0
            ? item.netPaidMinorUnits
            : Math.max(0, item.unitAmountMinorUnits * item.quantity - (item.discountMinorUnits ?? 0));
        const svcBaseValues = pkg.includedServices.map((inc) => {
          const svc = svcMap.get(inc.serviceCode.toUpperCase());
          const pRow = svc?.prices.find((p) => p.currency === order.currency) || svc?.prices[0];
          return Math.max(100, (pRow?.amountMinorUnits ?? 1000) * (inc.quantity || 1));
        });
        const allocatedPerService = allocateProportionalDiscounts(svcBaseValues, linePaidTotal);

        for (let incIdx = 0; incIdx < pkg.includedServices.length; incIdx += 1) {
          const inc = pkg.includedServices[incIdx];
          const svc = svcMap.get(inc.serviceCode.toUpperCase());
          const validityDays =
            inc.validityDaysOverride ??
            (pkg.overallValidityAppliesToServices ? pkg.validityDays : null) ??
            svc?.validityDays ??
            item.validityDays;
          const validUntil = new Date(now.getTime() + validityDays * 86400000);
          const deliveryDays = svc?.serviceDeliveryDurationDays ?? 30;
          const deliveryDeadlineAt = new Date(now.getTime() + deliveryDays * 86400000);
          const trigger = svc?.validityStartTrigger ?? "confirmed_payment";
          const isPendingActivation =
            trigger === "admin_activation" || trigger === "scheduled_start";
          const qty = (inc.quantity || 1) * item.quantity;

          const mt = svc?.mockTestConfig;
          const hasMockConfig = Boolean(mt && mt.accessModel !== "none");
          let totalCredits = Math.max(1, (svc?.usageLimit || 1) * qty);
          if (hasMockConfig && mt) {
            if (mt.accessModel === "specific_exams") {
              totalCredits = Math.max(1, (mt.mappedExamCodes?.length || 1) * (mt.attemptsPerExam || 1) * qty);
            } else if (mt.accessModel === "single_exam") {
              totalCredits = Math.max(1, (mt.attemptsPerExam || 1) * qty);
            } else if (mt.accessModel === "flexible_credits") {
              totalCredits = Math.max(1, (mt.pooledCredits || svc?.usageLimit || 1) * qty);
            } else if (mt.unlimitedAttempts) {
              totalCredits = 999999;
            }
          }

          const entSourceItemCode = `${pkg.code}::${inc.serviceCode.toUpperCase()}`;
          const allocPaid = allocatedPerService[incIdx] ?? 0;

          await EntitlementModel.updateOne(
            { sourceOrderId: order._id, sourceItemCode: entSourceItemCode },
            {
              $setOnInsert: {
                studentUserId: order.studentUserId,
                studentId: order.studentId,
                sourceOrderId: order._id,
                sourceItemCode: entSourceItemCode,
                serviceCode: svc?.code ?? inc.serviceCode.toUpperCase(),
                serviceName: svc?.name ?? inc.serviceCode,
                serviceVersion: svc?.version ?? 1,
                sourcePackageCode: pkg.code,
                sourceCustomPackageId: order.customPackageId ?? null,
                purchasePriceMinorUnits: allocPaid,
                allocatedPaidMinorUnits: allocPaid,
                purchaseCurrency: order.currency,
                entitlementType:
                  svc?.deliveryWorkflowType === "mock_exam" || hasMockConfig
                    ? "mock_exam"
                    : "service",
                examCategory:
                  svc?.examCategory ?? (pkg.examCategory === "MULTI" ? null : pkg.examCategory),
                mockAccessModel: mt?.accessModel ?? (svc?.deliveryWorkflowType === "mock_exam" ? "flexible_credits" : "none"),
                allowedExamCodes: mt?.mappedExamCodes ?? [],
                includeFuturePublishedExams: Boolean(mt?.includeFuturePublishedExams),
                attemptsPerExam: mt?.attemptsPerExam ?? null,
                perExamUsage: {},
                unlimitedAttempts: Boolean(mt?.unlimitedAttempts),
                examPermissions: mt
                  ? {
                      allowReview: mt.allowReview,
                      allowExplanations: mt.allowExplanations,
                      allowPerformanceAnalytics: mt.allowPerformanceAnalytics,
                      allowTopicAnalysis: mt.allowTopicAnalysis,
                      allowWeaknessIdentification: mt.allowWeaknessIdentification,
                      allowExamHistory: mt.allowExamHistory,
                      allowRecommendedResources: mt.allowRecommendedResources,
                      allowCoachingRecommendations: mt.allowCoachingRecommendations,
                      allowReset: mt.allowReset,
                      retakePolicy: mt.retakePolicy,
                    }
                  : null,
                mappedContentSnapshot: svc?.contentMapping ?? null,
                totalCredits,
                usedCredits: 0,
                remainingCredits: totalCredits,
                purchasedQuantity: qty,
                reservedQuantity: 0,
                validityModel: svc?.validityModel ?? "fixed_period",
                validityStartTrigger: trigger,
                validityDays,
                activatedAt: isPendingActivation ? null : now,
                validFrom: now,
                validUntil,
                deliveryDeadlineAt,
                portalFeatures: svc?.portalFeatures ?? [],
                deliveryWorkflowType: svc?.deliveryWorkflowType ?? "general",
                deliveryStatus: "in_progress",
                status: isPendingActivation ? "pending_activation" : "active",
              },
            },
            { upsert: true, ...(session ? { session } : {}) }
          );

          createdSummaries.push({
            deliveryWorkflowType: svc?.deliveryWorkflowType ?? "general",
            examCategory: svc?.examCategory ?? null,
            serviceName: svc?.name ?? inc.serviceCode,
          });
        }

        const hasMockSvc = svcs.some((s) => s.deliveryWorkflowType === "mock_exam");
        if (pkg.mockCredits > 0 && !hasMockSvc) {
          const validUntil = new Date(now.getTime() + item.validityDays * 86400000);
          await EntitlementModel.updateOne(
            { sourceOrderId: order._id, sourceItemCode: `${pkg.code}::MOCK_CREDITS` },
            {
              $setOnInsert: {
                studentUserId: order.studentUserId,
                studentId: order.studentId,
                sourceOrderId: order._id,
                sourceItemCode: `${pkg.code}::MOCK_CREDITS`,
                serviceCode: null,
                serviceName: `${pkg.name} (Mock Exam Credits)`,
                serviceVersion: 1,
                sourcePackageCode: pkg.code,
                purchasePriceMinorUnits: item.unitAmountMinorUnits * item.quantity,
                purchaseCurrency: order.currency,
                entitlementType: "mock_exam",
                examCategory: pkg.examCategory,
                totalCredits: item.mockCredits,
                usedCredits: 0,
                remainingCredits: item.mockCredits,
                purchasedQuantity: item.quantity,
                validityModel: "attempt_based",
                validityStartTrigger: "confirmed_payment",
                validityDays: item.validityDays,
                activatedAt: now,
                validFrom: now,
                validUntil,
                portalFeatures: ["exam_centre", "performance_analytics"],
                deliveryWorkflowType: "mock_exam",
                deliveryStatus: "in_progress",
                status: "active",
              },
            },
            { upsert: true, ...(session ? { session } : {}) }
          );
        }
      }
    }

    if (!expandedPackage) {
      const svcDoc =
        item.itemType === "service"
          ? await ServiceItemModel.findOne({ code: item.itemCode.toUpperCase() })
              .session(session ?? null)
              .lean()
          : null;
      const mt = svcDoc?.mockTestConfig;
      const hasMockConfig = Boolean(mt && mt.accessModel !== "none");

      const validUntil = new Date(now.getTime() + item.validityDays * 86400000);
      const deliveryDeadlineAt = new Date(
        now.getTime() + (item.deliveryDurationDays || 30) * 86400000
      );
      const trigger =
        (item.validityStartTrigger as "confirmed_payment" | "admin_activation" | "first_use" | "scheduled_start") ||
        "confirmed_payment";
      const isPendingActivation =
        trigger === "admin_activation" || trigger === "scheduled_start";

      let credits =
        item.itemType === "package"
          ? Math.max(1, item.mockCredits || 1)
          : Math.max(1, item.usageLimit || item.mockCredits || item.quantity || 1);

      if (hasMockConfig && mt) {
        if (mt.accessModel === "specific_exams") {
          credits = Math.max(1, (mt.mappedExamCodes?.length || 1) * (mt.attemptsPerExam || 1) * item.quantity);
        } else if (mt.accessModel === "single_exam") {
          credits = Math.max(1, (mt.attemptsPerExam || 1) * item.quantity);
        } else if (mt.accessModel === "flexible_credits") {
          credits = Math.max(1, (mt.pooledCredits || item.usageLimit || 1) * item.quantity);
        } else if (mt.unlimitedAttempts) {
          credits = 999999;
        }
      }

      const features = inferPortalFeaturesFromOrderLine(item);
      const lineNetPaid =
        typeof item.netPaidMinorUnits === "number" && item.netPaidMinorUnits >= 0
          ? item.netPaidMinorUnits
          : Math.max(0, item.unitAmountMinorUnits * item.quantity - (item.discountMinorUnits ?? 0));

      await EntitlementModel.updateOne(
        { sourceOrderId: order._id, sourceItemCode: item.itemCode },
        {
          $setOnInsert: {
            studentUserId: order.studentUserId,
            studentId: order.studentId,
            sourceOrderId: order._id,
            sourceItemCode: item.itemCode,
            serviceCode: item.itemType === "service" ? item.itemCode : null,
            serviceName: item.itemName,
            serviceVersion: item.serviceVersion || 1,
            sourcePackageCode: item.sourcePackageCode ?? null,
            sourceCustomPackageId: order.customPackageId ?? null,
            purchasePriceMinorUnits: item.unitAmountMinorUnits * item.quantity,
            allocatedPaidMinorUnits: lineNetPaid,
            purchaseCurrency: order.currency,
            entitlementType:
              item.itemType === "package" || item.deliveryWorkflowType === "mock_exam" || hasMockConfig
                ? "mock_exam"
                : "service",
            examCategory: item.examCategory,
            mockAccessModel: mt?.accessModel ?? (item.itemType === "package" || item.deliveryWorkflowType === "mock_exam" ? "flexible_credits" : "none"),
            allowedExamCodes: mt?.mappedExamCodes ?? [],
            includeFuturePublishedExams: Boolean(mt?.includeFuturePublishedExams),
            attemptsPerExam: mt?.attemptsPerExam ?? null,
            perExamUsage: {},
            unlimitedAttempts: Boolean(mt?.unlimitedAttempts),
            examPermissions: mt
              ? {
                  allowReview: mt.allowReview,
                  allowExplanations: mt.allowExplanations,
                  allowPerformanceAnalytics: mt.allowPerformanceAnalytics,
                  allowTopicAnalysis: mt.allowTopicAnalysis,
                  allowWeaknessIdentification: mt.allowWeaknessIdentification,
                  allowExamHistory: mt.allowExamHistory,
                  allowRecommendedResources: mt.allowRecommendedResources,
                  allowCoachingRecommendations: mt.allowCoachingRecommendations,
                  allowReset: mt.allowReset,
                  retakePolicy: mt.retakePolicy,
                }
              : null,
            mappedContentSnapshot: svcDoc?.contentMapping ?? null,
            totalCredits: credits,
            usedCredits: 0,
            remainingCredits: credits,
            purchasedQuantity: item.quantity,
            reservedQuantity: 0,
            validityModel: (item.validityModel as "fixed_period") || "fixed_period",
            validityStartTrigger: trigger,
            validityDays: item.validityDays,
            activatedAt: isPendingActivation ? null : now,
            validFrom: now,
            validUntil,
            deliveryDeadlineAt,
            portalFeatures: features,
            deliveryWorkflowType: item.deliveryWorkflowType ?? null,
            deliveryStatus: "in_progress",
            status: isPendingActivation ? "pending_activation" : "active",
          },
        },
        { upsert: true, ...(session ? { session } : {}) }
      );

      createdSummaries.push({
        deliveryWorkflowType: item.deliveryWorkflowType ?? null,
        examCategory: item.examCategory,
        serviceName: item.itemName,
      });
    }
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
            serviceCode: i.itemCode,
            quantity: i.quantity,
            unitAmountMinorUnits: i.unitAmountMinorUnits,
            originalUnitAmountMinorUnits: i.originalUnitAmountMinorUnits ?? i.unitAmountMinorUnits,
            individualDiscountMinorUnits: Math.max(
              0,
              (i.discountMinorUnits ?? 0) -
                (i.allocatedPackageDiscountMinorUnits ?? 0) -
                (i.allocatedCouponDiscountMinorUnits ?? 0)
            ),
            allocatedPackageDiscountMinorUnits: i.allocatedPackageDiscountMinorUnits ?? 0,
            allocatedCouponDiscountMinorUnits: i.allocatedCouponDiscountMinorUnits ?? 0,
            netAmountMinorUnits:
              typeof i.netPaidMinorUnits === "number"
                ? i.netPaidMinorUnits
                : Math.max(0, i.unitAmountMinorUnits * i.quantity - (i.discountMinorUnits ?? 0)),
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

  const promoEntriesToRecord = new Map<
    string,
    { serviceCode: string | null; discountMinorUnits: number }
  >();
  for (const item of order.items) {
    if (item.appliedPromotionCode && (item.discountMinorUnits ?? 0) > 0) {
      const code = item.appliedPromotionCode.toUpperCase();
      const prev = promoEntriesToRecord.get(code);
      promoEntriesToRecord.set(code, {
        serviceCode: item.itemCode,
        discountMinorUnits: (prev?.discountMinorUnits ?? 0) + (item.discountMinorUnits ?? 0),
      });
    }
  }
  if (order.couponCode && !promoEntriesToRecord.has(order.couponCode.toUpperCase())) {
    promoEntriesToRecord.set(order.couponCode.toUpperCase(), {
      serviceCode: null,
      discountMinorUnits: order.discountMinorUnits || 0,
    });
  }
  if (
    order.appliedPromotionCode &&
    !promoEntriesToRecord.has(order.appliedPromotionCode.toUpperCase())
  ) {
    promoEntriesToRecord.set(order.appliedPromotionCode.toUpperCase(), {
      serviceCode: null,
      discountMinorUnits: order.discountMinorUnits || 0,
    });
  }

  for (const [promoCode, info] of promoEntriesToRecord.entries()) {
    const existingRedemp = await PromotionRedemptionModel.findOne({
      couponCode: promoCode,
      orderId: order._id,
    })
      .session(session ?? null)
      .lean();
    if (!existingRedemp) {
      await PromotionRedemptionModel.create(
        [
          {
            couponCode: promoCode,
            serviceCode: info.serviceCode,
            studentUserId: order.studentUserId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            currency: order.currency,
            discountMinorUnits: info.discountMinorUnits,
            status: "redeemed",
            redeemedAt: new Date(),
          },
        ],
        session ? { session } : undefined
      );
      await CouponModel.updateOne(
        { code: promoCode },
        { $inc: { redemptionCount: 1 } },
        session ? { session } : undefined
      );
    }
  }

  if (createdSummaries.length > 0 && !session) {
    await triggerServiceDeliveryWorkflows({
      studentUserId: String(order.studentUserId),
      orderNumber: order.orderNumber,
      entitlementsCreated: createdSummaries,
    });
  }
}

export async function reconcileExpiredEntitlements(studentUserId?: string): Promise<number> {
  const now = new Date();
  const res = await EntitlementModel.updateMany(
    {
      ...(studentUserId ? { studentUserId } : {}),
      status: "active",
      validUntil: { $lte: now },
    },
    { $set: { status: "expired" } }
  );
  return res.modifiedCount ?? 0;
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

    await triggerServiceDeliveryWorkflows({
      studentUserId: String(order.studentUserId),
      orderNumber: order.orderNumber,
      entitlementsCreated: order.items.map((i) => ({
        deliveryWorkflowType: i.deliveryWorkflowType ?? null,
        examCategory: i.examCategory,
        serviceName: i.itemName,
      })),
    });

    try {
      const paidStudentUser = await UserModel.findById(order.studentUserId).select("email").lean();
      await LeadModel.updateMany(
        {
          $or: [
            { linkedStudentUserId: order.studentUserId },
            ...(paidStudentUser?.email ? [{ email: paidStudentUser.email.toLowerCase() }] : []),
          ],
          status: { $ne: "Archived" },
        },
        {
          $set: {
            linkedStudentUserId: order.studentUserId,
            linkedStudentId: order.studentId,
            paymentStatus: "paid",
            status: "Converted",
            pipelineStatus: "Converted",
            convertedAt: new Date(),
          },
          $push: {
            stageHistory: {
              fromStage: null,
              toStage: "Converted",
              changedByUserId: null,
              changedByName: "Payment Webhook",
              reason: `Paid order ${order.orderNumber}`,
              changedAt: new Date(),
            },
          },
        }
      );
    } catch {
      // Non-blocking
    }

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

  await triggerServiceDeliveryWorkflows({
    studentUserId: String(order.studentUserId),
    orderNumber: order.orderNumber,
    entitlementsCreated: order.items.map((i) => ({
      deliveryWorkflowType: i.deliveryWorkflowType ?? null,
      examCategory: i.examCategory,
      serviceName: i.itemName,
    })),
  });

  try {
    const paidStudentUser = await UserModel.findById(order.studentUserId).select("email").lean();
    await LeadModel.updateMany(
      {
        $or: [
          { linkedStudentUserId: order.studentUserId },
          ...(paidStudentUser?.email ? [{ email: paidStudentUser.email.toLowerCase() }] : []),
        ],
        status: { $ne: "Archived" },
      },
      {
        $set: {
          linkedStudentUserId: order.studentUserId,
          linkedStudentId: order.studentId,
          paymentStatus: "paid",
          status: "Converted",
          pipelineStatus: "Converted",
          convertedAt: order.paidAt ?? new Date(),
        },
      }
    );
  } catch {
    // Non-blocking
  }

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
  entitlementIds?: string[];
  serviceCodes?: string[];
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

  let targetedEntitlementIds: mongoose.Types.ObjectId[] = [];
  if (!isFull && ((params.entitlementIds && params.entitlementIds.length > 0) || (params.serviceCodes && params.serviceCodes.length > 0))) {
    const matchFilter: Record<string, unknown> = {
      sourceOrderId: order._id,
      status: { $in: ["active", "pending_activation"] },
    };
    if (params.entitlementIds?.length) {
      matchFilter._id = {
        $in: params.entitlementIds
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id)),
      };
    } else if (params.serviceCodes?.length) {
      matchFilter.serviceCode = {
        $in: params.serviceCodes.map((c) => c.trim().toUpperCase()),
      };
    }

    const targeted = await EntitlementModel.find(matchFilter).lean();
    if (targeted.length === 0) {
      throw NotFoundError(
        "TARGET_ENTITLEMENTS_NOT_FOUND",
        "No active entitlements matched the specified partial refund target."
      );
    }

    const allocatedCap = targeted.reduce((sum, ent) => {
      const baseNet =
        typeof ent.allocatedPaidMinorUnits === "number" && ent.allocatedPaidMinorUnits > 0
          ? ent.allocatedPaidMinorUnits
          : ent.purchasePriceMinorUnits || 0;
      const lineSnap = order.items.find(
        (i) => i.itemCode === ent.serviceCode || i.itemCode === ent.sourceItemCode
      );
      const exclusiveTax =
        lineSnap && !lineSnap.taxInclusive && (lineSnap.taxRateBps || 0) > 0
          ? Math.round((baseNet * lineSnap.taxRateBps) / 10000)
          : 0;
      return sum + baseNet + exclusiveTax;
    }, 0);
    if (allocatedCap > 0 && params.amountMinorUnits > allocatedCap) {
      throw BadRequestError(
        "REFUND_EXCEEDS_LINE_PAID_AMOUNT",
        `Refund amount (${params.amountMinorUnits}) exceeds paid allocation (${allocatedCap}) for the selected service(s).`
      );
    }
    targetedEntitlementIds = targeted.map((e) => e._id as mongoose.Types.ObjectId);
  }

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
        { sourceOrderId: order._id, status: { $in: ["active", "pending_activation"] } },
        { $set: { status: "revoked", remainingCredits: 0, deliveryStatus: "cancelled" } },
        session ? { session } : undefined
      );

      const redemptions = await PromotionRedemptionModel.find({
        orderId: order._id,
        status: "redeemed",
      }).session(session ?? null);

      for (const red of redemptions) {
        const couponDoc = await CouponModel.findOne({ code: red.couponCode })
          .session(session ?? null)
          .lean();
        if (couponDoc?.restoreOnRefund) {
          red.status = "restored";
          red.restoredAt = new Date();
          red.refundId = created._id as mongoose.Types.ObjectId;
          await red.save(session ? { session } : undefined);
          await recordAuditLog({
            actorUserId: params.actorUserId,
            actorAccountType: "admin",
            action: "PROMOTION_ELIGIBILITY_RESTORED",
            resourceType: "coupon",
            resourceId: red.couponCode,
            metadata: { orderNumber: order.orderNumber, studentUserId: String(order.studentUserId) },
          });
        } else {
          await recordAuditLog({
            actorUserId: params.actorUserId,
            actorAccountType: "admin",
            action: "PROMOTION_ELIGIBILITY_RETAINED_ON_REFUND",
            resourceType: "coupon",
            resourceId: red.couponCode,
            metadata: { orderNumber: order.orderNumber, studentUserId: String(order.studentUserId) },
          });
        }
      }
    } else if (targetedEntitlementIds.length > 0) {
      await EntitlementModel.updateMany(
        { _id: { $in: targetedEntitlementIds } },
        { $set: { status: "revoked", remainingCredits: 0, deliveryStatus: "cancelled" } },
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

export async function renewEntitlementForStudent(params: {
  studentUserId: string;
  entitlementId: string;
  currency?: SupportedCurrency;
}) {
  const ent = await EntitlementModel.findById(params.entitlementId).lean();
  if (!ent) {
    throw NotFoundError("ENTITLEMENT_NOT_FOUND", "Entitlement record not found.");
  }
  if (String(ent.studentUserId) !== params.studentUserId) {
    throw ForbiddenError("ENTITLEMENT_ACCESS_DENIED", "You can only renew your own entitlements.");
  }

  const currency = params.currency || ent.purchaseCurrency || "INR";

  if (ent.serviceCode) {
    const svc = await ServiceItemModel.findOne({
      code: ent.serviceCode,
      status: "published",
    }).lean();
    if (!svc) {
      throw BadRequestError("RENEWAL_UNAVAILABLE", "This service is no longer available for renewal.");
    }
    if (svc.allowRenewal === false) {
      throw BadRequestError("RENEWAL_NOT_PERMITTED", "This service is not eligible for renewal.");
    }
    return createOrderForStudent({
      studentUserId: params.studentUserId,
      currency,
      items: [{ itemType: "service", code: svc.code, quantity: 1 }],
    });
  }

  const pkgCode = ent.sourcePackageCode || ent.sourceItemCode.split("::")[0];
  const pkg = await PackageItemModel.findOne({ code: pkgCode, status: "published" }).lean();
  if (!pkg) {
    throw BadRequestError("RENEWAL_UNAVAILABLE", "Original package is no longer published.");
  }
  if (pkg.renewalEligible === false) {
    throw BadRequestError("RENEWAL_NOT_PERMITTED", "Package does not permit direct renewal.");
  }

  return createOrderForStudent({
    studentUserId: params.studentUserId,
    currency,
    items: [{ itemType: "package", code: pkg.code, quantity: 1 }],
  });
}

export async function activatePendingEntitlement(entitlementId: string, actorUserId: string) {
  const ent = await EntitlementModel.findById(entitlementId);
  if (!ent) {
    throw NotFoundError("ENTITLEMENT_NOT_FOUND", "Entitlement not found.");
  }
  if (ent.status !== "pending_activation") {
    throw BadRequestError(
      "INVALID_ENTITLEMENT_STATE",
      `Entitlement is currently '${ent.status}', not pending activation.`
    );
  }
  const now = new Date();
  ent.activatedAt = now;
  ent.validFrom = now;
  ent.validUntil = new Date(now.getTime() + (ent.validityDays || 90) * 86400000);
  ent.status = "active";
  await ent.save();

  await recordAuditLog({
    actorUserId,
    actorAccountType: "admin",
    action: "ENTITLEMENT_ACTIVATED",
    resourceType: "entitlement",
    resourceId: String(ent._id),
    metadata: { validUntil: ent.validUntil.toISOString() },
  });

  return ent.toObject();
}

export async function extendEntitlementValidity(params: {
  entitlementId: string;
  additionalDays: number;
  reason: string;
  actorUserId: string;
}) {
  const ent = await EntitlementModel.findById(params.entitlementId);
  if (!ent) {
    throw NotFoundError("ENTITLEMENT_NOT_FOUND", "Entitlement not found.");
  }
  if (ent.status === "revoked") {
    throw BadRequestError("ENTITLEMENT_REVOKED", "Revoked entitlements cannot be extended.");
  }

  const baseDate = ent.validUntil > new Date() ? ent.validUntil : new Date();
  ent.validUntil = new Date(baseDate.getTime() + params.additionalDays * 86400000);
  if (ent.status === "expired" && ent.remainingCredits > 0) {
    ent.status = "active";
  }
  await ent.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ENTITLEMENT_EXTENDED",
    resourceType: "entitlement",
    resourceId: String(ent._id),
    metadata: {
      additionalDays: params.additionalDays,
      reason: params.reason,
      newValidUntil: ent.validUntil.toISOString(),
    },
  });

  return ent.toObject();
}

export async function updateEntitlementDelivery(params: {
  entitlementId: string;
  deliveryStatus?:
    | "pending_setup"
    | "in_progress"
    | "awaiting_student"
    | "under_review"
    | "completed"
    | "cancelled";
  assignedEmployeeId?: string | null;
  actorUserId: string;
}) {
  const ent = await EntitlementModel.findById(params.entitlementId);
  if (!ent) {
    throw NotFoundError("ENTITLEMENT_NOT_FOUND", "Entitlement not found.");
  }
  if (params.deliveryStatus) {
    ent.deliveryStatus = params.deliveryStatus;
  }
  if (params.assignedEmployeeId !== undefined) {
    ent.assignedEmployeeId = params.assignedEmployeeId
      ? new mongoose.Types.ObjectId(params.assignedEmployeeId)
      : null;
  }
  await ent.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ENTITLEMENT_DELIVERY_UPDATED",
    resourceType: "entitlement",
    resourceId: String(ent._id),
    metadata: {
      deliveryStatus: ent.deliveryStatus,
      assignedEmployeeId: params.assignedEmployeeId ?? null,
    },
  });

  return ent.toObject();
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

  const now = new Date();
  const validUntil = new Date(now.getTime() + pkg.validityDays * 86400000);
  const created = await EntitlementModel.create({
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    sourceOrderId: null,
    sourceItemCode: pkg.code,
    serviceName: pkg.name,
    sourcePackageCode: pkg.code,
    entitlementType: "diagnostic",
    examCategory: pkg.examCategory,
    totalCredits: pkg.mockCredits || 1,
    usedCredits: 0,
    remainingCredits: pkg.mockCredits || 1,
    purchasedQuantity: 1,
    validityModel: "attempt_based",
    validityStartTrigger: "confirmed_payment",
    validityDays: pkg.validityDays,
    activatedAt: now,
    validFrom: now,
    validUntil,
    portalFeatures: ["exam_centre", "performance_analytics"],
    deliveryWorkflowType: "mock_exam",
    deliveryStatus: "in_progress",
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

export async function getFinancialReconciliationReport() {
  const [orders, payments, invoices, entitlements, refunds] = await Promise.all([
    OrderModel.find().sort({ createdAt: -1 }).limit(200).lean(),
    PaymentModel.find().sort({ createdAt: -1 }).limit(400).lean(),
    InvoiceModel.find().sort({ issuedAt: -1 }).limit(200).lean(),
    EntitlementModel.find().limit(500).lean(),
    RefundModel.find().sort({ processedAt: -1 }).limit(200).lean(),
  ]);

  const paymentsByOrderId = new Map<string, typeof payments>();
  for (const p of payments) {
    const key = String(p.orderId);
    const list = paymentsByOrderId.get(key) ?? [];
    list.push(p);
    paymentsByOrderId.set(key, list);
  }

  const invoiceByOrderId = new Map(invoices.map((i) => [String(i.orderId), i]));
  const entitlementsByOrderId = new Map<string, number>();
  for (const e of entitlements) {
    if (e.sourceOrderId) {
      const k = String(e.sourceOrderId);
      entitlementsByOrderId.set(k, (entitlementsByOrderId.get(k) ?? 0) + 1);
    }
  }

  const refundsByOrderId = new Map<string, typeof refunds>();
  for (const r of refunds) {
    const key = String(r.orderId);
    const list = refundsByOrderId.get(key) ?? [];
    list.push(r);
    refundsByOrderId.set(key, list);
  }

  let paidOrders = 0;
  let pendingOrders = 0;
  let cleanMatchedOrders = 0;
  let discrepantOrders = 0;
  let grossCollectedInrMinorUnits = 0;
  let grossCollectedUsdMinorUnits = 0;
  let totalRefundedInrMinorUnits = 0;
  let totalRefundedUsdMinorUnits = 0;
  let gatewayFeeInrMinorUnits = 0;

  const PAID_STATUS_SET = new Set(["paid", "partially_refunded", "refunded"]);

  const items = orders.map((ord) => {
    const oid = String(ord._id);
    const ordPayments = paymentsByOrderId.get(oid) ?? [];
    const capturedPayments = ordPayments.filter(
      (p) => p.status === "captured" || p.status === "refunded"
    );
    const capturedTotal = capturedPayments.reduce((s, p) => s + p.amountMinorUnits, 0);
    const ordInvoice = invoiceByOrderId.get(oid) ?? null;
    const entCount = entitlementsByOrderId.get(oid) ?? 0;
    const ordRefunds = refundsByOrderId.get(oid) ?? [];
    const refundedTotal = ordRefunds
      .filter((r) => r.status === "processed")
      .reduce((s, r) => s + r.amountMinorUnits, 0);

    const flags: string[] = [];
    const isSettledOrder = PAID_STATUS_SET.has(ord.status);

    if (isSettledOrder) {
      paidOrders += 1;
      if (ord.currency === "INR") {
        grossCollectedInrMinorUnits += capturedTotal || ord.totalMinorUnits;
        totalRefundedInrMinorUnits += refundedTotal;
      } else {
        grossCollectedUsdMinorUnits += capturedTotal || ord.totalMinorUnits;
        totalRefundedUsdMinorUnits += refundedTotal;
      }
      gatewayFeeInrMinorUnits += capturedPayments.reduce(
        (s, p) => s + (p.gatewayFeeMinorUnits || 0),
        0
      );

      if (capturedPayments.length === 0) {
        flags.push("PAID_ORDER_MISSING_PAYMENT");
      } else if (capturedTotal !== ord.totalMinorUnits) {
        flags.push("AMOUNT_MISMATCH");
      }
      if (!ordInvoice) {
        flags.push("PAID_ORDER_MISSING_INVOICE");
      }
      if (entCount === 0) {
        flags.push("PAID_ORDER_MISSING_ENTITLEMENT");
      }
      if (capturedPayments.length > 0 && refundedTotal > capturedTotal) {
        flags.push("REFUND_EXCEEDS_CAPTURE");
      }

      if (flags.length === 0) {
        cleanMatchedOrders += 1;
      } else {
        discrepantOrders += 1;
      }
    } else if (ord.status === "created" || ord.status === "payment_pending") {
      pendingOrders += 1;
    }

    const reconciliationStatus = isSettledOrder
      ? flags.length === 0
        ? "matched"
        : "discrepancy"
      : ord.status === "cancelled" || ord.status === "failed"
      ? "closed_unpaid"
      : "pending_gateway";

    return {
      orderId: oid,
      orderNumber: ord.orderNumber,
      studentId: ord.studentId,
      currency: ord.currency,
      orderStatus: ord.status,
      orderTotalMinorUnits: ord.totalMinorUnits,
      capturedTotalMinorUnits: capturedTotal,
      refundedTotalMinorUnits: refundedTotal,
      invoiceNumber: ordInvoice?.invoiceNumber ?? null,
      entitlementsCount: entCount,
      gatewayOrderId: ord.gatewayOrderId ?? null,
      reconciliationStatus,
      flags,
      createdAt: ord.createdAt,
    };
  });

  const razorpayKeyConfigured = Boolean(
    (process.env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_ID) &&
      (process.env.RAZORPAY_KEY_SECRET || env.RAZORPAY_KEY_SECRET)
  );
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || env.RAZORPAY_WEBHOOK_SECRET || "";
  const webhookSecretConfigured = Boolean(webhookSecret.trim().length > 0);

  return {
    summary: {
      totalOrders: orders.length,
      paidOrders,
      pendingOrders,
      cleanMatchedOrders,
      discrepantOrders,
      grossCollectedInrMinorUnits,
      grossCollectedUsdMinorUnits,
      totalRefundedInrMinorUnits,
      totalRefundedUsdMinorUnits,
      netCollectedInrMinorUnits: Math.max(0, grossCollectedInrMinorUnits - totalRefundedInrMinorUnits),
      netCollectedUsdMinorUnits: Math.max(0, grossCollectedUsdMinorUnits - totalRefundedUsdMinorUnits),
      gatewayFeeInrMinorUnits,
    },
    gatewayStatus: {
      provider: "razorpay",
      razorpayKeyConfigured,
      webhookSecretConfigured,
      mode: razorpayKeyConfigured ? "configured" : "sandbox_local_signature",
    },
    items,
  };
}

export async function getBrandedInvoiceDocument(
  invoiceNumber: string,
  requester: { userId: string; accountType: "student" | "admin"; permissions: string[] }
) {
  const invoice = await InvoiceModel.findOne({ invoiceNumber: invoiceNumber.trim() }).lean();
  if (!invoice) {
    throw NotFoundError("INVOICE_NOT_FOUND", `Invoice '${invoiceNumber}' not found.`);
  }

  const isOwner =
    requester.accountType === "student" &&
    String(invoice.studentUserId) === requester.userId;
  const isFinanceAdmin =
    requester.accountType === "admin" && hasPermission(requester.permissions, "finance:read");

  if (!isOwner && !isFinanceAdmin) {
    throw ForbiddenError(
      "INVOICE_ACCESS_DENIED",
      "You are not authorised to view this invoice document."
    );
  }

  const [order, payment, refunds, companySetting] = await Promise.all([
    OrderModel.findById(invoice.orderId).lean(),
    PaymentModel.findOne({ orderId: invoice.orderId, status: { $in: ["captured", "refunded"] } })
      .sort({ capturedAt: -1 })
      .lean(),
    RefundModel.find({ orderId: invoice.orderId, status: "processed" })
      .sort({ processedAt: 1 })
      .lean(),
    SystemSettingModel.findOne({ key: "company.profile" }).lean(),
  ]);

  const creditNoteMinorUnits = refunds.reduce((sum, r) => sum + r.amountMinorUnits, 0);
  const netPaidMinorUnits = Math.max(0, invoice.totalMinorUnits - creditNoteMinorUnits);

  const companyRaw =
    companySetting && typeof companySetting.value === "object" && companySetting.value !== null
      ? (companySetting.value as Record<string, unknown>)
      : {};

  return {
    invoice,
    order: order
      ? {
          orderNumber: order.orderNumber,
          status: order.status,
          gatewayOrderId: order.gatewayOrderId ?? null,
          couponCode: order.couponCode ?? null,
          paidAt: order.paidAt,
        }
      : null,
    payment: payment
      ? {
          gatewayPaymentId: payment.gatewayPaymentId,
          method: payment.method,
          status: payment.status,
          capturedAt: payment.capturedAt,
        }
      : null,
    refunds: refunds.map((r) => ({
      refundNumber: r.refundNumber,
      type: r.type,
      amountMinorUnits: r.amountMinorUnits,
      currency: r.currency,
      reason: r.reason,
      processedAt: r.processedAt,
    })),
    creditNoteMinorUnits,
    netPaidMinorUnits,
    company: {
      legalName:
        typeof companyRaw.legalName === "string" && companyRaw.legalName.trim()
          ? companyRaw.legalName.trim()
          : "PhysioSphere International",
      supportEmail:
        typeof companyRaw.supportEmail === "string" && companyRaw.supportEmail.trim()
          ? companyRaw.supportEmail.trim()
          : "Physiosphereinc@gmail.com",
      website:
        typeof companyRaw.website === "string" && companyRaw.website.trim()
          ? companyRaw.website.trim()
          : "https://www.physiosphere.in",
      taxRegistrationNote:
        typeof companyRaw.taxRegistrationNumber === "string" && companyRaw.taxRegistrationNumber.trim()
          ? `Tax Registration: ${companyRaw.taxRegistrationNumber.trim()}`
          : "Tax registration details configurable by Super Admin in System Settings.",
    },
  };
}
