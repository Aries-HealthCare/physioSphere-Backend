import mongoose, { Schema, type Document } from "mongoose";

export interface ICounter extends Document {
  key: string;
  seq: number;
}

const counterSchema = new Schema<ICounter>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    seq: { type: Number, required: true, default: 0 },
  },
  {
    collection: "counters",
    timestamps: true,
  }
);

export const CounterModel =
  (mongoose.models.Counter as mongoose.Model<ICounter>) ||
  mongoose.model<ICounter>("Counter", counterSchema);

/**
 * Atomically reserves the next unique Student ID (`PS-YYYY-XXXXXX`).
 * Uses an independent atomic `findOneAndUpdate` with upsert retry protection
 * to avoid WriteConflicts under concurrent registrations.
 */
export async function getNextStudentId(year = new Date().getFullYear()): Promise<string> {
  const key = `student_id_${year}`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const updated = await CounterModel.findOneAndUpdate(
        { key },
        { $inc: { seq: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();

      const seqNumber = updated?.seq ?? 1;
      const padded = String(seqNumber).padStart(6, "0");
      return `PS-${year}-${padded}`;
    } catch (err) {
      const isDuplicateUpsert =
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: number }).code === 11000;
      if (!isDuplicateUpsert || attempt === 2) {
        throw err;
      }
    }
  }

  throw new Error("Unable to allocate unique Student ID");
}
