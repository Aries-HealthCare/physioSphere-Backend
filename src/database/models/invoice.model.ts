import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IInvoice extends Document {
  invoiceNumber: string;
  orderId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  studentId: string;
  studentName: string;
  currency: "INR" | "USD";
  lineItems: {
    description: string;
    quantity: number;
    unitAmountMinorUnits: number;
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
    currency: { type: String, enum: ["INR", "USD"], required: true },
    lineItems: {
      type: [
        {
          description: String,
          quantity: Number,
          unitAmountMinorUnits: Number,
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
