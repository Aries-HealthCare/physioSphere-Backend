import mongoose, { Schema, type ClientSession, type Document, type Types } from "mongoose";
import { logger } from "../../utils/logger";

export interface IAuditLog extends Document {
  actorUserId: Types.ObjectId | null;
  actorAccountType: "student" | "admin" | "system";
  action: string;
  resourceType: string;
  resourceId: string | null;
  requestId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    actorAccountType: {
      type: String,
      enum: ["student", "admin", "system"],
      required: true,
      default: "system",
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    resourceType: {
      type: String,
      required: true,
      index: true,
    },
    resourceId: {
      type: String,
      default: null,
      index: true,
    },
    requestId: {
      type: String,
      default: null,
    },
    ipAddress: {
      type: String,
      default: null,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    collection: "audit_logs",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

// Enforce append-only immutability on Mongoose mutation queries
const IMMUTABLE_MUTATION_OPS = [
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
] as const;

for (const op of IMMUTABLE_MUTATION_OPS) {
  auditLogSchema.pre(op, function preventAuditMutation() {
    throw new Error("Audit logs are append-only and cannot be modified or deleted.");
  });
}

export const AuditLogModel =
  (mongoose.models.AuditLog as mongoose.Model<IAuditLog>) ||
  mongoose.model<IAuditLog>("AuditLog", auditLogSchema);

export async function recordAuditLog(
  entry: {
    actorUserId?: string | Types.ObjectId | null;
    actorAccountType?: "student" | "admin" | "system";
    action: string;
    resourceType: string;
    resourceId?: string | null;
    requestId?: string | null;
    ipAddress?: string | null;
    metadata?: Record<string, unknown>;
  },
  session?: ClientSession | null
): Promise<void> {
  try {
    await AuditLogModel.create(
      [
        {
          actorUserId: entry.actorUserId ?? null,
          actorAccountType: entry.actorAccountType ?? "system",
          action: entry.action,
          resourceType: entry.resourceType,
          resourceId: entry.resourceId ?? null,
          requestId: entry.requestId ?? null,
          ipAddress: entry.ipAddress ?? null,
          metadata: entry.metadata ?? {},
        },
      ],
      session ? { session } : undefined
    );
  } catch (err) {
    logger.error(
      { action: entry.action, err: err instanceof Error ? err.message : "unknown" },
      "Failed to write audit log"
    );
  }
}
