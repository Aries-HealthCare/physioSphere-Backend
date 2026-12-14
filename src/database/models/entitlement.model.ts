import mongoose, { Schema, type Document, type Types } from "mongoose";
import {
  PORTAL_FEATURE_KEYS,
  VALIDITY_MODELS,
  VALIDITY_START_TRIGGERS,
  type PortalFeatureKey,
  type ValidityModel,
  type ValidityStartTrigger,
} from "../../constants/personalisation";
import {
  MOCK_ACCESS_MODELS,
  SUPPORTED_CURRENCIES,
  type IServiceContentMapping,
  type MockAccessModel,
  type MockRetakePolicy,
  type SupportedCurrency,
} from "./serviceItem.model";

export interface IEntitlement extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  sourceOrderId: Types.ObjectId | null;
  sourceItemCode: string;
  serviceCode: string | null;
  serviceName: string | null;
  serviceVersion: number;
  sourcePackageCode: string | null;
  sourceCustomPackageId: Types.ObjectId | null;
  purchasePriceMinorUnits: number;
  allocatedPaidMinorUnits?: number;
  purchaseCurrency: SupportedCurrency | null;
  entitlementType: "mock_exam" | "service" | "diagnostic";
  examCategory: string | null;
  mockAccessModel?: MockAccessModel;
  allowedExamCodes?: string[];
  includeFuturePublishedExams?: boolean;
  attemptsPerExam?: number | null;
  perExamUsage?: Record<string, number>;
  unlimitedAttempts?: boolean;
  examPermissions?: {
    allowReview: boolean;
    allowExplanations: boolean;
    allowPerformanceAnalytics: boolean;
    allowTopicAnalysis: boolean;
    allowWeaknessIdentification: boolean;
    allowExamHistory: boolean;
    allowRecommendedResources: boolean;
    allowCoachingRecommendations: boolean;
    allowReset: boolean;
    retakePolicy: MockRetakePolicy;
  } | null;
  mappedContentSnapshot?: IServiceContentMapping | null;
  totalCredits: number;
  usedCredits: number;
  remainingCredits: number;
  purchasedQuantity: number;
  reservedQuantity: number;
  validityModel: ValidityModel;
  validityStartTrigger: ValidityStartTrigger;
  validityDays: number;
  activatedAt: Date | null;
  validFrom: Date;
  validUntil: Date;
  deliveryDeadlineAt: Date | null;
  portalFeatures: PortalFeatureKey[];
  deliveryWorkflowType: string | null;
  deliveryStatus:
    | "pending_setup"
    | "in_progress"
    | "awaiting_student"
    | "under_review"
    | "completed"
    | "cancelled";
  assignedEmployeeId: Types.ObjectId | null;
  status: "pending_activation" | "active" | "exhausted" | "expired" | "revoked";
  createdAt: Date;
  updatedAt: Date;
}

const entitlementSchema = new Schema<IEntitlement>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, index: true },
    sourceOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    sourceItemCode: { type: String, required: true, uppercase: true, trim: true },
    serviceCode: { type: String, default: null, uppercase: true, trim: true },
    serviceName: { type: String, default: null, trim: true },
    serviceVersion: { type: Number, required: true, default: 1, min: 1 },
    sourcePackageCode: { type: String, default: null, uppercase: true, trim: true },
    sourceCustomPackageId: {
      type: Schema.Types.ObjectId,
      ref: "CustomPackage",
      default: null,
    },
    purchasePriceMinorUnits: { type: Number, default: 0, min: 0 },
    allocatedPaidMinorUnits: { type: Number, default: 0, min: 0 },
    purchaseCurrency: { type: String, enum: [...SUPPORTED_CURRENCIES, null], default: null },
    entitlementType: {
      type: String,
      enum: ["mock_exam", "service", "diagnostic"],
      required: true,
    },
    examCategory: { type: String, default: null, uppercase: true, index: true },
    mockAccessModel: { type: String, enum: MOCK_ACCESS_MODELS, default: "none" },
    allowedExamCodes: { type: [String], default: [] },
    includeFuturePublishedExams: { type: Boolean, default: false },
    attemptsPerExam: { type: Number, default: null },
    perExamUsage: { type: Schema.Types.Mixed, default: {} },
    unlimitedAttempts: { type: Boolean, default: false },
    examPermissions: { type: Schema.Types.Mixed, default: null },
    mappedContentSnapshot: { type: Schema.Types.Mixed, default: null },
    totalCredits: { type: Number, required: true, default: 1, min: 0 },
    usedCredits: { type: Number, required: true, default: 0, min: 0 },
    remainingCredits: { type: Number, required: true, default: 1, min: 0 },
    purchasedQuantity: { type: Number, required: true, default: 1, min: 1 },
    reservedQuantity: { type: Number, required: true, default: 0, min: 0 },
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
    validityDays: { type: Number, default: 90, min: 1 },
    activatedAt: { type: Date, default: null },
    validFrom: { type: Date, required: true, default: () => new Date() },
    validUntil: { type: Date, required: true },
    deliveryDeadlineAt: { type: Date, default: null },
    portalFeatures: { type: [String], enum: PORTAL_FEATURE_KEYS, default: [] },
    deliveryWorkflowType: { type: String, default: null },
    deliveryStatus: {
      type: String,
      enum: [
        "pending_setup",
        "in_progress",
        "awaiting_student",
        "under_review",
        "completed",
        "cancelled",
      ],
      default: "in_progress",
    },
    assignedEmployeeId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    status: {
      type: String,
      enum: ["pending_activation", "active", "exhausted", "expired", "revoked"],
      required: true,
      default: "active",
      index: true,
    },
  },
  {
    collection: "entitlements",
    timestamps: true,
  }
);

entitlementSchema.index(
  { sourceOrderId: 1, sourceItemCode: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceOrderId: { $type: "objectId" } },
  }
);
entitlementSchema.index({ studentUserId: 1, examCategory: 1, status: 1 });

export const EntitlementModel =
  (mongoose.models.Entitlement as mongoose.Model<IEntitlement>) ||
  mongoose.model<IEntitlement>("Entitlement", entitlementSchema);
