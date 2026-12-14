import mongoose from "mongoose";
import type { PortalFeatureKey } from "../../constants/personalisation";
import { recordAuditLog } from "../../database/models/auditLog.model";
import {
  CustomPackageModel,
  type ICustomPackageItemSnapshot,
  type IDependencyPrompt,
} from "../../database/models/customPackage.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { PackageItemModel } from "../../database/models/packageItem.model";
import { ServiceItemModel, type SupportedCurrency } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/appError";
import {
  createOrderForCustomPackage,
  nextSequence,
} from "../payments/payments.service";
import { evaluateBestAutomaticDiscount } from "./commerceConfig.service";
import {
  allocateProportionalDiscounts,
  calculateTaxSplit,
  evaluateServicePriceForStudent,
  findActiveCountryOverride,
  resolveStudentBillingContext,
} from "./pricingEngine.service";

export interface CustomPackageLineInput {
  serviceCode: string;
  quantity: number;
}

export async function calculateCustomPackagePricing(params: {
  studentUserId: string;
  countryCode?: string | null;
  authorityCode?: string | null;
  billingCountry?: string | null;
  currency?: SupportedCurrency;
  items: CustomPackageLineInput[];
}) {
  if (!params.items || params.items.length === 0) {
    throw BadRequestError(
      "EMPTY_CUSTOM_PACKAGE",
      "Select at least one service to build a custom package."
    );
  }

  // Deduplicate input lines by serviceCode (summing quantity cleanly)
  const qtyByCode = new Map<string, number>();
  for (const line of params.items) {
    const code = line.serviceCode.trim().toUpperCase();
    qtyByCode.set(code, (qtyByCode.get(code) ?? 0) + line.quantity);
  }

  const requestedCodes = Array.from(qtyByCode.keys());
  const services = await ServiceItemModel.find({
    code: { $in: requestedCodes },
    status: "published",
  }).lean();
  const svcMap = new Map(services.map((s) => [s.code, s]));

  const normCountry = params.countryCode ? params.countryCode.trim().toUpperCase() : null;
  const normAuth = params.authorityCode ? params.authorityCode.trim().toUpperCase() : null;
  const billingCtx = await resolveStudentBillingContext(
    params.studentUserId,
    params.billingCountry
  );

  // Determine authoritative billing currency: country override > INR (IN) > USD (default intl)
  let resolvedCurrency: SupportedCurrency = billingCtx.currency;
  for (const svc of services) {
    const ov = findActiveCountryOverride(svc.countryOverrides, billingCtx.billingCountryCode);
    if (ov) {
      resolvedCurrency = ov.currency;
      break;
    }
  }
  if (params.currency === "INR" && billingCtx.billingCountryCode !== "IN") {
    throw BadRequestError(
      "BILLING_COUNTRY_CURRENCY_MISMATCH",
      "Indian INR pricing applies strictly to students billed in India."
    );
  }
  if (params.currency && params.currency !== resolvedCurrency) {
    const allSupportRequested = services.every(
      (svc) =>
        Boolean(findActiveCountryOverride(svc.countryOverrides, billingCtx.billingCountryCode)) ||
        svc.prices.some((p) => p.currency === params.currency)
    );
    if (!allSupportRequested || (params.currency === "INR" && billingCtx.billingCountryCode !== "IN")) {
      throw BadRequestError(
        "CURRENCY_NOT_AUTHORISED",
        `Currency '${params.currency}' is not valid for billing country '${billingCtx.billingCountryCode}'.`
      );
    }
    // Enforce INR for IN unless override, USD for non-IN unless override
    if (billingCtx.billingCountryCode === "IN" && params.currency !== "INR") {
      throw BadRequestError(
        "CURRENCY_BILLING_COUNTRY_MISMATCH",
        "India-billed accounts use INR pricing unless a regional override is active."
      );
    }
    resolvedCurrency = params.currency;
  }

  const lineSnapshots: ICustomPackageItemSnapshot[] = [];
  let subtotalMinorUnits = 0;
  let standardSubtotalMinorUnits = 0;
  let totalIndividualPromoSavings = 0;

  interface TempLineEval {
    code: string;
    standardLineMinor: number;
    promoLineMinor: number;
    compatibility: string;
    taxRateBps: number;
    taxInclusive: boolean;
  }
  const lineEvals: TempLineEval[] = [];

  for (const code of requestedCodes) {
    const svc = svcMap.get(code);
    if (!svc) {
      throw NotFoundError(
        "SERVICE_NOT_AVAILABLE",
        `Service '${code}' does not exist or is not published.`
      );
    }
    if (svc.eligibleForCustomPackage === false) {
      throw BadRequestError(
        "SERVICE_NOT_CUSTOM_ELIGIBLE",
        `Service '${svc.name}' cannot be added to custom packages.`
      );
    }
    const allowedCountries = new Set(
      [
        ...(svc.applicableCountries || []),
        ...(svc.countryCode ? [svc.countryCode] : []),
      ].map((c) => c.trim().toUpperCase())
    );
    if (normCountry && allowedCountries.size > 0 && !allowedCountries.has(normCountry)) {
      throw BadRequestError(
        "COUNTRY_INCOMPATIBLE_SERVICE",
        `Service '${svc.name}' applies to ${Array.from(allowedCountries).join(", ")}, not selected country ${normCountry}.`
      );
    }
    if (normAuth && svc.authorityCode && svc.authorityCode !== normAuth) {
      throw BadRequestError(
        "AUTHORITY_INCOMPATIBLE_SERVICE",
        `Service '${svc.name}' applies to authority ${svc.authorityCode}, not ${normAuth}.`
      );
    }

    const qty = qtyByCode.get(code) ?? 1;
    const minQ = svc.minQuantity ?? 1;
    const maxQ = svc.maxQuantity ?? 10;
    if (qty < minQ || qty > maxQ) {
      throw BadRequestError(
        "QUANTITY_LIMIT_EXCEEDED",
        `Permitted quantity for '${svc.name}' is ${minQ} to ${maxQ} (received ${qty}).`
      );
    }

    const evaluated = await evaluateServicePriceForStudent({
      service: svc,
      studentContext: billingCtx,
      forceCurrency: resolvedCurrency,
      allowExplicitCurrencyOverride: true,
      quantity: qty,
    });

    const netLineMinor = Math.max(0, evaluated.lineOriginalMinorUnits - evaluated.lineDiscountMinorUnits);
    subtotalMinorUnits += netLineMinor;
    standardSubtotalMinorUnits += evaluated.lineOriginalMinorUnits;
    totalIndividualPromoSavings += evaluated.lineDiscountMinorUnits;

    lineEvals.push({
      code: svc.code,
      standardLineMinor: evaluated.lineOriginalMinorUnits,
      promoLineMinor: netLineMinor,
      compatibility: svc.promotionCompatibility || "best_discount",
      taxRateBps: evaluated.taxRateBps,
      taxInclusive: evaluated.taxInclusive,
    });

    let mockAccessSummary = "";
    const mt = svc.mockTestConfig;
    if (mt && mt.accessModel !== "none") {
      if (mt.accessModel === "specific_exams") {
        const count = mt.mappedExamCodes?.length || 0;
        const att = mt.attemptsPerExam || 1;
        mockAccessSummary = `${count} selected mock${count === 1 ? "" : "s"} × ${att} attempt${att === 1 ? "" : "s"} = ${count * att * qty} attempts`;
      } else if (mt.accessModel === "single_exam") {
        const att = mt.attemptsPerExam || 1;
        mockAccessSummary = `1 mock test × ${att} attempt${att === 1 ? "" : "s"}`;
      } else if (mt.accessModel === "flexible_credits") {
        mockAccessSummary = `${(mt.pooledCredits || svc.usageLimit || 1) * qty} flexible mock credits`;
      } else if (mt.accessModel === "full_library") {
        mockAccessSummary = mt.includeFuturePublishedExams
          ? "Complete exam library (auto-includes new releases)"
          : "Complete exam library snapshot";
      } else if (mt.accessModel === "subscription") {
        mockAccessSummary = mt.unlimitedAttempts
          ? `Unlimited attempts (${svc.validityDays}d)`
          : `${mt.pooledCredits || svc.usageLimit || 1} attempts (${svc.validityDays}d)`;
      }
    }

    lineSnapshots.push({
      serviceCode: svc.code,
      serviceName: svc.name,
      serviceVersion: svc.version || 1,
      category: svc.category,
      examCategory: svc.examCategory ?? null,
      quantity: qty,
      unitAmountMinorUnits:
        qty > 0 ? Math.round(netLineMinor / qty) : evaluated.promoUnitMinorUnits,
      originalUnitAmountMinorUnits: evaluated.originalUnitMinorUnits,
      allocatedPackageDiscountMinorUnits: 0,
      taxRateBps: evaluated.taxRateBps,
      validityDays: svc.validityDays,
      deliveryDurationDays: svc.serviceDeliveryDurationDays || 30,
      validityModel: svc.validityModel || "fixed_period",
      validityStartTrigger: svc.validityStartTrigger || "confirmed_payment",
      usageLimit: svc.usageLimit ?? 1,
      mockAccessSummary,
      portalFeatures: (svc.portalFeatures || []) as PortalFeatureKey[],
      deliveryWorkflowType: svc.deliveryWorkflowType || "general",
    });
  }

  // Enforce mutual exclusions
  for (const svc of services) {
    const conflicts = (svc.incompatibleServiceCodes || []).filter((c) =>
      qtyByCode.has(c.toUpperCase())
    );
    if (conflicts.length > 0) {
      throw BadRequestError(
        "INCOMPATIBLE_SERVICES",
        `Service '${svc.name}' cannot be combined with ${conflicts.join(", ")}.`
      );
    }
  }

  // Check prerequisites without auto-inserting paid services
  const activeOwnedEntitlements = await EntitlementModel.find({
    studentUserId: params.studentUserId,
    status: { $in: ["active", "pending_activation"] },
    serviceCode: { $ne: null },
  })
    .select("serviceCode")
    .lean();
  const ownedCodes = new Set(
    activeOwnedEntitlements.map((e) => String(e.serviceCode).toUpperCase())
  );

  const missingPrereqCodes = new Set<string>();
  const prereqPairs: { svcName: string; svcCode: string; reqCode: string }[] = [];
  for (const svc of services) {
    for (const reqCodeRaw of svc.prerequisites || []) {
      const reqCode = reqCodeRaw.trim().toUpperCase();
      if (!reqCode) continue;
      if (!qtyByCode.has(reqCode) && !ownedCodes.has(reqCode)) {
        missingPrereqCodes.add(reqCode);
        prereqPairs.push({ svcName: svc.name, svcCode: svc.code, reqCode });
      }
    }
  }

  const dependencyPrompts: IDependencyPrompt[] = [];
  if (missingPrereqCodes.size > 0) {
    const prereqDocs = await ServiceItemModel.find({
      code: { $in: Array.from(missingPrereqCodes) },
    })
      .select("code name")
      .lean();
    const prereqNameMap = new Map(prereqDocs.map((d) => [d.code, d.name]));
    for (const pair of prereqPairs) {
      const reqName = prereqNameMap.get(pair.reqCode) || pair.reqCode;
      dependencyPrompts.push({
        serviceCode: pair.svcCode,
        missingPrerequisiteCode: pair.reqCode,
        missingPrerequisiteName: reqName,
        message: `'${pair.svcName}' recommends prerequisite '${reqName}' (${pair.reqCode}). Review before adding to your package.`,
      });
    }
  }

  // Administrator-configurable automatic threshold & bundle discount engine
  const eligibleCategories = Array.from(new Set(services.map((s) => s.category)));
  const nonExcludedSubtotal = lineEvals.reduce(
    (sum, le) => (le.compatibility === "exclusive" ? sum : sum + le.promoLineMinor),
    0
  );

  const discountEval = await evaluateBestAutomaticDiscount({
    currency: resolvedCurrency,
    packageType: "custom_only",
    billingCountryCode: billingCtx.billingCountryCode,
    countryCode: normCountry,
    serviceCodes: requestedCodes,
    serviceCategories: eligibleCategories,
    subtotalMinorUnits: nonExcludedSubtotal,
  });

  // Prevent unintended double discounts unless stacking is explicitly permitted
  let bundleDiscountPercent = discountEval.discountPercent;
  let bundleDiscountMinorUnits = discountEval.discountMinorUnits;
  let effectiveLineSubtotals = lineEvals.map((le) => le.promoLineMinor);
  let effectiveSubtotalMinor = subtotalMinorUnits;
  let promotionCompatibilityNote: string | null = null;

  if (totalIndividualPromoSavings > 0 && bundleDiscountMinorUnits > 0) {
    const anyStackable =
      Boolean(discountEval.appliedRule?.allowCouponStacking) ||
      lineEvals.some((le) => le.compatibility === "stack_if_allowed");

    if (!anyStackable) {
      // Compare best overall outcome: keeping individual promos on promo lines (+ package discount only on non-promo lines)
      // vs applying package discount on standard subtotal
      const nonPromoStandardTotal = lineEvals.reduce(
        (s, le) => (le.promoLineMinor === le.standardLineMinor && le.compatibility !== "exclusive" ? s + le.standardLineMinor : s),
        0
      );
      const promoLineSavingsPlusPartialPkg = totalIndividualPromoSavings + Math.round((nonPromoStandardTotal * bundleDiscountPercent) / 100);
      const fullStandardPkgEval = await evaluateBestAutomaticDiscount({
        currency: resolvedCurrency,
        packageType: "custom_only",
        billingCountryCode: billingCtx.billingCountryCode,
        countryCode: normCountry,
        serviceCodes: requestedCodes,
        serviceCategories: eligibleCategories,
        subtotalMinorUnits: standardSubtotalMinorUnits,
      });

      if (fullStandardPkgEval.discountMinorUnits > promoLineSavingsPlusPartialPkg) {
        // Switch promo lines back to standard price so full package tier applies cleanly without double-discounting
        effectiveSubtotalMinor = standardSubtotalMinorUnits;
        effectiveLineSubtotals = lineEvals.map((le) => le.standardLineMinor);
        bundleDiscountPercent = fullStandardPkgEval.discountPercent;
        bundleDiscountMinorUnits = fullStandardPkgEval.discountMinorUnits;
        lineSnapshots.forEach((snap, idx) => {
          snap.unitAmountMinorUnits = lineEvals[idx].standardLineMinor / Math.max(1, snap.quantity);
        });
        promotionCompatibilityNote =
          "Best-discount policy applied the automatic package tier on standard prices rather than stacking individual promos.";
      } else {
        // Keep individual promo; exclude promo lines from package discount allocation
        effectiveLineSubtotals = lineEvals.map((le) =>
          le.promoLineMinor < le.standardLineMinor ? 0 : le.promoLineMinor
        );
        const nonPromoSum = effectiveLineSubtotals.reduce((a, b) => a + b, 0);
        const nonPromoEval = await evaluateBestAutomaticDiscount({
          currency: resolvedCurrency,
          packageType: "custom_only",
          billingCountryCode: billingCtx.billingCountryCode,
          countryCode: normCountry,
          serviceCodes: requestedCodes,
          serviceCategories: eligibleCategories,
          subtotalMinorUnits: nonPromoSum,
        });
        bundleDiscountPercent = nonPromoEval.discountPercent;
        bundleDiscountMinorUnits = nonPromoEval.discountMinorUnits;
        promotionCompatibilityNote =
          "Individual promotional offer preserved; package threshold discounts apply non-combinably to non-promotional items.";
      }
    }
  }

  const lineAllocations = allocateProportionalDiscounts(
    effectiveLineSubtotals.map((amt, idx) =>
      lineEvals[idx].compatibility === "exclusive" ? 0 : amt
    ),
    bundleDiscountMinorUnits
  );
  lineSnapshots.forEach((snap, idx) => {
    snap.allocatedPackageDiscountMinorUnits = lineAllocations[idx] ?? 0;
  });

  let taxMinorUnits = 0;
  let payableTotalMinorUnits = 0;
  for (let i = 0; i < lineEvals.length; i += 1) {
    const le = lineEvals[i];
    const lineBaseBeforeDiscount =
      effectiveSubtotalMinor === standardSubtotalMinorUnits
        ? le.standardLineMinor
        : le.promoLineMinor;
    const netAfterPkg = Math.max(0, lineBaseBeforeDiscount - (lineAllocations[i] ?? 0));
    const split = calculateTaxSplit(netAfterPkg, le.taxRateBps, le.taxInclusive);
    taxMinorUnits += split.taxMinorUnits;
    payableTotalMinorUnits += split.totalMinorUnits;
  }
  const discountedBase = Math.max(0, effectiveSubtotalMinor - bundleDiscountMinorUnits);
  const totalMinorUnits =
    lineEvals.length > 0 ? payableTotalMinorUnits : discountedBase + taxMinorUnits;

  const COUNTRY_ALLOWED_EXAMS: Record<string, string[]> = {
    CA: ["CPTE_WRITTEN", "CPTE", "MULTI"],
    AU: ["APC_WRITTEN", "APC", "MULTI"],
    US: ["NPTE", "MULTI"],
    AE: ["DHA", "DOH", "MOHAP", "MULTI"],
    UK: ["HCPC", "MULTI"],
    IE: ["CORU", "MULTI"],
  };
  const allowedExams = normCountry ? COUNTRY_ALLOWED_EXAMS[normCountry] : null;

  // Comparison predefined packages for the selected country/authority
  const predefinedComparison = await PackageItemModel.find({
    status: "published",
    isFreeDiagnostic: false,
    ...(normCountry
      ? {
          $and: [
            { $or: [{ countryCode: normCountry }, { countryCode: null }] },
            ...(allowedExams
              ? [{ $or: [{ examCategory: { $in: allowedExams } }, { examCategory: null }] }]
              : []),
          ],
        }
      : {}),
  })
    .select("code name tier examCategory validityDays prices mockCredits deliverables includedServiceCodes")
    .sort({ displayPriority: 1 })
    .limit(6)
    .lean();

  return {
    billingCountry: billingCtx.billingCountryCode,
    currency: resolvedCurrency,
    countryCode: normCountry,
    authorityCode: normAuth,
    items: lineSnapshots,
    subtotalMinorUnits: effectiveSubtotalMinor,
    bundleDiscountPercent,
    bundleDiscountMinorUnits,
    appliedDiscountRule: discountEval.appliedRule,
    nextMilestone: discountEval.nextMilestone,
    promotionCompatibilityNote,
    alreadyOwnedServiceCodes: Array.from(ownedCodes),
    taxMinorUnits,
    totalMinorUnits,
    dependencyPrompts,
    predefinedComparison,
  };
}

