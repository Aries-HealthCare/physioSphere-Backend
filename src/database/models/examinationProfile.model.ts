import mongoose, { Schema, type Document } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export const LAYOUT_PROFILES = [
  "npte_fsbpt",
  "dha_prometric",
  "doh_pearson_vue",
  "cpte_risr",
  "apc_case_papers",
  "mohap_prometric",
] as const;
export type ExamLayoutProfile = (typeof LAYOUT_PROFILES)[number];

export interface IExaminationProfile extends Document {
  examCategory: ExamCategory;
  displayName: string;
  testingProvider: string;
  officialReferenceUrl: string;
  dateReviewed: string;
  layoutProfile: ExamLayoutProfile;
  defaultQuestionCount: number;
  defaultDurationMinutes: number;
  defaultSectionsCount: number;
  defaultPaperCount: number;
  navigationRules: string;
  breakPolicy: string;
  permittedTools: string[];
  scopeNote: string;
}

const examinationProfileSchema = new Schema<IExaminationProfile>(
  {
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true, unique: true },
    displayName: { type: String, required: true },
    testingProvider: { type: String, required: true },
    officialReferenceUrl: { type: String, required: true },
    dateReviewed: { type: String, required: true },
    layoutProfile: { type: String, enum: LAYOUT_PROFILES, required: true },
    defaultQuestionCount: { type: Number, required: true },
    defaultDurationMinutes: { type: Number, required: true },
    defaultSectionsCount: { type: Number, required: true, default: 1 },
    defaultPaperCount: { type: Number, required: true, default: 1 },
    navigationRules: { type: String, required: true },
    breakPolicy: { type: String, required: true },
    permittedTools: { type: [String], default: [] },
    scopeNote: { type: String, default: "" },
  },
  {
    collection: "examination_profiles",
    timestamps: true,
  }
);

export const ExaminationProfileModel =
  (mongoose.models.ExaminationProfile as mongoose.Model<IExaminationProfile>) ||
  mongoose.model<IExaminationProfile>("ExaminationProfile", examinationProfileSchema);
