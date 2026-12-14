import mongoose from "mongoose";
import { CouponModel, PromotionRedemptionModel } from "../../database/models/coupon.model";
import { OrderModel } from "../../database/models/order.model";
import type {
  IRegionalPrice,
  IServiceItem,
  SupportedCurrency,
} from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { BadRequestError } from "../../utils/appError";

const COUNTRY_SYNONYMS: Record<string, string> = {
  INDIA: "IN",
  IND: "IN",
  IN: "IN",
  "UNITED STATES": "US",
  "UNITED STATES OF AMERICA": "US",
  USA: "US",
  US: "US",
  "UNITED KINGDOM": "UK",
  GREATBRITAIN: "UK",
  "GREAT BRITAIN": "UK",
  ENGLAND: "UK",
  UK: "UK",
  GB: "UK",
  CANADA: "CA",
  CAN: "CA",
  CA: "CA",
  AUSTRALIA: "AU",
  AUS: "AU",
  AU: "AU",
  "UNITED ARAB EMIRATES": "AE",
  UAE: "AE",
  DUBAI: "AE",
  "ABU DHABI": "AE",
  AE: "AE",
  IRELAND: "IE",
  IRL: "IE",
  IE: "IE",
  "NEW ZEALAND": "NZ",
  NZ: "NZ",
  SINGAPORE: "SG",
  SG: "SG",
  GERMANY: "DE",
  DE: "DE",
};

export function normalizeBillingCountryCode(raw?: string | null): string {
  if (!raw || !raw.trim()) return "IN";
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, " ");
  if (COUNTRY_SYNONYMS[cleaned]) return COUNTRY_SYNONYMS[cleaned];
  if (/^[A-Z]{2}$/.test(cleaned)) return cleaned;
  return cleaned.slice(0, 6);
}

export function currencyForBillingCountry(billingCountryCode: string): "INR" | "USD" {
  return normalizeBillingCountryCode(billingCountryCode) === "IN" ? "INR" : "USD";
}

export function calculateTaxSplit(
  netMinorUnits: number,
  taxRateBps: number,
  taxInclusive: boolean
): {
  taxableBaseMinorUnits: number;
  taxMinorUnits: number;
  totalMinorUnits: number;
} {
  const safeNet = Math.max(0, Math.round(netMinorUnits));
  const safeRate = Math.max(0, Math.round(taxRateBps));
  if (safeRate === 0) {
    return { taxableBaseMinorUnits: safeNet, taxMinorUnits: 0, totalMinorUnits: safeNet };
  }
  if (taxInclusive) {
    const base = Math.round((safeNet * 10000) / (10000 + safeRate));
    const tax = safeNet - base;
    return {
      taxableBaseMinorUnits: base,
      taxMinorUnits: tax,
      totalMinorUnits: safeNet,
    };
  }
  const tax = Math.round((safeNet * safeRate) / 10000);
  return {
    taxableBaseMinorUnits: safeNet,
    taxMinorUnits: tax,
    totalMinorUnits: safeNet + tax,
  };
}

export interface StudentBillingContext {
  studentUserId: string | null;
  billingCountryCode: string;
  currency: SupportedCurrency;
  emailVerified: boolean;
  registrationAnchorAt: Date;
  paidOrderCount: number;
  segmentTags: string[];
}

