import mongoose, { Schema, type Document, type Types } from "mongoose";

/**
 * Strictly confidential staff-only notes.
 * Must NEVER be queried or serialized by any student-facing API, report, or notification.
 */
export interface IInternalNote extends Document {
  studentUserId: Types.ObjectId;
  authorUserId: Types.ObjectId;
  authorName: string;
  confidentialityLevel: "internal_staff" | "clinical_confidential";
  body: string;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
}

const internalNoteSchema = new Schema<IInternalNote>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    authorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true, trim: true },
    confidentialityLevel: {
      type: String,
      enum: ["internal_staff", "clinical_confidential"],
      required: true,
      default: "internal_staff",
    },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    tags: { type: [String], default: [] },
  },
  {
    collection: "internal_notes",
    timestamps: true,
  }
);

internalNoteSchema.index({ studentUserId: 1, createdAt: -1 });

export const InternalNoteModel =
  (mongoose.models.InternalNote as mongoose.Model<IInternalNote>) ||
  mongoose.model<IInternalNote>("InternalNote", internalNoteSchema);
