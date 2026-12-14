import mongoose, { Schema, type Document, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface IPayment extends Document {
  gatewayPaymentId: string;
  orderId: Types.ObjectId;
  orderNumber: string;
  studentUserId: Types.ObjectId;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  method: string;
  status: "captured" | "failed" | "refunded";
  gatewayFeeMinorUnits: number;
  capturedAt: Date | null;
  createdAt: Date;
}

export interface IPaymentEvent extends Document {
  gatewayEventId: string;
  eventType: string;
  orderId: Types.ObjectId | null;
  gatewayPaymentId: string | null;
  verifiedSignature: boolean;
  processedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    gatewayPaymentId: { type: String, required: true, unique: true, trim: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    orderNumber: { type: String, required: true, trim: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amountMinorUnits: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    method: { type: String, default: "unknown" },
    status: { type: String, enum: ["captured", "failed", "refunded"], required: true },
    gatewayFeeMinorUnits: { type: Number, default: 0, min: 0 },
    capturedAt: { type: Date, default: null },
  },
  {
    collection: "payments",
    timestamps: true,
  }
);

const paymentEventSchema = new Schema<IPaymentEvent>(
  {
    gatewayEventId: { type: String, required: true, unique: true, trim: true },
    eventType: { type: String, required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    gatewayPaymentId: { type: String, default: null },
    verifiedSignature: { type: Boolean, required: true },
    processedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "payment_events",
    timestamps: true,
  }
);

export const PaymentModel =
  (mongoose.models.Payment as mongoose.Model<IPayment>) ||
  mongoose.model<IPayment>("Payment", paymentSchema);

export const PaymentEventModel =
  (mongoose.models.PaymentEvent as mongoose.Model<IPaymentEvent>) ||
  mongoose.model<IPaymentEvent>("PaymentEvent", paymentEventSchema);
