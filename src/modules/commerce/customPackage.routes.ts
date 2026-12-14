import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CustomPackageModel } from "../../database/models/customPackage.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { SUPPORTED_CURRENCIES } from "../../database/models/serviceItem.model";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import {
  calculateCustomPackagePricing,
  checkoutCustomPackageDraft,
  createAdminCustomQuoteForStudent,
  createOrUpdateCustomDraft,
} from "./customPackage.service";

const lineItemSchema = z.object({
  serviceCode: z.string().trim().min(2).max(60),
  quantity: z.coerce.number().int().min(1).max(20).default(1),
});

const calculateSchema = z.object({
  countryCode: z.string().trim().max(5).optional().nullable(),
  authorityCode: z.string().trim().max(20).optional().nullable(),
  billingCountry: z.string().trim().max(80).optional().nullable(),
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
  items: z.array(lineItemSchema).min(1).max(20),
});

const upsertDraftSchema = calculateSchema.extend({
  name: z.string().trim().min(2).max(160).default("My Custom Licensing & Prep Bundle"),
});

const adminQuoteSchema = z.object({
  studentUserId: z.string().trim().min(10),
  name: z.string().trim().min(2).max(160),
  countryCode: z.string().trim().max(5).optional().nullable(),
  authorityCode: z.string().trim().max(20).optional().nullable(),
  items: z.array(lineItemSchema).min(1).max(20),
  adminNotes: z.string().trim().max(2000).optional(),
  expiresInDays: z.coerce.number().int().min(1).max(90).default(14),
});

const checkoutDraftSchema = z.object({
  acknowledgeDependencies: z.boolean().default(false),
  couponCode: z.string().trim().optional(),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

const adminUpdateSchema = z.object({
  assignedEmployeeId: z.string().trim().nullable().optional(),
  adminNotes: z.string().trim().max(2000).optional(),
});

export const customPackagesRouter = Router();
customPackagesRouter.use(requireAuth);

customPackagesRouter.post(
  "/calculate",
  requireAccountType("student"),
  validate({ body: calculateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const calculation = await calculateCustomPackagePricing({
        studentUserId: req.auth!.userId,
        ...req.body,
      });
      sendSuccess(req, res, { calculation }, 200);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.get(
  "/me",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customPackages = await CustomPackageModel.find({
        studentUserId: req.auth!.userId,
      })
        .sort({ createdAt: -1 })
        .lean();
      sendSuccess(req, res, { customPackages }, 200);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.post(
  "/",
  requireAccountType("student"),
  validate({ body: upsertDraftSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await createOrUpdateCustomDraft({
        studentUserId: req.auth!.userId,
        ...req.body,
      });
      sendSuccess(req, res, result, 201);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.patch(
  "/:packageCode",
  requireAccountType("student"),
  validate({ body: upsertDraftSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await createOrUpdateCustomDraft({
        studentUserId: req.auth!.userId,
        packageCode: String(req.params.packageCode),
        ...req.body,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.post(
  "/:packageCode/checkout",
  requireAccountType("student"),
  validate({ body: checkoutDraftSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await checkoutCustomPackageDraft({
        studentUserId: req.auth!.userId,
        packageCode: String(req.params.packageCode),
        acknowledgeDependencies: req.body.acknowledgeDependencies,
        couponCode: req.body.couponCode,
        idempotencyKey: req.body.idempotencyKey,
        requestId: req.requestId,
      });
      sendSuccess(req, res, result, 201);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.get(
  "/admin/all",
  requirePermissions("pricing:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filter: Record<string, unknown> = {};
      if (typeof req.query.status === "string" && req.query.status.trim()) {
        filter.status = req.query.status.trim();
      }
      if (typeof req.query.studentId === "string" && req.query.studentId.trim()) {
        filter.studentId = req.query.studentId.trim().toUpperCase();
      }

      const customPackages = await CustomPackageModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(200)
        .lean();
      sendSuccess(req, res, { customPackages }, 200);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.post(
  "/admin/quote",
  validate({ body: adminQuoteSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "pricing:write") &&
          !hasPermission(req.auth!.permissions, "students:write"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Pricing or student write permission required to send a personalised quote."
          )
        );
        return;
      }

      const result = await createAdminCustomQuoteForStudent({
        actorUserId: req.auth!.userId,
        requestId: req.requestId,
        ...req.body,
      });
      sendSuccess(req, res, result, 201);
    } catch (err) {
      next(err);
    }
  }
);

customPackagesRouter.patch(
  "/admin/:packageCode",
  validate({ body: adminUpdateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "finance:write"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Permission required to update student custom packages."
          )
        );
        return;
      }

      const pkg = await CustomPackageModel.findOne({
        packageCode: String(req.params.packageCode).toUpperCase(),
      });
      if (!pkg) {
        next(NotFoundError("CUSTOM_PACKAGE_NOT_FOUND", "Custom package not found."));
        return;
      }

      const body = req.body as z.infer<typeof adminUpdateSchema>;
      if (body.assignedEmployeeId !== undefined) {
        pkg.assignedEmployeeId = body.assignedEmployeeId
          ? new mongoose.Types.ObjectId(body.assignedEmployeeId)
          : null;
      }
      if (typeof body.adminNotes === "string") {
        pkg.adminNotes = body.adminNotes;
      }
      await pkg.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CUSTOM_PACKAGE_ADMIN_UPDATED",
        resourceType: "custom_package",
        resourceId: pkg.packageCode,
        requestId: req.requestId,
        metadata: body,
      });

      sendSuccess(req, res, { customPackage: pkg.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
