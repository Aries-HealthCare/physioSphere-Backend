import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { RoleModel } from "../../src/database/models/role.model";
import { SessionModel } from "../../src/database/models/session.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createSeededSuperAdmin(email: string) {
  const user = await UserModel.create({
    email,
    passwordHash: await hashPassword("SuperAdminStrong#2026"),
    accountType: "admin",
    roleKeys: ["super_admin"],
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    employeeCode: "EMP-SA-01",
    fullName: "Platform Super Admin",
    department: "Executive",
    designation: "Super Admin",
    assignedCountryCodes: [],
    isActive: true,
  });
  const accessToken = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: ["super_admin"],
  });
  return { userId: String(user._id), accessToken };
}

async function provisionStaff(
  app: ReturnType<typeof createApp>,
  superAdminToken: string,
  params: {
    email: string;
    fullName: string;
    roleKey: string;
    department: string;
    employeeCode: string;
    assignedCountryCodes?: string[];
  }
) {
  const res = await request(app)
    .post("/api/v1/admin/users")
    .set("Authorization", `Bearer ${superAdminToken}`)
    .send({
      email: params.email,
      password: "EmployeeStrong#2026",
      fullName: params.fullName,
      employeeCode: params.employeeCode,
      department: params.department,
      designation: params.roleKey.replace(/_/g, " "),
      roleKeys: [params.roleKey],
      assignedCountryCodes: params.assignedCountryCodes ?? [],
    });
  expect(res.status).toBe(201);
  const userId = String(res.body.data.user.id || res.body.data.user._id);

  await SessionModel.create({
    userId: new mongoose.Types.ObjectId(userId),
    tokenFamilyId: crypto.randomUUID(),
    refreshTokenHash: crypto.randomBytes(24).toString("hex"),
    expiresAt: new Date(Date.now() + 7 * 86400_000),
    ipAddress: "127.0.0.1",
    userAgent: "vitest-m3",
  });

  const accessToken = signAccessToken({
    sub: userId,
    email: params.email,
    accountType: "admin",
    roleKeys: [params.roleKey],
  });
  return { userId, accessToken };
}

