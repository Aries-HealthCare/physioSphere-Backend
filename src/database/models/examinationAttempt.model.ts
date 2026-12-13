import mongoose, { Schema, type Document, type Types } from "mongoose";
import type { IFrozenQuestionSnapshot } from "./examination.model";
import { LAYOUT_PROFILES, type ExamLayoutProfile } from "./examinationProfile.model";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export const EXAM_SECURITY_EVENT_TYPES = [
  "tab_switch",
  "window_blur",
  "fullscreen_exit",
  "copy_attempt",
  "cut_attempt",
  "paste_attempt",
  "context_menu",
  "print_attempt",
  "screenshot_shortcut",
  "concurrent_session_blocked",
] as const;

export type ExamSecurityEventType = (typeof EXAM_SECURITY_EVENT_TYPES)[number];

export interface IExamSecurityEvent {
  eventType: ExamSecurityEventType;
  occurredAt: Date;
  detail: string;
}

export interface IExamIntegritySummary {
  tabSwitchCount: number;
  focusLossCount: number;
  fullscreenExitCount: number;
  contentProtectionTriggers: number;
  concurrentSessionCount: number;
  warningCount: number;
  flaggedForReview: boolean;
  reviewStatus: "unreviewed" | "cleared" | "under_review" | "flagged" | "invalidated";
  reviewerNotes: string | null;
  reviewedBy: Types.ObjectId | null;
  reviewedAt: Date | null;
}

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
  securityEvents: IExamSecurityEvent[];
  integritySummary: IExamIntegritySummary;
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
    securityEvents: {
      type: [
        {
          eventType: { type: String, enum: EXAM_SECURITY_EVENT_TYPES, required: true },
          occurredAt: { type: Date, required: true, default: () => new Date() },
          detail: { type: String, default: "", trim: true, maxlength: 300 },
        },
      ],
      default: [],
    },
    integritySummary: {
      tabSwitchCount: { type: Number, default: 0, min: 0 },
      focusLossCount: { type: Number, default: 0, min: 0 },
      fullscreenExitCount: { type: Number, default: 0, min: 0 },
      contentProtectionTriggers: { type: Number, default: 0, min: 0 },
      concurrentSessionCount: { type: Number, default: 0, min: 0 },
      warningCount: { type: Number, default: 0, min: 0 },
      flaggedForReview: { type: Boolean, default: false, index: true },
      reviewStatus: {
        type: String,
        enum: ["unreviewed", "cleared", "under_review", "flagged", "invalidated"],
        default: "unreviewed",
      },
      reviewerNotes: { type: String, default: null, trim: true, maxlength: 2000 },
      reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
      reviewedAt: { type: Date, default: null },
    },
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
