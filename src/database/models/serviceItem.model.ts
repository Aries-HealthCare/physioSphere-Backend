import mongoose, { Schema, type Document, type Types } from "mongoose";
import {
  DELIVERY_WORKFLOW_TYPES,
  PORTAL_FEATURE_KEYS,
  STUDENT_GOALS,
  VALIDITY_MODELS,
  VALIDITY_START_TRIGGERS,
  type DeliveryWorkflowType,
  type PortalFeatureKey,
  type StudentGoal,
  type ValidityModel,
  type ValidityStartTrigger,
} from "../../constants/personalisation";

export interface IRegionalPrice {
  currency: "INR" | "USD";
  amountMinorUnits: number;
  taxRateBps: number;
}

export interface IServiceVersionSnapshot {
  version: number;
  updatedAt: Date;
  updatedBy: Types.ObjectId | null;
  summary: string;
  prices: IRegionalPrice[];
  validityDays: number;
}

export interface IServiceItem extends Document {
  code: string;
  name: string;
  category: string;
  countryCode: string | null;
  authorityCode: string | null;
  examCategory: string | null;
  applicableGoals: StudentGoal[];
  description: string;
  deliverables: string[];
  exclusions: string[];
  validityDays: number;
  validityModel: ValidityModel;
  validityStartTrigger: ValidityStartTrigger;
  serviceDeliveryDurationDays: number;
  usageLimit: number;
  minQuantity: number;
  maxQuantity: number;
  allowRenewal: boolean;
  allowExtension: boolean;
  eligibleForIndividualPurchase: boolean;
  eligibleForCustomPackage: boolean;
  eligibleForPredefinedPackage: boolean;
  prerequisites: string[];
  incompatibleServiceCodes: string[];
  requiredDocuments: string[];
  portalFeatures: PortalFeatureKey[];
  deliveryWorkflowType: DeliveryWorkflowType;
  refundPolicy: string;
  cancellationPolicy: string;
  assignedDepartment: string;
  completionCriteria: string;
  prices: IRegionalPrice[];
  version: number;
  versionHistory: IServiceVersionSnapshot[];
  status: "draft" | "published" | "inactive" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

export const regionalPriceSchema = new Schema<IRegionalPrice>(
  {
    currency: { type: String, enum: ["INR", "USD"], required: true },
    amountMinorUnits: { type: Number, required: true, min: 0 },
    taxRateBps: { type: Number, required: true, default: 1800, min: 0 },
  },
  { _id: false }
);

const serviceVersionSnapshotSchema = new Schema<IServiceVersionSnapshot>(
  {
    version: { type: Number, required: true, min: 1 },
    updatedAt: { type: Date, required: true, default: () => new Date() },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    summary: { type: String, default: "Configuration updated" },
    prices: { type: [regionalPriceSchema], default: [] },
    validityDays: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const serviceItemSchema = new Schema<IServiceItem>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    countryCode: { type: String, default: null, uppercase: true },
    authorityCode: { type: String, default: null, uppercase: true },
    examCategory: { type: String, default: null, uppercase: true },
    applicableGoals: { type: [String], enum: STUDENT_GOALS, default: [] },
    description: { type: String, required: true, trim: true },
    deliverables: { type: [String], default: [] },
    exclusions: { type: [String], default: [] },
    validityDays: { type: Number, required: true, default: 90, min: 1 },
    validityModel: {
      type: String,
      enum: VALIDITY_MODELS,
      default: "fixed_period",
    },
    validityStartTrigger: {
      type: String,
      enum: VALIDITY_START_TRIGGERS,
      default: "confirmed_payment",
    },
    serviceDeliveryDurationDays: { type: Number, required: true, default: 30, min: 1 },
    usageLimit: { type: Number, required: true, default: 1, min: 0 },
    minQuantity: { type: Number, required: true, default: 1, min: 1 },
    maxQuantity: { type: Number, required: true, default: 5, min: 1 },
    allowRenewal: { type: Boolean, default: true },
    allowExtension: { type: Boolean, default: true },
    eligibleForIndividualPurchase: { type: Boolean, default: true },
    eligibleForCustomPackage: { type: Boolean, default: true },
    eligibleForPredefinedPackage: { type: Boolean, default: true },
    prerequisites: { type: [String], default: [] },
    incompatibleServiceCodes: { type: [String], default: [] },
    requiredDocuments: { type: [String], default: [] },
    portalFeatures: { type: [String], enum: PORTAL_FEATURE_KEYS, default: [] },
    deliveryWorkflowType: {
      type: String,
      enum: DELIVERY_WORKFLOW_TYPES,
      default: "general",
    },
    refundPolicy: {
      type: String,
      default: "Refund subject to PhysioSphere refund policy prior to service delivery.",
    },
    cancellationPolicy: {
      type: String,
      default: "Cancellable before service initiation.",
    },
    assignedDepartment: { type: String, default: "Licensing" },
    completionCriteria: {
      type: String,
      default: "Service deliverables completed and signed off.",
    },
    prices: { type: [regionalPriceSchema], default: [] },
    version: { type: Number, required: true, default: 1, min: 1 },
    versionHistory: { type: [serviceVersionSnapshotSchema], default: [] },
    status: {
      type: String,
      enum: ["draft", "published", "inactive", "archived"],
      default: "draft",
      index: true,
    },
  },
  {
    collection: "services",
    timestamps: true,
  }
);

export const ServiceItemModel =
  (mongoose.models.ServiceItem as mongoose.Model<IServiceItem>) ||
  mongoose.model<IServiceItem>("ServiceItem", serviceItemSchema);
