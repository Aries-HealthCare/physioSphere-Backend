import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";
import { LAYOUT_PROFILES, type ExamLayoutProfile } from "./examinationProfile.model";

export const EXAM_CATEGORY_TO_COUNTRY: Record<ExamCategory, string> = {
  NPTE: "US",
  CPTE_WRITTEN: "CA",
  APC_WRITTEN: "AU",
  DHA: "AE",
  DOH: "AE",
  MOHAP: "AE",
};

export interface IExamPriceEntry {
  currency: "INR" | "USD";
  amountMinorUnits: number;
  taxRateBps: number;
}

export interface IExamSectionDef {
  sectionIndex: number;
  title: string;
  durationSeconds: number;
  lockOnSubmit: boolean;
  breakAfterSeconds: number;
  questionIds: Types.ObjectId[];
}

export interface IFrozenQuestionSnapshot {
  questionId: string;
  questionCode: string;
  sectionIndex: number;
  subject: string;
  topic: string;
  clinicalSystem: string;
  difficulty: string;
  questionType: string;
  clinicalCase: {
    caseCode: string;
    title: string;
    patientDemographics: string;
    clinicalVignette: string;
    clinicalFindings: string;
    investigations: string;
    mediaUrls: string[];
  } | null;
  questionText: string;
  options: { key: string; text: string }[];
  correctOptionKey: string;
  correctRationale: string;
  distractorExplanations: Record<string, string>;
  clinicalReferences: string[];
  mediaUrls: string[];
  isUnscored: boolean;
}

export interface IExamination extends Document {
  examCode: string;
  title: string;
  examCategory: ExamCategory;
  countryCode: string;
  bucket: number;
  difficultyTier: "easy" | "moderate" | "hard" | "hardest";
  validityDays: number;
  prices: IExamPriceEntry[];
  sourceFileName: string | null;
  importBatchId: Types.ObjectId | null;
  layoutProfile: ExamLayoutProfile;
  mode: "authentic" | "training";
  isFreeDiagnostic: boolean;
  version: number;
  status: "draft" | "published" | "archived";
  sections: IExamSectionDef[];
  totalDurationSeconds: number;
  unscoredQuestionIds: Types.ObjectId[];
  allowQuestionTimerVisibility: boolean;
  allowBackNavigation: boolean;
  allowFlagging: boolean;
  allowHighlight: boolean;
  allowElimination: boolean;
  allowNotes: boolean;
  internalBenchmarkPercent: number;
  publishedSnapshotAt: Date | null;
  frozenQuestionsSnapshot: IFrozenQuestionSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

const examPriceSchema = new Schema<IExamPriceEntry>(
  {
    currency: { type: String, enum: ["INR", "USD"], required: true },
    amountMinorUnits: { type: Number, required: true, min: 100 },
    taxRateBps: { type: Number, default: 1800, min: 0, max: 5000 },
  },
  { _id: false }
);

const examSectionSchema = new Schema<IExamSectionDef>(
  {
    sectionIndex: { type: Number, required: true },
    title: { type: String, required: true },
    durationSeconds: { type: Number, required: true, min: 30 },
    lockOnSubmit: { type: Boolean, default: false },
    breakAfterSeconds: { type: Number, default: 0 },
    questionIds: [{ type: Schema.Types.ObjectId, ref: "Question" }],
  },
  { _id: false }
);

const examinationSchema = new Schema<IExamination>(
  {
    examCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true, index: true },
    countryCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
      default: function (this: Partial<IExamination> | null) {
        return this?.examCategory ? EXAM_CATEGORY_TO_COUNTRY[this.examCategory] || "US" : "US";
      },
    },
    bucket: { type: Number, default: 1, min: 1, max: 10, index: true },
    difficultyTier: {
      type: String,
      enum: ["easy", "moderate", "hard", "hardest"],
      default: "moderate",
      index: true,
    },
    validityDays: { type: Number, required: true, min: 1, max: 730, default: 90 },
    prices: {
      type: [examPriceSchema],
      required: true,
      default: () => [{ currency: "INR", amountMinorUnits: 99900, taxRateBps: 1800 }],
      validate: {
        validator: (arr: IExamPriceEntry[]) => Array.isArray(arr) && arr.length > 0 && arr.every((p) => p.amountMinorUnits >= 100),
        message: "Every examination must have positive paid pricing (at least 100 minor units).",
      },
    },
    sourceFileName: { type: String, default: null },
    importBatchId: { type: Schema.Types.ObjectId, ref: "ImportBatch", default: null },
    layoutProfile: { type: String, enum: LAYOUT_PROFILES, required: true },
    mode: { type: String, enum: ["authentic", "training"], default: "authentic" },
    isFreeDiagnostic: { type: Boolean, default: false, index: true },
    version: { type: Number, required: true, default: 1 },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      index: true,
    },
    sections: { type: [examSectionSchema], required: true },
    totalDurationSeconds: { type: Number, required: true, min: 30 },
    unscoredQuestionIds: [{ type: Schema.Types.ObjectId, ref: "Question" }],
    allowQuestionTimerVisibility: { type: Boolean, default: true },
    allowBackNavigation: { type: Boolean, default: true },
    allowFlagging: { type: Boolean, default: true },
    allowHighlight: { type: Boolean, default: true },
    allowElimination: { type: Boolean, default: true },
    allowNotes: { type: Boolean, default: false },
    internalBenchmarkPercent: { type: Number, default: 65, min: 1, max: 100 },
    publishedSnapshotAt: { type: Date, default: null },
    frozenQuestionsSnapshot: { type: Schema.Types.Mixed, default: [] },
  },
  {
    collection: "examinations",
    timestamps: true,
  }
);

export const ExaminationModel =
  (mongoose.models.Examination as mongoose.Model<IExamination>) ||
  mongoose.model<IExamination>("Examination", examinationSchema);
