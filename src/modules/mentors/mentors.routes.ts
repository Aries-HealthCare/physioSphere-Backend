import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../../config/env";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AppointmentModel } from "../../database/models/appointment.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import {
  disconnectGoogleCalendar,
  exchangeGoogleCodeAndSave,
  generateGoogleAuthUrl,
  getGoogleRedirectUri,
  isGoogleCalendarConfigured,
  verifySignedOAuthState,
} from "../../services/googleCalendar.service";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/appError";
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

const updateMentorProfileSchema = z.object({
  qualifications: z.string().trim().max(240).optional(),
  experienceYears: z.coerce.number().int().min(0).max(60).optional(),
  specialisations: z.array(z.string().trim().min(1).max(80)).max(15).optional(),
  assignedCountryCodes: z.array(z.string().trim().min(2).max(5)).max(10).optional(),
  supportedExamCategories: z.array(z.string().trim().min(2).max(40)).max(10).optional(),
  subjects: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  consultationFeeMinorUnits: z.coerce.number().int().min(0).max(10_000_000).optional(),
  currency: z.enum(["INR", "USD"]).optional(),
  timezone: z.string().trim().min(3).max(80).optional(),
  availabilitySlots: z
    .array(
      z.object({
        dayOfWeek: z.coerce.number().int().min(0).max(6),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        isActive: z.boolean().default(true),
      })
    )
    .max(21)
    .optional(),
});

const MENTOR_ROLE_KEYS = [
  "professor",
  "teacher",
  "mentor",
  "counselor",
  "clinical_mentor",
  "country_counsellor",
  "documentation_specialist",
  "operations_admin",
  "super_admin",
] as const;

export const mentorsRouter = Router();

/**
 * Public Google OAuth redirect handler (verified via signed HMAC state, before requireAuth).
 */
