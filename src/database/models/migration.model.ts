import mongoose, { Schema, type Document } from "mongoose";

export interface IMigration extends Document {
  version: string;
  description: string;
  appliedAt: Date;
}

const migrationSchema = new Schema<IMigration>(
  {
    version: { type: String, required: true, unique: true },
    description: { type: String, required: true },
    appliedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "schema_migrations",
  }
);

export const MigrationModel =
  (mongoose.models.Migration as mongoose.Model<IMigration>) ||
  mongoose.model<IMigration>("Migration", migrationSchema);
