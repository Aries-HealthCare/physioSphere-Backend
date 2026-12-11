import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { PathwayTemplateModel } from "../../src/database/models/pathwayTemplate.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function setupAdmin(roleKey: string) {
  const user = await UserModel.create({
    email: `${roleKey}@physiosphere.in`,
    passwordHash: await hashPassword("AdminPass#2026"),
    accountType: "admin",
    roleKeys: [roleKey],
    emailVerified: true,
    status: "active",
    mfaEnabled: true,
  });
  await AdminProfileModel.create({ userId: user._id, fullName: roleKey });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

async function setupStudent(email: string, countryCode: string, authorityCode?: string) {
  const app = createApp();
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: "Pathway Student",
    age: 26,
    gender: "female",
    residentialAddress: "10 Banjara Hills, Hyderabad",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9123456789",
    email,
    destinationDecision: "decided",
    targetCountryCode: countryCode,
    ...(authorityCode ? { targetAuthorityCode: authorityCode } : {}),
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
    studentId: reg.body.data.studentId as string,
    accessToken: login.body.data.accessToken as string,
  };
}

describe("M2 Dynamic Licensing Pathway Engine", () => {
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

  it("seeds all 8 published pathways, blocks circular DAGs, and forks drafts instead of overwriting active student pathways", async () => {
    const opsToken = await setupAdmin("operations_admin");

    const templatesRes = await request(app).get("/api/v1/pathways/templates");
    expect(templatesRes.status).toBe(200);
    expect(templatesRes.body.data.templates).toHaveLength(8);

    // Attempt to create circular dependency -> rejected with 422
    const cycleRes = await request(app)
      .post("/api/v1/pathways/templates")
      .set("Authorization", `Bearer ${opsToken}`)
      .send({
        templateKey: "custom-cycle-test",
        countryCode: "UK",
        authorityCode: "HCPC",
        name: "Cycle Test",
        officialReferenceUrl: "https://www.hcpc-uk.org/",
        stages: [
          {
            stageKey: "stage_a",
            name: "Stage A",
            order: 1,
            description: "First",
            category: "documentation",
            position: { x: 0, y: 0 },
          },
          {
            stageKey: "stage_b",
            name: "Stage B",
            order: 2,
            description: "Second",
            category: "administrative",
            position: { x: 250, y: 0 },
          },
        ],
        dependencies: [
          { fromStageKey: "stage_a", toStageKey: "stage_b" },
          { fromStageKey: "stage_b", toStageKey: "stage_a" },
        ],
      });
    expect(cycleRes.status).toBe(422);
    expect(cycleRes.body.error.message).toContain("Circular dependency");

    // Student gets v1 UK HCPC pathway
    const student = await setupStudent("uk.pathway@example.com", "UK");
    const studentPathRes = await request(app)
      .get("/api/v1/pathways/me")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(studentPathRes.status).toBe(200);
    expect(studentPathRes.body.data.pathway.templateVersion).toBe(1);
    expect(studentPathRes.body.data.progressByDomain).toHaveLength(5);

    // Editing published template forks a v2 draft without overwriting student's active v1 pathway
    const ukTemplate = await PathwayTemplateModel.findOne({ templateKey: "uk-hcpc", version: 1 }).lean();
    const forkRes = await request(app)
      .patch(`/api/v1/pathways/templates/${String(ukTemplate!._id)}`)
      .set("Authorization", `Bearer ${opsToken}`)
      .send({ name: "United Kingdom – HCPC v2 Updated" });
    expect(forkRes.status).toBe(200);
    expect(forkRes.body.data.forkedNewVersion).toBe(true);
    expect(forkRes.body.data.template.version).toBe(2);
    expect(forkRes.body.data.template.status).toBe("draft");

    const studentPathAfter = await request(app)
      .get("/api/v1/pathways/me")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(studentPathAfter.body.data.pathway.templateVersion).toBe(1);
  });

  it("keeps payment separate from service/regulatory completion and strips confidential internal notes from student APIs", async () => {
    const opsToken = await setupAdmin("operations_admin");
    const student = await setupStudent("dha.pathway@example.com", "AE", "DHA");

    // Initialize student pathway
    await request(app)
      .get("/api/v1/pathways/me")
      .set("Authorization", `Bearer ${student.accessToken}`);

    // Admin updates paymentStatus = paid and adds confidentialInternalNotes + studentVisibleNotes
    const updateRes = await request(app)
      .patch(`/api/v1/pathways/students/${student.studentId}/stages/eligibility_review`)
      .set("Authorization", `Bearer ${opsToken}`)
      .send({
        reason: "Verified payment receipt and reviewed eligibility",
        paymentStatus: "paid",
        studentVisibleNotes: "Please upload your Good Standing Certificate.",
        confidentialInternalNotes: "INTERNAL ONLY: Escalate missing internship stamp.",
      });
    expect(updateRes.status).toBe(200);

    const updatedStage = updateRes.body.data.pathway.stages.find(
      (s: { stageKey: string }) => s.stageKey === "eligibility_review"
    );
    expect(updatedStage.paymentStatus).toBe("paid");
    expect(updatedStage.serviceStatus).toBe("not_started");
    expect(updatedStage.regulatoryOutcomeStatus).toBe("not_applicable");

    // Student API must receive studentVisibleNotes but NEVER confidentialInternalNotes
    const studentView = await request(app)
      .get("/api/v1/pathways/me")
      .set("Authorization", `Bearer ${student.accessToken}`);
    const studentStage = studentView.body.data.pathway.stages.find(
      (s: { stageKey: string }) => s.stageKey === "eligibility_review"
    );
    expect(studentStage.studentVisibleNotes).toBe("Please upload your Good Standing Certificate.");
    expect(studentStage.confidentialInternalNotes).toBeUndefined();
    expect(JSON.stringify(studentView.body)).not.toContain("INTERNAL ONLY");
  });
});
