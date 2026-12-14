import mongoose, { Schema, type Document, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface ICoupon extends Document {
  code: string;
  discountType: "percentage" | "flat_minor_units";
  discountValue: number;
  currency: SupportedCurrency | "ALL";
  applicableCurrencies: SupportedCurrency[];
  serviceCodes: string[];
  applicationMode: "manual" | "automatic";
  audience: "all" | "new_registered" | "existing_students" | "segments";
  segmentTags: string[];
  requireEmailVerified: boolean;
  firstPurchaseOnly: boolean;
  registrationWindowDays: number | null;
  maxRedemptions: number;
  maxRedemptionsPerStudent: number;
  redemptionCount: number;
  allowStacking: boolean;
  restoreOnRefund: boolean;
  validFrom: Date;
  validUntil: Date | null;
  isActive: boolean;
}

const couponSchema = new Schema<ICoupon>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    discountType: {
      type: String,
      enum: ["percentage", "flat_minor_units"],
      required: true,
    },
    discountValue: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: [...SUPPORTED_CURRENCIES, "ALL"], default: "ALL" },
    applicableCurrencies: { type: [String], enum: SUPPORTED_CURRENCIES, default: [] },
    serviceCodes: { type: [String], default: [], index: true },
    applicationMode: { type: String, enum: ["manual", "automatic"], default: "manual" },
    audience: {
      type: String,
      enum: ["all", "new_registered", "existing_students", "segments"],
      default: "all",
    },
    segmentTags: { type: [String], default: [] },
    requireEmailVerified: { type: Boolean, default: false },
    firstPurchaseOnly: { type: Boolean, default: false },
    registrationWindowDays: { type: Number, default: null, min: 1 },
    maxRedemptions: { type: Number, required: true, default: 100000 },
    maxRedemptionsPerStudent: { type: Number, required: true, default: 1, min: 1 },
    redemptionCount: { type: Number, required: true, default: 0 },
    allowStacking: { type: Boolean, default: true },
    restoreOnRefund: { type: Boolean, default: false },
    validFrom: { type: Date, required: true, default: () => new Date() },
    validUntil: { type: Date, default: null },
    isActive: { type: Boolean, required: true, default: true },
  },
  {
    collection: "coupons",
    timestamps: true,
  }
);

export const CouponModel =
  (mongoose.models.Coupon as mongoose.Model<ICoupon>) ||
  mongoose.model<ICoupon>("Coupon", couponSchema);

export interface IPromotionRedemption extends Document {
  couponCode: string;
  serviceCode: string | null;
  studentUserId: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber: string;
  currency: SupportedCurrency;
  discountMinorUnits: number;
  status: "redeemed" | "restored";
  redeemedAt: Date;
  restoredAt: Date | null;
  refundId: Types.ObjectId | null;
}

const promotionRedemptionSchema = new Schema<IPromotionRedemption>(
  {
    couponCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    serviceCode: { type: String, default: null, uppercase: true, trim: true, index: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    orderNumber: { type: String, required: true, trim: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    discountMinorUnits: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ["redeemed", "restored"], default: "redeemed", index: true },
    redeemedAt: { type: Date, required: true, default: () => new Date() },
    restoredAt: { type: Date, default: null },
    refundId: { type: Schema.Types.ObjectId, ref: "Refund", default: null },
  },
  {
    collection: "promotion_redemptions",
    timestamps: true,
  }
);

promotionRedemptionSchema.index({ couponCode: 1, orderId: 1 }, { unique: true });
promotionRedemptionSchema.index({ couponCode: 1, studentUserId: 1, status: 1 });

export const PromotionRedemptionModel =
  (mongoose.models.PromotionRedemption as mongoose.Model<IPromotionRedemption>) ||
  mongoose.model<IPromotionRedemption>("PromotionRedemption", promotionRedemptionSchema);
