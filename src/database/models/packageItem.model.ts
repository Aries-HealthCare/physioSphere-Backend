import mongoose, { Schema, type Document } from "mongoose";
import {
  PORTAL_FEATURE_KEYS,
  STUDENT_GOALS,
  type PortalFeatureKey,
  type StudentGoal,
} from "../../constants/personalisation";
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

export interface IPackageIncludedService {
  serviceCode: string;
  quantity: number;
  validityDaysOverride?: number | null;
}

export interface IPackageItem extends Document {
  code: string;
  name: string;
  tier: "Diagnostic" | "Essential" | "Advanced" | "Professional" | "Elite" | "Custom";
  examCategory: ExamCategory | "MULTI" | null;
  countryCode: string | null;
  authorityCode: string | null;
  targetGoals: StudentGoal[];
  mockCredits: number;
  validityDays: number;
  prices: IRegionalPrice[];
  includedServiceCodes: string[];
  includedServices: IPackageIncludedService[];
  deliverables: string[];
  exclusions: string[];
  discountPercent: number;
  allowInstallments: boolean;
  upgradeEligible: boolean;
  renewalEligible: boolean;
  refundPolicy: string;
  displayPriority: number;
  portalFeatures: PortalFeatureKey[];
  isFreeDiagnostic: boolean;
  clinicallyVerified: boolean;
  status: "draft" | "published" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

const packageIncludedServiceSchema = new Schema<IPackageIncludedService>(
  {
    serviceCode: { type: String, required: true, uppercase: true, trim: true },
    quantity: { type: Number, required: true, default: 1, min: 1 },
    validityDaysOverride: { type: Number, default: null, min: 1 },
  },
  { _id: false }
);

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
      enum: [...EXAM_CATEGORIES, "MULTI", null],
      default: "MULTI",
      index: true,
    },
    countryCode: { type: String, default: null, uppercase: true, trim: true },
    authorityCode: { type: String, default: null, uppercase: true, trim: true },
    targetGoals: { type: [String], enum: STUDENT_GOALS, default: [] },
    mockCredits: { type: Number, required: true, default: 0, min: 0 },
    validityDays: { type: Number, required: true, default: 30, min: 1 },
    prices: { type: [regionalPriceSchema], default: [] },
    includedServiceCodes: { type: [String], default: [] },
    includedServices: { type: [packageIncludedServiceSchema], default: [] },
    deliverables: { type: [String], default: [] },
    exclusions: { type: [String], default: [] },
    discountPercent: { type: Number, default: 0, min: 0, max: 80 },
    allowInstallments: { type: Boolean, default: false },
    upgradeEligible: { type: Boolean, default: true },
    renewalEligible: { type: Boolean, default: true },
    refundPolicy: {
      type: String,
      default: "Subject to PhysioSphere refund terms prior to entitlement usage.",
    },
    displayPriority: { type: Number, default: 100 },
    portalFeatures: { type: [String], enum: PORTAL_FEATURE_KEYS, default: [] },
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
