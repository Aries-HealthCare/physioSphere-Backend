import mongoose, { Schema, type Document } from "mongoose";

export interface ICountry extends Document {
  code: string;
  name: string;
  region: string;
  flagCode: string;
  summary: string;
  careerOverview: string;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const countrySchema = new Schema<ICountry>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    region: { type: String, required: true, trim: true },
    flagCode: { type: String, required: true, trim: true },
    summary: { type: String, required: true, trim: true },
    careerOverview: { type: String, required: true, trim: true },
    isActive: { type: Boolean, required: true, default: true, index: true },
    displayOrder: { type: Number, required: true, default: 1 },
  },
  {
    collection: "countries",
    timestamps: true,
  }
);

export const CountryModel =
  (mongoose.models.Country as mongoose.Model<ICountry>) ||
  mongoose.model<ICountry>("Country", countrySchema);
