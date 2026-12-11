import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { BackgroundJobModel } from "../../src/database/models/backgroundJob.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { claimNextJob, enqueueJob, processDueJobs } from "../../src/jobs/jobQueue.service";
import { csvEscape } from "../../src/modules/reports/reports.routes";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(app: ReturnType<typeof createApp>, email: string, marketingConsent: boolean) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: "Operations Test Student",
    age: 27,
    gender: "male",
    residentialAddress: "42 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9900011223",
    email,
    destinationDecision: "not_decided",
    marketingConsent,
    password: "StrongPassword#2026",
    confirmPassword: "StrongPassword#2026",
    termsAccepted: true,
    privacyAccepted: true,
  });
  const emails = getSentEmails();
  await request(app)
    .post("/api/v1/auth/verify-email")
    .send({ token: emails[emails.length - 1].metadata!.token });
  const login = await request(app).post("/api/v1/auth/login").send({
    email,
    password: "StrongPassword#2026",
  });
  return {
    token: login.body.data.accessToken as string,
    userId: login.body.data.user.id as string,
  };
}

async function createAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: `Admin ${roleKey}` });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

describe("M4: Notifications, Support Isolation, CSV Reports & Durable MongoDB Jobs", () => {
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

  it("enforces transactional/marketing notification consent & deduplication and strips internal support notes from students", async () => {
    const student = await createStudent(app, "notify-student@example.com", false);
    const supportAdminToken = await createAdmin("support_executive");

    // Marketing without consent rejected with 400
    const blockedMarketing = await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({
        recipientUserId: student.userId,
        category: "marketing",
        eventType: "promo_offer",
        title: "Seasonal Discount",
        body: "10% off coaching",
      });
    expect(blockedMarketing.status).toBe(400);
    expect(blockedMarketing.body.error.code).toBe("MARKETING_CONSENT_REQUIRED");

    // Transactional with dedupeKey succeeds and deduplicates repeat sends
    const dedupeKey = "doc_approved_101";
    await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({
        recipientUserId: student.userId,
        category: "transactional",
        eventType: "document_review",
        title: "Degree Certificate Approved",
        body: "Verified in your vault.",
        dedupeKey,
      });
    await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({
        recipientUserId: student.userId,
        category: "transactional",
        eventType: "document_review",
        title: "Degree Certificate Approved",
        body: "Verified in your vault.",
        dedupeKey,
      });

    const myNotifRes = await request(app)
      .get("/api/v1/notifications/me")
      .set("Authorization", `Bearer ${student.token}`);
    expect(myNotifRes.status).toBe(200);
    expect(myNotifRes.body.data.notifications).toHaveLength(1);

    // Support Ticket + Internal Reply Isolation
    const ticketRes = await request(app)
      .post("/api/v1/support/tickets")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        category: "examination",
        priority: "high",
        subject: "Question about NPTE diagnostic",
        message: "How do section breaks work?",
      });
    expect(ticketRes.status).toBe(201);
    const ticketId = ticketRes.body.data.ticket._id;

    // Staff adds internal note (isInternal: true) + public reply (isInternal: false)
    await request(app)
      .post(`/api/v1/support/tickets/${ticketId}/reply`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({ body: "INTERNAL: Verify entitlement logs first", isInternal: true });
    await request(app)
      .post(`/api/v1/support/tickets/${ticketId}/reply`)
      .set("Authorization", `Bearer ${supportAdminToken}`)
      .send({
        body: "Section breaks allow a 15-minute optional scheduled pause between blocks.",
        isInternal: false,
      });

    const studentTicketsRes = await request(app)
      .get("/api/v1/support/tickets/me")
      .set("Authorization", `Bearer ${student.token}`);
    expect(studentTicketsRes.status).toBe(200);
    expect(studentTicketsRes.body.data.tickets[0].messages).toHaveLength(2);
    expect(JSON.stringify(studentTicketsRes.body)).not.toContain("Verify entitlement logs first");
  });

  it("handles atomic job leasing, stale lease crash recovery, exponential backoff dead-lettering, entitlement expiration, and CSV formula safety", async () => {
    const student = await createStudent(app, "jobs-student@example.com", false);
    const superAdminToken = await createAdmin("super_admin");

    // Create an expired entitlement and let durable job transition it
    await EntitlementModel.create({
      studentUserId: student.userId,
      studentId: "PS-TEMP-001",
      sourceItemCode: "DHA-MOCK-1",
      entitlementType: "mock_exam",
      examCategory: "DHA",
      totalCredits: 1,
      usedCredits: 0,
      remainingCredits: 1,
      validFrom: new Date(Date.now() - 40 * 86400_000),
      validUntil: new Date(Date.now() - 1000),
      status: "active",
    });

    await enqueueJob({
      jobType: "expire_entitlements",
      dedupeKey: "test_expire_run_1",
    });
    const run1 = await processDueJobs("worker-A", 10);
    expect(run1.succeeded).toBe(1);

    const expiredEnt = await EntitlementModel.findOne({ studentUserId: student.userId }).lean();
    expect(expiredEnt?.status).toBe("expired");

    // Stale lease recovery: simulate crashed worker holding an expired lease
    const crashedJob = await enqueueJob({
      jobType: "payment_reconciliation",
      dedupeKey: "crashed_job_recover",
    });
    await BackgroundJobModel.updateOne(
      { _id: crashedJob._id },
      {
        $set: {
          status: "leased",
          leaseOwner: "dead-worker",
          leaseExpiresAt: new Date(Date.now() - 10_000),
        },
      }
    );
    const reclaimed = await claimNextJob("recovery-worker");
    expect(String(reclaimed?._id)).toBe(String(crashedJob._id));
    expect(reclaimed?.leaseOwner).toBe("recovery-worker");

    // Failing job moves through backoff -> dead_letter after maxAttempts=2 -> manual retry
    const failJobDoc = await enqueueJob({
      jobType: "custom_noop_fail_test",
      dedupeKey: "dead_letter_test",
      maxAttempts: 2,
    });
    await processDueJobs("worker-B", 5, { baseRetryDelayMs: 0 }); // Attempt 1 (and Attempt 2 if runAt<=now)
    await BackgroundJobModel.updateOne({ _id: failJobDoc._id }, { $set: { runAt: new Date(Date.now() - 1000) } });
    await processDueJobs("worker-B", 5, { baseRetryDelayMs: 0 });

    const deadDoc = await BackgroundJobModel.findById(failJobDoc._id).lean();
    expect(deadDoc?.status).toBe("dead_letter");

    const retryRes = await request(app)
      .post(`/api/v1/settings/jobs/${String(failJobDoc._id)}/retry`)
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.job.status).toBe("pending");
    expect(retryRes.body.data.job.attempts).toBe(0);

    // CSV formula injection escaping + live export endpoint
    expect(csvEscape("=CMD|'/C calc'!A0")).toBe(`"'=CMD|'/C calc'!A0"`);
    await StudentProfileModel.updateOne(
      { userId: student.userId },
      { $set: { fullName: "=SUM(1+1)" } }
    );
    const csvRes = await request(app)
      .get("/api/v1/reports/students.csv")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain(`"'=SUM(1+1)"`);

    // Email diagnostics & test-email endpoint (RBAC + execution)
    const studentEmailStatus = await request(app)
      .get("/api/v1/settings/email-status")
      .set("Authorization", `Bearer ${student.token}`);
    expect(studentEmailStatus.status).toBe(403);

    const studentTestEmail = await request(app)
      .post("/api/v1/settings/test-email")
      .set("Authorization", `Bearer ${student.token}`)
      .send({ to: "blocked@example.com" });
    expect(studentTestEmail.status).toBe(403);

    const adminEmailStatus = await request(app)
      .get("/api/v1/settings/email-status")
      .set("Authorization", `Bearer ${superAdminToken}`);
    expect(adminEmailStatus.status).toBe(200);
    expect(adminEmailStatus.body.data.email).toHaveProperty("provider");
    expect(adminEmailStatus.body.data.email).toHaveProperty("smtpHost");

    const beforeEmailsCount = getSentEmails().length;
    const adminTestEmail = await request(app)
      .post("/api/v1/settings/test-email")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ to: "diag@example.com" });
    expect(adminTestEmail.status).toBe(200);
    expect(adminTestEmail.body.data.delivered).toBe(true);
    expect(adminTestEmail.body.data.to).toBe("diag@example.com");
    const afterEmails = getSentEmails();
    expect(afterEmails.length).toBe(beforeEmailsCount + 1);
    expect(afterEmails[afterEmails.length - 1].to).toBe("diag@example.com");
  });
});
