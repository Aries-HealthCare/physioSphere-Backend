import mongoose, { Schema, type Document } from "mongoose";

export interface IOfficialLink {
  label: string;
  url: string;
}

export interface ILicensingAuthority extends Document {
  code: string;
  countryCode: string;
  name: string;
  examName: string | null;
  serviceScopeNote: string;
  academicEligibility: string;
  experienceRequirements: string;
  englishRequirements: string;
  examinationRequirements: string;
  documentationRequirements: string;
  estimatedTimeline: string;
  officialAuthorityFees: string;
  physioSphereServiceSummary: string;
  officialLinks: IOfficialLink[];
  lastVerifiedDate: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const officialLinkSchema = new Schema<IOfficialLink>(
  {
    label: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const licensingAuthoritySchema = new Schema<ILicensingAuthority>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    countryCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    examName: { type: String, default: null, trim: true },
    serviceScopeNote: { type: String, required: true, trim: true },
    academicEligibility: { type: String, required: true, trim: true },
    experienceRequirements: { type: String, required: true, trim: true },
    englishRequirements: { type: String, required: true, trim: true },
    examinationRequirements: { type: String, required: true, trim: true },
    documentationRequirements: { type: String, required: true, trim: true },
    estimatedTimeline: { type: String, required: true, trim: true },
    officialAuthorityFees: { type: String, required: true, trim: true },
    physioSphereServiceSummary: { type: String, required: true, trim: true },
    officialLinks: { type: [officialLinkSchema], default: [] },
    lastVerifiedDate: { type: Date, required: true, default: () => new Date() },
    isActive: { type: Boolean, required: true, default: true, index: true },
  },
  {
    collection: "licensing_authorities",
    timestamps: true,
  }
);

export const LicensingAuthorityModel =
  (mongoose.models.LicensingAuthority as mongoose.Model<ILicensingAuthority>) ||
  mongoose.model<ILicensingAuthority>("LicensingAuthority", licensingAuthoritySchema);
