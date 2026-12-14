import mongoose from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
import type { SupportedCurrency } from "../../database/models/serviceItem.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { BadRequestError } from "../../utils/appError";

export interface AutomaticDiscountRule {
  id: string;
  name: string;
  isActive: boolean;
  priority: number;
  applicablePackageType?: "custom_only" | "predefined_only" | "all";
  minSubtotalMinorUnits: number;
  maxSubtotalMinorUnits?: number | null;
  thresholdOperator?: "gt" | "gte";
  calculationBasis?: "entire_subtotal" | "excess_over_threshold";
  minDistinctServices: number;
  discountType: "percentage" | "fixed_minor_units";
  discountValue: number;
  maxDiscountCapMinorUnits: number | null;
  applicableCurrencies: SupportedCurrency[];
  applicableCountries: string[];
  eligibleServiceCategories?: string[];
  includedServiceCodes: string[];
  excludedServiceCodes: string[];
  studentEligibility?: "all" | "new_registered" | "existing_students";
  allowCouponStacking: boolean;
  validFrom: string | null;
  validUntil: string | null;
}

export interface DiscountMilestoneProgress {
  ruleId: string;
  ruleName: string;
  discountPercent: number;
  discountType: "percentage" | "fixed_minor_units";
  discountValue: number;
  thresholdMinorUnits: number;
  thresholdOperator: "gt" | "gte";
  currentEligibleSubtotalMinorUnits: number;
  additionalAmountNeededMinorUnits: number;
  progressPercent: number;
  unlocked: boolean;
  message: string;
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
    id: "custom_package_5pct_gt_30k",
    name: "Custom Package 5% Savings",
    isActive: true,
    priority: 1,
    applicablePackageType: "custom_only",
    minSubtotalMinorUnits: 3_000_000, // ₹30,000 strict greater than -> unlocks at ₹30,001
    maxSubtotalMinorUnits: null,
    thresholdOperator: "gt",
    calculationBasis: "entire_subtotal",
    minDistinctServices: 1,
    discountType: "percentage",
    discountValue: 5,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR"],
    applicableCountries: ["IN"],
    eligibleServiceCategories: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    studentEligibility: "all",
    allowCouponStacking: false,
    validFrom: null,
    validUntil: null,
  },
  {
    id: "custom_package_10pct_gt_50k",
    name: "Custom Package 10% Tier (> ₹50,000)",
    isActive: false,
    priority: 2,
    applicablePackageType: "custom_only",
    minSubtotalMinorUnits: 5_000_000,
    maxSubtotalMinorUnits: null,
    thresholdOperator: "gt",
    calculationBasis: "entire_subtotal",
    minDistinctServices: 1,
    discountType: "percentage",
    discountValue: 10,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR"],
    applicableCountries: ["IN"],
    eligibleServiceCategories: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    studentEligibility: "all",
    allowCouponStacking: false,
    validFrom: null,
    validUntil: null,
  },
  {
    id: "custom_package_15pct_gt_75k",
    name: "Custom Package 15% Tier (> ₹75,000)",
    isActive: false,
    priority: 3,
    applicablePackageType: "custom_only",
    minSubtotalMinorUnits: 7_500_000,
    maxSubtotalMinorUnits: null,
    thresholdOperator: "gt",
    calculationBasis: "entire_subtotal",
    minDistinctServices: 1,
    discountType: "percentage",
    discountValue: 15,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR"],
    applicableCountries: ["IN"],
    eligibleServiceCategories: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    studentEligibility: "all",
    allowCouponStacking: false,
    validFrom: null,
    validUntil: null,
  },
  {
    id: "custom_package_20pct_gt_100k",
    name: "Custom Package 20% Tier (> ₹1,00,000)",
    isActive: false,
    priority: 4,
    applicablePackageType: "custom_only",
    minSubtotalMinorUnits: 10_000_000,
    maxSubtotalMinorUnits: null,
    thresholdOperator: "gt",
    calculationBasis: "entire_subtotal",
    minDistinctServices: 1,
    discountType: "percentage",
    discountValue: 20,
    maxDiscountCapMinorUnits: null,
    applicableCurrencies: ["INR"],
    applicableCountries: ["IN"],
    eligibleServiceCategories: [],
    includedServiceCodes: [],
    excludedServiceCodes: [],
    studentEligibility: "all",
    allowCouponStacking: false,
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

function formatThresholdAmount(currency: SupportedCurrency, minorUnits: number): string {
  const major = Math.round(minorUnits) / 100;
  if (currency === "INR") {
    return `₹${major.toLocaleString("en-IN", { maximumFractionDigits: Number.isInteger(major) ? 0 : 2 })}`;
  }
  return `${currency} ${major.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export async function evaluateBestAutomaticDiscount(params: {
  currency: SupportedCurrency;
  packageType?: "custom_only" | "predefined_only";
  billingCountryCode?: string | null;
  countryCode?: string | null;
  serviceCodes: string[];
  serviceCategories?: string[];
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
  nextMilestone: DiscountMilestoneProgress | null;
}> {
  const rules = await getDiscountRules();
  const nowMs = (params.now ?? new Date()).getTime();
  const billingCountry = (params.billingCountryCode || "").trim().toUpperCase();
  const targetCountry = (params.countryCode || "").trim().toUpperCase();
  const upperCodes = params.serviceCodes.map((c) => c.trim().toUpperCase());
  const lowerCategories = (params.serviceCategories || []).map((c) => c.trim().toLowerCase());
  const targetPackageType = params.packageType || "custom_only";

  let bestDiscountMinor = 0;
  let bestPercent = 0;
  let bestRule: AutomaticDiscountRule | null = null;
  const eligibleActiveRulesForMarket: AutomaticDiscountRule[] = [];

  for (const rule of rules) {
    if (!rule.isActive) continue;
    if (rule.validFrom && new Date(rule.validFrom).getTime() > nowMs) continue;
    if (rule.validUntil && new Date(rule.validUntil).getTime() < nowMs) continue;
    const pkgType = String(rule.applicablePackageType || "custom_only");
    if (pkgType !== "all" && pkgType !== "all_packages" && pkgType !== targetPackageType) {
      continue;
    }
    if (
      rule.applicableCurrencies.length > 0 &&
      !rule.applicableCurrencies.includes(params.currency)
    ) {
      continue;
    }
    if (
      rule.applicableCountries.length > 0 &&
      !(billingCountry && rule.applicableCountries.includes(billingCountry)) &&
      !(targetCountry && rule.applicableCountries.includes(targetCountry))
    ) {
      continue;
    }

    if (
      rule.eligibleServiceCategories &&
      rule.eligibleServiceCategories.length > 0 &&
      !lowerCategories.some((cat) =>
        rule.eligibleServiceCategories!.some((req) => req.trim().toLowerCase() === cat)
      )
    ) {
      continue;
    }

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

    eligibleActiveRulesForMarket.push(rule);

    if (upperCodes.length < (rule.minDistinctServices || 1)) continue;

    const minThresh = rule.minSubtotalMinorUnits || 0;
    const op = rule.thresholdOperator || "gt";
    const meetsMin =
      minThresh === 0
        ? params.subtotalMinorUnits > 0
        : op === "gt"
          ? params.subtotalMinorUnits > minThresh
          : params.subtotalMinorUnits >= minThresh;
    if (!meetsMin) continue;

    if (
      rule.maxSubtotalMinorUnits !== null &&
      rule.maxSubtotalMinorUnits !== undefined &&
      params.subtotalMinorUnits > rule.maxSubtotalMinorUnits
    ) {
      continue;
    }

    const basisAmount =
      rule.calculationBasis === "excess_over_threshold"
        ? Math.max(0, params.subtotalMinorUnits - minThresh)
        : params.subtotalMinorUnits;

    let candidateMinor =
      rule.discountType === "percentage"
        ? Math.round((basisAmount * rule.discountValue) / 100)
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

  // Compute progress indicator strictly from active rules for this billing market
  const sortedMarketRules = [...eligibleActiveRulesForMarket]
    .filter((r) => (r.minSubtotalMinorUnits || 0) > 0)
    .sort((a, b) => (a.minSubtotalMinorUnits || 0) - (b.minSubtotalMinorUnits || 0));

  let nextMilestone: DiscountMilestoneProgress | null = null;
  if (bestRule) {
    const nextHigher = sortedMarketRules.find(
      (r) =>
        r.id !== bestRule!.id &&
        (r.minSubtotalMinorUnits || 0) > (bestRule!.minSubtotalMinorUnits || 0)
    );
    const activeTarget = nextHigher || bestRule;
    const op = activeTarget.thresholdOperator || "gt";
    const requiredToReach =
      op === "gt"
        ? activeTarget.minSubtotalMinorUnits + 100
        : activeTarget.minSubtotalMinorUnits;
    const neededMinor = nextHigher
      ? Math.max(0, requiredToReach - params.subtotalMinorUnits)
      : 0;
    const pct =
      activeTarget.discountType === "percentage" ? activeTarget.discountValue : bestPercent;

    nextMilestone = {
      ruleId: activeTarget.id,
      ruleName: activeTarget.name,
      discountPercent: pct,
      discountType: activeTarget.discountType,
      discountValue: activeTarget.discountValue,
      thresholdMinorUnits: activeTarget.minSubtotalMinorUnits,
      thresholdOperator: op,
      currentEligibleSubtotalMinorUnits: params.subtotalMinorUnits,
      additionalAmountNeededMinorUnits: neededMinor,
      progressPercent: nextHigher
        ? Math.min(
            99,
            Math.max(
              5,
              Math.round((params.subtotalMinorUnits / Math.max(1, requiredToReach)) * 100)
            )
          )
        : 100,
      unlocked: true,
      message: nextHigher
        ? `Congratulations! You have unlocked your exclusive ${bestPercent}% package discount. Add ${formatThresholdAmount(params.currency, neededMinor)} more for ${pct}% off.`
        : `Congratulations! You have unlocked your exclusive ${bestPercent}% package discount.`,
    };
  } else if (sortedMarketRules.length > 0) {
    const firstTier = sortedMarketRules[0];
    const op = firstTier.thresholdOperator || "gt";
    // Compute exact rupee gap cleanly; for strict > threshold e.g. ₹30,000, if subtotal == ₹25,000 user needs ₹5,000 to cross, display exact additional amount needed to qualify (> 30,000 => at least 30,001 or user-friendly delta when exactly equal)
    const rawDiff = firstTier.minSubtotalMinorUnits - params.subtotalMinorUnits;
    const additionalNeededMinor =
      op === "gt"
        ? params.subtotalMinorUnits === firstTier.minSubtotalMinorUnits
          ? 100 // ₹1 more crosses strict greater than ₹30,000
          : Math.max(0, rawDiff)
        : Math.max(0, rawDiff);

    const pct =
      firstTier.discountType === "percentage" ? firstTier.discountValue : 0;

    nextMilestone = {
      ruleId: firstTier.id,
      ruleName: firstTier.name,
      discountPercent: pct,
      discountType: firstTier.discountType,
      discountValue: firstTier.discountValue,
      thresholdMinorUnits: firstTier.minSubtotalMinorUnits,
      thresholdOperator: op,
      currentEligibleSubtotalMinorUnits: params.subtotalMinorUnits,
      additionalAmountNeededMinorUnits: additionalNeededMinor,
      progressPercent: Math.min(
        99,
        Math.max(
          0,
          Math.round((params.subtotalMinorUnits / Math.max(1, firstTier.minSubtotalMinorUnits)) * 100)
        )
      ),
      unlocked: false,
      message:
        params.subtotalMinorUnits === firstTier.minSubtotalMinorUnits && op === "gt"
          ? `Add ₹1 more in eligible services (above ${formatThresholdAmount(params.currency, firstTier.minSubtotalMinorUnits)}) to unlock your exclusive ${pct}% package discount.`
          : `Add ${formatThresholdAmount(params.currency, additionalNeededMinor)} more in eligible services to unlock your exclusive ${pct}% package discount.`,
    };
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
    nextMilestone,
  };
}
