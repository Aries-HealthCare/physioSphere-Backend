import mongoose, { Schema, type Document } from "mongoose";

export interface IRegionalPrice {
  currency: "INR" | "USD";
  amountMinorUnits: number;
  taxRateBps: number;
}

export interface IServiceItem extends Document {
  code: string;
  name: string;
  category: string;
  countryCode: string | null;
  authorityCode: string | null;
  examCategory: string | null;
  description: string;
  deliverables: string[];
  exclusions: string[];
  validityDays: number;
  prerequisites: string[];
  refundPolicy: string;
  cancellationPolicy: string;
  assignedDepartment: string;
  completionCriteria: string;
  prices: IRegionalPrice[];
  status: "draft" | "published" | "archived";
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

const serviceItemSchema = new Schema<IServiceItem>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    countryCode: { type: String, default: null, uppercase: true },
    authorityCode: { type: String, default: null, uppercase: true },
    examCategory: { type: String, default: null, uppercase: true },
    description: { type: String, required: true, trim: true },
    deliverables: { type: [String], default: [] },
    exclusions: { type: [String], default: [] },
    validityDays: { type: Number, required: true, default: 90, min: 1 },
    prerequisites: { type: [String], default: [] },
    refundPolicy: { type: String, default: "Refund subject to PhysioSphere refund policy prior to service delivery." },
    cancellationPolicy: { type: String, default: "Cancellable before service initiation." },
    assignedDepartment: { type: String, default: "Licensing" },
    completionCriteria: { type: String, default: "Service deliverables completed and signed off." },
    prices: { type: [regionalPriceSchema], default: [] },
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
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
