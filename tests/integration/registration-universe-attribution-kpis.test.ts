import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { CoachingProgrammeModel } from "../../src/database/models/coachingProgramme.model";
import { CountryModel } from "../../src/database/models/country.model";
import { LicensingAuthorityModel } from "../../src/database/models/licensingAuthority.model";
import { ServiceItemModel } from "../../src/database/models/serviceItem.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { signAccessToken } from "../../src/utils/tokens";
import {
  resetTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from "../helpers/testDb";

const app = createApp();

describe("Registration Universe Data API, Funnel Events, Student Attribution & Marketing KPIs", () => {
  let adminToken: string;

  beforeAll(async () => {
    await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();

    await CountryModel.updateOne(
      { code: "CA" },
      {
        $setOnInsert: {
          code: "CA",
          name: "Canada",
          region: "North America",
          flagCode: "CA",
          summary: "CPTE licensure pathway",
          careerOverview: "Overview",
          isActive: true,
          displayOrder: 1,
        },
      },
      { upsert: true }
    );
    await LicensingAuthorityModel.updateOne(
      { code: "CAPR" },
      {
        $setOnInsert: {
          code: "CAPR",
          countryCode: "CA",
          name: "Canadian Alliance of Physiotherapy Regulators",
          examName: "CPTE Written",
          serviceScopeNote: "Scope",
          academicEligibility: "BPT",
          experienceRequirements: "None",
          englishRequirements: "IELTS",
          examinationRequirements: "CPTE",
          documentationRequirements: "Transcripts",
          estimatedTimeline: "6-12 months",
          officialAuthorityFees: "CAD",
          physioSphereServiceSummary: "Coaching",
          isActive: true,
        },
      },
      { upsert: true }
    );
    await ServiceItemModel.updateOne(
      { code: "GLOBAL-1ON1-CONSULT" },
      {
        $set: {
          code: "GLOBAL-1ON1-CONSULT",
          name: "1-on-1 International Career Consultation",
          category: "Consultation",
          countryCode: "GLOBAL",
          applicableCountries: ["GLOBAL"],
          description: "Consultation session",
          prices: [
            {
              currency: "INR",
              amountMinorUnits: 159900,
              promoAmountMinorUnits: 99900,
              taxRateBps: 1800,
              taxInclusive: true,
            },
            {
              currency: "USD",
              amountMinorUnits: 5900,
              taxRateBps: 0,
              taxInclusive: true,
            },
          ],
          promotionalOffer: {
            enabled: true,
            audience: "new_registered",
            applicationMode: "automatic",
          },
          consultationConfig: {
            sessionsCount: 1,
            sessionDurationMinutes: 30,
            platform: "google_meet",
            creditConsumptionPolicy: "on_completion",
          },
          status: "published",
        },
      },
      { upsert: true }
    );
    await CoachingProgrammeModel.updateOne(
      { code: "COACH-CPTE-2026" },
      {
        $set: {
          code: "COACH-CPTE-2026",
          title: "CPTE Clinical Reasoning Live Batch",
          examCategory: "CPTE_WRITTEN",
          description: "Live sessions",
          scheduleSummary: "Weekends",
          status: "active",
          sessions: [
            {
              title: "Orientation",
              scheduledAt: new Date(Date.now() + 86_400_000),
              durationMinutes: 60,
              topic: "CPTE Blueprint",
              status: "upcoming",
            },
          ],
        },
      },
      { upsert: true }
    );

    const admin = await UserModel.create({
      email: "kpi.superadmin@physiosphere.test",
      passwordHash: "hash",
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
    });
    adminToken = signAccessToken({
      sub: String(admin._id),
      email: admin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("returns real DB destinations, consultation welcome pricing (isFree: false), and coaching availability", async () => {
    const res = await request(app).get("/api/v1/public/registration-universe-data");
    expect(res.status).toBe(200);
    expect(res.body.data.destinations.length).toBeGreaterThanOrEqual(1);
    expect(
      res.body.data.destinations.some((d: { authorityCode: string }) => d.authorityCode === "CAPR")
    ).toBe(true);
    expect(res.body.data.welcomeConsultation).toMatchObject({
      serviceCode: "GLOBAL-1ON1-CONSULT",
      isFree: false,
      inrStandardInr: 1599,
      inrOfferInr: 999,
      inrDiscountInr: 600,
      usdFlatPrice: 59,
      hasActiveIntroOffer: true,
    });
    expect(res.body.data.onlineLectures.hasActiveProgrammes).toBe(true);
    expect(res.body.data.onlineLectures.activeProgrammesCount).toBeGreaterThanOrEqual(1);
    expect(res.body.data.subjectCategories.items.length).toBeGreaterThanOrEqual(4);
  });

  it("records non-PII funnel telemetry, blocks PII keys, persists StudentProfile attribution, and feeds Admin Marketing KPIs & editable daily targets", async () => {
    // Reject PII in public funnel events
    const piiEvent = await request(app).post("/api/v1/public/registration-events").send({
      eventName: "free_registration_cta_clicked",
      email: "leaked@example.com",
    });
    expect(piiEvent.status).toBe(400);
    expect(piiEvent.body.error.code).toBe("PII_NOT_ALLOWED_IN_ANALYTICS");

    // Record genuine funnel view, sphere selection, and CTA click
    expect(
      (
        await request(app).post("/api/v1/public/registration-events").send({
          eventName: "registration_universe_view",
          originatingPage: "/",
          deviceType: "desktop",
        })
      ).status
    ).toBe(201);

    expect(
      (
        await request(app).post("/api/v1/public/registration-events").send({
          eventName: "mock_tests_sphere_selected",
          sphereKey: "international_mock_tests",
          originatingPage: "/",
          deviceType: "desktop",
        })
      ).status
    ).toBe(201);

    expect(
      (
        await request(app).post("/api/v1/public/registration-events").send({
          eventName: "free_registration_cta_clicked",
          sphereKey: "international_mock_tests",
          originatingPage: "/",
          deviceType: "desktop",
        })
      ).status
    ).toBe(201);

    // Register student with Registration Universe attribution
    const regRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Nikhil Kulkarni",
      age: 25,
      gender: "male",
      residentialAddress: "Kothrud, Pune",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9822011223",
      email: "nikhil.universe@example.com",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      password: "Password@2026!",
      confirmPassword: "Password@2026!",
      termsAccepted: true,
      privacyAccepted: true,
      marketingConsent: true,
      registrationAttribution: {
        source: "Website",
        campaign: "Free Student Registration",
        component: "Registration Universe",
        originatingPage: "/",
        careerInterest: "international_mock_tests",
        referrer: "https://www.google.com/search?q=physiosphere",
        deviceType: "desktop",
      },
    });
    expect(regRes.status).toBe(201);

    const profile = await StudentProfileModel.findOne({ studentId: regRes.body.data.studentId }).lean();
    expect(profile?.registrationAttribution?.component).toBe("Registration Universe");
    expect(profile?.registrationAttribution?.careerInterest).toBe("international_mock_tests");

    // Admin updates editable daily registration targets (50 -> 100 -> 300)
    const putTargets = await request(app)
      .put("/api/v1/dashboard/business-targets")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        monthlyRevenueTargetInr: 1_000_000,
        weeklyLeadTarget: 50,
        monthlyRegistrationTarget: 1500,
        dailyRegistrationTargetInitial: 50,
        dailyRegistrationTargetGrowth: 100,
        dailyRegistrationTargetAdvanced: 300,
        activeDailyRegistrationTarget: 100,
        monthlyConsultationTarget: 30,
        monthlyMockExamSalesTarget: 40,
        monthlyPackageSalesTarget: 20,
        monthlyOperatingExpensesInr: 0,
      });
    expect(putTargets.status).toBe(200);

    // Inspect both Enterprise Report and Admin Dashboard Overview marketing KPIs
    const [reportRes, overviewRes] = await Promise.all([
      request(app)
        .get("/api/v1/reports/enterprise?period=monthly")
        .set("Authorization", `Bearer ${adminToken}`),
      request(app)
        .get("/api/v1/dashboard/admin/overview?range=30d")
        .set("Authorization", `Bearer ${adminToken}`),
    ]);

    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.marketingRegistrationKpis).toMatchObject({
      todayRegistrations: 1,
      weeklyRegistrations: 1,
      monthlyRegistrations: 1,
      organicRegistrations: 1,
      registrationUniverseViews: 1,
      registrationUniverseCtaClicks: 1,
      registrationUniverseRegistrations: 1,
      registrationUniverseConversionRatePercent: 100,
      dailyTargets: {
        initial: 50,
        growth: 100,
        advanced: 300,
        activeTarget: 100,
      },
    });
    expect(reportRes.body.data.marketingRegistrationKpis.mostExploredServiceSpheres[0]).toMatchObject({
      sphereKey: "international_mock_tests",
    });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.marketingRegistrationKpis.registrationUniverseRegistrations).toBe(1);
    expect(overviewRes.body.data.marketingRegistrationKpis.dailyTargets.activeTarget).toBe(100);
  });
});