export async function createOrUpdateCustomDraft(params: {
  studentUserId: string;
  packageCode?: string;
  name: string;
  countryCode?: string | null;
  authorityCode?: string | null;
  billingCountry?: string | null;
  currency?: SupportedCurrency;
  items: CustomPackageLineInput[];
}) {
  const profile = await StudentProfileModel.findOne({
    userId: params.studentUserId,
  })
    .select("studentId")
    .lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const calc = await calculateCustomPackagePricing({
    studentUserId: params.studentUserId,
    countryCode: params.countryCode,
    authorityCode: params.authorityCode,
    currency: params.currency,
    items: params.items,
  });

  if (params.packageCode) {
    const existing = await CustomPackageModel.findOne({
      packageCode: params.packageCode.trim().toUpperCase(),
    });
    if (!existing) {
      throw NotFoundError("CUSTOM_PACKAGE_NOT_FOUND", "Custom package draft not found.");
    }
    if (String(existing.studentUserId) !== params.studentUserId) {
      throw ForbiddenError("CUSTOM_PACKAGE_ACCESS_DENIED", "You can only edit your own drafts.");
    }
    if (existing.status !== "draft") {
      throw ConflictError(
        "CUSTOM_PACKAGE_LOCKED",
        `Custom package '${existing.packageCode}' is in status '${existing.status}' and can no longer be edited.`
      );
    }

    existing.name = params.name.trim();
    existing.countryCode = calc.countryCode;
    existing.authorityCode = calc.authorityCode;
    existing.billingCountry = calc.billingCountry;
    existing.currency = calc.currency;
    existing.items = calc.items;
    existing.subtotalMinorUnits = calc.subtotalMinorUnits;
    existing.bundleDiscountPercent = calc.bundleDiscountPercent;
    existing.bundleDiscountMinorUnits = calc.bundleDiscountMinorUnits;
    existing.appliedDiscountRuleId = calc.appliedDiscountRule?.id ?? null;
    existing.appliedDiscountRuleName = calc.appliedDiscountRule?.name ?? null;
    existing.promotionCompatibilityNote = calc.promotionCompatibilityNote;
    existing.taxMinorUnits = calc.taxMinorUnits;
    existing.totalMinorUnits = calc.totalMinorUnits;
    existing.dependencyPrompts = calc.dependencyPrompts;
    await existing.save();

    return {
      customPackage: existing.toObject(),
      predefinedComparison: calc.predefinedComparison,
      nextMilestone: calc.nextMilestone,
    };
  }

  const packageCode = await nextSequence("CPKG");
  const created = await CustomPackageModel.create({
    packageCode,
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    name: params.name.trim(),
    countryCode: calc.countryCode,
    authorityCode: calc.authorityCode,
    billingCountry: calc.billingCountry,
    currency: calc.currency,
    items: calc.items,
    subtotalMinorUnits: calc.subtotalMinorUnits,
    bundleDiscountPercent: calc.bundleDiscountPercent,
    bundleDiscountMinorUnits: calc.bundleDiscountMinorUnits,
    appliedDiscountRuleId: calc.appliedDiscountRule?.id ?? null,
    appliedDiscountRuleName: calc.appliedDiscountRule?.name ?? null,
    promotionCompatibilityNote: calc.promotionCompatibilityNote,
    taxMinorUnits: calc.taxMinorUnits,
    totalMinorUnits: calc.totalMinorUnits,
    dependencyPrompts: calc.dependencyPrompts,
    status: "draft",
  });

  return {
    customPackage: created.toObject(),
    predefinedComparison: calc.predefinedComparison,
    nextMilestone: calc.nextMilestone,
  };
}

