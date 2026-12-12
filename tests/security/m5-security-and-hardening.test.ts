import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app";
import { isAllowedOrigin } from "../../src/config/cors";
import * as emailConfig from "../../src/config/email";
import { env } from "../../src/config/env";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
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

  it("allows scoped PhysioSphere Vercel preview URLs when preview allowlist is configured and rejects unrelated Vercel apps", () => {
    const withPreview = [
      "https://www.physiosphere.in",
      "https://physio-sphere-git-feat-enterprise-platform-ariesxperts-projects.vercel.app",
    ];
    expect(isAllowedOrigin("https://physio-sphere-dtneqpml5-physiosphere.vercel.app", withPreview)).toBe(true);
    expect(isAllowedOrigin("https://physio-sphere-abc123-ariesxperts-projects.vercel.app", withPreview)).toBe(true);
    expect(isAllowedOrigin("https://other-app.vercel.app", withPreview)).toBe(false);
    expect(isAllowedOrigin("https://malicious-site.example", withPreview)).toBe(false);

    const prodOnly = ["https://www.physiosphere.in", "https://physiosphere.in"];
    expect(isAllowedOrigin("https://physio-sphere-dtneqpml5-physiosphere.vercel.app", prodOnly)).toBe(false);
    expect(isAllowedOrigin("https://www.physiosphere.in", prodOnly)).toBe(true);
  });

  it("handles forgot-password success and returns clean 503 EMAIL_DELIVERY_FAILED when email transport fails", async () => {
    const passwordHash = await hashPassword("Aries@7860");
    await UserModel.create({
      email: "resetcheck@example.com",
      accountType: "admin",
      roleKeys: ["super_admin"],
      passwordHash,
      status: "active",
      emailVerified: true,
    });

    const okRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "resetcheck@example.com" });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);

    const spy = vi
      .spyOn(emailConfig, "sendTransactionalEmail")
      .mockRejectedValueOnce(new Error("ETIMEDOUT"));

    const failRes = await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "resetcheck@example.com" });
    spy.mockRestore();

    expect(failRes.status).toBe(503);
    expect(failRes.body.success).toBe(false);
    expect(failRes.body.error.code).toBe("EMAIL_DELIVERY_FAILED");
  });
});
