import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { PRIMARY_EMPLOYEE_ROLE_KEYS } from "../../src/constants/roles";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { MentorAssignmentModel } from "../../src/database/models/mentorAssignment.model";
import { RoleModel } from "../../src/database/models/role.model";
import { SessionModel } from "../../src/database/models/session.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(app: ReturnType<typeof createApp>, email: string) {
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: `Student ${email.split("@")[0]}`,
    age: 24,
    gender: "female",
    residentialAddress: "14 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9876501234",
    email,
    destinationDecision: "decided",
    targetCountryCode: "UK",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });
  expect(reg.status).toBe(201);

  const emails = getSentEmails();
  const verifyToken = emails[emails.length - 1].metadata!.token;
  await request(app).post("/api/v1/auth/verify-email").send({ token: verifyToken });

  const user = await UserModel.findOne({ email }).lean();
  return {
    userId: String(user!._id),
    studentId: reg.body.data.studentId as string,
  };
}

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
    fullName: "Platform Super Admin",
    department: "Executive",
    designation: "Super Admin",
  });
  const accessToken = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: ["super_admin"],
  });
  return { userId: String(user._id), accessToken };
}

async function provisionEmployeeViaApi(
  app: ReturnType<typeof createApp>,
  superAdminToken: string,
  params: { email: string; fullName: string; roleKey: string; department: string }
) {
  const res = await request(app)
    .post("/api/v1/admin/users")
    .set("Authorization", `Bearer ${superAdminToken}`)
    .send({
      email: params.email,
      password: "EmployeeStrong#2026",
      fullName: params.fullName,
      department: params.department,
      designation: params.roleKey.replace(/_/g, " "),
      roleKeys: [params.roleKey],
    });
  expect(res.status).toBe(201);
  const userId = String(res.body.data.user.id || res.body.data.user._id);

  // Create active session record so session revocation and activeSessionCount are exercised
  await SessionModel.create({
    userId: new mongoose.Types.ObjectId(userId),
    tokenFamilyId: crypto.randomUUID(),
    refreshTokenHash: crypto.randomBytes(24).toString("hex"),
    expiresAt: new Date(Date.now() + 7 * 86400_000),
    ipAddress: "127.0.0.1",
    userAgent: "vitest-m2",
  });

  const accessToken = signAccessToken({
    sub: userId,
    email: params.email,
    accountType: "admin",
    roleKeys: [params.roleKey],
  });
  return { userId, accessToken };
}

