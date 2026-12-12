import mongoose, { Schema, type Document } from "mongoose";

export const LEAD_SOURCES = [
  "organic_search",
  "paid_ads",
  "social_media",
  "referral",
  "whatsapp",
  "direct_website",
  "partner_university",
  "offline_event",
  "other",
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export interface ILead extends Document {
  leadId: string;
  status: "New" | "Contacted" | "Converted" | "Archived";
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
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const leadSchema = new Schema<ILead>(
  {
    leadId: { type: String, required: true, unique: true, trim: true },
    status: {
      type: String,
      enum: ["New", "Contacted", "Converted", "Archived"],
      required: true,
      default: "New",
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
    submittedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "leads",
    timestamps: true,
  }
);

leadSchema.index({ fingerprint: 1, submittedAt: -1 });
leadSchema.index({ leadSource: 1, createdAt: -1 });
leadSchema.index({ createdAt: -1 });

export const LeadModel =
  (mongoose.models.Lead as mongoose.Model<ILead>) ||
  mongoose.model<ILead>("Lead", leadSchema);
