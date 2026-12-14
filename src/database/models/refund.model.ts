import mongoose, { Schema, type Document, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface IRefund extends Document {
  refundNumber: string;
  orderId: Types.ObjectId;
  paymentId: Types.ObjectId;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  type: "full" | "partial";
  reason: string;
  status: "processed" | "failed";
  processedBy: Types.ObjectId;
  processedAt: Date;
}

const refundSchema = new Schema<IRefund>(
  {
    refundNumber: { type: String, required: true, unique: true, trim: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", required: true, index: true },
    amountMinorUnits: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    type: { type: String, enum: ["full", "partial"], required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    status: { type: String, enum: ["processed", "failed"], default: "processed" },
    processedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    processedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "refunds",
    timestamps: true,
  }
);

export const RefundModel =
  (mongoose.models.Refund as mongoose.Model<IRefund>) ||
  mongoose.model<IRefund>("Refund", refundSchema);
