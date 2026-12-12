import { CoachingProgrammeModel } from "../models/coachingProgramme.model";
import { StudentTagModel } from "../models/studentTag.model";
import { SystemSettingModel } from "../models/systemSetting.model";
import { logger } from "../../utils/logger";
import { seedMasterCatalogue } from "./seedCatalogue";

export async function seedM4Data(): Promise<void> {
  await SystemSettingModel.updateOne(
    { key: "monthly_revenue_target_inr_minor" },
    {
      $setOnInsert: {
        key: "monthly_revenue_target_inr_minor",
        value: 100_000_000, // ₹10,00,000 in paise
        description: "Monthly gross revenue target in INR minor currency units (paise).",
        updatedBy: null,
      },
    },
    { upsert: true }
  );

  await SystemSettingModel.updateOne(
    { key: "usd_to_inr_reference_rate" },
    {
      $setOnInsert: {
        key: "usd_to_inr_reference_rate",
        value: 84,
        description: "Internal reference FX multiplier to display USD collections alongside INR target.",
        updatedBy: null,
      },
    },
    { upsert: true }
  );

  const coachingSeeds = [
    {
      code: "COACH-NPTE-COHORT",
      title: "NPTE-PT Clinical Reasoning & Systems Intensive Cohort",
      examCategory: "NPTE",
      description:
        "Structured faculty-led systems review, MSK/Neuro/Cardiopulmonary case workshops, and mock debrief sessions.",
      scheduleSummary: "Tue & Thu 19:30 IST · Sat Case Clinic",
      sessions: [
        {
          title: "Musculoskeletal Differential Diagnosis & Red Flags",
          scheduledAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
          durationMinutes: 75,
          topic: "Orthopaedics & Differential Screening",
          status: "upcoming" as const,
        },
        {
          title: "Cardiopulmonary ICU & Oxygenation Cases",
          scheduledAt: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000),
          durationMinutes: 60,
          topic: "Cardiopulmonary Physiotherapy",
          status: "upcoming" as const,
        },
      ],
      status: "active" as const,
    },
    {
      code: "COACH-APC-THEORY",
      title: "APC Written Theory Case-Analysis Cohort (Theory Scope Only)",
      examCategory: "APC_WRITTEN",
      description:
        "Written theory preparation aligned to Australian Physiotherapy Council dual-paper clinical vignettes. Excludes clinical practical simulation.",
      scheduleSummary: "Mon & Wed 18:30 IST · Case Vignette Reviews",
      sessions: [
        {
          title: "Australian Healthcare Ethics, Cultural Safety & Vignette Strategy",
          scheduledAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000),
          durationMinutes: 60,
          topic: "APC Paper A Case Reasoning",
          status: "upcoming" as const,
        },
      ],
      status: "active" as const,
    },
  ];

  for (const item of coachingSeeds) {
    await CoachingProgrammeModel.updateOne(
      { code: item.code },
      { $setOnInsert: item },
      { upsert: true }
    );
  }

  const defaultTags = [
    { name: "New Registration", slug: "new-registration", color: "#38BDF8", description: "Recently registered student awaiting initial onboarding." },
    { name: "Destination Undecided", slug: "destination-undecided", color: "#D97706", description: "Student has not finalised target licensing country." },
    { name: "NPTE Aspirant", slug: "npte-aspirant", color: "#163D73", description: "Preparing for US FSBPT NPTE physiotherapy licensure." },
    { name: "CPTE Aspirant", slug: "cpte-aspirant", color: "#163D73", description: "Preparing for Canada CAPR CPTE written assessment." },
    { name: "APC Aspirant", slug: "apc-aspirant", color: "#163D73", description: "Preparing for Australian Physiotherapy Council written exam." },
    { name: "DHA Aspirant", slug: "dha-aspirant", color: "#0B1C35", description: "Targeting Dubai Health Authority licensing." },
    { name: "DOH Aspirant", slug: "doh-aspirant", color: "#0B1C35", description: "Targeting Abu Dhabi Department of Health licensing." },
    { name: "MOHAP Aspirant", slug: "mohap-aspirant", color: "#0B1C35", description: "Targeting UAE Ministry of Health & Prevention." },
    { name: "HCPC Applicant", slug: "hcpc-applicant", color: "#059669", description: "UK HCPC Standards of Proficiency international applicant." },
    { name: "CORU Applicant", slug: "coru-applicant", color: "#059669", description: "Ireland CORU recognition and registration applicant." },
    { name: "Documentation Pending", slug: "documentation-pending", color: "#D97706", description: "Required licensing documents pending upload or review." },
    { name: "Consultation Required", slug: "consultation-required", color: "#0284C7", description: "Counsellor consultation needed for eligibility guidance." },
    { name: "Exam Approaching", slug: "exam-approaching", color: "#DC2626", description: "Upcoming scheduled mock or licensing examination." },
    { name: "Premium Member", slug: "premium-member", color: "#D4AF37", description: "Active paid package or comprehensive journey client." },
  ];

  for (const tag of defaultTags) {
    await StudentTagModel.updateOne(
      { slug: tag.slug },
      { $setOnInsert: tag },
      { upsert: true }
    );
  }

  await seedMasterCatalogue();
  logger.info("M4 operational settings, tags, coaching programmes & master catalogue verified");
}
