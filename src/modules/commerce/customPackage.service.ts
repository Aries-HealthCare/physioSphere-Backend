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
import { ServiceItemModel } from "../../database/models/serviceItem.model";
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
  calculateTaxSplit,
  evaluateServicePriceForStudent,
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
  currency: "INR" | "USD";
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
  const billingCtx = await resolveStudentBillingContext(params.studentUserId);

  const lineSnapshots: ICustomPackageItemSnapshot[] = [];
  let subtotalMinorUnits = 0;
  let lineTaxDetails: {
    netMinorUnits: number;
    taxRateBps: number;
    taxInclusive: boolean;
  }[] = [];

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
    if (normCountry && svc.countryCode && svc.countryCode !== normCountry) {
      throw BadRequestError(
        "COUNTRY_INCOMPATIBLE_SERVICE",
        `Service '${svc.name}' applies to ${svc.countryCode}, not selected country ${normCountry}.`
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
      forceCurrency: params.currency,
      quantity: qty,
    });

    const netLineMinor = Math.max(0, evaluated.lineOriginalMinorUnits - evaluated.lineDiscountMinorUnits);
    subtotalMinorUnits += netLineMinor;
    lineTaxDetails.push({
      netMinorUnits: netLineMinor,
      taxRateBps: evaluated.taxRateBps,
      taxInclusive: evaluated.taxInclusive,
    });

    lineSnapshots.push({
      serviceCode: svc.code,
      serviceName: svc.name,
      serviceVersion: svc.version || 1,
      category: svc.category,
      examCategory: svc.examCategory ?? null,
      quantity: qty,
      unitAmountMinorUnits:
        qty > 0 ? Math.round(netLineMinor / qty) : evaluated.promoUnitMinorUnits,
      taxRateBps: evaluated.taxRateBps,
      validityDays: svc.validityDays,
      deliveryDurationDays: svc.serviceDeliveryDurationDays || 30,
      validityModel: svc.validityModel || "fixed_period",
      validityStartTrigger: svc.validityStartTrigger || "confirmed_payment",
      usageLimit: svc.usageLimit ?? 1,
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
  const discountEval = await evaluateBestAutomaticDiscount({
    currency: params.currency,
    countryCode: normCountry,
    serviceCodes: requestedCodes,
    subtotalMinorUnits,
  });
  const bundleDiscountPercent = discountEval.discountPercent;
  const bundleDiscountMinorUnits = discountEval.discountMinorUnits;
  const discountedBase = Math.max(0, subtotalMinorUnits - bundleDiscountMinorUnits);
  const taxRatio = subtotalMinorUnits > 0 ? discountedBase / subtotalMinorUnits : 0;
  let taxMinorUnits = 0;
  let payableTotalMinorUnits = 0;
  for (const lt of lineTaxDetails) {
    const scaled = Math.round(lt.netMinorUnits * taxRatio);
    const split = calculateTaxSplit(scaled, lt.taxRateBps, lt.taxInclusive);
    taxMinorUnits += split.taxMinorUnits;
    payableTotalMinorUnits += split.totalMinorUnits;
  }
  const totalMinorUnits =
    lineTaxDetails.length > 0 ? payableTotalMinorUnits : discountedBase + taxMinorUnits;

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
    currency: params.currency,
    countryCode: normCountry,
    authorityCode: normAuth,
    items: lineSnapshots,
    subtotalMinorUnits,
    bundleDiscountPercent,
    bundleDiscountMinorUnits,
    appliedDiscountRule: discountEval.appliedRule,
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
  currency: "INR" | "USD";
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
    existing.currency = calc.currency;
    existing.items = calc.items;
    existing.subtotalMinorUnits = calc.subtotalMinorUnits;
    existing.bundleDiscountPercent = calc.bundleDiscountPercent;
    existing.bundleDiscountMinorUnits = calc.bundleDiscountMinorUnits;
    existing.taxMinorUnits = calc.taxMinorUnits;
    existing.totalMinorUnits = calc.totalMinorUnits;
    existing.dependencyPrompts = calc.dependencyPrompts;
    await existing.save();

    return {
      customPackage: existing.toObject(),
      predefinedComparison: calc.predefinedComparison,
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
    currency: calc.currency,
    items: calc.items,
    subtotalMinorUnits: calc.subtotalMinorUnits,
    bundleDiscountPercent: calc.bundleDiscountPercent,
    bundleDiscountMinorUnits: calc.bundleDiscountMinorUnits,
    taxMinorUnits: calc.taxMinorUnits,
    totalMinorUnits: calc.totalMinorUnits,
    dependencyPrompts: calc.dependencyPrompts,
    status: "draft",
  });

  return {
    customPackage: created.toObject(),
    predefinedComparison: calc.predefinedComparison,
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

  // Re-validate live server prices & prerequisites before checkout
  const calc = await calculateCustomPackagePricing({
    studentUserId: params.studentUserId,
    countryCode: pkg.countryCode,
    authorityCode: pkg.authorityCode,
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
