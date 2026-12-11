import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function registerAndVerifyStudent(
  app: ReturnType<typeof createApp>,
  email: string
) {
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: "Student User",
    age: 23,
    gender: "female",
    residentialAddress: "12 Residency Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9988776655",
    email,
    destinationDecision: "decided",
    targetCountryCode: "UK",
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });

  const emails = getSentEmails();
  const verifyToken = emails[emails.length - 1].metadata!.token;
  await request(app).post("/api/v1/auth/verify-email").send({ token: verifyToken });

  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });

  return {
    studentId: reg.body.data.studentId as string,
    accessToken: login.body.data.accessToken as string,
  };
}

async function createAdminWithRole(email: string, roleKey: string) {
  const passwordHash = await hashPassword("AdminStrong#2026");
  const user = await UserModel.create({
    email,
    passwordHash,
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    fullName: `${roleKey} User`,
    department: "Operations",
    designation: roleKey,
  });

  const accessToken = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });

  return { userId: String(user._id), accessToken };
}

describe("RBAC, Student Data Isolation & NoSQL Injection Protection", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("isolates Student A from Student B profile and document endpoints and blocks Student from Admin routes", async () => {
    const studentA = await registerAndVerifyStudent(app, "student.a@example.com");
    const studentB = await registerAndVerifyStudent(app, "student.b@example.com");

    // Own profile works
    const ownProfile = await request(app)
      .get(`/api/v1/students/${studentA.studentId}`)
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(ownProfile.status).toBe(200);
    expect(ownProfile.body.data.profile.studentId).toBe(studentA.studentId);

    // Cross-student access is denied
    const otherProfile = await request(app)
      .get(`/api/v1/students/${studentB.studentId}`)
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(otherProfile.status).toBe(403);
    expect(otherProfile.body.error.code).toBe("STUDENT_ISOLATION_DENIED");

    const otherDocs = await request(app)
      .get(`/api/v1/students/${studentB.studentId}/documents`)
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(otherDocs.status).toBe(403);

    // Student cannot access admin routes
    const adminRoles = await request(app)
      .get("/api/v1/admin/roles")
      .set("Authorization", `Bearer ${studentA.accessToken}`);
    expect(adminRoles.status).toBe(403);
  });

  it("prevents Finance Manager from accessing confidential student documents and Question Author from publishing questions", async () => {
    const student = await registerAndVerifyStudent(app, "target.student@example.com");
    const finance = await createAdminWithRole("finance@physiosphere.in", "finance_manager");
    const author = await createAdminWithRole("author@physiosphere.in", "question_author");
    const examMgr = await createAdminWithRole("exams@physiosphere.in", "examination_manager");

    // Finance Manager denied confidential student documents
    const financeDocs = await request(app)
      .get(`/api/v1/students/${student.studentId}/documents`)
      .set("Authorization", `Bearer ${finance.accessToken}`);
    expect(financeDocs.status).toBe(403);
    expect(financeDocs.body.error.code).toBe("INSUFFICIENT_PERMISSIONS");

    // Question Author denied publish endpoint
    const authorPublish = await request(app)
      .post("/api/v1/admin/questions/publish")
      .set("Authorization", `Bearer ${author.accessToken}`)
      .send({});
    expect(authorPublish.status).toBe(403);

    // Examination Manager allowed publish endpoint
    const examPublish = await request(app)
      .post("/api/v1/admin/questions/publish")
      .set("Authorization", `Bearer ${examMgr.accessToken}`)
      .send({});
    expect(examPublish.status).toBe(200);
  });

  it("sanitizes and rejects NoSQL operator injection attempts cleanly", async () => {
    const injectionLogin = await request(app).post("/api/v1/auth/login").send({
      email: { $ne: "" },
      password: { $gt: "" },
    });

    expect(injectionLogin.status).toBe(422);
    expect(injectionLogin.body.error.code).toBe("VALIDATION_ERROR");
  });
});
