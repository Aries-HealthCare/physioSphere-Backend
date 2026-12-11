import mongoose from "mongoose";
import {
  checkDatabasePing,
  connectDatabase,
  disconnectDatabase,
  withTransaction,
} from "../config/database";
import { env } from "../config/env";

async function main() {
  try {
    await connectDatabase();
    const pingOk = await checkDatabasePing();
    let transactionsSupported = false;

    try {
      await withTransaction(async (session) => {
        if (session && mongoose.connection.db) {
          await mongoose.connection.db.admin().ping();
          transactionsSupported = true;
        }
      });
    } catch {
      transactionsSupported = false;
    }

    console.log(
      JSON.stringify(
        {
          connected: pingOk,
          dbName: mongoose.connection.name || env.MONGODB_DB_NAME,
          transactionsSupported,
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error(
      JSON.stringify(
        {
          connected: false,
          dbName: env.MONGODB_DB_NAME,
          error: err instanceof Error ? err.message : "Connection failed",
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

void main();
