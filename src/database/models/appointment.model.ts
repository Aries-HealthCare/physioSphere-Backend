import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IAppointment extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  hostUserId: Types.ObjectId | null;
  hostName: string;
  hostRole: string;
  topic: string;
  scheduledFor: Date;
  durationMinutes: number;
  meetingUrl: string;
  status: "scheduled" | "completed" | "cancelled" | "no_show";
  studentNotes: string;
  summaryNotes: string;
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
    topic: { type: String, required: true, trim: true, maxlength: 240 },
    scheduledFor: { type: Date, required: true, index: true },
    durationMinutes: { type: Number, required: true, default: 45, min: 15, max: 180 },
    meetingUrl: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["scheduled", "completed", "cancelled", "no_show"],
      required: true,
      default: "scheduled",
      index: true,
    },
    studentNotes: { type: String, default: "", trim: true, maxlength: 1000 },
    summaryNotes: { type: String, default: "", trim: true, maxlength: 2000 },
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