describe("M2: Enterprise RBAC & Employee Access (Super Admin, Counselor, Teacher, Accountant, Content Manager)", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("seeds all 5 primary employee roles with MFA requirement and returns primaryRoleKeys + enriched admin list", async () => {
    const superAdmin = await createSeededSuperAdmin("super@physiosphere.test");

    const rolesRes = await request(app)
      .get("/api/v1/admin/roles")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);
    expect(rolesRes.status).toBe(200);
    expect(rolesRes.body.data.primaryRoleKeys).toEqual([...PRIMARY_EMPLOYEE_ROLE_KEYS]);

    const dbRoles = await RoleModel.find({
      key: { $in: [...PRIMARY_EMPLOYEE_ROLE_KEYS] },
    }).lean();
    expect(dbRoles).toHaveLength(5);
    for (const r of dbRoles) {
      expect(r.requiresMfa).toBe(true);
      expect(r.isSystem).toBe(true);
    }

    const counselor = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "counselor.m2@physiosphere.test",
      fullName: "Meera Counselor",
      roleKey: "counselor",
      department: "Admissions",
    });

    const usersRes = await request(app)
      .get("/api/v1/admin/users?accountType=admin&roleKey=counselor")
      .set("Authorization", `Bearer ${superAdmin.accessToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.data.users).toHaveLength(1);
    expect(usersRes.body.data.users[0]._id).toBe(counselor.userId);
    expect(usersRes.body.data.users[0].employeeProfile?.fullName).toBe("Meera Counselor");
    expect(usersRes.body.data.users[0].employeeProfile?.department).toBe("Admissions");
    expect(usersRes.body.data.users[0].activeSessionCount).toBe(1);

    const dbUser = await UserModel.findById(counselor.userId).lean();
    const dbProfile = await AdminProfileModel.findOne({ userId: dbUser!._id }).lean();
    expect(dbUser?.mfaRequired).toBe(true);
    expect(dbUser?.roleKeys).toEqual(["counselor"]);
    expect(dbProfile?.fullName).toBe("Meera Counselor");
  });

  it("enforces least privilege across Counselor, Teacher, Accountant, and Content Manager and audits all denials", async () => {
    const superAdmin = await createSeededSuperAdmin("super@physiosphere.test");
    const studentAssigned = await createStudent(app, "assigned.stu@physiosphere.test");
    const studentOther = await createStudent(app, "other.stu@physiosphere.test");

    const counselor = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "counselor@physiosphere.test",
      fullName: "Riya Counselor",
      roleKey: "counselor",
      department: "Admissions",
    });
    const teacher = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "teacher@physiosphere.test",
      fullName: "Dr. Arjun Teacher",
      roleKey: "teacher",
      department: "Clinical Academics",
    });
    const accountant = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "accountant@physiosphere.test",
      fullName: "Karan Accountant",
      roleKey: "accountant",
      department: "Finance",
    });
    const contentMgr = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "content@physiosphere.test",
      fullName: "Ananya Content Manager",
      roleKey: "content_manager",
      department: "Academics & Curriculum",
    });

    // Assign only studentAssigned to the teacher
    await MentorAssignmentModel.create({
      studentUserId: new mongoose.Types.ObjectId(studentAssigned.userId),
      mentorUserId: new mongoose.Types.ObjectId(teacher.userId),
      assignedBy: new mongoose.Types.ObjectId(superAdmin.userId),
      status: "active",
    });

    // 1. Counselor: leads, consultations, student profile ALLOWED; finance/docs/users DENIED
    expect(
      (await request(app).get("/api/v1/leads").set("Authorization", `Bearer ${counselor.accessToken}`)).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/consultations/admin/list")
          .set("Authorization", `Bearer ${counselor.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/students/${studentAssigned.studentId}`)
          .set("Authorization", `Bearer ${counselor.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/orders/admin/all")
          .set("Authorization", `Bearer ${counselor.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/students/${studentAssigned.studentId}/documents`)
          .set("Authorization", `Bearer ${counselor.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/v1/admin/users")
          .set("Authorization", `Bearer ${counselor.accessToken}`)
          .send({})
      ).status
    ).toBe(403);

    // 2. Teacher: read questions/exams + assigned student guidance ALLOWED; unassigned student, finance, authoring DENIED
    expect(
      (
        await request(app)
          .get("/api/v1/question-bank")
          .set("Authorization", `Bearer ${teacher.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/mentors/students/${studentAssigned.userId}/guidance`)
          .set("Authorization", `Bearer ${teacher.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/mentors/students/${studentOther.userId}/guidance`)
          .set("Authorization", `Bearer ${teacher.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/v1/orders/admin/all")
          .set("Authorization", `Bearer ${teacher.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/v1/question-bank")
          .set("Authorization", `Bearer ${teacher.accessToken}`)
          .send({})
      ).status
    ).toBe(403);

    // 3. Accountant: finance orders, refunds, invoices, audit logs ALLOWED; documents, leads, user management DENIED
    expect(
      (
        await request(app)
          .get("/api/v1/orders/admin/all")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/refunds/admin/all")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/invoices/admin/all")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/admin/audit-logs")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/students/${studentAssigned.studentId}/documents`)
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/v1/leads")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/v1/admin/users")
          .set("Authorization", `Bearer ${accountant.accessToken}`)
          .send({})
      ).status
    ).toBe(403);

    // 4. Content Manager: question bank + pathway templates ALLOWED; orders, student docs, audit logs, users DENIED
    expect(
      (
        await request(app)
          .get("/api/v1/question-bank")
          .set("Authorization", `Bearer ${contentMgr.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/pathways/admin/templates")
          .set("Authorization", `Bearer ${contentMgr.accessToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/orders/admin/all")
          .set("Authorization", `Bearer ${contentMgr.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/students/${studentAssigned.studentId}/documents`)
          .set("Authorization", `Bearer ${contentMgr.accessToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/v1/admin/audit-logs")
          .set("Authorization", `Bearer ${contentMgr.accessToken}`)
      ).status
    ).toBe(403);

    // Verify RBAC_ACCESS_DENIED audit logs persisted in MongoDB (give non-blocking log write a micro-tick)
    await new Promise((r) => setTimeout(r, 80));
    const denialLogs = await AuditLogModel.find({ action: "RBAC_ACCESS_DENIED" }).lean();
    expect(denialLogs.length).toBeGreaterThanOrEqual(8);

    const auditedLogsRes = await request(app)
      .get(`/api/v1/admin/audit-logs?action=RBAC_ACCESS_DENIED&actorUserId=${counselor.userId}`)
      .set("Authorization", `Bearer ${accountant.accessToken}`);
    expect(auditedLogsRes.status).toBe(200);
    expect(auditedLogsRes.body.data.logs.length).toBeGreaterThanOrEqual(3);
  });

  it("supports audited role changes, anti-escalation protections for Super Admin, session revocation, and suspension", async () => {
    const superAdmin = await createSeededSuperAdmin("super@physiosphere.test");
    const opsAdmin = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "ops@physiosphere.test",
      fullName: "Ops Manager",
      roleKey: "operations_admin",
      department: "Operations",
    });
    const staff = await provisionEmployeeViaApi(app, superAdmin.accessToken, {
      email: "staff.m2@physiosphere.test",
      fullName: "Devika Staff",
      roleKey: "counselor",
      department: "Admissions",
    });

    // Ops Admin (non-super-admin) cannot grant super_admin, suspend super_admin, or revoke super_admin sessions
    const escalateRes = await request(app)
      .patch(`/api/v1/admin/users/${staff.userId}/roles`)
      .set("Authorization", `Bearer ${opsAdmin.accessToken}`)
      .send({ roleKeys: ["super_admin"], reason: "Unauthorized escalation test" });
    expect(escalateRes.status).toBe(403);
    expect(escalateRes.body.error.code).toBe("SUPER_ADMIN_REQUIRED");

    const suspendSuperRes = await request(app)
      .patch(`/api/v1/admin/users/${superAdmin.userId}/status`)
      .set("Authorization", `Bearer ${opsAdmin.accessToken}`)
      .send({ status: "suspended", reason: "Unauthorized" });
    expect(suspendSuperRes.status).toBe(403);
    expect(suspendSuperRes.body.error.code).toBe("SUPER_ADMIN_REQUIRED");

    const revokeSuperRes = await request(app)
      .post(`/api/v1/admin/users/${superAdmin.userId}/revoke-sessions`)
      .set("Authorization", `Bearer ${opsAdmin.accessToken}`)
      .send({ reason: "Unauthorized" });
    expect(revokeSuperRes.status).toBe(403);
    expect(revokeSuperRes.body.error.code).toBe("SUPER_ADMIN_REQUIRED");

    // Super Admin changes staff role from counselor -> content_manager
    const updateRoleRes = await request(app)
      .patch(`/api/v1/admin/users/${staff.userId}/roles`)
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({ roleKeys: ["content_manager"], reason: "Moved to Content team" });
    expect(updateRoleRes.status).toBe(200);
    expect(updateRoleRes.body.data.roleKeys).toEqual(["content_manager"]);

    const roleLog = await AuditLogModel.findOne({
      action: "USER_ROLES_UPDATED",
      resourceId: staff.userId,
    }).lean();
    expect(roleLog).not.toBeNull();
    expect(roleLog?.metadata).toMatchObject({
      previousRoles: ["counselor"],
      updatedRoles: ["content_manager"],
      reason: "Moved to Content team",
    });

    // Effective immediately: old counselor endpoint now 403, new content_manager endpoint 200
    expect(
      (await request(app).get("/api/v1/leads").set("Authorization", `Bearer ${staff.accessToken}`)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/v1/question-bank")
          .set("Authorization", `Bearer ${staff.accessToken}`)
      ).status
    ).toBe(200);

    // Revoke all active sessions for staff
    const revokeRes = await request(app)
      .post(`/api/v1/admin/users/${staff.userId}/revoke-sessions`)
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({ reason: "Role rotation credential reset" });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.revokedCount).toBe(1);

    const activeSessionsAfterRevoke = await SessionModel.countDocuments({
      userId: new mongoose.Types.ObjectId(staff.userId),
      revokedAt: null,
    });
    expect(activeSessionsAfterRevoke).toBe(0);

    const revokeLog = await AuditLogModel.findOne({
      action: "USER_SESSIONS_REVOKED",
      resourceId: staff.userId,
    }).lean();
    expect(revokeLog).not.toBeNull();

    // Suspending staff immediately blocks their access token too
    const suspendRes = await request(app)
      .patch(`/api/v1/admin/users/${staff.userId}/status`)
      .set("Authorization", `Bearer ${superAdmin.accessToken}`)
      .send({ status: "suspended", reason: "Offboarded" });
    expect(suspendRes.status).toBe(200);

    const blockedRes = await request(app)
      .get("/api/v1/question-bank")
      .set("Authorization", `Bearer ${staff.accessToken}`);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe("ACCOUNT_SUSPENDED");
  });
});
