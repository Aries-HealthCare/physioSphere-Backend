import mongoose, { Schema, type Document } from "mongoose";
import { regionalPriceSchema, type IRegionalPrice } from "./serviceItem.model";

export const EXAM_CATEGORIES = [
  "NPTE",
  "CPTE_WRITTEN",
  "APC_WRITTEN",
  "DHA",
  "DOH",
  "MOHAP",
] as const;
export type ExamCategory = (typeof EXAM_CATEGORIES)[number];

export interface IPackageItem extends Document {
  code: string;
  name: string;
  tier: "Diagnostic" | "Essential" | "Advanced" | "Professional" | "Elite" | "Custom";
  examCategory: ExamCategory | "MULTI";
  mockCredits: number;
  validityDays: number;
  prices: IRegionalPrice[];
  includedServiceCodes: string[];
  deliverables: string[];
  exclusions: string[];
  isFreeDiagnostic: boolean;
  clinicallyVerified: boolean;
  status: "draft" | "published" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

const packageItemSchema = new Schema<IPackageItem>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    tier: {
      type: String,
      enum: ["Diagnostic", "Essential", "Advanced", "Professional", "Elite", "Custom"],
      required: true,
    },
    examCategory: {
      type: String,
      enum: [...EXAM_CATEGORIES, "MULTI"],
      required: true,
      index: true,
    },
    mockCredits: { type: Number, required: true, default: 1, min: 0 },
    validityDays: { type: Number, required: true, default: 30, min: 1 },
    prices: { type: [regionalPriceSchema], default: [] },
    includedServiceCodes: { type: [String], default: [] },
    deliverables: { type: [String], default: [] },
    exclusions: { type: [String], default: [] },
    isFreeDiagnostic: { type: Boolean, required: true, default: false },
    clinicallyVerified: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
      index: true,
    },
  },
  {
    collection: "packages",
    timestamps: true,
  }
);

export const PackageItemModel =
  (mongoose.models.PackageItem as mongoose.Model<IPackageItem>) ||
  mongoose.model<IPackageItem>("PackageItem", packageItemSchema);
