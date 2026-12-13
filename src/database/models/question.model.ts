import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface IQuestionOption {
  key: string;
  text: string;
}

export interface IQuestion extends Document {
  questionCode: string;
  examCategories: ExamCategory[];
  countryCode: string;
  subject: string;
  topic: string;
  subtopic: string;
  clinicalSystem: string;
  competency: string;
  difficulty: "easy" | "moderate" | "hard";
  cognitiveLevel: "recall" | "application" | "clinical_reasoning";
  questionType: "standalone" | "case_based" | "media_enhanced";
  clinicalCaseId: Types.ObjectId | null;
  questionText: string;
  options: IQuestionOption[];
  correctOptionKey: string;
  correctRationale: string;
  distractorExplanations: Record<string, string>;
  clinicalReferences: string[];
  mediaUrls: string[];
  isAiDraft: boolean;
  authorId: Types.ObjectId | null;
  clinicalReviewerId: Types.ObjectId | null;
  version: number;
  approvalStatus: "draft" | "in_review" | "approved" | "archived" | "retired";
  lastReviewedAt: Date | null;
  blueprintTag: string;
  importBatchId?: Types.ObjectId | null;
  contentHash: string;
  createdAt: Date;
  updatedAt: Date;
}

const questionSchema = new Schema<IQuestion>(
  {
    questionCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    examCategories: {
      type: [String],
      enum: EXAM_CATEGORIES,
      required: true,
      index: true,
    },
    countryCode: { type: String, required: true, uppercase: true, trim: true },
    subject: { type: String, required: true, trim: true, index: true },
    topic: { type: String, required: true, trim: true, index: true },
    subtopic: { type: String, default: "", trim: true },
    clinicalSystem: { type: String, required: true, trim: true, index: true },
    competency: { type: String, default: "Clinical Assessment", trim: true },
    difficulty: { type: String, enum: ["easy", "moderate", "hard"], required: true },
    cognitiveLevel: {
      type: String,
      enum: ["recall", "application", "clinical_reasoning"],
      default: "clinical_reasoning",
    },
    questionType: {
      type: String,
      enum: ["standalone", "case_based", "media_enhanced"],
      default: "standalone",
    },
    clinicalCaseId: { type: Schema.Types.ObjectId, ref: "ClinicalCase", default: null },
    questionText: { type: String, required: true, trim: true },
    options: {
      type: [{ key: String, text: String }],
      required: true,
      validate: [(val: IQuestionOption[]) => val.length >= 2, "At least 2 options required"],
    },
    correctOptionKey: { type: String, required: true, trim: true },
    correctRationale: { type: String, required: true, trim: true },
    distractorExplanations: { type: Schema.Types.Mixed, default: {} },
    clinicalReferences: { type: [String], default: [] },
    mediaUrls: { type: [String], default: [] },
    isAiDraft: { type: Boolean, default: false },
    authorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    clinicalReviewerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    version: { type: Number, required: true, default: 1 },
    approvalStatus: {
      type: String,
      enum: ["draft", "in_review", "approved", "archived", "retired"],
      default: "draft",
      index: true,
    },
    lastReviewedAt: { type: Date, default: null },
    blueprintTag: { type: String, default: "Core", trim: true },
    importBatchId: { type: Schema.Types.ObjectId, ref: "ImportBatch", default: null, index: true },
    contentHash: { type: String, required: true, unique: true },
  },
  {
    collection: "questions",
    timestamps: true,
  }
);

questionSchema.index({ examCategories: 1, approvalStatus: 1, subject: 1 });

export const QuestionModel =
  (mongoose.models.Question as mongoose.Model<IQuestion>) ||
  mongoose.model<IQuestion>("Question", questionSchema);
