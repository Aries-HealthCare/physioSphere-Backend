import mongoose, { Schema, type Document } from "mongoose";

export const STAGE_CATEGORIES = [
  "documentation",
  "credential_evaluation",
  "administrative",
  "examination_prep",
  "regulatory_outcome",
] as const;
export type StageCategory = (typeof STAGE_CATEGORIES)[number];

export interface IPathwayStageDef {
  stageKey: string;
  name: string;
  order: number;
  description: string;
  category: StageCategory;
  isOptional: boolean;
  isConditional: boolean;
  parallelGroup: string | null;
  requiredDocuments: string[];
  optionalDocuments: string[];
  servicePriceMinorUnits: number;
  regulatorFeeDisplay: string;
  currency: string;
  estimatedDuration: string;
  assignedDepartment: string;
  approvalRequired: boolean;
  completionCriteria: string;
  studentInstructions: string;
  supportingResources: { label: string; url: string }[];
  position: { x: number; y: number };
}

export interface IPathwayDependency {
  fromStageKey: string;
  toStageKey: string;
  condition?: string;
}

export interface IPathwayTemplate extends Document {
  templateKey: string;
  countryCode: string;
  authorityCode: string;
  name: string;
  version: number;
  status: "draft" | "published" | "archived";
  officialReferenceUrl: string;
  effectiveDate: Date;
  reviewDate: Date;
  scopeLimitationNote: string;
  stages: IPathwayStageDef[];
  dependencies: IPathwayDependency[];
  createdAt: Date;
  updatedAt: Date;
}

const stageDefSchema = new Schema<IPathwayStageDef>(
  {
    stageKey: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    order: { type: Number, required: true },
    description: { type: String, required: true, trim: true },
    category: { type: String, enum: STAGE_CATEGORIES, required: true },
    isOptional: { type: Boolean, required: true, default: false },
    isConditional: { type: Boolean, required: true, default: false },
    parallelGroup: { type: String, default: null },
    requiredDocuments: { type: [String], default: [] },
    optionalDocuments: { type: [String], default: [] },
    servicePriceMinorUnits: { type: Number, required: true, default: 0, min: 0 },
    regulatorFeeDisplay: { type: String, default: "Official authority fee separate" },
    currency: { type: String, required: true, default: "INR" },
    estimatedDuration: { type: String, required: true, default: "2–4 weeks" },
    assignedDepartment: { type: String, required: true, default: "Licensing" },
    approvalRequired: { type: Boolean, required: true, default: true },
    completionCriteria: { type: String, required: true, default: "Document & review verification" },
    studentInstructions: { type: String, required: true, default: "" },
    supportingResources: {
      type: [{ label: String, url: String }],
      default: [],
    },
    position: {
      x: { type: Number, required: true, default: 0 },
      y: { type: Number, required: true, default: 0 },
    },
  },
  { _id: false }
);

const dependencySchema = new Schema<IPathwayDependency>(
  {
    fromStageKey: { type: String, required: true, trim: true },
    toStageKey: { type: String, required: true, trim: true },
    condition: { type: String, default: undefined },
  },
  { _id: false }
);

const pathwayTemplateSchema = new Schema<IPathwayTemplate>(
  {
    templateKey: { type: String, required: true, trim: true, lowercase: true },
    countryCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    authorityCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    version: { type: Number, required: true, default: 1 },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      required: true,
      default: "draft",
      index: true,
    },
    officialReferenceUrl: { type: String, required: true, trim: true },
    effectiveDate: { type: Date, required: true, default: () => new Date() },
    reviewDate: { type: Date, required: true, default: () => new Date(Date.now() + 180 * 86400000) },
    scopeLimitationNote: { type: String, default: "" },
    stages: { type: [stageDefSchema], default: [] },
    dependencies: { type: [dependencySchema], default: [] },
  },
  {
    collection: "pathway_templates",
    timestamps: true,
  }
);

pathwayTemplateSchema.index({ templateKey: 1, version: 1 }, { unique: true });

export const PathwayTemplateModel =
  (mongoose.models.PathwayTemplate as mongoose.Model<IPathwayTemplate>) ||
  mongoose.model<IPathwayTemplate>("PathwayTemplate", pathwayTemplateSchema);
