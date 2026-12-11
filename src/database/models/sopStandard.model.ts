import mongoose, { Schema, type Document } from "mongoose";

export interface ISopStandard extends Document {
  code: string;
  domainNumber: number;
  domainTitle: string;
  standardText: string;
  guidancePrompt: string;
  version: string;
  isActive: boolean;
}

const sopStandardSchema = new Schema<ISopStandard>(
  {
    code: { type: String, required: true, unique: true, trim: true },
    domainNumber: { type: Number, required: true, index: true },
    domainTitle: { type: String, required: true, trim: true },
    standardText: { type: String, required: true, trim: true },
    guidancePrompt: { type: String, required: true, trim: true },
    version: { type: String, required: true, default: "HCPC-PT-2023" },
    isActive: { type: Boolean, required: true, default: true },
  },
  {
    collection: "sop_standards",
    timestamps: true,
  }
);

export const SopStandardModel =
  (mongoose.models.SopStandard as mongoose.Model<ISopStandard>) ||
  mongoose.model<ISopStandard>("SopStandard", sopStandardSchema);
