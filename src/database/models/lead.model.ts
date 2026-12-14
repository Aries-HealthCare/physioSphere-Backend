import mongoose, { Schema, type Document, type Types } from "mongoose";

export const LEAD_SOURCES = [
  "google_organic",
  "bing_organic",
  "organic_search",
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "paid_ads",
  "social_media",
  "referral",
  "student_referral",
  "college_campaign",
  "email_campaign",
  "whatsapp",
  "direct_website",
  "partner_university",
  "offline_event",
  "cold_calling",
  "email_enquiry",
  "manual_entry",
  "csv_import",
  "unknown",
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

export const LEAD_PIPELINE_STATUSES = [
  "New Lead",
  "Contact Pending",
  "Contacted",
  "Follow-up Required",
  "Counselling Required",
  "Country Selection Pending",
  "Consultation Interested",
  "Consultation Scheduled",
  "Consultation Completed",
  "Student Registration Pending",
  "Student Registered",
  "Package Interested",
  "Payment Pending",
  "Converted",
  "Not Interested",
  "Closed",
] as const;

export type LeadPipelineStatus = (typeof LEAD_PIPELINE_STATUSES)[number];

export type LeadRegistrationStatus =
  | "not_registered"
  | "registered_unverified"
  | "registered_verified";

export type LeadConsultationStatus =
  | "none"
  | "interested"
  | "scheduled"
  | "completed"
  | "cancelled";

export type LeadPaymentStatus = "unpaid" | "pending" | "paid" | "refunded";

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

export interface ILeadAttributionSnapshot {
  source: LeadSource;
  subsource: string;
  formType: string;
  formName: string;
  landingPage: string;
  originatingPage: string;
  referrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  capturedAt: Date;
}

export interface ILeadEnquiryActivity {
  _id?: Types.ObjectId;
  enquiryRef: string;
  formType: string;
  formName: string;
  originatingPage: string;
  landingPage: string;
  targetCareerCountry: string;
  licensingPathway: string;
  interestedExamination: string;
  interestedServiceId: string | null;
  interestedServiceName: string | null;
  interestedPackageId: string | null;
  interestedPackageName: string | null;
  qualification: string;
  message: string;
  leadSource: LeadSource;
  leadSubsource: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  idempotencyKey: string | null;
  submittedAt: Date;
}

export interface ILeadCommunicationEntry {
  _id?: Types.ObjectId;
  channel: "call" | "whatsapp" | "email" | "in_person" | "system";
  direction: "inbound" | "outbound";
  summary: string;
  deliveryStatus: string;
  recordedByUserId: Types.ObjectId | null;
  recordedByName: string;
  recordedAt: Date;
}

export interface ILeadDuplicateFlags {
  hasConflict: boolean;
  conflictingLeadIds: string[];
  conflictReason: string | null;
  resolution: "pending" | "kept_separate" | "dismissed" | null;
  reviewedByUserId: Types.ObjectId | null;
  reviewedAt: Date | null;
}

export interface ILeadConsent {
  contactPermission: boolean;
  marketingConsent: boolean;
  consentTimestamp: Date | null;
  privacyPolicyVersion: string;
  consentSource: string;
}

export interface ILeadAcknowledgementEmail {
  status: "not_sent" | "queued" | "sent" | "failed" | "skipped_unconfigured";
  provider: string | null;
  messageId: string | null;
  sentAt: Date | null;
  lastError: string | null;
}

export interface ILead extends Document {
  leadId: string;
  status: LeadStage;
  pipelineStatus: LeadPipelineStatus;
  priority: "low" | "medium" | "high";
  leadSource: LeadSource;
  leadSubsource: string;
  formType: string;
  formName: string;
  originatingPage: string;
  fullName: string;
  countryCallingCode: string;
  rawMobileNumber: string;
  normalizedPhone: string;
  email: string;
  emailVerifiedStatus: "unverified" | "verified";
  mobileVerifiedStatus: "unverified" | "verified";
  cityState: string;
  currentCity: string;
  currentState: string;
  countryOfResidence: string;
  qualification: string;
  qualificationOther: string;
  graduationYear: string;
  preferredPathway: string;
  targetCareerCountry: string;
  licensingPathway: string;
  interestedExamination: string;
  examTimeline: string;
  consultationTime: string;
  preferredContactMethod: string;
  howDidYouHear: string;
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
  firstTouchAttribution: ILeadAttributionSnapshot | null;
  latestTouchAttribution: ILeadAttributionSnapshot | null;
  fingerprint: string;
  assignedToUserId: Types.ObjectId | null;
  assignedToName: string | null;
  assignedDepartment: string | null;
  nextFollowUpAt: Date | null;
  lastContactedAt: Date | null;
  nextAction: string | null;
  interestedServiceId: string | null;
  interestedServiceName: string | null;
  interestedPackageId: string | null;
  interestedPackageName: string | null;
  consultationInterest: boolean;
  mockTestInterest: boolean;
  coachingInterest: boolean;
  documentationInterest: boolean;
  interestedServices: string[];
  recommendedPackageCode: string | null;
  expectedPurchaseAmountInr: number | null;
  isFutureProspect: boolean;
  nonConversionReason: string | null;
  registrationStatus: LeadRegistrationStatus;
  consultationStatus: LeadConsultationStatus;
  paymentStatus: LeadPaymentStatus;
  linkedStudentUserId: Types.ObjectId | null;
  linkedStudentId: string | null;
  registeredAt: Date | null;
  convertedAt: Date | null;
  enquiryCount: number;
  lastEnquiryAt: Date;
  enquiryActivities: ILeadEnquiryActivity[];
  communicationHistory: ILeadCommunicationEntry[];
  duplicateFlags: ILeadDuplicateFlags;
  consent: ILeadConsent;
  acknowledgementEmail: ILeadAcknowledgementEmail;
  idempotencyKeys: string[];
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

const leadAttributionSnapshotSchema = new Schema<ILeadAttributionSnapshot>(
  {
    source: { type: String, enum: LEAD_SOURCES, required: true, default: "direct_website" },
    subsource: { type: String, default: "", trim: true, maxlength: 80 },
    formType: { type: String, default: "general_enquiry", trim: true, maxlength: 80 },
    formName: { type: String, default: "Website Enquiry Form", trim: true, maxlength: 120 },
    landingPage: { type: String, default: "/", trim: true, maxlength: 200 },
    originatingPage: { type: String, default: "/", trim: true, maxlength: 200 },
    referrer: { type: String, default: "direct", trim: true, maxlength: 300 },
    utmSource: { type: String, default: "", trim: true, maxlength: 100 },
    utmMedium: { type: String, default: "", trim: true, maxlength: 100 },
    utmCampaign: { type: String, default: "", trim: true, maxlength: 100 },
    utmContent: { type: String, default: "", trim: true, maxlength: 100 },
    utmTerm: { type: String, default: "", trim: true, maxlength: 100 },
    capturedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const leadEnquiryActivitySchema = new Schema<ILeadEnquiryActivity>(
  {
    enquiryRef: { type: String, required: true, trim: true, maxlength: 40 },
    formType: { type: String, default: "general_enquiry", trim: true, maxlength: 80 },
    formName: { type: String, default: "Website Enquiry Form", trim: true, maxlength: 120 },
    originatingPage: { type: String, default: "/", trim: true, maxlength: 200 },
    landingPage: { type: String, default: "/", trim: true, maxlength: 200 },
    targetCareerCountry: { type: String, default: "", trim: true, maxlength: 120 },
    licensingPathway: { type: String, default: "", trim: true, maxlength: 140 },
    interestedExamination: { type: String, default: "", trim: true, maxlength: 120 },
    interestedServiceId: { type: String, default: null, trim: true, maxlength: 80 },
    interestedServiceName: { type: String, default: null, trim: true, maxlength: 160 },
    interestedPackageId: { type: String, default: null, trim: true, maxlength: 80 },
    interestedPackageName: { type: String, default: null, trim: true, maxlength: 160 },
    qualification: { type: String, default: "", trim: true, maxlength: 120 },
    message: { type: String, default: "", trim: true, maxlength: 1000 },
    leadSource: { type: String, enum: LEAD_SOURCES, default: "direct_website" },
    leadSubsource: { type: String, default: "", trim: true, maxlength: 80 },
    utmSource: { type: String, default: "", trim: true, maxlength: 100 },
    utmMedium: { type: String, default: "", trim: true, maxlength: 100 },
    utmCampaign: { type: String, default: "", trim: true, maxlength: 100 },
    idempotencyKey: { type: String, default: null, trim: true, maxlength: 120 },
    submittedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true }
);

const leadCommunicationSchema = new Schema<ILeadCommunicationEntry>(
  {
    channel: {
      type: String,
      enum: ["call", "whatsapp", "email", "in_person", "system"],
      required: true,
    },
    direction: {
      type: String,
      enum: ["inbound", "outbound"],
      required: true,
      default: "outbound",
    },
    summary: { type: String, required: true, trim: true, maxlength: 1000 },
    deliveryStatus: { type: String, default: "logged", trim: true, maxlength: 60 },
    recordedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    recordedByName: { type: String, required: true, trim: true, maxlength: 120 },
    recordedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true }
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
    pipelineStatus: {
      type: String,
      enum: LEAD_PIPELINE_STATUSES,
      required: true,
      default: "New Lead",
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
    leadSubsource: { type: String, default: "", trim: true, maxlength: 80 },
    formType: { type: String, default: "general_enquiry", trim: true, maxlength: 80, index: true },
    formName: { type: String, default: "Website Enquiry Form", trim: true, maxlength: 120 },
    originatingPage: { type: String, default: "/", trim: true, maxlength: 200, index: true },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    countryCallingCode: { type: String, default: "+91", trim: true, maxlength: 10 },
    rawMobileNumber: { type: String, default: "", trim: true, maxlength: 30 },
    normalizedPhone: { type: String, required: true, trim: true, maxlength: 30, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 160, index: true },
    emailVerifiedStatus: {
      type: String,
      enum: ["unverified", "verified"],
      default: "unverified",
    },
    mobileVerifiedStatus: {
      type: String,
      enum: ["unverified", "verified"],
      default: "unverified",
    },
    cityState: { type: String, default: "", trim: true, maxlength: 120 },
    currentCity: { type: String, default: "", trim: true, maxlength: 80 },
    currentState: { type: String, default: "", trim: true, maxlength: 80 },
    countryOfResidence: { type: String, default: "", trim: true, maxlength: 80 },
    qualification: { type: String, required: true, trim: true, maxlength: 100 },
    qualificationOther: { type: String, default: "", trim: true, maxlength: 140 },
    graduationYear: { type: String, default: "", trim: true, maxlength: 20 },
    preferredPathway: { type: String, required: true, trim: true, maxlength: 120 },
    targetCareerCountry: { type: String, default: "", trim: true, maxlength: 120, index: true },
    licensingPathway: { type: String, default: "", trim: true, maxlength: 140, index: true },
    interestedExamination: { type: String, default: "", trim: true, maxlength: 120 },
    examTimeline: { type: String, default: "", trim: true, maxlength: 140 },
    consultationTime: { type: String, default: "", trim: true, maxlength: 100 },
    preferredContactMethod: { type: String, default: "", trim: true, maxlength: 60 },
    howDidYouHear: { type: String, default: "", trim: true, maxlength: 120 },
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
    firstTouchAttribution: { type: leadAttributionSnapshotSchema, default: null },
    latestTouchAttribution: { type: leadAttributionSnapshotSchema, default: null },
    fingerprint: { type: String, required: true, index: true },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    assignedToName: { type: String, default: null, trim: true, maxlength: 120 },
    assignedDepartment: { type: String, default: null, trim: true, maxlength: 80 },
    nextFollowUpAt: { type: Date, default: null, index: true },
    lastContactedAt: { type: Date, default: null },
    nextAction: { type: String, default: null, trim: true, maxlength: 240 },
    interestedServiceId: { type: String, default: null, trim: true, maxlength: 80 },
    interestedServiceName: { type: String, default: null, trim: true, maxlength: 160 },
    interestedPackageId: { type: String, default: null, trim: true, maxlength: 80 },
    interestedPackageName: { type: String, default: null, trim: true, maxlength: 160 },
    consultationInterest: { type: Boolean, default: false },
    mockTestInterest: { type: Boolean, default: false },
    coachingInterest: { type: Boolean, default: false },
    documentationInterest: { type: Boolean, default: false },
    interestedServices: { type: [String], default: [] },
    recommendedPackageCode: { type: String, default: null, trim: true, maxlength: 80 },
    expectedPurchaseAmountInr: { type: Number, default: null, min: 0 },
    isFutureProspect: { type: Boolean, default: false, index: true },
    nonConversionReason: { type: String, default: null, trim: true, maxlength: 400 },
    registrationStatus: {
      type: String,
      enum: ["not_registered", "registered_unverified", "registered_verified"],
      default: "not_registered",
      index: true,
    },
    consultationStatus: {
      type: String,
      enum: ["none", "interested", "scheduled", "completed", "cancelled"],
      default: "none",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "pending", "paid", "refunded"],
      default: "unpaid",
    },
    linkedStudentUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    linkedStudentId: { type: String, default: null, trim: true, maxlength: 60 },
    registeredAt: { type: Date, default: null },
    convertedAt: { type: Date, default: null },
    enquiryCount: { type: Number, default: 1, min: 1 },
    lastEnquiryAt: { type: Date, default: () => new Date(), index: true },
    enquiryActivities: { type: [leadEnquiryActivitySchema], default: [] },
    communicationHistory: { type: [leadCommunicationSchema], default: [] },
    duplicateFlags: {
      type: {
        hasConflict: { type: Boolean, default: false },
        conflictingLeadIds: { type: [String], default: [] },
        conflictReason: { type: String, default: null, trim: true, maxlength: 400 },
        resolution: {
          type: String,
          enum: ["pending", "kept_separate", "dismissed"],
          default: null,
        },
        reviewedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
        reviewedAt: { type: Date, default: null },
      },
      default: () => ({
        hasConflict: false,
        conflictingLeadIds: [],
        conflictReason: null,
        resolution: null,
        reviewedByUserId: null,
        reviewedAt: null,
      }),
    },
    consent: {
      type: {
        contactPermission: { type: Boolean, default: true },
        marketingConsent: { type: Boolean, default: false },
        consentTimestamp: { type: Date, default: null },
        privacyPolicyVersion: { type: String, default: "2026-04-v1", trim: true, maxlength: 40 },
        consentSource: { type: String, default: "website_form", trim: true, maxlength: 80 },
      },
      default: () => ({
        contactPermission: true,
        marketingConsent: false,
        consentTimestamp: null,
        privacyPolicyVersion: "2026-04-v1",
        consentSource: "website_form",
      }),
    },
    acknowledgementEmail: {
      type: {
        status: {
          type: String,
          enum: ["not_sent", "queued", "sent", "failed", "skipped_unconfigured"],
          default: "not_sent",
        },
        provider: { type: String, default: null, trim: true, maxlength: 40 },
        messageId: { type: String, default: null, trim: true, maxlength: 200 },
        sentAt: { type: Date, default: null },
        lastError: { type: String, default: null, trim: true, maxlength: 400 },
      },
      default: () => ({
        status: "not_sent",
        provider: null,
        messageId: null,
        sentAt: null,
        lastError: null,
      }),
    },
    idempotencyKeys: { type: [String], default: [] },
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
leadSchema.index({ idempotencyKeys: 1 }, { sparse: true });
leadSchema.index({ "duplicateFlags.hasConflict": 1, "duplicateFlags.resolution": 1 });

export const LeadModel =
  (mongoose.models.Lead as mongoose.Model<ILead>) ||
  mongoose.model<ILead>("Lead", leadSchema);
