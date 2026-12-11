import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppointmentModel } from "../../database/models/appointment.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { assertStaffCanAccessStudent, getStaffDisplayName } from "../../utils/studentAccess";
import { createNotification } from "../notifications/notification.service";

const createCoachingSchema = z.object({
  code: z.string().trim().min(2).max(50),
  title: z.string().trim().min(3).max(200),
  examCategory: z.enum(EXAM_CATEGORIES),
  description: z.string().trim().min(10).max(2000),
  scheduleSummary: z.string().trim().min(3).max(240),
  mentorUserId: z.string().trim().optional().nullable(),
  status: z.enum(["draft", "active"]).default("active"),
});

const enrollStudentSchema = z.object({
  studentUserId: z.string().trim().min(10),
});

const createAppointmentSchema = z.object({
  studentUserId: z.string().trim().optional(),
  hostUserId: z.string().trim().optional().nullable(),
  hostName: z.string().trim().min(2).max(120).optional(),
  hostRole: z.string().trim().min(2).max(80).default("Clinical Mentor"),
  topic: z.string().trim().min(3).max(240),
  scheduledFor: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(15).max(180).default(45),
  studentNotes: z.string().trim().max(1000).default(""),
});

const updateAppointmentSchema = z.object({
  status: z.enum(["scheduled", "completed", "cancelled", "no_show"]).optional(),
  meetingUrl: z.string().trim().max(300).optional(),
  summaryNotes: z.string().trim().max(2000).optional(),
});

export const coachingRouter = Router();
coachingRouter.use(requireAuth);

coachingRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filter = req.auth!.accountType === "student" ? { status: "active" } : {};
    const programmes = await CoachingProgrammeModel.find(filter).sort({ createdAt: -1 }).lean();

    const mapped = programmes.map((p) => ({
      ...p,
      enrolledCount: p.enrolledStudentUserIds?.length ?? 0,
      isEnrolled:
        req.auth!.accountType === "student"
          ? (p.enrolledStudentUserIds ?? []).some((id) => String(id) === req.auth!.userId)
          : undefined,
    }));

    sendSuccess(req, res, { programmes: mapped }, 200);
  } catch (err) {
    next(err);
  }
});

coachingRouter.post(
  "/",
  validate({ body: createCoachingSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "exams:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permission to create coaching."));
        return;
      }

      const body = req.body as z.infer<typeof createCoachingSchema>;
      const programme = await CoachingProgrammeModel.create({
        code: body.code.toUpperCase(),
        title: body.title,
        examCategory: body.examCategory,
        description: body.description,
        scheduleSummary: body.scheduleSummary,
        mentorUserId: body.mentorUserId ? new mongoose.Types.ObjectId(body.mentorUserId) : null,
        status: body.status,
      });

      sendSuccess(req, res, { programme }, 201);
    } catch (err) {
      next(err);
    }
  }
);

coachingRouter.post(
  "/:id/enroll",
  validate({ body: enrollStudentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        !hasPermission(req.auth!.permissions, "students:write")
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to enroll students."));
        return;
      }

      const { studentUserId } = req.body as z.infer<typeof enrollStudentSchema>;
      const updated = await CoachingProgrammeModel.findByIdAndUpdate(
        req.params.id,
        { $addToSet: { enrolledStudentUserIds: new mongoose.Types.ObjectId(studentUserId) } },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("COACHING_NOT_FOUND", "Coaching programme not found."));
        return;
      }

      await createNotification({
        recipientUserId: studentUserId,
        category: "transactional",
        eventType: "coaching_enrolled",
        title: `Enrolled in ${updated.title}`,
        body: `Your enrollment in ${updated.title} (${updated.examCategory}) is now active.`,
        actionUrl: "/student/guidance/",
        dedupeKey: `coach_enroll_${String(updated._id)}_${studentUserId}`,
      });

      sendSuccess(req, res, { programme: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

export const appointmentsRouter = Router();
appointmentsRouter.use(requireAuth);

appointmentsRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType === "student") {
      const appointments = await AppointmentModel.find({
        studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
      })
        .sort({ scheduledFor: 1 })
        .lean();
      sendSuccess(req, res, { appointments }, 200);
      return;
    }

    const canReadAll =
      hasPermission(req.auth!.permissions, "*") ||
      hasPermission(req.auth!.permissions, "students:read");
    const filter = canReadAll
      ? {}
      : { hostUserId: new mongoose.Types.ObjectId(req.auth!.userId) };

    const appointments = await AppointmentModel.find(filter)
      .sort({ scheduledFor: 1 })
      .limit(100)
      .lean();
    sendSuccess(req, res, { appointments }, 200);
  } catch (err) {
    next(err);
  }
});

