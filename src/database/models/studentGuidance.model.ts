import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IStudentGuidance extends Document {
  studentUserId: Types.ObjectId;
  authorUserId: Types.ObjectId;
  authorName: string;
  category: "academic" | "exam_prep" | "pathway" | "coaching" | "general";
  title: string;
  body: string;
  recommendedExamCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentGuidanceSchema = new Schema<IStudentGuidance>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    authorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ["academic", "exam_prep", "pathway", "coaching", "general"],
      required: true,
      default: "general",
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    recommendedExamCode: { type: String, default: null, trim: true },
  },
  {
    collection: "student_guidance",
    timestamps: true,
  }
);

studentGuidanceSchema.index({ studentUserId: 1, createdAt: -1 });

export const StudentGuidanceModel =
  (mongoose.models.StudentGuidance as mongoose.Model<IStudentGuidance>) ||
  mongoose.model<IStudentGuidance>("StudentGuidance", studentGuidanceSchema);
