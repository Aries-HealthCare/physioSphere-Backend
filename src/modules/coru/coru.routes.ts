import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CoruCaseModel } from "../../database/models/coruCase.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const studentUpdateCoruSchema = z.object({
  qualificationRecognition: z
    .object({
      status: z.enum(["not_started", "in_progress", "submitted"]).optional(),
      applicationRef: z.string().trim().max(120).optional(),
      curriculumDocsCompleted: z.boolean().optional(),
      competencySummary: z.string().trim().max(3000).optional(),
    })
    .optional(),
  registrationApplication: z
    .object({
      status: z.enum(["in_progress", "submitted"]).optional(),
      applicationRef: z.string().trim().max(120).optional(),
    })
    .optional(),
  appeal: z
    .object({
      requested: z.boolean().optional(),
      reason: z.string().trim().max(2000).optional(),
    })
    .optional(),
});

const adminUpdateCoruSchema = z.object({
  qualificationRecognition: z
    .object({
      status: z
        .enum([
          "not_started",
          "in_progress",
          "submitted",
          "compensation_measure_required",
          "approved",
          "refused",
        ])
        .optional(),
      compensationMeasureRequired: z.boolean().optional(),
      compensationMeasureDetails: z.string().trim().max(2000).optional(),
      officialOutcome: z.string().trim().max(1000).optional(),
    })
    .optional(),
  registrationApplication: z
    .object({
      status: z
        .enum([
          "locked_until_recognition",
          "eligible",
          "in_progress",
          "submitted",
          "approved",
          "refused",
        ])
        .optional(),
      officialOutcome: z.string().trim().max(1000).optional(),
    })
    .optional(),
  appeal: z
    .object({
      status: z.enum(["none", "submitted", "under_review", "resolved"]).optional(),
      outcome: z.string().trim().max(1000).optional(),
    })
    .optional(),
});

async function getOrInitCoruCase(studentUserId: string, studentId: string) {
  let coru = await CoruCaseModel.findOne({ studentUserId });
  if (!coru) {
    coru = await CoruCaseModel.create({
      studentUserId,
      studentId,
    });
  }
  return coru;
}

export const coruRouter = Router();

coruRouter.use(requireAuth);

coruRouter.get(
  "/me",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }
      const coruCase = await getOrInitCoruCase(req.auth!.userId, profile.studentId);
      sendSuccess(req, res, { coruCase: coruCase.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

coruRouter.patch(
  "/me",
  requireAccountType("student"),
  validate({ body: studentUpdateCoruSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const coruCase = await getOrInitCoruCase(req.auth!.userId, profile.studentId);
      const body = req.body as z.infer<typeof studentUpdateCoruSchema>;

      if (body.qualificationRecognition) {
        Object.assign(coruCase.qualificationRecognition, body.qualificationRecognition);
      }

      // CORU Recognition and Registration must remain distinct: block registration submission until recognition is approved
      if (body.registrationApplication) {
        if (coruCase.qualificationRecognition.status !== "approved") {
          next(
            BadRequestError(
              "CORU_RECOGNITION_REQUIRED",
              "CORU Qualification Recognition must be approved before submitting the CORU Registration application."
            )
          );
          return;
        }
        Object.assign(coruCase.registrationApplication, body.registrationApplication);
      }

      if (body.appeal) {
        Object.assign(coruCase.appeal, body.appeal);
        if (body.appeal.requested && coruCase.appeal.status === "none") {
          coruCase.appeal.status = "submitted";
        }
      }

      await coruCase.save();
      sendSuccess(req, res, { coruCase: coruCase.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

coruRouter.get(
  "/admin/list",
  requirePermissions("documents:review"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cases = await CoruCaseModel.find().sort({ updatedAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { cases }, 200);
    } catch (err) {
      next(err);
    }
  }
);

coruRouter.patch(
  "/admin/:studentId",
  requirePermissions("documents:review"),
  validate({ body: adminUpdateCoruSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const coruCase = await CoruCaseModel.findOne({
        studentId: req.params.studentId,
      });
      if (!coruCase) {
        next(NotFoundError("CORU_CASE_NOT_FOUND", "CORU case not found for student."));
        return;
      }

      const body = req.body as z.infer<typeof adminUpdateCoruSchema>;
      if (body.qualificationRecognition) {
        Object.assign(coruCase.qualificationRecognition, body.qualificationRecognition);
        if (
          body.qualificationRecognition.status === "approved" &&
          coruCase.registrationApplication.status === "locked_until_recognition"
        ) {
          coruCase.registrationApplication.status = "eligible";
        }
      }
      if (body.registrationApplication) {
        Object.assign(coruCase.registrationApplication, body.registrationApplication);
      }
      if (body.appeal) {
        Object.assign(coruCase.appeal, body.appeal);
      }

      coruCase.updatedBy = req.auth!.userId as unknown as typeof coruCase.updatedBy;
      await coruCase.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CORU_CASE_UPDATED",
        resourceType: "coru_case",
        resourceId: coruCase.studentId,
        requestId: req.requestId,
      });

      sendSuccess(req, res, { coruCase: coruCase.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
