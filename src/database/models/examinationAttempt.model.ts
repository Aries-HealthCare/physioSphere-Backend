import mongoose, { Schema, type Document, type Types } from "mongoose";
import type { IFrozenQuestionSnapshot } from "./examination.model";
import { LAYOUT_PROFILES, type ExamLayoutProfile } from "./examinationProfile.model";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface IAttemptSectionState {
  sectionIndex: number;
  title: string;
  durationSeconds: number;
  lockOnSubmit: boolean;
  startedAt: Date | null;
  deadlineAt: Date | null;
  lockedAt: Date | null;
  status: "pending" | "active" | "locked";
}

export interface IExaminationAttempt extends Document {
  attemptCode: string;
  studentUserId: Types.ObjectId;
  studentId: string;
  examinationId: Types.ObjectId;
  examCode: string;
  examCategory: ExamCategory;
  layoutProfile: ExamLayoutProfile;
  mode: "authentic" | "training";
  entitlementId: Types.ObjectId | null;
  activeSessionToken: string;
  status: "in_progress" | "submitted" | "timed_out";
  startedAt: Date;
  deadlineAt: Date;
  submittedAt: Date | null;
  currentSectionIndex: number;
  currentQuestionIndex: number;
  sectionsState: IAttemptSectionState[];
  connectionInterruptions: number;
  lastHeartbeatAt: Date;
  allowQuestionTimerVisibility: boolean;
  allowBackNavigation: boolean;
  allowFlagging: boolean;
  allowHighlight: boolean;
  allowElimination: boolean;
  allowNotes: boolean;
  internalBenchmarkPercent: number;
  frozenQuestionsSnapshot: IFrozenQuestionSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

const attemptSectionStateSchema = new Schema<IAttemptSectionState>(
  {
    sectionIndex: { type: Number, required: true },
    title: { type: String, required: true },
    durationSeconds: { type: Number, required: true },
    lockOnSubmit: { type: Boolean, default: false },
    startedAt: { type: Date, default: null },
    deadlineAt: { type: Date, default: null },
    lockedAt: { type: Date, default: null },
    status: { type: String, enum: ["pending", "active", "locked"], default: "pending" },
  },
  { _id: false }
);

const examinationAttemptSchema = new Schema<IExaminationAttempt>(
  {
    attemptCode: { type: String, required: true, unique: true, trim: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, index: true },
    examinationId: { type: Schema.Types.ObjectId, ref: "Examination", required: true },
    examCode: { type: String, required: true, uppercase: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true },
    layoutProfile: { type: String, enum: LAYOUT_PROFILES, required: true },
    mode: { type: String, enum: ["authentic", "training"], required: true },
    entitlementId: { type: Schema.Types.ObjectId, ref: "Entitlement", default: null },
    activeSessionToken: { type: String, required: true },
    status: {
      type: String,
      enum: ["in_progress", "submitted", "timed_out"],
      required: true,
      default: "in_progress",
      index: true,
    },
    startedAt: { type: Date, required: true },
    deadlineAt: { type: Date, required: true, index: true },
    submittedAt: { type: Date, default: null },
    currentSectionIndex: { type: Number, default: 0 },
    currentQuestionIndex: { type: Number, default: 0 },
    sectionsState: { type: [attemptSectionStateSchema], required: true },
    connectionInterruptions: { type: Number, default: 0 },
    lastHeartbeatAt: { type: Date, default: () => new Date() },
    allowQuestionTimerVisibility: { type: Boolean, default: true },
    allowBackNavigation: { type: Boolean, default: true },
    allowFlagging: { type: Boolean, default: true },
    allowHighlight: { type: Boolean, default: true },
    allowElimination: { type: Boolean, default: true },
    allowNotes: { type: Boolean, default: false },
    internalBenchmarkPercent: { type: Number, default: 65 },
    frozenQuestionsSnapshot: { type: Schema.Types.Mixed, required: true },
  },
  {
    collection: "examination_attempts",
    timestamps: true,
  }
);

examinationAttemptSchema.index(
  { studentUserId: 1, examinationId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "in_progress" },
  }
);
examinationAttemptSchema.index({ status: 1, deadlineAt: 1 });

export const ExaminationAttemptModel =
  (mongoose.models.ExaminationAttempt as mongoose.Model<IExaminationAttempt>) ||
  mongoose.model<IExaminationAttempt>("ExaminationAttempt", examinationAttemptSchema);
