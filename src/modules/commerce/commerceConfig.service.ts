import mongoose from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { BadRequestError } from "../../utils/appError";

export interface AutomaticDiscountRule {
  id: string;
  name: string;
  isActive: boolean;
  priority: number;
  minSubtotalMinorUnits: number;
  minDistinctServices: number;
  discountType: "percentage" | "fixed_minor_units";
  discountValue: number;
  maxDiscountCapMinorUnits: number | null;
  applicableCurrencies: ("INR" | "USD")[];
  applicableCountries: string[];
  includedServiceCodes: string[];
  excludedServiceCodes: string[];
  allowCouponStacking: boolean;
  validFrom: string | null;
  validUntil: string | null;
}

export interface CommercePromotion {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  originalPriceMinorUnits: number;
  promoPriceMinorUnits: number;
  currency: "INR" | "USD";
  eligibility: "all" | "newly_registered" | "undecided_destination";
  targetHref: string;
  usageLimitPerStudent: number;
  validFrom: string | null;
  validUntil: string | null;
  isPublished: boolean;
}

export const DISCOUNT_RULES_SETTING_KEY = "commerce.discount_rules";
export const PROMOTIONS_SETTING_KEY = "commerce.promotions";

export const DEFAULT_DISCOUNT_RULES: AutomaticDiscountRule[] = [
  {
    id: "custom_threshold_30k",
    name: "₹30,000+ Custom Bundle Automatic 10% Savings",
    isActive: true,
    priority: 1,
    minSubtotalMinorUnits: 3_000_000,
    minDistinctServices: 1,
    discountType: "percentage",
    discountValue: 10,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR"],
    applicableCountries: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    allowCouponStacking: true,
    validFrom: null,
    validUntil: null,
  },
  {
    id: "multi_service_3",
    name: "3+ Service Bundle Tier (10% Off)",
    isActive: true,
    priority: 2,
    minSubtotalMinorUnits: 0,
    minDistinctServices: 3,
    discountType: "percentage",
    discountValue: 10,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR", "USD"],
    applicableCountries: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    allowCouponStacking: true,
    validFrom: null,
    validUntil: null,
  },
  {
    id: "multi_service_2",
    name: "2-Service Bundle Tier (5% Off)",
    isActive: true,
    priority: 3,
    minSubtotalMinorUnits: 0,
    minDistinctServices: 2,
    discountType: "percentage",
    discountValue: 5,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR", "USD"],
    applicableCountries: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    allowCouponStacking: true,
    validFrom: null,
    validUntil: null,
  },
];

export const DEFAULT_PROMOTIONS: CommercePromotion[] = [
  {
    id: "intro_consult_999",
    code: "INTRO-CONSULT-999",
    title: "Introductory 1-on-1 Country Licensing Consultation",
    subtitle:
      "Special newly registered student offer — get clarity on eligibility, documents, and country selection (Original ₹1,599 → ₹999).",
    originalPriceMinorUnits: 159900,
    promoPriceMinorUnits: 99900,
    currency: "INR",
    eligibility: "newly_registered",
    targetHref: "/student/consultation/",
    usageLimitPerStudent: 1,
    validFrom: null,
    validUntil: null,
    isPublished: true,
  },
];

export async function getDiscountRules(): Promise<AutomaticDiscountRule[]> {
  const setting = await SystemSettingModel.findOne({
    key: DISCOUNT_RULES_SETTING_KEY,
  }).lean();
  if (setting && Array.isArray(setting.value)) {
    return setting.value as AutomaticDiscountRule[];
  }
  return DEFAULT_DISCOUNT_RULES;
}

export async function saveDiscountRules(
  rules: AutomaticDiscountRule[],
  actorUserId: string
): Promise<AutomaticDiscountRule[]> {
  for (const r of rules) {
    if (r.discountType === "percentage" && (r.discountValue < 1 || r.discountValue > 80)) {
      throw BadRequestError(
        "INVALID_DISCOUNT_PERCENT",
        `Percentage discount for '${r.name}' must be between 1% and 80% (unauthorised 100% discounts are blocked).`
      );
    }
  }

  const normalized = rules
    .map((r, idx) => ({
      ...r,
      id: r.id.trim() || `rule_${idx + 1}`,
      name: r.name.trim(),
      applicableCountries: (r.applicableCountries || []).map((c) => c.trim().toUpperCase()),
      includedServiceCodes: (r.includedServiceCodes || []).map((c) => c.trim().toUpperCase()),
      excludedServiceCodes: (r.excludedServiceCodes || []).map((c) => c.trim().toUpperCase()),
    }))
    .sort((a, b) => a.priority - b.priority);

  await SystemSettingModel.findOneAndUpdate(
    { key: DISCOUNT_RULES_SETTING_KEY },
    {
      $set: {
        value: normalized,
        description: "Administrator-configurable automatic bundle and threshold discount rules",
        updatedBy: mongoose.Types.ObjectId.isValid(actorUserId)
          ? new mongoose.Types.ObjectId(actorUserId)
          : null,
      },
    },
    { upsert: true, new: true }
  );

  await recordAuditLog({
    actorUserId,
    actorAccountType: "admin",
    action: "COMMERCE_DISCOUNT_RULES_UPDATED",
    resourceType: "system_setting",
    resourceId: DISCOUNT_RULES_SETTING_KEY,
    metadata: { ruleCount: normalized.length },
  });

  return normalized;
}

