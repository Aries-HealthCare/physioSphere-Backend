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
 * Atomically allocates the next integer sequence for any named counter key.
 */
export async function getNextSequence(key: string): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const updated = await CounterModel.findOneAndUpdate(
        { key },
        { $inc: { seq: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();

      return updated?.seq ?? 1;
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

  throw new Error(`Unable to allocate sequence for key ${key}`);
}

/**
 * Atomically reserves the next unique Student ID (`PS-YYYY-XXXXXX`).
 */
export async function getNextStudentId(year = new Date().getFullYear()): Promise<string> {
  const seqNumber = await getNextSequence(`student_id_${year}`);
  return `PS-${year}-${String(seqNumber).padStart(6, "0")}`;
}

/**
 * Atomically reserves the next unique Support Ticket number (`TKT-YYYY-XXXXXX`).
 */
export async function getNextTicketNumber(year = new Date().getFullYear()): Promise<string> {
  const seqNumber = await getNextSequence(`support_ticket_${year}`);
  return `TKT-${year}-${String(seqNumber).padStart(6, "0")}`;
}