export async function resolveStudentBillingContext(
  studentUserId?: string | null,
  overrideBillingCountry?: string | null
): Promise<StudentBillingContext> {
  if (!studentUserId || !mongoose.isValidObjectId(studentUserId)) {
    const code = normalizeBillingCountryCode(overrideBillingCountry || "IN");
    return {
      studentUserId: null,
      billingCountryCode: code,
      currency: currencyForBillingCountry(code),
      emailVerified: false,
      registrationAnchorAt: new Date(),
      paidOrderCount: 0,
      segmentTags: [],
    };
  }

  const uid = new mongoose.Types.ObjectId(studentUserId);
  const [user, profile, paidOrderCount] = await Promise.all([
    UserModel.findById(uid).select("emailVerified emailVerifiedAt createdAt").lean(),
    StudentProfileModel.findOne({ userId: uid })
      .select("billingCountry residentialCountry tags")
      .lean(),
    OrderModel.countDocuments({
      studentUserId: uid,
      status: { $in: ["paid", "partially_refunded"] },
    }),
  ]);

  const rawCountry =
    overrideBillingCountry?.trim() ||
    profile?.billingCountry?.trim() ||
    profile?.residentialCountry?.trim() ||
    "IN";

  const billingCountryCode = normalizeBillingCountryCode(rawCountry);
  const registrationAnchorAt =
    user?.emailVerifiedAt || user?.createdAt || new Date();

  return {
    studentUserId,
    billingCountryCode,
    currency: currencyForBillingCountry(billingCountryCode),
    emailVerified: Boolean(user?.emailVerified),
    registrationAnchorAt: new Date(registrationAnchorAt),
    paidOrderCount,
    segmentTags: Array.isArray(profile?.tags) ? profile.tags : [],
  };
}

export interface EvaluatedServicePrice {
  serviceCode: string;
  serviceName: string;
  billingCountryCode: string;
  currency: SupportedCurrency;
  pricingSource: "country_override" | "india_inr" | "international_usd";
  quantity: number;
  originalUnitMinorUnits: number;
  promoUnitMinorUnits: number;
  unitSavingsMinorUnits: number;
  lineOriginalMinorUnits: number;
  lineDiscountMinorUnits: number;
  taxableBaseMinorUnits: number;
  taxRateBps: number;
  taxInclusive: boolean;
  taxMinorUnits: number;
  totalMinorUnits: number;
  promoApplied: boolean;
  promoCode: string | null;
  promoBadgeLabel: string | null;
  promoHeadline: string | null;
  promoExpiresAt: string | null;
  promoIneligibleReason: string | null;
  appliedCouponCode: string | null;
}

export function allocateProportionalDiscounts(
  lineAmountsMinor: number[],
  totalDiscountMinor: number
): number[] {
  const safeTotalDiscount = Math.max(0, Math.round(totalDiscountMinor));
  const sum = lineAmountsMinor.reduce((acc, v) => acc + Math.max(0, Math.round(v)), 0);
  if (safeTotalDiscount === 0 || sum === 0 || lineAmountsMinor.length === 0) {
    return lineAmountsMinor.map(() => 0);
  }
  const cappedTotal = Math.min(safeTotalDiscount, sum);
  const rawShares = lineAmountsMinor.map(
    (amt) => (Math.max(0, Math.round(amt)) * cappedTotal) / sum
  );
  const floored = rawShares.map((s) => Math.floor(s));
  let remainder = cappedTotal - floored.reduce((a, b) => a + b, 0);

  const remainders = rawShares
    .map((s, idx) => ({ idx, frac: s - floored[idx], amt: lineAmountsMinor[idx] }))
    .sort((a, b) => b.frac - a.frac || b.amt - a.amt);

  for (let i = 0; i < remainders.length && remainder > 0; i += 1) {
    floored[remainders[i].idx] += 1;
    remainder -= 1;
  }
  return floored;
}

export function findActiveCountryOverride(
  countryOverrides: IServiceItem["countryOverrides"] | undefined,
  billingCountryCode: string,
  now: Date = new Date()
) {
  if (!countryOverrides?.length) return null;
  const norm = normalizeBillingCountryCode(billingCountryCode);
  return (
    countryOverrides.find((ov) => {
      if (ov.isActive === false) return false;
      if (normalizeBillingCountryCode(ov.countryCode) !== norm) return false;
      if (ov.effectiveFrom && new Date(ov.effectiveFrom).getTime() > now.getTime()) return false;
      if (ov.effectiveUntil && new Date(ov.effectiveUntil).getTime() < now.getTime()) return false;
      return true;
    }) || null
  );
}

