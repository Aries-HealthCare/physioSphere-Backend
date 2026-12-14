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

export const SUPPORTED_CURRENCIES = [
  "INR",
  "USD",
  "GBP",
  "CAD",
  "AUD",
  "EUR",
  "AED",
] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export interface IRegionalPrice {
  currency: SupportedCurrency;
  amountMinorUnits: number;
  taxRateBps: number;
  taxInclusive?: boolean;
  promoAmountMinorUnits?: number | null;
  discountType?: "fixed" | "percentage" | null;
  discountValue?: number | null;
}

export interface ICountryPriceOverride {
  countryCode: string;
  currency: SupportedCurrency;
  amountMinorUnits: number;
  promoAmountMinorUnits?: number | null;
  taxRateBps: number;
  taxInclusive: boolean;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  isActive?: boolean;
}

export const MOCK_ACCESS_MODELS = [
  "none",
  "specific_exams",
  "full_library",
  "flexible_credits",
  "single_exam",
  "subscription",
] as const;
export type MockAccessModel = (typeof MOCK_ACCESS_MODELS)[number];

export type MockRetakePolicy = "immediate" | "cooldown_24h" | "admin_reset_only";

export interface IServiceMockTestConfig {
  accessModel: MockAccessModel;
  mappedExamIds: Types.ObjectId[];
  mappedExamCodes: string[];
  includeFuturePublishedExams: boolean;
  attemptsPerExam: number;
  pooledCredits: number;
  unlimitedAttempts: boolean;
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
}

export interface IServiceContentMapping {
  studyMaterialIds: string[];
  questionBankCategories: string[];
  questionBankTopics: string[];
  questionPracticeLimit: number | null;
  coachingProgrammeCodes: string[];
  assignedProfessorIds: string[];
  documentWorkflowTemplate: string | null;
  combinedServiceCodes: string[];
}

export const PROMOTION_COMPATIBILITIES = [
  "best_discount",
  "individual_promo_only",
  "package_discount_only",
  "stack_if_allowed",
  "exclusive",
] as const;
export type PromotionCompatibility = (typeof PROMOTION_COMPATIBILITIES)[number];

export interface IServiceConsultationConfig {
  sessionDurationMinutes: number;
  sessionsCount: number;
  platform: "google_meet" | "zoom" | "in_person" | "other";
  creditConsumptionPolicy: "on_booking" | "on_completion" | "on_completion_or_no_show";
}

