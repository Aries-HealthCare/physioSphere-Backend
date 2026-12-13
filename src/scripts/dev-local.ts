/**
 * Safe ephemeral local development/staging server using MongoMemoryReplSet.
 * NEVER connects to MongoDB Atlas production or processes live Razorpay transactions.
 */
process.env.NODE_ENV = "development";
process.env.EMAIL_PROVIDER = "memory";
process.env.PORT = process.env.PORT || "4000";
process.env.CORS_ALLOWED_ORIGINS =
  process.env.CORS_ALLOWED_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000";
process.env.FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";
process.env.STUDENT_PORTAL_URL = process.env.STUDENT_PORTAL_URL || "http://localhost:3000/student";
process.env.ADMIN_PORTAL_URL = process.env.ADMIN_PORTAL_URL || "http://localhost:3000/admin";
process.env.PUBLIC_API_URL = process.env.PUBLIC_API_URL || "http://localhost:4000";

import { MongoMemoryReplSet } from "mongodb-memory-server";
import * as OTPAuth from "otpauth";
import { createApp } from "../app";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { runMigrations } from "../database/migrations";
import { AdminProfileModel } from "../database/models/adminProfile.model";
import { AppointmentModel } from "../database/models/appointment.model";
import { CoachingProgrammeModel } from "../database/models/coachingProgramme.model";
import { ContentItemModel } from "../database/models/contentItem.model";
import { EntitlementModel } from "../database/models/entitlement.model";
import { ExaminationModel } from "../database/models/examination.model";
import { ExaminationAttemptModel } from "../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../database/models/examinationResult.model";
import { InvoiceModel } from "../database/models/invoice.model";
import { LeadModel } from "../database/models/lead.model";
import { MentorAssignmentModel } from "../database/models/mentorAssignment.model";
import { OrderModel } from "../database/models/order.model";
import { PaymentModel } from "../database/models/payment.model";
import { StudentDocumentModel } from "../database/models/studentDocument.model";
import { StudentProfileModel } from "../database/models/studentProfile.model";
import { SupportTicketModel } from "../database/models/supportTicket.model";
import { UserModel } from "../database/models/user.model";
import { seedRoles } from "../database/seeds/seedCore";
import { seedM3Data } from "../database/seeds/seedExams";
import { seedM4Data } from "../database/seeds/seedOperations";
import { seedM2Data } from "../database/seeds/seedPathways";
import { instantiateStudentPathway } from "../modules/pathways/pathways.service";
import { encryptText } from "../utils/crypto";
import { logger } from "../utils/logger";
import { hashPassword } from "../utils/password";
import { sha256Hex } from "../utils/tokens";

const LOCAL_DEV_TOTP_BASE32 = "JBSWY3DPEHPK3PXP";
const LOCAL_RECOVERY_CODES = [
  "LOCAL-11111",
  "LOCAL-22222",
  "LOCAL-33333",
  "LOCAL-44444",
  "LOCAL-55555",
  "LOCAL-66666",
  "LOCAL-77777",
  "LOCAL-88888",
  "LOCAL-99999",
];