export function resolveAuthoritativeCurrency(params: {
  billingCountryCode: string;
  requestedCurrency?: SupportedCurrency | null;
  countryOverrides?: IServiceItem["countryOverrides"];
  now?: Date;
}): { currency: SupportedCurrency; pricingSource: "country_override" | "india_inr" | "international_usd" } {
  const normCountry = normalizeBillingCountryCode(params.billingCountryCode);
  const activeOverride = findActiveCountryOverride(
    params.countryOverrides,
    normCountry,
    params.now ?? new Date()
  );

  const expectedCurrency: SupportedCurrency = activeOverride
    ? activeOverride.currency
    : normCountry === "IN"
      ? "INR"
      : "USD";

  const pricingSource: "country_override" | "india_inr" | "international_usd" = activeOverride
    ? "country_override"
    : normCountry === "IN"
      ? "india_inr"
      : "international_usd";

  if (params.requestedCurrency && params.requestedCurrency !== expectedCurrency) {
    throw BadRequestError(
      "CURRENCY_BILLING_COUNTRY_MISMATCH",
      `Currency '${params.requestedCurrency}' is not authorised for billing country '${normCountry}'. Expected '${expectedCurrency}'.`
    );
  }

  return { currency: expectedCurrency, pricingSource };
}

export function calculatePredefinedPackagePricing(params: {
  individualServiceValueMinorUnits: number;
  pricingModel: "fixed_price" | "percentage_discount" | "fixed_discount";
  sellingPriceMinorUnits?: number;
  discountPercent?: number;
  discountAmountMinorUnits?: number;
}): {
  individualServiceValueMinorUnits: number;
  sellingPriceMinorUnits: number;
  savingsMinorUnits: number;
  discountPercent: number;
} {
  const baseValue = Math.max(0, Math.round(params.individualServiceValueMinorUnits));
  let sellingPrice = baseValue;

  if (params.pricingModel === "percentage_discount") {
    const pct = Math.min(80, Math.max(0, Number(params.discountPercent ?? 0)));
    sellingPrice = Math.max(0, baseValue - Math.round((baseValue * pct) / 100));
  } else if (params.pricingModel === "fixed_discount") {
    const disc = Math.max(0, Math.round(params.discountAmountMinorUnits ?? 0));
    if (disc > baseValue) {
      throw BadRequestError(
        "INVALID_PACKAGE_DISCOUNT",
        "Package discount cannot exceed combined individual service value."
      );
    }
    sellingPrice = baseValue - disc;
  } else {
    sellingPrice = Math.max(0, Math.round(params.sellingPriceMinorUnits ?? baseValue));
    if (sellingPrice < 0) {
      throw BadRequestError("INVALID_PACKAGE_PRICE", "Package selling price cannot be negative.");
    }
  }

  const savings = Math.max(0, baseValue - sellingPrice);
  const effectivePct =
    baseValue > 0 ? Math.round((savings / baseValue) * 1000) / 10 : 0;

  return {
    individualServiceValueMinorUnits: baseValue,
    sellingPriceMinorUnits: sellingPrice,
    savingsMinorUnits: savings,
    discountPercent: Math.min(80, effectivePct),
  };
}