export interface IServicePromotionConfig {
  enabled: boolean;
  linkedCouponCode: string | null;
  applicationMode: "automatic" | "manual";
  audience: "all" | "new_registered" | "existing_students" | "segments";
  segmentTags: string[];
  requireEmailVerified: boolean;
  firstPurchaseOnly: boolean;
  registrationWindowDays: number | null;
  validFrom: Date | null;
  validUntil: Date | null;
  maxRedemptionsPerStudent: number;
  applicableCurrencies: SupportedCurrency[];
  allowStacking: boolean;
  restoreOnRefund: boolean;
  badgeLabel?: string;
  headline?: string;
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
  applicableCountries: string[];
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
  allowUpgrade: boolean;
  promotionCompatibility: PromotionCompatibility;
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
  countryOverrides?: ICountryPriceOverride[];
  consultationConfig?: IServiceConsultationConfig | null;
  promotionalOffer?: IServicePromotionConfig | null;
  mockTestConfig?: IServiceMockTestConfig | null;
  contentMapping?: IServiceContentMapping | null;
  version: number;
  versionHistory: IServiceVersionSnapshot[];
  status: "draft" | "published" | "inactive" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

export const regionalPriceSchema = new Schema<IRegionalPrice>(
  {
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    amountMinorUnits: { type: Number, required: true, min: 0 },
    taxRateBps: { type: Number, required: true, default: 1800, min: 0 },
    taxInclusive: { type: Boolean, default: false },
    promoAmountMinorUnits: { type: Number, default: null, min: 0 },
    discountType: { type: String, enum: ["fixed", "percentage", null], default: null },
    discountValue: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

export const countryPriceOverrideSchema = new Schema<ICountryPriceOverride>(
  {
    countryCode: { type: String, required: true, uppercase: true, trim: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    amountMinorUnits: { type: Number, required: true, min: 0 },
    promoAmountMinorUnits: { type: Number, default: null, min: 0 },
    taxRateBps: { type: Number, required: true, default: 0, min: 0 },
    taxInclusive: { type: Boolean, default: true },
    effectiveFrom: { type: Date, default: null },
    effectiveUntil: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
  },
  { _id: false }
);

const serviceMockTestConfigSchema = new Schema<IServiceMockTestConfig>(
  {
    accessModel: { type: String, enum: MOCK_ACCESS_MODELS, default: "none" },
    mappedExamIds: [{ type: Schema.Types.ObjectId, ref: "Examination" }],
    mappedExamCodes: { type: [String], default: [] },
    includeFuturePublishedExams: { type: Boolean, default: false },
    attemptsPerExam: { type: Number, default: 1, min: 1, max: 100 },
    pooledCredits: { type: Number, default: 0, min: 0, max: 500 },
    unlimitedAttempts: { type: Boolean, default: false },
    allowReview: { type: Boolean, default: true },
    allowExplanations: { type: Boolean, default: true },
    allowPerformanceAnalytics: { type: Boolean, default: true },
    allowTopicAnalysis: { type: Boolean, default: true },
    allowWeaknessIdentification: { type: Boolean, default: true },
    allowExamHistory: { type: Boolean, default: true },
    allowRecommendedResources: { type: Boolean, default: true },
    allowCoachingRecommendations: { type: Boolean, default: true },
    allowReset: { type: Boolean, default: false },
    retakePolicy: {
      type: String,
      enum: ["immediate", "cooldown_24h", "admin_reset_only"],
      default: "immediate",
    },
  },
  { _id: false }
);

const serviceContentMappingSchema = new Schema<IServiceContentMapping>(
  {
    studyMaterialIds: { type: [String], default: [] },
    questionBankCategories: { type: [String], default: [] },
    questionBankTopics: { type: [String], default: [] },
    questionPracticeLimit: { type: Number, default: null, min: 1 },
    coachingProgrammeCodes: { type: [String], default: [] },
    assignedProfessorIds: { type: [String], default: [] },
    documentWorkflowTemplate: { type: String, default: null },
    combinedServiceCodes: { type: [String], default: [] },
  },
  { _id: false }
);

const serviceConsultationConfigSchema = new Schema<IServiceConsultationConfig>(
  {
    sessionDurationMinutes: { type: Number, default: 30, min: 15, max: 240 },
    sessionsCount: { type: Number, default: 1, min: 1, max: 100 },
    platform: {
      type: String,
      enum: ["google_meet", "zoom", "in_person", "other"],
      default: "google_meet",
    },
    creditConsumptionPolicy: {
      type: String,
      enum: ["on_booking", "on_completion", "on_completion_or_no_show"],
      default: "on_completion_or_no_show",
    },
  },
  { _id: false }
);

const servicePromotionConfigSchema = new Schema<IServicePromotionConfig>(
  {
    enabled: { type: Boolean, default: false },
    linkedCouponCode: { type: String, default: null, uppercase: true, trim: true },
    applicationMode: { type: String, enum: ["automatic", "manual"], default: "automatic" },
    audience: {
      type: String,
      enum: ["all", "new_registered", "existing_students", "segments"],
      default: "all",
    },
    segmentTags: { type: [String], default: [] },
    requireEmailVerified: { type: Boolean, default: true },
    firstPurchaseOnly: { type: Boolean, default: false },
    registrationWindowDays: { type: Number, default: null, min: 1 },
    validFrom: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    maxRedemptionsPerStudent: { type: Number, default: 1, min: 1 },
    applicableCurrencies: { type: [String], enum: SUPPORTED_CURRENCIES, default: ["INR"] },
    allowStacking: { type: Boolean, default: false },
    restoreOnRefund: { type: Boolean, default: false },
    badgeLabel: { type: String, default: "Special Offer", trim: true },
    headline: { type: String, default: "", trim: true },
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
    applicableCountries: { type: [String], default: [] },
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
    allowUpgrade: { type: Boolean, default: true },
    promotionCompatibility: {
      type: String,
      enum: PROMOTION_COMPATIBILITIES,
      default: "best_discount",
    },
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
    countryOverrides: { type: [countryPriceOverrideSchema], default: [] },
    consultationConfig: { type: serviceConsultationConfigSchema, default: null },
    promotionalOffer: { type: servicePromotionConfigSchema, default: null },
    mockTestConfig: { type: serviceMockTestConfigSchema, default: null },
    contentMapping: { type: serviceContentMappingSchema, default: null },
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