mentorsRouter.get(
  "/google-calendar/callback",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const oauthError = typeof req.query.error === "string" ? req.query.error : "";

      if (oauthError) {
        res.redirect(
          `${env.ADMIN_PORTAL_URL.replace(/\/$/, "")}/mentorship/?tab=availability&gcal=error&reason=${encodeURIComponent(oauthError)}`
        );
        return;
      }

      if (!code || !state) {
        next(BadRequestError("MISSING_OAUTH_PARAMS", "Missing code or state parameter from Google."));
        return;
      }

      const { userId } = verifySignedOAuthState(state);
      const { googleEmail } = await exchangeGoogleCodeAndSave(code, userId);

      await recordAuditLog({
        actorUserId: userId,
        actorAccountType: "admin",
        action: "GOOGLE_CALENDAR_CONNECTED",
        resourceType: "admin_profile",
        resourceId: userId,
        requestId: req.requestId,
        metadata: { googleEmail },
      });

      res.redirect(
        `${env.ADMIN_PORTAL_URL.replace(/\/$/, "")}/mentorship/?tab=availability&gcal=connected`
      );
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.use(requireAuth);

mentorsRouter.get(
  "/google-calendar/status",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Staff account required."));
        return;
      }
      const profile = await AdminProfileModel.findOne({ userId: req.auth!.userId })
        .select("googleCalendar")
        .lean();
      sendSuccess(
        req,
        res,
        {
          serverConfigured: isGoogleCalendarConfigured(),
          redirectUri: getGoogleRedirectUri(),
          connected: Boolean(profile?.googleCalendar?.connected),
          calendarId: profile?.googleCalendar?.calendarId || "primary",
          googleEmail: profile?.googleCalendar?.googleEmail ?? null,
          connectedAt: profile?.googleCalendar?.connectedAt ?? null,
          lastSyncError: profile?.googleCalendar?.lastSyncError ?? null,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.get(
  "/google-calendar/auth-url",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Staff account required."));
        return;
      }
      const result = generateGoogleAuthUrl(req.auth!.userId);
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.delete(
  "/google-calendar/disconnect",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Staff account required."));
        return;
      }
      await disconnectGoogleCalendar(req.auth!.userId);
      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "GOOGLE_CALENDAR_DISCONNECTED",
        resourceType: "admin_profile",
        resourceId: req.auth!.userId,
        requestId: req.requestId,
      });
      sendSuccess(req, res, { connected: false }, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.get("/available", async (req: Request, res: Response, next: NextFunction) => {
  try {
    let studentTargetCountry: string | null = null;
    if (req.auth!.accountType === "student") {
      const stuProfile = await StudentProfileModel.findOne({ userId: req.auth!.userId })
        .select("destinationDecision targetCountryCode")
        .lean();
      if (stuProfile?.destinationDecision === "decided" && stuProfile.targetCountryCode) {
        studentTargetCountry = stuProfile.targetCountryCode;
      }
    }

    const staffUsers = await UserModel.find({
      accountType: "admin",
      status: "active",
      isHiddenOwner: { $ne: true },
      roleKeys: {
        $in: [
          "professor",
          "teacher",
          "mentor",
          "counselor",
          "clinical_mentor",
          "country_counsellor",
          "documentation_specialist",
        ],
      },
    })
      .select("email roleKeys")
      .lean();

    const staffIds = staffUsers.map((u) => u._id);
    const now = new Date();
    const [profiles, upcomingAppointments] = await Promise.all([
      AdminProfileModel.find({ userId: { $in: staffIds }, isActive: true })
        .select("-googleCalendar.encryptedAccessToken -googleCalendar.encryptedRefreshToken")
        .lean(),
      AppointmentModel.find({
        hostUserId: { $in: staffIds },
        status: "scheduled",
        scheduledFor: { $gte: now },
      })
        .select("hostUserId scheduledFor durationMinutes")
        .lean(),
    ]);

    const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
    const filtered = staffUsers
      .map((u) => {
        const uid = String(u._id);
        const prof = profileMap.get(uid);
        if (!prof) return null;
        if (
          studentTargetCountry &&
          prof.assignedCountryCodes.length > 0 &&
          !prof.assignedCountryCodes.includes(studentTargetCountry)
        ) {
          return null;
        }
        const bookedSlots = upcomingAppointments
          .filter((a) => String(a.hostUserId) === uid)
          .map((a) => ({
            start: a.scheduledFor,
            end: new Date(new Date(a.scheduledFor).getTime() + a.durationMinutes * 60_000),
          }));

        return {
          userId: uid,
          fullName: prof.fullName,
          designation: prof.designation,
          department: prof.department,
          roleKeys: u.roleKeys,
          qualifications: prof.qualifications || "",
          experienceYears: prof.experienceYears || 0,
          specialisations: prof.specialisations || [],
          assignedCountryCodes: prof.assignedCountryCodes || [],
          supportedExamCategories: prof.supportedExamCategories || [],
          subjects: prof.subjects || [],
          consultationFeeMinorUnits: prof.consultationFeeMinorUnits ?? 99900,
          currency: prof.currency || "INR",
          timezone: prof.timezone || "Asia/Kolkata",
          availabilitySlots: (prof.availabilitySlots || []).filter((s) => s.isActive),
          googleCalendarConnected: Boolean(prof.googleCalendar?.connected),
          bookedSlots,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    sendSuccess(req, res, { professionals: filtered, targetCountryCode: studentTargetCountry }, 200);
  } catch (err) {
    next(err);
  }
});

mentorsRouter.get("/reports", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Staff account required."));
      return;
    }
    const perms = req.auth!.permissions;
    if (
      !hasPermission(perms, "analytics:read") &&
      !hasPermission(perms, "students:read") &&
      !hasPermission(perms, "students:read_assigned") &&
      !hasPermission(perms, "consultations:read")
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions for teaching reports."));
      return;
    }

    const staffUsers = await UserModel.find({
      accountType: "admin",
      status: "active",
      isHiddenOwner: { $ne: true },
      roleKeys: { $in: MENTOR_ROLE_KEYS },
    })
      .select("email roleKeys")
      .lean();
    const staffIds = staffUsers.map((u) => u._id);

    const [profiles, assignments, appointments, programmes] = await Promise.all([
      AdminProfileModel.find({ userId: { $in: staffIds } })
        .select("-googleCalendar.encryptedAccessToken -googleCalendar.encryptedRefreshToken")
        .lean(),
      MentorAssignmentModel.find({ mentorUserId: { $in: staffIds }, status: "active" }).lean(),
      AppointmentModel.find({ hostUserId: { $in: staffIds } }).lean(),
      CoachingProgrammeModel.find().lean(),
    ]);

    const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
    const teachingReports = staffUsers.map((u) => {
      const uid = String(u._id);
      const prof = profileMap.get(uid);
      const hostAppts = appointments.filter((a) => String(a.hostUserId) === uid);
      const completed = hostAppts.filter((a) => a.status === "completed");
      return {
        userId: uid,
        fullName: prof?.fullName ?? u.email,
        designation: prof?.designation ?? "Specialist",
        department: prof?.department ?? "Faculty",
        googleCalendarConnected: Boolean(prof?.googleCalendar?.connected),
        assignedStudents: assignments.filter((a) => String(a.mentorUserId) === uid).length,
        scheduledCount: hostAppts.filter((a) => a.status === "scheduled").length,
        completedCount: completed.length,
        cancelledCount: hostAppts.filter((a) => a.status === "cancelled").length,
        totalTeachingMinutes: completed.reduce((acc, a) => acc + (a.durationMinutes || 0), 0),
        publishedReportsCount: hostAppts.filter((a) => a.consultationReport?.published).length,
      };
    });

    const coachingReports = programmes.map((p) => ({
      programmeId: String(p._id),
      code: p.code,
      title: p.title,
      examCategory: p.examCategory,
      status: p.status,
      enrolledStudents: p.enrolledStudentUserIds?.length ?? 0,
      sessionsCount: p.sessions?.length ?? 0,
      materialsCount: p.materials?.length ?? 0,
      assignmentsCount: p.assignments?.length ?? 0,
    }));

    sendSuccess(
      req,
      res,
      {
        summary: {
          totalFaculty: teachingReports.length,
          connectedGoogleCalendars: teachingReports.filter((t) => t.googleCalendarConnected).length,
          totalScheduledCalls: teachingReports.reduce((s, t) => s + t.scheduledCount, 0),
          totalCompletedCalls: teachingReports.reduce((s, t) => s + t.completedCount, 0),
          totalPublishedReports: teachingReports.reduce((s, t) => s + t.publishedReportsCount, 0),
          totalCohorts: coachingReports.length,
        },
        teachingReports,
        coachingReports,
      },
      200
    );
  } catch (err) {
    next(err);
  }
});

mentorsRouter.get(
  "/",
  requirePermissions("students:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mentorUsers = await UserModel.find({
        accountType: "admin",
        status: "active",
        isHiddenOwner: { $ne: true },
        roleKeys: { $in: MENTOR_ROLE_KEYS },
      })
        .select("email roleKeys")
        .lean();

      const mentorIds = mentorUsers.map((u) => u._id);
      const [profiles, assignments, appointments] = await Promise.all([
        AdminProfileModel.find({ userId: { $in: mentorIds } })
          .select("-googleCalendar.encryptedAccessToken -googleCalendar.encryptedRefreshToken")
          .lean(),
        MentorAssignmentModel.find({ mentorUserId: { $in: mentorIds }, status: "active" }).lean(),
        AppointmentModel.find({ hostUserId: { $in: mentorIds } }).lean(),
      ]);

      const nowMs = Date.now();
      const profileByUser = new Map(profiles.map((p) => [String(p.userId), p]));
      const mentors = mentorUsers.map((u) => {
        const uid = String(u._id);
        const prof = profileByUser.get(uid);
        const hostAppts = appointments.filter((a) => String(a.hostUserId) === uid);
        return {
          userId: uid,
          email: u.email,
          fullName: prof?.fullName ?? u.email,
          designation: prof?.designation ?? "Specialist",
          department: prof?.department ?? "Operations",
          roleKeys: u.roleKeys,
          qualifications: prof?.qualifications ?? "",
          experienceYears: prof?.experienceYears ?? 0,
          specialisations: prof?.specialisations ?? [],
          assignedCountryCodes: prof?.assignedCountryCodes ?? [],
          supportedExamCategories: prof?.supportedExamCategories ?? [],
          subjects: prof?.subjects ?? [],
          consultationFeeMinorUnits: prof?.consultationFeeMinorUnits ?? 99900,
          currency: prof?.currency ?? "INR",
          timezone: prof?.timezone ?? "Asia/Kolkata",
          availabilitySlots: prof?.availabilitySlots ?? [],
          googleCalendarConnected: Boolean(prof?.googleCalendar?.connected),
          googleCalendarEmail: prof?.googleCalendar?.googleEmail ?? null,
          activeAssignedStudents: assignments.filter((a) => String(a.mentorUserId) === uid).length,
          upcomingAppointments: hostAppts.filter(
            (a) => a.status === "scheduled" && new Date(a.scheduledFor).getTime() >= nowMs
          ).length,
          completedAppointments: hostAppts.filter((a) => a.status === "completed").length,
        };
      });

      sendSuccess(req, res, { mentors }, 200);
    } catch (err) {
      next(err);
    }
  }
);

