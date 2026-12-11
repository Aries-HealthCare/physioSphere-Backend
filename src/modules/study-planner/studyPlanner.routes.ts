import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudyPlanModel, type IStudyTask } from "../../database/models/studyPlan.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { assertStaffCanAccessStudent, getStaffDisplayName } from "../../utils/studentAccess";
import { createNotification } from "../notifications/notification.service";

const generatePlanSchema = z.object({
  examCategory: z.enum(EXAM_CATEGORIES),
  targetExamDate: z.string().datetime().optional().nullable(),
  availableHoursPerWeek: z.coerce.number().int().min(2).max(80).default(14),
});

const updateTaskStatusSchema = z.object({
  status: z.enum(["pending", "in_progress", "completed", "missed"]),
});

const addMentorTaskSchema = z.object({
  title: z.string().trim().min(3).max(240),
  subject: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(160),
  taskType: z
    .enum(["revision", "clinical_case", "mock_exam", "coaching", "mentor_task"])
    .default("mentor_task"),
  priority: z.enum(["high", "medium", "low"]).default("high"),
  dueDate: z.string().datetime(),
  estimatedMinutes: z.coerce.number().int().min(10).max(360).default(60),
});

export const studyPlannerRouter = Router();
studyPlannerRouter.use(requireAuth);

studyPlannerRouter.get("/me", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const plans = await StudyPlanModel.find({
      studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
      status: "active",
    })
      .sort({ updatedAt: -1 })
      .lean();
    sendSuccess(req, res, { plans }, 200);
  } catch (err) {
    next(err);
  }
});

studyPlannerRouter.post(
  "/generate",
  validate({ body: generatePlanSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory, targetExamDate, availableHoursPerWeek } = req.body as z.infer<
        typeof generatePlanSchema
      >;
      const userObjId = new mongoose.Types.ObjectId(req.auth!.userId);
      const profile = await StudentProfileModel.findOne({ userId: userObjId })
        .select("studentId")
        .lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile not found."));
        return;
      }

      const [recentResults, recentGuidance] = await Promise.all([
        ExaminationResultModel.find({ studentUserId: userObjId, examCategory })
          .sort({ scoredAt: -1 })
          .limit(5)
          .lean(),
        StudentGuidanceModel.find({ studentUserId: userObjId })
          .sort({ createdAt: -1 })
          .limit(3)
          .lean(),
      ]);

      const weakSubjects = new Set<string>();
      for (const r of recentResults) {
        for (const t of r.weakTopics ?? []) weakSubjects.add(t);
      }
      const focusList =
        weakSubjects.size > 0
          ? Array.from(weakSubjects)
          : ["Musculoskeletal Assessment", "Cardiorespiratory Care", "Neurological Rehabilitation"];

      // Archive previous active plans for this exam category
      await StudyPlanModel.updateMany(
        { studentUserId: userObjId, examCategory, status: "active" },
        { $set: { status: "archived" } }
      );

      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const weeklyGoals = [
        {
          weekNumber: 1,
          focusTopics: focusList.slice(0, 3),
          targetHours: availableHoursPerWeek,
          targetMocks: 1,
        },
        {
          weekNumber: 2,
          focusTopics: [...focusList.slice(0, 2), "Integrated Clinical Cases"],
          targetHours: availableHoursPerWeek,
          targetMocks: 1,
        },
      ];

      const tasks: Omit<IStudyTask, "_id">[] = focusList.slice(0, 4).map((topic, idx) => ({
        title: `Focused ${examCategory} Revision: ${topic}`,
        subject: topic,
        topic,
        taskType: idx % 2 === 0 ? ("revision" as const) : ("clinical_case" as const),
        priority: "high" as const,
        dueDate: new Date(now + (idx + 1) * dayMs),
        estimatedMinutes: Math.max(45, Math.round((availableHoursPerWeek * 60) / 7)),
        status: "pending" as const,
        assignedBy: "system" as const,
        assignedByUserId: null,
        completedAt: null,
      }));

      tasks.push({
        title: `Timed ${examCategory} Full/Sectional Mock Practice`,
        subject: "Comprehensive Blueprint",
        topic: "Exam Pacing & Review",
        taskType: "mock_exam" as const,
        priority: "high" as const,
        dueDate: new Date(now + 6 * dayMs),
        estimatedMinutes: 90,
        status: "pending" as const,
        assignedBy: "system" as const,
        assignedByUserId: null,
        completedAt: null,
      });

      if (recentGuidance.length > 0) {
        tasks.push({
          title: `Review Mentor Guidance: ${recentGuidance[0].title}`,
          subject: "Mentor Feedback",
          topic: "Guided Action Plan",
          taskType: "coaching" as const,
          priority: "medium" as const,
          dueDate: new Date(now + 2 * dayMs),
          estimatedMinutes: 30,
          status: "pending" as const,
          assignedBy: "mentor" as const,
          assignedByUserId: recentGuidance[0].authorUserId,
          completedAt: null,
        });
      }

      const plan = await StudyPlanModel.create({
        studentUserId: userObjId,
        studentId: profile.studentId,
        examCategory,
        targetExamDate: targetExamDate ? new Date(targetExamDate) : null,
        availableHoursPerWeek,
        weeklyGoals,
        tasks,
        status: "active",
      });

      sendSuccess(req, res, { plan }, 201);
    } catch (err) {
      next(err);
    }
  }
);

