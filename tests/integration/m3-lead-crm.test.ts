import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { AuditLogModel } from "../../src/database/models/auditLog.model";
import { LeadModel } from "../../src/database/models/lead.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStaffUser(email: string, roleKey: string, fullName: string) {
  const user = await UserModel.create({
    email,
    passwordHash: await hashPassword("StaffStrongPass#2026"),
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
    fullName,
    department: "Admissions",
    designation: roleKey,
  });
  const token = signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
  return { userId: String(user._id), token };
}

describe("M3: Lead CRM — Source Tracking, Notes, Tasks, Follow-Ups & Stage Reporting", () => {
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

  it("tracks multi-source leads, stage transitions, notes, follow-up tasks, reporting metrics, and MongoDB readbacks", async () => {
    const counselor = await createStaffUser(
      "counselor.m3@physiosphere.test",
      "counselor",
      "Meera Counselor"
    );
    const accountant = await createStaffUser(
      "accountant.m3@physiosphere.test",
      "accountant",
      "Karan Accountant"
    );

    // 1. Capture leads from multiple acquisition sources
    const lead1Res = await request(app).post("/api/v1/leads").send({
      fullName: "Rohan Deshmukh",
      normalizedPhone: "+919820011223",
      email: "rohan.m3@example.com",
      cityState: "Mumbai, MH",
      qualification: "BPT",
      preferredPathway: "USA NPTE",
      sourcePage: "/npte-exam-preparation/",
      landingPage: "/npte-exam-preparation/",
      utmSource: "google_ads",
      utmMedium: "cpc",
      utmCampaign: "npte_2026",
    });
    expect(lead1Res.status).toBe(201);
    const lead1Id = lead1Res.body.data.leadId as string;
    expect(lead1Res.body.data.leadSource).toBe("paid_ads");

    const lead2Res = await request(app).post("/api/v1/leads").send({
      fullName: "Ankita Sen",
      normalizedPhone: "+919830044556",
      email: "ankita.m3@example.com",
      qualification: "MPT",
      preferredPathway: "Dubai DHA",
      sourcePage: "/dha-physiotherapy-exam/",
      referrer: "https://www.google.com/search?q=dha+physio",
    });
    expect(lead2Res.status).toBe(201);
    const lead2Id = lead2Res.body.data.leadId as string;
    expect(lead2Res.body.data.leadSource).toBe("organic_search");

    const lead3Res = await request(app).post("/api/v1/leads").send({
      fullName: "Zaid Khan",
      normalizedPhone: "+971501234567",
      email: "zaid.m3@example.com",
      qualification: "BPT",
      preferredPathway: "UK HCPC",
      sourcePage: "/hcpc-registration-physiotherapy/",
      utmSource: "whatsapp",
      utmMedium: "whatsapp",
    });
    expect(lead3Res.status).toBe(201);
    expect(lead3Res.body.data.leadSource).toBe("whatsapp");

    // Verify Accountant is blocked from Lead CRM (RBAC least privilege)
    expect(
      (
        await request(app)
          .get("/api/v1/leads/reports/summary")
          .set("Authorization", `Bearer ${accountant.token}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/leads/${lead1Id}/notes`)
          .set("Authorization", `Bearer ${accountant.token}`)
          .send({ body: "Unauthorized note" })
      ).status
    ).toBe(403);

    // 2. Counselor advances lead1 New -> Contacted -> Qualified -> Converted with assignment & follow-up
    const pastFollowUp = new Date(Date.now() - 2 * 3600_000).toISOString();
    const stage1 = await request(app)
      .patch(`/api/v1/leads/${lead1Id}`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        status: "Contacted",
        priority: "high",
        assignedToUserId: counselor.userId,
        nextFollowUpAt: pastFollowUp,
        reason: "Initial phone screening completed",
      });
    expect(stage1.status).toBe(200);

    const stage2 = await request(app)
      .patch(`/api/v1/leads/${lead1Id}`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        status: "Qualified",
        reason: "Eligible for NPTE prep package",
      });
    expect(stage2.status).toBe(200);

    const stage3 = await request(app)
      .patch(`/api/v1/leads/${lead1Id}`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        status: "Converted",
        reason: "Enrolled in NPTE Full Package",
      });
    expect(stage3.status).toBe(200);

    // Put lead2 in FollowUp with an overdue follow-up & open task for overdue queue verification
    await request(app)
      .patch(`/api/v1/leads/${lead2Id}`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        status: "FollowUp",
        priority: "high",
        nextFollowUpAt: pastFollowUp,
        reason: "Requested callback on DHA eligibility docs",
      });

    // 3. Add counselor note on lead1
    const noteRes = await request(app)
      .post(`/api/v1/leads/${lead1Id}/notes`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({ body: "Candidate targeting August NPTE sitting; transcript ready." });
    expect(noteRes.status).toBe(201);
    expect(noteRes.body.data.note.authorName).toBe("Meera Counselor");

    // 4. Create two follow-up tasks (one completed on lead1, one overdue open on lead2)
    const task1Res = await request(app)
      .post(`/api/v1/leads/${lead1Id}/tasks`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        title: "Send NPTE payment link & syllabus checklist",
        taskType: "whatsapp",
        dueAt: new Date(Date.now() + 3600_000).toISOString(),
      });
    expect(task1Res.status).toBe(201);
    const task1Id = String(task1Res.body.data.task._id);

    const completeTaskRes = await request(app)
      .patch(`/api/v1/leads/${lead1Id}/tasks/${task1Id}`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({ status: "completed", completionNote: "Order confirmed via Razorpay" });
    expect(completeTaskRes.status).toBe(200);
    expect(completeTaskRes.body.data.task.status).toBe("completed");
    expect(completeTaskRes.body.data.task.completedAt).toBeTruthy();

    const task2Res = await request(app)
      .post(`/api/v1/leads/${lead2Id}/tasks`)
      .set("Authorization", `Bearer ${counselor.token}`)
      .send({
        title: "Follow up on DHA experience certificate scan",
        taskType: "call",
        dueAt: pastFollowUp,
      });
    expect(task2Res.status).toBe(201);

    // 5. MongoDB Readbacks (LeadModel & AuditLogModel)
    const dbLead1 = await LeadModel.findOne({ leadId: lead1Id }).lean();
    expect(dbLead1).not.toBeNull();
    expect(dbLead1?.status).toBe("Converted");
    expect(dbLead1?.assignedToName).toBe("Meera Counselor");
    expect(dbLead1?.stageHistory.map((h) => h.toStage)).toEqual([
      "New",
      "Contacted",
      "Qualified",
      "Converted",
    ]);
    expect(dbLead1?.notes).toHaveLength(1);
    expect(dbLead1?.tasks).toHaveLength(1);
    expect(dbLead1?.tasks[0].status).toBe("completed");

    const leadAuditActions = await AuditLogModel.find({
      resourceType: "lead",
      resourceId: lead1Id,
    })
      .select("action")
      .lean();
    const actions = leadAuditActions.map((a) => a.action);
    expect(actions).toContain("LEAD_STAGE_CHANGED");
    expect(actions).toContain("LEAD_NOTE_ADDED");
    expect(actions).toContain("LEAD_TASK_CREATED");
    expect(actions).toContain("LEAD_TASK_UPDATED");

    // 6. Verify Stage & Source Reporting Summary API + Filter API
    const reportRes = await request(app)
      .get("/api/v1/leads/reports/summary")
      .set("Authorization", `Bearer ${counselor.token}`);
    expect(reportRes.status).toBe(200);
    const report = reportRes.body.data;
    expect(report.totalLeads).toBe(3);
    expect(report.convertedCount).toBe(1);
    expect(report.conversionRatePercent).toBe(33.3);
    expect(report.followUps.overdueCount).toBe(1);
    expect(report.followUps.openTasksCount).toBe(1);
    expect(report.followUps.completedTasksCount).toBe(1);
    expect(report.overdueLeads).toHaveLength(1);
    expect(report.overdueLeads[0].leadId).toBe(lead2Id);

    const paidAdsSource = report.bySource.find((s: { source: string }) => s.source === "paid_ads");
    expect(paidAdsSource).toMatchObject({ total: 1, converted: 1, conversionRatePercent: 100 });

    const searchFiltered = await request(app)
      .get(`/api/v1/leads?q=${encodeURIComponent("Ankita")}&followUp=overdue`)
      .set("Authorization", `Bearer ${counselor.token}`);
    expect(searchFiltered.status).toBe(200);
    expect(searchFiltered.body.data.leads).toHaveLength(1);
    expect(searchFiltered.body.data.leads[0].leadId).toBe(lead2Id);
  });
});
