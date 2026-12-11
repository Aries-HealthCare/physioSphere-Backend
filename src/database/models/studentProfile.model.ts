import mongoose, { Schema, type Document, type Types } from "mongoose";
import {
  ALL_AUTHORITY_CODES,
  DESTINATION_COUNTRIES,
  type AuthorityCode,
  type DestinationCountryCode,
} from "../../constants/destinations";

export type GenderOption = "female" | "male" | "non_binary" | "prefer_not_to_say";
export type DestinationDecision = "decided" | "not_decided";

export interface IStudentProfile extends Document {
  userId: Types.ObjectId;
  studentId: string;
  fullName: string;
  age: number;
  gender: GenderOption;
  residentialAddress: string;
  residentialCountry: string;
  phoneCountryCode: string;
  phoneNumber: string;
  avatarDataUrl: string | null;
  destinationDecision: DestinationDecision;
  targetCountryCode: DestinationCountryCode | null;
  targetAuthorityCode: AuthorityCode | null;
  targetExamCode: string | null;
  qrVerificationCode: string;
  termsAcceptedAt: Date;
  privacyAcceptedAt: Date;
  marketingConsent: boolean;
  firstLoginCompleted: boolean;
  assignedMentorId: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentProfileSchema = new Schema<IStudentProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    studentId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    age: {
      type: Number,
      required: true,
      min: 17,
      max: 100,
    },
    gender: {
      type: String,
      enum: ["female", "male", "non_binary", "prefer_not_to_say"],
      required: true,
    },
    residentialAddress: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    residentialCountry: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    phoneCountryCode: {
      type: String,
      required: true,
      trim: true,
      maxlength: 10,
    },
    phoneNumber: {
      type: String,
      required: true,
      trim: true,
      maxlength: 25,
    },
    avatarDataUrl: {
      type: String,
      default: null,
      maxlength: 350000,
    },
    destinationDecision: {
      type: String,
      enum: ["decided", "not_decided"],
      required: true,
      index: true,
    },
    targetCountryCode: {
      type: String,
      enum: [...DESTINATION_COUNTRIES, null],
      default: null,
      index: true,
    },
    targetAuthorityCode: {
      type: String,
      enum: [...ALL_AUTHORITY_CODES, null],
      default: null,
      index: true,
    },
    targetExamCode: {
      type: String,
      default: null,
      trim: true,
    },
    qrVerificationCode: {
      type: String,
      required: true,
      unique: true,
    },
    termsAcceptedAt: {
      type: Date,
      required: true,
    },
    privacyAcceptedAt: {
      type: Date,
      required: true,
    },
    marketingConsent: {
      type: Boolean,
      required: true,
      default: false,
    },
    firstLoginCompleted: {
      type: Boolean,
      required: true,
      default: false,
    },
    assignedMentorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
  },
  {
    collection: "student_profiles",
    timestamps: true,
  }
);

studentProfileSchema.index({ destinationDecision: 1, targetCountryCode: 1, targetAuthorityCode: 1 });

export const StudentProfileModel =
  (mongoose.models.StudentProfile as mongoose.Model<IStudentProfile>) ||
  mongoose.model<IStudentProfile>("StudentProfile", studentProfileSchema);
