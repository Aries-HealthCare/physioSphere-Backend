import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export const READINESS_CLASSIFICATIONS = [
  "insufficient_data",
  "foundation_required",
  "needs_improvement",
  "progressing",
  "approaching_readiness",
  "meets_internal_readiness_benchmark",
] as const;

export type ReadinessClassification = (typeof READINESS_CLASSIFICATIONS)[number];

export interface IReadinessFactors {
  completedAttempts: number;
  recentAveragePercent: number;
  blueprintCoveragePercent: number;
  topicAccuracyScore: number;
  timeManagementScore: number;
  completionRatePercent: number;
  improvementDeltaPercent: number;
  consistencyScore: number;
  weakTopics: string[];
  strongTopics: string[];
}

export interface IMentorAssessment {
  mentorUserId: Types.ObjectId;
  mentorName: string;
  assessmentLabel: string;
  comments: string;
  assessedAt: Date;
}

export interface IReadinessAssessment extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  examCategory: ExamCategory;
  classification: ReadinessClassification;
  compositeIndex: number;
  disclaimer: string;
  factors: IReadinessFactors;
  factorExplanations: string[];
  evaluatedAt: Date;
  mentorAssessment: IMentorAssessment | null;
  createdAt: Date;
  updatedAt: Date;
}

const readinessAssessmentSchema = new Schema<IReadinessAssessment>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    studentId: { type: String, required: true, trim: true, index: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true },
    classification: {
      type: String,
      enum: READINESS_CLASSIFICATIONS,
      required: true,
      default: "insufficient_data",
    },
    compositeIndex: { type: Number, required: true, default: 0, min: 0, max: 100 },
    disclaimer: {
      type: String,
      required: true,
      default:
        "Internal preparation readiness indicator only — not an official pass probability or regulatory licensing prediction.",
    },
    factors: {
      completedAttempts: { type: Number, required: true, default: 0 },
      recentAveragePercent: { type: Number, required: true, default: 0 },
      blueprintCoveragePercent: { type: Number, required: true, default: 0 },
      topicAccuracyScore: { type: Number, required: true, default: 0 },
      timeManagementScore: { type: Number, required: true, default: 0 },
      completionRatePercent: { type: Number, required: true, default: 0 },
      improvementDeltaPercent: { type: Number, required: true, default: 0 },
      consistencyScore: { type: Number, required: true, default: 0 },
      weakTopics: { type: [String], default: [] },
      strongTopics: { type: [String], default: [] },
    },
    factorExplanations: { type: [String], default: [] },
    evaluatedAt: { type: Date, required: true, default: () => new Date() },
    mentorAssessment: {
      type: {
        mentorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        mentorName: { type: String, required: true },
        assessmentLabel: { type: String, required: true },
        comments: { type: String, required: true },
        assessedAt: { type: Date, required: true },
      },
      default: null,
    },
  },
  {
    collection: "readiness_assessments",
    timestamps: true,
  }
);

readinessAssessmentSchema.index({ studentUserId: 1, examCategory: 1 }, { unique: true });

export const ReadinessAssessmentModel =
  (mongoose.models.ReadinessAssessment as mongoose.Model<IReadinessAssessment>) ||
  mongoose.model<IReadinessAssessment>("ReadinessAssessment", readinessAssessmentSchema);
