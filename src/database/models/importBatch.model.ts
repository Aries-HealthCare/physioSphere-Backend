import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IImportFileLog {
  fileName: string;
  fileChecksum: string | null;
  detectedFormat: string;
  countryCode: string | null;
  authorityCode: string | null;
  examCategory: string | null;
  bucket: number | null;
  difficultyTier: string | null;
  examCode: string | null;
  priceInrMinor: number | null;
  validityDays: number | null;
  questionsFound: number;
  validRecords: number;
  invalidRecords: number;
  missingAnswers: number;
  embeddedImagesCount: number;
  clinicalCasesUpserted: number;
  questionsInserted: number;
  duplicatesSkipped: number;
  servicesUpserted: number;
  warnings: string[];
  errors: string[];
  status: "imported" | "partial" | "failed";
}

export interface IImportBatch extends Document {
  batchCode: string;
  importType: "moodle_xml_mock_tests" | "excel_service_catalogue";
  sourcePath: string;
  triggeredByUserId: Types.ObjectId | null;
  status: "preview" | "completed" | "completed_with_warnings" | "failed" | "rolled_back";
  rolledBackAt?: Date | null;
  rolledBackByUserId?: Types.ObjectId | null;
  summary: {
    filesProcessed: number;
    questionsParsed: number;
    questionsInserted: number;
    questionsDeduplicated: number;
    examsUpserted: number;
    servicesUpserted: number;
    warningCount: number;
    errorCount: number;
  };
  fileLogs: IImportFileLog[];
  completedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const importFileLogSchema = new Schema<IImportFileLog>(
  {
    fileName: { type: String, required: true },
    fileChecksum: { type: String, default: null },
    detectedFormat: { type: String, default: "moodle_xml" },
    countryCode: { type: String, default: null },
    authorityCode: { type: String, default: null },
    examCategory: { type: String, default: null },
    bucket: { type: Number, default: null },
    difficultyTier: { type: String, default: null },
    examCode: { type: String, default: null },
    priceInrMinor: { type: Number, default: null },
    validityDays: { type: Number, default: null },
    questionsFound: { type: Number, default: 0 },
    validRecords: { type: Number, default: 0 },
    invalidRecords: { type: Number, default: 0 },
    missingAnswers: { type: Number, default: 0 },
    embeddedImagesCount: { type: Number, default: 0 },
    clinicalCasesUpserted: { type: Number, default: 0 },
    questionsInserted: { type: Number, default: 0 },
    duplicatesSkipped: { type: Number, default: 0 },
    servicesUpserted: { type: Number, default: 0 },
    warnings: { type: [String], default: [] },
    errors: { type: [String], default: [] },
    status: { type: String, enum: ["imported", "partial", "failed"], required: true },
  },
  { _id: false, suppressReservedKeysWarning: true }
);

const importBatchSchema = new Schema<IImportBatch>(
  {
    batchCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    importType: {
      type: String,
      enum: ["moodle_xml_mock_tests", "excel_service_catalogue"],
      required: true,
      index: true,
    },
    sourcePath: { type: String, required: true },
    triggeredByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    status: {
      type: String,
      enum: ["preview", "completed", "completed_with_warnings", "failed", "rolled_back"],
      required: true,
      default: "completed",
    },
    rolledBackAt: { type: Date, default: null },
    rolledBackByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    summary: {
      filesProcessed: { type: Number, default: 0 },
      questionsParsed: { type: Number, default: 0 },
      questionsInserted: { type: Number, default: 0 },
      questionsDeduplicated: { type: Number, default: 0 },
      examsUpserted: { type: Number, default: 0 },
      servicesUpserted: { type: Number, default: 0 },
      warningCount: { type: Number, default: 0 },
      errorCount: { type: Number, default: 0 },
    },
    fileLogs: { type: [importFileLogSchema], default: [] },
    completedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "import_batches",
    timestamps: true,
  }
);

importBatchSchema.index({ createdAt: -1 });

export const ImportBatchModel =
  (mongoose.models.ImportBatch as mongoose.Model<IImportBatch>) ||
  mongoose.model<IImportBatch>("ImportBatch", importBatchSchema);
