import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import {
  EXAM_CATEGORY_TO_COUNTRY,
  ExaminationModel,
  type IFrozenQuestionSnapshot,
} from "../../database/models/examination.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import {
  ExaminationProfileModel,
  LAYOUT_PROFILES,
} from "../../database/models/examinationProfile.model";
import { EXAM_CATEGORIES } from "../../database/models/packageItem.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { QuestionModel } from "../../database/models/question.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { checkEntitlementCoversExam } from "../exam-engine/examEngine.service";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationAppError,
} from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const topicPracticeSetSchema = z.object({
  examCategory: z.enum(EXAM_CATEGORIES).optional(),
  subject: z.string().trim().optional(),
  topic: z.string().trim().optional(),
  clinicalSystem: z.string().trim().optional(),
  difficulty: z.enum(["easy", "moderate", "hard"]).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

const topicPracticeCheckSchema = z.object({
  questionCode: z.string().trim().min(2).max(60),
  selectedOptionKey: z.string().trim().min(1).max(5),
});

const createExamSchema = z.object({
  examCode: z.string().trim().min(3).max(60),
  title: z.string().trim().min(3).max(200),
  examCategory: z.enum(EXAM_CATEGORIES),
  countryCode: z.string().trim().min(2).max(5).optional(),
  bucket: z.coerce.number().int().min(1).max(10).default(1),
  difficultyTier: z.enum(["easy", "moderate", "hard", "hardest"]).default("moderate"),
  validityDays: z.coerce.number().int().min(1).max(730).default(90),
  prices: z
    .array(
      z.object({
        currency: z.enum(["INR", "USD"]),
        amountMinorUnits: z.coerce.number().int().min(100),
        taxRateBps: z.coerce.number().int().min(0).max(5000).default(1800),
      })
    )
    .min(1)
    .default([{ currency: "INR", amountMinorUnits: 99900, taxRateBps: 1800 }]),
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

const updateExamProfileSchema = z.object({
  displayName: z.string().trim().min(3).max(160).optional(),
  testingProvider: z.string().trim().min(2).max(160).optional(),
  officialReferenceUrl: z.string().trim().url().optional(),
  dateReviewed: z.string().trim().min(4).max(40).optional(),
  layoutProfile: z.enum(LAYOUT_PROFILES).optional(),
  defaultQuestionCount: z.coerce.number().int().min(1).max(500).optional(),
  defaultDurationMinutes: z.coerce.number().int().min(5).max(600).optional(),
  defaultSectionsCount: z.coerce.number().int().min(1).max(10).optional(),
  defaultPaperCount: z.coerce.number().int().min(1).max(5).optional(),
  navigationRules: z.string().trim().min(3).max(500).optional(),
  breakPolicy: z.string().trim().min(3).max(500).optional(),
  permittedTools: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  scopeNote: z.string().trim().max(1000).optional(),
});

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

examinationsRouter.patch(
  "/profiles/:examCategory",
  requireAuth,
  requirePermissions("exams:write"),
  validate({ body: updateExamProfileSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const examCategory = String(req.params.examCategory || "").trim().toUpperCase();
      const updated = await ExaminationProfileModel.findOneAndUpdate(
        { examCategory },
        { $set: req.body },
        { new: true }
      ).lean();

      if (!updated) {
        next(
          NotFoundError(
            "EXAM_PROFILE_NOT_FOUND",
            `Examination configuration profile '${examCategory}' not found.`
          )
        );
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "EXAM_PROFILE_UPDATED",
        resourceType: "examination_profile",
        resourceId: examCategory,
        requestId: req.requestId,
        metadata: req.body,
      });

      sendSuccess(req, res, { profile: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.get(
  "/topics/summary",
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchFilter: Record<string, unknown> = { approvalStatus: "approved" };
      if (typeof req.query.examCategory === "string" && req.query.examCategory.trim()) {
        matchFilter.examCategories = req.query.examCategory.trim().toUpperCase();
      }

      const aggregated = await QuestionModel.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: {
              subject: "$subject",
              topic: "$topic",
              clinicalSystem: "$clinicalSystem",
            },
            questionCount: { $sum: 1 },
            easyCount: { $sum: { $cond: [{ $eq: ["$difficulty", "easy"] }, 1, 0] } },
            moderateCount: { $sum: { $cond: [{ $eq: ["$difficulty", "moderate"] }, 1, 0] } },
            hardCount: { $sum: { $cond: [{ $eq: ["$difficulty", "hard"] }, 1, 0] } },
            examCategories: { $addToSet: "$examCategories" },
          },
        },
        { $sort: { "_id.subject": 1, "_id.topic": 1 } },
      ]);

      const topics = aggregated.map((row) => ({
        subject: row._id.subject,
        topic: row._id.topic,
        clinicalSystem: row._id.clinicalSystem,
        questionCount: row.questionCount,
        difficulties: {
          easy: row.easyCount,
          moderate: row.moderateCount,
          hard: row.hardCount,
        },
        examCategories: Array.from(
          new Set((row.examCategories as string[][]).flat())
        ),
      }));

      sendSuccess(req, res, { topics }, 200);
    } catch (err) {
      next(err);
    }
  }
);

async function resolveStudentAllowedCountry(req: Request): Promise<string | null> {
  if (!req.auth || req.auth.accountType !== "student") return null;
  const profile = await StudentProfileModel.findOne({ userId: req.auth.userId })
    .select("destinationDecision targetCountryCode")
    .lean();
  if (!profile || profile.destinationDecision !== "decided" || !profile.targetCountryCode) {
    return null;
  }
  return profile.targetCountryCode.toUpperCase();
}

examinationsRouter.post(
  "/topics/practice-set",
  requireAuth,
  validate({ body: topicPracticeSetSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { examCategory, subject, topic, clinicalSystem, difficulty, limit } =
        req.body as z.infer<typeof topicPracticeSetSchema>;

      const allowedCountry = await resolveStudentAllowedCountry(req);
      if (allowedCountry && examCategory) {
        const mappedCountry = EXAM_CATEGORY_TO_COUNTRY[examCategory];
        if (mappedCountry && mappedCountry !== allowedCountry) {
          next(
            ForbiddenError(
              "COUNTRY_ISOLATION_VIOLATION",
              `Cross-country practice access blocked for destination '${allowedCountry}'.`
            )
          );
          return;
        }
      }

      const filter: Record<string, unknown> = { approvalStatus: "approved" };
      if (allowedCountry) filter.countryCode = allowedCountry;
      if (examCategory) filter.examCategories = examCategory;
      if (subject) filter.subject = subject;
      if (topic) filter.topic = topic;
      if (clinicalSystem) filter.clinicalSystem = clinicalSystem;
      if (difficulty) filter.difficulty = difficulty;

      const totalAvailable = await QuestionModel.countDocuments(filter);
      const questions = await QuestionModel.find(filter)
        .select(
          "questionCode examCategories countryCode subject topic subtopic clinicalSystem competency difficulty cognitiveLevel questionType clinicalCaseId questionText options mediaUrls blueprintTag"
        )
        .limit(limit)
        .lean();

      sendSuccess(req, res, { questions, totalAvailable }, 200);
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.post(
  "/topics/practice-check",
  requireAuth,
  validate({ body: topicPracticeCheckSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { questionCode, selectedOptionKey } = req.body as z.infer<
        typeof topicPracticeCheckSchema
      >;

      const question = await QuestionModel.findOne({
        questionCode: questionCode.toUpperCase(),
        approvalStatus: "approved",
      }).lean();

      if (!question) {
        next(NotFoundError("QUESTION_NOT_FOUND", "Approved practice question not found."));
        return;
      }

      const isCorrect =
        question.correctOptionKey.trim().toUpperCase() === selectedOptionKey.trim().toUpperCase();

      sendSuccess(
        req,
        res,
        {
          questionCode: question.questionCode,
          selectedOptionKey,
          isCorrect,
          correctOptionKey: question.correctOptionKey,
          correctRationale: question.correctRationale,
          distractorExplanations: question.distractorExplanations || {},
          clinicalReferences: question.clinicalReferences || [],
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.get("/", optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeAll =
      req.query.includeAll === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "exams:read"));
    const filter: Record<string, unknown> = includeAll
      ? {}
      : { status: "published", isFreeDiagnostic: false };

    const reqCategory =
      typeof req.query.examCategory === "string" && req.query.examCategory
        ? req.query.examCategory.toUpperCase()
        : null;
    const reqCountry =
      typeof req.query.countryCode === "string" && req.query.countryCode
        ? req.query.countryCode.toUpperCase()
        : null;

    const allowedCountry = await resolveStudentAllowedCountry(req);
    if (allowedCountry) {
      if (reqCountry && reqCountry !== allowedCountry) {
        next(
          ForbiddenError(
            "COUNTRY_ISOLATION_VIOLATION",
            `Cross-country examination access is blocked for your active destination (${allowedCountry}).`
          )
        );
        return;
      }
      if (reqCategory) {
        const mappedCountry =
          EXAM_CATEGORY_TO_COUNTRY[reqCategory as keyof typeof EXAM_CATEGORY_TO_COUNTRY];
        if (mappedCountry && mappedCountry !== allowedCountry) {
          next(
            ForbiddenError(
              "COUNTRY_ISOLATION_VIOLATION",
              `Cross-country examination category '${reqCategory}' is blocked for destination '${allowedCountry}'.`
            )
          );
          return;
        }
      }
      filter.countryCode = allowedCountry;
    } else if (reqCountry) {
      filter.countryCode = reqCountry;
    }

    if (reqCategory) {
      filter.examCategory = reqCategory;
    }

    const exams = await ExaminationModel.find(filter)
      .select("-frozenQuestionsSnapshot")
      .sort({ examCategory: 1, createdAt: -1 })
      .lean();

    const examIds = exams.map((e) => e._id);
    const [attemptCounts, mappingServices, studentEntitlements] = await Promise.all([
      includeAll && examIds.length > 0
        ? ExaminationAttemptModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: { examinationId: { $in: examIds } } },
            { $group: { _id: "$examinationId", count: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
      includeAll
        ? ServiceItemModel.find({
            "mockTestConfig.accessModel": { $exists: true, $ne: "none" },
          })
            .select("code name examCategory mockTestConfig")
            .lean()
        : Promise.resolve([]),
      req.auth?.accountType === "student"
        ? EntitlementModel.find({
            studentUserId: req.auth.userId,
            status: "active",
            validUntil: { $gt: new Date() },
          }).lean()
        : Promise.resolve([]),
    ]);

    const attemptCountMap = new Map(attemptCounts.map((a) => [String(a._id), a.count]));

    const enrichedExams = await Promise.all(
      exams.map(async (e) => {
        const totalQuestions = e.sections.reduce((acc, s) => acc + s.questionIds.length, 0);
        const associatedServiceCodes = includeAll
          ? mappingServices
              .filter((s) => {
                const mt = s.mockTestConfig;
                if (!mt || mt.accessModel === "none") return false;
                if ((mt.mappedExamCodes || []).includes(e.examCode)) return true;
                if (
                  (mt.accessModel === "full_library" ||
                    mt.accessModel === "flexible_credits" ||
                    mt.accessModel === "subscription") &&
                  (!s.examCategory || s.examCategory === e.examCategory)
                ) {
                  return true;
                }
                return false;
              })
              .map((s) => s.code)
          : [];

        let isEntitled: boolean | undefined = undefined;
        let remainingAttemptsForExam: number | null | undefined = undefined;
        let lockedReason: string | null | undefined = undefined;

        if (req.auth?.accountType === "student") {
          isEntitled = false;
          for (const ent of studentEntitlements) {
            const check = await checkEntitlementCoversExam({
              entitlement: ent,
              exam: e,
            });
            if (check.eligible) {
              isEntitled = true;
              remainingAttemptsForExam = check.remainingForExam;
              lockedReason = null;
              break;
            }
            if (!lockedReason && check.reason) lockedReason = check.reason;
          }
          if (!isEntitled && !lockedReason) {
            lockedReason = "Purchase a compatible mock test or package to unlock this examination.";
          }
        }

        return {
          ...e,
          totalQuestions,
          questionCount: totalQuestions,
          durationMinutes: Math.round((e.totalDurationSeconds || 0) / 60),
          attemptCount: attemptCountMap.get(String(e._id)) || 0,
          associatedServiceCodes,
          serviceAssociationCount: associatedServiceCodes.length,
          ...(isEntitled !== undefined
            ? { isEntitled, remainingAttemptsForExam, lockedReason }
            : {}),
        };
      })
    );

    sendSuccess(
      req,
      res,
      {
        examinations: enrichedExams,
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
      if (body.isFreeDiagnostic) {
        next(
          BadRequestError(
            "FREE_MOCK_TESTS_DISABLED",
            "All mock tests must be paid with positive pricing, validity, and country tag."
          )
        );
        return;
      }
      if (
        !body.prices ||
        body.prices.length === 0 ||
        body.prices.some((p) => p.amountMinorUnits <= 0)
      ) {
        next(
          BadRequestError(
            "PAID_EXAM_PRICING_REQUIRED",
            "Every mock examination must include positive paid pricing."
          )
        );
        return;
      }

      const resolvedCountry = (
        body.countryCode ||
        EXAM_CATEGORY_TO_COUNTRY[body.examCategory] ||
        "US"
      ).toUpperCase();

      const totalDurationSeconds = body.sections.reduce(
        (acc, s) => acc + s.durationSeconds,
        0
      );

      const created = await ExaminationModel.create({
        ...body,
        countryCode: resolvedCountry,
        isFreeDiagnostic: false,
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

      if (
        exam.isFreeDiagnostic ||
        !exam.prices ||
        exam.prices.length === 0 ||
        exam.prices.some((p) => p.amountMinorUnits <= 0)
      ) {
        next(
          BadRequestError(
            "PAID_EXAM_PRICING_REQUIRED",
            "Every mock examination must have positive paid pricing before publication."
          )
        );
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

const updateExamSchema = z.object({
  examCode: z.string().trim().min(3).max(60).optional(),
  title: z.string().trim().min(3).max(200).optional(),
  examCategory: z.enum(EXAM_CATEGORIES).optional(),
  countryCode: z.string().trim().min(2).max(5).optional(),
  bucket: z.coerce.number().int().min(1).max(10).optional(),
  difficultyTier: z.enum(["easy", "moderate", "hard", "hardest"]).optional(),
  validityDays: z.coerce.number().int().min(1).max(730).optional(),
  prices: z
    .array(
      z.object({
        currency: z.enum(["INR", "USD"]),
        amountMinorUnits: z.coerce.number().int().min(100),
        taxRateBps: z.coerce.number().int().min(0).max(5000).default(1800),
      })
    )
    .min(1)
    .optional(),
  layoutProfile: z.enum(LAYOUT_PROFILES).optional(),
  mode: z.enum(["authentic", "training"]).optional(),
  isFreeDiagnostic: z.boolean().optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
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
    .min(1)
    .optional(),
  allowQuestionTimerVisibility: z.boolean().optional(),
  allowBackNavigation: z.boolean().optional(),
  allowFlagging: z.boolean().optional(),
  allowHighlight: z.boolean().optional(),
  allowElimination: z.boolean().optional(),
  allowNotes: z.boolean().optional(),
  internalBenchmarkPercent: z.coerce.number().min(1).max(100).optional(),
});

examinationsRouter.get(
  "/:id",
  requireAuth,
  requirePermissions("exams:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id || "");
      if (!mongoose.isValidObjectId(id)) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const exam = await ExaminationModel.findById(id)
        .select("-frozenQuestionsSnapshot")
        .lean();
      if (!exam) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const allQuestionIds = exam.sections.flatMap((s) =>
        s.questionIds.map((qid) => String(qid))
      );
      const questions =
        allQuestionIds.length > 0
          ? await QuestionModel.find({ _id: { $in: allQuestionIds } }).lean()
          : [];
      const qMap = new Map(questions.map((q) => [String(q._id), q]));

      const caseIds = questions
        .map((q) => (q.clinicalCaseId ? String(q.clinicalCaseId) : null))
        .filter((cid): cid is string => Boolean(cid));
      const cases =
        caseIds.length > 0
          ? await ClinicalCaseModel.find({ _id: { $in: caseIds } }).lean()
          : [];
      const caseMap = new Map(cases.map((c) => [String(c._id), c]));

      const resolvedSections = exam.sections.map((sec) => ({
        sectionIndex: sec.sectionIndex,
        title: sec.title,
        durationSeconds: sec.durationSeconds,
        lockOnSubmit: sec.lockOnSubmit,
        breakAfterSeconds: sec.breakAfterSeconds,
        questionIds: sec.questionIds.map((qid) => String(qid)),
        questions: sec.questionIds
          .map((qid) => {
            const q = qMap.get(String(qid));
            if (!q) return null;
            const c = q.clinicalCaseId ? caseMap.get(String(q.clinicalCaseId)) : null;
            return {
              _id: String(q._id),
              questionCode: q.questionCode,
              questionText: q.questionText,
              options: q.options,
              correctOptionKey: q.correctOptionKey,
              correctRationale: q.correctRationale,
              subject: q.subject,
              topic: q.topic,
              clinicalSystem: q.clinicalSystem,
              difficulty: q.difficulty,
              questionType: q.questionType,
              approvalStatus: q.approvalStatus,
              examCategories: q.examCategories,
              countryCode: q.countryCode,
              clinicalCase: c
                ? {
                    _id: String(c._id),
                    caseCode: c.caseCode,
                    title: c.title,
                    patientDemographics: c.patientDemographics,
                    clinicalVignette: c.clinicalVignette,
                  }
                : null,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null),
      }));

      sendSuccess(
        req,
        res,
        {
          examination: {
            ...exam,
            totalQuestions: allQuestionIds.length,
          },
          sections: resolvedSections,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.patch(
  "/:id",
  requireAuth,
  requirePermissions("exams:write"),
  validate({ body: updateExamSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id || "");
      if (!mongoose.isValidObjectId(id)) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const exam = await ExaminationModel.findById(id);
      if (!exam) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const body = req.body as z.infer<typeof updateExamSchema>;
      if (body.isFreeDiagnostic) {
        next(
          BadRequestError(
            "FREE_MOCK_TESTS_DISABLED",
            "All mock tests must remain paid with positive pricing."
          )
        );
        return;
      }
      if (body.prices && body.prices.some((p) => p.amountMinorUnits <= 0)) {
        next(
          BadRequestError(
            "PAID_EXAM_PRICING_REQUIRED",
            "Every mock examination must include positive paid pricing."
          )
        );
        return;
      }

      const previousExamCode = exam.examCode;
      if (body.examCode && body.examCode.toUpperCase() !== exam.examCode) {
        const duplicate = await ExaminationModel.exists({
          examCode: body.examCode.toUpperCase(),
          _id: { $ne: exam._id },
        });
        if (duplicate) {
          next(
            ConflictError(
              "DUPLICATE_EXAM_CODE",
              `Examination code '${body.examCode.toUpperCase()}' already exists.`
            )
          );
          return;
        }
        exam.examCode = body.examCode.toUpperCase();
      }

      if (body.title !== undefined) exam.title = body.title;
      if (body.examCategory !== undefined) {
        exam.examCategory = body.examCategory;
        if (!body.countryCode) {
          exam.countryCode =
            EXAM_CATEGORY_TO_COUNTRY[body.examCategory] || exam.countryCode;
        }
      }
      if (body.countryCode !== undefined) {
        exam.countryCode = body.countryCode.toUpperCase();
      }
      if (body.bucket !== undefined) exam.bucket = body.bucket;
      if (body.difficultyTier !== undefined) exam.difficultyTier = body.difficultyTier;
      if (body.validityDays !== undefined) exam.validityDays = body.validityDays;
      if (body.prices !== undefined) exam.prices = body.prices;
      if (body.layoutProfile !== undefined) exam.layoutProfile = body.layoutProfile;
      if (body.mode !== undefined) exam.mode = body.mode;
      if (body.allowQuestionTimerVisibility !== undefined) {
        exam.allowQuestionTimerVisibility = body.allowQuestionTimerVisibility;
      }
      if (body.allowBackNavigation !== undefined) {
        exam.allowBackNavigation = body.allowBackNavigation;
      }
      if (body.allowFlagging !== undefined) exam.allowFlagging = body.allowFlagging;
      if (body.allowHighlight !== undefined) exam.allowHighlight = body.allowHighlight;
      if (body.allowElimination !== undefined) {
        exam.allowElimination = body.allowElimination;
      }
      if (body.allowNotes !== undefined) exam.allowNotes = body.allowNotes;
      if (body.internalBenchmarkPercent !== undefined) {
        exam.internalBenchmarkPercent = body.internalBenchmarkPercent;
      }
      if (body.sections !== undefined) {
        exam.sections = body.sections.map((s) => ({
          sectionIndex: s.sectionIndex,
          title: s.title,
          durationSeconds: s.durationSeconds,
          lockOnSubmit: s.lockOnSubmit,
          breakAfterSeconds: s.breakAfterSeconds,
          questionIds: s.questionIds.map((qid) => new mongoose.Types.ObjectId(qid)),
        }));
        exam.totalDurationSeconds = body.sections.reduce(
          (acc, s) => acc + s.durationSeconds,
          0
        );
      }

      const nextStatus = body.status ?? exam.status;
      exam.isFreeDiagnostic = false;
      exam.status = nextStatus;

      if (nextStatus === "published") {
        if (exam.sections.length === 0 || exam.sections.some((s) => s.questionIds.length === 0)) {
          next(
            BadRequestError(
              "INCOMPLETE_EXAMINATION",
              "Published examination must contain at least one question per section."
            )
          );
          return;
        }
        const unscoredSet = new Set(exam.unscoredQuestionIds.map((uid) => String(uid)));
        exam.frozenQuestionsSnapshot = await buildFrozenQuestionSnapshots(
          exam.sections,
          unscoredSet
        );
        exam.publishedSnapshotAt = new Date();
      }

      await exam.save();

      await ServiceItemModel.updateOne(
        { code: `MOCK-${previousExamCode}` },
        {
          $set: {
            code: `MOCK-${exam.examCode}`,
            name: exam.title,
            countryCode: exam.countryCode,
            examCategory: exam.examCategory,
            validityDays: exam.validityDays,
            prices: exam.prices,
            status: exam.status === "archived" ? "archived" : exam.status,
          },
        }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "EXAMINATION_UPDATED",
        resourceType: "examination",
        resourceId: exam.examCode,
        requestId: req.requestId,
        metadata: {
          status: exam.status,
          questionCount: exam.sections.reduce((acc, s) => acc + s.questionIds.length, 0),
        },
      });

      const updatedObj = exam.toObject() as unknown as Record<string, unknown>;
      delete updatedObj.frozenQuestionsSnapshot;

      sendSuccess(
        req,
        res,
        {
          examination: {
            ...updatedObj,
            totalQuestions: exam.sections.reduce((acc, s) => acc + s.questionIds.length, 0),
          },
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

examinationsRouter.delete(
  "/:id",
  requireAuth,
  requirePermissions("exams:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id || "");
      if (!mongoose.isValidObjectId(id)) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const exam = await ExaminationModel.findById(id);
      if (!exam) {
        next(NotFoundError("EXAMINATION_NOT_FOUND", "Examination not found."));
        return;
      }

      const hasAttempts = await ExaminationAttemptModel.exists({ examinationId: exam._id });
      const hardRequested = req.query.hard === "true";

      if (hardRequested && !hasAttempts) {
        const examCode = exam.examCode;
        await ExaminationModel.deleteOne({ _id: exam._id });
        await ServiceItemModel.updateOne(
          { code: `MOCK-${examCode}` },
          { $set: { status: "archived" } }
        );
        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "EXAMINATION_DELETED",
          resourceType: "examination",
          resourceId: examCode,
          requestId: req.requestId,
        });
        sendSuccess(req, res, { deleted: true, archived: false, examCode }, 200);
        return;
      }

      exam.status = "archived";
      await exam.save();
      await ServiceItemModel.updateOne(
        { code: `MOCK-${exam.examCode}` },
        { $set: { status: "archived" } }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "EXAMINATION_ARCHIVED",
        resourceType: "examination",
        resourceId: exam.examCode,
        requestId: req.requestId,
      });

      sendSuccess(
        req,
        res,
        { deleted: false, archived: true, examCode: exam.examCode },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
