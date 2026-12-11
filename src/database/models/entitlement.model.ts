import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IEntitlement extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  sourceOrderId: Types.ObjectId | null;
  sourceItemCode: string;
  entitlementType: "mock_exam" | "service" | "diagnostic";
  examCategory: string | null;
  totalCredits: number;
  usedCredits: number;
  remainingCredits: number;
  validFrom: Date;
  validUntil: Date;
  status: "active" | "exhausted" | "expired" | "revoked";
  createdAt: Date;
  updatedAt: Date;
}

const entitlementSchema = new Schema<IEntitlement>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, index: true },
    sourceOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    sourceItemCode: { type: String, required: true, uppercase: true, trim: true },
    entitlementType: {
      type: String,
      enum: ["mock_exam", "service", "diagnostic"],
      required: true,
    },
    examCategory: { type: String, default: null, uppercase: true, index: true },
    totalCredits: { type: Number, required: true, default: 1, min: 0 },
    usedCredits: { type: Number, required: true, default: 0, min: 0 },
    remainingCredits: { type: Number, required: true, default: 1, min: 0 },
    validFrom: { type: Date, required: true, default: () => new Date() },
    validUntil: { type: Date, required: true },
    status: {
      type: String,
      enum: ["active", "exhausted", "expired", "revoked"],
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
