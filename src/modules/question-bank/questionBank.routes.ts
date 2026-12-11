import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { QuestionModel } from "../../database/models/question.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ConflictError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const createClinicalCaseSchema = z.object({
  caseCode: z.string().trim().min(3).max(60),
  examCategory: z.enum(EXAM_CATEGORIES),
  title: z.string().trim().min(3).max(200),
  patientDemographics: z.string().trim().min(3).max(500),
  clinicalVignette: z.string().trim().min(10).max(6000),
  clinicalFindings: z.string().trim().max(4000).default(""),
  investigations: z.string().trim().max(4000).default(""),
  mediaUrls: z.array(z.string().trim()).default([]),
});

const createQuestionSchema = z.object({
  questionCode: z.string().trim().min(3).max(60),
  examCategories: z.array(z.enum(EXAM_CATEGORIES)).min(1),
  countryCode: z.string().trim().min(2).max(5),
  subject: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(160),
  subtopic: z.string().trim().max(160).default(""),
  clinicalSystem: z.string().trim().min(2).max(120),
  competency: z.string().trim().max(120).default("Clinical Reasoning"),
  difficulty: z.enum(["easy", "moderate", "hard"]),
  cognitiveLevel: z
    .enum(["recall", "application", "clinical_reasoning"])
    .default("clinical_reasoning"),
  questionType: z
    .enum(["standalone", "case_based", "media_enhanced"])
    .default("standalone"),
  clinicalCaseId: z.string().trim().nullable().optional(),
  questionText: z.string().trim().min(10).max(4000),
  options: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(5),
        text: z.string().trim().min(1).max(1000),
      })
    )
    .min(2)
    .max(6),
  correctOptionKey: z.string().trim().min(1).max(5),
  correctRationale: z.string().trim().min(5).max(3000),
  distractorExplanations: z.record(z.string()).default({}),
  clinicalReferences: z.array(z.string().trim()).default([]),
  mediaUrls: z.array(z.string().trim()).default([]),
  isAiDraft: z.boolean().default(false),
  blueprintTag: z.string().trim().max(100).default("Core"),
});

const approveQuestionSchema = z.object({
  approvalStatus: z.enum(["in_review", "approved", "archived", "retired"]),
});

const bulkImportSchema = z.object({
  questions: z.array(createQuestionSchema).min(1).max(200),
});

function computeContentHash(questionText: string, options: { key: string; text: string }[]): string {
  const normalized = `${questionText.trim().toLowerCase()}|${options
    .map((o) => o.text.trim().toLowerCase())
    .join("|")}`;
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export const questionBankRouter = Router();
export const clinicalCasesRouter = Router();

clinicalCasesRouter.use(requireAuth);

clinicalCasesRouter.get(
  "/",
  requirePermissions("clinical_cases:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cases = await ClinicalCaseModel.find().sort({ createdAt: -1 }).limit(100).lean();
      sendSuccess(req, res, { clinicalCases: cases }, 200);
    } catch (err) {
      next(err);
    }
  }
);

clinicalCasesRouter.post(
  "/",
  requirePermissions("clinical_cases:write"),
  validate({ body: createClinicalCaseSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const created = await ClinicalCaseModel.create({
        ...req.body,
        caseCode: req.body.caseCode.toUpperCase(),
        authorId: req.auth!.userId,
        approvalStatus: "draft",
      });
      sendSuccess(req, res, { clinicalCase: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

clinicalCasesRouter.patch(
  "/:id/approve",
  requirePermissions("clinical_cases:approve"),
  validate({ body: z.object({ approvalStatus: z.enum(["approved", "archived"]) }) }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await ClinicalCaseModel.findByIdAndUpdate(
        req.params.id,
        {
          $set: {
            approvalStatus: req.body.approvalStatus,
            clinicalReviewerId: req.auth!.userId,
          },
        },
        { new: true }
      ).lean();
      if (!updated) {
        next(NotFoundError("CLINICAL_CASE_NOT_FOUND", "Clinical case not found."));
        return;
      }
      sendSuccess(req, res, { clinicalCase: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.use(requireAuth);

questionBankRouter.get(
  "/",
  requirePermissions("questions:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filter: Record<string, unknown> = {};
      if (typeof req.query.examCategory === "string" && req.query.examCategory) {
        filter.examCategories = req.query.examCategory.toUpperCase();
      }
      if (typeof req.query.approvalStatus === "string" && req.query.approvalStatus) {
        filter.approvalStatus = req.query.approvalStatus;
      }
      if (typeof req.query.subject === "string" && req.query.subject) {
        filter.subject = req.query.subject;
      }

      const questions = await QuestionModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(200)
        .lean();
      sendSuccess(req, res, { questions }, 200);
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.post(
  "/",
  requirePermissions("questions:write"),
  validate({ body: createQuestionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createQuestionSchema>;
      const contentHash = computeContentHash(body.questionText, body.options);
      const duplicate = await QuestionModel.findOne({ contentHash }).lean();
      if (duplicate) {
        next(
          ConflictError(
            "DUPLICATE_QUESTION",
            `A question with identical stem and options already exists (${duplicate.questionCode}).`
          )
        );
        return;
      }

      // Questions always start as draft (especially AI-generated drafts) until clinically approved
      const created = await QuestionModel.create({
        ...body,
        questionCode: body.questionCode.toUpperCase(),
        authorId: req.auth!.userId,
        approvalStatus: "draft",
        contentHash,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "QUESTION_CREATED",
        resourceType: "question",
        resourceId: created.questionCode,
        requestId: req.requestId,
      });

      sendSuccess(req, res, { question: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.post(
  "/bulk-import",
  requirePermissions("questions:write"),
  validate({ body: bulkImportSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { questions } = req.body as z.infer<typeof bulkImportSchema>;
      const imported: string[] = [];
      const skippedDuplicates: string[] = [];

      for (const item of questions) {
        const contentHash = computeContentHash(item.questionText, item.options);
        const dup = await QuestionModel.findOne({ contentHash }).lean();
        if (dup) {
          skippedDuplicates.push(item.questionCode);
          continue;
        }
        await QuestionModel.create({
          ...item,
          questionCode: item.questionCode.toUpperCase(),
          authorId: req.auth!.userId,
          approvalStatus: "draft",
          contentHash,
        });
        imported.push(item.questionCode.toUpperCase());
      }

      sendSuccess(req, res, { imported, skippedDuplicates }, 201);
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.patch(
  "/:id/review",
  requirePermissions("questions:approve"),
  validate({ body: approveQuestionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await QuestionModel.findByIdAndUpdate(
        req.params.id,
        {
          $set: {
            approvalStatus: req.body.approvalStatus,
            clinicalReviewerId: req.auth!.userId,
            lastReviewedAt: new Date(),
          },
        },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Question not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "QUESTION_REVIEWED",
        resourceType: "question",
        resourceId: updated.questionCode,
        requestId: req.requestId,
        metadata: { approvalStatus: req.body.approvalStatus },
      });

      sendSuccess(req, res, { question: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);
