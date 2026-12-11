import mongoose, { Schema, type Document } from "mongoose";

export interface ILead extends Document {
  leadId: string;
  status: "New" | "Contacted" | "Converted" | "Archived";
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
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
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
    utmSource: { type: String, default: "", trim: true, maxlength: 100 },
    utmMedium: { type: String, default: "", trim: true, maxlength: 100 },
    utmCampaign: { type: String, default: "", trim: true, maxlength: 100 },
    fingerprint: { type: String, required: true, index: true },
    submittedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "leads",
    timestamps: true,
  }
);

leadSchema.index({ fingerprint: 1, submittedAt: -1 });
leadSchema.index({ createdAt: -1 });

export const LeadModel =
  (mongoose.models.Lead as mongoose.Model<ILead>) ||
  mongoose.model<ILead>("Lead", leadSchema);
