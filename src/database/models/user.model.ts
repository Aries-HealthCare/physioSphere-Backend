import mongoose, { Schema, type Document } from "mongoose";

export type UserAccountType = "student" | "admin";
export type UserStatus = "pending_verification" | "active" | "suspended";

export interface IUser extends Document {
  email: string;
  passwordHash: string;
  accountType: UserAccountType;
  roleKeys: string[];
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
  status: UserStatus;
  suspensionReason: string | null;
  failedLoginAttempts: number;
  lockUntil: Date | null;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  mfaSecretEncrypted: string | null;
  mfaRecoveryCodesHash: string[];
  lastLoginAt: Date | null;
  isHiddenOwner: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    accountType: {
      type: String,
      enum: ["student", "admin"],
      required: true,
      index: true,
    },
    roleKeys: {
      type: [String],
      required: true,
      default: [],
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending_verification", "active", "suspended"],
      required: true,
      default: "pending_verification",
      index: true,
    },
    suspensionReason: {
      type: String,
      default: null,
    },
    failedLoginAttempts: {
      type: Number,
      required: true,
      default: 0,
    },
    lockUntil: {
      type: Date,
      default: null,
    },
    mfaEnabled: {
      type: Boolean,
      required: true,
      default: false,
    },
    mfaRequired: {
      type: Boolean,
      required: true,
      default: false,
    },
    mfaSecretEncrypted: {
      type: String,
      default: null,
      select: false,
    },
    mfaRecoveryCodesHash: {
      type: [String],
      default: [],
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    isHiddenOwner: {
      type: Boolean,
      required: true,
      default: false,
      index: true,
    },
  },
  {
    collection: "users",
    timestamps: true,
  }
);

userSchema.index({ accountType: 1, status: 1 });

export const UserModel =
  (mongoose.models.User as mongoose.Model<IUser>) ||
  mongoose.model<IUser>("User", userSchema);
