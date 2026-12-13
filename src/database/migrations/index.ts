import { MigrationModel } from "../models/migration.model";
import { migration001 } from "./001_initial_indexes";
import { migration002 } from "./002_m2_indexes";
import { migration003 } from "./003_m3_indexes";
import { migration004 } from "./004_m4_indexes";
import { migration005 } from "./005_m5_indexes";
import { logger } from "../../utils/logger";

const MIGRATIONS = [migration001, migration002, migration003, migration004, migration005];

export async function runMigrations(): Promise<string[]> {
  const newlyApplied: string[] = [];

  for (const migration of MIGRATIONS) {
    const existing = await MigrationModel.findOne({ version: migration.version }).lean();
    if (existing) {
      continue;
    }

    await migration.up();
    await MigrationModel.create({
      version: migration.version,
      description: migration.description,
      appliedAt: new Date(),
    });
    newlyApplied.push(migration.version);
    logger.info({ version: migration.version }, "Applied database migration");
  }

  return newlyApplied;
}
