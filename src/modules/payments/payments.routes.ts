import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { InvoiceModel } from "../../database/models/invoice.model";
import { OrderModel } from "../../database/models/order.model";
import { RefundModel } from "../../database/models/refund.model";
import { SUPPORTED_CURRENCIES } from "../../database/models/serviceItem.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import * as paymentsService from "./payments.service";

const createOrderSchema = z.object({
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
  billingCountry: z.string().trim().max(80).optional(),
  items: z
    .array(
      z.object({
        itemType: z.enum(["package", "service"]),
        code: z.string().trim().min(2),
        quantity: z.coerce.number().int().min(1).max(10).default(1),
      })
    )
    .min(1),
  couponCode: z.string().trim().optional(),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

const reconcileSchema = z.object({
  gatewayPaymentId: z.string().trim().min(4),
  amountMinorUnits: z.coerce.number().int().min(0),
  method: z.string().trim().optional(),
});

const createRefundSchema = z.object({
  orderNumber: z.string().trim().min(4),
  amountMinorUnits: z.coerce.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
  entitlementIds: z.array(z.string().trim().min(10)).optional(),
  serviceCodes: z.array(z.string().trim().min(2)).optional(),
});

const claimDiagnosticSchema = z.object({
  packageCode: z.string().trim().min(2),
});

const renewEntitlementSchema = z.object({
  currency: z.enum(SUPPORTED_CURRENCIES).optional(),
});

const extendEntitlementSchema = z.object({
  additionalDays: z.coerce.number().int().min(1).max(365),
  reason: z.string().trim().min(3).max(500),
});

const deliveryUpdateSchema = z.object({
  deliveryStatus: z
    .enum([
      "pending_setup",
      "in_progress",
      "awaiting_student",
      "under_review",
      "completed",
      "cancelled",
    ])
    .optional(),
  assignedEmployeeId: z.string().trim().nullable().optional(),
});

export const ordersRouter = Router();
export const paymentsRouter = Router();
export const refundsRouter = Router();
export const invoicesRouter = Router();
export const entitlementsRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.get(
  "/admin/all",
  requirePermissions("finance:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orders = await OrderModel.find().sort({ createdAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { orders }, 200);
    } catch (err) {
      next(err);
    }
  }
);

ordersRouter.post(
  "/",
  requireAccountType("student"),
  validate({ body: createOrderSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await paymentsService.createOrderForStudent({
        studentUserId: req.auth!.userId,
        ...req.body,
      });
      sendSuccess(req, res, result, result.deduplicated ? 200 : 201);
    } catch (err) {
      next(err);
    }
  }
);

ordersRouter.get(
  "/me",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orders = await OrderModel.find({ studentUserId: req.auth!.userId })
        .sort({ createdAt: -1 })
        .lean();
      sendSuccess(req, res, { orders }, 200);
    } catch (err) {
      next(err);
    }
  }
);

