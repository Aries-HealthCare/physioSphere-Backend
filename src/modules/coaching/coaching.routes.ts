import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AppointmentModel } from "../../database/models/appointment.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudyPlanModel } from "../../database/models/studyPlan.model";
import { UserModel } from "../../database/models/user.model";
import { enqueueJob } from "../../jobs/jobQueue.service";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { createGoogleMeetEventForAppointment } from "../../services/googleCalendar.service";
import { sendAppointmentWhatsAppConfirmation } from "../../services/whatsapp.service";
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/appError";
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

const addSessionSchema = z.object({
  title: z.string().trim().min(2).max(200),
  scheduledAt: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(15).max(240).default(60),
  topic: z.string().trim().min(2).max(300),
  meetingUrl: z.string().trim().max(400).optional(),
  timezone: z.string().trim().max(80).default("Asia/Kolkata"),
});

const addMaterialSchema = z.object({
  title: z.string().trim().min(2).max(200),
  resourceType: z.enum(["pdf", "slides", "video", "reference_link"]).default("pdf"),
  url: z.string().trim().url().max(500),
  description: z.string().trim().max(1000).default(""),
});

const addAssignmentSchema = z.object({
  title: z.string().trim().min(2).max(200),
  instructions: z.string().trim().min(5).max(2000),
  dueDate: z.string().datetime(),
  maxScore: z.coerce.number().int().min(1).max(1000).default(100),
});

const createAppointmentSchema = z.object({
  studentUserId: z.string().trim().optional(),
  hostUserId: z.string().trim().optional().nullable(),
  hostName: z.string().trim().min(2).max(120).optional(),
  hostRole: z.string().trim().min(2).max(80).default("Clinical Mentor"),
  consultationType: z
    .enum([
      "country_guidance",
      "exam_strategy",
      "clinical_mentorship",
      "document_review",
      "coaching_1on1",
    ])
    .default("clinical_mentorship"),
  topic: z.string().trim().min(3).max(240),
  scheduledFor: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(15).max(180).optional(),
  timezone: z.string().trim().min(3).max(80).default("Asia/Kolkata"),
  useConsultationCredit: z.boolean().optional().default(false),
  serviceCode: z.string().trim().max(60).optional(),
  studentNotes: z.string().trim().max(1000).default(""),
});

const updateAppointmentSchema = z.object({
  status: z.enum(["scheduled", "completed", "cancelled", "no_show"]).optional(),
  meetingUrl: z.string().trim().max(300).optional(),
  summaryNotes: z.string().trim().max(2000).optional(),
  cancellationReason: z.string().trim().max(500).optional().nullable(),
});

const rescheduleAppointmentSchema = z.object({
  scheduledFor: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(15).max(180).optional(),
  timezone: z.string().trim().min(3).max(80).optional(),
});

const publishReportSchema = z.object({
  studentVisibleRecommendations: z.string().trim().min(5).max(4000),
  internalNotes: z.string().trim().max(4000).optional().default(""),
  weakSubjects: z.array(z.string().trim().min(1).max(120)).max(20).optional().default([]),
  assignedTasks: z.array(z.string().trim().min(1).max(240)).max(20).optional().default([]),
  recommendedServiceCodes: z.array(z.string().trim().min(1).max(60)).max(15).optional().default([]),
  updatedMilestoneTitle: z.string().trim().max(200).nullable().optional(),
  markCompleted: z.boolean().optional().default(true),
  createStudyTasks: z.boolean().optional().default(true),
});

function sanitizeAppointmentForStudent(doc: Record<string, unknown>): Record<string, unknown> {
  const { internalNotes: _redacted, ...safe } = doc;
  return safe;
}