export async function createAdminCustomQuoteForStudent(params: {
  actorUserId: string;
  studentUserId: string;
  name: string;
  countryCode?: string | null;
  authorityCode?: string | null;
  items: CustomPackageLineInput[];
  adminNotes?: string;
  expiresInDays?: number;
  requestId?: string;
}) {
  const profile = await StudentProfileModel.findOne({
    userId: params.studentUserId,
  })
    .select("studentId billingCountry residentialCountry targetCountryCode targetAuthorityCode")
    .lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const calc = await calculateCustomPackagePricing({
    studentUserId: params.studentUserId,
    countryCode: params.countryCode ?? profile.targetCountryCode,
    authorityCode: params.authorityCode ?? profile.targetAuthorityCode,
    items: params.items,
  });

  const packageCode = await nextSequence("QUOT");
  const quoteExpiresAt = new Date(Date.now() + (params.expiresInDays || 14) * 86_400_000);

  const created = await CustomPackageModel.create({
    packageCode,
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    name: params.name.trim(),
    countryCode: calc.countryCode,
    authorityCode: calc.authorityCode,
    billingCountry: calc.billingCountry,
    currency: calc.currency,
    items: calc.items,
    subtotalMinorUnits: calc.subtotalMinorUnits,
    bundleDiscountPercent: calc.bundleDiscountPercent,
    bundleDiscountMinorUnits: calc.bundleDiscountMinorUnits,
    appliedDiscountRuleId: calc.appliedDiscountRule?.id ?? null,
    appliedDiscountRuleName: calc.appliedDiscountRule?.name ?? null,
    promotionCompatibilityNote: calc.promotionCompatibilityNote,
    taxMinorUnits: calc.taxMinorUnits,
    totalMinorUnits: calc.totalMinorUnits,
    dependencyPrompts: calc.dependencyPrompts,
    status: "quoted",
    createdByAdminUserId: new mongoose.Types.ObjectId(params.actorUserId),
    assignedEmployeeId: new mongoose.Types.ObjectId(params.actorUserId),
    quoteExpiresAt,
    adminNotes: params.adminNotes || "Admin personalised quotation awaiting student review.",
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "CUSTOM_PACKAGE_QUOTED_FOR_STUDENT",
    resourceType: "custom_package",
    resourceId: packageCode,
    requestId: params.requestId,
    metadata: {
      studentId: profile.studentId,
      totalMinorUnits: calc.totalMinorUnits,
      currency: calc.currency,
    },
  });

  return {
    customPackage: created.toObject(),
    nextMilestone: calc.nextMilestone,
  };
}

