import mongoose, { Schema, type Document } from "mongoose";

export const JOB_TYPES = [
  "send_email_notification",
  "send_whatsapp_notification",
  "send_lead_acknowledgement_email",
  "sync_google_meet_conference",
  "reconcile_expired_exams",
  "expire_entitlements",
  "study_missed_task_reminders",
  "payment_reconciliation",
  "custom_noop_fail_test",
] as const;

export type JobType = (typeof JOB_TYPES)[number];

export interface IBackgroundJob extends Document {
  jobType: JobType;
  dedupeKey: string | null;
  payload: Record<string, unknown>;
  status: "pending" | "leased" | "completed" | "failed" | "dead_letter";
  runAt: Date;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const backgroundJobSchema = new Schema<IBackgroundJob>(
  {
    jobType: { type: String, enum: JOB_TYPES, required: true, index: true },
    dedupeKey: { type: String, default: null, trim: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["pending", "leased", "completed", "failed", "dead_letter"],
      required: true,
      default: "pending",
    },
    runAt: { type: Date, required: true, default: () => new Date() },
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    maxAttempts: { type: Number, required: true, default: 5, min: 1 },
    lastError: { type: String, default: null },
    completedAt: { type: Date, default: null },
  },
  {
    collection: "background_jobs",
    timestamps: true,
  }
);

backgroundJobSchema.index({ status: 1, runAt: 1 });
backgroundJobSchema.index({ status: 1, leaseExpiresAt: 1 });
backgroundJobSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

export const BackgroundJobModel =
  (mongoose.models.BackgroundJob as mongoose.Model<IBackgroundJob>) ||
  mongoose.model<IBackgroundJob>("BackgroundJob", backgroundJobSchema);