async function findOverlappingAppointment(params: {
  scheduledFor: Date;
  durationMinutes: number;
  hostUserId: mongoose.Types.ObjectId | null;
  studentUserId: mongoose.Types.ObjectId;
  excludeAppointmentId?: string;
}) {
  const startMs = params.scheduledFor.getTime();
  const endMs = startMs + params.durationMinutes * 60_000;
  const windowStart = new Date(startMs - 24 * 60 * 60_000);
  const windowEnd = new Date(endMs + 24 * 60 * 60_000);

  const partyFilters: Record<string, unknown>[] = [{ studentUserId: params.studentUserId }];
  if (params.hostUserId) {
    partyFilters.push({ hostUserId: params.hostUserId });
  }

  const query: Record<string, unknown> = {
    status: "scheduled",
    scheduledFor: { $gte: windowStart, $lte: windowEnd },
    $or: partyFilters,
  };
  if (params.excludeAppointmentId && mongoose.Types.ObjectId.isValid(params.excludeAppointmentId)) {
    query._id = { $ne: new mongoose.Types.ObjectId(params.excludeAppointmentId) };
  }

  const candidates = await AppointmentModel.find(query)
    .select("scheduledFor durationMinutes hostUserId studentUserId")
    .lean();

  return candidates.find((c) => {
    const existingStart = new Date(c.scheduledFor).getTime();
    const existingEnd = existingStart + (c.durationMinutes || 45) * 60_000;
    return existingStart < endMs && existingEnd > startMs;
  });
}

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
        actionUrl: "/student/coaching/",
        dedupeKey: `coach_enroll_${String(updated._id)}_${studentUserId}`,
      });

      sendSuccess(req, res, { programme: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

coachingRouter.post(
  "/:id/sessions",
  validate({ body: addSessionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "exams:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permission to add online class sessions."));
        return;
      }

      const programme = await CoachingProgrammeModel.findById(req.params.id);
      if (!programme) {
        next(NotFoundError("COACHING_NOT_FOUND", "Coaching programme not found."));
        return;
      }

      const body = req.body as z.infer<typeof addSessionSchema>;
      let meetingUrl = (body.meetingUrl || "").trim();
      let googleCalendarEventId: string | null = null;

      if (!meetingUrl && programme.mentorUserId) {
        const gcalResult = await createGoogleMeetEventForAppointment({
          hostUserId: String(programme.mentorUserId),
          summary: `${programme.title}: ${body.title}`,
          description: body.topic,
          startIso: body.scheduledAt,
          durationMinutes: body.durationMinutes,
          timezone: body.timezone,
          requestIdKey: `cohort-${String(programme._id)}-${crypto.randomBytes(6).toString("hex")}`,
        });
        meetingUrl = gcalResult.meetingUrl;
        googleCalendarEventId = gcalResult.eventId;
      }

      programme.sessions.push({
        title: body.title,
        scheduledAt: new Date(body.scheduledAt),
        durationMinutes: body.durationMinutes,
        topic: body.topic,
        meetingUrl,
        googleCalendarEventId,
        status: "upcoming",
      });
      await programme.save();

      sendSuccess(req, res, { programme: programme.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

coachingRouter.post(
  "/:id/materials",
  validate({ body: addMaterialSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write") &&
          !hasPermission(req.auth!.permissions, "exams:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permission to add study materials."));
        return;
      }

      const programme = await CoachingProgrammeModel.findById(req.params.id);
      if (!programme) {
        next(NotFoundError("COACHING_NOT_FOUND", "Coaching programme not found."));
        return;
      }

      const body = req.body as z.infer<typeof addMaterialSchema>;
      programme.materials.push({
        title: body.title,
        resourceType: body.resourceType,
        url: body.url,
        description: body.description,
        uploadedAt: new Date(),
      });
      await programme.save();

      sendSuccess(req, res, { programme: programme.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

coachingRouter.post(
  "/:id/assignments",
  validate({ body: addAssignmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write") &&
          !hasPermission(req.auth!.permissions, "study_planner:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permission to add cohort assignments."));
        return;
      }

      const programme = await CoachingProgrammeModel.findById(req.params.id);
      if (!programme) {
        next(NotFoundError("COACHING_NOT_FOUND", "Coaching programme not found."));
        return;
      }

      const body = req.body as z.infer<typeof addAssignmentSchema>;
      programme.assignments.push({
        title: body.title,
        instructions: body.instructions,
        dueDate: new Date(body.dueDate),
        maxScore: body.maxScore,
        createdAt: new Date(),
      });
      await programme.save();

      sendSuccess(req, res, { programme: programme.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

async function transitionAppointmentCreditState(
  existing: InstanceType<typeof AppointmentModel>,
  nextStatus: "scheduled" | "completed" | "cancelled" | "no_show",
  actorUserId: string,
  actorAccountType: "admin" | "student"
): Promise<void> {
  if (!existing.entitlementId || existing.creditState === "none") return;

  const ent = await EntitlementModel.findById(existing.entitlementId);
  if (!ent) return;

  const policy = existing.creditConsumptionPolicy || "on_booking";

  if (nextStatus === "completed" && existing.creditState === "reserved") {
    ent.reservedQuantity = Math.max(0, (ent.reservedQuantity || 0) - 1);
    ent.usedCredits = (ent.usedCredits || 0) + 1;
    ent.remainingCredits = Math.max(0, (ent.remainingCredits || 0) - 1);
    if (ent.remainingCredits <= 0) {
      ent.status = "exhausted";
      ent.deliveryStatus = "completed";
    }
    await ent.save();
    existing.creditState = "consumed";
    await recordAuditLog({
      actorUserId,
      actorAccountType,
      action: "CONSULTATION_CREDIT_CONSUMED",
      resourceType: "entitlement",
      resourceId: String(ent._id),
      metadata: { appointmentId: String(existing._id), policy },
    });
  } else if (nextStatus === "cancelled") {
    if (existing.creditState === "reserved") {
      ent.reservedQuantity = Math.max(0, (ent.reservedQuantity || 0) - 1);
      await ent.save();
      existing.creditState = "released";
    } else if (existing.creditState === "consumed") {
      ent.usedCredits = Math.max(0, (ent.usedCredits || 0) - 1);
      ent.remainingCredits = (ent.remainingCredits || 0) + 1;
      if (ent.status === "exhausted" && ent.validUntil > new Date()) {
        ent.status = "active";
        ent.deliveryStatus = "in_progress";
      }
      await ent.save();
      existing.creditState = "released";
    }
    if (existing.creditState === "released") {
      await recordAuditLog({
        actorUserId,
        actorAccountType,
        action: "CONSULTATION_CREDIT_RELEASED",
        resourceType: "entitlement",
        resourceId: String(ent._id),
        metadata: { appointmentId: String(existing._id), reason: existing.cancellationReason || "cancelled" },
      });
    }
  } else if (nextStatus === "no_show" && existing.creditState === "reserved") {
    if (policy === "on_completion_or_no_show") {
      ent.reservedQuantity = Math.max(0, (ent.reservedQuantity || 0) - 1);
      ent.usedCredits = (ent.usedCredits || 0) + 1;
      ent.remainingCredits = Math.max(0, (ent.remainingCredits || 0) - 1);
      if (ent.remainingCredits <= 0) {
        ent.status = "exhausted";
        ent.deliveryStatus = "completed";
      }
      await ent.save();
      existing.creditState = "consumed";
    } else {
      ent.reservedQuantity = Math.max(0, (ent.reservedQuantity || 0) - 1);
      await ent.save();
      existing.creditState = "released";
    }
    await recordAuditLog({
      actorUserId,
      actorAccountType,
      action: "APPOINTMENT_NO_SHOW_CREDIT_HANDLED",
      resourceType: "entitlement",
      resourceId: String(ent._id),
      metadata: { appointmentId: String(existing._id), creditState: existing.creditState, policy },
    });
  }
}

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
      sendSuccess(
        req,
        res,
        {
          appointments: appointments.map((a) =>
            sanitizeAppointmentForStudent(a as unknown as Record<string, unknown>)
          ),
        },
        200
      );
      return;
    }

    const canReadAll =
      hasPermission(req.auth!.permissions, "*") ||
      hasPermission(req.auth!.permissions, "students:read") ||
      hasPermission(req.auth!.permissions, "consultations:read");

    let filter: Record<string, unknown>;
    if (canReadAll) {
      filter = {};
    } else {
      const assignedRows = await MentorAssignmentModel.find({
        mentorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        status: "active",
      })
        .select("studentUserId")
        .lean();
      const assignedIds = assignedRows.map((r) => r.studentUserId);
      filter = {
        $or: [
          { hostUserId: new mongoose.Types.ObjectId(req.auth!.userId) },
          ...(assignedIds.length > 0 ? [{ studentUserId: { $in: assignedIds } }] : []),
        ],
      };
    }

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

      const studentObjId = new mongoose.Types.ObjectId(targetStudentUserId);
      const profile = await StudentProfileModel.findOne({ userId: studentObjId })
        .select("studentId fullName assignedMentorId phoneCountryCode phoneNumber marketingConsent")
        .lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile not found."));
        return;
      }

      let resolvedHostUserId: mongoose.Types.ObjectId | null = null;
      let resolvedHostName = body.hostName || "PhysioSphere Guidance Specialist";
      let resolvedHostRole = body.hostRole;
      let resolvedFeeMinor = 0;

      if (body.hostUserId) {
        resolvedHostUserId = new mongoose.Types.ObjectId(body.hostUserId);
        const hostUser = await UserModel.findOne({
          _id: resolvedHostUserId,
          accountType: "admin",
          status: "active",
          isHiddenOwner: { $ne: true },
        })
          .select("_id")
          .lean();
        if (!hostUser) {
          next(NotFoundError("HOST_NOT_FOUND", "Selected faculty or advisor was not found."));
          return;
        }
        resolvedHostName = await getStaffDisplayName(body.hostUserId);
        const hostProf = await AdminProfileModel.findOne({ userId: resolvedHostUserId })
          .select("designation consultationFeeMinorUnits")
          .lean();
        if (hostProf) {
          resolvedHostRole = hostProf.designation || resolvedHostRole;
          resolvedFeeMinor = hostProf.consultationFeeMinorUnits ?? 99900;
        }
      } else if (req.auth!.accountType === "admin") {
        resolvedHostUserId = new mongoose.Types.ObjectId(req.auth!.userId);
        resolvedHostName = await getStaffDisplayName(req.auth!.userId);
      } else if (profile.assignedMentorId) {
        resolvedHostUserId = profile.assignedMentorId;
        resolvedHostName = await getStaffDisplayName(String(profile.assignedMentorId));
      } else {
        const activeAssign = await MentorAssignmentModel.findOne({
          studentUserId: studentObjId,
          status: "active",
        }).lean();
        if (activeAssign) {
          resolvedHostUserId = activeAssign.mentorUserId;
          resolvedHostName = await getStaffDisplayName(String(activeAssign.mentorUserId));
        }
      }

      const scheduledDate = new Date(body.scheduledFor);
      let resolvedDurationMinutes = body.durationMinutes ?? 45;

      const overlap = await findOverlappingAppointment({
        scheduledFor: scheduledDate,
        durationMinutes: resolvedDurationMinutes,
        hostUserId: resolvedHostUserId,
        studentUserId: studentObjId,
      });
      if (overlap) {
        next(
          ConflictError(
            "APPOINTMENT_TIME_CONFLICT",
            "Selected time slot overlaps an existing scheduled appointment for you or this specialist."
          )
        );
        return;
      }

      let billingStatus: "credit_applied" | "paid" | "admin_booked" | "pending_payment" =
        req.auth!.accountType === "admin" ? "admin_booked" : "pending_payment";
      let entitlementId: mongoose.Types.ObjectId | null = null;
      let linkedServiceCode: string | null = body.serviceCode?.trim().toUpperCase() || null;
      let creditState: "none" | "reserved" | "consumed" | "released" = "none";
      let creditPolicy: "on_booking" | "on_completion" | "on_completion_or_no_show" = "on_booking";

      if (req.auth!.accountType === "student" && body.useConsultationCredit) {
        const now = new Date();
        const candidateEnts = await EntitlementModel.find({
          studentUserId: studentObjId,
          status: "active",
          validUntil: { $gte: now },
          $expr: {
            $gte: [{ $subtract: ["$remainingCredits", { $ifNull: ["$reservedQuantity", 0] }] }, 1],
          },
          $and: [
            {
              $or: [
                { deliveryWorkflowType: { $in: ["consultation", "mentorship_sessions"] } },
                { portalFeatures: { $in: ["appointments", "country_consultation", "mentor_guidance"] } },
                { sourceItemCode: /CONSULT|MENTOR/i },
              ],
            },
            ...(linkedServiceCode
              ? [{ $or: [{ serviceCode: linkedServiceCode }, { sourceItemCode: linkedServiceCode }] }]
              : []),
          ],
        }).sort({ validUntil: 1 });

        const selectedEnt = candidateEnts[0] ?? null;
        if (!selectedEnt) {
          next(
            new AppError(
              402,
              "CONSULTATION_CREDIT_REQUIRED",
              "No available consultation or mentorship credits found on your account."
            )
          );
          return;
        }

        linkedServiceCode =
          selectedEnt.serviceCode || linkedServiceCode || selectedEnt.sourceItemCode;
        const linkedSvc = linkedServiceCode
          ? await ServiceItemModel.findOne({ code: linkedServiceCode }).lean()
          : null;

        creditPolicy =
          linkedSvc?.consultationConfig?.creditConsumptionPolicy ??
          (linkedServiceCode === "GLOBAL-1ON1-CONSULT"
            ? "on_completion_or_no_show"
            : "on_booking");

        if (!body.durationMinutes && linkedSvc?.consultationConfig?.sessionDurationMinutes) {
          resolvedDurationMinutes = linkedSvc.consultationConfig.sessionDurationMinutes;
        }

        if (creditPolicy === "on_booking") {
          const updatedEnt = await EntitlementModel.findOneAndUpdate(
            {
              _id: selectedEnt._id,
              status: "active",
              $expr: {
                $gte: [{ $subtract: ["$remainingCredits", { $ifNull: ["$reservedQuantity", 0] }] }, 1],
              },
            },
            { $inc: { usedCredits: 1, remainingCredits: -1 } },
            { new: true }
          );
          if (!updatedEnt) {
            next(
              new AppError(
                402,
                "CONSULTATION_CREDIT_REQUIRED",
                "Consultation credit is no longer available."
              )
            );
            return;
          }
          if (updatedEnt.remainingCredits <= 0) {
            updatedEnt.status = "exhausted";
            updatedEnt.deliveryStatus = "completed";
            await updatedEnt.save();
          }
          creditState = "consumed";
        } else {
          const reservedEnt = await EntitlementModel.findOneAndUpdate(
            {
              _id: selectedEnt._id,
              status: "active",
              $expr: {
                $gte: [{ $subtract: ["$remainingCredits", { $ifNull: ["$reservedQuantity", 0] }] }, 1],
              },
            },
            { $inc: { reservedQuantity: 1 } },
            { new: true }
          );
          if (!reservedEnt) {
            next(
              new AppError(
                402,
                "CONSULTATION_CREDIT_REQUIRED",
                "Consultation credit is already reserved by another scheduled session."
              )
            );
            return;
          }
          creditState = "reserved";
        }

        billingStatus = "credit_applied";
        entitlementId = selectedEnt._id as mongoose.Types.ObjectId;
      }

      const [studentUser, hostUser] = await Promise.all([
        UserModel.findById(studentObjId).select("email").lean(),
        resolvedHostUserId ? UserModel.findById(resolvedHostUserId).select("email").lean() : null,
      ]);

      const requestIdKey = `appt-${crypto.randomBytes(6).toString("hex")}`;
      const gcal = await createGoogleMeetEventForAppointment({
        hostUserId: resolvedHostUserId ? String(resolvedHostUserId) : null,
        summary: `PhysioSphere Session: ${body.topic}`,
        description: `Consultation Type: ${body.consultationType}\nStudent: ${profile.fullName} (${profile.studentId})`,
        startIso: scheduledDate.toISOString(),
        durationMinutes: resolvedDurationMinutes,
        timezone: body.timezone,
        attendeeEmails: [studentUser?.email || "", hostUser?.email || ""].filter(Boolean),
        requestIdKey,
      });

      const appointment = await AppointmentModel.create({
        studentUserId: studentObjId,
        studentId: profile.studentId,
        hostUserId: resolvedHostUserId,
        hostName: resolvedHostName,
        hostRole: resolvedHostRole,
        consultationType: body.consultationType,
        topic: body.topic,
        scheduledFor: scheduledDate,
        durationMinutes: resolvedDurationMinutes,
        timezone: body.timezone,
        feeMinorUnits: resolvedFeeMinor,
        currency: "INR",
        billingStatus,
        entitlementId,
        serviceCode: linkedServiceCode,
        creditState,
        creditConsumptionPolicy: creditPolicy,
        meetingUrl: gcal.meetingUrl,
        googleCalendarEventId: gcal.eventId,
        googleMeetStatus: gcal.status,
        googleMeetError: gcal.error,
        studentNotes: body.studentNotes,
        status: "scheduled",
        notificationDelivery: {
          emailStatus: "pending",
          whatsappStatus: "pending",
          providerMessageId: null,
          lastError: null,
        },
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: req.auth!.accountType,
        action: "APPOINTMENT_BOOKED",
        resourceType: "appointment",
        resourceId: String(appointment._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          entitlementId: entitlementId ? String(entitlementId) : null,
          serviceCode: linkedServiceCode,
          creditState,
          creditPolicy,
          googleMeetStatus: gcal.status,
        },
      });

      const formattedDuration = resolvedDurationMinutes;
      void formattedDuration;
      if (gcal.status === "pending" && gcal.eventId) {
        await enqueueJob({
          jobType: "sync_google_meet_conference",
          payload: { appointmentId: String(appointment._id) },
          dedupeKey: `sync_meet_${String(appointment._id)}`,
        });
      }

      await createNotification({
        recipientUserId: targetStudentUserId,
        category: "transactional",
        eventType: "appointment_scheduled",
        title: `Appointment Scheduled: ${body.topic}`,
        body: `Scheduled with ${resolvedHostName} on ${scheduledDate.toUTCString()} (${body.timezone}).${
          gcal.meetingUrl ? ` Meet Link: ${gcal.meetingUrl}` : ""
        }`,
        actionUrl: "/student/appointments/",
        dedupeKey: `appt_stu_${String(appointment._id)}`,
        dispatchEmail: true,
      });

      if (resolvedHostUserId) {
        await createNotification({
          recipientUserId: resolvedHostUserId,
          category: "transactional",
          eventType: "appointment_scheduled",
          title: `New Session: ${body.topic} (${profile.fullName})`,
          body: `Scheduled with ${profile.fullName} (${profile.studentId}) on ${scheduledDate.toUTCString()}.`,
          actionUrl: "/admin/mentorship/?tab=appointments",
          dedupeKey: `appt_host_${String(appointment._id)}`,
          dispatchEmail: true,
        });
      }

      const fullPhone =
        profile.phoneCountryCode && profile.phoneNumber
          ? `${profile.phoneCountryCode}${profile.phoneNumber}`
          : null;
      const waResult = await sendAppointmentWhatsAppConfirmation({
        appointmentId: String(appointment._id),
        recipientPhoneE164: fullPhone,
        hasConsent: Boolean(fullPhone),
        recipientName: profile.fullName,
        otherPartyName: resolvedHostName,
        topic: body.topic,
        scheduledForIso: scheduledDate.toISOString(),
        timezone: body.timezone,
        meetingUrl: gcal.meetingUrl,
      });

      await AppointmentModel.updateOne(
        { _id: appointment._id },
        {
          $set: {
            "notificationDelivery.emailStatus": "pending",
            "notificationDelivery.whatsappStatus": waResult.status,
            "notificationDelivery.providerMessageId": waResult.providerMessageId,
            "notificationDelivery.lastError": waResult.error,
          },
        }
      );

      const saved = await AppointmentModel.findById(appointment._id).lean();
      sendSuccess(
        req,
        res,
        {
          appointment:
            req.auth!.accountType === "student" && saved
              ? sanitizeAppointmentForStudent(saved as unknown as Record<string, unknown>)
              : saved,
        },
        201
      );
    } catch (err) {
      next(err);
    }
  }
);

appointmentsRouter.patch(
  "/:id/reschedule",
  validate({ body: rescheduleAppointmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const existing = await AppointmentModel.findById(req.params.id);
      if (!existing) {
        next(NotFoundError("APPOINTMENT_NOT_FOUND", "Appointment not found."));
        return;
      }

      if (req.auth!.accountType === "student") {
        if (String(existing.studentUserId) !== req.auth!.userId) {
          next(ForbiddenError("STUDENT_ISOLATION_DENIED", "You can only reschedule your own appointments."));
          return;
        }
      } else {
        await assertStaffCanAccessStudent(req, existing.studentUserId);
      }

      if (existing.status !== "scheduled") {
        next(BadRequestError("APPOINTMENT_NOT_RESCHEDULABLE", "Only scheduled appointments can be rescheduled."));
        return;
      }

      const body = req.body as z.infer<typeof rescheduleAppointmentSchema>;
      const newDate = new Date(body.scheduledFor);
      const newDuration = body.durationMinutes ?? existing.durationMinutes;

      const overlap = await findOverlappingAppointment({
        scheduledFor: newDate,
        durationMinutes: newDuration,
        hostUserId: existing.hostUserId,
        studentUserId: existing.studentUserId,
        excludeAppointmentId: String(existing._id),
      });
      if (overlap) {
        next(ConflictError("APPOINTMENT_TIME_CONFLICT", "Requested time overlaps another scheduled appointment."));
        return;
      }

      existing.scheduledFor = newDate;
      existing.durationMinutes = newDuration;
      if (body.timezone) existing.timezone = body.timezone;
      existing.rescheduleCount = (existing.rescheduleCount || 0) + 1;
      await existing.save();

      await createNotification({
        recipientUserId: existing.studentUserId,
        category: "transactional",
        eventType: "appointment_rescheduled",
        title: `Appointment Rescheduled: ${existing.topic}`,
        body: `Updated time: ${newDate.toUTCString()} (${existing.timezone}).`,
        actionUrl: "/student/appointments/",
        dedupeKey: `appt_resched_${String(existing._id)}_${existing.rescheduleCount}`,
        dispatchEmail: true,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: req.auth!.accountType,
        action: "APPOINTMENT_RESCHEDULED",
        resourceType: "appointment",
        resourceId: String(existing._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { scheduledFor: newDate.toISOString(), rescheduleCount: existing.rescheduleCount },
      });

      const obj = existing.toObject();
      sendSuccess(
        req,
        res,
        {
          appointment:
            req.auth!.accountType === "student"
              ? sanitizeAppointmentForStudent(obj as unknown as Record<string, unknown>)
              : obj,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

appointmentsRouter.post(
  "/:id/report",
  validate({ body: publishReportSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Only faculty or staff can publish consultation reports."));
        return;
      }
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "guidance:write") &&
        !hasPermission(perms, "consultations:write") &&
        !hasPermission(perms, "students:write")
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permission to publish consultation reports."));
        return;
      }

      const existing = await AppointmentModel.findById(req.params.id);
      if (!existing) {
        next(NotFoundError("APPOINTMENT_NOT_FOUND", "Appointment not found."));
        return;
      }

      await assertStaffCanAccessStudent(req, existing.studentUserId);

      const body = req.body as z.infer<typeof publishReportSchema>;
      const authorName = await getStaffDisplayName(req.auth!.userId);

      existing.consultationReport = {
        published: true,
        publishedAt: new Date(),
        studentVisibleRecommendations: body.studentVisibleRecommendations,
        weakSubjects: body.weakSubjects,
        assignedTasks: body.assignedTasks,
        recommendedServiceCodes: body.recommendedServiceCodes,
        updatedMilestoneTitle: body.updatedMilestoneTitle ?? null,
      };
      existing.summaryNotes = body.studentVisibleRecommendations.slice(0, 2000);
      if (body.internalNotes) {
        existing.internalNotes = body.internalNotes;
      }
      if (body.markCompleted) {
        existing.status = "completed";
        await transitionAppointmentCreditState(
          existing,
          "completed",
          req.auth!.userId,
          "admin"
        );
      }
      await existing.save();

      if (body.internalNotes.trim()) {
        await InternalNoteModel.create({
          studentUserId: existing.studentUserId,
          authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
          authorName,
          confidentialityLevel: "clinical_confidential",
          body: `[Consultation ${existing.topic}] ${body.internalNotes.trim()}`,
          tags: ["consultation_report"],
        });
      }

      await StudentGuidanceModel.create({
        studentUserId: existing.studentUserId,
        authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        authorName,
        category: "coaching",
        title: `Consultation Report: ${existing.topic}`,
        body: body.studentVisibleRecommendations,
        recommendedExamCode: null,
      });

      if (body.createStudyTasks && body.assignedTasks.length > 0) {
        const studentProf = await StudentProfileModel.findOne({ userId: existing.studentUserId })
          .select("targetExamCode")
          .lean();
        const examCategory = (
          EXAM_CATEGORIES.includes(studentProf?.targetExamCode as (typeof EXAM_CATEGORIES)[number])
            ? studentProf?.targetExamCode
            : "CPTE_WRITTEN"
        ) as (typeof EXAM_CATEGORIES)[number];

        let plan = await StudyPlanModel.findOne({
          studentUserId: existing.studentUserId,
          status: "active",
        });
        if (!plan) {
          plan = await StudyPlanModel.create({
            studentUserId: existing.studentUserId,
            studentId: existing.studentId,
            examCategory,
            availableHoursPerWeek: 12,
            recommendationNotice: "Personalised plan generated from your mentor consultation report.",
            weeklyGoals: [],
            tasks: [],
            status: "active",
          });
        }

        const dueAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
        const defaultSubject = body.weakSubjects[0] || "Clinical Reasoning";
        for (const taskTitle of body.assignedTasks) {
          plan.tasks.push({
            title: taskTitle,
            subject: defaultSubject,
            topic: existing.topic,
            taskType: "mentor_task",
            priority: "high",
            dueDate: dueAt,
            estimatedMinutes: 45,
            status: "pending",
            assignedBy: "mentor",
            assignedByUserId: new mongoose.Types.ObjectId(req.auth!.userId),
            completedAt: null,
          });
        }
        await plan.save();
      }

      await createNotification({
        recipientUserId: existing.studentUserId,
        category: "transactional",
        eventType: "consultation_report_published",
        title: `Consultation Report Published: ${existing.topic}`,
        body: `${authorName} published recommendations and ${body.assignedTasks.length} action item(s) for you.`,
        actionUrl: "/student/appointments/",
        dedupeKey: `report_pub_${String(existing._id)}`,
        dispatchEmail: true,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONSULTATION_REPORT_PUBLISHED",
        resourceType: "appointment",
        resourceId: String(existing._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          weakSubjectsCount: body.weakSubjects.length,
          assignedTasksCount: body.assignedTasks.length,
        },
      });

      sendSuccess(req, res, { appointment: existing.toObject() }, 200);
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
      if (typeof body.meetingUrl === "string") existing.meetingUrl = body.meetingUrl;
      if (typeof body.cancellationReason === "string") {
        existing.cancellationReason = body.cancellationReason;
      }
      if (typeof body.summaryNotes === "string" && req.auth!.accountType === "admin") {
        existing.summaryNotes = body.summaryNotes;
      }
      if (body.status && body.status !== existing.status) {
        existing.status = body.status;
        await transitionAppointmentCreditState(
          existing,
          body.status,
          req.auth!.userId,
          req.auth!.accountType
        );
      }
      await existing.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: req.auth!.accountType,
        action: "APPOINTMENT_UPDATED",
        resourceType: "appointment",
        resourceId: String(existing._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { status: existing.status, creditState: existing.creditState },
      });

      const obj = existing.toObject();
      sendSuccess(
        req,
        res,
        {
          appointment:
            req.auth!.accountType === "student"
              ? sanitizeAppointmentForStudent(obj as unknown as Record<string, unknown>)
              : obj,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