studyPlannerRouter.patch(
  "/:planId/tasks/:taskId",
  validate({ body: updateTaskStatusSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body as z.infer<typeof updateTaskStatusSchema>;
      const plan = await StudyPlanModel.findById(req.params.planId);
      if (!plan) {
        next(NotFoundError("STUDY_PLAN_NOT_FOUND", "Study plan not found."));
        return;
      }

      if (req.auth!.accountType === "student") {
        if (String(plan.studentUserId) !== req.auth!.userId) {
          next(ForbiddenError("STUDENT_ISOLATION_DENIED", "You can only update your own study plan."));
          return;
        }
      } else {
        await assertStaffCanAccessStudent(req, plan.studentUserId);
      }

      const task = plan.tasks.id(String(req.params.taskId));
      if (!task) {
        next(NotFoundError("STUDY_TASK_NOT_FOUND", "Study task not found."));
        return;
      }

      task.status = status;
      task.completedAt = status === "completed" ? new Date() : null;
      await plan.save();

      sendSuccess(req, res, { plan, task }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studyPlannerRouter.post(
  "/:planId/tasks",
  validate({ body: addMentorTaskSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Only staff or mentors may assign tasks."));
        return;
      }
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "study_planner:write") &&
        !hasPermission(perms, "students:write") &&
        !hasPermission(perms, "guidance:write")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to edit student study plans."
          )
        );
        return;
      }

      const plan = await StudyPlanModel.findById(req.params.planId);
      if (!plan) {
        next(NotFoundError("STUDY_PLAN_NOT_FOUND", "Study plan not found."));
        return;
      }

      await assertStaffCanAccessStudent(req, plan.studentUserId);
      const body = req.body as z.infer<typeof addMentorTaskSchema>;
      const staffName = await getStaffDisplayName(req.auth!.userId);

      plan.tasks.push({
        title: body.title,
        subject: body.subject,
        topic: body.topic,
        taskType: body.taskType,
        priority: body.priority,
        dueDate: new Date(body.dueDate),
        estimatedMinutes: body.estimatedMinutes,
        status: "pending",
        assignedBy: req.auth!.roleKeys.includes("clinical_mentor") ? "mentor" : "admin",
        assignedByUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        completedAt: null,
      });
      await plan.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "STUDY_PLAN_TASK_ASSIGNED",
        resourceType: "study_plan",
        resourceId: String(plan._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { studentUserId: String(plan.studentUserId), title: body.title },
      });

      await createNotification({
        recipientUserId: plan.studentUserId,
        category: "transactional",
        eventType: "study_task_assigned",
        title: "New Study Task Assigned",
        body: `${staffName} added "${body.title}" to your ${plan.examCategory} study plan.`,
        actionUrl: "/student/study-planner/",
        dedupeKey: `study_task_${String(plan._id)}_${plan.tasks.length}_${Date.now()}`,
      });

      sendSuccess(req, res, { plan }, 201);
    } catch (err) {
      next(err);
    }
  }
);
