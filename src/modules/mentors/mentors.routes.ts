import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AppointmentModel } from "../../database/models/appointment.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { assertStaffCanAccessStudent, getStaffDisplayName } from "../../utils/studentAccess";
import { createNotification } from "../notifications/notification.service";

const createAssignmentSchema = z.object({
  studentUserId: z.string().trim().min(10),
  mentorUserId: z.string().trim().min(10),
  assignmentRole: z
    .enum(["clinical_mentor", "country_counsellor", "documentation_specialist"])
    .default("clinical_mentor"),
});

const createGuidanceSchema = z.object({
  category: z.enum(["academic", "exam_prep", "pathway", "coaching", "general"]).default("general"),
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(5).max(4000),
  recommendedExamCode: z.string().trim().max(40).optional().nullable(),
});

const createInternalNoteSchema = z.object({
  confidentialityLevel: z
    .enum(["internal_staff", "clinical_confidential"])
    .default("internal_staff"),
  body: z.string().trim().min(3).max(4000),
  tags: z.array(z.string().trim().max(40)).max(10).default([]),
});

export const mentorsRouter = Router();
mentorsRouter.use(requireAuth);

mentorsRouter.get(
  "/",
  requirePermissions("students:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mentorUsers = await UserModel.find({
        accountType: "admin",
        status: "active",
        roleKeys: {
          $in: [
            "clinical_mentor",
            "country_counsellor",
            "documentation_specialist",
            "operations_admin",
            "super_admin",
          ],
        },
      })
        .select("email roleKeys")
        .lean();

      const mentorIds = mentorUsers.map((u) => u._id);
      const [profiles, assignments, upcomingAppointments] = await Promise.all([
        AdminProfileModel.find({ userId: { $in: mentorIds } }).lean(),
        MentorAssignmentModel.find({ mentorUserId: { $in: mentorIds }, status: "active" }).lean(),
        AppointmentModel.find({
          hostUserId: { $in: mentorIds },
          status: "scheduled",
          scheduledFor: { $gte: new Date() },
        }).lean(),
      ]);

      const profileByUser = new Map(profiles.map((p) => [String(p.userId), p]));
      const mentors = mentorUsers.map((u) => {
        const uid = String(u._id);
        const prof = profileByUser.get(uid);
        return {
          userId: uid,
          email: u.email,
          fullName: prof?.fullName ?? u.email,
          designation: prof?.designation ?? "Specialist",
          department: prof?.department ?? "Operations",
          roleKeys: u.roleKeys,
          activeAssignedStudents: assignments.filter((a) => String(a.mentorUserId) === uid).length,
          upcomingAppointments: upcomingAppointments.filter((a) => String(a.hostUserId) === uid)
            .length,
        };
      });

      sendSuccess(req, res, { mentors }, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.post(
  "/assignments",
  validate({ body: createAssignmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "users:manage"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to assign mentors."
          )
        );
        return;
      }

      const { studentUserId, mentorUserId, assignmentRole } = req.body as z.infer<
        typeof createAssignmentSchema
      >;
      const studentObjId = new mongoose.Types.ObjectId(studentUserId);
      const mentorObjId = new mongoose.Types.ObjectId(mentorUserId);

      const [studentProfile, mentorUser] = await Promise.all([
        StudentProfileModel.findOne({ userId: studentObjId }).select("studentId fullName").lean(),
        UserModel.findOne({ _id: mentorObjId, accountType: "admin", status: "active" })
          .select("email roleKeys")
          .lean(),
      ]);

      if (!studentProfile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile not found."));
        return;
      }
      if (!mentorUser) {
        next(NotFoundError("MENTOR_NOT_FOUND", "Mentor/specialist user not found or inactive."));
        return;
      }

      const assignment = await MentorAssignmentModel.findOneAndUpdate(
        { studentUserId: studentObjId, mentorUserId: mentorObjId, status: "active" },
        {
          $setOnInsert: {
            studentUserId: studentObjId,
            mentorUserId: mentorObjId,
            assignedAt: new Date(),
          },
          $set: {
            assignmentRole,
            assignedBy: new mongoose.Types.ObjectId(req.auth!.userId),
            endedAt: null,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();

      if (assignmentRole === "clinical_mentor") {
        await StudentProfileModel.updateOne(
          { userId: studentObjId },
          { $set: { assignedMentorId: mentorObjId } }
        );
      }

      const mentorName = await getStaffDisplayName(mentorUserId);

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "MENTOR_ASSIGNED_TO_STUDENT",
        resourceType: "mentor_assignment",
        resourceId: String(assignment?._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { studentUserId, mentorUserId, assignmentRole },
      });

      await createNotification({
        recipientUserId: studentUserId,
        category: "transactional",
        eventType: "mentor_assigned",
        title: "Mentor Assigned to Your Account",
        body: `${mentorName} has been assigned to support your preparation.`,
        actionUrl: "/student/guidance/",
        dedupeKey: `mentor_assign_${studentUserId}_${mentorUserId}_${assignmentRole}`,
      });

      sendSuccess(req, res, { assignment }, 201);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.get("/my-students", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Mentor or administrator access required."));
      return;
    }

    const canReadAll =
      hasPermission(req.auth!.permissions, "*") ||
      hasPermission(req.auth!.permissions, "students:read");
    const canReadAssigned = hasPermission(req.auth!.permissions, "students:read_assigned");

    if (!canReadAll && !canReadAssigned) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions to view students."));
      return;
    }

    if (canReadAll) {
      const students = await StudentProfileModel.find()
        .sort({ createdAt: -1 })
        .limit(100)
        .select(
          "userId studentId fullName destinationDecision targetCountryCode targetAuthorityCode assignedMentorId createdAt"
        )
        .lean();
      sendSuccess(req, res, { students, scope: "all" }, 200);
      return;
    }

    const activeAssignments = await MentorAssignmentModel.find({
      mentorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
      status: "active",
    })
      .select("studentUserId assignmentRole assignedAt")
      .lean();

    const assignedIds = activeAssignments.map((a) => a.studentUserId);
    const students = await StudentProfileModel.find({ userId: { $in: assignedIds } })
      .select(
        "userId studentId fullName destinationDecision targetCountryCode targetAuthorityCode assignedMentorId createdAt"
      )
      .lean();

    sendSuccess(req, res, { students, scope: "assigned_only" }, 200);
  } catch (err) {
    next(err);
  }
});

