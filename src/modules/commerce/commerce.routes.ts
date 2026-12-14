import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  DELIVERY_WORKFLOW_TYPES,
  PORTAL_FEATURE_KEYS,
  STUDENT_GOALS,
  VALIDITY_MODELS,
  VALIDITY_START_TRIGGERS,
} from "../../constants/personalisation";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CouponModel } from "../../database/models/coupon.model";
import {
  EXAM_CATEGORIES,
  PackageItemModel,
} from "../../database/models/packageItem.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import {
  evaluateServicePriceForStudent,
  resolveStudentBillingContext,
  syncServicePromotionCoupon,
} from "./pricingEngine.service";
import {
  getDiscountRules,
  getPromotions,
  saveDiscountRules,
  savePromotions,
} from "./commerceConfig.service";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, ConflictError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const priceEntrySchema = z.object({
  currency: z.enum(["INR", "USD"]),
  amountMinorUnits: z.coerce.number().int().min(0),
  taxRateBps: z.coerce.number().int().min(0).max(5000).default(1800),
  taxInclusive: z.boolean().default(false),
  promoAmountMinorUnits: z.coerce.number().int().min(0).nullable().optional(),
  discountType: z.enum(["fixed", "percentage"]).nullable().optional(),
  discountValue: z.coerce.number().min(0).nullable().optional(),
});

const countryOverrideSchema = z.object({
  countryCode: z.string().trim().min(2).max(6),
  currency: z.enum(["INR", "USD"]),
  amountMinorUnits: z.coerce.number().int().min(0),
  promoAmountMinorUnits: z.coerce.number().int().min(0).nullable().optional(),
  taxRateBps: z.coerce.number().int().min(0).max(5000).default(0),
  taxInclusive: z.boolean().default(true),
});

const consultationConfigSchema = z.object({
  sessionDurationMinutes: z.coerce.number().int().min(15).max(240).default(30),
  sessionsCount: z.coerce.number().int().min(1).max(100).default(1),
  platform: z.enum(["google_meet", "zoom", "in_person", "other"]).default("google_meet"),
  creditConsumptionPolicy: z
    .enum(["on_booking", "on_completion", "on_completion_or_no_show"])
    .default("on_completion_or_no_show"),
});

const promotionalOfferSchema = z.object({
  enabled: z.boolean().default(false),
  linkedCouponCode: z.string().trim().max(40).nullable().optional(),
  applicationMode: z.enum(["automatic", "manual"]).default("automatic"),
  audience: z
    .enum(["all", "new_registered", "existing_students", "segments"])
    .default("all"),
  segmentTags: z.array(z.string().trim().min(1)).default([]),
  requireEmailVerified: z.boolean().default(true),
  firstPurchaseOnly: z.boolean().default(false),
  registrationWindowDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  maxRedemptionsPerStudent: z.coerce.number().int().min(1).max(100).default(1),
  applicableCurrencies: z.array(z.enum(["INR", "USD"])).min(1).default(["INR"]),
  allowStacking: z.boolean().default(false),
  restoreOnRefund: z.boolean().default(false),
  badgeLabel: z.string().trim().max(80).optional(),
  headline: z.string().trim().max(180).optional(),
});

const includedServiceSchema = z.object({
  serviceCode: z.string().trim().min(2).max(60),
  quantity: z.coerce.number().int().min(1).max(20).default(1),
  validityDaysOverride: z.coerce.number().int().min(1).max(730).optional().nullable(),
});

const createServiceSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  countryCode: z.string().trim().max(5).optional().nullable(),
  authorityCode: z.string().trim().max(20).optional().nullable(),
  examCategory: z.string().trim().max(30).optional().nullable(),
  applicableGoals: z.array(z.enum(STUDENT_GOALS)).default([]),
  description: z.string().trim().min(5).max(2000),
  deliverables: z.array(z.string().trim().min(1)).default([]),
  exclusions: z.array(z.string().trim().min(1)).default([]),
  validityDays: z.coerce.number().int().min(1).max(730).default(90),
  validityModel: z.enum(VALIDITY_MODELS).default("fixed_period"),
  validityStartTrigger: z.enum(VALIDITY_START_TRIGGERS).default("confirmed_payment"),
  serviceDeliveryDurationDays: z.coerce.number().int().min(1).max(365).default(30),
  usageLimit: z.coerce.number().int().min(0).max(500).default(1),
  minQuantity: z.coerce.number().int().min(1).max(20).default(1),
  maxQuantity: z.coerce.number().int().min(1).max(20).default(5),
  allowRenewal: z.boolean().default(true),
  allowExtension: z.boolean().default(true),
  eligibleForIndividualPurchase: z.boolean().default(true),
  eligibleForCustomPackage: z.boolean().default(true),
  eligibleForPredefinedPackage: z.boolean().default(true),
  prerequisites: z.array(z.string().trim().min(2)).default([]),
  incompatibleServiceCodes: z.array(z.string().trim().min(2)).default([]),
  requiredDocuments: z.array(z.string().trim().min(2)).default([]),
  portalFeatures: z.array(z.enum(PORTAL_FEATURE_KEYS)).default([]),
  deliveryWorkflowType: z.enum(DELIVERY_WORKFLOW_TYPES).default("general"),
  refundPolicy: z
    .string()
    .trim()
    .max(1000)
    .default("Refund subject to PhysioSphere refund policy prior to service delivery."),
  cancellationPolicy: z
    .string()
    .trim()
    .max(1000)
    .default("Cancellable before service initiation."),
  assignedDepartment: z.string().trim().max(80).default("Licensing"),
  completionCriteria: z
    .string()
    .trim()
    .max(1000)
    .default("Service deliverables completed and signed off."),
  prices: z.array(priceEntrySchema).min(1),
  countryOverrides: z.array(countryOverrideSchema).default([]),
  consultationConfig: consultationConfigSchema.nullable().optional(),
  promotionalOffer: promotionalOfferSchema.nullable().optional(),
});

const updateServiceSchema = createServiceSchema.omit({ code: true }).partial().extend({
  versionNote: z.string().trim().max(240).optional(),
});

const updateServiceStatusSchema = z.object({
  status: z.enum(["draft", "published", "inactive", "archived"]),
});

const createPackageSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  tier: z.enum(["Diagnostic", "Essential", "Advanced", "Professional", "Elite", "Custom"]),
  examCategory: z.enum([...EXAM_CATEGORIES, "MULTI"]).nullable().optional(),
  countryCode: z.string().trim().max(5).optional().nullable(),
  authorityCode: z.string().trim().max(20).optional().nullable(),
  targetGoals: z.array(z.enum(STUDENT_GOALS)).default([]),
  mockCredits: z.coerce.number().int().min(0).default(0),
  validityDays: z.coerce.number().int().min(1).max(730),
  prices: z.array(priceEntrySchema).min(1),
  includedServiceCodes: z.array(z.string()).default([]),
  includedServices: z.array(includedServiceSchema).default([]),
  deliverables: z.array(z.string()).default([]),
  exclusions: z.array(z.string()).default([]),
  discountPercent: z.coerce.number().min(0).max(80).default(0),
  allowInstallments: z.boolean().default(false),
  upgradeEligible: z.boolean().default(true),
  renewalEligible: z.boolean().default(true),
  refundPolicy: z.string().trim().max(1000).optional(),
  displayPriority: z.coerce.number().int().min(1).max(9999).default(100),
  portalFeatures: z.array(z.enum(PORTAL_FEATURE_KEYS)).default([]),
  isFreeDiagnostic: z.boolean().default(false),
});

const updatePackageSchema = createPackageSchema
  .omit({ code: true, isFreeDiagnostic: true })
  .partial()
  .extend({
    clinicallyVerified: z.boolean().optional(),
    status: z.enum(["draft", "published", "archived"]).optional(),
  });

const createCouponSchema = z.object({
  code: z.string().trim().min(3).max(40),
  discountType: z.enum(["percentage", "flat_minor_units"]),
  discountValue: z.coerce.number().int().min(1),
  currency: z.enum(["INR", "USD", "ALL"]).default("ALL"),
  serviceCodes: z.array(z.string().trim()).default([]),
  applicationMode: z.enum(["manual", "automatic"]).default("manual"),
  audience: z
    .enum(["all", "new_registered", "existing_students", "segments"])
    .default("all"),
  requireEmailVerified: z.boolean().default(false),
  firstPurchaseOnly: z.boolean().default(false),
  registrationWindowDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
  maxRedemptions: z.coerce.number().int().min(1).default(1000),
  maxRedemptionsPerStudent: z.coerce.number().int().min(1).max(100).default(1),
  allowStacking: z.boolean().default(true),
  restoreOnRefund: z.boolean().default(false),
  validUntil: z.string().datetime().nullable().optional(),
});

export const packagesRouter = Router();
export const servicesRouter = Router();
export const couponsRouter = Router();

