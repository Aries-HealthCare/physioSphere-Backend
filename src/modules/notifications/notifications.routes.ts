import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { NotificationModel } from "../../database/models/notification.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { createNotification } from "./notification.service";

const sendNotificationSchema = z.object({
  recipientUserId: z.string().trim().min(10),
  channel: z.enum(["in_app", "email"]).default("in_app"),
  category: z.enum(["transactional", "marketing"]).default("transactional"),
  eventType: z.string().trim().min(2).max(80).default("admin_notice"),
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(3).max(2000),
  actionUrl: z.string().trim().max(300).optional().nullable(),
  dedupeKey: z.string().trim().max(150).optional().nullable(),
  dispatchEmail: z.boolean().default(false),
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
