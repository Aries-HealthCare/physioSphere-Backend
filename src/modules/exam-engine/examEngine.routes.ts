import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import * as examEngineService from "./examEngine.service";

const startAttemptSchema = z.object({
  examCode: z.string().trim().min(2),
  confirmedAttemptConsumption: z.boolean(),
});

const autosaveSchema = z.object({
  sessionToken: z.string().trim().min(8),
  questionId: z.string().trim().min(8),
  sectionIndex: z.coerce.number().int().min(0),
  selectedOptionKey: z.string().trim().nullable().optional(),
  isFlagged: z.boolean().optional(),
  eliminatedOptions: z.array(z.string()).optional(),
  highlights: z.array(z.string()).optional(),
  noteText: z.string().max(4000).optional(),
  questionTimeDeltaMs: z.coerce.number().int().min(0).optional(),
  caseViewingTimeDeltaMs: z.coerce.number().int().min(0).optional(),
  isNewVisit: z.boolean().optional(),
  currentQuestionIndex: z.coerce.number().int().min(0).optional(),
});

const lockSectionSchema = z.object({
  sessionToken: z.string().trim().min(8),
});

export const examAttemptsRouter = Router();
export const examResultsRouter = Router();

examAttemptsRouter.use(requireAuth);

examAttemptsRouter.post(
  "/start",
  requireAccountType("student"),
  validate({ body: startAttemptSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await examEngineService.startExaminationAttempt({
        studentUserId: req.auth!.userId,
        ...req.body,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.get(
  "/:attemptId/state",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const state = await examEngineService.getAttemptState(
        String(req.params.attemptId),
        req.auth!.userId
      );
      sendSuccess(req, res, state, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.patch(
  "/:attemptId/answers",
  requireAccountType("student"),
  validate({ body: autosaveSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const saved = await examEngineService.autosaveAttemptAnswer({
        attemptId: String(req.params.attemptId),
        studentUserId: req.auth!.userId,
        ...req.body,
      });
      sendSuccess(req, res, saved, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.post(
  "/:attemptId/takeover-session",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await examEngineService.takeoverAttemptSession(
        String(req.params.attemptId),
        req.auth!.userId
      );
      sendSuccess(req, res, data, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.post(
  "/:attemptId/sections/:sectionIndex/lock",
  requireAccountType("student"),
  validate({ body: lockSectionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await examEngineService.lockSectionAndAdvance({
        attemptId: String(req.params.attemptId),
        studentUserId: req.auth!.userId,
        sectionIndex: Number(req.params.sectionIndex),
        sessionToken: req.body.sessionToken,
      });
      sendSuccess(req, res, data, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.post(
  "/:attemptId/submit",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const attempt = await ExaminationAttemptModel.findOne({
        _id: req.params.attemptId,
        studentUserId: req.auth!.userId,
      })
        .select("_id")
        .lean();
      if (!attempt) {
        next(NotFoundError("ATTEMPT_NOT_FOUND", "Examination attempt not found."));
        return;
      }

      const result = await examEngineService.finalizeAttemptAndScore(
        String(attempt._id),
        "submitted"
      );
      sendSuccess(req, res, { result }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examAttemptsRouter.post(
  "/admin/reconcile-expired",
  requirePermissions("exams:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const finalizedCount = await examEngineService.reconcileExpiredAttempts();
      sendSuccess(req, res, { finalizedCount }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examResultsRouter.use(requireAuth);

examResultsRouter.get(
  "/me",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const results = await ExaminationResultModel.find({
        studentUserId: req.auth!.userId,
      })
        .select("-questionReviews")
        .sort({ scoredAt: -1 })
        .lean();
      sendSuccess(req, res, { results }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examResultsRouter.get(
  "/:attemptId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const attempt = await ExaminationAttemptModel.findById(req.params.attemptId)
        .select("studentUserId status")
        .lean();
      if (!attempt) {
        next(NotFoundError("ATTEMPT_NOT_FOUND", "Examination attempt not found."));
        return;
      }

      if (
        req.auth!.accountType === "student" &&
        String(attempt.studentUserId) !== req.auth!.userId
      ) {
        next(ForbiddenError("RESULT_ACCESS_DENIED", "You can only view your own exam results."));
        return;
      }

      if (attempt.status === "in_progress") {
        next(
          ForbiddenError(
            "RESULT_NOT_RELEASED",
            "Results and rationales are unavailable until the examination is submitted."
          )
        );
        return;
      }

      const result = await ExaminationResultModel.findOne({
        attemptId: attempt._id,
      }).lean();
      if (!result) {
        next(NotFoundError("RESULT_NOT_FOUND", "Examination result not found."));
        return;
      }
      sendSuccess(req, res, { result }, 200);
    } catch (err) {
      next(err);
    }
  }
);