async function validatePackageIncludedServices(
  includedServices: { serviceCode: string; quantity: number; validityDaysOverride?: number | null }[]
) {
  if (!includedServices || includedServices.length === 0) return [];
  const normalized = includedServices.map((s) => ({
    serviceCode: s.serviceCode.trim().toUpperCase(),
    quantity: s.quantity,
    validityDaysOverride: s.validityDaysOverride ?? null,
  }));
  const codes = normalized.map((s) => s.serviceCode);
  const found = await ServiceItemModel.find({ code: { $in: codes } }).lean();
  const byCode = new Map(found.map((s) => [s.code, s]));

  for (const item of normalized) {
    const svc = byCode.get(item.serviceCode);
    if (!svc) {
      throw NotFoundError(
        "SERVICE_NOT_FOUND",
        `Included service '${item.serviceCode}' does not exist in Master Service Catalogue.`
      );
    }
    if (svc.status === "archived" || svc.status === "inactive") {
      throw BadRequestError(
        "SERVICE_NOT_ELIGIBLE",
        `Included service '${item.serviceCode}' is ${svc.status}.`
      );
    }
    if (svc.eligibleForPredefinedPackage === false) {
      throw BadRequestError(
        "SERVICE_NOT_PACKAGE_ELIGIBLE",
        `Service '${item.serviceCode}' is not marked eligible for predefined packages.`
      );
    }
  }
  return found;
}

/* ===========================
 * PREDEFINED PACKAGES ROUTES
 * =========================== */

packagesRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeDrafts =
      req.query.includeDrafts === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "pricing:read"));

    const filter: Record<string, unknown> = includeDrafts ? {} : { status: "published" };
    if (typeof req.query.examCategory === "string" && req.query.examCategory) {
      filter.examCategory = req.query.examCategory.toUpperCase();
    }
    if (typeof req.query.countryCode === "string" && req.query.countryCode) {
      filter.$or = [{ countryCode: req.query.countryCode.toUpperCase() }, { countryCode: null }];
    }
    if (typeof req.query.authorityCode === "string" && req.query.authorityCode) {
      filter.authorityCode = { $in: [req.query.authorityCode.toUpperCase(), null] };
    }
    if (typeof req.query.goal === "string" && req.query.goal) {
      filter.targetGoals = req.query.goal;
    }

    const packages = await PackageItemModel.find(filter)
      .sort({ displayPriority: 1, examCategory: 1, mockCredits: 1 })
      .lean();
    sendSuccess(req, res, { packages }, 200);
  } catch (err) {
    next(err);
  }
});

packagesRouter.get(
  "/admin/all",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const packages = await PackageItemModel.find()
        .sort({ displayPriority: 1, examCategory: 1, mockCredits: 1 })
        .lean();
      sendSuccess(req, res, { packages }, 200);
    } catch (err) {
      next(err);
    }
  }
);

