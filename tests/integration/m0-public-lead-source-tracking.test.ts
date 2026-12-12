import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { LeadModel } from "../../src/database/models/lead.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("M0: Public Lead Capture & Explicit Lead Source Tracking", () => {
  const app = createApp();
  let adminToken = "";

  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();

    const admin = await UserModel.create({
      email: "admin-m0@physiosphere.test",
      passwordHash: await hashPassword("AdminStrongPass#2026"),
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
    });

    adminToken = signAccessToken({
      sub: String(admin._id),
      email: admin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("persists explicit leadSource, referrer, formId, and UTM attribution with full MongoDB readback", async () => {
    const res = await request(app)
      .post("/api/v1/leads")
      .send({
        fullName: "Riya Deshmukh",
        normalizedPhone: "+919820012345",
        email: "riya.deshmukh@physiosphere.test",
        cityState: "Pune, Maharashtra",
        qualification: "BPT Graduate",
        preferredPathway: "NPTE (United States)",
        consultationTime: "Evening (5:30 PM – 8:30 PM IST)",
        experienceYears: "1 – 2 years",
        message: "Seeking FCCPT guidance",
        leadSource: "partner_university",
        sourcePage: "/npte-exam-preparation/",
        landingPage: "/physiotherapy-career-evaluation/",
        referrer: "https://university-portal.edu.in/placements",
        formId: "npte_landing_form",
        utmSource: "campus_fair",
        utmMedium: "event",
        utmCampaign: "pune_bpt_2026",
        utmTerm: "npte_coaching",
        utmContent: "banner_a",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.persisted).toBe(true);
    expect(res.body.data.leadSource).toBe("partner_university");

    const dbDoc = await LeadModel.findOne({ leadId: res.body.data.leadId }).lean();
    expect(dbDoc).not.toBeNull();
    expect(dbDoc?.leadSource).toBe("partner_university");
    expect(dbDoc?.sourcePage).toBe("/npte-exam-preparation/");
    expect(dbDoc?.landingPage).toBe("/physiotherapy-career-evaluation/");
    expect(dbDoc?.referrer).toBe("https://university-portal.edu.in/placements");
    expect(dbDoc?.formId).toBe("npte_landing_form");
    expect(dbDoc?.utmSource).toBe("campus_fair");
    expect(dbDoc?.utmTerm).toBe("npte_coaching");
    expect(dbDoc?.utmContent).toBe("banner_a");
  });

  it("derives paid_ads and organic_search deterministically and returns aggregated MongoDB sourceBreakdown", async () => {
    const paidRes = await request(app)
      .post("/api/v1/leads")
      .send({
        fullName: "Karan Mehta",
        normalizedPhone: "+919820012346",
        email: "karan.mehta@physiosphere.test",
        qualification: "BPT Graduate",
        preferredPathway: "DHA (Dubai, UAE)",
        utmSource: "google",
        utmMedium: "cpc",
        utmCampaign: "dha_mock_2026",
        sourcePage: "/dha-exam-coaching/",
        landingPage: "/dha-exam-coaching/",
        referrer: "https://www.google.com/",
      });
    expect(paidRes.status).toBe(201);
    expect(paidRes.body.data.leadSource).toBe("paid_ads");

    const organicRes = await request(app)
      .post("/api/v1/leads")
      .send({
        fullName: "Neha Kulkarni",
        normalizedPhone: "+919820012347",
        email: "neha.k@physiosphere.test",
        qualification: "MPT Graduate",
        preferredPathway: "HCPC (United Kingdom)",
        sourcePage: "/hcpc-registration-physiotherapy/",
        landingPage: "/hcpc-registration-physiotherapy/",
        referrer: "https://www.google.com/search?q=hcpc+physiotherapy+india",
      });
    expect(organicRes.status).toBe(201);
    expect(organicRes.body.data.leadSource).toBe("organic_search");

    const listPaid = await request(app)
      .get("/api/v1/leads?leadSource=paid_ads")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(listPaid.status).toBe(200);
    expect(listPaid.body.data.leads).toHaveLength(1);
    expect(listPaid.body.data.leads[0].fullName).toBe("Karan Mehta");
    expect(listPaid.body.data.sourceBreakdown).toEqual({
      paid_ads: 1,
      organic_search: 1,
    });
  });
});
