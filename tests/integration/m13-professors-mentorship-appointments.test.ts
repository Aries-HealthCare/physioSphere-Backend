import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { getSentEmails } from "../../src/config/email";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { EntitlementModel } from "../../src/database/models/entitlement.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { StudyPlanModel } from "../../src/database/models/studyPlan.model";
import { UserModel } from "../../src/database/models/user.model";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function createStudent(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName: string,
  targetCountryCode: "CA" | "US" | "AU" | "UK" | "AE" = "CA"
) {
  await request(app).post("/api/v1/auth/register").send({
    fullName,
    age: 25,
    gender: "female",
    residentialAddress: "14 MG Road, Bengaluru",
    residentialCountry: "India",
    phoneCountryCode: "+91",
    phoneNumber: "9845012345",
    email,
    destinationDecision: "decided",
    targetCountryCode,
    ...(targetCountryCode === "AE" ? { targetAuthorityCode: "DHA" } : {}),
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

  const stuProfile = await StudentProfileModel.findOne({
    userId: login.body.data.user.id,
  }).lean();

  return {
    token: login.body.data.accessToken as string,
    userId: login.body.data.user.id as string,
    studentId: stuProfile!.studentId,
  };
}

async function createStaff(
  roleKey: string,
  emailPrefix: string,
  fullName: string,
  assignedCountryCodes: string[] = []
) {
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
    designation: roleKey === "professor" ? "Senior Professor" : "Clinical Mentor",
    department: "Academic Faculty",
    assignedCountryCodes,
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

describe("M13 Professors, Mentorship, Classes & Google Meet", () => {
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

  it("updates faculty profiles/availability, isolates available professionals by country, and reports unconfigured Google OAuth honestly", async () => {
    const superAdmin = await createStaff("super_admin", "sa.m13", "Super Admin");
    const caProf = await createStaff("professor", "prof.ca", "Dr. Arjun Mehta", ["CA", "US"]);
    const ukMentor = await createStaff("mentor", "mentor.uk", "Dr. Hannah Clark", ["UK"]);

    const patchProf = await request(app)
      .patch(`/api/v1/mentors/${caProf.userId}/profile`)
      .set("Authorization", `Bearer ${caProf.token}`)
      .send({
        qualifications: "MPT Cardiopulmonary, PhD Rehab Science",
        experienceYears: 11,
        specialisations: ["Cardiopulmonary ICU", "CPTE Case Prep"],
        supportedExamCategories: ["CPTE_WRITTEN", "NPTE"],
        subjects: ["Cardiopulmonary", "Differential Diagnosis"],
        consultationFeeMinorUnits: 119900,
        timezone: "Asia/Kolkata",
        availabilitySlots: [
          { dayOfWeek: 1, startTime: "10:00", endTime: "13:00", isActive: true },
          { dayOfWeek: 3, startTime: "14:00", endTime: "17:00", isActive: true },
        ],
      });
    expect(patchProf.status).toBe(200);
    expect(patchProf.body.data.profile.qualifications).toContain("MPT Cardiopulmonary");
    expect(patchProf.body.data.profile.availabilitySlots).toHaveLength(2);

    const gcalStatus = await request(app)
      .get("/api/v1/mentors/google-calendar/status")
      .set("Authorization", `Bearer ${caProf.token}`);
    expect(gcalStatus.status).toBe(200);
    expect(gcalStatus.body.data.serverConfigured).toBe(false);
    expect(gcalStatus.body.data.connected).toBe(false);

    const authUrlRes = await request(app)
      .get("/api/v1/mentors/google-calendar/auth-url")
      .set("Authorization", `Bearer ${caProf.token}`);
    expect(authUrlRes.status).toBe(400);
    expect(authUrlRes.body.error.code).toBe("GOOGLE_OAUTH_NOT_CONFIGURED");

    const studentCA = await createStudent(app, "ca.m13@example.com", "Riya Kapoor", "CA");
    const availRes = await request(app)
      .get("/api/v1/mentors/available")
      .set("Authorization", `Bearer ${studentCA.token}`);
    expect(availRes.status).toBe(200);
    const names = availRes.body.data.professionals.map((p: { fullName: string }) => p.fullName);
    expect(names).toContain("Dr. Arjun Mehta");
    expect(names).not.toContain("Dr. Hannah Clark");

    const dirRes = await request(app)
      .get("/api/v1/mentors")
      .set("Authorization", `Bearer ${superAdmin.token}`);
    expect(dirRes.status).toBe(200);
    const serialized = JSON.stringify(dirRes.body.data.mentors);
    expect(serialized).not.toContain("encryptedAccessToken");
    expect(serialized).not.toContain("encryptedRefreshToken");
    void ukMentor;
  });

  it("consumes consultation credits, prevents overlapping bookings, tracks honest Meet/WhatsApp statuses, and supports rescheduling", async () => {
    const prof = await createStaff("professor", "prof.sched", "Dr. Kavita Rao", ["CA"]);
    const stu1 = await createStudent(app, "stu1.sched@example.com", "Aarav Nair", "CA");
    const stu2 = await createStudent(app, "stu2.sched@example.com", "Nisha Patel", "CA");

    const creditEnt = await EntitlementModel.create({
      studentUserId: stu1.userId,
      studentId: stu1.studentId,
      sourceItemCode: "CONSULT-INTRO-PACK",
      serviceCode: "CONSULT-INTRO-PACK",
      serviceName: "One-on-One Strategy Consultation Credit",
      entitlementType: "service",
      deliveryWorkflowType: "consultation",
      portalFeatures: ["appointments", "country_consultation"],
      totalCredits: 2,
      usedCredits: 0,
      remainingCredits: 2,
      purchasedQuantity: 1,
      validityDays: 90,
      validUntil: new Date(Date.now() + 90 * 86400_000),
      status: "active",
    });

    const slot1 = new Date(Date.now() + 48 * 60 * 60_000);
    slot1.setMinutes(0, 0, 0);

    const bookRes = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${stu1.token}`)
      .send({
        hostUserId: prof.userId,
        consultationType: "exam_strategy",
        topic: "CPTE Ethics & Jurisprudence Blueprint",
        scheduledFor: slot1.toISOString(),
        durationMinutes: 45,
        timezone: "Asia/Kolkata",
        useConsultationCredit: true,
        studentNotes: "Need help structuring ethics vignettes.",
      });
    expect(bookRes.status).toBe(201);
    const appt = bookRes.body.data.appointment;
    expect(appt.billingStatus).toBe("credit_applied");
    expect(appt.googleMeetStatus).toBe("not_configured");
    expect(appt.meetingUrl).toBe("");
    expect(appt.notificationDelivery.whatsappStatus).toBe("skipped_unconfigured");

    const updatedEnt = await EntitlementModel.findById(creditEnt._id).lean();
    expect(updatedEnt?.remainingCredits).toBe(1);
    expect(updatedEnt?.usedCredits).toBe(1);

    // Overlapping slot for another student with same host MUST fail 409
    const overlapSlot = new Date(slot1.getTime() + 15 * 60_000);
    const conflictRes = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${stu2.token}`)
      .send({
        hostUserId: prof.userId,
        consultationType: "clinical_mentorship",
        topic: "Conflicting Slot Booking",
        scheduledFor: overlapSlot.toISOString(),
        durationMinutes: 45,
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe("APPOINTMENT_TIME_CONFLICT");

    // Non-overlapping slot succeeds, then rescheduling onto stu1's slot fails 409
    const freeSlot = new Date(slot1.getTime() + 120 * 60_000);
    const book2 = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${stu2.token}`)
      .send({
        hostUserId: prof.userId,
        consultationType: "clinical_mentorship",
        topic: "Neurological Assessment Session",
        scheduledFor: freeSlot.toISOString(),
        durationMinutes: 45,
      });
    expect(book2.status).toBe(201);
    const appt2Id = book2.body.data.appointment._id;

    const badResched = await request(app)
      .patch(`/api/v1/appointments/${appt2Id}/reschedule`)
      .set("Authorization", `Bearer ${stu2.token}`)
      .send({ scheduledFor: slot1.toISOString() });
    expect(badResched.status).toBe(409);

    const newFreeSlot = new Date(slot1.getTime() + 180 * 60_000);
    const goodResched = await request(app)
      .patch(`/api/v1/appointments/${appt2Id}/reschedule`)
      .set("Authorization", `Bearer ${stu2.token}`)
      .send({ scheduledFor: newFreeSlot.toISOString() });
    expect(goodResched.status).toBe(200);
    expect(goodResched.body.data.appointment.rescheduleCount).toBe(1);
  });

  it("publishes consultation reports isolating confidential internalNotes from students and updates teaching reports", async () => {
    const superAdmin = await createStaff("super_admin", "sa.rep", "Admin Lead");
    const mentor = await createStaff("mentor", "mentor.rep", "Dr. Neha Kapoor", ["CA"]);
    const student = await createStudent(app, "stu.rep@example.com", "Karan Joshi", "CA");

    await request(app)
      .post("/api/v1/mentors/assignments")
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({
        studentUserId: student.userId,
        mentorUserId: mentor.userId,
        assignmentRole: "clinical_mentor",
      });

    const slot = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    const booked = await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${mentor.token}`)
      .send({
        studentUserId: student.userId,
        hostUserId: mentor.userId,
        topic: "Mock 01 Post-Exam Remediation",
        scheduledFor: slot,
        durationMinutes: 60,
      });
    expect(booked.status).toBe(201);
    const apptId = booked.body.data.appointment._id;

    const reportRes = await request(app)
      .post(`/api/v1/appointments/${apptId}/report`)
      .set("Authorization", `Bearer ${mentor.token}`)
      .send({
        studentVisibleRecommendations:
          "Focus daily 45-minute drills on Cardiopulmonary ABG interpretation and red-flag triage.",
        internalNotes: "CONFIDENTIAL_INTERNAL_OBSERVATION: Student rushes differential questions.",
        weakSubjects: ["Cardiopulmonary", "Electrotherapy"],
        assignedTasks: ["Complete 25 Cardiopulmonary Practice MCQs", "Review ABG Reference Guide"],
        recommendedServiceCodes: ["CPTE-COACH-01"],
        markCompleted: true,
        createStudyTasks: true,
      });
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.appointment.status).toBe("completed");
    expect(reportRes.body.data.appointment.consultationReport.published).toBe(true);

    // Student fetches appointments: MUST see public report, MUST NEVER see confidential internalNotes
    const studentFetch = await request(app)
      .get("/api/v1/appointments")
      .set("Authorization", `Bearer ${student.token}`);
    expect(studentFetch.status).toBe(200);
    const stuAppt = studentFetch.body.data.appointments[0];
    expect(stuAppt.consultationReport.studentVisibleRecommendations).toContain(
      "Cardiopulmonary ABG interpretation"
    );
    expect(stuAppt.internalNotes).toBeUndefined();
    expect(JSON.stringify(stuAppt)).not.toContain("CONFIDENTIAL_INTERNAL_OBSERVATION");

    // Verify StudyPlan tasks were automatically created from assignedTasks
    const plan = await StudyPlanModel.findOne({ studentUserId: student.userId }).lean();
    expect(plan).toBeTruthy();
    expect(plan?.tasks.some((t) => t.title.includes("Cardiopulmonary Practice MCQs"))).toBe(true);

    // Verify real DB aggregation on GET /api/v1/mentors/reports
    const repRes = await request(app)
      .get("/api/v1/mentors/reports")
      .set("Authorization", `Bearer ${superAdmin.token}`);
    expect(repRes.status).toBe(200);
    expect(repRes.body.data.summary.totalCompletedCalls).toBeGreaterThanOrEqual(1);
    expect(repRes.body.data.summary.totalPublishedReports).toBeGreaterThanOrEqual(1);
  });

  it("supports coaching online class sessions, study materials, and assignments", async () => {
    const superAdmin = await createStaff("super_admin", "sa.cls", "Super Admin", []);
    const prof = await createStaff("professor", "prof.cls", "Dr. Arjun Mehta", ["CA"]);
    const student = await createStudent(app, "stu.cls@example.com", "Meera Sen", "CA");

    const progRes = await request(app)
      .post("/api/v1/coaching")
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({
        code: "CPTE-LIVE-101",
        title: "CPTE Clinical Reasoning Live Batch",
        examCategory: "CPTE_WRITTEN",
        description: "Faculty-led live interactive cohorts with case workshops and assignments.",
        scheduleSummary: "Tue & Thu 7:00 PM IST",
        mentorUserId: prof.userId,
        status: "active",
      });
    expect(progRes.status).toBe(201);
    const progId = progRes.body.data.programme._id;

    const enrollRes = await request(app)
      .post(`/api/v1/coaching/${progId}/enroll`)
      .set("Authorization", `Bearer ${superAdmin.token}`)
      .send({ studentUserId: student.userId });
    expect(enrollRes.status).toBe(200);

    const sessRes = await request(app)
      .post(`/api/v1/coaching/${progId}/sessions`)
      .set("Authorization", `Bearer ${prof.token}`)
      .send({
        title: "Module 1: Neuro Rehabilitation Case Drill",
        scheduledAt: new Date(Date.now() + 72 * 60 * 60_000).toISOString(),
        durationMinutes: 90,
        topic: "Upper Motor Neuron vs Lower Motor Neuron localisation",
      });
    expect(sessRes.status).toBe(201);
    expect(sessRes.body.data.programme.sessions).toHaveLength(1);

    const matRes = await request(app)
      .post(`/api/v1/coaching/${progId}/materials`)
      .set("Authorization", `Bearer ${prof.token}`)
      .send({
        title: "CPTE Ethics & Informed Consent Slide Deck",
        resourceType: "slides",
        url: "https://physiosphere.example.com/materials/cpte-ethics.pdf",
        description: "Annotated case law slides for Week 1.",
      });
    expect(matRes.status).toBe(201);
    expect(matRes.body.data.programme.materials).toHaveLength(1);

    const assignRes = await request(app)
      .post(`/api/v1/coaching/${progId}/assignments`)
      .set("Authorization", `Bearer ${prof.token}`)
      .send({
        title: "SOAP Note Critique Assignment #1",
        instructions: "Submit a structured safety assessment for the acute stroke vignette.",
        dueDate: new Date(Date.now() + 5 * 24 * 60 * 60_000).toISOString(),
        maxScore: 50,
      });
    expect(assignRes.status).toBe(201);
    expect(assignRes.body.data.programme.assignments).toHaveLength(1);

    const stuFetch = await request(app)
      .get("/api/v1/coaching")
      .set("Authorization", `Bearer ${student.token}`);
    expect(stuFetch.status).toBe(200);
    const enrolled = stuFetch.body.data.programmes.find(
      (p: { code: string }) => p.code === "CPTE-LIVE-101"
    );
    expect(enrolled.isEnrolled).toBe(true);
    expect(enrolled.sessions).toHaveLength(1);
    expect(enrolled.materials).toHaveLength(1);
    expect(enrolled.assignments).toHaveLength(1);
  });
});
