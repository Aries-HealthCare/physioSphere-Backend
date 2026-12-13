import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedMasterCatalogue } from "../../src/database/seeds/seedCatalogue";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function registerAndLoginStudent(
  app: ReturnType<typeof createApp>,
  params: {
    email: string;
    destinationDecision: "decided" | "not_decided";
    targetCountryCode?: string;
    targetAuthorityCode?: string;
  }
) {
  await request(app).post("/api/v1/auth/register").send({
    fullName: `M12 Student ${params.targetCountryCode || "UNDECIDED"}`,
    age: 25,
    gender: "female",
    residentialAddress: "12 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9845011223",
    email: params.email,
    destinationDecision: params.destinationDecision,
    ...(params.destinationDecision === "decided"
      ? {
          targetCountryCode: params.targetCountryCode || "CA",
          ...(params.targetCountryCode === "AE" && params.targetAuthorityCode
            ? { targetAuthorityCode: params.targetAuthorityCode }
            : {}),
        }
      : {}),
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
    email: params.email,
    password: "StrongPassword#2026",
  });

  const user = await UserModel.findOne({ email: params.email }).lean();
  const profile = await StudentProfileModel.findOne({ userId: user!._id }).lean();

  return {
    token: login.body.data.accessToken as string,
    userId: user!._id,
    studentId: profile!.studentId,
  };
}

describe("M12 Personalised Student Portal, Pre-Activation Top Nav, Expiry & Strict Country Isolation", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedMasterCatalogue();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("enforces pre_activation workspaceMode for undecided students, UK-only docs for UK students, expired entitlement reconciliation, and 403 cross-country isolation for CA students", async () => {
    // 1. Undecided / pre-activation student
    const undecided = await registerAndLoginStudent(app, {
      email: "m12.undecided@example.com",
      destinationDecision: "not_decided",
    });

    const undecidedNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${undecided.token}`);
    expect(undecidedNav.status).toBe(200);
    const pUndecided = undecidedNav.body.data.personalisation;
    expect(pUndecided.workspaceMode).toBe("pre_activation");
    expect(pUndecided.showExamStats).toBe(false);
    expect(pUndecided.showJourney).toBe(false);
    const flatHrefsUndecided = (pUndecided.sidebar as { href: string; children?: { href: string }[] }[]).flatMap(
      (i) => [i.href, ...(i.children || []).map((c) => c.href)]
    );
    expect(flatHrefsUndecided).not.toContain("/student/hcpc-sop/");
    expect(flatHrefsUndecided).not.toContain("/student/exams/");

    // 2. UK HCPC Documentation student
    const uk = await registerAndLoginStudent(app, {
      email: "m12.uk@example.com",
      destinationDecision: "decided",
      targetCountryCode: "UK",
      targetAuthorityCode: "HCPC",
    });
    await EntitlementModel.create({
      studentUserId: uk.userId,
      studentId: uk.studentId,
      entitlementType: "service",
      sourceItemCode: "UK-HCPC-SOP-MAPPING",
      serviceCode: "UK-HCPC-SOP-MAPPING",
      serviceName: "UK HCPC Standards of Proficiency Mapping",
      deliveryWorkflowType: "sop_mapping",
      portalFeatures: ["journey_pathway", "document_vault", "hcpc_sop_workspace"],
      totalCredits: 1,
      remainingCredits: 1,
      validityDays: 90,
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 90 * 86400000),
      activatedAt: new Date(),
      status: "active",
    });

    const ukNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${uk.token}`);
    expect(ukNav.status).toBe(200);
    const pUk = ukNav.body.data.personalisation;
    expect(pUk.workspaceMode).toBe("active_paid");
    expect(pUk.showDocumentationChecklist).toBe(true);
    expect(pUk.showExamStats).toBe(false);
    expect(pUk.activeFeatures).toContain("hcpc_sop_workspace");
    expect(pUk.activeFeatures).not.toContain("exam_centre");

    // 3. Canada student strict cross-country isolation across GET exams, topic practice & attempt start
    const ca = await registerAndLoginStudent(app, {
      email: "m12.ca@example.com",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
    });

    const crossCountryList = await request(app)
      .get("/api/v1/examinations?countryCode=AU")
      .set("Authorization", `Bearer ${ca.token}`);
    expect(crossCountryList.status).toBe(403);
    expect(crossCountryList.body.error.code).toBe("COUNTRY_ISOLATION_VIOLATION");

    const crossCategoryList = await request(app)
      .get("/api/v1/examinations?examCategory=NPTE")
      .set("Authorization", `Bearer ${ca.token}`);
    expect(crossCategoryList.status).toBe(403);
    expect(crossCategoryList.body.error.code).toBe("COUNTRY_ISOLATION_VIOLATION");

    const ownExams = await request(app)
      .get("/api/v1/examinations")
      .set("Authorization", `Bearer ${ca.token}`);
    expect(ownExams.status).toBe(200);
    expect(ownExams.body.data.examinations.length).toBeGreaterThanOrEqual(1);
    for (const ex of ownExams.body.data.examinations as { countryCode: string }[]) {
      expect(ex.countryCode).toBe("CA");
    }

    const crossTopicPractice = await request(app)
      .post("/api/v1/examinations/topics/practice-set")
      .set("Authorization", `Bearer ${ca.token}`)
      .send({ examCategory: "NPTE", limit: 5 });
    expect(crossTopicPractice.status).toBe(403);
    expect(crossTopicPractice.body.error.code).toBe("COUNTRY_ISOLATION_VIOLATION");

    const crossExamStart = await request(app)
      .post("/api/v1/exam-attempts/start")
      .set("Authorization", `Bearer ${ca.token}`)
      .send({ examCode: "NPTE-DIAG-01", confirmedAttemptConsumption: true });
    expect(crossExamStart.status).toBe(403);
    expect(crossExamStart.body.error.code).toBe("COUNTRY_ISOLATION_VIOLATION");

    // 4. Expired entitlement is automatically reconciled and returns workspaceMode: "pre_activation"
    await EntitlementModel.create({
      studentUserId: ca.userId,
      studentId: ca.studentId,
      entitlementType: "mock_exam",
      sourceItemCode: "CA-PKG-PREMIUM",
      examCategory: "CPTE_WRITTEN",
      totalCredits: 1,
      remainingCredits: 1,
      validityDays: 30,
      validFrom: new Date(Date.now() - 40 * 86400000),
      validUntil: new Date(Date.now() - 5 * 86400000),
      activatedAt: new Date(Date.now() - 40 * 86400000),
      status: "active",
    });

    const caExpiredNav = await request(app)
      .get("/api/v1/students/me/navigation")
      .set("Authorization", `Bearer ${ca.token}`);
    expect(caExpiredNav.status).toBe(200);
    expect(caExpiredNav.body.data.personalisation.workspaceMode).toBe("pre_activation");
    expect(caExpiredNav.body.data.personalisation.activeServices).toHaveLength(0);
    expect(caExpiredNav.body.data.personalisation.expiredServices.length).toBeGreaterThanOrEqual(1);
  });
});