packagesRouter.post(
  "/",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: createPackageSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createPackageSchema>;
      const code = body.code.toUpperCase();
      const exists = await PackageItemModel.exists({ code });
      if (exists) {
        next(ConflictError("PACKAGE_CODE_EXISTS", `Package code '${code}' already exists.`));
        return;
      }

      const resolvedServices = await validatePackageIncludedServices(body.includedServices);
      const derivedServiceCodes =
        body.includedServices.length > 0
          ? body.includedServices.map((s) => s.serviceCode.toUpperCase())
          : body.includedServiceCodes.map((c) => c.toUpperCase());
      const derivedFeatures =
        body.portalFeatures.length > 0
          ? body.portalFeatures
          : Array.from(new Set(resolvedServices.flatMap((s) => s.portalFeatures || [])));

      const created = await PackageItemModel.create({
        ...body,
        code,
        countryCode: body.countryCode ? body.countryCode.toUpperCase() : null,
        authorityCode: body.authorityCode ? body.authorityCode.toUpperCase() : null,
        examCategory: body.examCategory ?? "MULTI",
        includedServiceCodes: derivedServiceCodes,
        includedServices: body.includedServices.map((s) => ({
          serviceCode: s.serviceCode.toUpperCase(),
          quantity: s.quantity,
          validityDaysOverride: s.validityDaysOverride ?? null,
        })),
        portalFeatures: derivedFeatures,
        status: "draft",
        clinicallyVerified: false,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "PACKAGE_CREATED",
        resourceType: "package",
        resourceId: created.code,
        requestId: req.requestId,
        metadata: { includedServiceCount: created.includedServices.length },
      });

      sendSuccess(req, res, { package: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

packagesRouter.patch(
  "/:code",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: updatePackageSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pkg = await PackageItemModel.findOne({
        code: String(req.params.code).toUpperCase(),
      });
      if (!pkg) {
        next(NotFoundError("PACKAGE_NOT_FOUND", "Package not found."));
        return;
      }

      const body = req.body as z.infer<typeof updatePackageSchema>;
      if (body.includedServices && body.includedServices.length > 0) {
        const resolved = await validatePackageIncludedServices(body.includedServices);
        pkg.includedServiceCodes = body.includedServices.map((s) => s.serviceCode.toUpperCase());
        if (!body.portalFeatures || body.portalFeatures.length === 0) {
          pkg.portalFeatures = Array.from(new Set(resolved.flatMap((s) => s.portalFeatures || [])));
        }
      }

      const nextVerified =
        body.clinicallyVerified !== undefined ? body.clinicallyVerified : pkg.clinicallyVerified;
      const nextMockCredits = body.mockCredits !== undefined ? body.mockCredits : pkg.mockCredits;

      if (body.status === "published" && nextMockCredits > 0 && !nextVerified && !pkg.isFreeDiagnostic) {
        next(
          BadRequestError(
            "CLINICAL_VERIFICATION_REQUIRED",
            "Paid mock packages containing exam credits must be clinically verified before publishing."
          )
        );
        return;
      }

      Object.assign(pkg, body);
      await pkg.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "PACKAGE_UPDATED",
        resourceType: "package",
        resourceId: pkg.code,
        requestId: req.requestId,
        metadata: body,
      });

      sendSuccess(req, res, { package: pkg.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

/* ==============================
 * MASTER SERVICE CATALOGUE ROUTES
 * ============================== */

servicesRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeDrafts =
      req.query.includeDrafts === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "pricing:read"));

    const filter: Record<string, unknown> = includeDrafts ? {} : { status: "published" };

    if (typeof req.query.countryCode === "string" && req.query.countryCode.trim()) {
      filter.$or = [{ countryCode: req.query.countryCode.trim().toUpperCase() }, { countryCode: null }];
    }
    if (typeof req.query.authorityCode === "string" && req.query.authorityCode.trim()) {
      filter.authorityCode = { $in: [req.query.authorityCode.trim().toUpperCase(), null] };
    }
    if (typeof req.query.goal === "string" && req.query.goal.trim()) {
      filter.applicableGoals = req.query.goal.trim();
    }
    if (typeof req.query.category === "string" && req.query.category.trim()) {
      filter.category = req.query.category.trim();
    }
    if (req.query.customPackageEligible === "true") {
      filter.eligibleForCustomPackage = true;
    }
    if (req.query.individualEligible === "true") {
      filter.eligibleForIndividualPurchase = true;
    }
    if (req.query.predefinedEligible === "true") {
      filter.eligibleForPredefinedPackage = true;
    }

    const services = await ServiceItemModel.find(filter)
      .sort({ countryCode: 1, category: 1, name: 1 })
      .lean();
    sendSuccess(req, res, { services }, 200);
  } catch (err) {
    next(err);
  }
});

