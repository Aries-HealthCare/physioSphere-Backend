import { CoachingProgrammeModel } from "../models/coachingProgramme.model";
import { SystemSettingModel } from "../models/systemSetting.model";
import { logger } from "../../utils/logger";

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

  logger.info("M4 operational settings and coaching programmes verified");
}