export async function syncServicePromotionCoupon(service: {
  code: string;
  prices: IRegionalPrice[];
  promotionalOffer?: IServiceItem["promotionalOffer"];
}): Promise<void> {
  const promo = service.promotionalOffer;
  const serviceCode = service.code.trim().toUpperCase();
  const linkedCode = (promo?.linkedCouponCode?.trim() || `PROMO-${serviceCode}`).toUpperCase();

  if (!promo || !promo.enabled) {
    await CouponModel.updateOne(
      { code: linkedCode, serviceCodes: serviceCode },
      { $set: { isActive: false } }
    );
    return;
  }

  const preferredCurr = promo.applicableCurrencies?.[0] || "INR";
  const priceRow =
    service.prices.find((p) => p.currency === preferredCurr) || service.prices[0];
  if (!priceRow) return;

  const promoMinor =
    typeof priceRow.promoAmountMinorUnits === "number" &&
    priceRow.promoAmountMinorUnits >= 0 &&
    priceRow.promoAmountMinorUnits < priceRow.amountMinorUnits
      ? priceRow.promoAmountMinorUnits
      : priceRow.amountMinorUnits;

  let discountType: "percentage" | "flat_minor_units" = "flat_minor_units";
  let discountValue = Math.max(1, priceRow.amountMinorUnits - promoMinor);

  if (
    priceRow.discountType === "percentage" &&
    typeof priceRow.discountValue === "number" &&
    priceRow.discountValue >= 1
  ) {
    discountType = "percentage";
    discountValue = Math.min(80, Math.round(priceRow.discountValue));
  } else if (discountValue <= 0) {
    discountType = "flat_minor_units";
    discountValue = 1;
  }

  const currField: SupportedCurrency | "ALL" =
    promo.applicableCurrencies?.length === 1 ? promo.applicableCurrencies[0] : "ALL";

  await CouponModel.findOneAndUpdate(
    { code: linkedCode },
    {
      $set: {
        code: linkedCode,
        discountType,
        discountValue,
        currency: currField,
        applicableCurrencies: promo.applicableCurrencies?.length
          ? promo.applicableCurrencies
          : [preferredCurr],
        serviceCodes: [serviceCode],
        applicationMode: promo.applicationMode || "automatic",
        audience: promo.audience || "all",
        segmentTags: promo.segmentTags || [],
        requireEmailVerified: promo.requireEmailVerified !== false,
        firstPurchaseOnly: Boolean(promo.firstPurchaseOnly),
        registrationWindowDays: promo.registrationWindowDays ?? null,
        maxRedemptions: 1_000_000,
        maxRedemptionsPerStudent: Math.max(1, promo.maxRedemptionsPerStudent || 1),
        allowStacking: Boolean(promo.allowStacking),
        restoreOnRefund: Boolean(promo.restoreOnRefund),
        validFrom: promo.validFrom ? new Date(promo.validFrom) : new Date("2025-01-01T00:00:00Z"),
        validUntil: promo.validUntil ? new Date(promo.validUntil) : null,
        isActive: true,
      },
    },
    { upsert: true, new: true }
  );
}

