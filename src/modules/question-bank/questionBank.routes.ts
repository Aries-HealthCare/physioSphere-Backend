import crypto from "crypto";
import mongoose from "mongoose";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import { ExaminationModel } from "../../database/models/examination.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { QuestionModel } from "../../database/models/question.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, ConflictError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { parseMoodleGift, parseMoodleXml } from "./moodleImport";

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

const moodleImportSchema = z.object({
  format: z.enum(["moodle_xml", "moodle_gift"]),
  content: z.string().trim().min(10).max(1_500_000),
  examCategories: z.array(z.enum(EXAM_CATEGORIES)).min(1),
  countryCode: z.string().trim().min(2).max(5).default("US"),
  subject: z.string().trim().min(2).max(120).default("Physiotherapy"),
  topic: z.string().trim().min(2).max(160).default("General Clinical Practice"),
  clinicalSystem: z.string().trim().min(2).max(120).default("Musculoskeletal"),
  difficulty: z.enum(["easy", "moderate", "hard"]).optional(),
  codePrefix: z.string().trim().min(2).max(20).optional(),
  dryRun: z.boolean().default(false),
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
clinicalCasesRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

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
questionBankRouter.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const updateQuestionSchema = z.object({
  examCategories: z.array(z.enum(EXAM_CATEGORIES)).min(1).optional(),
  countryCode: z.string().trim().min(2).max(5).optional(),
  subject: z.string().trim().min(2).max(120).optional(),
  topic: z.string().trim().min(2).max(160).optional(),
  subtopic: z.string().trim().max(160).optional(),
  clinicalSystem: z.string().trim().min(2).max(120).optional(),
  difficulty: z.enum(["easy", "moderate", "hard"]).optional(),
  questionText: z.string().trim().min(10).max(4000).optional(),
  options: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(5),
        text: z.string().trim().min(1).max(1000),
      })
    )
    .min(2)
    .max(6)
    .optional(),
  correctOptionKey: z.string().trim().min(1).max(5).optional(),
  correctRationale: z.string().trim().min(5).max(3000).optional(),
  clinicalReferences: z.array(z.string().trim()).optional(),
});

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
      if (typeof req.query.difficulty === "string" && req.query.difficulty) {
        filter.difficulty = req.query.difficulty;
      }
      if (typeof req.query.search === "string" && req.query.search.trim()) {
        const re = new RegExp(escapeRegex(req.query.search.trim()), "i");
        filter.$or = [
          { questionCode: re },
          { questionText: re },
          { subject: re },
          { topic: re },
          { "options.text": re },
        ];
      }

      const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
      const limit = Math.min(
        500,
        Math.max(1, Number.parseInt(String(req.query.limit || "50"), 10) || 50)
      );

      const approvedFilter = { ...filter, approvalStatus: "approved" };
      const [questions, total, approvedTotal] = await Promise.all([
        QuestionModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        QuestionModel.countDocuments(filter),
        QuestionModel.countDocuments(approvedFilter),
      ]);

      sendSuccess(
        req,
        res,
        {
          questions,
          total,
          approvedTotal,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.get(
  "/:id",
  requirePermissions("questions:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id || "");
      if (!mongoose.isValidObjectId(id)) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Question not found."));
        return;
      }
      const question = await QuestionModel.findById(id).lean();
      if (!question) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Question not found."));
        return;
      }
      sendSuccess(req, res, { question }, 200);
    } catch (err) {
      next(err);
    }
  }
);

questionBankRouter.patch(
  "/:id",
  requirePermissions("questions:write"),
  validate({ body: updateQuestionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id || "");
      if (!mongoose.isValidObjectId(id)) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Question not found."));
        return;
      }
      const existing = await QuestionModel.findById(id);
      if (!existing) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Question not found."));
        return;
      }

      const body = req.body as z.infer<typeof updateQuestionSchema>;
      const nextText = body.questionText ?? existing.questionText;
      const nextOptions = body.options ?? existing.options;
      const nextHash = computeContentHash(nextText, nextOptions);

      const dup = await QuestionModel.findOne({
        contentHash: nextHash,
        _id: { $ne: existing._id },
      })
        .select("questionCode")
        .lean();
      if (dup) {
        next(
          ConflictError(
            "DUPLICATE_QUESTION",
            `Another question with identical stem and options already exists (${dup.questionCode}).`
          )
        );
        return;
      }

      if (body.examCategories !== undefined) existing.examCategories = body.examCategories;
      if (body.countryCode !== undefined) existing.countryCode = body.countryCode.toUpperCase();
      if (body.subject !== undefined) existing.subject = body.subject;
      if (body.topic !== undefined) existing.topic = body.topic;
      if (body.subtopic !== undefined) existing.subtopic = body.subtopic;
      if (body.clinicalSystem !== undefined) existing.clinicalSystem = body.clinicalSystem;
      if (body.difficulty !== undefined) existing.difficulty = body.difficulty;
      if (body.questionText !== undefined) existing.questionText = body.questionText;
      if (body.options !== undefined) existing.options = body.options;
      if (body.correctOptionKey !== undefined) {
        existing.correctOptionKey = body.correctOptionKey.trim().toUpperCase();
      }
      if (body.correctRationale !== undefined) existing.correctRationale = body.correctRationale;
      if (body.clinicalReferences !== undefined) {
        existing.clinicalReferences = body.clinicalReferences;
      }
      existing.contentHash = nextHash;
      existing.version = (existing.version || 1) + 1;

      await existing.save();

      // Keep frozen snapshots on published mock examinations synchronized with edited question content
      await ExaminationModel.updateMany(
        { "frozenQuestionsSnapshot.questionId": String(existing._id) },
        {
          $set: {
            "frozenQuestionsSnapshot.$[elem].questionText": existing.questionText,
            "frozenQuestionsSnapshot.$[elem].options": existing.options,
            "frozenQuestionsSnapshot.$[elem].correctOptionKey": existing.correctOptionKey,
            "frozenQuestionsSnapshot.$[elem].correctRationale": existing.correctRationale,
            "frozenQuestionsSnapshot.$[elem].subject": existing.subject,
            "frozenQuestionsSnapshot.$[elem].topic": existing.topic,
            "frozenQuestionsSnapshot.$[elem].clinicalSystem": existing.clinicalSystem,
            "frozenQuestionsSnapshot.$[elem].difficulty": existing.difficulty,
            "frozenQuestionsSnapshot.$[elem].clinicalReferences": existing.clinicalReferences,
          },
        },
        { arrayFilters: [{ "elem.questionId": String(existing._id) }] }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "QUESTION_UPDATED",
        resourceType: "question",
        resourceId: existing.questionCode,
        requestId: req.requestId,
        metadata: { version: existing.version },
      });

      sendSuccess(req, res, { question: existing.toObject() }, 200);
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

