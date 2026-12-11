import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { connectDatabase, disconnectDatabase } from "../../src/config/database";
import { clearSentEmails } from "../../src/config/email";
import { runMigrations } from "../../src/database/migrations";
import { seedRoles } from "../../src/database/seeds/seedCore";

let replSet: MongoMemoryReplSet | null = null;

export async function startTestDatabase(): Promise<void> {
  process.env.NODE_ENV = "test";
  process.env.EMAIL_PROVIDER = "memory";

  if (!replSet) {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
  }

  const uri = replSet.getUri();
  await connectDatabase(uri, "physiosphere_test");
  await runMigrations();
  await seedRoles();
}

export async function resetTestDatabase(): Promise<void> {
  clearSentEmails();
  if (mongoose.connection.readyState !== 1) return;
  const collections = mongoose.connection.collections;
  for (const [name, collection] of Object.entries(collections)) {
    if (name === "roles" || name === "schema_migrations") continue;
    await collection.deleteMany({});
  }
}

export async function stopTestDatabase(): Promise<void> {
  await disconnectDatabase();
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}
