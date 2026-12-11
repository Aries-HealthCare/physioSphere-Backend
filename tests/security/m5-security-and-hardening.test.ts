import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { env } from "../../src/config/env";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("M5: Security Hardening, CORS, OpenAPI & Concurrent ID Allocation", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("blocks NoSQL operator injection, rejects unauthorized CORS origins, hides powered-by, and exposes clean health & OpenAPI endpoints", async () => {
    // 1. NoSQL operator injection in login payload must fail validation cleanly
    const injRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: { $ne: "" }, password: { $gt: "" } });
    expect([400, 422]).toContain(injRes.status);
    expect(injRes.body.success).toBe(false);

    // 2. Unauthorized CORS origin is rejected with 403 and no ACAO header
    const evilCors = await request(app)
      .get("/health/live")
      .set("Origin", "https://malicious-site.example");
    expect(evilCors.status).toBe(403);
    expect(evilCors.body.error.code).toBe("CORS_ORIGIN_DENIED");
    expect(evilCors.headers["access-control-allow-origin"]).toBeUndefined();
    expect(evilCors.headers["x-powered-by"]).toBeUndefined();
    expect(evilCors.headers["x-content-type-options"]).toBe("nosniff");

    // 3. Allowed configured origin receives exact origin + credentials header
    const allowedOrigin = env.corsAllowedOriginsList[0] || "http://localhost:3000";
    const okCors = await request(app)
      .get("/health/live")
      .set("Origin", allowedOrigin);
    expect(okCors.headers["access-control-allow-origin"]).toBe(allowedOrigin);
    expect(okCors.headers["access-control-allow-credentials"]).toBe("true");

    // 4. Health readiness reveals only status without secrets
    const readyRes = await request(app).get("/health/ready");
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.database).toBe("connected");
    expect(JSON.stringify(readyRes.body)).not.toMatch(/mongodb\+srv|JWT_|RAZORPAY_|SECRET/i);

    // 5. OpenAPI JSON covers M1–M4 API domains
    const docsRes = await request(app).get("/api/docs.json");
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe("3.1.0");
    expect(docsRes.body.paths["/api/v1/auth/register"]).toBeDefined();
    expect(docsRes.body.paths["/api/v1/payments/webhook/razorpay"]).toBeDefined();
    expect(docsRes.body.paths["/api/v1/exam-attempts/start"]).toBeDefined();
    expect(docsRes.body.paths["/api/v1/dashboard/revenue-command-centre"]).toBeDefined();
    expect(docsRes.body.paths["/api/v1/settings/jobs"]).toBeDefined();
  });

  it("allocates strictly unique atomic Student IDs across 8 concurrent registrations", async () => {
    const registrations = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        request(app)
          .post("/api/v1/auth/register")
          .send({
            fullName: `Concurrent Candidate ${idx + 1}`,
            age: 25,
            gender: "female",
            residentialAddress: "12 MG Road, Pune",
            residentialCountry: "India",
            phoneCountryCode: "+91",
            phoneNumber: `980000010${idx}`,
            email: `concurrent-${idx}@example.com`,
            destinationDecision: "not_decided",
            password: "StrongPassword#2026",
            confirmPassword: "StrongPassword#2026",
            termsAccepted: true,
            privacyAccepted: true,
          })
      )
    );

    const ids = new Set<string>();
    for (const res of registrations) {
      expect(res.status).toBe(201);
      ids.add(res.body.data.studentId);
    }
    expect(ids.size).toBe(8);
  });
});
