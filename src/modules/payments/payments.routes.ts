import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { InvoiceModel } from "../../database/models/invoice.model";
import { OrderModel } from "../../database/models/order.model";
import { RefundModel } from "../../database/models/refund.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { sendSuccess } from "../../utils/response";
import * as paymentsService from "./payments.service";

const createOrderSchema = z.object({
  currency: z.enum(["INR", "USD"]),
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
});

const claimDiagnosticSchema = z.object({
  packageCode: z.string().trim().min(2),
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

entitlementsRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entitlements = await EntitlementModel.find({
        studentUserId: req.auth!.userId,
      })
        .sort({ createdAt: -1 })
        .lean();
      sendSuccess(req, res, { entitlements }, 200);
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
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await paymentsService.claimFreeDiagnosticEntitlement({
        studentUserId: req.auth!.userId,
        packageCode: req.body.packageCode,
      });
      sendSuccess(req, res, result, result.alreadyActive ? 200 : 201);
    } catch (err) {
      next(err);
    }
  }
);