export async function evaluateServicePriceForStudent(params: {
  service: Pick<
    IServiceItem,
    "code" | "name" | "prices" | "countryOverrides" | "promotionalOffer"
  >;
  studentContext: StudentBillingContext;
  forceCurrency?: SupportedCurrency;
  allowExplicitCurrencyOverride?: boolean;
  couponCode?: string;
  quantity?: number;
  now?: Date;
}): Promise<EvaluatedServicePrice> {
  const now = params.now ?? new Date();
  const qty = Math.max(1, params.quantity ?? 1);
  const billingCountryCode = params.studentContext.billingCountryCode;

  const activeOverride = findActiveCountryOverride(
    params.service.countryOverrides,
    billingCountryCode,
    now
  );

  let currency: SupportedCurrency;
  let pricingSource: "country_override" | "india_inr" | "international_usd";

  if (params.forceCurrency && params.allowExplicitCurrencyOverride) {
    currency = params.forceCurrency;
    pricingSource =
      activeOverride && activeOverride.currency === currency
        ? "country_override"
        : currency === "INR"
          ? "india_inr"
          : "international_usd";
  } else {
    const resolved = resolveAuthoritativeCurrency({
      billingCountryCode,
      requestedCurrency: params.forceCurrency ?? null,
      countryOverrides: params.service.countryOverrides,
      now,
    });
    currency = resolved.currency;
    pricingSource = resolved.pricingSource;
  }

  const regional = params.service.prices.find((p) => p.currency === currency);
  const fallbackUsd = params.service.prices.find((p) => p.currency === "USD");
  const selectedPrice =
    activeOverride && activeOverride.currency === currency
      ? activeOverride
      : regional || (pricingSource === "international_usd" ? fallbackUsd : undefined);

  if (!selectedPrice) {
    throw BadRequestError(
      "CURRENCY_NOT_SUPPORTED",
      `Service '${params.service.code}' has no price configured for ${currency}.`
    );
  }

  const originalUnitMinorUnits = selectedPrice.amountMinorUnits;
  const taxRateBps = selectedPrice.taxRateBps ?? (currency === "INR" ? 1800 : 0);
  const taxInclusive = Boolean(selectedPrice.taxInclusive);

  let promoUnitMinorUnits = originalUnitMinorUnits;
  let promoApplied = false;
  let promoCode: string | null = null;
  let promoBadgeLabel: string | null = null;
  let promoHeadline: string | null = null;
  let promoExpiresAt: Date | null = null;
  let promoIneligibleReason: string | null = null;
  let allowStacking = true;
  let remainingRedemptions = qty;

  const svcPromo = params.service.promotionalOffer;
  const explicitCouponCode = params.couponCode?.trim().toUpperCase() || null;

  if (svcPromo && svcPromo.enabled) {
    const linkedCode = (svcPromo.linkedCouponCode?.trim() || `PROMO-${params.service.code}`).toUpperCase();
    const couponDoc = await CouponModel.findOne({ code: linkedCode }).lean();

    const isActive = couponDoc ? couponDoc.isActive : svcPromo.enabled;
    const appMode = couponDoc?.applicationMode || svcPromo.applicationMode || "automatic";
    const allowedCurrencies =
      couponDoc?.applicableCurrencies?.length
        ? couponDoc.applicableCurrencies
        : svcPromo.applicableCurrencies || ["INR"];
    const validFrom = couponDoc?.validFrom
      ? new Date(couponDoc.validFrom)
      : svcPromo.validFrom
      ? new Date(svcPromo.validFrom)
      : null;
    const validUntil = couponDoc?.validUntil
      ? new Date(couponDoc.validUntil)
      : svcPromo.validUntil
      ? new Date(svcPromo.validUntil)
      : null;
    const regWindowDays = couponDoc?.registrationWindowDays ?? svcPromo.registrationWindowDays ?? null;
    const maxPerStudent = couponDoc?.maxRedemptionsPerStudent ?? svcPromo.maxRedemptionsPerStudent ?? 1;
    const requireVerified = couponDoc?.requireEmailVerified ?? svcPromo.requireEmailVerified ?? true;
    const firstPurchaseOnly = couponDoc?.firstPurchaseOnly ?? svcPromo.firstPurchaseOnly ?? false;
    const audience = couponDoc?.audience || svcPromo.audience || "all";
    const segmentTags = couponDoc?.segmentTags || svcPromo.segmentTags || [];
    allowStacking = couponDoc?.allowStacking ?? svcPromo.allowStacking ?? false;

    let eligible = true;
    let reason: string | null = null;

    if (!isActive) {
      eligible = false;
      reason = "Promotional offer is inactive.";
    } else if (!allowedCurrencies.includes(currency)) {
      eligible = false;
      reason = `Promotional offer applies to ${allowedCurrencies.join("/")} billing only.`;
    } else if (appMode === "manual" && explicitCouponCode !== linkedCode) {
      eligible = false;
      reason = "Manual promo code required.";
    } else if (validFrom && validFrom.getTime() > now.getTime()) {
      eligible = false;
      reason = "Promotional offer has not started yet.";
    } else if (validUntil && validUntil.getTime() < now.getTime()) {
      eligible = false;
      reason = "Promotional offer has expired.";
    } else if (requireVerified && !params.studentContext.emailVerified) {
      eligible = false;
      reason = "Email verification required for promotional pricing.";
    } else if (firstPurchaseOnly && params.studentContext.paidOrderCount > 0) {
      eligible = false;
      reason = "First-purchase promotional offer is only valid on your first order.";
    }

    if (eligible && regWindowDays && regWindowDays > 0) {
      const windowEnd = new Date(
        params.studentContext.registrationAnchorAt.getTime() + regWindowDays * 86_400_000
      );
      promoExpiresAt = validUntil && validUntil < windowEnd ? validUntil : windowEnd;
      if (now.getTime() > windowEnd.getTime()) {
        eligible = false;
        reason = `Offer eligibility period (${regWindowDays} days from registration) has expired.`;
      }
    } else if (eligible && validUntil) {
      promoExpiresAt = validUntil;
    }

    if (eligible) {
      if (audience === "existing_students") {
        const ageMs = now.getTime() - params.studentContext.registrationAnchorAt.getTime();
        if (params.studentContext.paidOrderCount === 0 && ageMs < 86_400_000 * 30) {
          eligible = false;
          reason = "Promotional offer is restricted to existing students.";
        }
      } else if (audience === "segments") {
        const studentTags = params.studentContext.segmentTags.map((t) => t.toLowerCase());
        const reqTags = segmentTags.map((t) => t.toLowerCase());
        if (!reqTags.some((t) => studentTags.includes(t))) {
          eligible = false;
          reason = "Student does not match the targeted promotional segment.";
        }
      }
    }

    if (eligible && params.studentContext.studentUserId) {
      const redeemedCount = await PromotionRedemptionModel.countDocuments({
        couponCode: linkedCode,
        studentUserId: new mongoose.Types.ObjectId(params.studentContext.studentUserId),
        status: "redeemed",
      });
      remainingRedemptions = Math.max(0, maxPerStudent - redeemedCount);
      if (redeemedCount >= maxPerStudent) {
        eligible = false;
        reason = "Maximum promotional redemption limit reached for this student account.";
      }
    } else if (eligible) {
      remainingRedemptions = Math.max(1, maxPerStudent);
    }

    if (eligible) {
      let candidatePromoUnit = originalUnitMinorUnits;
      if (
        typeof selectedPrice.promoAmountMinorUnits === "number" &&
        selectedPrice.promoAmountMinorUnits >= 0 &&
        selectedPrice.promoAmountMinorUnits < originalUnitMinorUnits
      ) {
        candidatePromoUnit = selectedPrice.promoAmountMinorUnits;
      } else if (!activeOverride && regional?.discountType === "percentage" && regional.discountValue) {
        candidatePromoUnit = Math.max(
          0,
          originalUnitMinorUnits - Math.round((originalUnitMinorUnits * regional.discountValue) / 100)
        );
      } else if (!activeOverride && regional?.discountType === "fixed" && regional.discountValue) {
        candidatePromoUnit = Math.max(0, originalUnitMinorUnits - regional.discountValue);
      } else if (couponDoc) {
        if (couponDoc.discountType === "percentage") {
          candidatePromoUnit = Math.max(
            0,
            originalUnitMinorUnits - Math.round((originalUnitMinorUnits * couponDoc.discountValue) / 100)
          );
        } else {
          candidatePromoUnit = Math.max(0, originalUnitMinorUnits - couponDoc.discountValue);
        }
      }

      if (candidatePromoUnit < originalUnitMinorUnits) {
        promoUnitMinorUnits = candidatePromoUnit;
        promoApplied = true;
        promoCode = linkedCode;
        promoBadgeLabel = svcPromo.badgeLabel || "Special Offer";
        promoHeadline = svcPromo.headline || null;
      }
    } else {
      promoIneligibleReason = reason;
    }
  }

  let appliedCouponCode: string | null = promoApplied ? promoCode : null;
  if (explicitCouponCode && explicitCouponCode !== promoCode) {
    if (promoApplied && !allowStacking) {
      throw BadRequestError(
        "COUPON_STACKING_NOT_ALLOWED",
        `Automatic offer '${promoCode}' cannot be combined with coupon code '${explicitCouponCode}'.`
      );
    }

    const coupon = await CouponModel.findOne({
      code: explicitCouponCode,
      isActive: true,
      validFrom: { $lte: now },
      $or: [{ validUntil: null }, { validUntil: { $gte: now } }],
    }).lean();

    if (!coupon) {
      throw BadRequestError("COUPON_INVALID", "Coupon code is invalid or expired.");
    }
    if (coupon.redemptionCount >= coupon.maxRedemptions) {
      throw BadRequestError("COUPON_EXHAUSTED", "Coupon redemption limit reached.");
    }
    if (coupon.currency !== "ALL" && coupon.currency !== currency) {
      throw BadRequestError(
        "COUPON_CURRENCY_MISMATCH",
        `Coupon '${explicitCouponCode}' is valid only for ${coupon.currency}.`
      );
    }
    if (coupon.serviceCodes?.length > 0 && !coupon.serviceCodes.includes(params.service.code)) {
      throw BadRequestError(
        "COUPON_NOT_APPLICABLE_TO_SERVICE",
        `Coupon '${explicitCouponCode}' does not apply to '${params.service.name}'.`
      );
    }
    if (params.studentContext.studentUserId) {
      const priorStudentUse = await PromotionRedemptionModel.countDocuments({
        couponCode: explicitCouponCode,
        studentUserId: new mongoose.Types.ObjectId(params.studentContext.studentUserId),
        status: "redeemed",
      });
      if (priorStudentUse >= (coupon.maxRedemptionsPerStudent || 1)) {
        throw BadRequestError(
          "COUPON_STUDENT_LIMIT_REACHED",
          "You have already reached the redemption limit for this coupon."
        );
      }
    }

    const couponDiscountPerUnit =
      coupon.discountType === "percentage"
        ? Math.round((promoUnitMinorUnits * coupon.discountValue) / 100)
        : Math.min(promoUnitMinorUnits, Math.round(coupon.discountValue / qty));
    promoUnitMinorUnits = Math.max(0, promoUnitMinorUnits - couponDiscountPerUnit);
    promoApplied = true;
    appliedCouponCode = coupon.code;
  }

  const unitSavingsMinorUnits = Math.max(0, originalUnitMinorUnits - promoUnitMinorUnits);
  const discountedQty =
    appliedCouponCode && explicitCouponCode !== appliedCouponCode
      ? Math.min(qty, Math.max(1, remainingRedemptions))
      : qty;
  const lineOriginalMinorUnits = originalUnitMinorUnits * qty;
  const lineDiscountMinorUnits = unitSavingsMinorUnits * discountedQty;
  const netLineMinorUnits = Math.max(0, lineOriginalMinorUnits - lineDiscountMinorUnits);
  const taxSplit = calculateTaxSplit(netLineMinorUnits, taxRateBps, taxInclusive);

  return {
    serviceCode: params.service.code,
    serviceName: params.service.name,
    billingCountryCode,
    currency,
    pricingSource,
    quantity: qty,
    originalUnitMinorUnits,
    promoUnitMinorUnits,
    unitSavingsMinorUnits,
    lineOriginalMinorUnits,
    lineDiscountMinorUnits,
    taxableBaseMinorUnits: taxSplit.taxableBaseMinorUnits,
    taxRateBps,
    taxInclusive,
    taxMinorUnits: taxSplit.taxMinorUnits,
    totalMinorUnits: taxSplit.totalMinorUnits,
    promoApplied,
    promoCode,
    promoBadgeLabel,
    promoHeadline,
    promoExpiresAt: promoExpiresAt ? promoExpiresAt.toISOString() : null,
    promoIneligibleReason,
    appliedCouponCode,
  };
}
