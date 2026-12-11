import mongoose, { Schema, type Document, type Types } from "mongoose";

export const DOCUMENT_CATEGORIES = [
  "degree_certificate",
  "academic_transcripts",
  "internship_certificate",
  "experience_letters",
  "professional_registration",
  "good_standing_certificate",
  "english_language_evidence",
  "course_information_form",
  "sop_mapping",
  "curriculum_documentation",
  "credential_evaluation_reports",
  "psv_reports",
  "authority_correspondence",
  "official_examination_outcomes",
  "passport",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export interface IDocumentVersion {
  versionNumber: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Checksum: string;
  storageProvider: string;
  storageKey: string;
  scanStatus: "pending" | "clean" | "quarantined";
  uploadedBy: Types.ObjectId;
  uploadedAt: Date;
}

export interface IStudentDocument extends Document {
  studentUserId: Types.ObjectId;
  studentId: string;
  category: DocumentCategory;
  title: string;
  status:
    | "uploaded"
    | "pending_scan"
    | "under_review"
    | "approved"
    | "rejected"
    | "correction_required"
    | "expired";
  currentVersion: number;
  versions: IDocumentVersion[];
  expiresAt: Date | null;
  reviewerComments: string | null;
  correctionRequestReason: string | null;
  reviewedBy: Types.ObjectId | null;
  reviewedAt: Date | null;
  stageKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const documentVersionSchema = new Schema<IDocumentVersion>(
  {
    versionNumber: { type: Number, required: true },
    fileName: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    sizeBytes: { type: Number, required: true, min: 1 },
    sha256Checksum: { type: String, required: true, trim: true },
    storageProvider: { type: String, required: true, trim: true },
    storageKey: { type: String, required: true, trim: true },
    scanStatus: {
      type: String,
      enum: ["pending", "clean", "quarantined"],
      required: true,
      default: "clean",
    },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    uploadedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false }
);

const studentDocumentSchema = new Schema<IStudentDocument>(
  {
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    status: {
      type: String,
      enum: [
        "uploaded",
        "pending_scan",
        "under_review",
        "approved",
        "rejected",
        "correction_required",
        "expired",
      ],
      required: true,
      default: "uploaded",
      index: true,
    },
    currentVersion: { type: Number, required: true, default: 1 },
    versions: { type: [documentVersionSchema], default: [] },
    expiresAt: { type: Date, default: null },
    reviewerComments: { type: String, default: null, maxlength: 1500 },
    correctionRequestReason: { type: String, default: null, maxlength: 1000 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    stageKey: { type: String, default: null },
  },
  {
    collection: "documents",
    timestamps: true,
  }
);

studentDocumentSchema.index({ studentUserId: 1, category: 1 });

export const StudentDocumentModel =
  (mongoose.models.StudentDocument as mongoose.Model<IStudentDocument>) ||
  mongoose.model<IStudentDocument>("StudentDocument", studentDocumentSchema);
