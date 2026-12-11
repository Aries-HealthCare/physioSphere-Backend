import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { getNextTicketNumber } from "../../database/models/counter.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { SupportTicketModel, type ISupportTicket } from "../../database/models/supportTicket.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { getStaffDisplayName } from "../../utils/studentAccess";
import { createNotification } from "../notifications/notification.service";

const createTicketSchema = z.object({
  category: z
    .enum(["technical", "payment", "documentation", "examination", "pathway", "other"])
    .default("other"),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  subject: z.string().trim().min(4).max(200),
  message: z.string().trim().min(5).max(4000),
});

const replyTicketSchema = z.object({
  body: z.string().trim().min(2).max(4000),
  isInternal: z.boolean().default(false),
  status: z
    .enum(["open", "in_progress", "waiting_on_student", "resolved", "closed"])
    .optional(),
});

function sanitizeTicketForStudent(ticket: ISupportTicket | Record<string, unknown>) {
  const plain =
    typeof (ticket as ISupportTicket).toObject === "function"
      ? (ticket as ISupportTicket).toObject()
      : { ...(ticket as Record<string, unknown>) };

  const msgs = Array.isArray(plain.messages) ? plain.messages : [];
  return {
    ...plain,
    messages: msgs.filter((m: { isInternal?: boolean }) => !m.isInternal),
  };
}

export const supportRouter = Router();
supportRouter.use(requireAuth);

supportRouter.post(
  "/tickets",
  validate({ body: createTicketSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({
        userId: new mongoose.Types.ObjectId(req.auth!.userId),
      })
        .select("studentId fullName")
        .lean();

      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile required to open support ticket."));
        return;
      }

      const body = req.body as z.infer<typeof createTicketSchema>;
      const ticketNumber = await getNextTicketNumber();

      const ticket = await SupportTicketModel.create({
        ticketNumber,
        studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        studentId: profile.studentId,
        category: body.category,
        priority: body.priority,
        subject: body.subject,
        status: "open",
        messages: [
          {
            senderUserId: new mongoose.Types.ObjectId(req.auth!.userId),
            senderAccountType: "student",
            senderName: profile.fullName,
            body: body.message,
            isInternal: false,
            createdAt: new Date(),
          },
        ],
      });

      sendSuccess(req, res, { ticket: sanitizeTicketForStudent(ticket) }, 201);
    } catch (err) {
      next(err);
    }
  }
);

supportRouter.get("/tickets/me", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const tickets = await SupportTicketModel.find({
      studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
    })
      .sort({ updatedAt: -1 })
      .lean();

    sendSuccess(
      req,
      res,
      { tickets: tickets.map((t) => sanitizeTicketForStudent(t)) },
      200
    );
  } catch (err) {
    next(err);
  }
});

supportRouter.get(
  "/tickets",
  requirePermissions("support:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const filter = status ? { status } : {};
      const tickets = await SupportTicketModel.find(filter).sort({ updatedAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { tickets }, 200);
    } catch (err) {
      next(err);
    }
  }
);

supportRouter.post(
  "/tickets/:id/reply",
  validate({ body: replyTicketSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ticket = await SupportTicketModel.findById(req.params.id);
      if (!ticket) {
        next(NotFoundError("TICKET_NOT_FOUND", "Support ticket not found."));
        return;
      }

      const body = req.body as z.infer<typeof replyTicketSchema>;

      if (req.auth!.accountType === "student") {
        if (String(ticket.studentUserId) !== req.auth!.userId) {
          next(ForbiddenError("STUDENT_ISOLATION_DENIED", "You can only reply to your own tickets."));
          return;
        }
        const profile = await StudentProfileModel.findOne({
          userId: new mongoose.Types.ObjectId(req.auth!.userId),
        })
          .select("fullName")
          .lean();

        ticket.messages.push({
          senderUserId: new mongoose.Types.ObjectId(req.auth!.userId),
          senderAccountType: "student",
          senderName: profile?.fullName || "Student",
          body: body.body,
          isInternal: false,
          createdAt: new Date(),
        });
        if (ticket.status === "waiting_on_student") {
          ticket.status = "in_progress";
        }
        await ticket.save();
        sendSuccess(req, res, { ticket: sanitizeTicketForStudent(ticket) }, 200);
        return;
      }

      // Admin reply path
      const { hasPermission } = await import("../../middleware/rbac");
      if (
        !hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "support:write")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Support write permission is required to reply to tickets."
          )
        );
        return;
      }

      const staffName = await getStaffDisplayName(req.auth!.userId);
      ticket.messages.push({
        senderUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        senderAccountType: "admin",
        senderName: staffName,
        body: body.body,
        isInternal: Boolean(body.isInternal),
        createdAt: new Date(),
      });

      if (body.status) {
        ticket.status = body.status;
      } else if (!body.isInternal && ticket.status === "open") {
        ticket.status = "in_progress";
      }
      if (!ticket.assignedToUserId) {
        ticket.assignedToUserId = new mongoose.Types.ObjectId(req.auth!.userId);
      }
      await ticket.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: body.isInternal ? "SUPPORT_INTERNAL_NOTE_ADDED" : "SUPPORT_REPLY_SENT",
        resourceType: "support_ticket",
        resourceId: ticket.ticketNumber,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { status: ticket.status, isInternal: Boolean(body.isInternal) },
      });

      if (!body.isInternal) {
        await createNotification({
          recipientUserId: ticket.studentUserId,
          category: "transactional",
          eventType: "support_update",
          title: `Support Ticket Updated: ${ticket.ticketNumber}`,
          body: `${staffName} replied to "${ticket.subject}".`,
          actionUrl: "/student/support/",
          dedupeKey: `support_reply_${ticket.ticketNumber}_${ticket.messages.length}`,
        });
      }

      sendSuccess(req, res, { ticket }, 200);
    } catch (err) {
      next(err);
    }
  }
);