appointmentsRouter.post(
  "/",
  validate({ body: createAppointmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createAppointmentSchema>;
      let targetStudentUserId = req.auth!.userId;

      if (req.auth!.accountType === "admin") {
        if (!body.studentUserId) {
          next(NotFoundError("STUDENT_REQUIRED", "studentUserId is required when booking as staff."));
          return;
        }
        await assertStaffCanAccessStudent(req, body.studentUserId);
        targetStudentUserId = body.studentUserId;
      }

      const profile = await StudentProfileModel.findOne({
        userId: new mongoose.Types.ObjectId(targetStudentUserId),
      })
        .select("studentId assignedMentorId")
        .lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile not found."));
        return;
      }

      let resolvedHostUserId: mongoose.Types.ObjectId | null = null;
      let resolvedHostName = body.hostName || "PhysioSphere Guidance Specialist";

      if (body.hostUserId) {
        resolvedHostUserId = new mongoose.Types.ObjectId(body.hostUserId);
        resolvedHostName = await getStaffDisplayName(body.hostUserId);
      } else if (req.auth!.accountType === "admin") {
        resolvedHostUserId = new mongoose.Types.ObjectId(req.auth!.userId);
        resolvedHostName = await getStaffDisplayName(req.auth!.userId);
      } else if (profile.assignedMentorId) {
        resolvedHostUserId = profile.assignedMentorId;
        resolvedHostName = await getStaffDisplayName(String(profile.assignedMentorId));
      } else {
        const activeAssign = await MentorAssignmentModel.findOne({
          studentUserId: new mongoose.Types.ObjectId(targetStudentUserId),
          status: "active",
        }).lean();
        if (activeAssign) {
          resolvedHostUserId = activeAssign.mentorUserId;
          resolvedHostName = await getStaffDisplayName(String(activeAssign.mentorUserId));
        }
      }

      const appointment = await AppointmentModel.create({
        studentUserId: new mongoose.Types.ObjectId(targetStudentUserId),
        studentId: profile.studentId,
        hostUserId: resolvedHostUserId,
        hostName: resolvedHostName,
        hostRole: body.hostRole,
        topic: body.topic,
        scheduledFor: new Date(body.scheduledFor),
        durationMinutes: body.durationMinutes,
        studentNotes: body.studentNotes,
        status: "scheduled",
      });

      await createNotification({
        recipientUserId: targetStudentUserId,
        category: "transactional",
        eventType: "appointment_scheduled",
        title: `Appointment Scheduled: ${body.topic}`,
        body: `Scheduled with ${resolvedHostName} for ${new Date(body.scheduledFor).toUTCString()}.`,
        actionUrl: "/student/guidance/",
        dedupeKey: `appt_${String(appointment._id)}`,
      });

      sendSuccess(req, res, { appointment }, 201);
    } catch (err) {
      next(err);
    }
  }
);

appointmentsRouter.patch(
  "/:id",
  validate({ body: updateAppointmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const existing = await AppointmentModel.findById(req.params.id);
      if (!existing) {
        next(NotFoundError("APPOINTMENT_NOT_FOUND", "Appointment not found."));
        return;
      }

      if (req.auth!.accountType === "student") {
        if (String(existing.studentUserId) !== req.auth!.userId) {
          next(ForbiddenError("STUDENT_ISOLATION_DENIED", "You can only update your own appointments."));
          return;
        }
      } else {
        await assertStaffCanAccessStudent(req, existing.studentUserId);
      }

      const body = req.body as z.infer<typeof updateAppointmentSchema>;
      if (body.status) existing.status = body.status;
      if (typeof body.meetingUrl === "string") existing.meetingUrl = body.meetingUrl;
      if (typeof body.summaryNotes === "string" && req.auth!.accountType === "admin") {
        existing.summaryNotes = body.summaryNotes;
      }
      await existing.save();

      if (req.auth!.accountType === "admin") {
        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "APPOINTMENT_UPDATED",
          resourceType: "appointment",
          resourceId: String(existing._id),
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { status: existing.status },
        });
      }

      sendSuccess(req, res, { appointment: existing }, 200);
    } catch (err) {
      next(err);
    }
  }
);
