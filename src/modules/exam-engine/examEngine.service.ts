import crypto from "crypto";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { EntitlementModel, type IEntitlement } from "../../database/models/entitlement.model";
import {
  EXAM_CATEGORY_TO_COUNTRY,
  ExaminationModel,
  type IFrozenQuestionSnapshot,
} from "../../database/models/examination.model";
import {
  ExaminationAttemptModel,
  type IAttemptSectionState,
  type IExaminationAttempt,
} from "../../database/models/examinationAttempt.model";
import {
  ExaminationResultModel,
  type IBreakdownStat,
} from "../../database/models/examinationResult.model";
import { StudentAnswerModel } from "../../database/models/studentAnswer.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/appError";
import { generateOpaqueToken } from "../../utils/tokens";
import { reconcileExpiredEntitlements } from "../payments/payments.service";

function sanitizeSnapshotForActiveAttempt(
  snapshots: IFrozenQuestionSnapshot[],
  mode: "authentic" | "training"
) {
  return snapshots.map((q) => ({
    questionId: q.questionId,
    questionCode: q.questionCode,
    sectionIndex: q.sectionIndex,
    subject: q.subject,
    topic: q.topic,
    clinicalSystem: q.clinicalSystem,
    difficulty: q.difficulty,
    questionType: q.questionType,
    clinicalCase: q.clinicalCase,
    questionText: q.questionText,
    options: q.options,
    mediaUrls: q.mediaUrls,
    ...(mode === "training" ? { correctRationale: q.correctRationale } : {}),
  }));
}

function computeServerTiming(attempt: IExaminationAttempt) {
  const nowMs = Date.now();
  const remainingExamSeconds = Math.max(
    0,
    Math.floor((attempt.deadlineAt.getTime() - nowMs) / 1000)
  );
  const currentSection = attempt.sectionsState.find(
    (s) => s.sectionIndex === attempt.currentSectionIndex
  );
  const remainingSectionSeconds = currentSection?.deadlineAt
    ? Math.max(0, Math.floor((currentSection.deadlineAt.getTime() - nowMs) / 1000))
    : remainingExamSeconds;

  return {
    serverTimestamp: new Date(nowMs).toISOString(),
    remainingExamSeconds,
    remainingSectionSeconds,
  };
}

function buildBreakdown(
  items: { key: string; isCorrect: boolean }[]
): IBreakdownStat[] {
  const map = new Map<string, { total: number; correct: number }>();
  for (const item of items) {
    const entry = map.get(item.key) || { total: 0, correct: 0 };
    entry.total += 1;
    if (item.isCorrect) entry.correct += 1;
    map.set(item.key, entry);
  }
  return Array.from(map.entries()).map(([label, stat]) => ({
    label,
    total: stat.total,
    correct: stat.correct,
    accuracyPercent:
      stat.total > 0 ? Math.round((stat.correct / stat.total) * 1000) / 10 : 0,
  }));
}

