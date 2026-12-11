import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { EXAM_CATEGORIES, type ExamCategory } from "../../database/models/packageItem.model";
import { ReadinessAssessmentModel } from "../../database/models/readinessAssessment.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { assertStaffCanAccessStudent, getStaffDisplayName } from "../../utils/studentAccess";
import { createNotification } from "../notifications/notification.service";
import {
  evaluateStudentReadiness,
  getAdminExaminationAnalytics,
  getStudentPerformanceAnalytics,
} from "./analytics.service";

const examCategoryQuerySchema = z.object({
  examCategory: z.enum(EXAM_CATEGORIES).optional(),
});

const evaluateReadinessSchema = z.object({
  examCategory: z.enum(EXAM_CATEGORIES),
  studentUserId: z.string().trim().optional(),
});

const mentorAssessmentSchema = z.object({
  examCategory: z.enum(EXAM_CATEGORIES),
  assessmentLabel: z.string().trim().min(3).max(120),
  comments: z.string().trim().min(5).max(2000),
});

const regradeSchema = z.object({
  questionCode: z.string().trim().min(2).max(60),
  reason: z.string().trim().min(5).max(500),
  actionTaken: z.enum(["key_corrected", "question_unscored", "documented_only"]),
});

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth);

analyticsRouter.get(
  "/me",
  validate({ query: examCategoryQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory } = req.query as { examCategory?: ExamCategory };
      const analytics = await getStudentPerformanceAnalytics(req.auth!.userId, examCategory);
      sendSuccess(req, res, analytics, 200);
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.get(
  "/examinations",
  requirePermissions("analytics:read"),
  validate({ query: examCategoryQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory } = req.query as { examCategory?: ExamCategory };
      const report = await getAdminExaminationAnalytics(examCategory);
      sendSuccess(req, res, report, 200);
    } catch (err) {
      next(err);
    }
  }
);

analyticsRouter.post(
  "/examinations/:examCode/regrade",
  requirePermissions("exams:write"),
  validate({ body: regradeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof regradeSchema>;
      const examCode = String(req.params.examCode).toUpperCase();
      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "EXAM_QUESTION_REGRADE_LOGGED",
        resourceType: "examination",
        resourceId: examCode,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          questionCode: body.questionCode,
          reason: body.reason,
          actionTaken: body.actionTaken,
          preservesOriginalScores: true,
        },
      });
      sendSuccess(
        req,
        res,
        {
          recorded: true,
          examCode,
          questionCode: body.questionCode,
          preservesOriginalScores: true,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

export const readinessRouter = Router();
readinessRouter.use(requireAuth);

readinessRouter.get(
  "/me",
  validate({ query: examCategoryQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory } = req.query as { examCategory?: ExamCategory };
      if (examCategory) {
        const evaluated = await evaluateStudentReadiness(req.auth!.userId, examCategory);
        sendSuccess(req, res, { assessment: evaluated, assessments: [evaluated] }, 200);
        return;
      }

      const assessments = await ReadinessAssessmentModel.find({
        studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
      })
        .sort({ evaluatedAt: -1 })
        .lean();

      sendSuccess(req, res, { assessments }, 200);
    } catch (err) {
      next(err);
    }
  }
);

readinessRouter.post(
  "/evaluate",
  validate({ body: evaluateReadinessSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory, studentUserId } = req.body as z.infer<
        typeof evaluateReadinessSchema
      >;
      let targetUserId = req.auth!.userId;

      if (studentUserId && studentUserId !== req.auth!.userId) {
        if (req.auth!.accountType !== "admin") {
          next(
            ForbiddenError(
              "STUDENT_ISOLATION_DENIED",
              "Students may only evaluate their own readiness."
            )
          );
          return;
        }
        await assertStaffCanAccessStudent(req, studentUserId);
        targetUserId = studentUserId;
      }

      const assessment = await evaluateStudentReadiness(targetUserId, examCategory);
      sendSuccess(req, res, { assessment }, 200);
    } catch (err) {
      next(err);
    }
  }
);

readinessRouter.post(
  "/:studentUserId/mentor-assessment",
  requirePermissions("guidance:write"),
  validate({ body: mentorAssessmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId);

      const { examCategory, assessmentLabel, comments } = req.body as z.infer<
        typeof mentorAssessmentSchema
      >;
      await evaluateStudentReadiness(studentUserId, examCategory);

      const mentorName = await getStaffDisplayName(req.auth!.userId);
      const updated = await ReadinessAssessmentModel.findOneAndUpdate(
        {
          studentUserId: new mongoose.Types.ObjectId(studentUserId),
          examCategory,
        },
        {
          $set: {
            mentorAssessment: {
              mentorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
              mentorName,
              assessmentLabel,
              comments,
              assessedAt: new Date(),
            },
          },
        },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("READINESS_NOT_FOUND", "Readiness record not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "MENTOR_READINESS_ASSESSMENT_ADDED",
        resourceType: "readiness_assessment",
        resourceId: String(updated._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { studentUserId, examCategory, assessmentLabel },
      });

      await createNotification({
        recipientUserId: studentUserId,
        category: "transactional",
        eventType: "mentor_assessment",
        title: `Mentor Readiness Note Added (${examCategory})`,
        body: `${mentorName} added a readiness evaluation note: "${assessmentLabel}".`,
        actionUrl: "/student/performance/",
        dedupeKey: `mentor_assess_${String(updated._id)}_${Date.now()}`,
      });

      sendSuccess(req, res, { assessment: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);
