import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function registerUndecidedStudent(app: ReturnType<typeof createApp>) {
  const reg = await request(app).post("/api/v1/auth/register").send({
    fullName: "Dr. Meera Iyer",
    age: 25,
    gender: "female",
    residentialAddress: "14 Anna Nagar, Chennai",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9840011223",
    email: "meera.iyer@example.com",
    destinationDecision: "not_decided",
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
    email: "meera.iyer@example.com",
    password: "StrongPassword#2026",
  });

  return {
    studentId: reg.body.data.studentId as string,
    accessToken: login.body.data.accessToken as string,
  };
}

describe("M2 Digital Student ID, Countries Discovery & Paid Consultation", () => {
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

  it("exposes opaque revocable Student ID verification without leaking PII", async () => {
    const student = await registerUndecidedStudent(app);

    const cardRes = await request(app)
      .get("/api/v1/students/me/id-card")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(cardRes.status).toBe(200);
    const oldQrCode = cardRes.body.data.card.qrVerificationCode as string;
    expect(cardRes.body.data.card.disclaimer).toContain("Not a professional licence");

    const publicVerify = await request(app).get(
      `/api/v1/public/verify-student-id/${oldQrCode}`
    );
    expect(publicVerify.status).toBe(200);
    expect(publicVerify.body.data.studentId).toBe(student.studentId);
    expect(publicVerify.body.data.displayName).toBe("Dr. Meera Iyer");
    expect(JSON.stringify(publicVerify.body.data)).not.toContain("meera.iyer@example.com");
    expect(JSON.stringify(publicVerify.body.data)).not.toContain("9840011223");
    expect(JSON.stringify(publicVerify.body.data)).not.toContain("Anna Nagar");

    // Rotate QR code invalidates previous code
    const rotateRes = await request(app)
      .post("/api/v1/students/me/id-card/rotate-qr")
      .set("Authorization", `Bearer ${student.accessToken}`);
    expect(rotateRes.status).toBe(200);
    const newQrCode = rotateRes.body.data.qrVerificationCode as string;
    expect(newQrCode).not.toBe(oldQrCode);

    const oldCheck = await request(app).get(
      `/api/v1/public/verify-student-id/${oldQrCode}`
    );
    expect(oldCheck.status).toBe(404);

    const newCheck = await request(app).get(
      `/api/v1/public/verify-student-id/${newQrCode}`
    );
    expect(newCheck.status).toBe(200);
  });

  it("lists seeded countries/authorities, compares countries, manages consultation fees, and activates destination pathway", async () => {
    const student = await registerUndecidedStudent(app);

    const countriesRes = await request(app).get("/api/v1/countries");
    expect(countriesRes.status).toBe(200);
    expect(countriesRes.body.data.countries).toHaveLength(6);

    const compareRes = await request(app).get("/api/v1/countries/compare?codes=UK,AU,CA");
    expect(compareRes.status).toBe(200);
    expect(compareRes.body.data.comparison).toHaveLength(3);
    const auEntry = compareRes.body.data.comparison.find(
      (c: { authorityCode: string }) => c.authorityCode === "APC"
    );
    expect(auEntry.serviceScopeNote).toContain("Written Theory only");

    // Default consultation fee ₹499 (49900 paise)
    const configRes = await request(app).get("/api/v1/consultations/config");
    expect(configRes.status).toBe(200);
    expect(configRes.body.data.feeMinorUnits).toBe(49900);

    // Submit consultation request -> awaiting payment, appointment scheduling blocked until paid
    const consultRes = await request(app)
      .post("/api/v1/consultations")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({
        qualifications: "BPT (4.5 years)",
        graduationYear: 2023,
        university: "TN Dr. MGR Medical University",
        internshipDetails: "6 months multispecialty hospital rotation",
        professionalExperience: "2 years outpatient ortho",
        professionalRegistration: "IAP Member",
        englishProficiency: "IELTS 7.0 overall",
        preferredDestinations: ["UK", "IE"],
        budget: "INR 3–5 Lakhs",
        expectedTimeline: "6–9 months",
        careerObjectives: "Practice neuro/MSK physiotherapy in UK or Ireland.",
      });
    expect(consultRes.status).toBe(201);
    const reqId = consultRes.body.data.consultation.requestId as string;
    expect(consultRes.body.data.consultation.paymentStatus).toBe("pending_payment");

    const blockedSchedule = await request(app)
      .patch(`/api/v1/consultations/${reqId}/schedule`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ appointmentAt: new Date(Date.now() + 86400000).toISOString() });
    expect(blockedSchedule.status).toBe(400);
    expect(blockedSchedule.body.error.code).toBe("PAYMENT_REQUIRED");

    // Admin marks consultation paid and assigns recommendation
    const adminUser = await UserModel.create({
      email: "counsellor@physiosphere.in",
      passwordHash: await hashPassword("AdminPass#2026"),
      accountType: "admin",
      roleKeys: ["country_counsellor"],
      emailVerified: true,
      status: "active",
      mfaEnabled: true,
    });
    await AdminProfileModel.create({ userId: adminUser._id, fullName: "Counsellor" });
    const adminToken = signAccessToken({
      sub: String(adminUser._id),
      email: adminUser.email,
      accountType: "admin",
      roleKeys: ["country_counsellor"],
    });

    const adminUpdate = await request(app)
      .patch(`/api/v1/consultations/admin/${reqId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        paymentStatus: "paid",
        recommendedCountryCode: "UK",
        recommendedAuthorityCode: "HCPC",
        counsellorRecommendations: "UK HCPC fits your experience profile best.",
      });
    expect(adminUpdate.status).toBe(200);

    // Student can now schedule appointment and select destination (activating UK-HCPC pathway)
    const scheduleOk = await request(app)
      .patch(`/api/v1/consultations/${reqId}/schedule`)
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ appointmentAt: new Date(Date.now() + 86400000).toISOString() });
    expect(scheduleOk.status).toBe(200);

    const selectDest = await request(app)
      .post("/api/v1/students/me/destination")
      .set("Authorization", `Bearer ${student.accessToken}`)
      .send({ targetCountryCode: "UK" });
    expect(selectDest.status).toBe(200);
    expect(selectDest.body.data.pathway.authorityCode).toBe("HCPC");
  });
});
