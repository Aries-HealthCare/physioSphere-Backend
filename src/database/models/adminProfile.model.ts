import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAvailabilitySlot {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export interface IGoogleCalendarConnection {
  connected: boolean;
  calendarId: string;
  googleEmail: string | null;
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
  tokenExpiresAt: Date | null;
  connectedAt: Date | null;
  lastSyncError: string | null;
}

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
  qualifications: string;
  experienceYears: number;
  specialisations: string[];
  supportedExamCategories: string[];
  subjects: string[];
  consultationFeeMinorUnits: number;
  currency: "INR" | "USD";
  timezone: string;
  availabilitySlots: IAvailabilitySlot[];
  googleCalendar: IGoogleCalendarConnection;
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
    qualifications: {
      type: String,
      trim: true,
      maxlength: 240,
      default: "",
    },
    experienceYears: {
      type: Number,
      min: 0,
      max: 60,
      default: 0,
    },
    specialisations: {
      type: [String],
      default: [],
    },
    supportedExamCategories: {
      type: [String],
      default: [],
    },
    subjects: {
      type: [String],
      default: [],
    },
    consultationFeeMinorUnits: {
      type: Number,
      min: 0,
      default: 99900,
    },
    currency: {
      type: String,
      enum: ["INR", "USD"],
      default: "INR",
    },
    timezone: {
      type: String,
      trim: true,
      default: "Asia/Kolkata",
    },
    availabilitySlots: {
      type: [
        {
          dayOfWeek: { type: Number, min: 0, max: 6, required: true },
          startTime: { type: String, required: true, trim: true },
          endTime: { type: String, required: true, trim: true },
          isActive: { type: Boolean, default: true },
        },
      ],
      default: [],
    },
    googleCalendar: {
      connected: { type: Boolean, default: false },
      calendarId: { type: String, default: "primary", trim: true },
      googleEmail: { type: String, default: null, trim: true },
      encryptedAccessToken: { type: String, default: null },
      encryptedRefreshToken: { type: String, default: null },
      tokenExpiresAt: { type: Date, default: null },
      connectedAt: { type: Date, default: null },
      lastSyncError: { type: String, default: null },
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
