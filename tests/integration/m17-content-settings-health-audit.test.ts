import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Module 17 — Website Content CMS, System Settings, Live Health & Immutable Audit Logs", () => {
  const app = createApp();
  let superAdminToken = "";
  let accountantToken = "";
  let studentToken = "";

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
    await seedM4Data();

    const adminPass = await hashPassword("Admin#Strong2026");
    const superAdmin = await UserModel.create({
      email: "super.m17@physiosphere.in",
      passwordHash: adminPass,
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: superAdmin._id,
      fullName: "Super Admin M17",
      department: "Platform",
      designation: "CTO",
    });

    const accountant = await UserModel.create({
      email: "finance.m17@physiosphere.in",
      passwordHash: adminPass,
      accountType: "admin",
      roleKeys: ["accountant"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: accountant._id,
      fullName: "Accountant M17",
      department: "Finance",
      designation: "Accountant",
    });

    const student = await UserModel.create({
      email: "student.m17@physiosphere.in",
      passwordHash: adminPass,
      accountType: "student",
      roleKeys: [],
      emailVerified: true,
      status: "active",
    });

    superAdminToken = signAccessToken({
      sub: String(superAdmin._id),
      email: superAdmin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
    accountantToken = signAccessToken({
      sub: String(accountant._id),
      email: accountant.email,
      accountType: "admin",
      roleKeys: ["accountant"],
    });
    studentToken = signAccessToken({
      sub: String(student._id),
      email: student.email,
      accountType: "student",
      roleKeys: [],
    });
  });

  it("manages Website Content lifecycle (draft -> publish -> public feed -> unpublish) with RBAC enforcement", async () => {
    // Reject student & unauthorised accountant
    const studentDenied = await request(app)
      .get("/api/v1/content")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(studentDenied.status).toBe(403);

    const accountantDenied = await request(app)
      .post("/api/v1/content")
      .set("Authorization", `Bearer ${accountantToken}`)
      .send({
        contentType: "banner",
        title: "Unauthorized Promo",
        summary: "Should fail",
        body: "Should fail",
      });
    expect(accountantDenied.status).toBe(403);

    // Super Admin creates draft announcement
    const createRes = await request(app)
      .post("/api/v1/content")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        contentType: "announcement",
        title: "NPTE Cohort Registration Window",
        category: "Licensing Guides",
        summary: "Registration opens for September NPTE practice cohort.",
        body: "Detailed cohort timeline and syllabus coverage.",
        badgeText: "New Cohort",
        ctaLabel: "View USA Prep",
        ctaHref: "/npte-exam-preparation/",
        targetCountries: ["US"],
        status: "draft",
      });
    expect(createRes.status).toBe(201);
    const createdId = createRes.body.data.item._id;

    // Draft must NOT appear in public feed
    const publicDraftRes = await request(app).get("/api/v1/public/content?country=US");
    expect(publicDraftRes.status).toBe(200);
    expect(publicDraftRes.body.data.items).toHaveLength(0);

    // Publish and confirm visibility on public feed
    const pubRes = await request(app)
      .post(`/api/v1/content/${createdId}/publish`)
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.item.status).toBe("published");

    const publicLiveRes = await request(app).get("/api/v1/public/content?country=US");
    expect(publicLiveRes.status).toBe(200);
    expect(publicLiveRes.body.data.items).toHaveLength(1);
    expect(publicLiveRes.body.data.items[0].slug).toBe("npte-cohort-registration-window");

    // Country isolation on public feed
    const caPublicRes = await request(app).get("/api/v1/public/content?country=CA");
    expect(caPublicRes.body.data.items).toHaveLength(0);

    // Unpublish removes it immediately from public feed
    const unpubRes = await request(app)
      .post(`/api/v1/content/${createdId}/unpublish`)
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(unpubRes.status).toBe(200);

    const publicAfterUnpub = await request(app).get("/api/v1/public/content?country=US");
    expect(publicAfterUnpub.body.data.items).toHaveLength(0);
  });

  it("saves structured JSON system settings cleanly, blocks secret keys, and reports non-secret integration diagnostics & live health", async () => {
    const rejectSecret = await request(app)
      .put("/api/v1/settings/razorpay.webhook_secret")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ value: "should_block" });
    expect(rejectSecret.status).toBe(400);

    const updateProfile = await request(app)
      .put("/api/v1/settings/company.profile")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        value: {
          legalName: "PhysioSphere Global Education LLP",
          supportEmail: "support@physiosphere.in",
          website: "https://www.physiosphere.in",
        },
        description: "Company branding and invoice issuer profile",
      });
    expect(updateProfile.status).toBe(200);
    expect(updateProfile.body.data.setting.value.legalName).toBe(
      "PhysioSphere Global Education LLP"
    );

    const diagRes = await request(app)
      .get("/api/v1/settings/integrations-summary")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(diagRes.status).toBe(200);
    expect(diagRes.body.data).toHaveProperty("razorpay.configured");
    expect(diagRes.body.data).toHaveProperty("googleCalendar.configured");
    expect(diagRes.body.data).toHaveProperty("whatsapp.configured");
    expect(JSON.stringify(diagRes.body.data)).not.toContain("RAZORPAY_KEY_SECRET");

    const healthRes = await request(app)
      .get("/api/v1/admin/system-health")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.database.connected).toBe(true);
    expect(typeof healthRes.body.data.database.latencyMs).toBe("number");
    expect(typeof healthRes.body.data.api.memoryRssMb).toBe("number");
    expect(healthRes.body.data).toHaveProperty("googleCalendar.connectedFacultyCount");
    expect(healthRes.body.data).toHaveProperty("whatsapp.configured");
    expect(Array.isArray(healthRes.body.data.recentErrors)).toBe(true);
  });

  it("enforces audit log immutability and supports filtered search + formula-safe CSV export", async () => {
    await request(app)
      .put("/api/v1/settings/exam_security.max_warnings_before_flag")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ value: 5, description: "Security warning threshold" });

    // Attempt direct Mongoose tamper / deletion -> must throw
    await expect(
      AuditLogModel.updateMany({}, { $set: { action: "TAMPERED" } })
    ).rejects.toThrow(/append-only/i);
    await expect(AuditLogModel.deleteMany({})).rejects.toThrow(/append-only/i);

    const listRes = await request(app)
      .get("/api/v1/admin/audit-logs?search=SYSTEM_SETTING_UPDATED")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.logs.length).toBeGreaterThanOrEqual(1);
    expect(listRes.body.data.logs[0].actorEmail).toBe("super.m17@physiosphere.in");

    const csvRes = await request(app)
      .get("/api/v1/admin/audit-logs/export?action=SYSTEM_SETTING_UPDATED")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("SYSTEM_SETTING_UPDATED");
    expect(csvRes.text).toContain("super.m17@physiosphere.in");
  });
});
