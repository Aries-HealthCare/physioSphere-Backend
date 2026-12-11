import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IMentorAssignment extends Document {
  studentUserId: Types.ObjectId;
  mentorUserId: Types.ObjectId;
  assignmentRole: "clinical_mentor" | "country_counsellor" | "documentation_specialist";
  status: "active" | "ended";
  assignedBy: Types.ObjectId;
  assignedAt: Date;
  endedAt: Date | null;
}

const mentorAssignmentSchema = new Schema<IMentorAssignment>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    mentorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    assignmentRole: {
      type: String,
      enum: ["clinical_mentor", "country_counsellor", "documentation_specialist"],
      required: true,
      default: "clinical_mentor",
    },
    status: {
      type: String,
      enum: ["active", "ended"],
      required: true,
      default: "active",
      index: true,
    },
    assignedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    assignedAt: { type: Date, required: true, default: () => new Date() },
    endedAt: { type: Date, default: null },
  },
  {
    collection: "mentor_assignments",
    timestamps: true,
  }
);

mentorAssignmentSchema.index(
  { studentUserId: 1, mentorUserId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "active" },
  }
);

export const MentorAssignmentModel =
  (mongoose.models.MentorAssignment as mongoose.Model<IMentorAssignment>) ||
  mongoose.model<IMentorAssignment>("MentorAssignment", mentorAssignmentSchema);
