import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IVerificationToken extends Document {
  userId: Types.ObjectId;
  tokenHash: string;
  usedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

const verificationTokenSchema = new Schema<IVerificationToken>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: "verification_tokens",
    timestamps: true,
  }
);

verificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const VerificationTokenModel =
  (mongoose.models.VerificationToken as mongoose.Model<IVerificationToken>) ||
  mongoose.model<IVerificationToken>("VerificationToken", verificationTokenSchema);
