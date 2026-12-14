import mongoose, { Schema, type Document, type Types } from "mongoose";
import { PORTAL_FEATURE_KEYS, type PortalFeatureKey } from "../../constants/personalisation";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface ICustomPackageItemSnapshot {
  serviceCode: string;
  serviceName: string;
  serviceVersion: number;
  category: string;
  examCategory: string | null;
  quantity: number;
  unitAmountMinorUnits: number;
  originalUnitAmountMinorUnits?: number;
  allocatedPackageDiscountMinorUnits?: number;
  taxRateBps: number;
  validityDays: number;
  deliveryDurationDays: number;
  validityModel: string;
  validityStartTrigger: string;
  usageLimit: number;
  mockAccessSummary?: string;
  portalFeatures: PortalFeatureKey[];
  deliveryWorkflowType: string;
}

export interface IDependencyPrompt {
  serviceCode: string;
  missingPrerequisiteCode: string;
  missingPrerequisiteName: string;
  message: string;
}

export interface ICustomPackage extends Document {
  packageCode: string;
  studentUserId: Types.ObjectId;
  studentId: string;
  name: string;
  countryCode: string | null;
  authorityCode: string | null;
  billingCountry?: string | null;
  currency: SupportedCurrency;
  items: ICustomPackageItemSnapshot[];
  subtotalMinorUnits: number;
  bundleDiscountPercent: number;
  bundleDiscountMinorUnits: number;
  appliedDiscountRuleId?: string | null;
  appliedDiscountRuleName?: string | null;
  promotionCompatibilityNote?: string | null;
  taxMinorUnits: number;
  totalMinorUnits: number;
  dependencyPrompts: IDependencyPrompt[];
  status: "draft" | "quoted" | "checkout_pending" | "purchased" | "cancelled";
  createdByAdminUserId?: Types.ObjectId | null;
  quoteExpiresAt?: Date | null;
  orderId: Types.ObjectId | null;
  orderNumber: string | null;
  assignedEmployeeId: Types.ObjectId | null;
  adminNotes: string;
  createdAt: Date;
  updatedAt: Date;
}

const customPackageItemSchema = new Schema<ICustomPackageItemSnapshot>(
  {
    serviceCode: { type: String, required: true, uppercase: true, trim: true },
    serviceName: { type: String, required: true, trim: true },
    serviceVersion: { type: Number, required: true, default: 1 },
    category: { type: String, required: true },
    examCategory: { type: String, default: null },
    quantity: { type: Number, required: true, min: 1 },
    unitAmountMinorUnits: { type: Number, required: true, min: 0 },
    originalUnitAmountMinorUnits: { type: Number, default: 0, min: 0 },
    allocatedPackageDiscountMinorUnits: { type: Number, default: 0, min: 0 },
    taxRateBps: { type: Number, required: true, default: 1800, min: 0 },
    validityDays: { type: Number, required: true, min: 1 },
    deliveryDurationDays: { type: Number, required: true, min: 1 },
    validityModel: { type: String, default: "fixed_period" },
    validityStartTrigger: { type: String, default: "confirmed_payment" },
    usageLimit: { type: Number, default: 1 },
    mockAccessSummary: { type: String, default: "" },
    portalFeatures: { type: [String], enum: PORTAL_FEATURE_KEYS, default: [] },
    deliveryWorkflowType: { type: String, default: "general" },
  },
  { _id: false }
);

const dependencyPromptSchema = new Schema<IDependencyPrompt>(
  {
    serviceCode: { type: String, required: true },
    missingPrerequisiteCode: { type: String, required: true },
    missingPrerequisiteName: { type: String, required: true },
    message: { type: String, required: true },
  },
  { _id: false }
);

const customPackageSchema = new Schema<ICustomPackage>(
  {
    packageCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    countryCode: { type: String, default: null, uppercase: true, trim: true },
    authorityCode: { type: String, default: null, uppercase: true, trim: true },
    billingCountry: { type: String, default: null, uppercase: true, trim: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    items: { type: [customPackageItemSchema], default: [] },
    subtotalMinorUnits: { type: Number, required: true, min: 0 },
    bundleDiscountPercent: { type: Number, required: true, default: 0, min: 0 },
    bundleDiscountMinorUnits: { type: Number, required: true, default: 0, min: 0 },
    appliedDiscountRuleId: { type: String, default: null },
    appliedDiscountRuleName: { type: String, default: null },
    promotionCompatibilityNote: { type: String, default: null },
    taxMinorUnits: { type: Number, required: true, default: 0, min: 0 },
    totalMinorUnits: { type: Number, required: true, min: 0 },
    dependencyPrompts: { type: [dependencyPromptSchema], default: [] },
    status: {
      type: String,
      enum: ["draft", "quoted", "checkout_pending", "purchased", "cancelled"],
      required: true,
      default: "draft",
      index: true,
    },
    createdByAdminUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    quoteExpiresAt: { type: Date, default: null },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    orderNumber: { type: String, default: null },
    assignedEmployeeId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    adminNotes: { type: String, default: "", maxlength: 2000 },
  },
  {
    collection: "custom_packages",
    timestamps: true,
  }
);

customPackageSchema.index({ studentUserId: 1, status: 1, createdAt: -1 });

export const CustomPackageModel =
  (mongoose.models.CustomPackage as mongoose.Model<ICustomPackage>) ||
  mongoose.model<ICustomPackage>("CustomPackage", customPackageSchema);
