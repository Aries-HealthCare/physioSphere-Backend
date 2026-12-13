import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface ICoachingSessionItem {
  title: string;
  scheduledAt: Date;
  durationMinutes: number;
  topic: string;
  meetingUrl?: string;
  googleCalendarEventId?: string | null;
  status: "upcoming" | "completed" | "cancelled";
}

export interface ICoachingMaterialItem {
  title: string;
  resourceType: "pdf" | "slides" | "video" | "reference_link";
  url: string;
  description: string;
  uploadedAt: Date;
}

export interface ICoachingAssignmentItem {
  title: string;
  instructions: string;
  dueDate: Date;
  maxScore: number;
  createdAt: Date;
}

export interface ICoachingProgramme extends Document {
  code: string;
  title: string;
  examCategory: ExamCategory;
  description: string;
  mentorUserId: Types.ObjectId | null;
  scheduleSummary: string;
  sessions: ICoachingSessionItem[];
  materials: ICoachingMaterialItem[];
  assignments: ICoachingAssignmentItem[];
  enrolledStudentUserIds: Types.ObjectId[];
  status: "draft" | "active" | "completed" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

const sessionItemSchema = new Schema<ICoachingSessionItem>(
  {
    title: { type: String, required: true, trim: true },
    scheduledAt: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, min: 15, default: 60 },
    topic: { type: String, required: true, trim: true },
    meetingUrl: { type: String, default: "", trim: true },
    googleCalendarEventId: { type: String, default: null, trim: true },
    status: {
      type: String,
      enum: ["upcoming", "completed", "cancelled"],
      default: "upcoming",
    },
  },
  { _id: true }
);

const materialItemSchema = new Schema<ICoachingMaterialItem>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    resourceType: {
      type: String,
      enum: ["pdf", "slides", "video", "reference_link"],
      default: "pdf",
    },
    url: { type: String, required: true, trim: true, maxlength: 500 },
    description: { type: String, default: "", trim: true, maxlength: 1000 },
    uploadedAt: { type: Date, default: () => new Date() },
  },
  { _id: true }
);

const assignmentItemSchema = new Schema<ICoachingAssignmentItem>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    instructions: { type: String, required: true, trim: true, maxlength: 2000 },
    dueDate: { type: Date, required: true },
    maxScore: { type: Number, min: 1, max: 1000, default: 100 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true }
);

const coachingProgrammeSchema = new Schema<ICoachingProgramme>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    mentorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    scheduleSummary: { type: String, required: true, trim: true },
    sessions: { type: [sessionItemSchema], default: [] },
    materials: { type: [materialItemSchema], default: [] },
    assignments: { type: [assignmentItemSchema], default: [] },
    enrolledStudentUserIds: { type: [Schema.Types.ObjectId], ref: "User", default: [] },
    status: {
      type: String,
      enum: ["draft", "active", "completed", "archived"],
      default: "active",
      index: true,
    },
  },
  {
    collection: "coaching_programmes",
    timestamps: true,
  }
);

export const CoachingProgrammeModel =
  (mongoose.models.CoachingProgramme as mongoose.Model<ICoachingProgramme>) ||
  mongoose.model<ICoachingProgramme>("CoachingProgramme", coachingProgrammeSchema);
