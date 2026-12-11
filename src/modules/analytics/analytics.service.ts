import mongoose from "mongoose";
import { ExaminationModel } from "../../database/models/examination.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import {
  ExaminationResultModel,
  type IBreakdownStat,
  type IExaminationResult,
} from "../../database/models/examinationResult.model";
import { OrderModel } from "../../database/models/order.model";
import type { ExamCategory } from "../../database/models/packageItem.model";
import { QuestionModel } from "../../database/models/question.model";
import {
  ReadinessAssessmentModel,
  type ReadinessClassification,
} from "../../database/models/readinessAssessment.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { NotFoundError } from "../../utils/appError";

const READINESS_DISCLAIMER =
  "Internal preparation readiness indicator only — not an official pass probability or regulatory licensing prediction.";

function aggregateBreakdowns(
  results: IExaminationResult[],
  field: "subjectBreakdown" | "clinicalSystemBreakdown" | "difficultyBreakdown"
): IBreakdownStat[] {
  const map = new Map<string, { total: number; correct: number }>();
  for (const res of results) {
    for (const item of res[field] ?? []) {
      const existing = map.get(item.label) ?? { total: 0, correct: 0 };
      existing.total += item.total;
      existing.correct += item.correct;
      map.set(item.label, existing);
    }
  }
  return Array.from(map.entries())
    .map(([label, counts]) => ({
      label,
      total: counts.total,
      correct: counts.correct,
      accuracyPercent: counts.total > 0 ? Math.round((counts.correct / counts.total) * 100) : 0,
    }))
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent);
}

export async function getStudentPerformanceAnalytics(
  studentUserId: string,
  examCategory?: ExamCategory
) {
  const userObjId = new mongoose.Types.ObjectId(studentUserId);
  const filter: Record<string, unknown> = { studentUserId: userObjId };
  if (examCategory) {
    filter.examCategory = examCategory;
  }

  const [results, attempts] = await Promise.all([
    ExaminationResultModel.find(filter).sort({ scoredAt: 1 }).lean<IExaminationResult[]>(),
    ExaminationAttemptModel.find(filter).select("status mode examCategory startedAt").lean(),
  ]);

  const authenticResults = results.filter((r) => r.mode === "authentic");
  const trainingResults = results.filter((r) => r.mode === "training");

  const avgPercent = (list: IExaminationResult[]) =>
    list.length > 0
      ? Math.round((list.reduce((sum, r) => sum + r.percentage, 0) / list.length) * 10) / 10
      : 0;

  const avgQuestionSec =
    results.length > 0
      ? Math.round(
          results.reduce((sum, r) => sum + (r.averageQuestionTimeSec || 0), 0) / results.length
        )
      : 0;

  const weakTopicCounts = new Map<string, number>();
  const timeVsAccuracy: {
    examCode: string;
    mode: string;
    averageQuestionTimeSec: number;
    percentage: number;
    scoredAt: Date;
  }[] = [];
  const timingBuckets = {
    fastUnder30s: { total: 0, correct: 0 },
    steady30to90s: { total: 0, correct: 0 },
    slowOver90s: { total: 0, correct: 0 },
  };

  for (const r of results) {
    for (const topic of r.weakTopics ?? []) {
      weakTopicCounts.set(topic, (weakTopicCounts.get(topic) ?? 0) + 1);
    }
    timeVsAccuracy.push({
      examCode: r.examCode,
      mode: r.mode,
      averageQuestionTimeSec: r.averageQuestionTimeSec,
      percentage: r.percentage,
      scoredAt: r.scoredAt,
    });
    for (const qr of r.questionReviews ?? []) {
      if (qr.timeSpentSec < 30) {
        timingBuckets.fastUnder30s.total += 1;
        if (qr.isCorrect) timingBuckets.fastUnder30s.correct += 1;
      } else if (qr.timeSpentSec <= 90) {
        timingBuckets.steady30to90s.total += 1;
        if (qr.isCorrect) timingBuckets.steady30to90s.correct += 1;
      } else {
        timingBuckets.slowOver90s.total += 1;
        if (qr.isCorrect) timingBuckets.slowOver90s.correct += 1;
      }
    }
  }

  return {
    summary: {
      totalCompletedResults: results.length,
      authenticCompletedCount: authenticResults.length,
      trainingCompletedCount: trainingResults.length,
      inProgressAttempts: attempts.filter((a) => a.status === "in_progress").length,
      timedOutAttempts: attempts.filter((a) => a.status === "timed_out").length,
      averageAuthenticPercent: avgPercent(authenticResults),
      averageTrainingPercent: avgPercent(trainingResults),
      overallAverageQuestionTimeSec: avgQuestionSec,
    },
    scoreTrend: results.map((r) => ({
      attemptId: String(r.attemptId),
      examCode: r.examCode,
      examTitle: r.examTitle,
      examCategory: r.examCategory,
      mode: r.mode,
      percentage: r.percentage,
      rawScore: r.rawScore,
      scoredQuestions: r.scoredQuestions,
      internalBenchmarkPercent: r.internalBenchmarkPercent,
      meetsInternalBenchmark: r.meetsInternalBenchmark,
      scoredAt: r.scoredAt,
    })),
    subjectAccuracy: aggregateBreakdowns(results, "subjectBreakdown"),
    clinicalSystemAccuracy: aggregateBreakdowns(results, "clinicalSystemBreakdown"),
    difficultyPerformance: aggregateBreakdowns(results, "difficultyBreakdown"),
    timeVsAccuracy,
    timingHeatmapBuckets: timingBuckets,
    weakTopics: Array.from(weakTopicCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([topic, occurrences]) => ({ topic, occurrences })),
  };
}

