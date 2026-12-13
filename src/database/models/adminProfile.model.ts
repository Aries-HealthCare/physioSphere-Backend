import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAdminProfile extends Document {
  userId: Types.ObjectId;
  employeeCode: string | null;
  username: string | null;
  fullName: string;
  phone: string | null;
  department: string;
  designation: string;
  assignedCountryCodes: string[];
  assignedStudentUserIds: Types.ObjectId[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const adminProfileSchema = new Schema<IAdminProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    employeeCode: {
      type: String,
      trim: true,
      maxlength: 40,
      default: null,
    },
    username: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 60,
      default: null,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 30,
      default: null,
    },
    department: {
      type: String,
      required: true,
      trim: true,
      default: "Operations",
    },
    designation: {
      type: String,
      required: true,
      trim: true,
      default: "Administrator",
    },
    assignedCountryCodes: {
      type: [String],
      default: [],
    },
    assignedStudentUserIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "User" }],
      default: [],
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
      index: true,
    },
  },
  {
    collection: "admin_profiles",
    timestamps: true,
  }
);

export const AdminProfileModel =
  (mongoose.models.AdminProfile as mongoose.Model<IAdminProfile>) ||
  mongoose.model<IAdminProfile>("AdminProfile", adminProfileSchema);
