import mongoose, { Schema, type Document, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "./serviceItem.model";

export interface IInvoice extends Document {
  invoiceNumber: string;
  orderId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  studentId: string;
  studentName: string;
  currency: SupportedCurrency;
  lineItems: {
    description: string;
    serviceCode?: string | null;
    quantity: number;
    unitAmountMinorUnits: number;
    originalUnitAmountMinorUnits?: number;
    individualDiscountMinorUnits?: number;
    allocatedPackageDiscountMinorUnits?: number;
    allocatedCouponDiscountMinorUnits?: number;
    netAmountMinorUnits?: number;
    taxRateBps: number;
  }[];
  subtotalMinorUnits: number;
  discountMinorUnits: number;
  taxMinorUnits: number;
  totalMinorUnits: number;
  issuedAt: Date;
  disclaimer: string;
}

const invoiceSchema = new Schema<IInvoice>(
  {
    invoiceNumber: { type: String, required: true, unique: true, trim: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true },
    studentName: { type: String, required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    lineItems: {
      type: [
        {
          description: String,
          serviceCode: { type: String, default: null },
          quantity: Number,
          unitAmountMinorUnits: Number,
          originalUnitAmountMinorUnits: { type: Number, default: 0 },
          individualDiscountMinorUnits: { type: Number, default: 0 },
          allocatedPackageDiscountMinorUnits: { type: Number, default: 0 },
          allocatedCouponDiscountMinorUnits: { type: Number, default: 0 },
          netAmountMinorUnits: { type: Number, default: 0 },
          taxRateBps: Number,
        },
      ],
      required: true,
    },
    subtotalMinorUnits: { type: Number, required: true },
    discountMinorUnits: { type: Number, required: true, default: 0 },
    taxMinorUnits: { type: Number, required: true, default: 0 },
    totalMinorUnits: { type: Number, required: true },
    issuedAt: { type: Date, required: true, default: () => new Date() },
    disclaimer: {
      type: String,
      default:
        "PhysioSphere educational service/mock examination fee invoice. Official regulatory authority fees are separate.",
    },
  },
  {
    collection: "invoices",
    timestamps: true,
  }
);

export const InvoiceModel =
  (mongoose.models.Invoice as mongoose.Model<IInvoice>) ||
  mongoose.model<IInvoice>("Invoice", invoiceSchema);
