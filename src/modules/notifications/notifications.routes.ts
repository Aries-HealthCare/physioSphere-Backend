import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { MessageTemplateModel } from "../../database/models/messageTemplate.model";
import { NotificationModel } from "../../database/models/notification.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { env } from "../../config/env";
import { isWhatsAppConfigured } from "../../services/whatsapp.service";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { createNotification, ensureDefaultMessageTemplates } from "./notification.service";

const sendNotificationSchema = z.object({
  recipientUserId: z.string().trim().min(10),
  channel: z.enum(["in_app", "email", "whatsapp"]).default("in_app"),
  category: z.enum(["transactional", "marketing"]).default("transactional"),
  eventType: z.string().trim().min(2).max(80).default("admin_notice"),
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(3).max(2000),
  actionUrl: z.string().trim().max(300).optional().nullable(),
  dedupeKey: z.string().trim().max(150).optional().nullable(),
  templateCode: z.string().trim().max(60).optional().nullable(),
  scheduledFor: z.string().datetime().optional().nullable(),
  dispatchEmail: z.boolean().default(false),
});

const upsertTemplateSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  channel: z.enum(["email", "whatsapp", "in_app"]),
  category: z.enum(["transactional", "marketing"]).default("transactional"),
  eventType: z.string().trim().min(2).max(80),
  subject: z.string().trim().max(240).default(""),
  body: z.string().trim().min(3).max(4000),
  variables: z.array(z.string().trim().max(40)).max(20).default([]),
  whatsappTemplateName: z.string().trim().max(120).optional().nullable(),
  isActive: z.boolean().default(true),
});

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get("/me", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const notifications = await NotificationModel.find({
      recipientUserId: new mongoose.Types.ObjectId(req.auth!.userId),
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const unreadCount = notifications.filter((n) => n.deliveryStatus !== "read").length;
    sendSuccess(req, res, { notifications, unreadCount }, 200);
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch(
  "/:id/read",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await NotificationModel.findOneAndUpdate(
        {
          _id: req.params.id,
          recipientUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        },
        { $set: { deliveryStatus: "read", readAt: new Date() } },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("NOTIFICATION_NOT_FOUND", "Notification not found."));
        return;
      }

      sendSuccess(req, res, { notification: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

notificationsRouter.patch("/read-all", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await NotificationModel.updateMany(
      {
        recipientUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        deliveryStatus: { $ne: "read" },
      },
      { $set: { deliveryStatus: "read", readAt: new Date() } }
    );
    sendSuccess(req, res, { markedReadCount: result.modifiedCount }, 200);
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post(
  "/send",
  validate({ body: sendNotificationSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "support:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to send notifications."
          )
        );
        return;
      }

      const body = req.body as z.infer<typeof sendNotificationSchema>;
      const notification = await createNotification(body);
      sendSuccess(req, res, { notification }, 201);
    } catch (err) {
      next(err);
    }
  }
);

function canReadAdminComms(req: Request): boolean {
  if (req.auth?.accountType !== "admin") return false;
  const p = req.auth.permissions;
  return (
    hasPermission(p, "*") ||
    hasPermission(p, "support:read") ||
    hasPermission(p, "students:read") ||
    hasPermission(p, "audit:read")
  );
}

function canWriteAdminComms(req: Request): boolean {
  if (req.auth?.accountType !== "admin") return false;
  const p = req.auth.permissions;
  return (
    hasPermission(p, "*") ||
    hasPermission(p, "support:write") ||
    hasPermission(p, "students:write")
  );
}

notificationsRouter.get(
  "/admin/overview",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!canReadAdminComms(req)) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to inspect communications."));
        return;
      }

      const recent = await NotificationModel.find().sort({ createdAt: -1 }).limit(80).lean();
      const recipientIds = [...new Set(recent.map((n) => String(n.recipientUserId)))];
      const users =
        recipientIds.length > 0
          ? await UserModel.find({ _id: { $in: recipientIds } }).select("email").lean()
          : [];
      const emailByUser = new Map(users.map((u) => [String(u._id), u.email]));

      const history = recent.map((n) => ({
        ...n,
        recipientEmail: emailByUser.get(String(n.recipientUserId)) ?? "unknown",
      }));

      const nowMs = Date.now();
      const scheduled = history.filter(
        (n) =>
          n.deliveryStatus === "pending" &&
          n.scheduledFor &&
          new Date(n.scheduledFor).getTime() > nowMs
      );
      const failedQueue = history.filter((n) => n.deliveryStatus === "failed");

      const deliverySummary = {
        total: history.length,
        sent: history.filter((n) => n.deliveryStatus === "sent").length,
        pending: history.filter((n) => n.deliveryStatus === "pending").length,
        failed: failedQueue.length,
        read: history.filter((n) => n.deliveryStatus === "read").length,
        byChannel: {
          in_app: history.filter((n) => n.channel === "in_app").length,
          email: history.filter((n) => n.channel === "email").length,
          whatsapp: history.filter((n) => n.channel === "whatsapp").length,
        },
      };

      sendSuccess(
        req,
        res,
        {
          whatsapp: {
            configured: isWhatsAppConfigured(),
            apiVersion: env.WHATSAPP_API_VERSION,
            defaultTemplate: env.WHATSAPP_TEMPLATE_APPOINTMENT,
          },
          deliverySummary,
          history,
          scheduled,
          failedQueue,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

notificationsRouter.get(
  "/admin/templates",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!canReadAdminComms(req)) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to list message templates."));
        return;
      }
      await ensureDefaultMessageTemplates();
      const templates = await MessageTemplateModel.find().sort({ code: 1 }).lean();
      sendSuccess(req, res, { templates }, 200);
    } catch (err) {
      next(err);
    }
  }
);

