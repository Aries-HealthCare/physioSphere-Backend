import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { PackageItemModel } from "../../src/database/models/packageItem.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

function signWebhookPayload(body: Record<string, unknown>, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(JSON.stringify(body))
    .digest("hex");
}

async function createStudent(app: ReturnType<typeof createApp>, email: string, fullName: string) {
  await request(app).post("/api/v1/auth/register").send({
    fullName,
    age: 26,
    gender: "female",
    residentialAddress: "10 Anna Salai, Chennai",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9840012345",
    email,
    destinationDecision: "decided",
    targetCountryCode: "US",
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

async function createAdmin(roleKey: string, emailPrefix: string) {
  const user = await UserModel.create({
    email: `${emailPrefix}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: `Staff ${emailPrefix}` });
  const token = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
  return { token, userId: String(user._id) };
}

describe("M4: CRM 360, Mentor Confidentiality Isolation, & Revenue Command Centre", () => {
  const app = createApp();
  const WEBHOOK_SECRET = "test-razorpay-webhook-secret-m4";

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("enforces mentor assignment isolation, strictly separates confidential internal notes from students, and restricts academic documents from Finance Manager", async () => {
    const student = await createStudent(app, "crm-student@example.com", "Kavya Nair");
    const superAdmin = await createAdmin("super_admin", "super_crm");
    const assignedMentor = await createAdmin("clinical_mentor", "mentor_assigned");
    const unassignedMentor = await createAdmin("clinical_mentor", "mentor_other");
    const financeManager = await createAdmin("finance_manager", "finance_mgr");

    // Assign mentor 1 to student
    const assignRes = await request(app)
      .post("/api/v1/mentors/assignments")
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({
        studentUserId: student.userId,
        mentorUserId: assignedMentor.userId,
        assignmentRole: "clinical_mentor",
      });
    expect(assignRes.status).toBe(201);

    // Assigned mentor lists students (scoped) and sees student
    const myStudentsRes = await request(app)
      .get("/api/v1/mentors/my-students")
      .set("Authorization", `Bearer ${assignedMentor.token}`);
    expect(myStudentsRes.status).toBe(200);
    expect(myStudentsRes.body.data.scope).toBe("assigned_only");
    expect(myStudentsRes.body.data.students).toHaveLength(1);

    // Unassigned mentor is blocked from student CRM and notes
    const blockedCrm = await request(app)
      .get(`/api/v1/dashboard/crm/students/${student.userId}`)
      .set("Authorization", `Bearer ${unassignedMentor.token}`);
    expect(blockedCrm.status).toBe(403);

    // Assigned mentor posts student-visible guidance AND confidential internal note
    const guidRes = await request(app)
      .post(`/api/v1/mentors/students/${student.userId}/guidance`)
      .set("Authorization", `Bearer ${assignedMentor.token}`)
      .send({
        category: "exam_prep",
        title: "Focus on MSK Special Tests",
        body: "Review shoulder instability and ACL grading criteria this week.",
      });
    expect(guidRes.status).toBe(201);

    const noteRes = await request(app)
      .post(`/api/v1/mentors/students/${student.userId}/internal-notes`)
      .set("Authorization", `Bearer ${assignedMentor.token}`)
      .send({
        confidentialityLevel: "clinical_confidential",
        body: "CONFIDENTIAL: Student shows recurring test anxiety under section timers.",
        tags: ["anxiety", "pacing"],
      });
    expect(noteRes.status).toBe(201);

    // Student sees public guidance only, NEVER internal notes, and gets 403 on internal-notes API
    const studentGuidanceRes = await request(app)
      .get("/api/v1/mentors/guidance/me")
      .set("Authorization", `Bearer ${student.token}`);
    expect(studentGuidanceRes.status).toBe(200);
    expect(studentGuidanceRes.body.data.guidance).toHaveLength(1);
    expect(studentGuidanceRes.body.data.guidance[0].title).toBe("Focus on MSK Special Tests");
    expect(JSON.stringify(studentGuidanceRes.body)).not.toContain("CONFIDENTIAL:");

    const studentBlockedInternal = await request(app)
      .get(`/api/v1/mentors/students/${student.userId}/internal-notes`)
      .set("Authorization", `Bearer ${student.token}`);
    expect(studentBlockedInternal.status).toBe(403);

    // Finance Manager can inspect billing summary on CRM 360, but academic documents MUST be restricted
    const financeCrm = await request(app)
      .get(`/api/v1/dashboard/crm/students/${student.userId}`)
      .set("Authorization", `Bearer ${financeManager.token}`);
    expect(financeCrm.status).toBe(200);
    expect(financeCrm.body.data.documentsRestricted).toBe(true);
    expect(financeCrm.body.data.documents).toBeNull();
  });

  it("computes real Razorpay revenue + refunds in the ₹10,00,000 Revenue Command Centre, isolates scenario projections, and restricts target updates to Super Admin", async () => {
    const student = await createStudent(app, "rev-student@example.com", "Rohan Deshmukh");
    const superAdmin = await createAdmin("super_admin", "super_rev");
    const financeManager = await createAdmin("finance_manager", "fin_rev");

    await PackageItemModel.updateOne(
      { code: "NPTE-ESSENTIAL" },
      { $set: { status: "published", clinicallyVerified: true } }
    );

    // Real checkout + Razorpay webhook capture (₹999 + 18% GST = 117882 paise)
    const orderRes = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", `Bearer ${student.token}`)
      .send({
        currency: "INR",
        items: [{ itemType: "package", code: "NPTE-ESSENTIAL", quantity: 1 }],
      });
    expect(orderRes.status).toBe(201);
    const { orderNumber, gatewayOrderId, totalMinorUnits } = orderRes.body.data.order;

    const webhookBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_rev_001",
            order_id: gatewayOrderId,
            amount: totalMinorUnits,
            currency: "INR",
            method: "upi",
          },
        },
      },
    };
    const webhookRes = await request(app)
      .post("/api/v1/payments/webhook/razorpay")
      .set("x-razorpay-signature", signWebhookPayload(webhookBody, WEBHOOK_SECRET))
      .set("x-razorpay-event-id", "evt_rev_001")
      .send(webhookBody);
    expect(webhookRes.status).toBe(200);

    // Issue partial refund of 10000 paise (₹100)
    const refundRes = await request(app)
      .post("/api/v1/refunds")
      .set("Authorization", `Bearer ${financeManager.token}`)
      .send({
        orderNumber,
        amountMinorUnits: 10000,
        reason: "Partial goodwill credit",
      });
    expect(refundRes.status).toBe(201);

    // Query Revenue Command Centre
    const rccRes = await request(app)
      .get("/api/v1/dashboard/revenue-command-centre")
      .set("Authorization", `Bearer ${financeManager.token}`);
    expect(rccRes.status).toBe(200);
    expect(rccRes.body.data.isProjection).toBe(false);
    expect(rccRes.body.data.monthlyTargetInrMinorUnits).toBe(100_000_000);
    expect(rccRes.body.data.actualGrossCollectionsInrMinorUnits).toBe(totalMinorUnits);
    expect(rccRes.body.data.refundsInrMinorUnits).toBe(10000);
    expect(rccRes.body.data.netCollectionsInrMinorUnits).toBe(totalMinorUnits - 10000);

    // Scenario Calculator remains strictly marked as projection
    const scenarioRes = await request(app)
      .post("/api/v1/dashboard/revenue-command-centre/scenario")
      .set("Authorization", `Bearer ${financeManager.token}`)
      .send({
        scenarios: [{ label: "NPTE 5-Mock Bundle", unitPriceInr: 3999, monthlyVolume: 300 }],
      });
    expect(scenarioRes.status).toBe(200);
    expect(scenarioRes.body.data.isProjection).toBe(true);
    expect(scenarioRes.body.data.totalProjectedGrossInr).toBe(1199700);

    // Only Super Admin can update revenue target (Finance Manager -> 403)
    const finTargetAttempt = await request(app)
      .patch("/api/v1/dashboard/revenue-command-centre/target")
      .set("Authorization", `Bearer ${financeManager.token}`)
      .send({ monthlyTargetInr: 1500000 });
    expect(finTargetAttempt.status).toBe(403);

    const superTargetUpdate = await request(app)
      .patch("/api/v1/dashboard/revenue-command-centre/target")
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({ monthlyTargetInr: 1500000 });
    expect(superTargetUpdate.status).toBe(200);
    expect(superTargetUpdate.body.data.monthlyTargetInrMinorUnits).toBe(150_000_000);
  });
});
