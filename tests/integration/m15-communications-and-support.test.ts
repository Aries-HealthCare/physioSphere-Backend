import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { BackgroundJobModel } from "../../src/database/models/backgroundJob.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStaff(roleKey: string, emailPrefix: string, fullName: string) {
  const user = await UserModel.create({
    email: `${emailPrefix}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({
    userId: user._id,
    fullName,
    designation: roleKey,
    department: "Operations",
    isActive: true,
  });
  const token = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
  return { token, userId: String(user._id) };
}

async function createStudent(app: ReturnType<typeof createApp>, email: string, fullName: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName,
    age: 26,
    gender: "female",
    residentialAddress: "14 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9845011223",
    email,
    destinationDecision: "decided",
    targetCountryCode: "CA",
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

describe("M15 Communications, Templates, Queues & Support Tickets", () => {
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

  it("manages message templates, enforces marketing opt-in, queues scheduled/failed retries & reports honest WhatsApp status", async () => {
    const sa = await createStaff("super_admin", "sa.m15", "Super Admin");
    const student = await createStudent(app, "stu.m15@example.com", "Riya Kapoor");

    const tplList = await request(app)
      .get("/api/v1/notifications/admin/templates")
      .set("Authorization", `Bearer ${sa.token}`);
    expect(tplList.status).toBe(200);
    expect(tplList.body.data.templates.length).toBeGreaterThanOrEqual(6);

    const tplUpsert = await request(app)
      .post("/api/v1/notifications/admin/templates")
      .set("Authorization", `Bearer ${sa.token}`)
      .send({
        code: "EXAM_REMINDER_CUSTOM",
        name: "Mock Exam Countdown Reminder",
        channel: "email",
        category: "transactional",
        eventType: "exam_reminder",
        subject: "Upcoming Simulation Ready",
        body: "Your booked simulation window opens shortly.",
        variables: ["studentName"],
        isActive: true,
      });
    expect(tplUpsert.status).toBe(200);
    expect(tplUpsert.body.data.template.code).toBe("EXAM_REMINDER_CUSTOM");

    // Enforces explicit marketing consent
    const marketingBlocked = await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${sa.token}`)
      .send({
        recipientUserId: student.userId,
        channel: "in_app",
        category: "marketing",
        title: "Promotional Offer",
        body: "20% off custom bundles",
      });
    expect(marketingBlocked.status).toBe(400);
    expect(marketingBlocked.body.error.code).toBe("MARKETING_CONSENT_REQUIRED");

    // Scheduled notification creates pending entry + background job
    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const schedRes = await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${sa.token}`)
      .send({
        recipientUserId: student.userId,
        channel: "email",
        category: "transactional",
        title: "Scheduled Check-in",
        body: "Review your study milestones.",
        scheduledFor: futureIso,
      });
    expect(schedRes.status).toBe(201);
    expect(schedRes.body.data.notification.deliveryStatus).toBe("pending");

    const schedJob = await BackgroundJobModel.findOne({
      "payload.notificationId": schedRes.body.data.notification._id,
    }).lean();
    expect(schedJob).toBeTruthy();

    // Unconfigured WhatsApp records honest failure in Failed Queue and supports Retry
    const waFailRes = await request(app)
      .post("/api/v1/notifications/send")
      .set("Authorization", `Bearer ${sa.token}`)
      .send({
        recipientUserId: student.userId,
        channel: "whatsapp",
        category: "transactional",
        title: "WhatsApp Reminder",
        body: "Session starts in 1 hour.",
      });
    expect(waFailRes.status).toBe(201);
    const failedId = waFailRes.body.data.notification._id;
    expect(waFailRes.body.data.notification.deliveryStatus).toBe("failed");

    const overview = await request(app)
      .get("/api/v1/notifications/admin/overview")
      .set("Authorization", `Bearer ${sa.token}`);
    expect(overview.status).toBe(200);
    expect(overview.body.data.whatsapp.configured).toBe(false);
    expect(overview.body.data.failedQueue.some((n: { _id: string }) => n._id === failedId)).toBe(
      true
    );

    const retryRes = await request(app)
      .post(`/api/v1/notifications/admin/${failedId}/retry`)
      .set("Authorization", `Bearer ${sa.token}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.notification.deliveryStatus).toBe("pending");
    expect(retryRes.body.data.notification.retryCount).toBe(1);
  });

  it("supports SLA ticket creation, admin assignment/escalation, public reply notification & confidential internal note isolation", async () => {
    const supportExec = await createStaff("support_executive", "sup.m15", "Kabir Support");
    const student = await createStudent(app, "stu.tkt@example.com", "Neha Verma");

    const createRes = await request(app)
      .post("/api/v1/support/tickets")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        category: "documentation",
        priority: "high",
        subject: "Need HCPC transcript notarisation clarification",
        message: "Does HCPC require apostille on my university transcript?",
      });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.data.ticket._id;
    expect(createRes.body.data.ticket.slaResponseDueAt).toBeTruthy();

    const patchRes = await request(app)
      .patch(`/api/v1/support/tickets/${ticketId}`)
      .set("Authorization", `Bearer ${supportExec.token}`)
      .send({
        assignedToUserId: supportExec.userId,
        escalated: true,
        escalationReason: "Requires compliance specialist sign-off",
        status: "in_progress",
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.ticket.escalated).toBe(true);
    expect(patchRes.body.data.ticket.assignedToName).toBe("Kabir Support");

    // Staff internal confidential note MUST NOT leak to student
    const internalRes = await request(app)
      .post(`/api/v1/support/tickets/${ticketId}/reply`)
      .set("Authorization", `Bearer ${supportExec.token}`)
      .send({
        body: "INTERNAL_SECRET_SUPPORT_NOTE: Verify registrar stamp on page 2.",
        isInternal: true,
      });
    expect(internalRes.status).toBe(200);

    // Public reply + resolve notifies student cleanly
    const publicRes = await request(app)
      .post(`/api/v1/support/tickets/${ticketId}/reply`)
      .set("Authorization", `Bearer ${supportExec.token}`)
      .send({
        body: "Yes, an official university seal or notarised attestation is required for non-UK transcripts.",
        isInternal: false,
        status: "resolved",
      });
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.ticket.status).toBe("resolved");
    expect(publicRes.body.data.ticket.firstRespondedAt).toBeTruthy();

    // Student reads ticket -> sees public reply ONLY, zero internal notes
    const stuTickets = await request(app)
      .get("/api/v1/support/tickets/me")
      .set("Authorization", `Bearer ${student.token}`);
    expect(stuTickets.status).toBe(200);
    const t = stuTickets.body.data.tickets[0];
    expect(t.status).toBe("resolved");
    expect(JSON.stringify(t)).toContain("official university seal");
    expect(JSON.stringify(t)).not.toContain("INTERNAL_SECRET_SUPPORT_NOTE");

    const stuNotifs = await request(app)
      .get("/api/v1/notifications/me")
      .set("Authorization", `Bearer ${student.token}`);
    expect(stuNotifs.status).toBe(200);
    expect(
      stuNotifs.body.data.notifications.some(
        (n: { eventType: string }) => n.eventType === "support_update"
      )
    ).toBe(true);
  });
});
