import mongoose, { Schema, type Document, type Types } from "mongoose";

export type ConsultationPaymentStatus = "pending_payment" | "paid" | "waived";
export type ConsultationStatus =
  | "awaiting_payment"
  | "submitted"
  | "assigned"
  | "scheduled"
  | "completed"
  | "destination_confirmed";

export interface IConsultationRequest extends Document {
  requestId: string;
  studentUserId: Types.ObjectId;
  studentId: string;
  qualifications: string;
  graduationYear: number;
  university: string;
  internshipDetails: string;
  professionalExperience: string;
  professionalRegistration: string;
  englishProficiency: string;
  preferredDestinations: string[];
  budget: string;
  expectedTimeline: string;
  careerObjectives: string;
  feeMinorUnits: number;
  currency: string;
  paymentStatus: ConsultationPaymentStatus;
  status: ConsultationStatus;
  assignedCounsellorId: Types.ObjectId | null;
  appointmentAt: Date | null;
  counsellorRecommendations: string | null;
  recommendedCountryCode: string | null;
  recommendedAuthorityCode: string | null;
  confirmedDestinationAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const consultationRequestSchema = new Schema<IConsultationRequest>(
  {
    requestId: { type: String, required: true, unique: true, trim: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    qualifications: { type: String, required: true, trim: true, maxlength: 200 },
    graduationYear: { type: Number, required: true, min: 1970, max: 2035 },
    university: { type: String, required: true, trim: true, maxlength: 200 },
    internshipDetails: { type: String, required: true, trim: true, maxlength: 500 },
    professionalExperience: { type: String, required: true, trim: true, maxlength: 500 },
    professionalRegistration: { type: String, required: true, trim: true, maxlength: 200 },
    englishProficiency: { type: String, required: true, trim: true, maxlength: 200 },
    preferredDestinations: { type: [String], required: true, default: [] },
    budget: { type: String, required: true, trim: true, maxlength: 120 },
    expectedTimeline: { type: String, required: true, trim: true, maxlength: 120 },
    careerObjectives: { type: String, required: true, trim: true, maxlength: 1000 },
    feeMinorUnits: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    paymentStatus: {
      type: String,
      enum: ["pending_payment", "paid", "waived"],
      required: true,
      default: "pending_payment",
    },
    status: {
      type: String,
      enum: [
        "awaiting_payment",
        "submitted",
        "assigned",
        "scheduled",
        "completed",
        "destination_confirmed",
      ],
      required: true,
      default: "awaiting_payment",
      index: true,
    },
    assignedCounsellorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    appointmentAt: { type: Date, default: null },
    counsellorRecommendations: { type: String, default: null, maxlength: 2000 },
    recommendedCountryCode: { type: String, default: null },
    recommendedAuthorityCode: { type: String, default: null },
    confirmedDestinationAt: { type: Date, default: null },
  },
  {
    collection: "consultation_requests",
    timestamps: true,
  }
);

consultationRequestSchema.index({ studentUserId: 1, createdAt: -1 });

export const ConsultationRequestModel =
  (mongoose.models.ConsultationRequest as mongoose.Model<IConsultationRequest>) ||
  mongoose.model<IConsultationRequest>("ConsultationRequest", consultationRequestSchema);
