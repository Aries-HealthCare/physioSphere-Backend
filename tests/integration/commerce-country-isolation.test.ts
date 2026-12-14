import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { PackageItemModel } from "../../src/database/models/packageItem.model";
import { ServiceItemModel } from "../../src/database/models/serviceItem.model";
import { StudentProfileModel } from "../../src/database/models/studentProfile.model";
import { UserModel } from "../../src/database/models/user.model";
import { seedMasterCatalogue } from "../../src/database/seeds/seedCatalogue";
import { seedRoles } from "../../src/database/seeds/seedCore";
import { seedM3Data } from "../../src/database/seeds/seedExams";
import { hashPassword } from "../../src/utils/password";
import { signAccessToken } from "../../src/utils/tokens";
import { resetTestDatabase, startTestDatabase, stopTestDatabase } from "../helpers/testDb";

describe("Strict Country Isolation on Student Services & Packages", () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    await seedRoles();
    await seedM3Data();
    await seedMasterCatalogue();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it("returns empty lists for undecided students and strictly isolates country-specific packages & services for decided students", async () => {
    const passHash = await hashPassword("Student@123456");

    const undecidedUser = await UserModel.create({
      email: "undecided.iso@example.com",
      passwordHash: passHash,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: undecidedUser._id,
      studentId: "PS-2026-9901",
      fullName: "Undecided Student",
      age: 23,
      gender: "female",
      residentialAddress: "Pune, India",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876500001",
      destinationDecision: "not_decided",
      targetCountryCode: null,
      targetAuthorityCode: null,
      qrVerificationCode: "QR-UNDEC-9901",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });

    const ukUser = await UserModel.create({
      email: "uk.iso@example.com",
      passwordHash: passHash,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: ukUser._id,
      studentId: "PS-2026-9902",
      fullName: "UK Decided Student",
      age: 24,
      gender: "male",
      residentialAddress: "Mumbai, India",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876500002",
      destinationDecision: "decided",
      targetCountryCode: "UK",
      targetAuthorityCode: "HCPC",
      qrVerificationCode: "QR-UK-9902",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });

    const caUser = await UserModel.create({
      email: "ca.iso@example.com",
      passwordHash: passHash,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: true,
      status: "active",
    });
    await StudentProfileModel.create({
      userId: caUser._id,
      studentId: "PS-2026-9903",
      fullName: "Canada Decided Student",
      age: 25,
      gender: "female",
      residentialAddress: "Delhi, India",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: "9876500003",
      destinationDecision: "decided",
      targetCountryCode: "CA",
      targetAuthorityCode: "CAPR",
      targetExamCode: "CPTE_WRITTEN",
      qrVerificationCode: "QR-CA-9903",
      termsAcceptedAt: new Date(),
      privacyAcceptedAt: new Date(),
    });

    // Seed a published Canada service alongside UK/US/IE/AE services
    await ServiceItemModel.create({
      code: "CA-CAPR-CPTE-COACHING",
      name: "Canada CAPR CPTE Clinical Reasoning Coaching",
      category: "Coaching",
      description: "Live faculty-led CAPR CPTE clinical reasoning & differential diagnosis coaching.",
      countryCode: "CA",
      authorityCode: "CAPR",
      examCategory: "CPTE_WRITTEN",
      applicableGoals: ["exam_coaching", "complete_licensing", "custom_package"],
      validityDays: 120,
      validityModel: "fixed_period",
      validityStartTrigger: "confirmed_payment",
      serviceDeliveryDurationDays: 60,
      usageLimit: 1,
      eligibleForIndividualPurchase: true,
      eligibleForCustomPackage: true,
      eligibleForPredefinedPackage: true,
      prices: [
        { currency: "INR", amountMinorUnits: 1499900, taxRateBps: 1800 },
        { currency: "USD", amountMinorUnits: 18900, taxRateBps: 0 },
      ],
      status: "published",
    });

    // Publish one package in UK & one in CA
    await PackageItemModel.updateMany(
      { code: { $in: ["DIAG-CPTE_WRITTEN", "UK-HCPC-DOC-BUNDLE"] } },
      { $set: { status: "published" } }
    );

    const undecidedToken = signAccessToken({
      sub: String(undecidedUser._id),
      email: undecidedUser.email,
      accountType: "student",
      roleKeys: ["student"],
    });
    const ukToken = signAccessToken({
      sub: String(ukUser._id),
      email: ukUser.email,
      accountType: "student",
      roleKeys: ["student"],
    });
    const caToken = signAccessToken({
      sub: String(caUser._id),
      email: caUser.email,
      accountType: "student",
      roleKeys: ["student"],
    });

    // 1. Undecided student gets ZERO packages & ZERO services in strictCountry mode (even if spoofing ?countryCode=CA)
    const [unPkg, unSvc] = await Promise.all([
      request(app)
        .get("/api/v1/packages?strictCountry=true&countryCode=CA")
        .set("Authorization", `Bearer ${undecidedToken}`),
      request(app)
        .get("/api/v1/services?strictCountry=true&countryCode=CA")
        .set("Authorization", `Bearer ${undecidedToken}`),
    ]);
    expect(unPkg.status).toBe(200);
    expect(unPkg.body.data.packages).toHaveLength(0);
    expect(unSvc.status).toBe(200);
    expect(unSvc.body.data.services).toHaveLength(0);

    // 2. Canada student attempting ?countryCode=US still receives ONLY Canada packages & Canada services
    const [caPkg, caSvc] = await Promise.all([
      request(app)
        .get("/api/v1/packages?strictCountry=true&countryCode=US")
        .set("Authorization", `Bearer ${caToken}`),
      request(app)
        .get("/api/v1/services?strictCountry=true&countryCode=US")
        .set("Authorization", `Bearer ${caToken}`),
    ]);
    expect(caPkg.status).toBe(200);
    expect(caPkg.body.data.packages.length).toBeGreaterThanOrEqual(1);
    for (const p of caPkg.body.data.packages) {
      const validCa =
        p.countryCode === "CA" ||
        (Array.isArray(p.applicableCountries) && p.applicableCountries.includes("CA")) ||
        (p.countryCode == null && ["CPTE_WRITTEN", "CPTE"].includes(p.examCategory));
      expect(validCa).toBe(true);
    }

    expect(caSvc.status).toBe(200);
    expect(caSvc.body.data.services.map((s: { code: string }) => s.code)).toEqual([
      "CA-CAPR-CPTE-COACHING",
    ]);

    // 3. UK student receives ONLY UK packages & UK services (never CA, US, IE, AE, or unscoped global)
    const [ukPkg, ukSvc] = await Promise.all([
      request(app)
        .get("/api/v1/packages?strictCountry=true")
        .set("Authorization", `Bearer ${ukToken}`),
      request(app)
        .get("/api/v1/services?strictCountry=true")
        .set("Authorization", `Bearer ${ukToken}`),
    ]);
    expect(ukPkg.status).toBe(200);
    expect(ukPkg.body.data.packages.map((p: { code: string }) => p.code)).toEqual([
      "UK-HCPC-DOC-BUNDLE",
    ]);
    expect(ukSvc.status).toBe(200);
    expect(ukSvc.body.data.services.length).toBeGreaterThanOrEqual(2);
    for (const s of ukSvc.body.data.services) {
      expect(s.countryCode).toBe("UK");
    }
  });
});
