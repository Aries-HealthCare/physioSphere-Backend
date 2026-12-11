import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface ICoachingSessionItem {
  title: string;
  scheduledAt: Date;
  durationMinutes: number;
  topic: string;
  status: "upcoming" | "completed" | "cancelled";
}

export interface ICoachingProgramme extends Document {
  code: string;
  title: string;
  examCategory: ExamCategory;
  description: string;
  mentorUserId: Types.ObjectId | null;
  scheduleSummary: string;
  sessions: ICoachingSessionItem[];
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
    status: {
      type: String,
      enum: ["upcoming", "completed", "cancelled"],
      default: "upcoming",
    },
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
