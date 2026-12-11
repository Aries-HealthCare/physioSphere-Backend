import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface IClinicalCase extends Document {
  caseCode: string;
  examCategory: ExamCategory;
  title: string;
  patientDemographics: string;
  clinicalVignette: string;
  clinicalFindings: string;
  investigations: string;
  mediaUrls: string[];
  authorId: Types.ObjectId | null;
  clinicalReviewerId: Types.ObjectId | null;
  approvalStatus: "draft" | "in_review" | "approved" | "archived";
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const clinicalCaseSchema = new Schema<IClinicalCase>(
  {
    caseCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true, index: true },
    title: { type: String, required: true, trim: true },
    patientDemographics: { type: String, required: true, trim: true },
    clinicalVignette: { type: String, required: true, trim: true },
    clinicalFindings: { type: String, default: "", trim: true },
    investigations: { type: String, default: "", trim: true },
    mediaUrls: { type: [String], default: [] },
    authorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    clinicalReviewerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvalStatus: {
      type: String,
      enum: ["draft", "in_review", "approved", "archived"],
      default: "draft",
      index: true,
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "clinical_cases",
    timestamps: true,
  }
);

export const ClinicalCaseModel =
  (mongoose.models.ClinicalCase as mongoose.Model<IClinicalCase>) ||
  mongoose.model<IClinicalCase>("ClinicalCase", clinicalCaseSchema);