describe("Module 03 — Dynamic RBAC, Custom Roles & Role-Specific Employee Workspaces", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
  });

  it("seeds all 17 Section 03.2 predefined roles and returns permissionCatalog from GET /admin/roles", async () => {
    const superAdmin = await createSeededSuperAdmin("superadmin.roles@physiosphere.in");

    const rolesRes = await request(app)
      .get("/api/v1/admin/roles")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);

    expect(rolesRes.status).toBe(200);
    const roleKeys = (rolesRes.body.data.roles as { key: string }[]).map((r) => r.key);

    for (const expectedKey of [
      "super_admin",
      "administrator",
      "admission_manager",
      "counselor",
      "sales_executive",
      "sales_manager",
      "professor",
      "teacher",
      "mentor",
      "documentation_executive",
      "examination_manager",
      "clinical_reviewer",
      "finance_manager",
      "accountant",
      "support_executive",
      "content_manager",
      "compliance_manager",
    ]) {
      expect(roleKeys).toContain(expectedKey);
    }

    expect(Array.isArray(rolesRes.body.data.permissionCatalog)).toBe(true);
    expect(rolesRes.body.data.permissionCatalog.length).toBeGreaterThanOrEqual(6);
  });

  it("builds distinct, isolated workspaces and navigation for all 8 role archetypes and blocks unauthorised API calls with 403", async () => {
    const superAdmin = await createSeededSuperAdmin("superadmin.ws@physiosphere.in");

    const staffRoles = [
      { key: "professor", email: "prof.m3@physiosphere.in", code: "EMP-P1", expectedType: "professor", deniedUrl: "/api/v1/settings" },
      { key: "mentor", email: "mentor.m3@physiosphere.in", code: "EMP-M1", expectedType: "mentor", deniedUrl: "/api/v1/admin/users" },
      { key: "counselor", email: "counselor.m3@physiosphere.in", code: "EMP-C1", expectedType: "counsellor", deniedUrl: "/api/v1/orders/admin/all" },
      { key: "finance_manager", email: "finance.m3@physiosphere.in", code: "EMP-F1", expectedType: "finance", deniedUrl: "/api/v1/admin/roles" },
      { key: "examination_manager", email: "exam.m3@physiosphere.in", code: "EMP-E1", expectedType: "examination", deniedUrl: "/api/v1/orders/admin/all" },
      { key: "documentation_executive", email: "docs.m3@physiosphere.in", code: "EMP-D1", expectedType: "documentation", deniedUrl: "/api/v1/admin/users" },
      { key: "support_executive", email: "support.m3@physiosphere.in", code: "EMP-S1", expectedType: "support", deniedUrl: "/api/v1/orders/admin/all" },
    ];

    const saWs = await request(app)
      .get("/api/v1/admin/me/workspace")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);
    expect(saWs.status).toBe(200);
    expect(saWs.body.data.workspaceType).toBe("super_admin");
    expect(saWs.body.data.allowedPaths).toContain("/admin/settings/");
    expect(saWs.body.data.allowedPaths).toContain("/admin/roles/");

    for (const s of staffRoles) {
      const staff = await provisionStaff(app, superAdmin.accessToken, {
        email: s.email,
        fullName: `Staff ${s.key}`,
        roleKey: s.key,
        department: "Operations",
        employeeCode: s.code,
        assignedCountryCodes: ["CA"],
      });

      const wsRes = await request(app)
        .get("/api/v1/admin/me/workspace")
        .set("Authorization", `Bearer ${staff.accessToken}`);

      expect(wsRes.status).toBe(200);
      expect(wsRes.body.data.workspaceType).toBe(s.expectedType);
      expect(wsRes.body.data.allowedPaths).not.toContain("/admin/settings/");
      expect(wsRes.body.data.allowedPaths).not.toContain("/admin/roles/");
      expect(wsRes.body.data.allowedPaths).not.toContain("/admin/admin-management/");

      // Direct API enforcement check (HTTP 403)
      const forbiddenRes = await request(app)
        .get(s.deniedUrl)
        .set("Authorization", `Bearer ${staff.accessToken}`);
      expect(forbiddenRes.status).toBe(403);
    }
  });

  it("supports creating custom roles and applying permission changes immediately to existing sessions", async () => {
    const superAdmin = await createSeededSuperAdmin("superadmin.custom@physiosphere.in");

    // 1. Super Admin creates a custom role
    const createRoleRes = await request(app)
      .post("/api/v1/admin/roles")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({
        key: "australia_advisor",
        name: "Australia Senior Advisor",
        description: "Custom scoped role for Australian pathway advising.",
        requiresMfa: true,
        permissions: ["students:read", "analytics:read"],
      });
    expect(createRoleRes.status).toBe(201);
    expect(createRoleRes.body.data.role.isSystem).toBe(false);

    // 2. Provision employee under the custom role
    const advisor = await provisionStaff(app, superAdmin.accessToken, {
      email: "au.advisor@physiosphere.in",
      fullName: "Nikhil AU Advisor",
      roleKey: "australia_advisor",
      department: "ANZ Advisory",
      employeeCode: "EMP-AU-01",
      assignedCountryCodes: ["AU"],
    });

    // Initially has custom workspace with students/analytics, but NO leads:read
    const wsBefore = await request(app)
      .get("/api/v1/admin/me/workspace")
      .set("Authorization", `Bearer ${advisor.accessToken}`);
    expect(wsBefore.status).toBe(200);
    expect(wsBefore.body.data.workspaceType).toBe("custom");
    expect(wsBefore.body.data.allowedPaths).toContain("/admin/students/");
    expect(wsBefore.body.data.allowedPaths).not.toContain("/admin/leads/");

    // 3. Super Admin grants leads:read live via PATCH /admin/roles/:key
    const patchRes = await request(app)
      .patch("/api/v1/admin/roles/australia_advisor")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({
        permissions: ["students:read", "analytics:read", "leads:read"],
      });
    expect(patchRes.status).toBe(200);

    // 4. Existing session token reflects updated navigation immediately without re-login
    const wsAfter = await request(app)
      .get("/api/v1/admin/me/workspace")
      .set("Authorization", `Bearer ${advisor.accessToken}`);
    expect(wsAfter.status).toBe(200);
    expect(wsAfter.body.data.permissions).toContain("leads:read");
    expect(wsAfter.body.data.allowedPaths).toContain("/admin/leads/");

    const dbRole = await RoleModel.findOne({ key: "australia_advisor" }).lean();
    expect(dbRole?.permissions).toContain("leads:read");
  });
});
