import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ISopDocRef {
  documentId: Types.ObjectId;
  documentTitle: string;
  pageNumber: string;
  paragraphRef: string;
}

export interface ISopEvidenceEntry {
  standardCode: string;
  domainTitle: string;
  standardText: string;
  primaryQualificationEvidence: string;
  furtherEducationEvidence: string;
  professionalExperienceEvidence: string;
  documentReferences: ISopDocRef[];
  learningOutcomes: string;
  missingEvidence: string;
  entryStatus: "draft" | "submitted" | "correction_required" | "approved";
  reviewerComments: string | null;
}

export interface IHcpcSopMapping extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  version: number;
  status: "draft" | "submitted" | "under_review" | "correction_required" | "approved";
  entries: ISopEvidenceEntry[];
  history: {
    version: number;
    submittedAt: Date;
    summary: string;
  }[];
  createdAt: Date;
  updatedAt: Date;
}

const sopDocRefSchema = new Schema<ISopDocRef>(
  {
    documentId: { type: Schema.Types.ObjectId, ref: "StudentDocument", required: true },
    documentTitle: { type: String, required: true, trim: true },
    pageNumber: { type: String, required: true, trim: true },
    paragraphRef: { type: String, default: "", trim: true },
  },
  { _id: false }
);

const sopEntrySchema = new Schema<ISopEvidenceEntry>(
  {
    standardCode: { type: String, required: true, trim: true },
    domainTitle: { type: String, required: true, trim: true },
    standardText: { type: String, required: true, trim: true },
    primaryQualificationEvidence: { type: String, default: "" },
    furtherEducationEvidence: { type: String, default: "" },
    professionalExperienceEvidence: { type: String, default: "" },
    documentReferences: { type: [sopDocRefSchema], default: [] },
    learningOutcomes: { type: String, default: "" },
    missingEvidence: { type: String, default: "" },
    entryStatus: {
      type: String,
      enum: ["draft", "submitted", "correction_required", "approved"],
      default: "draft",
    },
    reviewerComments: { type: String, default: null },
  },
  { _id: false }
);

const hcpcSopMappingSchema = new Schema<IHcpcSopMapping>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    studentId: { type: String, required: true, unique: true, trim: true },
    version: { type: Number, required: true, default: 1 },
    status: {
      type: String,
      enum: ["draft", "submitted", "under_review", "correction_required", "approved"],
      required: true,
      default: "draft",
    },
    entries: { type: [sopEntrySchema], default: [] },
    history: {
      type: [
        {
          version: Number,
          submittedAt: Date,
          summary: String,
        },
      ],
      default: [],
    },
  },
  {
    collection: "sop_evidence_mappings",
    timestamps: true,
  }
);

export const HcpcSopMappingModel =
  (mongoose.models.HcpcSopMapping as mongoose.Model<IHcpcSopMapping>) ||
  mongoose.model<IHcpcSopMapping>("HcpcSopMapping", hcpcSopMappingSchema);
