import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { env } from "../../src/config/env";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedHiddenPlatformOwner, seedRoles } from "../../src/database/seeds/seedCore";
import { seedM4Data } from "../../src/database/seeds/seedOperations";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Hidden Platform Owner (Akshay Patel <ariesxpert@gmail.com>) Above Super Admin", () => {
  const app = createApp();
  let visibleSuperAdminToken = "";
  let studentUserId = "";
  let studentToken = "";
  let hiddenOwnerId = "";
  let hiddenOwnerToken = "";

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

    const prevEmail = env.HIDDEN_OWNER_EMAIL;
    const prevName = env.HIDDEN_OWNER_NAME;
    const prevPass = env.HIDDEN_OWNER_PASSWORD;
    env.HIDDEN_OWNER_EMAIL = "ariesxpert@gmail.com";
    env.HIDDEN_OWNER_NAME = "Akshay Patel";
    env.HIDDEN_OWNER_PASSWORD = "OwnerSecret#Strong2026";
    await seedHiddenPlatformOwner();
    env.HIDDEN_OWNER_EMAIL = prevEmail;
    env.HIDDEN_OWNER_NAME = prevName;
    env.HIDDEN_OWNER_PASSWORD = prevPass;

    const ownerUser = await UserModel.findOne({ email: "ariesxpert@gmail.com" }).lean();
    expect(ownerUser).toBeDefined();
    expect(ownerUser!.isHiddenOwner).toBe(true);
    hiddenOwnerId = String(ownerUser!._id);
    hiddenOwnerToken = signAccessToken({
      sub: hiddenOwnerId,
      email: ownerUser!.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const passHash = await hashPassword("SuperAdmin#2026");
    const visibleSuper = await UserModel.create({
      email: "khyati.super@physiosphere.in",
      passwordHash: passHash,
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: visibleSuper._id,
      fullName: "Dr. Khyati M. Shah",
      department: "Executive",
      designation: "Founder & Super Administrator",
      assignedCountryCodes: ["CA", "AU", "UK", "US", "IE", "AE"],
      isActive: true,
    });
    visibleSuperAdminToken = signAccessToken({
      sub: String(visibleSuper._id),
      email: visibleSuper.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });

    const mentorUser = await UserModel.create({
      email: "mentor.visible@physiosphere.in",
      passwordHash: passHash,
      accountType: "admin",
      roleKeys: ["mentor"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({
      userId: mentorUser._id,
      fullName: "Visible Mentor",
      department: "Mentorship",
      designation: "Senior Mentor",
      assignedCountryCodes: ["CA"],
      isActive: true,
    });

    const stuUser = await UserModel.create({
      email: "stu.hidden.test@example.com",
      passwordHash: passHash,
      accountType: "student",
      roleKeys: [],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: stuUser._id,
      studentId: "PS-2026-9901",
      qrVerificationCode: "QR-HIDDEN-TEST-9901",
      fullName: "Test Candidate",
      age: 25,
      gender: "female",
      residentialAddress: "10 MG Road, Pune",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9811122233",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
      targetExamCode: "CPTE_WRITTEN",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });
    studentUserId = String(stuUser._id);
    studentToken = signAccessToken({
      sub: studentUserId,
      email: stuUser.email,
      accountType: "student",
      roleKeys: [],
    });
  });

  it("completely hides Akshay Patel (ariesxpert@gmail.com) from admin rosters, mentors, appointments, reports, and audit logs while blocking regular Super Admin edits", async () => {
    // 1. Admin Management Users list (/admin/users) hides hidden owner even from Super Admin
    const usersRes = await request(app)
      .get("/api/v1/admin/users?accountType=admin")
      .set("Authorization", `Bearer ${visibleSuperAdminToken}`);
    expect(usersRes.status).toBe(200);
    const dumpedUsers = JSON.stringify(usersRes.body.data.users);
    expect(dumpedUsers).not.toContain("ariesxpert@gmail.com");
    expect(dumpedUsers).not.toContain("Akshay Patel");
    expect(dumpedUsers).toContain("khyati.super@physiosphere.in");

    // 2. Mentors, Available Specialists, Teaching Reports all exclude hidden owner
    const [mentorsRes, availRes, teachRes] = await Promise.all([
      request(app).get("/api/v1/mentors").set("Authorization", `Bearer ${visibleSuperAdminToken}`),
      request(app).get("/api/v1/mentors/available").set("Authorization", `Bearer ${studentToken}`),
      request(app)
        .get("/api/v1/mentors/reports")
        .set("Authorization", `Bearer ${visibleSuperAdminToken}`),
    ]);
    expect(mentorsRes.status).toBe(200);
    expect(availRes.status).toBe(200);
    expect(teachRes.status).toBe(200);
    for (const r of [mentorsRes, availRes, teachRes]) {
      const text = JSON.stringify(r.body.data);
      expect(text).not.toContain("ariesxpert@gmail.com");
      expect(text).not.toContain("Akshay Patel");
    }

    // 3. Cannot assign hidden owner as mentor or book appointment with hidden owner
    const assignDenied = await request(app)
      .post("/api/v1/mentors/assignments")
      .set("Authorization", `Bearer ${visibleSuperAdminToken}`)
      .send({ studentUserId, mentorUserId: hiddenOwnerId, assignmentRole: "clinical_mentor" });
    expect(assignDenied.status).toBe(404);

    const apptDenied = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        hostUserId: hiddenOwnerId,
        topic: "Attempt to book hidden owner",
        scheduledFor: new Date(Date.now() + 86400_000).toISOString(),
        durationMinutes: 30,
      });
    expect(apptDenied.status).toBe(404);

    // 4. Reports & Analytics employee/faculty list excludes hidden owner
    const repRes = await request(app)
      .get("/api/v1/reports/enterprise")
      .set("Authorization", `Bearer ${visibleSuperAdminToken}`);
    expect(repRes.status).toBe(200);
    expect(JSON.stringify(repRes.body.data)).not.toContain("ariesxpert@gmail.com");
    expect(JSON.stringify(repRes.body.data)).not.toContain("Akshay Patel");

    // 5. Regular Super Admin cannot suspend, edit profile, demote roles, or revoke sessions of hidden owner
    const [suspRes, roleRes, profRes, revRes] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/users/${hiddenOwnerId}/status`)
        .set("Authorization", `Bearer ${visibleSuperAdminToken}`)
        .send({ status: "suspended", reason: "Try suspending owner" }),
      request(app)
        .patch(`/api/v1/admin/users/${hiddenOwnerId}/roles`)
        .set("Authorization", `Bearer ${visibleSuperAdminToken}`)
        .send({ roleKeys: ["support_executive"], reason: "Try demoting owner" }),
      request(app)
        .patch(`/api/v1/admin/users/${hiddenOwnerId}/profile`)
        .set("Authorization", `Bearer ${visibleSuperAdminToken}`)
        .send({ fullName: "Modified Name" }),
      request(app)
        .post(`/api/v1/admin/users/${hiddenOwnerId}/revoke-sessions`)
        .set("Authorization", `Bearer ${visibleSuperAdminToken}`)
        .send({ reason: "Try revoking owner" }),
    ]);
    expect(suspRes.status).toBe(404);
    expect(roleRes.status).toBe(404);
    expect(profRes.status).toBe(404);
    expect(revRes.status).toBe(404);

    // 6. Hidden owner audit events stay hidden from regular Super Admin but visible to Akshay himself
    await AuditLogModel.create({
      actorUserId: hiddenOwnerId,
      actorAccountType: "admin",
      action: "OWNER_SPECTATE_ACTION",
      resourceType: "dashboard",
      resourceId: "overview",
    });

    const regularAuditRes = await request(app)
      .get("/api/v1/admin/audit-logs")
      .set("Authorization", `Bearer ${visibleSuperAdminToken}`);
    expect(regularAuditRes.status).toBe(200);
    expect(JSON.stringify(regularAuditRes.body.data.logs)).not.toContain("OWNER_SPECTATE_ACTION");
    expect(JSON.stringify(regularAuditRes.body.data.logs)).not.toContain("ariesxpert@gmail.com");

    const ownerAuditRes = await request(app)
      .get("/api/v1/admin/audit-logs")
      .set("Authorization", `Bearer ${hiddenOwnerToken}`);
    expect(ownerAuditRes.status).toBe(200);
    expect(JSON.stringify(ownerAuditRes.body.data.logs)).toContain("OWNER_SPECTATE_ACTION");

    // 7. Hidden owner gets full Super Admin executive oversight workspace & business dashboards
    const [wsRes, dashRes] = await Promise.all([
      request(app)
        .get("/api/v1/admin/me/workspace")
        .set("Authorization", `Bearer ${hiddenOwnerToken}`),
      request(app)
        .get("/api/v1/dashboard/overview")
        .set("Authorization", `Bearer ${hiddenOwnerToken}`),
    ]);
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.data.workspaceType).toBe("super_admin");
    expect(dashRes.status).toBe(200);
  });
});
