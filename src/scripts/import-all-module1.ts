import "dotenv/config";
import path from "path";
import mongoose from "mongoose";
import { env } from "../config/env";
import { importXmlMockTestDirectory } from "../modules/imports/mockTestAndCatalogueImporter.service";

async function run() {
  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required.");
  }
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME });
  const dir = path.resolve(process.cwd(), "imports/mock-tests-xml");
  const batch = await importXmlMockTestDirectory({ directoryPath: dir });
  console.log(
    JSON.stringify(
      {
        batchCode: batch.batchCode,
        status: batch.status,
        summary: batch.summary,
        fileCount: batch.fileLogs.length,
      },
      null,
      2
    )
  );
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
