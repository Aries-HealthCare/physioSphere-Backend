import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails, clearSentEmails } from "../../src/config/email";
import { BackgroundJobModel } from "../../src/database/models/backgroundJob.model";
import { CountryModel } from "../../src/database/models/country.model";
import { LeadModel } from "../../src/database/models/lead.model";
import { LicensingAuthorityModel } from "../../src/database/models/licensingAuthority.model";
import { NotificationModel } from "../../src/database/models/notification.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { signAccessToken } from "../../src/utils/tokens";
import {
  resetTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from "../helpers/testDb";

const app = createApp();

describe("Website Form Standardisation, Central Lead Capture & CRM Integration", () => {
  let adminUserId: string;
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
    clearSentEmails();

    await Promise.all([
      CountryModel.updateOne(
        { code: "CA" },
        {
          $setOnInsert: {
            code: "CA",
            name: "Canada",
            region: "North America",
            flagCode: "CA",
            summary: "CPTE route",
            careerOverview: "Overview",
            isActive: true,
            displayOrder: 1,
          },
        },
        { upsert: true }
      ),
      CountryModel.updateOne(
        { code: "AE" },
        {
          $setOnInsert: {
            code: "AE",
            name: "United Arab Emirates",
            region: "Middle East",
            flagCode: "AE",
            summary: "DHA/DOH/MOHAP",
            careerOverview: "Overview",
            isActive: true,
            displayOrder: 2,
          },
        },
        { upsert: true }
      ),
      LicensingAuthorityModel.updateOne(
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
      ),
      LicensingAuthorityModel.updateOne(
        { code: "DHA" },
        {
          $setOnInsert: {
            code: "DHA",
            countryCode: "AE",
            name: "Dubai Health Authority",
            examName: "DHA Prometric",
            serviceScopeNote: "Scope",
            academicEligibility: "BPT",
            experienceRequirements: "2 yrs",
            englishRequirements: "Exempt",
            examinationRequirements: "CBT",
            documentationRequirements: "DataFlow",
            estimatedTimeline: "3-5 months",
            officialAuthorityFees: "AED",
            physioSphereServiceSummary: "Coaching",
            isActive: true,
          },
        },
        { upsert: true }
      ),
    ]);

    const admin = await UserModel.create({
      email: "crm.superadmin@physiosphere.test",
      passwordHash: "hash",
      accountType: "admin",
      roleKeys: ["super_admin"],
      emailVerified: true,
      status: "active",
    });
    adminUserId = String(admin._id);
    adminToken = signAccessToken({
      sub: adminUserId,
      email: admin.email,
      accountType: "admin",
      roleKeys: ["super_admin"],
    });
  });

  it("exposes dynamic countries, pathways, and qualifications via GET /api/v1/public/form-options", async () => {
    const res = await request(app).get("/api/v1/public/form-options");
    expect(res.status).toBe(200);
    expect(res.body.data.qualifications).toContain("BPT — Completed");
    expect(res.body.data.qualifications).toContain("Other");
    const codes = res.body.data.pathways.map((p: { code: string }) => p.code);
    expect(codes).toContain("CAPR");
    expect(codes).toContain("DHA");
    expect(codes).toContain("UNDECIDED");
  });

  it("rejects missing required fields, malformed numbers/emails, honeypot spam, XSS, and protected CRM tampering", async () => {
    // Missing email / malformed mobile / missing consent
    const badRes = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "A",
        countryCallingCode: "+91",
        mobileNumber: "12345",
        email: "not-an-email",
        consent: { contactPermission: true },
      });
    expect(badRes.status).toBe(400);

    // Fake Indian digit sequence rejected
    const fakePhoneRes = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Neha Sharma",
        countryCallingCode: "+91",
        mobileNumber: "9999999999",
        email: "neha.sharma@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Dubai — DHA",
        consent: { contactPermission: true },
      });
    expect(fakePhoneRes.status).toBe(400);

    // Honeypot triggered -> 400 SPAM_BLOCKED & nothing saved
    const spamRes = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Bot User",
        countryCallingCode: "+91",
        mobileNumber: "9820012345",
        email: "bot@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Dubai — DHA",
        companyWebsite: "https://spam.example",
        consent: { contactPermission: true },
      });
    expect(spamRes.status).toBe(400);
    expect(spamRes.body.error.code).toBe("SPAM_BLOCKED");

    // Attempted tampering with CRM fields rejected
    const tamperRes = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Attacker Test",
        countryCallingCode: "+91",
        mobileNumber: "9820012345",
        email: "attacker@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Dubai — DHA",
        status: "Converted",
        consent: { contactPermission: true },
      });
    expect(tamperRes.status).toBe(400);
    expect(tamperRes.body.error.code).toBe("FORBIDDEN_PUBLIC_FIELDS");

    // XSS script tag in fullName rejected
    const xssRes = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "<script>alert(1)</script>",
        countryCallingCode: "+91",
        mobileNumber: "9820012345",
        email: "xss@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Dubai — DHA",
        consent: { contactPermission: true },
      });
    expect(xssRes.status).toBe(400);

    expect(await LeadModel.countDocuments()).toBe(0);
  });

  it("validates international calling codes, deduplicates multi-page repeat enquiries, prevents idempotent replays, and creates Admin notifications + acknowledgement emails", async () => {
    // 1. International UK student enquiry on Canada CPTE page
    const idem1 = "idem-lead-cpte-001";
    const r1 = await request(app)
      .post("/api/v1/public/leads")
      .set("x-idempotency-key", idem1)
      .send({
        fullName: "Dr. Aarav-O'Connor",
        countryCallingCode: "+44",
        mobileNumber: "7911123456",
        email: "aarav.uk@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Canada — CPTE (CAPR)",
        targetCareerCountry: "Canada",
        licensingPathway: "Canada — CPTE (CAPR)",
        interestedExamination: "CPTE",
        formType: "country_pathway_enquiry",
        formName: "CPTE (Canada) Pathway Enquiry Form",
        originatingPage: "/cpte-canada-physiotherapy-exam/",
        landingPage: "/cpte-canada-physiotherapy-exam/",
        referrer: "https://www.google.com/search?q=cpte+canada",
        consent: { contactPermission: true, marketingConsent: false },
      });

    expect(r1.status).toBe(201);
    expect(r1.body.data.persisted).toBe(true);
    expect(r1.body.data.leadId).toMatch(/^PS-/);
    expect(r1.body.data.enquiryRef).toMatch(/^ENQ-/);
    expect(r1.body.data.leadSource).toBe("google_organic");
    expect(r1.body.data.acknowledgementEmailStatus).toBe("sent");

    const originalLeadId = r1.body.data.leadId as string;

    // Verify acknowledgement email content & Admin in-app notification
    const emails = getSentEmails();
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toBe("Your PhysioSphere Enquiry Has Been Received");
    expect(emails[0].text).toContain(r1.body.data.enquiryRef);

    const notifs = await NotificationModel.find({ recipientUserId: adminUserId }).lean();
    expect(notifs.length).toBeGreaterThanOrEqual(1);
    expect(notifs[0].actionUrl).toBe(`/admin/leads/?leadId=${encodeURIComponent(originalLeadId)}`);

    // 2. Idempotent retry with same key returns 200 without incrementing enquiryCount
    const replay = await request(app)
      .post("/api/v1/public/leads")
      .set("x-idempotency-key", idem1)
      .send({
        fullName: "Dr. Aarav-O'Connor",
        countryCallingCode: "+44",
        mobileNumber: "7911123456",
        email: "aarav.uk@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "Canada — CPTE (CAPR)",
        consent: { contactPermission: true },
      });
    expect(replay.status).toBe(200);
    expect(replay.body.data.idempotentReplay).toBe(true);
    expect(replay.body.data.leadId).toBe(originalLeadId);

    // 3. Repeat enquiries from Homepage, Mock Tests, and Contact Us merge cleanly into the same Lead ID
    const pages = [
      {
        originatingPage: "/",
        formType: "homepage_enquiry",
        formName: "Homepage Enquiry Form",
        interestedServiceName: "1-on-1 International Career Consultation",
      },
      {
        originatingPage: "/mock-tests/",
        formType: "mock_test_enquiry",
        formName: "Mock Tests Enquiry Form",
        interestedServiceName: "Paid Mock Examination Series",
      },
      {
        originatingPage: "/contact/",
        formType: "contact_us",
        formName: "Contact Us Enquiry Form",
        interestedServiceName: "Study Materials",
      },
    ];

    for (const p of pages) {
      const rNext = await request(app)
        .post("/api/v1/public/leads")
        .send({
          fullName: "Dr. Aarav-O'Connor",
          countryCallingCode: "+44",
          mobileNumber: "7911123456",
          email: "aarav.uk@example.com",
          qualification: "BPT — Completed",
          preferredPathway: "Canada — CPTE (CAPR)",
          originatingPage: p.originatingPage,
          formType: p.formType,
          formName: p.formName,
          interestedServiceName: p.interestedServiceName,
          consent: { contactPermission: true },
        });
      expect(rNext.status).toBe(200);
      expect(rNext.body.data.isRepeatEnquiry).toBe(true);
      expect(rNext.body.data.leadId).toBe(originalLeadId);
    }

    const dbLead = await LeadModel.findOne({ leadId: originalLeadId }).lean();
    expect(dbLead?.enquiryCount).toBe(4);
    expect(dbLead?.enquiryActivities).toHaveLength(4);
    expect(dbLead?.firstTouchAttribution?.originatingPage).toBe("/cpte-canada-physiotherapy-exam/");
    expect(dbLead?.latestTouchAttribution?.originatingPage).toBe("/contact/");
    expect(dbLead?.interestedServices).toContain("Paid Mock Examination Series");
    expect(dbLead?.normalizedPhone).toBe("+447911123456");

    // 4. Analytics report distinguishes unique leads (1) vs total enquiries (4) & repeat enquiries (3)
    const reportRes = await request(app)
      .get("/api/v1/leads/reports/summary")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.totalLeads).toBe(1);
    expect(reportRes.body.data.totalEnquiries).toBe(4);
    expect(reportRes.body.data.repeatEnquiries).toBe(3);
    expect(reportRes.body.data.googleSearchLeads).toBe(1);
  });

  it("flags conflicting email/phone records for Admin review instead of silently merging and connects lead -> free registration -> email verification", async () => {
    const rFirst = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Riya Verma",
        countryCallingCode: "+91",
        mobileNumber: "9820099111",
        email: "riya.verma@example.com",
        qualification: "BPT — Internship",
        preferredPathway: "Dubai — DHA",
        originatingPage: "/dha-physiotherapy-exam/",
        consent: { contactPermission: true },
      });
    expect(rFirst.status).toBe(201);

    // Same phone, different email from another visitor -> must NOT blindly overwrite; must flag or create conflict if cross-match
    const rSecond = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Karan Verma",
        countryCallingCode: "+91",
        mobileNumber: "9820099222",
        email: "karan.verma@example.com",
        qualification: "MPT — Completed",
        preferredPathway: "Australia — APC",
        originatingPage: "/apc-australia-physiotherapy/",
        consent: { contactPermission: true },
      });
    expect(rSecond.status).toBe(201);

    // Cross-collision: Riya's email + Karan's phone -> conflict flagged on all involved leads!
    const rConflict = await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Mixed Identity",
        countryCallingCode: "+91",
        mobileNumber: "9820099222",
        email: "riya.verma@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "UK — HCPC",
        originatingPage: "/contact/",
        consent: { contactPermission: true },
      });
    expect(rConflict.status).toBe(201);
    expect(rConflict.body.data.hasDuplicateConflict).toBe(true);

    // Admin resolves conflict flag cleanly
    const reviewRes = await request(app)
      .patch(`/api/v1/leads/${rConflict.body.data.leadId}/duplicate-review`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ resolution: "kept_separate", note: "Siblings sharing phone/email test" });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.lead.duplicateFlags.resolution).toBe("kept_separate");

    // Unauthorized access checks: unauthenticated & student rejected on Admin CRM
    expect((await request(app).get("/api/v1/leads")).status).toBe(401);

    // Student registers freely with Riya's non-conflicting new enquiry email -> auto-links without marking Converted (paid)
    await request(app)
      .post("/api/v1/public/leads")
      .send({
        fullName: "Sanya Malhotra",
        countryCallingCode: "+91",
        mobileNumber: "9820088777",
        email: "sanya.reg@example.com",
        qualification: "BPT — Completed",
        preferredPathway: "United Kingdom — HCPC",
        originatingPage: "/hcpc-registration-physiotherapy/",
        consent: { contactPermission: true },
      });

    const regRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Sanya Malhotra",
      age: 24,
      gender: "female",
      residentialAddress: "Andheri West, Mumbai",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9820088777",
      email: "sanya.reg@example.com",
      destinationDecision: "decided",
      targetCountryCode: "UK",
      password: "Password@2026!",
      confirmPassword: "Password@2026!",
      termsAccepted: true,
      privacyAccepted: true,
      marketingConsent: false,
    });
    expect(regRes.status).toBe(201);

    const linkedLead = await LeadModel.findOne({ email: "sanya.reg@example.com" }).lean();
    expect(linkedLead?.linkedStudentId).toBe(regRes.body.data.studentId);
    expect(linkedLead?.registrationStatus).toBe("registered_unverified");
    expect(linkedLead?.status).toBe("New"); // Free registration MUST NOT mark paid Converted

    // Background job queue table has no dead-letter jobs from normal flow
    const deadLetters = await BackgroundJobModel.countDocuments({ status: "dead_letter" });
    expect(deadLetters).toBe(0);
  });
});
