import mongoose, { Schema, type Document, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface IOrderLineSnapshot {
  itemType: "package" | "service";
  itemCode: string;
  itemName: string;
  quantity: number;
  unitAmountMinorUnits: number;
  originalUnitAmountMinorUnits?: number;
  discountMinorUnits?: number;
  allocatedPackageDiscountMinorUnits?: number;
  allocatedCouponDiscountMinorUnits?: number;
  netPaidMinorUnits?: number;
  taxRateBps: number;
  taxInclusive?: boolean;
  appliedPromotionCode?: string | null;
  examCategory: string | null;
  mockCredits: number;
  validityDays: number;
  serviceVersion?: number;
  sourcePackageCode?: string | null;
  deliveryDurationDays?: number;
  validityModel?: string;
  validityStartTrigger?: string;
  usageLimit?: number;
  portalFeatures?: string[];
  deliveryWorkflowType?: string | null;
}

export interface IOrder extends Document {
  orderNumber: string;
  idempotencyKey: string | null;
  studentUserId: Types.ObjectId;
  studentId: string;
  billingCountry?: string | null;
  currency: SupportedCurrency;
  purchaseModel: "individual_service" | "predefined_package" | "custom_package" | "mixed";
  customPackageId: Types.ObjectId | null;
  items: IOrderLineSnapshot[];
  subtotalMinorUnits: number;
  discountMinorUnits: number;
  taxMinorUnits: number;
  taxInclusive?: boolean;
  totalMinorUnits: number;
  couponCode: string | null;
  appliedPromotionCode?: string | null;
  gatewayProvider: "razorpay";
  gatewayOrderId: string | null;
  status:
    | "created"
    | "payment_pending"
    | "paid"
    | "failed"
    | "cancelled"
    | "partially_refunded"
    | "refunded";
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const orderLineSchema = new Schema<IOrderLineSnapshot>(
  {
    itemType: { type: String, enum: ["package", "service"], required: true },
    itemCode: { type: String, required: true },
    itemName: { type: String, required: true },
    quantity: { type: Number, required: true, default: 1, min: 1 },
    unitAmountMinorUnits: { type: Number, required: true, min: 0 },
    originalUnitAmountMinorUnits: { type: Number, default: 0, min: 0 },
    discountMinorUnits: { type: Number, default: 0, min: 0 },
    allocatedPackageDiscountMinorUnits: { type: Number, default: 0, min: 0 },
    allocatedCouponDiscountMinorUnits: { type: Number, default: 0, min: 0 },
    netPaidMinorUnits: { type: Number, default: 0, min: 0 },
    taxRateBps: { type: Number, required: true, default: 0 },
    taxInclusive: { type: Boolean, default: false },
    appliedPromotionCode: { type: String, default: null },
    examCategory: { type: String, default: null },
    mockCredits: { type: Number, default: 0 },
    validityDays: { type: Number, default: 30 },
    serviceVersion: { type: Number, default: 1 },
    sourcePackageCode: { type: String, default: null },
    deliveryDurationDays: { type: Number, default: 30 },
    validityModel: { type: String, default: "fixed_period" },
    validityStartTrigger: { type: String, default: "confirmed_payment" },
    usageLimit: { type: Number, default: 1 },
    portalFeatures: { type: [String], default: [] },
    deliveryWorkflowType: { type: String, default: null },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true, trim: true },
    idempotencyKey: { type: String, default: undefined },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    billingCountry: { type: String, default: null, uppercase: true, trim: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    purchaseModel: {
      type: String,
      enum: ["individual_service", "predefined_package", "custom_package", "mixed"],
      default: "predefined_package",
    },
    customPackageId: { type: Schema.Types.ObjectId, ref: "CustomPackage", default: null },
    items: { type: [orderLineSchema], required: true },
    subtotalMinorUnits: { type: Number, required: true, min: 0 },
    discountMinorUnits: { type: Number, required: true, default: 0, min: 0 },
    taxMinorUnits: { type: Number, required: true, default: 0, min: 0 },
    taxInclusive: { type: Boolean, default: false },
    totalMinorUnits: { type: Number, required: true, min: 0 },
    couponCode: { type: String, default: null },
    appliedPromotionCode: { type: String, default: null },
    gatewayProvider: { type: String, enum: ["razorpay"], default: "razorpay" },
    gatewayOrderId: { type: String, default: undefined },
    status: {
      type: String,
      enum: [
        "created",
        "payment_pending",
        "paid",
        "failed",
        "cancelled",
        "partially_refunded",
        "refunded",
      ],
      required: true,
      default: "created",
      index: true,
    },
    paidAt: { type: Date, default: null },
  },
  {
    collection: "orders",
    timestamps: true,
  }
);

orderSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);
orderSchema.index(
  { gatewayOrderId: 1 },
  { unique: true, partialFilterExpression: { gatewayOrderId: { $type: "string" } } }
);
orderSchema.index({ status: 1, paidAt: -1 });

export const OrderModel =
  (mongoose.models.Order as mongoose.Model<IOrder>) ||
  mongoose.model<IOrder>("Order", orderSchema);
