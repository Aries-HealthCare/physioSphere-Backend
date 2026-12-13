import mongoose, { Schema, type Document, type Types } from "mongoose";

export const LEAD_SOURCES = [
  "organic_search",
  "paid_ads",
  "social_media",
  "referral",
  "whatsapp",
  "direct_website",
  "partner_university",
  "offline_event",
  "cold_calling",
  "email_enquiry",
  "manual_entry",
  "csv_import",
  "other",
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STAGES = [
  "New",
  "Contacted",
  "Qualified",
  "FollowUp",
  "FutureProspect",
  "Converted",
  "Lost",
  "Archived",
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_TASK_TYPES = [
  "call",
  "whatsapp",
  "email",
  "document_followup",
  "demo_session",
  "other",
] as const;

export type LeadTaskType = (typeof LEAD_TASK_TYPES)[number];

export interface ILeadNote {
  _id?: Types.ObjectId;
  authorUserId: Types.ObjectId;
  authorName: string;
  body: string;
  createdAt: Date;
}

export interface ILeadTask {
  _id?: Types.ObjectId;
  title: string;
  taskType: LeadTaskType;
  dueAt: Date;
  status: "open" | "completed" | "cancelled";
  assignedToUserId: Types.ObjectId | null;
  assignedToName: string | null;
  createdByUserId: Types.ObjectId;
  completedAt: Date | null;
  completionNote: string | null;
  createdAt: Date;
}

export interface ILeadStageHistoryEntry {
  fromStage: string | null;
  toStage: string;
  changedByUserId: Types.ObjectId | null;
  changedByName: string;
  reason: string | null;
  changedAt: Date;
}

export interface ILead extends Document {
  leadId: string;
  status: LeadStage;
  priority: "low" | "medium" | "high";
  leadSource: LeadSource;
  fullName: string;
  normalizedPhone: string;
  email: string;
  cityState: string;
  qualification: string;
  preferredPathway: string;
  consultationTime: string;
  experienceYears: string;
  message: string;
  sourcePage: string;
  landingPage: string;
  referrer: string;
  formId: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  fingerprint: string;
  assignedToUserId: Types.ObjectId | null;
  assignedToName: string | null;
  nextFollowUpAt: Date | null;
  lastContactedAt: Date | null;
  interestedServices: string[];
  recommendedPackageCode: string | null;
  expectedPurchaseAmountInr: number | null;
  isFutureProspect: boolean;
  nonConversionReason: string | null;
  linkedStudentUserId: Types.ObjectId | null;
  linkedStudentId: string | null;
  convertedAt: Date | null;
  notes: ILeadNote[];
  tasks: ILeadTask[];
  stageHistory: ILeadStageHistoryEntry[];
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const leadNoteSchema = new Schema<ILeadNote>(
  {
    authorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true }
);

const leadTaskSchema = new Schema<ILeadTask>(
  {
    title: { type: String, required: true, trim: true, maxlength: 240 },
    taskType: { type: String, enum: LEAD_TASK_TYPES, required: true, default: "call" },
    dueAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["open", "completed", "cancelled"],
      required: true,
      default: "open",
    },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    assignedToName: { type: String, default: null, trim: true, maxlength: 120 },
    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    completedAt: { type: Date, default: null },
    completionNote: { type: String, default: null, trim: true, maxlength: 1000 },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true }
);

const leadStageHistorySchema = new Schema<ILeadStageHistoryEntry>(
  {
    fromStage: { type: String, default: null },
    toStage: { type: String, required: true },
    changedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    changedByName: { type: String, required: true, trim: true, maxlength: 120 },
    reason: { type: String, default: null, trim: true, maxlength: 400 },
    changedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const leadSchema = new Schema<ILead>(
  {
    leadId: { type: String, required: true, unique: true, trim: true },
    status: {
      type: String,
      enum: LEAD_STAGES,
      required: true,
      default: "New",
      index: true,
    },
    priority: {
      type: String,
      enum: ["low", "medium", "high"],
      required: true,
      default: "medium",
      index: true,
    },
    leadSource: {
      type: String,
      enum: LEAD_SOURCES,
      required: true,
      default: "direct_website",
      index: true,
    },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    normalizedPhone: { type: String, required: true, trim: true, maxlength: 30 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 160 },
    cityState: { type: String, default: "", trim: true, maxlength: 120 },
    qualification: { type: String, required: true, trim: true, maxlength: 100 },
    preferredPathway: { type: String, required: true, trim: true, maxlength: 100 },
    consultationTime: { type: String, default: "", trim: true, maxlength: 100 },
    experienceYears: { type: String, default: "Not specified", trim: true, maxlength: 50 },
    message: { type: String, default: "", trim: true, maxlength: 1000 },
    sourcePage: { type: String, default: "/", trim: true, maxlength: 200 },
    landingPage: { type: String, default: "/", trim: true, maxlength: 200 },
    referrer: { type: String, default: "direct", trim: true, maxlength: 300 },
    formId: { type: String, default: "smart_enquiry_form", trim: true, maxlength: 80, index: true },
    utmSource: { type: String, default: "", trim: true, maxlength: 100 },
    utmMedium: { type: String, default: "", trim: true, maxlength: 100 },
    utmCampaign: { type: String, default: "", trim: true, maxlength: 100 },
    utmTerm: { type: String, default: "", trim: true, maxlength: 100 },
    utmContent: { type: String, default: "", trim: true, maxlength: 100 },
    fingerprint: { type: String, required: true, index: true },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    assignedToName: { type: String, default: null, trim: true, maxlength: 120 },
    nextFollowUpAt: { type: Date, default: null, index: true },
    lastContactedAt: { type: Date, default: null },
    interestedServices: { type: [String], default: [] },
    recommendedPackageCode: { type: String, default: null, trim: true, maxlength: 80 },
    expectedPurchaseAmountInr: { type: Number, default: null, min: 0 },
    isFutureProspect: { type: Boolean, default: false, index: true },
    nonConversionReason: { type: String, default: null, trim: true, maxlength: 400 },
    linkedStudentUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    linkedStudentId: { type: String, default: null, trim: true, maxlength: 60 },
    convertedAt: { type: Date, default: null },
    notes: { type: [leadNoteSchema], default: [] },
    tasks: { type: [leadTaskSchema], default: [] },
    stageHistory: { type: [leadStageHistorySchema], default: [] },
    submittedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "leads",
    timestamps: true,
  }
);

leadSchema.index({ fingerprint: 1, submittedAt: -1 });
leadSchema.index({ leadSource: 1, createdAt: -1 });
leadSchema.index({ status: 1, nextFollowUpAt: 1 });
leadSchema.index({ assignedToUserId: 1, status: 1 });
leadSchema.index({ createdAt: -1 });

export const LeadModel =
  (mongoose.models.Lead as mongoose.Model<ILead>) ||
  mongoose.model<ILead>("Lead", leadSchema);
