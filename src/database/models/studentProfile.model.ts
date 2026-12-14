import mongoose, { Schema, type Document, type Types } from "mongoose";
import {
  ALL_AUTHORITY_CODES,
  DESTINATION_COUNTRIES,
  type AuthorityCode,
  type DestinationCountryCode,
} from "../../constants/destinations";
import { STUDENT_GOALS, type StudentGoal } from "../../constants/personalisation";

export type GenderOption = "female" | "male" | "non_binary" | "prefer_not_to_say";
export type DestinationDecision = "decided" | "not_decided";

export type VerificationStatusValue = "pending" | "verified" | "correction_required" | "rejected";

export interface IStudentAcademicProfile {
  qualification: string | null;
  university: string | null;
  college: string | null;
  graduationYear: number | null;
  internshipStatus: string | null;
  experienceYears: string | null;
  registrationNumber: string | null;
  englishTest: string | null;
  englishScore: string | null;
}

export interface IStudentRegistrationAttribution {
  source: string | null;
  campaign: string | null;
  component: string | null;
  originatingPage: string | null;
  careerInterest: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  referrer: string | null;
  deviceType: string | null;
}

export interface IStudentProfile extends Document {
  userId: Types.ObjectId;
  studentId: string;
  fullName: string;
  age: number;
  gender: GenderOption;
  residentialAddress: string;
  addressLine1?: string | null;
  streetAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
  residentialCountry: string;
  billingCountry?: string | null;
  phoneCountryCode: string;
  phoneNumber: string;
  avatarDataUrl: string | null;
  destinationDecision: DestinationDecision;
  targetCountryCode: DestinationCountryCode | null;
  targetAuthorityCode: AuthorityCode | null;
  targetExamCode: string | null;
  targetState: string | null;
  qrVerificationCode: string;
  termsAcceptedAt: Date;
  privacyAcceptedAt: Date;
  marketingConsent: boolean;
  registrationAttribution?: IStudentRegistrationAttribution | null;
  firstLoginCompleted: boolean;
  assignedMentorId: Types.ObjectId | null;
  assignedCounsellorId: Types.ObjectId | null;
  tags: string[];
  archivedAt: Date | null;
  profileVerificationStatus: VerificationStatusValue;
  academicVerificationStatus: VerificationStatusValue;
  registrationVerificationStatus: VerificationStatusValue;
  academicProfile: IStudentAcademicProfile | null;
  shortlistedCountries: DestinationCountryCode[];
  bookmarkedQuestionCodes: string[];
  targetExamDate: Date | null;
  primaryGoal: StudentGoal | null;
  secondaryGoals: StudentGoal[];
  completedRequirements: string[];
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
      maxlength: 500,
    },
    addressLine1: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    streetAddress: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    city: {
      type: String,
      default: null,
      trim: true,
      maxlength: 100,
    },
    state: {
      type: String,
      default: null,
      trim: true,
      maxlength: 100,
    },
    pinCode: {
      type: String,
      default: null,
      trim: true,
      maxlength: 20,
    },
    residentialCountry: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    billingCountry: {
      type: String,
      default: null,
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
    targetState: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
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
    assignedCounsellorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    tags: {
      type: [String],
      default: [],
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
      index: true,
    },
    profileVerificationStatus: {
      type: String,
      enum: ["pending", "verified", "correction_required", "rejected"],
      default: "pending",
      index: true,
    },
    academicVerificationStatus: {
      type: String,
      enum: ["pending", "verified", "correction_required", "rejected"],
      default: "pending",
      index: true,
    },
    registrationVerificationStatus: {
      type: String,
      enum: ["pending", "verified", "correction_required", "rejected"],
      default: "pending",
      index: true,
    },
    academicProfile: {
      type: {
        qualification: { type: String, default: null },
        university: { type: String, default: null },
        college: { type: String, default: null },
        graduationYear: { type: Number, default: null },
        internshipStatus: { type: String, default: null },
        experienceYears: { type: String, default: null },
        registrationNumber: { type: String, default: null },
        englishTest: { type: String, default: null },
        englishScore: { type: String, default: null },
      },
      default: null,
    },
    shortlistedCountries: {
      type: [String],
      enum: [...DESTINATION_COUNTRIES],
      default: [],
    },
    bookmarkedQuestionCodes: {
      type: [String],
      default: [],
    },
    targetExamDate: {
      type: Date,
      default: null,
    },
    primaryGoal: {
      type: String,
      enum: [...STUDENT_GOALS, null],
      default: null,
      index: true,
    },
    secondaryGoals: {
      type: [String],
      enum: STUDENT_GOALS,
      default: [],
    },
    completedRequirements: {
      type: [String],
      default: [],
    },
    registrationAttribution: {
      type: {
        source: { type: String, default: null },
        campaign: { type: String, default: null },
        component: { type: String, default: null },
        originatingPage: { type: String, default: null },
        careerInterest: { type: String, default: null },
        utmSource: { type: String, default: null },
        utmMedium: { type: String, default: null },
        utmCampaign: { type: String, default: null },
        referrer: { type: String, default: null },
        deviceType: { type: String, default: null },
      },
      default: null,
    },
  },
  {
    collection: "student_profiles",
    timestamps: true,
  }
);

studentProfileSchema.index({ destinationDecision: 1, targetCountryCode: 1, targetAuthorityCode: 1 });
studentProfileSchema.index({
  "registrationAttribution.component": 1,
  "registrationAttribution.originatingPage": 1,
});

export function composeResidentialAddress(parts: {
  addressLine1?: string | null;
  streetAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
  fallback?: string | null;
}): string {
  const ordered = [
    parts.addressLine1,
    parts.streetAddress,
    parts.city,
    parts.state,
    parts.pinCode,
  ]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
  if (ordered.length > 0) {
    return ordered.join(", ").slice(0, 500);
  }
  return (parts.fallback ?? "").trim().slice(0, 500);
}

export const StudentProfileModel =
  (mongoose.models.StudentProfile as mongoose.Model<IStudentProfile>) ||
  mongoose.model<IStudentProfile>("StudentProfile", studentProfileSchema);
