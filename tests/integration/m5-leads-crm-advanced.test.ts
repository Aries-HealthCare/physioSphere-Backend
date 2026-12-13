import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { AdminProfileModel } from "../../src/database/models/adminProfile.model";
import { LeadModel } from "../../src/database/models/lead.model";
import { OrderModel } from "../../src/database/models/order.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

async function seedAdminUser(email: string, roleKey = "super_admin") {
  const user = await UserModel.create({
    email,
    passwordHash: await hashPassword("AdminStrong#2026"),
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
    employeeCode: "EMP-M5-01",
    fullName: "Counsellor Lead Admin",
    department: "Admissions",
    designation: "Admission Manager",
    assignedCountryCodes: [],
    isActive: true,
  });
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    accountType: "admin",
    roleKeys: [roleKey],
  });
}

describe("Module 05 — Lead CRM: Manual Entry, CSV Import, Duplicate Prevention, Auto Follow-Up Tasks & Student Linkage", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
  });

  it("creates manual leads with automatic follow-up task, prevents duplicates, and handles bulk CSV import", async () => {
    const token = await seedAdminUser("admin.leads@physiosphere.in");

    // 1. Manual admin lead entry with nextFollowUpAt auto-creates a follow-up task
    const followUpIso = new Date(Date.now() + 48 * 3600_000).toISOString();
    const createRes = await request(app)
      .post("/api/v1/leads/admin")
      .set("Authorization", `Bearer ${token}`)
      .send({
        fullName: "Ananya Deshmukh",
        email: "ananya.lead@example.in",
        normalizedPhone: "+919822334455",
        cityState: "Pune",
        qualification: "BPT",
        preferredPathway: "Australia APC",
        leadSource: "cold_calling",
        interestedServices: ["APC Coaching", "Mock Pack"],
        recommendedPackageCode: "AU-APC-PRO",
        expectedPurchaseAmountInr: 45000,
        nextFollowUpAt: followUpIso,
      });

    expect(createRes.status).toBe(201);
    const createdLead = createRes.body.data.lead;
    expect(createdLead.leadSource).toBe("cold_calling");
    expect(createdLead.recommendedPackageCode).toBe("AU-APC-PRO");
    expect(createdLead.expectedPurchaseAmountInr).toBe(45000);
    expect(createdLead.tasks.length).toBe(1);
    expect(createdLead.tasks[0].status).toBe("open");

    // 2. Duplicate prevention returns 409 Conflict
    const dupRes = await request(app)
      .post("/api/v1/leads/admin")
      .set("Authorization", `Bearer ${token}`)
      .send({
        fullName: "Ananya Duplicate",
        email: "ananya.lead@example.in",
        normalizedPhone: "+919999999999",
        qualification: "BPT",
        preferredPathway: "Canada CPTE",
      });
    expect(dupRes.status).toBe(409);

    // 3. Bulk CSV import handles new rows, DB duplicates, intra-CSV duplicates & invalid rows
    const csvText = [
      "fullName,email,normalizedPhone,qualification,preferredPathway,cityState",
      "Vikram Joshi,vikram.csv@example.in,+919811112222,MPT,UK HCPC,Mumbai",
      "Ananya Again,ananya.lead@example.in,+919822334455,BPT,Australia APC,Pune",
      "Vikram Repeat,vikram.csv@example.in,+919811112222,MPT,UK HCPC,Mumbai",
      "Bad Row,not-an-email,123,BPT,UK HCPC,Delhi",
    ].join("\n");

    const importRes = await request(app)
      .post("/api/v1/leads/admin/import")
      .set("Authorization", `Bearer ${token}`)
      .send({ csvText });

    expect(importRes.status).toBe(201);
    expect(importRes.body.data.importedCount).toBe(1);
    expect(importRes.body.data.duplicateCount).toBe(2);
    expect(importRes.body.data.invalidCount).toBe(1);

    // 4. PATCH lead updates future prospect fields & auto-creates task when followUp date added
    const patchRes = await request(app)
      .patch(`/api/v1/leads/${importRes.body.data.createdLeadIds[0]}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        status: "FutureProspect",
        nonConversionReason: "Preparing IELTS until Q2",
        expectedPurchaseAmountInr: 29000,
        nextFollowUpAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.lead.isFutureProspect).toBe(true);
    expect(patchRes.body.data.lead.nonConversionReason).toBe("Preparing IELTS until Q2");
    expect(patchRes.body.data.lead.tasks.length).toBe(1);
  });

  it("links registered students automatically to matching lead records and identifies unconverted students", async () => {
    const token = await seedAdminUser("admin.prospects@physiosphere.in");

    // 1. Capture public enquiry lead first
    const leadRes = await request(app).post("/api/v1/leads").send({
      fullName: "Kiran Patel",
      normalizedPhone: "+919870001122",
      email: "kiran.prospect@example.in",
      qualification: "BPT",
      preferredPathway: "Canada CPTE",
    });
    expect(leadRes.status).toBe(201);

    // 2. Register student with the same email -> automatically links lead record
    const regRes = await request(app).post("/api/v1/auth/register").send({
      fullName: "Kiran Patel",
      age: 25,
      gender: "male",
      residentialAddress: "11 SG Highway, Ahmedabad",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9870001122",
      email: "kiran.prospect@example.in",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      password: "StrongPassword#2026",
      confirmPassword: "StrongPassword#2026",
      termsAccepted: true,
      privacyAccepted: true,
    });
    expect(regRes.status).toBe(201);
    const kiranStudentId = regRes.body.data.studentId as string;

    const linkedLead = await LeadModel.findOne({ email: "kiran.prospect@example.in" }).lean();
    expect(linkedLead?.linkedStudentId).toBe(kiranStudentId);

    // 3. Seed a paying student who MUST be excluded from /leads/prospects/unconverted
    const paidUser = await UserModel.create({
      email: "paid.student@example.in",
      passwordHash: await hashPassword("StudentStrong#2026"),
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: paidUser._id,
      studentId: "PS-PAID-001",
      fullName: "Paid Scholar",
      age: 26,
      gender: "female",
      residentialAddress: "20 Park Street",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9870009999",
      destinationDecision: "decided",
      targetCountryCode: "AU",
      qrVerificationCode: "QR-PAID-001",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });
    await OrderModel.create({
      orderNumber: "ORD-M5-PAID",
      studentUserId: paidUser._id,
      studentId: "PS-PAID-001",
      currency: "INR",
      purchaseModel: "individual_service",
      items: [
        {
          itemType: "service",
          itemCode: "AU-PACK",
          itemName: "AU Pack",
          quantity: 1,
          unitAmountMinorUnits: 500000,
          taxRateBps: 0,
        },
      ],
      subtotalMinorUnits: 500000,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: 500000,
      status: "paid",
      paidAt: new Date(),
    });

    const prosRes = await request(app)
      .get("/api/v1/leads/prospects/unconverted")
      .set("Authorization", `Bearer ${token}`);

    expect(prosRes.status).toBe(200);
    const ids = (prosRes.body.data.unconvertedStudents as { studentId: string; linkedLeadId: string | null }[])
      .map((s) => s.studentId);
    expect(ids).toContain(kiranStudentId);
    expect(ids).not.toContain("PS-PAID-001");

    const kiranRow = prosRes.body.data.unconvertedStudents.find(
      (s: { studentId: string }) => s.studentId === kiranStudentId
    );
    expect(kiranRow.linkedLeadId).toBe(leadRes.body.data.leadId);
  });
});
