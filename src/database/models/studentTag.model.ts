import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IStudentTag extends Document {
  name: string;
  slug: string;
  color: string;
  description: string;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentTagSchema = new Schema<IStudentTag>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 80,
    },
    color: {
      type: String,
      required: true,
      default: "#163D73",
      trim: true,
      maxlength: 20,
    },
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: 250,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    collection: "student_tags",
    timestamps: true,
  }
);

export const StudentTagModel =
  (mongoose.models.StudentTag as mongoose.Model<IStudentTag>) ||
  mongoose.model<IStudentTag>("StudentTag", studentTagSchema);
