import mongoose, { type ClientSession } from "mongoose";
import { env } from "./env";
import { logger } from "../utils/logger";

let listenersAttached = false;

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on("connected", () => {
    logger.info({ dbName: mongoose.connection.name }, "MongoDB connection established");
  });
  mongoose.connection.on("disconnected", () => {
    logger.warn("MongoDB connection disconnected");
  });
  mongoose.connection.on("reconnected", () => {
    logger.info("MongoDB connection reconnected");
  });
  mongoose.connection.on("error", (err) => {
    logger.error({ err: err.message }, "MongoDB connection error");
  });
}

export async function connectDatabase(
  uri = env.MONGODB_URI,
  dbName = env.MONGODB_DB_NAME
): Promise<typeof mongoose> {
  if (!uri) {
    throw new Error(
      "MONGODB_URI is not configured. Please set MONGODB_URI in PhysioSphere-Backend/.env to connect to MongoDB Atlas."
    );
  }

  attachConnectionListeners();

  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  await mongoose.connect(uri, {
    dbName,
    maxPoolSize: 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: 45000,
    retryWrites: true,
    w: "majority",
  });

  return mongoose;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function isDatabaseReady(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function checkDatabasePing(): Promise<boolean> {
  if (!isDatabaseReady() || !mongoose.connection.db) {
    return false;
  }
  try {
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

function isReplicaSetUnsupportedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes("Transaction numbers are only allowed on a replica set member or mongos") ||
    err.message.includes("transactions are not supported")
  );
}

/**
 * Executes work inside a MongoDB transaction when connected to an Atlas replica set / mongos.
 * Falls back cleanly only on non-replica-set local standalone servers used for basic dev checks.
 */
export async function withTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    if (isReplicaSetUnsupportedError(err)) {
      logger.warn("MongoDB standalone topology detected; executing operation without multi-document transaction");
      return work(null);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