async function seedLocalDevFixtures() {
  const existingAdmin = await UserModel.findOne({ email: "superadmin@physiosphere.in" }).lean();
  if (existingAdmin) return;

  const adminPass = await hashPassword("Admin@123456");
  const studentPass = await hashPassword("Student@123456");
  const recoveryHashes = LOCAL_RECOVERY_CODES.map((c) => sha256Hex(c));

  // 1. Super Admin (with real encrypted local TOTP secret + single-use recovery hashes)
  const adminUser = await UserModel.create({
    email: "superadmin@physiosphere.in",
    passwordHash: adminPass,
    accountType: "admin",
    roleKeys: ["super_admin"],
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
    mfaSecretEncrypted: encryptText(LOCAL_DEV_TOTP_BASE32),
    mfaRecoveryCodesHash: recoveryHashes,
    lastLoginAt: new Date(),
  });

  await AdminProfileModel.create({
    userId: adminUser._id,
    employeeCode: "EMP-0001",
    username: "superadmin",
    fullName: "Dr. Khyati M. Shah",
    department: "Executive",
    designation: "Founder & Super Administrator",
    assignedCountryCodes: ["UK", "US", "CA", "AU", "IE", "AE"],
    isActive: true,
  });

  // 1a. Hidden Platform Owner (Above Super Admin — invisible to staff, mentors & regular admins)
  const hiddenOwner = await UserModel.create({
    email: "ariesxpert@gmail.com",
    passwordHash: adminPass,
    accountType: "admin",
    roleKeys: ["super_admin"],
    isHiddenOwner: true,
    emailVerified: true,
    emailVerifiedAt: new Date(),
    status: "active",
    mfaRequired: true,
    mfaEnabled: true,
    mfaSecretEncrypted: encryptText(LOCAL_DEV_TOTP_BASE32),
    mfaRecoveryCodesHash: recoveryHashes,
    lastLoginAt: new Date(),
  });

  await AdminProfileModel.create({
    userId: hiddenOwner._id,
    fullName: "Akshay Patel",
    department: "Executive Oversight",
    designation: "Platform Owner",
    assignedCountryCodes: [],
    isActive: true,
  });

  // 1b. Seed Role-Specific Employee Accounts across all 7 employee workspaces
  const staffSeeds = [
    {
      email: "professor@physiosphere.in",
      roleKey: "professor",
      employeeCode: "EMP-0002",
      username: "prof.arjun",
      fullName: "Dr. Arjun Mehta",
      department: "Academics & Coaching",
      designation: "Senior Physiotherapy Professor",
      assignedCountryCodes: ["CA", "US", "AU"],
      qualifications: "MPT Musculoskeletal, PhD Rehab Science",
      experienceYears: 12,
      specialisations: ["CPTE Case Reasoning", "NPTE Spine & Ortho", "APC Written Prep"],
      supportedExamCategories: ["CPTE_WRITTEN", "NPTE", "APC_WRITTEN"],
      subjects: ["Musculoskeletal", "Neurological", "Clinical Reasoning"],
      consultationFeeMinorUnits: 99900,
      timezone: "Asia/Kolkata",
      availabilitySlots: [
        { dayOfWeek: 1, startTime: "10:00", endTime: "13:00", isActive: true },
        { dayOfWeek: 3, startTime: "14:00", endTime: "18:00", isActive: true },
        { dayOfWeek: 5, startTime: "11:00", endTime: "15:00", isActive: true },
      ],
    },
    {
      email: "mentor@physiosphere.in",
      roleKey: "mentor",
      employeeCode: "EMP-0003",
      username: "mentor.neha",
      fullName: "Dr. Neha Kapoor",
      department: "Mentorship & Pathways",
      designation: "Lead International Career Mentor",
      assignedCountryCodes: ["CA", "UK", "AU"],
      qualifications: "MPT Cardiopulmonary & ICU Rehab",
      experienceYears: 9,
      specialisations: ["Credentialing Strategy", "Study Planning", "Cardiopulmonary Prep"],
      supportedExamCategories: ["CPTE_WRITTEN", "APC_WRITTEN", "DHA"],
      subjects: ["Cardiopulmonary", "Ethics & Jurisprudence"],
      consultationFeeMinorUnits: 99900,
      timezone: "Asia/Kolkata",
      availabilitySlots: [
        { dayOfWeek: 2, startTime: "09:30", endTime: "13:30", isActive: true },
        { dayOfWeek: 4, startTime: "15:00", endTime: "19:00", isActive: true },
      ],
    },
    {
      email: "counsellor@physiosphere.in",
      roleKey: "counselor",
      employeeCode: "EMP-0004",
      username: "rohan.admissions",
      fullName: "Rohan Verma",
      department: "Admissions & Counselling",
      designation: "Senior Career Counsellor",
      assignedCountryCodes: [] as string[],
    },
    {
      email: "finance@physiosphere.in",
      roleKey: "finance_manager",
      employeeCode: "EMP-0005",
      username: "priya.finance",
      fullName: "Priya Nair",
      department: "Finance & Accounts",
      designation: "Finance Manager",
      assignedCountryCodes: [] as string[],
    },
    {
      email: "exammanager@physiosphere.in",
      roleKey: "examination_manager",
      employeeCode: "EMP-0006",
      username: "vikram.exams",
      fullName: "Dr. Vikram Deshmukh",
      department: "Assessment & Question Bank",
      designation: "Examination Manager",
      assignedCountryCodes: [] as string[],
    },
    {
      email: "docs@physiosphere.in",
      roleKey: "documentation_executive",
      employeeCode: "EMP-0007",
      username: "meera.docs",
      fullName: "Meera Iyer",
      department: "Compliance & Licensing Docs",
      designation: "Documentation Executive",
      assignedCountryCodes: ["UK", "IE"],
    },
    {
      email: "support@physiosphere.in",
      roleKey: "support_executive",
      employeeCode: "EMP-0008",
      username: "kabir.support",
      fullName: "Kabir Sharma",
      department: "Student Success & Helpdesk",
      designation: "Support Executive",
      assignedCountryCodes: [] as string[],
    },
  ];

  const createdStaffByRole: Record<string, typeof adminUser._id> = {};
  for (const s of staffSeeds) {
    const u = await UserModel.create({
      email: s.email,
      passwordHash: adminPass,
      accountType: "admin",
      roleKeys: [s.roleKey],
      emailVerified: true,
      emailVerifiedAt: new Date(),
      status: "active",
      mfaRequired: true,
      mfaEnabled: true,
      mfaSecretEncrypted: encryptText(LOCAL_DEV_TOTP_BASE32),
      mfaRecoveryCodesHash: recoveryHashes,
      lastLoginAt: new Date(),
    });
    await AdminProfileModel.create({
      userId: u._id,
      employeeCode: s.employeeCode,
      username: s.username,
      fullName: s.fullName,
      department: s.department,
      designation: s.designation,
      assignedCountryCodes: s.assignedCountryCodes,
      qualifications: (s as { qualifications?: string }).qualifications ?? "",
      experienceYears: (s as { experienceYears?: number }).experienceYears ?? 0,
      specialisations: (s as { specialisations?: string[] }).specialisations ?? [],
      supportedExamCategories:
        (s as { supportedExamCategories?: string[] }).supportedExamCategories ?? [],
      subjects: (s as { subjects?: string[] }).subjects ?? [],
      consultationFeeMinorUnits:
        (s as { consultationFeeMinorUnits?: number }).consultationFeeMinorUnits ?? 99900,
      timezone: (s as { timezone?: string }).timezone ?? "Asia/Kolkata",
      availabilitySlots:
        (s as {
          availabilitySlots?: Array<{
            dayOfWeek: number;
            startTime: string;
            endTime: string;
            isActive: boolean;
          }>;
        }).availabilitySlots ?? [],
      isActive: true,
    });
    createdStaffByRole[s.roleKey] = u._id;
  }

  // 2. Representative Students across countries
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);

  const studentFixtures = [
    {
      email: "student.ca@physiosphere.in",
      studentId: "PS-2026-0001",
      fullName: "Aarav Mehta",
      country: "CA" as const,
      authority: "CAPR" as const,
      exam: "CPTE_WRITTEN",
      decision: "decided" as const,
      goal: "complete_licensing" as const,
      verified: true,
      daysBack: 2,
    },
    {
      email: "student.uk@physiosphere.in",
      studentId: "PS-2026-0002",
      fullName: "Priya Sharma",
      country: "UK" as const,
      authority: "HCPC" as const,
      exam: null,
      decision: "decided" as const,
      goal: "documentation_only" as const,
      verified: true,
      daysBack: 5,
    },
    {
      email: "student.au@physiosphere.in",
      studentId: "PS-2026-0003",
      fullName: "Liam Carter",
      country: "AU" as const,
      authority: "APC" as const,
      exam: "APC_WRITTEN",
      decision: "decided" as const,
      goal: "exam_coaching" as const,
      verified: true,
      daysBack: 9,
    },
    {
      email: "student.ae@physiosphere.in",
      studentId: "PS-2026-0004",
      fullName: "Aisha Khan",
      country: "AE" as const,
      authority: "DHA" as const,
      exam: "DHA",
      decision: "decided" as const,
      goal: "mock_exams_only" as const,
      verified: true,
      daysBack: 14,
    },
    {
      email: "student.new@physiosphere.in",
      studentId: "PS-2026-0005",
      fullName: "Rohan Verma",
      country: null,
      authority: null,
      exam: null,
      decision: "not_decided" as const,
      goal: "country_guidance" as const,
      verified: false,
      daysBack: 1,
    },
    {
      email: "student.undecided@physiosphere.in",
      studentId: "PS-2026-0006",
      fullName: "Meera Nair",
      country: null,
      authority: null,
      exam: null,
      decision: "not_decided" as const,
      goal: "country_guidance" as const,
      verified: true,
      daysBack: 1,
    },
  ];

  const createdStudents: { userId: typeof adminUser._id; studentId: string; fullName: string }[] = [];

  for (let i = 0; i < studentFixtures.length; i += 1) {
    const f = studentFixtures[i];
    const sUser = await UserModel.create({
      email: f.email,
      passwordHash: studentPass,
      accountType: "student",
      roleKeys: ["student"],
      emailVerified: f.verified,
      emailVerifiedAt: f.verified ? daysAgo(f.daysBack) : null,
      status: f.verified ? "active" : "pending_verification",
      createdAt: daysAgo(f.daysBack),
    });

    await StudentProfileModel.create({
      userId: sUser._id,
      studentId: f.studentId,
      fullName: f.fullName,
      age: 25 + i,
      gender: i % 2 === 0 ? "male" : "female",
      residentialAddress: "14 Residency Road, Navrangpura",
      residentialCountry: "India",
      phoneCountryCode: "+91",
      phoneNumber: `987654321${i}`,
      destinationDecision: f.decision,
      targetCountryCode: f.country,
      targetAuthorityCode: f.authority,
      targetExamCode: f.exam,
      primaryGoal: f.goal,
      qrVerificationCode: `QR-${f.studentId}-LOCAL`,
      termsAcceptedAt: daysAgo(f.daysBack),
      privacyAcceptedAt: daysAgo(f.daysBack),
      marketingConsent: true,
      firstLoginCompleted: f.verified,
      profileVerificationStatus: f.verified ? "verified" : "pending",
      academicVerificationStatus: i < 2 ? "verified" : "pending",
      createdAt: daysAgo(f.daysBack),
    });

    if (f.country && f.authority) {
      await instantiateStudentPathway({
        studentUserId: sUser._id,
        studentId: f.studentId,
        countryCode: f.country,
        authorityCode: f.authority,
      }).catch(() => {});
    }

    createdStudents.push({ userId: sUser._id, studentId: f.studentId, fullName: f.fullName });
  }

  // Link Aarav Mehta (idx 0) and Liam Carter (idx 2) to Professor & Mentor rosters
  const assignedStudentIds = [createdStudents[0]?.userId, createdStudents[2]?.userId].filter(Boolean);
  for (const roleKey of ["professor", "mentor"] as const) {
    const staffUserId = createdStaffByRole[roleKey];
    if (!staffUserId || assignedStudentIds.length === 0) continue;
    await AdminProfileModel.updateOne(
      { userId: staffUserId },
      { $set: { assignedStudentUserIds: assignedStudentIds } }
    );
    for (const sId of assignedStudentIds) {
      await MentorAssignmentModel.create({
        studentUserId: sId,
        mentorUserId: staffUserId,
        assignmentRole: "clinical_mentor",
        status: "active",
        assignedBy: adminUser._id,
      }).catch(() => {});
    }
  }

  // 3. Seed Leads across stages
  const leadSeeds = [
    {
      leadId: "LD-2026-001",
      status: "New" as const,
      priority: "high" as const,
      leadSource: "organic_search" as const,
      fullName: "Neha Kulkarni",
      normalizedPhone: "+919820112233",
      email: "neha.k@example.in",
      qualification: "BPT",
      preferredPathway: "Canada CPTE",
      fingerprint: "local-fp-1",
    },
    {
      leadId: "LD-2026-002",
      status: "Contacted" as const,
      priority: "medium" as const,
      leadSource: "paid_ads" as const,
      fullName: "Siddharth Rao",
      normalizedPhone: "+919820112234",
      email: "siddharth.r@example.in",
      qualification: "MPT Ortho",
      preferredPathway: "Australia APC",
      fingerprint: "local-fp-2",
    },
    {
      leadId: "LD-2026-003",
      status: "Qualified" as const,
      priority: "high" as const,
      leadSource: "referral" as const,
      fullName: "Meera Nair",
      normalizedPhone: "+919820112235",
      email: "meera.n@example.in",
      qualification: "BPT",
      preferredPathway: "UK HCPC",
      fingerprint: "local-fp-3",
    },
    {
      leadId: "LD-2026-004",
      status: "Converted" as const,
      priority: "high" as const,
      leadSource: "direct_website" as const,
      fullName: "Aarav Mehta",
      normalizedPhone: "+919876543210",
      email: "student.ca@physiosphere.in",
      qualification: "BPT",
      preferredPathway: "Canada CPTE",
      fingerprint: "local-fp-4",
    },
  ];
  await LeadModel.insertMany(leadSeeds);

  // 4. Seed Paid Orders, Payments, Invoices & Entitlements (Test staging figures)
  const orderConfigs = [
    {
      student: createdStudents[0],
      orderNumber: "ORD-LOCAL-001",
      invoiceNumber: "INV-LOCAL-001",
      itemCode: "CA-PKG-PREMIUM",
      itemName: "Canada CPTE Complete Licensing Package",
      amountMinor: 1450000, // ₹14,500
      examCategory: "CPTE_WRITTEN",
      daysBack: 2,
    },
    {
      student: createdStudents[2],
      orderNumber: "ORD-LOCAL-002",
      invoiceNumber: "INV-LOCAL-002",
      itemCode: "AU-PKG-ADVANCED",
      itemName: "Australia APC Written + Coaching Bundle",
      amountMinor: 1850000, // ₹18,500
      examCategory: "APC_WRITTEN",
      daysBack: 7,
    },
    {
      student: createdStudents[3],
      orderNumber: "ORD-LOCAL-003",
      invoiceNumber: "INV-LOCAL-003",
      itemCode: "AE-DHA-MOCK-3",
      itemName: "Dubai DHA Mock Exam Pack (3 Attempts)",
      amountMinor: 499900, // ₹4,999
      examCategory: "DHA",
      daysBack: 12,
    },
  ];

  for (const cfg of orderConfigs) {
    const order = await OrderModel.create({
      orderNumber: cfg.orderNumber,
      studentUserId: cfg.student.userId,
      studentId: cfg.student.studentId,
      currency: "INR",
      purchaseModel: "predefined_package",
      items: [
        {
          itemType: "package",
          itemCode: cfg.itemCode,
          itemName: cfg.itemName,
          quantity: 1,
          unitAmountMinorUnits: cfg.amountMinor,
          taxRateBps: 0,
          examCategory: cfg.examCategory,
          mockCredits: 3,
          validityDays: 180,
        },
      ],
      subtotalMinorUnits: cfg.amountMinor,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: cfg.amountMinor,
      gatewayProvider: "razorpay",
      gatewayOrderId: `order_local_${cfg.orderNumber}`,
      status: "paid",
      paidAt: daysAgo(cfg.daysBack),
      createdAt: daysAgo(cfg.daysBack),
    });

    await PaymentModel.create({
      gatewayPaymentId: `pay_local_${cfg.orderNumber}`,
      orderId: order._id,
      orderNumber: cfg.orderNumber,
      studentUserId: cfg.student.userId,
      amountMinorUnits: cfg.amountMinor,
      currency: "INR",
      method: "upi",
      status: "captured",
      gatewayFeeMinorUnits: Math.round(cfg.amountMinor * 0.02),
      capturedAt: daysAgo(cfg.daysBack),
      createdAt: daysAgo(cfg.daysBack),
    });

    await InvoiceModel.create({
      invoiceNumber: cfg.invoiceNumber,
      orderId: order._id,
      studentUserId: cfg.student.userId,
      studentId: cfg.student.studentId,
      studentName: cfg.student.fullName,
      currency: "INR",
      lineItems: [
        {
          description: cfg.itemName,
          quantity: 1,
          unitAmountMinorUnits: cfg.amountMinor,
          taxRateBps: 0,
        },
      ],
      subtotalMinorUnits: cfg.amountMinor,
      discountMinorUnits: 0,
      taxMinorUnits: 0,
      totalMinorUnits: cfg.amountMinor,
      issuedAt: daysAgo(cfg.daysBack),
    });

    await EntitlementModel.create({
      studentUserId: cfg.student.userId,
      studentId: cfg.student.studentId,
      sourceOrderId: order._id,
      sourceItemCode: cfg.itemCode,
      serviceCode: cfg.itemCode,
      serviceName: cfg.itemName,
      entitlementType: "mock_exam",
      examCategory: cfg.examCategory,
      totalCredits: 3,
      usedCredits: 1,
      remainingCredits: 2,
      purchasedQuantity: 1,
      validityDays: 180,
      activatedAt: daysAgo(cfg.daysBack),
      validFrom: daysAgo(cfg.daysBack),
      validUntil: new Date(now.getTime() + 165 * 24 * 60 * 60 * 1000),
      status: "active",
    });
  }

  // Active UK HCPC documentation entitlement for student.uk@physiosphere.in (no mock exams)
  await EntitlementModel.create({
    studentUserId: createdStudents[1].userId,
    studentId: createdStudents[1].studentId,
    sourceItemCode: "UK-HCPC-SOP-MAPPING",
    serviceCode: "UK-HCPC-SOP-MAPPING",
    serviceName: "UK HCPC Standards of Proficiency Mapping",
    entitlementType: "service",
    deliveryWorkflowType: "sop_mapping",
    portalFeatures: ["journey_pathway", "document_vault", "hcpc_sop_workspace"],
    totalCredits: 1,
    usedCredits: 0,
    remainingCredits: 1,
    purchasedQuantity: 1,
    validityDays: 120,
    activatedAt: daysAgo(5),
    validFrom: daysAgo(5),
    validUntil: new Date(now.getTime() + 120 * 24 * 60 * 60 * 1000),
    status: "active",
  });

  // 5. Seed pending document & support ticket for operational queue realism
  await StudentDocumentModel.create({
    studentUserId: createdStudents[1].userId,
    studentId: createdStudents[1].studentId,
    category: "academic_transcripts",
    title: "BPT Official University Transcript",
    status: "under_review",
    currentVersion: 1,
    versions: [
      {
        versionNumber: 1,
        fileName: "bpt-transcript.pdf",
        mimeType: "application/pdf",
        sizeBytes: 248120,
        sha256Checksum: "local-dev-sha256-sample",
        storageProvider: "local",
        storageKey: "local/bpt-transcript.pdf",
        scanStatus: "clean",
        uploadedBy: createdStudents[1].userId,
        uploadedAt: daysAgo(3),
      },
    ],
  });

  await SupportTicketModel.create({
    ticketNumber: "TKT-LOCAL-001",
    studentUserId: createdStudents[0].userId,
    studentId: createdStudents[0].studentId,
    category: "pathway",
    priority: "high",
    subject: "CAPR Credential Verification Timeline Question",
    messages: [
      {
        senderUserId: createdStudents[0].userId,
        senderAccountType: "student",
        senderName: createdStudents[0].fullName,
        body: "Could you confirm whether my university syllabus attestation is required before CPTE booking?",
        isInternal: false,
        createdAt: daysAgo(1),
      },
    ],
    status: "open",
  });

  // 6. Seed 1 completed ExaminationAttempt + ExaminationResult if an examination exists
  const sampleExam = await ExaminationModel.findOne().lean();
  if (sampleExam) {
    const attempt = await ExaminationAttemptModel.create({
      attemptCode: "ATT-LOCAL-001",
      studentUserId: createdStudents[0].userId,
      studentId: createdStudents[0].studentId,
      examinationId: sampleExam._id,
      examCode: sampleExam.examCode,
      examCategory: sampleExam.examCategory,
      layoutProfile: sampleExam.layoutProfile,
      mode: "authentic",
      activeSessionToken: "local-session-tok-1",
      status: "submitted",
      startedAt: daysAgo(1),
      deadlineAt: new Date(daysAgo(1).getTime() + 7200 * 1000),
      submittedAt: new Date(daysAgo(1).getTime() + 3600 * 1000),
      sectionsState: [
        {
          sectionIndex: 0,
          title: "Section 1",
          durationSeconds: 3600,
          lockOnSubmit: false,
          startedAt: daysAgo(1),
          deadlineAt: new Date(daysAgo(1).getTime() + 3600 * 1000),
          lockedAt: new Date(daysAgo(1).getTime() + 3600 * 1000),
          status: "locked",
        },
      ],
      securityEvents: [
        {
          eventType: "tab_switch",
          occurredAt: daysAgo(1),
          detail: "Brief browser tab focus switch during Section 1",
        },
        {
          eventType: "fullscreen_exit",
          occurredAt: daysAgo(1),
          detail: "Exited fullscreen via Escape key",
        },
      ],
      integritySummary: {
        tabSwitchCount: 1,
        focusLossCount: 0,
        fullscreenExitCount: 1,
        contentProtectionTriggers: 0,
        concurrentSessionCount: 0,
        warningCount: 2,
        flaggedForReview: false,
        reviewStatus: "unreviewed",
        reviewerNotes: null,
        reviewedBy: null,
        reviewedAt: null,
      },
      frozenQuestionsSnapshot: [],
    });

    await ExaminationResultModel.create({
      attemptId: attempt._id,
      studentUserId: createdStudents[0].userId,
      studentId: createdStudents[0].studentId,
      examCode: sampleExam.examCode,
      examTitle: sampleExam.title,
      examCategory: sampleExam.examCategory,
      mode: "authentic",
      totalQuestions: 20,
      scoredQuestions: 20,
      correctCount: 15,
      incorrectCount: 5,
      unansweredCount: 0,
      rawScore: 15,
      percentage: 75,
      internalBenchmarkPercent: 65,
      meetsInternalBenchmark: true,
      totalDurationSeconds: 3600,
      averageQuestionTimeSec: 180,
      fastestQuestionTimeSec: 45,
      slowestQuestionTimeSec: 310,
      subjectBreakdown: [{ label: "Musculoskeletal", total: 10, correct: 8, accuracyPercent: 80 }],
      clinicalSystemBreakdown: [{ label: "Orthopaedics", total: 10, correct: 7, accuracyPercent: 70 }],
      difficultyBreakdown: [{ label: "moderate", total: 20, correct: 15, accuracyPercent: 75 }],
      sectionBreakdown: [{ label: "Section 1", total: 20, correct: 15, accuracyPercent: 75 }],
      answerChangeStats: { totalAnswerChanges: 2, changedToCorrect: 2, changedToIncorrect: 0 },
      weakTopics: ["Cardiopulmonary ICU"],
      questionReviews: [],
      scoredAt: daysAgo(1),
    });
  }

  // 7. Seed Module 13 Appointments, Consultation Reports & Coaching Cohort Classes
  const profUserId = createdStaffByRole.professor;
  const mentorUserId = createdStaffByRole.mentor;
  await AppointmentModel.create({
    studentUserId: createdStudents[0].userId,
    studentId: createdStudents[0].studentId,
    hostUserId: profUserId,
    hostName: "Dr. Arjun Mehta",
    hostRole: "Senior Physiotherapy Professor",
    consultationType: "exam_strategy",
    topic: "CPTE Musculoskeletal Case Vignette Workshop",
    scheduledFor: new Date(now.getTime() + 48 * 60 * 60 * 1000),
    durationMinutes: 45,
    timezone: "Asia/Kolkata",
    feeMinorUnits: 99900,
    currency: "INR",
    billingStatus: "credit_applied",
    meetingUrl: "",
    googleMeetStatus: "not_configured",
    googleMeetError: "Google Calendar OAuth credentials not configured in local sandbox.",
    status: "scheduled",
    studentNotes: "Reviewing lumbar radiculopathy differential criteria.",
    notificationDelivery: {
      emailStatus: "sent",
      whatsappStatus: "skipped_unconfigured",
      providerMessageId: null,
      lastError: null,
    },
  });

  await AppointmentModel.create({
    studentUserId: createdStudents[0].userId,
    studentId: createdStudents[0].studentId,
    hostUserId: mentorUserId,
    hostName: "Dr. Neha Kapoor",
    hostRole: "Lead International Career Mentor",
    consultationType: "clinical_mentorship",
    topic: "Diagnostic Performance & Readiness Calibration",
    scheduledFor: daysAgo(3),
    durationMinutes: 60,
    timezone: "Asia/Kolkata",
    feeMinorUnits: 99900,
    currency: "INR",
    billingStatus: "credit_applied",
    meetingUrl: "",
    googleMeetStatus: "not_configured",
    status: "completed",
    studentNotes: "Need weak topic triage plan for Cardiopulmonary ICU.",
    summaryNotes:
      "Focus on ABG acid-base balance algorithms and red-flag exercise termination criteria over the next 2 weeks.",
    consultationReport: {
      published: true,
      publishedAt: daysAgo(2),
      studentVisibleRecommendations:
        "Focus on ABG acid-base balance algorithms, pulmonary function test interpretation, and red-flag exercise termination criteria over the next 2 weeks.",
      weakSubjects: ["Cardiopulmonary ICU", "Differential Screening"],
      assignedTasks: [
        "Complete 25 Cardiopulmonary ICU Practice Questions",
        "Review ACSM Exercise Contraindication Matrix",
      ],
      recommendedServiceCodes: ["CA-CPTE-MOCK-PACK"],
      updatedMilestoneTitle: "Exam Readiness Calibration",
    },
    internalNotes:
      "CONFIDENTIAL_INTERNAL_NOTE: Candidate tends to rush stems under time pressure; monitor speed in Section 2.",
  });

  await CoachingProgrammeModel.findOneAndUpdate(
    { code: "CPTE-COHORT-LOCAL" },
    {
      $setOnInsert: {
        code: "CPTE-COHORT-LOCAL",
        title: "CPTE Written Intensive Clinical Cohort",
        examCategory: "CPTE_WRITTEN",
        description:
          "Live professor-led workshops covering Canadian physiotherapy safety, ethics, musculoskeletal triage, and cardiopulmonary reasoning.",
        mentorUserId: profUserId,
        scheduleSummary: "Mon & Thu 7:00 PM IST (Live Faculty Cohort)",
        status: "active",
      },
      $addToSet: { enrolledStudentUserIds: createdStudents[0].userId },
      $set: {
        sessions: [
          {
            title: "Week 1: Cardiopulmonary ABG & ICU Triage Workshop",
            scheduledAt: new Date(now.getTime() + 36 * 60 * 60 * 1000),
            durationMinutes: 90,
            topic: "Ventilator weaning parameters & mobilization contraindications",
            meetingUrl: "",
            status: "upcoming",
          },
          {
            title: "Week 2: MSK Lumbar Spine & Cauda Equina Red Flags",
            scheduledAt: new Date(now.getTime() + 108 * 60 * 60 * 1000),
            durationMinutes: 90,
            topic: "Dermatomal/myotomal testing and urgent surgical referral criteria",
            meetingUrl: "",
            status: "upcoming",
          },
        ],
        materials: [
          {
            title: "CAPR Ethics & Jurisprudence Quick Reference Handbook",
            resourceType: "pdf",
            url: "https://physiosphere.example.com/study/cpte-ethics-handbook.pdf",
            description: "Summary of provincial regulatory duties, consent, and supervision rules.",
            uploadedAt: daysAgo(4),
          },
          {
            title: "Cardiopulmonary ICU Auscultation & ABG Algorithm Slides",
            resourceType: "slides",
            url: "https://physiosphere.example.com/study/cardiopulm-abg-slides.pdf",
            description: "High-yield flowcharts for written vignette triage.",
            uploadedAt: daysAgo(2),
          },
        ],
        assignments: [
          {
            title: "Case Study Critique: Acute Post-CABG Mobilisation Plan",
            instructions:
              "List 4 sternal precautions, vital-sign stop criteria, and phase 1 ambulation progressions.",
            dueDate: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000),
            maxScore: 50,
            createdAt: daysAgo(1),
          },
        ],
      },
    },
    { upsert: true, new: true }
  );

  // Seed Website Content CMS items (Module 17)
  await ContentItemModel.deleteMany({});
  await ContentItemModel.insertMany([
    {
      contentType: "blog",
      title: "CPTE Written Exam Strategy 2026: Vignette Prioritisation & Red Flags",
      slug: "cpte-written-exam-strategy-2026",
      category: "Exam Tips",
      summary:
        "How internationally educated physiotherapists tackle multi-system CPTE case clusters with time-boxed differential reasoning.",
      body: "## CPTE Written Blueprint Overview\n\nFocus on safety-critical red flags, ICF cardiorespiratory precautions, and provincial jurisprudence standards before selecting best-initial intervention options.",
      badgeText: "Updated 2026",
      ctaLabel: "Explore Canada CPTE Prep",
      ctaHref: "/cpte-canada-physiotherapy-exam/",
      seoTitle: "CPTE Written Exam Strategy 2026 | PhysioSphere",
      seoDescription:
        "Evidence-based CPTE written vignette strategy for international physiotherapists.",
      targetCountries: ["CA"],
      displayOrder: 1,
      status: "published",
      publishedAt: daysAgo(3),
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    },
    {
      contentType: "featured_offer",
      title: "Introductory 1-on-1 Licensing Consultation — ₹999 (Save ₹600)",
      slug: "intro-consultation-999-offer",
      category: "Promotions",
      summary:
        "Eligible newly registered physiotherapists unlock a dedicated 1-on-1 country pathway and eligibility review for ₹999 (regularly ₹1,599).",
      body: "Book directly from your Student Portal consultation workspace or click below to schedule with a PhysioSphere Advisor.",
      badgeText: "Intro Offer",
      ctaLabel: "Book ₹999 Consultation",
      ctaHref: "/student/consultation/",
      seoTitle: "Introductory Physiotherapy Licensing Consultation",
      seoDescription: "₹999 introductory 1-on-1 international career consultation.",
      targetCountries: [],
      displayOrder: 2,
      status: "published",
      publishedAt: daysAgo(1),
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    },
    {
      contentType: "banner",
      title: "Australia APC Written Simulation Cohort Opening Next Month",
      slug: "australia-apc-cohort-draft-banner",
      category: "Platform Updates",
      summary:
        "Scheduled banner draft for the upcoming Australian Physiotherapy Council written assessment cohort.",
      body: "Includes 3 timed paper-split mock simulations and AHPRA competency review.",
      badgeText: "Upcoming",
      ctaLabel: "View Australia Pathway",
      ctaHref: "/apc-australia-physiotherapy/",
      targetCountries: ["AU"],
      displayOrder: 3,
      status: "draft",
      publishedAt: null,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    },
  ]);
}

async function main() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const uri = replSet.getUri();

  await connectDatabase(uri, "physiosphere_dev_local");
  await runMigrations();
  await seedRoles();
  await seedM2Data();
  await seedM3Data();
  await seedM4Data();
  await seedLocalDevFixtures();

  const app = createApp();
  const port = Number(process.env.PORT || 4000);
  const server = app.listen(port, () => {
    const totp = new OTPAuth.TOTP({
      issuer: "PhysioSphere Admin",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(LOCAL_DEV_TOTP_BASE32),
    });
    logger.info(
      {
        port,
        db: "physiosphere_dev_local (in-memory)",
        adminEmail: "superadmin@physiosphere.in",
        totpHint: totp.generate(),
      },
      "PhysioSphere local staging backend listening"
    );
  });

  const shutdown = async () => {
    server.close(async () => {
      await disconnectDatabase();
      await replSet.stop();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main().catch((err) => {
  console.error("Failed to start local staging backend:", err);
  process.exit(1);
});