export async function getPromotions(publishedOnly = false): Promise<CommercePromotion[]> {
  const setting = await SystemSettingModel.findOne({
    key: PROMOTIONS_SETTING_KEY,
  }).lean();
  const list =
    setting && Array.isArray(setting.value)
      ? (setting.value as CommercePromotion[])
      : DEFAULT_PROMOTIONS;
  if (!publishedOnly) return list;

  const now = Date.now();
  return list.filter((p) => {
    if (!p.isPublished) return false;
    if (p.validFrom && new Date(p.validFrom).getTime() > now) return false;
    if (p.validUntil && new Date(p.validUntil).getTime() < now) return false;
    return true;
  });
}

export async function savePromotions(
  promotions: CommercePromotion[],
  actorUserId: string
): Promise<CommercePromotion[]> {
  for (const p of promotions) {
    if (p.promoPriceMinorUnits <= 0 || p.originalPriceMinorUnits <= 0) {
      throw BadRequestError(
        "INVALID_PROMO_PRICE",
        `Promotion '${p.title}' must maintain positive pricing.`
      );
    }
  }

  const normalized = promotions.map((p, idx) => ({
    ...p,
    id: p.id.trim() || `promo_${idx + 1}`,
    code: p.code.trim().toUpperCase(),
    title: p.title.trim(),
    subtitle: p.subtitle.trim(),
  }));

  await SystemSettingModel.findOneAndUpdate(
    { key: PROMOTIONS_SETTING_KEY },
    {
      $set: {
        value: normalized,
        description: "Administrator-configurable promotional banners and introductory offers",
        updatedBy: mongoose.Types.ObjectId.isValid(actorUserId)
          ? new mongoose.Types.ObjectId(actorUserId)
          : null,
      },
    },
    { upsert: true, new: true }
  );

  await recordAuditLog({
    actorUserId,
    actorAccountType: "admin",
    action: "COMMERCE_PROMOTIONS_UPDATED",
    resourceType: "system_setting",
    resourceId: PROMOTIONS_SETTING_KEY,
    metadata: { count: normalized.length },
  });

  return normalized;
}

export async function evaluateBestAutomaticDiscount(params: {
  currency: "INR" | "USD";
  countryCode?: string | null;
  serviceCodes: string[];
  subtotalMinorUnits: number;
  now?: Date;
}): Promise<{
  discountPercent: number;
  discountMinorUnits: number;
  appliedRule: {
    id: string;
    name: string;
    discountType: "percentage" | "fixed_minor_units";
    discountValue: number;
    allowCouponStacking: boolean;
  } | null;
}> {
  const rules = await getDiscountRules();
  const nowMs = (params.now ?? new Date()).getTime();
  const normCountry = params.countryCode ? params.countryCode.trim().toUpperCase() : null;
  const upperCodes = params.serviceCodes.map((c) => c.trim().toUpperCase());

  let bestDiscountMinor = 0;
  let bestPercent = 0;
  let bestRule: AutomaticDiscountRule | null = null;

  for (const rule of rules) {
    if (!rule.isActive) continue;
    if (rule.validFrom && new Date(rule.validFrom).getTime() > nowMs) continue;
    if (rule.validUntil && new Date(rule.validUntil).getTime() < nowMs) continue;
    if (
      rule.applicableCurrencies.length > 0 &&
      !rule.applicableCurrencies.includes(params.currency)
    ) {
      continue;
    }
    if (
      rule.applicableCountries.length > 0 &&
      (!normCountry || !rule.applicableCountries.includes(normCountry))
    ) {
      continue;
    }
    if (params.subtotalMinorUnits < (rule.minSubtotalMinorUnits || 0)) continue;
    if (upperCodes.length < (rule.minDistinctServices || 1)) continue;

    if (
      rule.includedServiceCodes.length > 0 &&
      !upperCodes.some((c) => rule.includedServiceCodes.includes(c))
    ) {
      continue;
    }
    if (
      rule.excludedServiceCodes.length > 0 &&
      upperCodes.some((c) => rule.excludedServiceCodes.includes(c))
    ) {
      continue;
    }

    let candidateMinor =
      rule.discountType === "percentage"
        ? Math.round((params.subtotalMinorUnits * rule.discountValue) / 100)
        : Math.min(rule.discountValue, params.subtotalMinorUnits);

    if (
      rule.maxDiscountCapMinorUnits !== null &&
      rule.maxDiscountCapMinorUnits >= 0
    ) {
      candidateMinor = Math.min(candidateMinor, rule.maxDiscountCapMinorUnits);
    }

    const candidatePct =
      rule.discountType === "percentage"
        ? rule.discountValue
        : params.subtotalMinorUnits > 0
        ? Math.round((candidateMinor / params.subtotalMinorUnits) * 100)
        : 0;

    if (
      candidateMinor > bestDiscountMinor ||
      (candidateMinor === bestDiscountMinor &&
        candidateMinor > 0 &&
        bestRule !== null &&
        rule.priority < bestRule.priority)
    ) {
      bestDiscountMinor = candidateMinor;
      bestPercent = candidatePct;
      bestRule = rule;
    }
  }

  return {
    discountPercent: bestPercent,
    discountMinorUnits: bestDiscountMinor,
    appliedRule: bestRule
      ? {
          id: bestRule.id,
          name: bestRule.name,
          discountType: bestRule.discountType,
          discountValue: bestRule.discountValue,
          allowCouponStacking: bestRule.allowCouponStacking,
        }
      : null,
  };
}
