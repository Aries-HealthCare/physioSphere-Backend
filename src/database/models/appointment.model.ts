import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAppointmentNotificationDelivery {
  emailStatus: "pending" | "sent" | "failed" | "skipped";
  whatsappStatus:
    | "pending"
    | "sent"
    | "failed"
    | "skipped_unconfigured"
    | "skipped_no_consent";
  providerMessageId: string | null;
  lastError: string | null;
}

export interface IAppointmentConsultationReport {
  published: boolean;
  publishedAt: Date | null;
  studentVisibleRecommendations: string;
  weakSubjects: string[];
  assignedTasks: string[];
  recommendedServiceCodes: string[];
  updatedMilestoneTitle: string | null;
}

export type ConsultationType =
  | "country_guidance"
  | "exam_strategy"
  | "clinical_mentorship"
  | "document_review"
  | "coaching_1on1";

export interface IAppointment extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  hostUserId: Types.ObjectId | null;
  hostName: string;
  hostRole: string;
  consultationType: ConsultationType;
  topic: string;
  scheduledFor: Date;
  durationMinutes: number;
  timezone: string;
  feeMinorUnits: number;
  currency: string;
  billingStatus: "credit_applied" | "paid" | "admin_booked" | "pending_payment";
  entitlementId: Types.ObjectId | null;
  serviceCode?: string | null;
  creditState?: "none" | "reserved" | "consumed" | "released";
  creditConsumptionPolicy?: "on_booking" | "on_completion" | "on_completion_or_no_show";
  meetingUrl: string;
  googleCalendarEventId: string | null;
  googleMeetStatus: "not_configured" | "pending" | "created" | "failed";
  googleMeetError: string | null;
  status: "scheduled" | "completed" | "cancelled" | "no_show";
  rescheduleCount: number;
  cancellationReason: string | null;
  studentNotes: string;
  summaryNotes: string;
  notificationDelivery: IAppointmentNotificationDelivery;
  consultationReport: IAppointmentConsultationReport;
  internalNotes: string;
  createdAt: Date;
  updatedAt: Date;
}

const appointmentSchema = new Schema<IAppointment>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true },
    hostUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    hostName: { type: String, required: true, trim: true },
    hostRole: { type: String, required: true, default: "Clinical Mentor", trim: true },
    consultationType: {
      type: String,
      enum: [
        "country_guidance",
        "exam_strategy",
        "clinical_mentorship",
        "document_review",
        "coaching_1on1",
      ],
      default: "clinical_mentorship",
    },
    topic: { type: String, required: true, trim: true, maxlength: 240 },
    scheduledFor: { type: Date, required: true, index: true },
    durationMinutes: { type: Number, required: true, default: 45, min: 15, max: 180 },
    timezone: { type: String, default: "Asia/Kolkata", trim: true },
    feeMinorUnits: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: "INR", trim: true },
    billingStatus: {
      type: String,
      enum: ["credit_applied", "paid", "admin_booked", "pending_payment"],
      default: "admin_booked",
    },
    entitlementId: { type: Schema.Types.ObjectId, ref: "Entitlement", default: null },
    serviceCode: { type: String, default: null, uppercase: true, trim: true },
    creditState: {
      type: String,
      enum: ["none", "reserved", "consumed", "released"],
      default: "none",
    },
    creditConsumptionPolicy: {
      type: String,
      enum: ["on_booking", "on_completion", "on_completion_or_no_show"],
      default: "on_booking",
    },
    meetingUrl: { type: String, default: "", trim: true },
    googleCalendarEventId: { type: String, default: null, trim: true },
    googleMeetStatus: {
      type: String,
      enum: ["not_configured", "pending", "created", "failed"],
      default: "not_configured",
    },
    googleMeetError: { type: String, default: null, trim: true },
    status: {
      type: String,
      enum: ["scheduled", "completed", "cancelled", "no_show"],
      required: true,
      default: "scheduled",
      index: true,
    },
    rescheduleCount: { type: Number, default: 0, min: 0 },
    cancellationReason: { type: String, default: null, trim: true, maxlength: 500 },
    studentNotes: { type: String, default: "", trim: true, maxlength: 1000 },
    summaryNotes: { type: String, default: "", trim: true, maxlength: 2000 },
    notificationDelivery: {
      emailStatus: {
        type: String,
        enum: ["pending", "sent", "failed", "skipped"],
        default: "pending",
      },
      whatsappStatus: {
        type: String,
        enum: ["pending", "sent", "failed", "skipped_unconfigured", "skipped_no_consent"],
        default: "skipped_unconfigured",
      },
      providerMessageId: { type: String, default: null },
      lastError: { type: String, default: null },
    },
    consultationReport: {
      published: { type: Boolean, default: false },
      publishedAt: { type: Date, default: null },
      studentVisibleRecommendations: { type: String, default: "", trim: true, maxlength: 4000 },
      weakSubjects: { type: [String], default: [] },
      assignedTasks: { type: [String], default: [] },
      recommendedServiceCodes: { type: [String], default: [] },
      updatedMilestoneTitle: { type: String, default: null, trim: true },
    },
    internalNotes: { type: String, default: "", trim: true, maxlength: 4000 },
  },
  {
    collection: "appointments",
    timestamps: true,
  }
);

appointmentSchema.index({ studentUserId: 1, scheduledFor: 1 });

export const AppointmentModel =
  (mongoose.models.Appointment as mongoose.Model<IAppointment>) ||
  mongoose.model<IAppointment>("Appointment", appointmentSchema);
