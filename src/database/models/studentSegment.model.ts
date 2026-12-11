import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ISegmentRule {
  field: string;
  operator: string;
  value: unknown;
}

export interface IStudentSegment extends Document {
  name: string;
  description: string;
  matchMode: "all" | "any";
  rules: ISegmentRule[];
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const segmentRuleSchema = new Schema<ISegmentRule>(
  {
    field: { type: String, required: true, trim: true },
    operator: { type: String, required: true, trim: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false }
);

const studentSegmentSchema = new Schema<IStudentSegment>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: "", trim: true, maxlength: 300 },
    matchMode: { type: String, enum: ["all", "any"], required: true, default: "all" },
    rules: { type: [segmentRuleSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    collection: "student_segments",
    timestamps: true,
  }
);

export const StudentSegmentModel =
  (mongoose.models.StudentSegment as mongoose.Model<IStudentSegment>) ||
  mongoose.model<IStudentSegment>("StudentSegment", studentSegmentSchema);
