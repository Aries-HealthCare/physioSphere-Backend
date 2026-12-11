import mongoose, { Schema, type Document } from "mongoose";

export interface ICoupon extends Document {
  code: string;
  discountType: "percentage" | "flat_minor_units";
  discountValue: number;
  currency: "INR" | "USD" | "ALL";
  maxRedemptions: number;
  redemptionCount: number;
  validFrom: Date;
  validUntil: Date;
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
    currency: { type: String, enum: ["INR", "USD", "ALL"], default: "ALL" },
    maxRedemptions: { type: Number, required: true, default: 1000 },
    redemptionCount: { type: Number, required: true, default: 0 },
    validFrom: { type: Date, required: true, default: () => new Date() },
    validUntil: { type: Date, required: true },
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