questionBankRouter.post(
  "/import/moodle",
  requirePermissions("questions:write"),
  validate({ body: moodleImportSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const {
        format,
        content,
        examCategories,
        countryCode,
        subject,
        topic,
        clinicalSystem,
        difficulty,
        codePrefix,
        dryRun,
      } = req.body as z.infer<typeof moodleImportSchema>;

      const parsed =
        format === "moodle_xml"
          ? parseMoodleXml(content, {
              examCategories,
              countryCode,
              subject,
              topic,
              clinicalSystem,
              difficulty,
              codePrefix,
            })
          : parseMoodleGift(content, {
              examCategories,
              countryCode,
              subject,
              topic,
              clinicalSystem,
              difficulty,
              codePrefix,
            });

      const unsafeError = parsed.errors.find((e) =>
        e.reason.includes("UNSAFE_XML_ENTITY_REJECTED")
      );
      if (unsafeError) {
        next(BadRequestError("UNSAFE_XML_ENTITY_REJECTED", unsafeError.reason));
        return;
      }

      const imported: {
        questionCode: string;
        subject: string;
        topic: string;
        approvalStatus: string;
        warnings: string[];
      }[] = [];
      const skippedDuplicates: { questionCode: string; existingCode: string }[] = [];

      for (const item of parsed.questions) {
        const contentHash = computeContentHash(item.questionText, item.options);
        const dup = await QuestionModel.findOne({ contentHash })
          .select("questionCode")
          .lean();
        if (dup) {
          skippedDuplicates.push({
            questionCode: item.questionCode,
            existingCode: dup.questionCode,
          });
          continue;
        }

        let finalCode = item.questionCode.toUpperCase();
        const codeTaken = await QuestionModel.exists({ questionCode: finalCode });
        if (codeTaken) {
          finalCode = `${finalCode.slice(0, 48)}-${crypto
            .randomBytes(2)
            .toString("hex")
            .toUpperCase()}`;
        }

        if (!dryRun) {
          await QuestionModel.create({
            questionCode: finalCode,
            examCategories: item.examCategories,
            countryCode: item.countryCode,
            subject: item.subject,
            topic: item.topic,
            subtopic: item.subtopic,
            clinicalSystem: item.clinicalSystem,
            competency: item.competency,
            difficulty: item.difficulty,
            cognitiveLevel: item.cognitiveLevel,
            questionType: item.questionType,
            questionText: item.questionText,
            options: item.options,
            correctOptionKey: item.correctOptionKey,
            correctRationale: item.correctRationale,
            distractorExplanations: item.distractorExplanations,
            clinicalReferences: item.clinicalReferences,
            mediaUrls: item.mediaUrls,
            isAiDraft: false,
            blueprintTag: item.blueprintTag,
            authorId: req.auth!.userId,
            approvalStatus: "draft",
            contentHash,
          });
        }

        imported.push({
          questionCode: finalCode,
          subject: item.subject,
          topic: item.topic,
          approvalStatus: "draft",
          warnings: item.warnings,
        });
      }

      if (!dryRun && imported.length > 0) {
        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "MOODLE_QUESTIONS_IMPORTED",
          resourceType: "question_bank",
          resourceId: format,
          requestId: req.requestId,
          metadata: {
            format,
            importedCount: imported.length,
            duplicateCount: skippedDuplicates.length,
            errorCount: parsed.errors.length,
            importedCodes: imported.map((i) => i.questionCode),
          },
        });
      }

      sendSuccess(
        req,
        res,
        {
          dryRun,
          format,
          summary: {
            totalParsed: parsed.questions.length,
            importedCount: imported.length,
            duplicateCount: skippedDuplicates.length,
            errorCount: parsed.errors.length,
          },
          imported,
          skippedDuplicates,
          errors: parsed.errors,
        },
        dryRun ? 200 : 201
      );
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
