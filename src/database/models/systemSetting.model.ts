import mongoose, { Schema, type Document, type Types } from "mongoose";

export interface ISystemSetting extends Document {
  key: string;
  value: unknown;
  description: string;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const systemSettingSchema = new Schema<ISystemSetting>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: Schema.Types.Mixed, required: true },
    description: { type: String, required: true, trim: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  {
    collection: "system_settings",
    timestamps: true,
  }
);

export const SystemSettingModel =
  (mongoose.models.SystemSetting as mongoose.Model<ISystemSetting>) ||
  mongoose.model<ISystemSetting>("SystemSetting", systemSettingSchema);
