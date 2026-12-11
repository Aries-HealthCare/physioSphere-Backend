import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { disconnectDatabase } from "../../src/config/database";
import { startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Health endpoints", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("returns 200 on /health/live and /health/ready when MongoDB is connected without exposing secrets", async () => {
    const live = await request(app).get("/health/live");
    expect(live.status).toBe(200);
    expect(live.body.status).toBe("alive");

    const ready = await request(app).get("/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe("ready");
    expect(ready.body.database).toBe("connected");
    expect(JSON.stringify(ready.body)).not.toContain("mongodb");
  });

  it("returns 503 on /health/ready when database is disconnected", async () => {
    await disconnectDatabase();
    const ready = await request(app).get("/health/ready");
    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe("degraded");
    expect(ready.body.database).toBe("disconnected");
  });
});