ordersRouter.post(
  "/:orderNumber/cancel",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const order = await paymentsService.cancelPendingOrder(
        req.auth!.userId,
        String(req.params.orderNumber)
      );
      sendSuccess(req, res, { order }, 200);
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  "/webhook/razorpay",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawBody =
        (req as Request & { rawBody?: Buffer }).rawBody ??
        Buffer.from(JSON.stringify(req.body));
      const signature = req.header("x-razorpay-signature") || "";
      const eventId = req.header("x-razorpay-event-id") || "";

      const result = await paymentsService.processRazorpayWebhook({
        rawBody,
        signature,
        eventId,
        payload: req.body,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.get(
  "/admin/reconciliation",
  requireAuth,
  requirePermissions("finance:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await paymentsService.getFinancialReconciliationReport();
      sendSuccess(req, res, report, 200);
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  "/reconcile/:orderNumber",
  requireAuth,
  requirePermissions("finance:write"),
  validate({ body: reconcileSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const order = await paymentsService.reconcileOrderPayment({
        orderNumber: String(req.params.orderNumber),
        ...req.body,
        actorUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { order }, 200);
    } catch (err) {
      next(err);
    }
  }
);

refundsRouter.get(
  "/admin/all",
  requireAuth,
  requirePermissions("finance:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const refunds = await RefundModel.find().sort({ processedAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { refunds }, 200);
    } catch (err) {
      next(err);
    }
  }
);

refundsRouter.post(
  "/",
  requireAuth,
  requirePermissions("finance:refund"),
  validate({ body: createRefundSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const refund = await paymentsService.issueRefundForOrder({
        ...req.body,
        actorUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { refund }, 201);
    } catch (err) {
      next(err);
    }
  }
);

invoicesRouter.get(
  "/admin/all",
  requireAuth,
  requirePermissions("finance:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoices = await InvoiceModel.find().sort({ issuedAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { invoices }, 200);
    } catch (err) {
      next(err);
    }
  }
);

invoicesRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoices = await InvoiceModel.find({ studentUserId: req.auth!.userId })
        .sort({ issuedAt: -1 })
        .lean();
      sendSuccess(req, res, { invoices }, 200);
    } catch (err) {
      next(err);
    }
  }
);

invoicesRouter.get(
  "/:invoiceNumber/document",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await paymentsService.getBrandedInvoiceDocument(
        String(req.params.invoiceNumber),
        {
          userId: req.auth!.userId,
          accountType: req.auth!.accountType,
          permissions: req.auth!.permissions,
        }
      );
      sendSuccess(req, res, doc, 200);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await paymentsService.reconcileExpiredEntitlements(req.auth!.userId);
      const entitlements = await EntitlementModel.find({
        studentUserId: req.auth!.userId,
      })
        .sort({ createdAt: -1 })
        .lean();

      const active = entitlements.filter((e) => e.status === "active");
      const pendingActivation = entitlements.filter(
        (e) => e.status === "pending_activation"
      );
      const expired = entitlements.filter(
        (e) => e.status === "expired" || e.status === "exhausted" || e.status === "revoked"
      );

      sendSuccess(
        req,
        res,
        { entitlements, active, pendingActivation, expired },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.post(
  "/me/:id/renew",
  requireAuth,
  requireAccountType("student"),
  validate({ body: renewEntitlementSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await paymentsService.renewEntitlementForStudent({
        studentUserId: req.auth!.userId,
        entitlementId: String(req.params.id),
        currency: req.body.currency,
      });
      sendSuccess(req, res, result, 201);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.get(
  "/admin/all",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "finance:read") &&
          !hasPermission(req.auth!.permissions, "students:read"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to list entitlements."));
        return;
      }

      const filter: Record<string, unknown> = {};
      if (typeof req.query.studentId === "string" && req.query.studentId.trim()) {
        filter.studentId = req.query.studentId.trim().toUpperCase();
      }
      if (typeof req.query.status === "string" && req.query.status.trim()) {
        filter.status = req.query.status.trim();
      }

      const entitlements = await EntitlementModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(200)
        .lean();
      sendSuccess(req, res, { entitlements }, 200);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.post(
  "/admin/:id/activate",
  requireAuth,
  requirePermissions("students:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entitlement = await paymentsService.activatePendingEntitlement(
        String(req.params.id),
        req.auth!.userId
      );
      sendSuccess(req, res, { entitlement }, 200);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.patch(
  "/admin/:id/extend",
  requireAuth,
  requirePermissions("finance:write"),
  validate({ body: extendEntitlementSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entitlement = await paymentsService.extendEntitlementValidity({
        entitlementId: String(req.params.id),
        additionalDays: req.body.additionalDays,
        reason: req.body.reason,
        actorUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { entitlement }, 200);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.patch(
  "/admin/:id/delivery",
  requireAuth,
  requirePermissions("students:write"),
  validate({ body: deliveryUpdateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entitlement = await paymentsService.updateEntitlementDelivery({
        entitlementId: String(req.params.id),
        deliveryStatus: req.body.deliveryStatus,
        assignedEmployeeId: req.body.assignedEmployeeId,
        actorUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { entitlement }, 200);
    } catch (err) {
      next(err);
    }
  }
);

entitlementsRouter.post(
  "/claim-diagnostic",
  requireAuth,
  requireAccountType("student"),
  validate({ body: claimDiagnosticSchema }),
  async (_req: Request, _res: Response, next: NextFunction) => {
    next(
      ForbiddenError(
        "FREE_MOCK_TESTS_DISABLED",
        "Free diagnostic mock tests are disabled. Please purchase a paid mock test or bundle."
      )
    );
  }
);
