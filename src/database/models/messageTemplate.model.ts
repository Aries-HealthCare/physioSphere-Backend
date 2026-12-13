import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface IMessageTemplate extends Document {
  code: string;
  name: string;
  channel: "email" | "whatsapp" | "in_app";
  category: "transactional" | "marketing";
  eventType: string;
  subject: string;
  body: string;
  variables: string[];
  whatsappTemplateName: string | null;
  isActive: boolean;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const messageTemplateSchema = new Schema<IMessageTemplate>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    channel: { type: String, enum: ["email", "whatsapp", "in_app"], required: true },
    category: { type: String, enum: ["transactional", "marketing"], required: true, default: "transactional" },
    eventType: { type: String, required: true, trim: true, index: true },
    subject: { type: String, default: "", trim: true, maxlength: 240 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    variables: { type: [String], default: [] },
    whatsappTemplateName: { type: String, default: null, trim: true },
    isActive: { type: Boolean, default: true, index: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    collection: "message_templates",
    timestamps: true,
  }
);

export const MessageTemplateModel =
  (mongoose.models.MessageTemplate as mongoose.Model<IMessageTemplate>) ||
  mongoose.model<IMessageTemplate>("MessageTemplate", messageTemplateSchema);
