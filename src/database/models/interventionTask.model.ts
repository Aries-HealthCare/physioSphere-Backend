import mongoose, { Schema, type Document, type Types } from "mongoose";

export type InterventionCategory =
  | "inactivity"
  | "exam_performance"
  | "incomplete_exams"
  | "documentation"
  | "study_tasks"
  | "manual";

export type InterventionPriority = "low" | "medium" | "high" | "urgent";
export type InterventionStatus = "open" | "in_progress" | "resolved" | "dismissed";

export interface IInterventionFollowUp {
  authorUserId: Types.ObjectId | null;
  authorName: string;
  note: string;
  createdAt: Date;
}

export interface IInterventionTask extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  studentName: string;
  reason: string;
  category: InterventionCategory;
  classification: string;
  priority: InterventionPriority;
  assignedMentorId: Types.ObjectId | null;
  dueDate: Date | null;
  recommendedAction: string;
  status: InterventionStatus;
  followUps: IInterventionFollowUp[];
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const followUpSchema = new Schema<IInterventionFollowUp>(
  {
    authorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    authorName: { type: String, required: true, trim: true },
    note: { type: String, required: true, trim: true, maxlength: 1000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true }
);

const interventionTaskSchema = new Schema<IInterventionTask>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    studentName: { type: String, required: true, trim: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    category: {
      type: String,
      enum: [
        "inactivity",
        "exam_performance",
        "incomplete_exams",
        "documentation",
        "study_tasks",
        "manual",
      ],
      required: true,
      index: true,
    },
    classification: {
      type: String,
      required: true,
      default: "Additional Preparation Recommended",
    },
    priority: {
      type: String,
      enum: ["low", "medium", "high", "urgent"],
      required: true,
      default: "medium",
      index: true,
    },
    assignedMentorId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    dueDate: { type: Date, default: null },
    recommendedAction: { type: String, required: true, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ["open", "in_progress", "resolved", "dismissed"],
      required: true,
      default: "open",
      index: true,
    },
    followUps: { type: [followUpSchema], default: [] },
    resolvedAt: { type: Date, default: null },
  },
  {
    collection: "intervention_tasks",
    timestamps: true,
  }
);

interventionTaskSchema.index({ studentUserId: 1, category: 1, status: 1 });

export const InterventionTaskModel =
  (mongoose.models.InterventionTask as mongoose.Model<IInterventionTask>) ||
  mongoose.model<IInterventionTask>("InterventionTask", interventionTaskSchema);