notificationsRouter.post(
  "/admin/templates",
  validate({ body: upsertTemplateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!canWriteAdminComms(req)) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to manage message templates."));
        return;
      }

      const body = req.body as z.infer<typeof upsertTemplateSchema>;
      const code = body.code.toUpperCase();
      const template = await MessageTemplateModel.findOneAndUpdate(
        { code },
        {
          $set: {
            ...body,
            code,
            updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "MESSAGE_TEMPLATE_UPSERTED",
        resourceType: "message_template",
        resourceId: code,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { channel: body.channel, category: body.category },
      });

      sendSuccess(req, res, { template }, 200);
    } catch (err) {
      next(err);
    }
  }
);

notificationsRouter.post(
  "/admin/:id/retry",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!canWriteAdminComms(req)) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to retry failed messages."));
        return;
      }

      const notification = await NotificationModel.findById(req.params.id);
      if (!notification) {
        next(NotFoundError("NOTIFICATION_NOT_FOUND", "Notification record not found."));
        return;
      }
      if (notification.deliveryStatus !== "failed") {
        next(BadRequestError("NOT_FAILED", "Only failed notifications can be queued for retry."));
        return;
      }

      notification.deliveryStatus = "pending";
      notification.retryCount = (notification.retryCount || 0) + 1;
      notification.lastError = null;
      await notification.save();

      const jobType =
        notification.channel === "whatsapp" ? "send_whatsapp_notification" : "send_email_notification";
      const retryKey = `retry_${String(notification._id)}_${notification.retryCount}`;
      await BackgroundJobModel.updateOne(
        { dedupeKey: retryKey },
        {
          $setOnInsert: {
            jobType,
            dedupeKey: retryKey,
            payload: { notificationId: String(notification._id) },
            status: "pending",
            runAt: new Date(),
            attempts: 0,
            maxAttempts: 5,
          },
        },
        { upsert: true }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "NOTIFICATION_RETRY_QUEUED",
        resourceType: "notification",
        resourceId: String(notification._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { retryCount: notification.retryCount, channel: notification.channel },
      });

      sendSuccess(req, res, { notification: notification.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
