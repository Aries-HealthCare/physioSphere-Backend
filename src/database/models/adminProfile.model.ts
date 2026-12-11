import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAdminProfile extends Document {
  userId: Types.ObjectId;
  fullName: string;
  department: string;
  designation: string;
  assignedCountryCodes: string[];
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
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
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