export async function checkoutCustomPackageDraft(params: {
  studentUserId: string;
  packageCode: string;
  acknowledgeDependencies?: boolean;
  couponCode?: string;
  idempotencyKey?: string;
  requestId?: string;
}) {
  const pkg = await CustomPackageModel.findOne({
    packageCode: params.packageCode.trim().toUpperCase(),
  });
  if (!pkg) {
    throw NotFoundError("CUSTOM_PACKAGE_NOT_FOUND", "Custom package draft not found.");
  }
  if (String(pkg.studentUserId) !== params.studentUserId) {
    throw ForbiddenError("CUSTOM_PACKAGE_ACCESS_DENIED", "You can only checkout your own custom packages.");
  }
  if (pkg.status === "purchased") {
    throw ConflictError("CUSTOM_PACKAGE_ALREADY_PURCHASED", "This custom package is already purchased.");
  }
  if (pkg.status === "quoted" && pkg.quoteExpiresAt && pkg.quoteExpiresAt.getTime() < Date.now()) {
    throw BadRequestError("QUOTE_EXPIRED", "This personalised quotation has expired.");
  }

  // Re-validate live server prices & prerequisites before checkout
  const calc = await calculateCustomPackagePricing({
    studentUserId: params.studentUserId,
    countryCode: pkg.countryCode,
    authorityCode: pkg.authorityCode,
    billingCountry: pkg.billingCountry,
    currency: pkg.currency,
    items: pkg.items.map((i) => ({ serviceCode: i.serviceCode, quantity: i.quantity })),
  });

  if (calc.dependencyPrompts.length > 0 && !params.acknowledgeDependencies) {
    throw BadRequestError(
      "DEPENDENCY_CONFIRMATION_REQUIRED",
      calc.dependencyPrompts[0].message
    );
  }

  pkg.items = calc.items;
  pkg.subtotalMinorUnits = calc.subtotalMinorUnits;
  pkg.bundleDiscountPercent = calc.bundleDiscountPercent;
  pkg.bundleDiscountMinorUnits = calc.bundleDiscountMinorUnits;
  pkg.taxMinorUnits = calc.taxMinorUnits;
  pkg.totalMinorUnits = calc.totalMinorUnits;
  pkg.dependencyPrompts = calc.dependencyPrompts;
  await pkg.save();

  const checkoutRes = await createOrderForCustomPackage({
    studentUserId: params.studentUserId,
    customPackageId: String(pkg._id),
    couponCode: params.couponCode,
    idempotencyKey: params.idempotencyKey,
  });

  pkg.status = checkoutRes.order.status === "paid" ? "purchased" : "checkout_pending";
  pkg.orderId = new mongoose.Types.ObjectId(String(checkoutRes.order._id));
  pkg.orderNumber = checkoutRes.order.orderNumber;
  await pkg.save();

  await recordAuditLog({
    actorUserId: params.studentUserId,
    actorAccountType: "student",
    action: "CUSTOM_PACKAGE_CHECKOUT_CREATED",
    resourceType: "custom_package",
    resourceId: pkg.packageCode,
    requestId: params.requestId,
    metadata: {
      orderNumber: checkoutRes.order.orderNumber,
      totalMinorUnits: checkoutRes.order.totalMinorUnits,
    },
  });

  return {
    customPackage: pkg.toObject(),
    ...checkoutRes,
  };
}