export async function evaluateStudentReadiness(
  studentUserId: string,
  examCategory: ExamCategory
) {
  const userObjId = new mongoose.Types.ObjectId(studentUserId);
  const profile = await StudentProfileModel.findOne({ userId: userObjId })
    .select("studentId")
    .lean();
  if (!profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student profile not found.");
  }

  const allResults = await ExaminationResultModel.find({
    studentUserId: userObjId,
    examCategory,
  })
    .sort({ scoredAt: 1 })
    .lean<IExaminationResult[]>();

  const authenticOnly = allResults.filter((r) => r.mode === "authentic");
  const sourceResults = authenticOnly.length > 0 ? authenticOnly : allResults;

  if (sourceResults.length === 0) {
    const assessment = await ReadinessAssessmentModel.findOneAndUpdate(
      { studentUserId: userObjId, examCategory },
      {
        $set: {
          studentId: profile.studentId,
          classification: "insufficient_data",
          compositeIndex: 0,
          disclaimer: READINESS_DISCLAIMER,
          factors: {
            completedAttempts: 0,
            recentAveragePercent: 0,
            blueprintCoveragePercent: 0,
            topicAccuracyScore: 0,
            timeManagementScore: 0,
            completionRatePercent: 0,
            improvementDeltaPercent: 0,
            consistencyScore: 0,
            weakTopics: [],
            strongTopics: [],
          },
          factorExplanations: [
            `No completed ${examCategory} examination attempts recorded yet.`,
            "Complete at least 1 mock assessment for initial factor scoring and 2+ authentic attempts for benchmark readiness evaluation.",
          ],
          evaluatedAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return assessment;
  }

  const recentSlice = sourceResults.slice(-3);
  const recentAveragePercent = Math.round(
    recentSlice.reduce((sum, r) => sum + r.percentage, 0) / recentSlice.length
  );

  // Blueprint subject coverage vs approved questions in this category
  const availableSubjects = await QuestionModel.distinct("subject", {
    examCategories: examCategory,
    approvalStatus: "approved",
  });
  const attemptedSubjects = new Set<string>();
  for (const r of sourceResults) {
    for (const s of r.subjectBreakdown ?? []) {
      attemptedSubjects.add(s.label);
    }
  }
  const blueprintCoveragePercent =
    availableSubjects.length > 0
      ? Math.min(100, Math.round((attemptedSubjects.size / availableSubjects.length) * 100))
      : 100;

  // Topic accuracy & weak/strong topics
  const subjectStats = aggregateBreakdowns(sourceResults, "subjectBreakdown");
  const topicAccuracyScore =
    subjectStats.length > 0
      ? Math.round(
          subjectStats.reduce((sum, s) => sum + s.accuracyPercent, 0) / subjectStats.length
        )
      : recentAveragePercent;

  const weakTopicSet = new Set<string>();
  const strongTopicSet = new Set<string>();
  for (const r of sourceResults) {
    for (const wt of r.weakTopics ?? []) weakTopicSet.add(wt);
    for (const sb of r.subjectBreakdown ?? []) {
      if (sb.accuracyPercent >= 75) strongTopicSet.add(sb.label);
    }
  }

  // Time management & completion rate
  const avgSec =
    sourceResults.reduce((sum, r) => sum + (r.averageQuestionTimeSec || 0), 0) /
    sourceResults.length;
  const timeManagementScore =
    avgSec <= 90 ? 100 : Math.max(30, Math.round(100 - (avgSec - 90) * 0.8));

  const completionRates = sourceResults.map((r) =>
    r.totalQuestions > 0
      ? Math.round(((r.totalQuestions - r.unansweredCount) / r.totalQuestions) * 100)
      : 100
  );
  const completionRatePercent = Math.round(
    completionRates.reduce((s, v) => s + v, 0) / completionRates.length
  );

  const firstPct = sourceResults[0].percentage;
  const lastPct = sourceResults[sourceResults.length - 1].percentage;
  const improvementDeltaPercent = Math.round((lastPct - firstPct) * 10) / 10;

  const pcts = sourceResults.map((r) => r.percentage);
  const spread = Math.max(...pcts) - Math.min(...pcts);
  const consistencyScore =
    sourceResults.length === 1 ? 65 : Math.max(20, Math.round(100 - spread * 1.2));

  const compositeIndex = Math.round(
    recentAveragePercent * 0.45 +
      blueprintCoveragePercent * 0.15 +
      topicAccuracyScore * 0.15 +
      timeManagementScore * 0.1 +
      completionRatePercent * 0.1 +
      consistencyScore * 0.05
  );

  let classification: ReadinessClassification = "foundation_required";
  if (sourceResults.length < 2) {
    if (compositeIndex >= 60) classification = "progressing";
    else if (compositeIndex >= 45) classification = "needs_improvement";
    else classification = "foundation_required";
  } else if (compositeIndex >= 78 && recentAveragePercent >= 70 && authenticOnly.length >= 1) {
    classification = "meets_internal_readiness_benchmark";
  } else if (compositeIndex >= 66) {
    classification = "approaching_readiness";
  } else if (compositeIndex >= 52) {
    classification = "progressing";
  } else if (compositeIndex >= 38) {
    classification = "needs_improvement";
  } else {
    classification = "foundation_required";
  }

  const explanations = [
    `Based on ${sourceResults.length} completed ${authenticOnly.length > 0 ? "authentic" : "training"} ${examCategory} attempt(s).`,
    `Recent average score: ${recentAveragePercent}% across up to last 3 attempts; internal composite index: ${compositeIndex}/100.`,
    `Blueprint subject coverage: ${blueprintCoveragePercent}% (${attemptedSubjects.size}/${Math.max(availableSubjects.length, attemptedSubjects.size)} subjects sampled).`,
    improvementDeltaPercent >= 0
      ? `Trajectory: +${improvementDeltaPercent}% change from first to latest attempt.`
      : `Trajectory: ${improvementDeltaPercent}% change from first to latest attempt; review weak areas before retrying.`,
    sourceResults.length < 2
      ? "Minimum 2 completed attempts required before 'Approaching Readiness' or 'Meets Internal Readiness Benchmark' can be assigned."
      : `Completion rate averaged ${completionRatePercent}% with average pace ${Math.round(avgSec)}s/question.`,
  ];

  const updated = await ReadinessAssessmentModel.findOneAndUpdate(
    { studentUserId: userObjId, examCategory },
    {
      $set: {
        studentId: profile.studentId,
        classification,
        compositeIndex,
        disclaimer: READINESS_DISCLAIMER,
        factors: {
          completedAttempts: sourceResults.length,
          recentAveragePercent,
          blueprintCoveragePercent,
          topicAccuracyScore,
          timeManagementScore,
          completionRatePercent,
          improvementDeltaPercent,
          consistencyScore,
          weakTopics: Array.from(weakTopicSet),
          strongTopics: Array.from(strongTopicSet),
        },
        factorExplanations: explanations,
        evaluatedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return updated;
}

export async function getAdminExaminationAnalytics(examCategory?: ExamCategory) {
  const examFilter = examCategory ? { examCategory } : {};

  const [attempts, results, examOrders, publishedExams] = await Promise.all([
    ExaminationAttemptModel.find(examFilter)
      .select("examCode examCategory status mode startedAt submittedAt")
      .lean(),
    ExaminationResultModel.find(examFilter).lean<IExaminationResult[]>(),
    OrderModel.find({
      status: { $in: ["paid", "partially_refunded"] },
      ...(examCategory ? { "items.examCategory": examCategory } : {}),
    })
      .select("items totalMinorUnits currency")
      .lean(),
    ExaminationModel.find({ status: "published", ...examFilter })
      .select("examCode title examCategory mode")
      .lean(),
  ]);

  const sortedPcts = results.map((r) => r.percentage).sort((a, b) => a - b);
  const meanScorePercent =
    sortedPcts.length > 0
      ? Math.round((sortedPcts.reduce((s, p) => s + p, 0) / sortedPcts.length) * 10) / 10
      : 0;
  const medianScorePercent =
    sortedPcts.length === 0
      ? 0
      : sortedPcts.length % 2 === 1
        ? sortedPcts[Math.floor(sortedPcts.length / 2)]
        : Math.round(
            ((sortedPcts[sortedPcts.length / 2 - 1] + sortedPcts[sortedPcts.length / 2]) / 2) * 10
          ) / 10;

  const distribution = {
    under50: 0,
    band50to59: 0,
    band60to69: 0,
    band70to79: 0,
    band80plus: 0,
  };
  for (const pct of sortedPcts) {
    if (pct < 50) distribution.under50 += 1;
    else if (pct < 60) distribution.band50to59 += 1;
    else if (pct < 70) distribution.band60to69 += 1;
    else if (pct < 80) distribution.band70to79 += 1;
    else distribution.band80plus += 1;
  }

  // Question item analysis
  const questionStats = new Map<
    string,
    {
      questionCode: string;
      subject: string;
      topic: string;
      attempts: number;
      correct: number;
      unanswered: number;
      totalTimeSec: number;
      distractors: Record<string, number>;
    }
  >();

  for (const res of results) {
    for (const qr of res.questionReviews ?? []) {
      const entry = questionStats.get(qr.questionCode) ?? {
        questionCode: qr.questionCode,
        subject: qr.subject,
        topic: qr.topic,
        attempts: 0,
        correct: 0,
        unanswered: 0,
        totalTimeSec: 0,
        distractors: {},
      };
      entry.attempts += 1;
      if (qr.isCorrect) entry.correct += 1;
      if (!qr.selectedOptionKey) {
        entry.unanswered += 1;
      } else {
        entry.distractors[qr.selectedOptionKey] =
          (entry.distractors[qr.selectedOptionKey] ?? 0) + 1;
      }
      entry.totalTimeSec += qr.timeSpentSec || 0;
      questionStats.set(qr.questionCode, entry);
    }
  }

  const questionPerformance = Array.from(questionStats.values()).map((q) => {
    const successRatePercent = q.attempts > 0 ? Math.round((q.correct / q.attempts) * 100) : 0;
    const unansweredRatePercent =
      q.attempts > 0 ? Math.round((q.unanswered / q.attempts) * 100) : 0;
    return {
      questionCode: q.questionCode,
      subject: q.subject,
      topic: q.topic,
      attempts: q.attempts,
      successRatePercent,
      unansweredRatePercent,
      averageTimeSec: q.attempts > 0 ? Math.round(q.totalTimeSec / q.attempts) : 0,
      selectionFrequency: q.distractors,
      requiresReview: q.attempts >= 3 && (successRatePercent < 40 || unansweredRatePercent > 35),
    };
  });

  const salesByCategory = new Map<string, number>();
  for (const order of examOrders) {
    for (const item of order.items ?? []) {
      if (item.examCategory) {
        salesByCategory.set(
          item.examCategory,
          (salesByCategory.get(item.examCategory) ?? 0) + item.quantity
        );
      }
    }
  }

  const startedCount = attempts.length;
  const submittedCount = attempts.filter((a) => a.status === "submitted").length;
  const timedOutCount = attempts.filter((a) => a.status === "timed_out").length;
  const inProgressCount = attempts.filter((a) => a.status === "in_progress").length;

  return {
    publishedExamsCount: publishedExams.length,
    attemptsSummary: {
      started: startedCount,
      submitted: submittedCount,
      timedOut: timedOutCount,
      inProgress: inProgressCount,
      completionRatePercent:
        startedCount > 0 ? Math.round(((submittedCount + timedOutCount) / startedCount) * 100) : 0,
      abandonmentRatePercent:
        startedCount > 0 ? Math.round((timedOutCount / startedCount) * 100) : 0,
    },
    scoreStats: {
      evaluatedResults: results.length,
      meanScorePercent,
      medianScorePercent,
      distribution,
    },
    salesByCategory: Object.fromEntries(salesByCategory),
    subjectDifficulty: aggregateBreakdowns(results, "subjectBreakdown"),
    questionPerformance,
  };
}
