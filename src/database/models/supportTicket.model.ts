import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ISupportMessage {
  _id: Types.ObjectId;
  senderUserId: Types.ObjectId;
  senderAccountType: "student" | "admin";
  senderName: string;
  body: string;
  isInternal: boolean;
  createdAt: Date;
}

export interface ISupportAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  uploadedAt: Date;
}

export interface ISupportTicket extends Document {
  ticketNumber: string;
  studentUserId: Types.ObjectId;
  studentId: string;
  category: "technical" | "payment" | "documentation" | "examination" | "pathway" | "other";
  priority: "low" | "normal" | "high" | "urgent";
  subject: string;
  status: "open" | "in_progress" | "waiting_on_student" | "resolved" | "closed";
  assignedToUserId: Types.ObjectId | null;
  assignedToName: string | null;
  slaResponseDueAt: Date | null;
  firstRespondedAt: Date | null;
  escalated: boolean;
  escalatedAt: Date | null;
  escalationReason: string | null;
  resolvedAt: Date | null;
  resolutionSummary: string | null;
  attachments: ISupportAttachment[];
  messages: Types.DocumentArray<ISupportMessage>;
  createdAt: Date;
  updatedAt: Date;
}

const supportMessageSchema = new Schema<ISupportMessage>(
  {
    senderUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    senderAccountType: { type: String, enum: ["student", "admin"], required: true },
    senderName: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    isInternal: { type: Boolean, required: true, default: false },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true }
);

const supportTicketSchema = new Schema<ISupportTicket>(
  {
    ticketNumber: { type: String, required: true, unique: true, trim: true },
    studentUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    studentId: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ["technical", "payment", "documentation", "examination", "pathway", "other"],
      required: true,
      default: "other",
    },
    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      required: true,
      default: "normal",
    },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    status: {
      type: String,
      enum: ["open", "in_progress", "waiting_on_student", "resolved", "closed"],
      required: true,
      default: "open",
      index: true,
    },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    assignedToName: { type: String, default: null, trim: true },
    slaResponseDueAt: { type: Date, default: null },
    firstRespondedAt: { type: Date, default: null },
    escalated: { type: Boolean, default: false },
    escalatedAt: { type: Date, default: null },
    escalationReason: { type: String, default: null, trim: true, maxlength: 500 },
    resolvedAt: { type: Date, default: null },
    resolutionSummary: { type: String, default: null, trim: true, maxlength: 1000 },
    attachments: {
      type: [
        {
          fileName: { type: String, required: true, trim: true },
          mimeType: { type: String, default: "application/octet-stream", trim: true },
          sizeBytes: { type: Number, default: 0, min: 0 },
          url: { type: String, required: true, trim: true },
          uploadedAt: { type: Date, default: () => new Date() },
        },
      ],
      default: [],
    },
    messages: { type: [supportMessageSchema], default: [] },
  },
  {
    collection: "support_tickets",
    timestamps: true,
  }
);

supportTicketSchema.index({ studentUserId: 1, updatedAt: -1 });

export const SupportTicketModel =
  (mongoose.models.SupportTicket as mongoose.Model<ISupportTicket>) ||
  mongoose.model<ISupportTicket>("SupportTicket", supportTicketSchema);
