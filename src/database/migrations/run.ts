import { connectDatabase, disconnectDatabase } from "../../config/database";
import { runMigrations } from "./index";
import { logger } from "../../utils/logger";

async function main() {
  await connectDatabase();
  const applied = await runMigrations();
  logger.info({ applied }, "Migration run completed");
  await disconnectDatabase();
}

main().catch(async (err) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, "Migration failed");
  await disconnectDatabase();
  process.exit(1);
});