/**
 * Student-facing guidance feed. Queries ONLY `student_guidance` — NEVER touches `internal_notes`.
 */
mentorsRouter.get("/guidance/me", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const guidance = await StudentGuidanceModel.find({
      studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
    })
      .sort({ createdAt: -1 })
      .lean();
    sendSuccess(req, res, { guidance }, 200);
  } catch (err) {
    next(err);
  }
});

mentorsRouter.get(
  "/students/:studentUserId/guidance",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId);
      const guidance = await StudentGuidanceModel.find({
        studentUserId: new mongoose.Types.ObjectId(studentUserId),
      })
        .sort({ createdAt: -1 })
        .lean();
      sendSuccess(req, res, { guidance }, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.post(
  "/students/:studentUserId/guidance",
  requirePermissions("guidance:write"),
  validate({ body: createGuidanceSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId);

      const body = req.body as z.infer<typeof createGuidanceSchema>;
      const authorName = await getStaffDisplayName(req.auth!.userId);

      const entry = await StudentGuidanceModel.create({
        studentUserId: new mongoose.Types.ObjectId(studentUserId),
        authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        authorName,
        category: body.category,
        title: body.title,
        body: body.body,
        recommendedExamCode: body.recommendedExamCode ?? null,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "STUDENT_GUIDANCE_PUBLISHED",
        resourceType: "student_guidance",
        resourceId: String(entry._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { studentUserId, category: body.category },
      });

      await createNotification({
        recipientUserId: studentUserId,
        category: "transactional",
        eventType: "mentor_guidance",
        title: `New Mentor Guidance: ${body.title}`,
        body: `${authorName} shared new guidance in your Student Portal.`,
        actionUrl: "/student/guidance/",
        dedupeKey: `guidance_${String(entry._id)}`,
      });

      sendSuccess(req, res, { guidance: entry }, 201);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Strictly confidential staff internal notes. Rejects all student callers with 403.
 */
mentorsRouter.get(
  "/students/:studentUserId/internal-notes",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId);
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "guidance:write") &&
        !hasPermission(perms, "students:read") &&
        !hasPermission(perms, "students:read_assigned") &&
        !hasPermission(perms, "support:write")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to read internal notes."
          )
        );
        return;
      }

      const notes = await InternalNoteModel.find({
        studentUserId: new mongoose.Types.ObjectId(studentUserId),
      })
        .sort({ createdAt: -1 })
        .lean();

      sendSuccess(req, res, { internalNotes: notes }, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.post(
  "/students/:studentUserId/internal-notes",
  validate({ body: createInternalNoteSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId);
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "guidance:write") &&
        !hasPermission(perms, "students:write") &&
        !hasPermission(perms, "students:read_assigned") &&
        !hasPermission(perms, "support:write")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to write internal notes."
          )
        );
        return;
      }

      const body = req.body as z.infer<typeof createInternalNoteSchema>;
      const authorName = await getStaffDisplayName(req.auth!.userId);

      const note = await InternalNoteModel.create({
        studentUserId: new mongoose.Types.ObjectId(studentUserId),
        authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        authorName,
        confidentialityLevel: body.confidentialityLevel,
        body: body.body,
        tags: body.tags,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONFIDENTIAL_INTERNAL_NOTE_ADDED",
        resourceType: "internal_note",
        resourceId: String(note._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          studentUserId,
          confidentialityLevel: body.confidentialityLevel,
        },
      });

      sendSuccess(req, res, { internalNote: note }, 201);
    } catch (err) {
      next(err);
    }
  }
);