servicesRouter.get(
  "/welcome-offer",
  optionalAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const overrideCountry =
        typeof req.query.billingCountry === "string" && req.query.billingCountry.trim()
          ? req.query.billingCountry.trim()
          : undefined;
      const studentUserId =
        req.auth?.accountType === "student" ? req.auth.userId : null;

      const globalDraftCheck = await ServiceItemModel.findOne({
        code: "GLOBAL-1ON1-CONSULT",
      })
        .select("status")
        .lean();

      const svc =
        (await ServiceItemModel.findOne({
          code: "GLOBAL-1ON1-CONSULT",
          status: "published",
        }).lean()) ||
        (globalDraftCheck
          ? null
          : await ServiceItemModel.findOne({
              deliveryWorkflowType: "consultation",
              status: "published",
            })
              .sort({ updatedAt: -1 })
              .lean());

      if (!svc) {
        sendSuccess(
          req,
          res,
          {
            welcomeOffer: null,
          },
          200
        );
        return;
      }

      const billingCtx = await resolveStudentBillingContext(studentUserId, overrideCountry);
      const quote = await evaluateServicePriceForStudent({
        service: svc,
        studentContext: billingCtx,
        quantity: 1,
      });

      sendSuccess(
        req,
        res,
        {
          welcomeOffer: {
            heading:
              svc.promotionalOffer?.headline?.trim() || "Your Global Career Starts Here.",
            serviceCode: svc.code,
            serviceName: svc.name,
            description: svc.description,
            deliverables: svc.deliverables,
            ctaLabel: "Book My Consultation",
            sessionDurationMinutes: svc.consultationConfig?.sessionDurationMinutes ?? 30,
            sessionsCount: svc.consultationConfig?.sessionsCount ?? 1,
            platform: svc.consultationConfig?.platform ?? "google_meet",
            validityDays: svc.validityDays,
            billingCountryCode: quote.billingCountryCode,
            currency: quote.currency,
            originalAmountMinorUnits: quote.originalUnitMinorUnits,
            finalAmountMinorUnits: quote.promoUnitMinorUnits,
            savingsMinorUnits: quote.unitSavingsMinorUnits,
            taxRateBps: quote.taxRateBps,
            taxInclusive: quote.taxInclusive,
            taxMinorUnits: quote.taxMinorUnits,
            totalPayableMinorUnits: quote.totalMinorUnits,
            promoApplied: quote.promoApplied,
            promoCode: quote.promoCode,
            promoBadgeLabel: quote.promoBadgeLabel,
            promoExpiresAt: quote.promoExpiresAt,
            promoIneligibleReason: quote.promoIneligibleReason,
            paidConsultationDisclaimer:
              "1-on-1 consultations are paid advisory sessions and are not included free with student registration.",
          },
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.get(
  "/admin/all",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const services = await ServiceItemModel.find()
        .sort({ countryCode: 1, category: 1, name: 1 })
        .lean();
      sendSuccess(req, res, { services }, 200);
    } catch (err) {
      next(err);
    }
  }
);

const previewPricingSchema = z.object({
  prices: z.array(priceEntrySchema).min(1),
  countryOverrides: z.array(countryOverrideSchema).default([]),
  promotionalOffer: promotionalOfferSchema.nullable().optional(),
  code: z.string().trim().default("PREVIEW-SVC"),
  name: z.string().trim().default("Preview Service"),
});

servicesRouter.post(
  "/preview-pricing",
  requireAuth,
  requirePermissions("pricing:read"),
  validate({ body: previewPricingSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof previewPricingSchema>;
      const fakeService = {
        code: body.code.toUpperCase(),
        name: body.name,
        prices: body.prices,
        countryOverrides: body.countryOverrides.map((o) => ({
          ...o,
          countryCode: o.countryCode.toUpperCase(),
        })),
        promotionalOffer: body.promotionalOffer
          ? {
              ...body.promotionalOffer,
              linkedCouponCode:
                body.promotionalOffer.linkedCouponCode || `PROMO-${body.code.toUpperCase()}`,
              registrationWindowDays: body.promotionalOffer.registrationWindowDays ?? null,
              validFrom: body.promotionalOffer.validFrom
                ? new Date(body.promotionalOffer.validFrom)
                : null,
              validUntil: body.promotionalOffer.validUntil
                ? new Date(body.promotionalOffer.validUntil)
                : null,
            }
          : null,
      };

      const now = new Date();
      const oldDate = new Date(now.getTime() - 45 * 86_400_000);
      const personas = [
        {
          key: "new_verified_india",
          label: "New Verified Indian Student",
          ctx: {
            studentUserId: null,
            billingCountryCode: "IN",
            currency: "INR" as const,
            emailVerified: true,
            registrationAnchorAt: now,
            paidOrderCount: 0,
            segmentTags: [],
          },
        },
        {
          key: "existing_india",
          label: "Existing Indian Student",
          ctx: {
            studentUserId: null,
            billingCountryCode: "IN",
            currency: "INR" as const,
            emailVerified: true,
            registrationAnchorAt: oldDate,
            paidOrderCount: 1,
            segmentTags: [],
          },
        },
        {
          key: "international_usd",
          label: "International Student (USD)",
          ctx: {
            studentUserId: null,
            billingCountryCode: "US",
            currency: "USD" as const,
            emailVerified: true,
            registrationAnchorAt: now,
            paidOrderCount: 0,
            segmentTags: [],
          },
        },
      ];

      const previews = await Promise.all(
        personas.map(async (p) => {
          try {
            const quote = await evaluateServicePriceForStudent({
              service: fakeService,
              studentContext: p.ctx,
              quantity: 1,
              now,
            });
            return { key: p.key, label: p.label, available: true, quote };
          } catch (e) {
            return {
              key: p.key,
              label: p.label,
              available: false,
              error: e instanceof Error ? e.message : "Not configured",
            };
          }
        })
      );

      sendSuccess(req, res, { previews }, 200);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.get(
  "/:code/quote",
  optionalAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = String(req.params.code || "").trim().toUpperCase();
      const svc = await ServiceItemModel.findOne({ code, status: "published" }).lean();
      if (!svc) {
        next(NotFoundError("SERVICE_NOT_FOUND", "Published service not found."));
        return;
      }
      const overrideCountry =
        typeof req.query.billingCountry === "string" && req.query.billingCountry.trim()
          ? req.query.billingCountry.trim()
          : undefined;
      const couponCode =
        typeof req.query.couponCode === "string" && req.query.couponCode.trim()
          ? req.query.couponCode.trim()
          : undefined;
      const qty = Math.max(1, Number.parseInt(String(req.query.quantity || "1"), 10) || 1);

      const billingCtx = await resolveStudentBillingContext(
        req.auth?.accountType === "student" ? req.auth.userId : null,
        overrideCountry
      );
      const quote = await evaluateServicePriceForStudent({
        service: svc,
        studentContext: billingCtx,
        couponCode,
        quantity: qty,
      });

      sendSuccess(req, res, { quote }, 200);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.post(
  "/:code/duplicate",
  requireAuth,
  requirePermissions("pricing:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sourceCode = String(req.params.code || "").trim().toUpperCase();
      const source = await ServiceItemModel.findOne({ code: sourceCode }).lean();
      if (!source) {
        next(NotFoundError("SERVICE_NOT_FOUND", "Source service not found."));
        return;
      }
      const suffix = Date.now().toString(36).toUpperCase().slice(-4);
      const newCode = `${source.code.slice(0, 48)}-COPY-${suffix}`;
      const clonedPromo = source.promotionalOffer
        ? {
            ...source.promotionalOffer,
            linkedCouponCode: `PROMO-${newCode}`.slice(0, 40),
          }
        : null;

      const created = await ServiceItemModel.create({
        code: newCode,
        name: `${source.name} (Copy)`,
        category: source.category,
        countryCode: source.countryCode,
        authorityCode: source.authorityCode,
        examCategory: source.examCategory,
        applicableGoals: source.applicableGoals,
        description: source.description,
        deliverables: source.deliverables,
        exclusions: source.exclusions,
        validityDays: source.validityDays,
        validityModel: source.validityModel,
        validityStartTrigger: source.validityStartTrigger,
        serviceDeliveryDurationDays: source.serviceDeliveryDurationDays,
        usageLimit: source.usageLimit,
        minQuantity: source.minQuantity,
        maxQuantity: source.maxQuantity,
        allowRenewal: source.allowRenewal,
        allowExtension: source.allowExtension,
        eligibleForIndividualPurchase: source.eligibleForIndividualPurchase,
        eligibleForCustomPackage: source.eligibleForCustomPackage,
        eligibleForPredefinedPackage: source.eligibleForPredefinedPackage,
        prerequisites: source.prerequisites,
        incompatibleServiceCodes: source.incompatibleServiceCodes,
        requiredDocuments: source.requiredDocuments,
        portalFeatures: source.portalFeatures,
        deliveryWorkflowType: source.deliveryWorkflowType,
        refundPolicy: source.refundPolicy,
        cancellationPolicy: source.cancellationPolicy,
        assignedDepartment: source.assignedDepartment,
        completionCriteria: source.completionCriteria,
        prices: source.prices,
        countryOverrides: source.countryOverrides || [],
        consultationConfig: source.consultationConfig || null,
        promotionalOffer: clonedPromo,
        version: 1,
        versionHistory: [
          {
            version: 1,
            updatedAt: new Date(),
            updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
            summary: `Duplicated from ${source.code}`,
            prices: source.prices,
            validityDays: source.validityDays,
          },
        ],
        status: "draft",
      });

      await syncServicePromotionCoupon(created.toObject());

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "SERVICE_DUPLICATED",
        resourceType: "service",
        resourceId: created.code,
        requestId: req.requestId,
        metadata: { sourceCode: source.code },
      });

      sendSuccess(req, res, { service: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.post(
  "/",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: createServiceSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createServiceSchema>;
      const code = body.code.toUpperCase();
      const exists = await ServiceItemModel.exists({ code });
      if (exists) {
        next(ConflictError("SERVICE_CODE_EXISTS", `Service code '${code}' already exists.`));
        return;
      }

      if (body.maxQuantity < body.minQuantity) {
        next(
          BadRequestError(
            "INVALID_QUANTITY_RANGE",
            "maxQuantity must be greater than or equal to minQuantity."
          )
        );
        return;
      }

      const created = await ServiceItemModel.create({
        ...body,
        code,
        countryCode: body.countryCode ? body.countryCode.toUpperCase() : null,
        authorityCode: body.authorityCode ? body.authorityCode.toUpperCase() : null,
        examCategory: body.examCategory ? body.examCategory.toUpperCase() : null,
        prerequisites: body.prerequisites.map((c) => c.toUpperCase()),
        incompatibleServiceCodes: body.incompatibleServiceCodes.map((c) => c.toUpperCase()),
        version: 1,
        versionHistory: [
          {
            version: 1,
            updatedAt: new Date(),
            updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
            summary: "Initial master service catalogue draft",
            prices: body.prices,
            validityDays: body.validityDays,
          },
        ],
        status: "draft",
      });

      await syncServicePromotionCoupon(created.toObject());

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "SERVICE_CREATED",
        resourceType: "service",
        resourceId: created.code,
        requestId: req.requestId,
        metadata: { category: created.category, version: created.version },
      });

      sendSuccess(req, res, { service: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.patch(
  "/:code",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: updateServiceSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const svc = await ServiceItemModel.findOne({
        code: String(req.params.code).toUpperCase(),
      });
      if (!svc) {
        next(NotFoundError("SERVICE_NOT_FOUND", "Service not found."));
        return;
      }

      const body = req.body as z.infer<typeof updateServiceSchema>;
      const nextMin = body.minQuantity ?? svc.minQuantity;
      const nextMax = body.maxQuantity ?? svc.maxQuantity;
      if (nextMax < nextMin) {
        next(
          BadRequestError(
            "INVALID_QUANTITY_RANGE",
            "maxQuantity must be greater than or equal to minQuantity."
          )
        );
        return;
      }

      const { versionNote, ...updates } = body;
      const previousPrices = svc.prices.map((p) => ({
        currency: p.currency,
        amountMinorUnits: p.amountMinorUnits,
        taxRateBps: p.taxRateBps,
      }));
      const previousValidity = svc.validityDays;
      const previousVersion = svc.version || 1;

      Object.assign(svc, {
        ...updates,
        ...(updates.countryCode !== undefined
          ? { countryCode: updates.countryCode ? updates.countryCode.toUpperCase() : null }
          : {}),
        ...(updates.authorityCode !== undefined
          ? { authorityCode: updates.authorityCode ? updates.authorityCode.toUpperCase() : null }
          : {}),
        ...(updates.examCategory !== undefined
          ? { examCategory: updates.examCategory ? updates.examCategory.toUpperCase() : null }
          : {}),
        ...(updates.prerequisites
          ? { prerequisites: updates.prerequisites.map((c) => c.toUpperCase()) }
          : {}),
        ...(updates.incompatibleServiceCodes
          ? {
              incompatibleServiceCodes: updates.incompatibleServiceCodes.map((c) =>
                c.toUpperCase()
              ),
            }
          : {}),
      });

      svc.version = previousVersion + 1;
      svc.versionHistory.push({
        version: previousVersion,
        updatedAt: new Date(),
        updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
        summary: versionNote || `Archived snapshot before bumping to v${svc.version}`,
        prices: previousPrices,
        validityDays: previousValidity,
      });

      await svc.save();

      await syncServicePromotionCoupon(svc.toObject());

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "SERVICE_UPDATED",
        resourceType: "service",
        resourceId: svc.code,
        requestId: req.requestId,
        metadata: { newVersion: svc.version, versionNote: versionNote || null },
      });

      sendSuccess(req, res, { service: svc.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.patch(
  "/:code/status",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: updateServiceStatusSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body as z.infer<typeof updateServiceStatusSchema>;
      const code = String(req.params.code).toUpperCase();

      if (status === "published") {
        const existing = await ServiceItemModel.findOne({ code }).lean();
        if (!existing) {
          next(NotFoundError("SERVICE_NOT_FOUND", "Service not found."));
          return;
        }
        if (
          !existing.validityDays ||
          existing.validityDays < 1 ||
          !existing.validityModel ||
          !existing.validityStartTrigger ||
          !existing.prices ||
          existing.prices.length === 0
        ) {
          next(
            BadRequestError(
              "VALIDITY_POLICY_REQUIRED",
              "No service may be published without an approved validity period, validity model, trigger, and pricing."
            )
          );
          return;
        }
      }

      const svc = await ServiceItemModel.findOneAndUpdate(
        { code },
        { $set: { status } },
        { new: true }
      ).lean();

      if (!svc) {
        next(NotFoundError("SERVICE_NOT_FOUND", "Service not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "SERVICE_STATUS_UPDATED",
        resourceType: "service",
        resourceId: svc.code,
        requestId: req.requestId,
        metadata: { status },
      });

      sendSuccess(req, res, { service: svc }, 200);
    } catch (err) {
      next(err);
    }
  }
);

/* ===========================
 * COUPONS ROUTES
 * =========================== */

couponsRouter.get(
  "/",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const coupons = await CouponModel.find().sort({ createdAt: -1 }).lean();
      sendSuccess(req, res, { coupons }, 200);
    } catch (err) {
      next(err);
    }
  }
);

couponsRouter.post(
  "/",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: createCouponSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const created = await CouponModel.create({
        ...req.body,
        code: req.body.code.toUpperCase(),
        serviceCodes: (req.body.serviceCodes || []).map((s: string) => s.toUpperCase()),
        applicableCurrencies:
          req.body.currency === "ALL" ? ["INR", "USD"] : [req.body.currency],
        validUntil: req.body.validUntil ? new Date(req.body.validUntil) : null,
      });
      sendSuccess(req, res, { coupon: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

const discountRuleItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(2).max(160),
  isActive: z.boolean(),
  priority: z.coerce.number().int().min(1).max(100),
  minSubtotalMinorUnits: z.coerce.number().int().min(0),
  minDistinctServices: z.coerce.number().int().min(1).max(20),
  discountType: z.enum(["percentage", "fixed_minor_units"]),
  discountValue: z.coerce.number().int().min(1),
  maxDiscountCapMinorUnits: z.coerce.number().int().min(0).nullable().default(null),
  applicableCurrencies: z.array(z.enum(["INR", "USD"])).default(["INR"]),
  applicableCountries: z.array(z.string()).default([]),
  includedServiceCodes: z.array(z.string()).default([]),
  excludedServiceCodes: z.array(z.string()).default([]),
  allowCouponStacking: z.boolean().default(true),
  validFrom: z.string().nullable().default(null),
  validUntil: z.string().nullable().default(null),
});

const promotionItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  code: z.string().trim().min(2).max(60),
  title: z.string().trim().min(3).max(180),
  subtitle: z.string().trim().min(3).max(400),
  originalPriceMinorUnits: z.coerce.number().int().min(100),
  promoPriceMinorUnits: z.coerce.number().int().min(100),
  currency: z.enum(["INR", "USD"]),
  eligibility: z.enum(["all", "newly_registered", "undecided_destination"]),
  targetHref: z.string().trim().min(1).max(200),
  usageLimitPerStudent: z.coerce.number().int().min(1).max(20).default(1),
  validFrom: z.string().nullable().default(null),
  validUntil: z.string().nullable().default(null),
  isPublished: z.boolean().default(true),
});

couponsRouter.get(
  "/promotions",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const promotions = await getPromotions(true);
      sendSuccess(req, res, { promotions }, 200);
    } catch (err) {
      next(err);
    }
  }
);

couponsRouter.get(
  "/admin/discount-rules",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rules = await getDiscountRules();
      sendSuccess(req, res, { rules }, 200);
    } catch (err) {
      next(err);
    }
  }
);

couponsRouter.put(
  "/admin/discount-rules",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: z.object({ rules: z.array(discountRuleItemSchema).min(1).max(30) }) }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rules = await saveDiscountRules(req.body.rules, req.auth!.userId);
      sendSuccess(req, res, { rules }, 200);
    } catch (err) {
      next(err);
    }
  }
);

couponsRouter.get(
  "/admin/promotions",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const promotions = await getPromotions(false);
      sendSuccess(req, res, { promotions }, 200);
    } catch (err) {
      next(err);
    }
  }
);

couponsRouter.put(
  "/admin/promotions",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: z.object({ promotions: z.array(promotionItemSchema).min(1).max(30) }) }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const promotions = await savePromotions(req.body.promotions, req.auth!.userId);
      sendSuccess(req, res, { promotions }, 200);
    } catch (err) {
      next(err);
    }
  }
);
