import mongoose, { Schema, type Document } from "mongoose";
import {
  PORTAL_FEATURE_KEYS,
  STUDENT_GOALS,
  type PortalFeatureKey,
  type StudentGoal,
} from "../../constants/personalisation";
import {
  countryPriceOverrideSchema,
  regionalPriceSchema,
  type ICountryPriceOverride,
  type IRegionalPrice,
} from "./serviceItem.model";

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

export interface IPackageVersionSnapshot {
  version: number;
  updatedAt: Date;
  summary: string;
  prices: IRegionalPrice[];
  validityDays: number;
}

export interface IPackageItem extends Document {
  code: string;
  name: string;
  description?: string;
  packageCategory?: string;
  tier: "Diagnostic" | "Essential" | "Advanced" | "Professional" | "Elite" | "Custom";
  examCategory: ExamCategory | "MULTI" | null;
  countryCode: string | null;
  applicableCountries: string[];
  authorityCode: string | null;
  targetGoals: StudentGoal[];
  displayImageUrl?: string | null;
  highlightBadge?: string | null;
  isRecommended: boolean;
  mockCredits: number;
  validityDays: number;
  overallValidityAppliesToServices: boolean;
  activationGraceDays: number;
  pricingModel: "fixed_price" | "percentage_discount" | "fixed_discount";
  discountAmountMinorUnits: number;
  prices: IRegionalPrice[];
  countryOverrides?: ICountryPriceOverride[];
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
  version: number;
  versionHistory: IPackageVersionSnapshot[];
  status: "draft" | "published" | "inactive" | "archived";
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

const packageVersionSnapshotSchema = new Schema<IPackageVersionSnapshot>(
  {
    version: { type: Number, required: true, min: 1 },
    updatedAt: { type: Date, required: true, default: () => new Date() },
    summary: { type: String, required: true, default: "" },
    prices: { type: [regionalPriceSchema], default: [] },
    validityDays: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const packageItemSchema = new Schema<IPackageItem>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    packageCategory: { type: String, default: "Licensing & Exam Prep", trim: true },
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
    applicableCountries: { type: [String], default: [] },
    authorityCode: { type: String, default: null, uppercase: true, trim: true },
    targetGoals: { type: [String], enum: STUDENT_GOALS, default: [] },
    displayImageUrl: { type: String, default: null },
    highlightBadge: { type: String, default: null },
    isRecommended: { type: Boolean, default: false },
    mockCredits: { type: Number, required: true, default: 0, min: 0 },
    validityDays: { type: Number, required: true, default: 30, min: 1 },
    overallValidityAppliesToServices: { type: Boolean, default: false },
    activationGraceDays: { type: Number, default: 0, min: 0 },
    pricingModel: {
      type: String,
      enum: ["fixed_price", "percentage_discount", "fixed_discount"],
      default: "fixed_price",
    },
    discountAmountMinorUnits: { type: Number, default: 0, min: 0 },
    prices: { type: [regionalPriceSchema], default: [] },
    countryOverrides: { type: [countryPriceOverrideSchema], default: [] },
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
    version: { type: Number, default: 1, min: 1 },
    versionHistory: { type: [packageVersionSnapshotSchema], default: [] },
    status: {
      type: String,
      enum: ["draft", "published", "inactive", "archived"],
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