mentorsRouter.patch(
  "/:userId/profile",
  validate({ body: updateMentorProfileSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Staff account required."));
        return;
      }
      const targetUserId = String(req.params.userId);
      const isSelf = req.auth!.userId === targetUserId;
      const canManage =
        hasPermission(req.auth!.permissions, "users:manage") ||
        hasPermission(req.auth!.permissions, "students:write");
      if (!isSelf && !canManage) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission denied to update faculty profile."));
        return;
      }

      const body = req.body as z.infer<typeof updateMentorProfileSchema>;
      const updated = await AdminProfileModel.findOneAndUpdate(
        { userId: new mongoose.Types.ObjectId(targetUserId) },
        { $set: body },
        { new: true }
      )
        .select("-googleCalendar.encryptedAccessToken -googleCalendar.encryptedRefreshToken")
        .lean();

      if (!updated) {
        next(NotFoundError("FACULTY_PROFILE_NOT_FOUND", "Staff profile not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "FACULTY_PROFILE_UPDATED",
        resourceType: "admin_profile",
        resourceId: targetUserId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { updatedFields: Object.keys(body) },
      });

      sendSuccess(req, res, { profile: updated }, 200);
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
        UserModel.findOne({
          _id: mentorObjId,
          accountType: "admin",
          status: "active",
          isHiddenOwner: { $ne: true },
        })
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
