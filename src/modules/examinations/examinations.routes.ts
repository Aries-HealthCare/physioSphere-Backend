import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import {
  ExaminationModel,
  type IFrozenQuestionSnapshot,
} from "../../database/models/examination.model";
import {
  ExaminationProfileModel,
  LAYOUT_PROFILES,
} from "../../database/models/examinationProfile.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { QuestionModel } from "../../database/models/question.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, NotFoundError, ValidationAppError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const createExamSchema = z.object({
  examCode: z.string().trim().min(3).max(60),
  title: z.string().trim().min(3).max(200),
  examCategory: z.enum(EXAM_CATEGORIES),
  layoutProfile: z.enum(LAYOUT_PROFILES),
  mode: z.enum(["authentic", "training"]).default("authentic"),
  isFreeDiagnostic: z.boolean().default(false),
  sections: z
    .array(
      z.object({
        sectionIndex: z.coerce.number().int().min(0),
        title: z.string().trim().min(1).max(120),
        durationSeconds: z.coerce.number().int().min(30),
        lockOnSubmit: z.boolean().default(false),
        breakAfterSeconds: z.coerce.number().int().min(0).default(0),
        questionIds: z.array(z.string().trim()).min(1),
      })
    )
    .min(1),
  allowQuestionTimerVisibility: z.boolean().default(true),
  allowBackNavigation: z.boolean().default(true),
  allowFlagging: z.boolean().default(true),
  allowHighlight: z.boolean().default(true),
  allowElimination: z.boolean().default(true),
  allowNotes: z.boolean().default(false),
  internalBenchmarkPercent: z.coerce.number().min(1).max(100).default(65),
});

export async function buildFrozenQuestionSnapshots(
  sections: { sectionIndex: number; questionIds: unknown[] }[],
  unscoredIds: Set<string>
): Promise<IFrozenQuestionSnapshot[]> {
  const allIds = sections.flatMap((s) => s.questionIds.map((id) => String(id)));
  const questions = await QuestionModel.find({ _id: { $in: allIds } }).lean();
  const questionMap = new Map(questions.map((q) => [String(q._id), q]));

  const caseIds = questions
    .map((q) => (q.clinicalCaseId ? String(q.clinicalCaseId) : null))
    .filter((id): id is string => Boolean(id));
  const cases =
    caseIds.length > 0
      ? await ClinicalCaseModel.find({ _id: { $in: caseIds } }).lean()
      : [];
  const caseMap = new Map(cases.map((c) => [String(c._id), c]));

  const snapshots: IFrozenQuestionSnapshot[] = [];

  for (const sec of sections) {
    for (const qidRaw of sec.questionIds) {
      const qid = String(qidRaw);
      const q = questionMap.get(qid);
      if (!q) {
        throw ValidationAppError(`Question '${qid}' does not exist.`, {
          sections: [`Missing question ${qid}`],
        });
      }
      if (q.approvalStatus !== "approved") {
        throw ValidationAppError(
          `Cannot publish examination containing unapproved question '${q.questionCode}' (status: ${q.approvalStatus}).`,
          { unapprovedQuestions: [q.questionCode], code: "UNAPPROVED_QUESTIONS_IN_EXAM" }
        );
      }

      const linkedCase = q.clinicalCaseId
        ? caseMap.get(String(q.clinicalCaseId))
        : null;

      snapshots.push({
        questionId: String(q._id),
        questionCode: q.questionCode,
        sectionIndex: sec.sectionIndex,
        subject: q.subject,
        topic: q.topic,
        clinicalSystem: q.clinicalSystem,
        difficulty: q.difficulty,
        questionType: q.questionType,
        clinicalCase: linkedCase
          ? {
              caseCode: linkedCase.caseCode,
              title: linkedCase.title,
              patientDemographics: linkedCase.patientDemographics,
              clinicalVignette: linkedCase.clinicalVignette,
              clinicalFindings: linkedCase.clinicalFindings,
              investigations: linkedCase.investigations,
              mediaUrls: linkedCase.mediaUrls,
            }
          : null,
        questionText: q.questionText,
        options: q.options,
        correctOptionKey: q.correctOptionKey,
        correctRationale: q.correctRationale,
        distractorExplanations: q.distractorExplanations || {},
        clinicalReferences: q.clinicalReferences || [],
        mediaUrls: q.mediaUrls || [],
        isUnscored: unscoredIds.has(qid),
      });
    }
  }

  return snapshots;
}

export const examinationsRouter = Router();

examinationsRouter.get(
  "/profiles",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profiles = await ExaminationProfileModel.find()
        .sort({ examCategory: 1 })
        .lean();
      sendSuccess(req, res, { profiles }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeAll =
      req.query.includeAll === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "exams:read"));
    const filter: Record<string, unknown> = includeAll ? {} : { status: "published" };

    if (typeof req.query.examCategory === "string" && req.query.examCategory) {
      filter.examCategory = req.query.examCategory.toUpperCase();
    }

    const exams = await ExaminationModel.find(filter)
      .select("-frozenQuestionsSnapshot")
      .sort({ examCategory: 1, createdAt: -1 })
      .lean();

    sendSuccess(
      req,
      res,
      {
        examinations: exams.map((e) => ({
          ...e,
          totalQuestions: e.sections.reduce((acc, s) => acc + s.questionIds.length, 0),
        })),
      },
      200
    );
  } catch (err) {
    next(err);
  }
});

examinationsRouter.post(
  "/",
  requireAuth,
  requirePermissions("exams:write"),
  validate({ body: createExamSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createExamSchema>;
      const totalDurationSeconds = body.sections.reduce(
        (acc, s) => acc + s.durationSeconds,
        0
      );

      const created = await ExaminationModel.create({
        ...body,
        examCode: body.examCode.toUpperCase(),
        totalDurationSeconds,
        status: "draft",
      });

      sendSuccess(req, res, { examination: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.post(
  "/:id/publish",
  requireAuth,
  requirePermissions("exams:publish"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const exam = await ExaminationModel.findById(req.params.id);
      if (!exam) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      if (exam.sections.length === 0 || exam.sections.some((s) => s.questionIds.length === 0)) {
        next(
          BadRequestError(
            "INCOMPLETE_EXAMINATION",
            "Examination must have at least one question in every section before publishing."
          )
        );
        return;
      }

      const unscoredSet = new Set(exam.unscoredQuestionIds.map((id) => String(id)));
      const snapshot = await buildFrozenQuestionSnapshots(exam.sections, unscoredSet);

      exam.frozenQuestionsSnapshot = snapshot;
      exam.publishedSnapshotAt = new Date();
      exam.status = "published";
      await exam.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "EXAMINATION_PUBLISHED",
        resourceType: "examination",
        resourceId: exam.examCode,
        requestId: req.requestId,
        metadata: { questionCount: snapshot.length },
      });

      sendSuccess(req, res, { examination: exam.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
