import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface INotification extends Document {
  recipientUserId: Types.ObjectId;
  channel: "in_app" | "email" | "whatsapp";
  category: "transactional" | "marketing";
  eventType: string;
  title: string;
  body: string;
  actionUrl: string | null;
  dedupeKey: string | null;
  templateCode: string | null;
  scheduledFor: Date | null;
  deliveryStatus: "pending" | "sent" | "failed" | "read";
  providerMessageId: string | null;
  readAt: Date | null;
  sentAt: Date | null;
  retryCount: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipientUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    channel: {
      type: String,
      enum: ["in_app", "email", "whatsapp"],
      required: true,
      default: "in_app",
    },
    category: {
      type: String,
      enum: ["transactional", "marketing"],
      required: true,
      default: "transactional",
    },
    eventType: { type: String, required: true, trim: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    actionUrl: { type: String, default: null, trim: true },
    dedupeKey: { type: String, default: undefined, trim: true },
    templateCode: { type: String, default: null, trim: true },
    scheduledFor: { type: Date, default: null, index: true },
    deliveryStatus: {
      type: String,
      enum: ["pending", "sent", "failed", "read"],
      required: true,
      default: "sent",
    },
    providerMessageId: { type: String, default: null, trim: true },
    readAt: { type: Date, default: null },
    sentAt: { type: Date, default: () => new Date() },
    retryCount: { type: Number, default: 0, min: 0 },
    lastError: { type: String, default: null },
  },
  {
    collection: "notifications",
    timestamps: true,
  }
);

notificationSchema.index({ recipientUserId: 1, createdAt: -1 });
notificationSchema.index({ recipientUserId: 1, deliveryStatus: 1 });
notificationSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

export const NotificationModel =
  (mongoose.models.Notification as mongoose.Model<INotification>) ||
  mongoose.model<INotification>("Notification", notificationSchema);
