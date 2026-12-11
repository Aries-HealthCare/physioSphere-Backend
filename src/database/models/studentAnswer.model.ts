import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IStudentAnswer extends Document {
  attemptId: Types.ObjectId;
  questionId: string;
  sectionIndex: number;
  selectedOptionKey: string | null;
  isFlagged: boolean;
  eliminatedOptions: string[];
  highlights: string[];
  noteText: string;
  firstVisitedAt: Date | null;
  lastVisitedAt: Date | null;
  cumulativeQuestionTimeMs: number;
  caseViewingTimeMs: number;
  revisitCount: number;
  answerSelectedAt: Date | null;
  answerChangeCount: number;
  answerHistory: { optionKey: string | null; changedAt: Date }[];
  savedVersion: number;
}

const studentAnswerSchema = new Schema<IStudentAnswer>(
  {
    attemptId: {
      type: Schema.Types.ObjectId,
      ref: "ExaminationAttempt",
      required: true,
      index: true,
    },
    questionId: { type: String, required: true },
    sectionIndex: { type: Number, required: true },
    selectedOptionKey: { type: String, default: null },
    isFlagged: { type: Boolean, default: false },
    eliminatedOptions: { type: [String], default: [] },
    highlights: { type: [String], default: [] },
    noteText: { type: String, default: "", maxlength: 4000 },
    firstVisitedAt: { type: Date, default: null },
    lastVisitedAt: { type: Date, default: null },
    cumulativeQuestionTimeMs: { type: Number, default: 0, min: 0 },
    caseViewingTimeMs: { type: Number, default: 0, min: 0 },
    revisitCount: { type: Number, default: 0, min: 0 },
    answerSelectedAt: { type: Date, default: null },
    answerChangeCount: { type: Number, default: 0, min: 0 },
    answerHistory: {
      type: [{ optionKey: String, changedAt: Date }],
      default: [],
    },
    savedVersion: { type: Number, default: 1 },
  },
  {
    collection: "student_answers",
    timestamps: true,
  }
);

studentAnswerSchema.index({ attemptId: 1, questionId: 1 }, { unique: true });

export const StudentAnswerModel =
  (mongoose.models.StudentAnswer as mongoose.Model<IStudentAnswer>) ||
  mongoose.model<IStudentAnswer>("StudentAnswer", studentAnswerSchema);
