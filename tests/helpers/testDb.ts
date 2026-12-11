import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { connectDatabase, disconnectDatabase } from "../../src/config/database";
import { clearSentEmails } from "../../src/config/email";
import { runMigrations } from "../../src/database/migrations";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM2Data } from "../../src/database/seeds/seedPathways";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { seedM4Data } from "../../src/database/seeds/seedOperations";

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
  await seedM2Data();
  await seedM3Data();
  await seedM4Data();
}

const PRESERVED_SEED_COLLECTIONS = new Set([
  "roles",
  "schema_migrations",
  "countries",
  "licensing_authorities",
  "pathway_templates",
  "sop_standards",
  "system_settings",
  "packages",
  "examination_profiles",
  "clinical_cases",
  "questions",
  "examinations",
  "coaching_programmes",
]);

export async function resetTestDatabase(): Promise<void> {
  clearSentEmails();
  if (mongoose.connection.readyState !== 1) return;
  const collections = mongoose.connection.collections;
  for (const [name, collection] of Object.entries(collections)) {
    if (PRESERVED_SEED_COLLECTIONS.has(name)) continue;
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
