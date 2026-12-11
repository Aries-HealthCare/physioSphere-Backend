import mongoose, { Schema, type Document, type Types } from "mongoose";
import { EXAM_CATEGORIES, type ExamCategory } from "./packageItem.model";

export interface IWeeklyGoal {
  weekNumber: number;
  focusTopics: string[];
  targetHours: number;
  targetMocks: number;
}

export interface IStudyTask {
  _id: Types.ObjectId;
  title: string;
  subject: string;
  topic: string;
  taskType: "revision" | "clinical_case" | "mock_exam" | "coaching" | "mentor_task";
  priority: "high" | "medium" | "low";
  dueDate: Date;
  estimatedMinutes: number;
  status: "pending" | "in_progress" | "completed" | "missed";
  assignedBy: "system" | "mentor" | "admin";
  assignedByUserId: Types.ObjectId | null;
  completedAt: Date | null;
}

export interface IStudyPlan extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  examCategory: ExamCategory;
  targetExamDate: Date | null;
  availableHoursPerWeek: number;
  recommendationNotice: string;
  weeklyGoals: IWeeklyGoal[];
  tasks: Types.DocumentArray<IStudyTask>;
  status: "active" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

const weeklyGoalSchema = new Schema<IWeeklyGoal>(
  {
    weekNumber: { type: Number, required: true, min: 1 },
    focusTopics: { type: [String], default: [] },
    targetHours: { type: Number, required: true, min: 1 },
    targetMocks: { type: Number, required: true, default: 1, min: 0 },
  },
  { _id: false }
);

const studyTaskSchema = new Schema<IStudyTask>(
  {
    title: { type: String, required: true, trim: true, maxlength: 240 },
    subject: { type: String, required: true, trim: true, maxlength: 120 },
    topic: { type: String, required: true, trim: true, maxlength: 160 },
    taskType: {
      type: String,
      enum: ["revision", "clinical_case", "mock_exam", "coaching", "mentor_task"],
      required: true,
    },
    priority: {
      type: String,
      enum: ["high", "medium", "low"],
      required: true,
      default: "medium",
    },
    dueDate: { type: Date, required: true },
    estimatedMinutes: { type: Number, required: true, min: 10, default: 45 },
    status: {
      type: String,
      enum: ["pending", "in_progress", "completed", "missed"],
      required: true,
      default: "pending",
    },
    assignedBy: {
      type: String,
      enum: ["system", "mentor", "admin"],
      required: true,
      default: "system",
    },
    assignedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    completedAt: { type: Date, default: null },
  },
  { _id: true }
);

const studyPlanSchema = new Schema<IStudyPlan>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    studentId: { type: String, required: true, trim: true, index: true },
    examCategory: { type: String, enum: EXAM_CATEGORIES, required: true },
    targetExamDate: { type: Date, default: null },
    availableHoursPerWeek: { type: Number, required: true, min: 1, max: 112 },
    recommendationNotice: {
      type: String,
      required: true,
      default:
        "Educational study plan recommendation generated from mock analytics — review with your clinical mentor.",
    },
    weeklyGoals: { type: [weeklyGoalSchema], default: [] },
    tasks: { type: [studyTaskSchema], default: [] },
    status: {
      type: String,
      enum: ["active", "archived"],
      required: true,
      default: "active",
    },
  },
  {
    collection: "study_plans",
    timestamps: true,
  }
);

studyPlanSchema.index({ studentUserId: 1, examCategory: 1, status: 1 });

export const StudyPlanModel =
  (mongoose.models.StudyPlan as mongoose.Model<IStudyPlan>) ||
  mongoose.model<IStudyPlan>("StudyPlan", studyPlanSchema);
