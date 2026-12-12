import mongoose, { Schema, type Document, type Types } from "mongoose";
import {
  STAGE_CATEGORIES,
  type IPathwayDependency,
  type StageCategory,
} from "./pathwayTemplate.model";

export const STAGE_STATUSES = [
  "Not Started",
  "Prerequisite Pending",
  "Available",
  "Payment Required",
  "Payment Completed",
  "Documents Required",
  "Documents Submitted",
  "Under Review",
  "Correction Required",
  "In Progress",
  "External Authority Pending",
  "Completed",
  "Verified",
  "Not Applicable",
  "On Hold",
  "Cancelled",
] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export interface IStageChangeLog {
  actorUserId: Types.ObjectId | null;
  changedAt: Date;
  reason: string;
  evidenceRef: string | null;
  changes: Record<string, unknown>;
}

export interface IStudentStageRecord {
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
  assignedMentorId: Types.ObjectId | null;
  approvalRequired: boolean;
  completionCriteria: string;
  studentInstructions: string;
  supportingResources: { label: string; url: string }[];
  position: { x: number; y: number };

  stageStatus: StageStatus;
  paymentStatus: "not_required" | "pending" | "paid" | "refunded";
  serviceStatus: "not_started" | "in_progress" | "completed";
  regulatoryOutcomeStatus: "not_applicable" | "pending" | "approved" | "rejected" | "appeal";
  studentVisibleNotes: string;
  confidentialInternalNotes: string;
  deadlineAt: Date | null;
  internalCompetencyScore: number | null;
  changeLog: IStageChangeLog[];
}

export interface IStudentPathway extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  templateId: Types.ObjectId;
  templateKey: string;
  templateVersion: number;
  countryCode: string;
  authorityCode: string;
  name: string;
  scopeLimitationNote: string;
  pathwayRole: "primary" | "additional_paid";
  isPaidAddon: boolean;
  sourceOrderId: Types.ObjectId | null;
  sourceEntitlementId: Types.ObjectId | null;
  validUntil: Date | null;
  status: "active" | "completed" | "archived";
  stages: IStudentStageRecord[];
  dependencies: IPathwayDependency[];
  createdAt: Date;
  updatedAt: Date;
}

const studentStageSchema = new Schema<IStudentStageRecord>(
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
    servicePriceMinorUnits: { type: Number, required: true, default: 0 },
    regulatorFeeDisplay: { type: String, default: "" },
    currency: { type: String, required: true, default: "INR" },
    estimatedDuration: { type: String, required: true, default: "2–4 weeks" },
    assignedDepartment: { type: String, required: true, default: "Licensing" },
    assignedMentorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvalRequired: { type: Boolean, required: true, default: true },
    completionCriteria: { type: String, required: true, default: "" },
    studentInstructions: { type: String, required: true, default: "" },
    supportingResources: { type: [{ label: String, url: String }], default: [] },
    position: {
      x: { type: Number, required: true, default: 0 },
      y: { type: Number, required: true, default: 0 },
    },
    stageStatus: { type: String, enum: STAGE_STATUSES, required: true, default: "Not Started" },
    paymentStatus: {
      type: String,
      enum: ["not_required", "pending", "paid", "refunded"],
      required: true,
      default: "not_required",
    },
    serviceStatus: {
      type: String,
      enum: ["not_started", "in_progress", "completed"],
      required: true,
      default: "not_started",
    },
    regulatoryOutcomeStatus: {
      type: String,
      enum: ["not_applicable", "pending", "approved", "rejected", "appeal"],
      required: true,
      default: "not_applicable",
    },
    studentVisibleNotes: { type: String, default: "" },
    confidentialInternalNotes: { type: String, default: "" },
    deadlineAt: { type: Date, default: null },
    internalCompetencyScore: { type: Number, default: null },
    changeLog: {
      type: [
        {
          actorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
          changedAt: { type: Date, required: true },
          reason: { type: String, required: true },
          evidenceRef: { type: String, default: null },
          changes: { type: Schema.Types.Mixed, default: {} },
        },
      ],
      default: [],
    },
  },
  { _id: false }
);

const studentPathwaySchema = new Schema<IStudentPathway>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    studentId: { type: String, required: true, trim: true, index: true },
    templateId: { type: Schema.Types.ObjectId, ref: "PathwayTemplate", required: true },
    templateKey: { type: String, required: true, trim: true },
    templateVersion: { type: Number, required: true },
    countryCode: { type: String, required: true, uppercase: true, trim: true },
    authorityCode: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    scopeLimitationNote: { type: String, default: "" },
    pathwayRole: {
      type: String,
      enum: ["primary", "additional_paid"],
      required: true,
      default: "primary",
      index: true,
    },
    isPaidAddon: { type: Boolean, required: true, default: false },
    sourceOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    sourceEntitlementId: { type: Schema.Types.ObjectId, ref: "Entitlement", default: null },
    validUntil: { type: Date, default: null },
    status: {
      type: String,
      enum: ["active", "completed", "archived"],
      required: true,
      default: "active",
      index: true,
    },
    stages: { type: [studentStageSchema], default: [] },
    dependencies: {
      type: [{ fromStageKey: String, toStageKey: String, condition: String }],
      default: [],
    },
  },
  {
    collection: "student_pathways",
    timestamps: true,
  }
);

studentPathwaySchema.index({ studentUserId: 1, status: 1 });
studentPathwaySchema.index(
  { studentUserId: 1 },
  {
    name: "uniq_active_primary_pathway_per_student",
    unique: true,
    partialFilterExpression: { status: "active", pathwayRole: "primary" },
  }
);
studentPathwaySchema.index(
  { studentUserId: 1, countryCode: 1, authorityCode: 1 },
  {
    name: "uniq_active_country_authority_per_student",
    unique: true,
    partialFilterExpression: { status: "active" },
  }
);

export const StudentPathwayModel =
  (mongoose.models.StudentPathway as mongoose.Model<IStudentPathway>) ||
  mongoose.model<IStudentPathway>("StudentPathway", studentPathwaySchema);
