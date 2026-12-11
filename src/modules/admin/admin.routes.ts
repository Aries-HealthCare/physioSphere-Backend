import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AuditLogModel, recordAuditLog } from "../../database/models/auditLog.model";
import { RoleModel } from "../../database/models/role.model";
import { SessionModel } from "../../database/models/session.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  accountType: z.enum(["student", "admin"]).optional(),
  status: z.enum(["pending_verification", "active", "suspended"]).optional(),
});

const updateUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().min(3).max(300).optional(),
});

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().trim().optional(),
  resourceType: z.string().trim().optional(),
});

export const adminRouter = Router();

adminRouter.use(requireAuth);

adminRouter.get(
  "/roles",
  requirePermissions("roles:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const roles = await RoleModel.find().sort({ key: 1 }).lean();
      sendSuccess(req, res, { roles }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/users",
  requirePermissions("users:read"),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, accountType, status } = req.query as unknown as z.infer<
        typeof paginationQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (accountType) filter.accountType = accountType;
      if (status) filter.status = status;

      const skip = (page - 1) * limit;
      const [users, total] = await Promise.all([
        UserModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("email accountType roleKeys emailVerified status mfaEnabled lastLoginAt createdAt")
          .lean(),
        UserModel.countDocuments(filter),
      ]);

      sendSuccess(req, res, { users }, 200, {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:userId/status",
  requirePermissions("users:manage"),
  validate({ body: updateUserStatusSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, reason } = req.body as z.infer<typeof updateUserStatusSchema>;
      const user = await UserModel.findByIdAndUpdate(
        req.params.userId,
        {
          $set: {
            status,
            suspensionReason: status === "suspended" ? reason || "Administrative action" : null,
          },
        },
        { new: true }
      ).lean();

      if (!user) {
        next(NotFoundError("USER_NOT_FOUND", "User account not found."));
        return;
      }

      if (status === "suspended") {
        await SessionModel.updateMany(
          { userId: user._id, revokedAt: null },
          { $set: { revokedAt: new Date(), revokedReason: "account_suspended" } }
        );
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: status === "suspended" ? "USER_SUSPENDED" : "USER_REACTIVATED",
        resourceType: "user",
        resourceId: String(user._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { reason: reason ?? null },
      });

      sendSuccess(
        req,
        res,
        {
          userId: String(user._id),
          status: user.status,
          suspensionReason: user.suspensionReason,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/audit-logs",
  requirePermissions("audit:read"),
  validate({ query: auditQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, action, resourceType } = req.query as unknown as z.infer<
        typeof auditQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (action) filter.action = action;
      if (resourceType) filter.resourceType = resourceType;

      const skip = (page - 1) * limit;
      const [logs, total] = await Promise.all([
        AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        AuditLogModel.countDocuments(filter),
      ]);

      sendSuccess(req, res, { logs }, 200, {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/questions/publish",
  requirePermissions("questions:publish"),
  (req: Request, res: Response) => {
    sendSuccess(req, res, { allowed: true }, 200);
  }
);
