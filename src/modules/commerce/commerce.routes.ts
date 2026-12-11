import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CouponModel } from "../../database/models/coupon.model";
import {
  EXAM_CATEGORIES,
  PackageItemModel,
} from "../../database/models/packageItem.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const priceEntrySchema = z.object({
  currency: z.enum(["INR", "USD"]),
  amountMinorUnits: z.coerce.number().int().min(0),
  taxRateBps: z.coerce.number().int().min(0).max(5000).default(1800),
});

const updatePackageSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  mockCredits: z.coerce.number().int().min(0).optional(),
  validityDays: z.coerce.number().int().min(1).max(730).optional(),
  prices: z.array(priceEntrySchema).min(1).optional(),
  deliverables: z.array(z.string().trim().min(1)).optional(),
  exclusions: z.array(z.string().trim().min(1)).optional(),
  clinicallyVerified: z.boolean().optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
});

const createPackageSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  tier: z.enum(["Diagnostic", "Essential", "Advanced", "Professional", "Elite", "Custom"]),
  examCategory: z.enum([...EXAM_CATEGORIES, "MULTI"]),
  mockCredits: z.coerce.number().int().min(0),
  validityDays: z.coerce.number().int().min(1).max(730),
  prices: z.array(priceEntrySchema).min(1),
  includedServiceCodes: z.array(z.string()).default([]),
  deliverables: z.array(z.string()).default([]),
  exclusions: z.array(z.string()).default([]),
  isFreeDiagnostic: z.boolean().default(false),
});

const createCouponSchema = z.object({
  code: z.string().trim().min(3).max(40),
  discountType: z.enum(["percentage", "flat_minor_units"]),
  discountValue: z.coerce.number().int().min(1),
  currency: z.enum(["INR", "USD", "ALL"]).default("ALL"),
  maxRedemptions: z.coerce.number().int().min(1).default(1000),
  validUntil: z.string().datetime(),
});

export const packagesRouter = Router();
export const servicesRouter = Router();
export const couponsRouter = Router();

packagesRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeDrafts =
      req.query.includeDrafts === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "pricing:read"));

    const filter: Record<string, unknown> = includeDrafts ? {} : { status: "published" };
    if (typeof req.query.examCategory === "string" && req.query.examCategory) {
      filter.examCategory = req.query.examCategory.toUpperCase();
    }

    const packages = await PackageItemModel.find(filter)
      .sort({ examCategory: 1, mockCredits: 1 })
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
        .sort({ examCategory: 1, mockCredits: 1 })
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
      const created = await PackageItemModel.create({
        ...req.body,
        code: req.body.code.toUpperCase(),
        status: "draft",
        clinicallyVerified: false,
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

      const nextVerified =
        req.body.clinicallyVerified !== undefined
          ? req.body.clinicallyVerified
          : pkg.clinicallyVerified;

      if (req.body.status === "published" && !nextVerified && !pkg.isFreeDiagnostic) {
        next(
          BadRequestError(
            "CLINICAL_VERIFICATION_REQUIRED",
            "Paid mock packages must be clinically verified before publishing."
          )
        );
        return;
      }

      Object.assign(pkg, req.body);
      await pkg.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "PACKAGE_UPDATED",
        resourceType: "package",
        resourceId: pkg.code,
        requestId: req.requestId,
        metadata: req.body,
      });

      sendSuccess(req, res, { package: pkg.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

servicesRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeDrafts =
      req.query.includeDrafts === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "pricing:read"));
    const services = await ServiceItemModel.find(
      includeDrafts ? {} : { status: "published" }
    )
      .sort({ countryCode: 1, name: 1 })
      .lean();
    sendSuccess(req, res, { services }, 200);
  } catch (err) {
    next(err);
  }
});

servicesRouter.get(
  "/admin/all",
  requireAuth,
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const services = await ServiceItemModel.find()
        .sort({ countryCode: 1, name: 1 })
        .lean();
      sendSuccess(req, res, { services }, 200);
    } catch (err) {
      next(err);
    }
  }
);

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
        validUntil: new Date(req.body.validUntil),
      });
      sendSuccess(req, res, { coupon: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);
