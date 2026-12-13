import http from "http";
import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/database";
import { closeSmtpTransporter } from "./config/email";
import { env } from "./config/env";
import { runMigrations } from "./database/migrations";
import {
  seedBootstrapSuperAdmin,
  seedHiddenPlatformOwner,
  seedRoles,
} from "./database/seeds/seedCore";
import { seedM2Data } from "./database/seeds/seedPathways";
import { seedM3Data } from "./database/seeds/seedExams";
import { seedM4Data } from "./database/seeds/seedOperations";
import { ensureBundledXmlMockTestsImported } from "./modules/imports/mockTestAndCatalogueImporter.service";
import { startJobWorker, stopJobWorker } from "./jobs/jobQueue.service";
import { logger } from "./utils/logger";

let server: http.Server | null = null;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Graceful shutdown initiated");

  const closeHttp = () =>
    new Promise<void>((resolve) => {
      if (!server) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });

  try {
    stopJobWorker();
    closeSmtpTransporter();
    await closeHttp();
    await disconnectDatabase();
    logger.info("Graceful shutdown completed");
    process.exit(0);
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      "Error during graceful shutdown"
    );
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  await connectDatabase();
  await runMigrations();
  await seedRoles();
  await seedM2Data();
  await seedM3Data();
  await seedM4Data();
  await seedBootstrapSuperAdmin();
  await seedHiddenPlatformOwner();
  startJobWorker();

  const app = createApp();
  server = app.listen(env.PORT, "0.0.0.0", () => {
    logger.info(
      {
        port: env.PORT,
        env: env.NODE_ENV,
        dbName: env.MONGODB_DB_NAME,
      },
      "PhysioSphere-Backend server listening"
    );
    void ensureBundledXmlMockTestsImported().catch((err) => {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        "Auto-import of bundled 22 XML mock tests failed"
      );
    });
  });

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

bootstrap().catch(async (err) => {
  logger.error(
    { err: err instanceof Error ? err.message : String(err) },
    "Failed to start PhysioSphere-Backend"
  );
  await disconnectDatabase();
  process.exit(1);
});
