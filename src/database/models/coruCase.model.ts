import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ICoruCase extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  qualificationRecognition: {
    status:
      | "not_started"
      | "in_progress"
      | "submitted"
      | "compensation_measure_required"
      | "approved"
      | "refused";
    applicationRef: string;
    curriculumDocsCompleted: boolean;
    competencySummary: string;
    compensationMeasureRequired: boolean;
    compensationMeasureDetails: string;
    officialOutcome: string;
  };
  registrationApplication: {
    status: "locked_until_recognition" | "eligible" | "in_progress" | "submitted" | "approved" | "refused";
    applicationRef: string;
    officialOutcome: string;
  };
  appeal: {
    requested: boolean;
    reason: string;
    status: "none" | "submitted" | "under_review" | "resolved";
    outcome: string;
  };
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const coruCaseSchema = new Schema<ICoruCase>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    studentId: { type: String, required: true, unique: true, trim: true },
    qualificationRecognition: {
      status: {
        type: String,
        enum: [
          "not_started",
          "in_progress",
          "submitted",
          "compensation_measure_required",
          "approved",
          "refused",
        ],
        default: "not_started",
      },
      applicationRef: { type: String, default: "" },
      curriculumDocsCompleted: { type: Boolean, default: false },
      competencySummary: { type: String, default: "" },
      compensationMeasureRequired: { type: Boolean, default: false },
      compensationMeasureDetails: { type: String, default: "" },
      officialOutcome: { type: String, default: "" },
    },
    registrationApplication: {
      status: {
        type: String,
        enum: [
          "locked_until_recognition",
          "eligible",
          "in_progress",
          "submitted",
          "approved",
          "refused",
        ],
        default: "locked_until_recognition",
      },
      applicationRef: { type: String, default: "" },
      officialOutcome: { type: String, default: "" },
    },
    appeal: {
      requested: { type: Boolean, default: false },
      reason: { type: String, default: "" },
      status: {
        type: String,
        enum: ["none", "submitted", "under_review", "resolved"],
        default: "none",
      },
      outcome: { type: String, default: "" },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    collection: "coru_cases",
    timestamps: true,
  }
);

export const CoruCaseModel =
  (mongoose.models.CoruCase as mongoose.Model<ICoruCase>) ||
  mongoose.model<ICoruCase>("CoruCase", coruCaseSchema);
