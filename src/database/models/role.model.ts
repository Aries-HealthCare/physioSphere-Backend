import mongoose, { Schema, type Document } from "mongoose";

export interface IRole extends Document {
  key: string;
  name: string;
  description: string;
  permissions: string[];
  requiresMfa: boolean;
  isSystem: boolean;
}

const roleSchema = new Schema<IRole>(
  {
    key: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    permissions: { type: [String], required: true, default: [] },
    requiresMfa: { type: Boolean, required: true, default: true },
    isSystem: { type: Boolean, required: true, default: false },
  },
  {
    collection: "roles",
    timestamps: true,
  }
);

export const RoleModel =
  (mongoose.models.Role as mongoose.Model<IRole>) ||
  mongoose.model<IRole>("Role", roleSchema);