export async function finalizeAttemptAndScore(
  attemptId: string,
  reason: "submitted" | "timed_out"
) {
  const targetStatus = reason === "timed_out" ? "timed_out" : "submitted";

  // Atomic transition from in_progress -> submitted/timed_out so concurrent calls cannot double-score
  const claimed = await ExaminationAttemptModel.findOneAndUpdate(
    { _id: attemptId, status: "in_progress" },
    { $set: { status: targetStatus, submittedAt: new Date() } },
    { new: true }
  );

  if (!claimed) {
    for (let waitAttempt = 0; waitAttempt < 15; waitAttempt += 1) {
      const existingResult = await ExaminationResultModel.findOne({ attemptId }).lean();
      if (existingResult) {
        return existingResult;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const existingAttempt = await ExaminationAttemptModel.findById(attemptId).lean();
    if (!existingAttempt) {
      throw NotFoundError("ATTEMPT_NOT_FOUND", "Examination attempt not found.");
    }
    throw ConflictError("ATTEMPT_ALREADY_FINALIZING", "Attempt is already finalized.");
  }

  const existingResultCheck = await ExaminationResultModel.findOne({
    attemptId: claimed._id,
  }).lean();
  if (existingResultCheck) {
    return existingResultCheck;
  }

  const exam = await ExaminationModel.findById(claimed.examinationId)
    .select("title")
    .lean();
  const answers = await StudentAnswerModel.find({ attemptId: claimed._id }).lean();
  const answerMap = new Map(answers.map((a) => [a.questionId, a]));

  let scoredQuestions = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  const subjectItems: { key: string; isCorrect: boolean }[] = [];
  const systemItems: { key: string; isCorrect: boolean }[] = [];
  const difficultyItems: { key: string; isCorrect: boolean }[] = [];
  const sectionItems: { key: string; isCorrect: boolean }[] = [];
  const questionTimesSec: number[] = [];

  let totalAnswerChanges = 0;
  let changedToCorrect = 0;
  let changedToIncorrect = 0;

  const questionReviews = claimed.frozenQuestionsSnapshot.map((q) => {
    const ans = answerMap.get(q.questionId);
    const selected = ans?.selectedOptionKey ?? null;
    const isCorrect = selected !== null && selected === q.correctOptionKey;
    const timeSpentSec = Math.round(((ans?.cumulativeQuestionTimeMs ?? 0) / 1000) * 10) / 10;
    questionTimesSec.push(timeSpentSec);

    if (ans) {
      totalAnswerChanges += ans.answerChangeCount;
      if (ans.answerChangeCount > 0) {
        if (isCorrect) changedToCorrect += 1;
        else if (selected !== null) changedToIncorrect += 1;
      }
    }

    if (!q.isUnscored) {
      scoredQuestions += 1;
      if (selected === null) {
        unansweredCount += 1;
      } else if (isCorrect) {
        correctCount += 1;
      } else {
        incorrectCount += 1;
      }

      subjectItems.push({ key: q.subject, isCorrect });
      systemItems.push({ key: q.clinicalSystem, isCorrect });
      difficultyItems.push({ key: q.difficulty, isCorrect });
      sectionItems.push({ key: `Section ${q.sectionIndex + 1}`, isCorrect });
    }

    return {
      questionId: q.questionId,
      questionCode: q.questionCode,
      subject: q.subject,
      topic: q.topic,
      questionText: q.questionText,
      options: q.options,
      selectedOptionKey: selected,
      correctOptionKey: q.correctOptionKey,
      isCorrect,
      isUnscored: q.isUnscored,
      correctRationale: q.correctRationale,
      timeSpentSec,
    };
  });

  const percentage =
    scoredQuestions > 0 ? Math.round((correctCount / scoredQuestions) * 1000) / 10 : 0;

  const totalDurationSeconds = claimed.submittedAt
    ? Math.max(
        1,
        Math.round((claimed.submittedAt.getTime() - claimed.startedAt.getTime()) / 1000)
      )
    : 1;

  const nonZeroTimes = questionTimesSec.filter((t) => t > 0);
  const averageQuestionTimeSec =
    questionTimesSec.length > 0
      ? Math.round(
          (questionTimesSec.reduce((a, b) => a + b, 0) / questionTimesSec.length) * 10
        ) / 10
      : 0;
  const fastestQuestionTimeSec = nonZeroTimes.length > 0 ? Math.min(...nonZeroTimes) : 0;
  const slowestQuestionTimeSec = nonZeroTimes.length > 0 ? Math.max(...nonZeroTimes) : 0;

  const topicBuckets = new Map<string, { total: number; correct: number }>();
  for (const r of questionReviews) {
    if (r.isUnscored) continue;
    const t = topicBuckets.get(r.topic) || { total: 0, correct: 0 };
    t.total += 1;
    if (r.isCorrect) t.correct += 1;
    topicBuckets.set(r.topic, t);
  }
  const weakTopics = Array.from(topicBuckets.entries())
    .filter(([, s]) => s.total > 0 && s.correct / s.total < 0.6)
    .map(([topic]) => topic);

  const result = await ExaminationResultModel.create({
    attemptId: claimed._id,
    studentUserId: claimed.studentUserId,
    studentId: claimed.studentId,
    examCode: claimed.examCode,
    examTitle: exam?.title || claimed.examCode,
    examCategory: claimed.examCategory,
    mode: claimed.mode,
    totalQuestions: claimed.frozenQuestionsSnapshot.length,
    scoredQuestions,
    correctCount,
    incorrectCount,
    unansweredCount,
    rawScore: correctCount,
    percentage,
    internalBenchmarkPercent: claimed.internalBenchmarkPercent,
    meetsInternalBenchmark: percentage >= claimed.internalBenchmarkPercent,
    totalDurationSeconds,
    averageQuestionTimeSec,
    fastestQuestionTimeSec,
    slowestQuestionTimeSec,
    subjectBreakdown: buildBreakdown(subjectItems),
    clinicalSystemBreakdown: buildBreakdown(systemItems),
    difficultyBreakdown: buildBreakdown(difficultyItems),
    sectionBreakdown: buildBreakdown(sectionItems),
    answerChangeStats: {
      totalAnswerChanges,
      changedToCorrect,
      changedToIncorrect,
    },
    weakTopics,
    questionReviews,
    scoredAt: new Date(),
  });

  await recordAuditLog({
    actorUserId: claimed.studentUserId,
    actorAccountType: "student",
    action: reason === "timed_out" ? "EXAM_ATTEMPT_TIMED_OUT" : "EXAM_ATTEMPT_SUBMITTED",
    resourceType: "examination_attempt",
    resourceId: claimed.attemptCode,
    metadata: { percentage, correctCount, scoredQuestions },
  });

  return result.toObject();
}

export async function startExaminationAttempt(params: {
  studentUserId: string;
  examCode: string;
  confirmedAttemptConsumption: boolean;
}) {
  if (!params.confirmedAttemptConsumption) {
    throw BadRequestError(
      "CONFIRMATION_REQUIRED",
      "Explicit confirmation is required before starting an examination and consuming an attempt."
    );
  }

  const exam = await ExaminationModel.findOne({
    examCode: params.examCode.trim().toUpperCase(),
    status: "published",
  }).lean();

  if (!exam) {
    throw NotFoundError("EXAMINATION_NOT_FOUND", "Published examination not found.");
  }

  // Resume existing in-progress attempt instead of creating duplicates
  const existingAttempt = await ExaminationAttemptModel.findOne({
    studentUserId: params.studentUserId,
    examinationId: exam._id,
    status: "in_progress",
  });

  if (existingAttempt) {
    if (Date.now() >= existingAttempt.deadlineAt.getTime()) {
      const result = await finalizeAttemptAndScore(
        String(existingAttempt._id),
        "timed_out"
      );
      return { resumed: false, expiredResult: result };
    }
    const answers = await StudentAnswerModel.find({
      attemptId: existingAttempt._id,
    }).lean();
    return {
      resumed: true,
      attempt: buildClientAttemptPayload(existingAttempt, answers),
    };
  }

  const profile = await StudentProfileModel.findOne({
    userId: params.studentUserId,
  }).lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const examCountry = EXAM_CATEGORY_TO_COUNTRY[exam.examCategory] || null;
  if (
    profile.destinationDecision === "decided" &&
    profile.targetCountryCode &&
    examCountry &&
    profile.targetCountryCode.toUpperCase() !== examCountry.toUpperCase()
  ) {
    throw ForbiddenError(
      "COUNTRY_ISOLATION_VIOLATION",
      `Cross-country examination '${exam.examCode}' (${examCountry}) is blocked for your active destination (${profile.targetCountryCode}).`
    );
  }

  let consumedEntitlementId = null;

  await reconcileExpiredEntitlements(params.studentUserId);

  if (exam.isFreeDiagnostic) {
    throw ForbiddenError(
      "FREE_MOCK_TESTS_DISABLED",
      "Free diagnostic examinations are disabled. Only paid mock tests with active credits may be started."
    );
  }

  const creditCheckNow = new Date();
  const candidates = await EntitlementModel.find({
    studentUserId: params.studentUserId,
    status: "active",
    validUntil: { $gt: creditCheckNow },
    $or: [
      { examCategory: exam.examCategory },
      { allowedExamCodes: exam.examCode },
      {
        examCategory: null,
        mockAccessModel: { $in: ["full_library", "subscription", "flexible_credits"] },
      },
    ],
  }).sort({ validUntil: 1 });

  let matchedEntitlement: IEntitlement | null = null;
  let denialReason: string | null = null;
  let hasSameCategoryNonMatching = false;

  for (const cand of candidates) {
    const check = await checkEntitlementCoversExam({
      entitlement: cand,
      exam,
      now: creditCheckNow,
    });
    if (!check.eligible) {
      if (check.reason) denialReason = check.reason;
      if (cand.examCategory === exam.examCategory || (cand.allowedExamCodes?.length ?? 0) > 0) {
        hasSameCategoryNonMatching = true;
      }
      continue;
    }

    // Enforce retake policy if configured
    const retakePolicy = cand.examPermissions?.retakePolicy || "immediate";
    if (retakePolicy !== "immediate") {
      const lastCompleted = await ExaminationAttemptModel.findOne({
        studentUserId: params.studentUserId,
        examinationId: exam._id,
        status: { $in: ["submitted", "timed_out"] },
      })
        .sort({ submittedAt: -1 })
        .lean();

      if (lastCompleted) {
        if (retakePolicy === "admin_reset_only") {
          denialReason = "Retakes require Administrator reset for this examination.";
          hasSameCategoryNonMatching = true;
          continue;
        }
        if (retakePolicy === "cooldown_24h" && lastCompleted.submittedAt) {
          const hrsSince = (creditCheckNow.getTime() - new Date(lastCompleted.submittedAt).getTime()) / 3_600_000;
          if (hrsSince < 24) {
            denialReason = "24-hour retake cooldown applies before starting another attempt.";
            hasSameCategoryNonMatching = true;
            continue;
          }
        }
      }
    }

    const isUnlimited = cand.unlimitedAttempts && (cand.mockAccessModel === "subscription" || cand.mockAccessModel === "full_library");
    const atomicFilter: Record<string, unknown> = {
      _id: cand._id,
      status: "active",
      validUntil: { $gt: creditCheckNow },
      ...(isUnlimited ? {} : { remainingCredits: { $gte: 1 } }),
    };
    const atomicInc: Record<string, number> = {
      usedCredits: 1,
      [`perExamUsage.${exam.examCode}`]: 1,
      ...(isUnlimited ? {} : { remainingCredits: -1 }),
    };

    const claimed = await EntitlementModel.findOneAndUpdate(
      atomicFilter,
      { $inc: atomicInc },
      { new: true }
    );
    if (claimed) {
      matchedEntitlement = claimed;
      break;
    }
  }

  if (matchedEntitlement && matchedEntitlement.activatedAt === null) {
    await EntitlementModel.updateOne(
      { _id: matchedEntitlement._id, activatedAt: null },
      { $set: { activatedAt: creditCheckNow } }
    );
  }

  if (!matchedEntitlement) {
    if (hasSameCategoryNonMatching && denialReason) {
      throw ForbiddenError("EXAM_NOT_INCLUDED_IN_ENTITLEMENT", denialReason);
    }
    throw ForbiddenError(
      "ENTITLEMENT_REQUIRED",
      `Active paid examination credit required for ${exam.examCategory}. Purchase a mock package in Services & Packages first.`
    );
  }

  const isUnlimitedMatched =
    matchedEntitlement.unlimitedAttempts &&
    (matchedEntitlement.mockAccessModel === "subscription" ||
      matchedEntitlement.mockAccessModel === "full_library");

  if (!isUnlimitedMatched && matchedEntitlement.remainingCredits <= 0) {
    await EntitlementModel.updateOne(
      { _id: matchedEntitlement._id },
      { $set: { status: "exhausted" } }
    );
  }
  consumedEntitlementId = matchedEntitlement._id;

  const now = new Date();
  const totalDeadline = new Date(now.getTime() + exam.totalDurationSeconds * 1000);
  const firstSectionDuration = exam.sections[0]?.durationSeconds ?? exam.totalDurationSeconds;

  const sectionsState: IAttemptSectionState[] = exam.sections.map((sec, idx) => ({
    sectionIndex: sec.sectionIndex,
    title: sec.title,
    durationSeconds: sec.durationSeconds,
    lockOnSubmit: sec.lockOnSubmit,
    startedAt: idx === 0 ? now : null,
    deadlineAt: idx === 0 ? new Date(now.getTime() + firstSectionDuration * 1000) : null,
    lockedAt: null,
    status: idx === 0 ? "active" : "pending",
  }));

  const attemptCode = `ATT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const activeSessionToken = generateOpaqueToken(16);

  const created = await ExaminationAttemptModel.create({
    attemptCode,
    studentUserId: params.studentUserId,
    studentId: profile.studentId,
    examinationId: exam._id,
    examCode: exam.examCode,
    examCategory: exam.examCategory,
    layoutProfile: exam.layoutProfile,
    mode: exam.mode,
    entitlementId: consumedEntitlementId,
    activeSessionToken,
    status: "in_progress",
    startedAt: now,
    deadlineAt: totalDeadline,
    currentSectionIndex: 0,
    currentQuestionIndex: 0,
    sectionsState,
    allowQuestionTimerVisibility: exam.allowQuestionTimerVisibility,
    allowBackNavigation: exam.allowBackNavigation,
    allowFlagging: exam.allowFlagging,
    allowHighlight: exam.allowHighlight,
    allowElimination: exam.allowElimination,
    allowNotes: exam.allowNotes,
    internalBenchmarkPercent: exam.internalBenchmarkPercent,
    frozenQuestionsSnapshot: exam.frozenQuestionsSnapshot,
  });

  await recordAuditLog({
    actorUserId: params.studentUserId,
    actorAccountType: "student",
    action: "EXAM_ATTEMPT_STARTED",
    resourceType: "examination_attempt",
    resourceId: created.attemptCode,
    metadata: { examCode: exam.examCode, isFreeDiagnostic: exam.isFreeDiagnostic },
  });

  return {
    resumed: false,
    attempt: buildClientAttemptPayload(created, []),
  };
}

export async function checkEntitlementCoversExam(params: {
  entitlement: {
    status: string;
    validFrom: Date | string;
    validUntil: Date | string;
    mockAccessModel?: string | null;
    examCategory?: string | null;
    allowedExamCodes?: string[];
    includeFuturePublishedExams?: boolean;
    attemptsPerExam?: number | null;
    perExamUsage?: Record<string, number> | null;
    unlimitedAttempts?: boolean | null;
    remainingCredits: number;
  };
  exam: {
    examCode: string;
    examCategory: string;
    publishedSnapshotAt?: Date | null;
    createdAt?: Date;
  };
  now?: Date;
}): Promise<{
  eligible: boolean;
  reason?: string;
  remainingForExam: number | null;
}> {
  const { entitlement, exam } = params;
  const now = params.now ?? new Date();
  if (entitlement.status !== "active" || new Date(entitlement.validUntil).getTime() <= now.getTime()) {
    return { eligible: false, reason: "Entitlement expired or inactive.", remainingForExam: 0 };
  }

  const accessModel = entitlement.mockAccessModel || "flexible_credits";
  const categoryMatches =
    !entitlement.examCategory || entitlement.examCategory === exam.examCategory;
  const codeIncluded = (entitlement.allowedExamCodes || []).includes(exam.examCode);

  if (accessModel === "specific_exams" || accessModel === "single_exam") {
    if (!codeIncluded) {
      return {
        eligible: false,
        reason: `Mock examination '${exam.examCode}' is not included in your purchased mock selection.`,
        remainingForExam: 0,
      };
    }
    const usedForThisExam = Number(entitlement.perExamUsage?.[exam.examCode] || 0);
    const maxForThisExam = entitlement.attemptsPerExam ?? 1;
    const leftForExam = Math.max(0, maxForThisExam - usedForThisExam);
    if (leftForExam <= 0 || entitlement.remainingCredits < 1) {
      return {
        eligible: false,
        reason: `Attempt limit (${maxForThisExam}) reached for '${exam.examCode}'.`,
        remainingForExam: 0,
      };
    }
    return { eligible: true, remainingForExam: leftForExam };
  }

  if (!categoryMatches && !codeIncluded) {
    return {
      eligible: false,
      reason: `Entitlement covers '${entitlement.examCategory}', not '${exam.examCategory}'.`,
      remainingForExam: 0,
    };
  }

  if (accessModel === "full_library") {
    if (!entitlement.includeFuturePublishedExams) {
      const pubTime = new Date(exam.publishedSnapshotAt || exam.createdAt || now).getTime();
      const buyTime = new Date(entitlement.validFrom).getTime();
      if (pubTime > buyTime && !codeIncluded) {
        return {
          eligible: false,
          reason: `Exam '${exam.examCode}' was published after your snapshot library purchase.`,
          remainingForExam: 0,
        };
      }
    }
    if (!entitlement.unlimitedAttempts && entitlement.remainingCredits < 1) {
      return { eligible: false, reason: "Library attempt credits exhausted.", remainingForExam: 0 };
    }
    return {
      eligible: true,
      remainingForExam: entitlement.unlimitedAttempts ? null : entitlement.remainingCredits,
    };
  }

  if (accessModel === "subscription") {
    if (entitlement.unlimitedAttempts) {
      return { eligible: true, remainingForExam: null };
    }
    if (entitlement.remainingCredits < 1) {
      return { eligible: false, reason: "Subscription attempt limit reached.", remainingForExam: 0 };
    }
    return { eligible: true, remainingForExam: entitlement.remainingCredits };
  }

  if (entitlement.remainingCredits < 1) {
    return { eligible: false, reason: "Credits exhausted.", remainingForExam: 0 };
  }
  return { eligible: true, remainingForExam: entitlement.remainingCredits };
}

function buildClientAttemptPayload(
  attempt: IExaminationAttempt,
  answers: Array<{
    questionId: string;
    sectionIndex: number;
    selectedOptionKey: string | null;
    isFlagged: boolean;
    eliminatedOptions: string[];
    highlights: string[];
    noteText: string;
    cumulativeQuestionTimeMs: number;
  }>
) {
  return {
    id: String(attempt._id),
    attemptCode: attempt.attemptCode,
    studentId: attempt.studentId,
    examCode: attempt.examCode,
    examCategory: attempt.examCategory,
    layoutProfile: attempt.layoutProfile,
    mode: attempt.mode,
    status: attempt.status,
    activeSessionToken: attempt.activeSessionToken,
    startedAt: attempt.startedAt,
    deadlineAt: attempt.deadlineAt,
    currentSectionIndex: attempt.currentSectionIndex,
    currentQuestionIndex: attempt.currentQuestionIndex,
    sectionsState: attempt.sectionsState,
    allowQuestionTimerVisibility: attempt.allowQuestionTimerVisibility,
    allowBackNavigation: attempt.allowBackNavigation,
    allowFlagging: attempt.allowFlagging,
    allowHighlight: attempt.allowHighlight,
    allowElimination: attempt.allowElimination,
    allowNotes: attempt.allowNotes,
    questions: sanitizeSnapshotForActiveAttempt(
      attempt.frozenQuestionsSnapshot,
      attempt.mode
    ),
    answers,
    timing: computeServerTiming(attempt),
  };
}

export async function getAttemptState(attemptId: string, studentUserId: string) {
  const attempt = await ExaminationAttemptModel.findOne({
    _id: attemptId,
    studentUserId,
  });
  if (!attempt) {
    throw NotFoundError("ATTEMPT_NOT_FOUND", "Examination attempt not found.");
  }

  if (attempt.status === "in_progress" && Date.now() >= attempt.deadlineAt.getTime()) {
    const result = await finalizeAttemptAndScore(String(attempt._id), "timed_out");
    return { status: "timed_out", result };
  }

  if (attempt.status !== "in_progress") {
    const result = await ExaminationResultModel.findOne({ attemptId: attempt._id }).lean();
    return { status: attempt.status, result };
  }

  await ExaminationAttemptModel.updateOne(
    { _id: attempt._id },
    { $set: { lastHeartbeatAt: new Date() } }
  );

  const answers = await StudentAnswerModel.find({ attemptId: attempt._id }).lean();
  return buildClientAttemptPayload(attempt, answers);
}

export async function autosaveAttemptAnswer(params: {
  attemptId: string;
  studentUserId: string;
  sessionToken: string;
  questionId: string;
  sectionIndex: number;
  selectedOptionKey?: string | null;
  isFlagged?: boolean;
  eliminatedOptions?: string[];
  highlights?: string[];
  noteText?: string;
  questionTimeDeltaMs?: number;
  caseViewingTimeDeltaMs?: number;
  isNewVisit?: boolean;
  currentQuestionIndex?: number;
}) {
  const attempt = await ExaminationAttemptModel.findOne({
    _id: params.attemptId,
    studentUserId: params.studentUserId,
  });
  if (!attempt) {
    throw NotFoundError("ATTEMPT_NOT_FOUND", "Examination attempt not found.");
  }

  if (attempt.status !== "in_progress") {
    throw ConflictError("ATTEMPT_ALREADY_FINALIZED", "Examination has already been submitted.");
  }

  if (Date.now() >= attempt.deadlineAt.getTime()) {
    await finalizeAttemptAndScore(String(attempt._id), "timed_out");
    throw ConflictError(
      "ATTEMPT_EXPIRED",
      "Examination time has expired. Your saved answers have been finalized."
    );
  }

  if (attempt.activeSessionToken !== params.sessionToken) {
    const nextConcurrent = (attempt.integritySummary?.concurrentSessionCount ?? 0) + 1;
    await ExaminationAttemptModel.updateOne(
      { _id: attempt._id },
      {
        $push: {
          securityEvents: {
            $each: [
              {
                eventType: "concurrent_session_blocked",
                occurredAt: new Date(),
                detail: "Stale or competing browser session attempted autosave.",
              },
            ],
            $slice: -100,
          },
        },
        $inc: {
          "integritySummary.concurrentSessionCount": 1,
          "integritySummary.warningCount": 1,
        },
        ...(nextConcurrent >= 2
          ? { $set: { "integritySummary.flaggedForReview": true } }
          : {}),
      }
    );
    throw ConflictError(
      "SESSION_SUPERSEDED",
      "Another active examination tab or session is currently open."
    );
  }

  const section = attempt.sectionsState.find(
    (s) => s.sectionIndex === params.sectionIndex
  );
  if (!section) {
    throw BadRequestError("INVALID_SECTION", "Section index not found in examination.");
  }
  if (section.status === "locked" || section.lockedAt) {
    throw ConflictError("SECTION_LOCKED", "This examination section is locked.");
  }
  if (section.deadlineAt && Date.now() >= section.deadlineAt.getTime()) {
    throw ConflictError("SECTION_EXPIRED", "Section time limit has elapsed.");
  }

  const now = new Date();
  const existingAnswer = await StudentAnswerModel.findOne({
    attemptId: attempt._id,
    questionId: params.questionId,
  });

  const deltaQuestionMs = Math.max(0, Math.min(params.questionTimeDeltaMs ?? 0, 120000));
  const deltaCaseMs = Math.max(0, Math.min(params.caseViewingTimeDeltaMs ?? 0, 120000));

  let savedAnswer;
  if (!existingAnswer) {
    savedAnswer = await StudentAnswerModel.create({
      attemptId: attempt._id,
      questionId: params.questionId,
      sectionIndex: params.sectionIndex,
      selectedOptionKey: params.selectedOptionKey ?? null,
      isFlagged: params.isFlagged ?? false,
      eliminatedOptions: params.eliminatedOptions ?? [],
      highlights: params.highlights ?? [],
      noteText: params.noteText ?? "",
      firstVisitedAt: now,
      lastVisitedAt: now,
      cumulativeQuestionTimeMs: deltaQuestionMs,
      caseViewingTimeMs: deltaCaseMs,
      revisitCount: 1,
      answerSelectedAt: params.selectedOptionKey ? now : null,
      answerChangeCount: 0,
      answerHistory: params.selectedOptionKey
        ? [{ optionKey: params.selectedOptionKey, changedAt: now }]
        : [],
      savedVersion: 1,
    });
  } else {
    const answerChanged =
      params.selectedOptionKey !== undefined &&
      params.selectedOptionKey !== existingAnswer.selectedOptionKey &&
      existingAnswer.selectedOptionKey !== null;

    if (params.selectedOptionKey !== undefined) {
      if (params.selectedOptionKey !== existingAnswer.selectedOptionKey) {
        existingAnswer.answerHistory.push({
          optionKey: params.selectedOptionKey,
          changedAt: now,
        });
      }
      existingAnswer.selectedOptionKey = params.selectedOptionKey;
      existingAnswer.answerSelectedAt = now;
    }
    if (answerChanged) existingAnswer.answerChangeCount += 1;
    if (params.isFlagged !== undefined) existingAnswer.isFlagged = params.isFlagged;
    if (params.eliminatedOptions !== undefined) {
      existingAnswer.eliminatedOptions = params.eliminatedOptions;
    }
    if (params.highlights !== undefined) existingAnswer.highlights = params.highlights;
    if (params.noteText !== undefined) existingAnswer.noteText = params.noteText;
    existingAnswer.lastVisitedAt = now;
    existingAnswer.cumulativeQuestionTimeMs += deltaQuestionMs;
    existingAnswer.caseViewingTimeMs += deltaCaseMs;
    if (params.isNewVisit) existingAnswer.revisitCount += 1;
    existingAnswer.savedVersion += 1;
    savedAnswer = await existingAnswer.save();
  }

  if (params.currentQuestionIndex !== undefined) {
    await ExaminationAttemptModel.updateOne(
      { _id: attempt._id },
      { $set: { currentQuestionIndex: params.currentQuestionIndex, lastHeartbeatAt: now } }
    );
  }

  return {
    savedVersion: savedAnswer.savedVersion,
    savedAt: now.toISOString(),
    answer: savedAnswer.toObject(),
    timing: computeServerTiming(attempt),
  };
}

export async function takeoverAttemptSession(attemptId: string, studentUserId: string) {
  const nextToken = generateOpaqueToken(16);
  const updated = await ExaminationAttemptModel.findOneAndUpdate(
    { _id: attemptId, studentUserId, status: "in_progress" },
    {
      $set: { activeSessionToken: nextToken, lastHeartbeatAt: new Date() },
      $inc: { connectionInterruptions: 1 },
    },
    { new: true }
  );
  if (!updated) {
    throw NotFoundError("ATTEMPT_NOT_ACTIVE", "Active examination attempt not found.");
  }
  return {
    activeSessionToken: updated.activeSessionToken,
    connectionInterruptions: updated.connectionInterruptions,
  };
}

export async function lockSectionAndAdvance(params: {
  attemptId: string;
  studentUserId: string;
  sectionIndex: number;
  sessionToken: string;
}) {
  const attempt = await ExaminationAttemptModel.findOne({
    _id: params.attemptId,
    studentUserId: params.studentUserId,
    status: "in_progress",
  });
  if (!attempt) {
    throw NotFoundError("ATTEMPT_NOT_ACTIVE", "Active examination attempt not found.");
  }
  if (attempt.activeSessionToken !== params.sessionToken) {
    throw ConflictError("SESSION_SUPERSEDED", "Session superseded by another tab.");
  }

  const currentSec = attempt.sectionsState.find(
    (s) => s.sectionIndex === params.sectionIndex
  );
  if (!currentSec) {
    throw BadRequestError("INVALID_SECTION", "Section not found.");
  }

  const now = new Date();
  currentSec.status = "locked";
  currentSec.lockedAt = now;

  const nextSec = attempt.sectionsState.find(
    (s) => s.sectionIndex === params.sectionIndex + 1
  );
  if (nextSec) {
    nextSec.status = "active";
    nextSec.startedAt = now;
    nextSec.deadlineAt = new Date(now.getTime() + nextSec.durationSeconds * 1000);
    attempt.currentSectionIndex = nextSec.sectionIndex;
    const firstQIdx = attempt.frozenQuestionsSnapshot.findIndex(
      (q) => q.sectionIndex === nextSec.sectionIndex
    );
    if (firstQIdx >= 0) attempt.currentQuestionIndex = firstQIdx;
  }

  await attempt.save();
  return {
    currentSectionIndex: attempt.currentSectionIndex,
    currentQuestionIndex: attempt.currentQuestionIndex,
    sectionsState: attempt.sectionsState,
    timing: computeServerTiming(attempt),
  };
}

export async function reconcileExpiredAttempts(): Promise<number> {
  const expiredAttempts = await ExaminationAttemptModel.find({
    status: "in_progress",
    deadlineAt: { $lte: new Date() },
  })
    .select("_id")
    .lean();

  let count = 0;
  for (const att of expiredAttempts) {
    try {
      await finalizeAttemptAndScore(String(att._id), "timed_out");
      count += 1;
    } catch {
      // Idempotent guard handles concurrent finalization
    }
  }
  return count;
}
