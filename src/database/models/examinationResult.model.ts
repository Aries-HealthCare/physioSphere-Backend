import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface IBreakdownStat {
  label: string;
  total: number;
  correct: number;
  accuracyPercent: number;
}

export interface IExaminationResult extends Document {
  attemptId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  studentId: string;
  examCode: string;
  examTitle: string;
  examCategory: ExamCategory;
  mode: "authentic" | "training";
  totalQuestions: number;
  scoredQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  rawScore: number;
  percentage: number;
  internalBenchmarkPercent: number;
  meetsInternalBenchmark: boolean;
  totalDurationSeconds: number;
  averageQuestionTimeSec: number;
  fastestQuestionTimeSec: number;
  slowestQuestionTimeSec: number;
  subjectBreakdown: IBreakdownStat[];
  clinicalSystemBreakdown: IBreakdownStat[];
  difficultyBreakdown: IBreakdownStat[];
  sectionBreakdown: IBreakdownStat[];
  answerChangeStats: {
    totalAnswerChanges: number;
    changedToCorrect: number;
    changedToIncorrect: number;
  };
  weakTopics: string[];
  questionReviews: {
    questionId: string;
    questionCode: string;
    subject: string;
    topic: string;
    questionText: string;
    options: { key: string; text: string }[];
    selectedOptionKey: string | null;
    correctOptionKey: string;
    isCorrect: boolean;
    isUnscored: boolean;
    correctRationale: string;
    timeSpentSec: number;
  }[];
  scoredAt: Date;
}

const breakdownSchema = new Schema<IBreakdownStat>(
  {
    label: { type: String, required: true },
    total: { type: Number, required: true },
    correct: { type: Number, required: true },
    accuracyPercent: { type: Number, required: true },
  },
  { _id: false }
);

const examinationResultSchema = new Schema<IExaminationResult>(
  {
    attemptId: {
      type: Schema.Types.ObjectId,
      ref: "ExaminationAttempt",
      required: true,
      unique: true,
    },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, index: true },
    examCode: { type: String, required: true },
    examTitle: { type: String, required: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true, index: true },
    mode: { type: String, enum: ["authentic", "training"], required: true, index: true },
    totalQuestions: { type: Number, required: true },
    scoredQuestions: { type: Number, required: true },
    correctCount: { type: Number, required: true },
    incorrectCount: { type: Number, required: true },
    unansweredCount: { type: Number, required: true },
    rawScore: { type: Number, required: true },
    percentage: { type: Number, required: true },
    internalBenchmarkPercent: { type: Number, required: true },
    meetsInternalBenchmark: { type: Boolean, required: true },
    totalDurationSeconds: { type: Number, required: true },
    averageQuestionTimeSec: { type: Number, required: true },
    fastestQuestionTimeSec: { type: Number, required: true },
    slowestQuestionTimeSec: { type: Number, required: true },
    subjectBreakdown: { type: [breakdownSchema], default: [] },
    clinicalSystemBreakdown: { type: [breakdownSchema], default: [] },
    difficultyBreakdown: { type: [breakdownSchema], default: [] },
    sectionBreakdown: { type: [breakdownSchema], default: [] },
    answerChangeStats: {
      type: {
        totalAnswerChanges: Number,
        changedToCorrect: Number,
        changedToIncorrect: Number,
      },
      default: { totalAnswerChanges: 0, changedToCorrect: 0, changedToIncorrect: 0 },
    },
    weakTopics: { type: [String], default: [] },
    questionReviews: { type: Schema.Types.Mixed, default: [] },
    scoredAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "examination_results",
    timestamps: true,
  }
);

examinationResultSchema.index({ studentUserId: 1, scoredAt: -1 });

export const ExaminationResultModel =
  (mongoose.models.ExaminationResult as mongoose.Model<IExaminationResult>) ||
  mongoose.model<IExaminationResult>("ExaminationResult", examinationResultSchema);
