export const STUDENT_GOALS = [
  "complete_licensing",
  "documentation_only",
  "credential_evaluation",
  "mock_exams_only",
  "exam_coaching",
  "topic_preparation",
  "personal_mentorship",
  "country_guidance",
  "custom_package",
] as const;
export type StudentGoal = (typeof STUDENT_GOALS)[number];

export const PORTAL_FEATURE_KEYS = [
  "journey_pathway",
  "country_discovery",
  "country_consultation",
  "document_vault",
  "hcpc_sop_workspace",
  "coru_workspace",
  "exam_centre",
  "topic_practice",
  "coaching_programme",
  "study_planner",
  "performance_analytics",
  "mentor_guidance",
  "appointments",
] as const;
export type PortalFeatureKey = (typeof PORTAL_FEATURE_KEYS)[number];

export const DASHBOARD_VARIANTS = [
  "destination_undecided",
  "complete_licensing",
  "documentation_assistance",
  "mock_exam_prep",
  "coaching_prep",
  "topic_practice",
  "custom_package",
] as const;
export type DashboardVariant = (typeof DASHBOARD_VARIANTS)[number];

export const DELIVERY_WORKFLOW_TYPES = [
  "documentation",
  "credential_evaluation",
  "sop_mapping",
  "coru_recognition",
  "mock_exam",
  "topic_practice",
  "coaching",
  "consultation",
  "mentorship",
  "general",
] as const;
export type DeliveryWorkflowType = (typeof DELIVERY_WORKFLOW_TYPES)[number];

export const VALIDITY_MODELS = [
  "fixed_period",
  "attempt_based",
  "consultation_credits",
  "session_based",
  "deliverable_based",
] as const;
export type ValidityModel = (typeof VALIDITY_MODELS)[number];

export const VALIDITY_START_TRIGGERS = [
  "confirmed_payment",
  "admin_activation",
  "first_use",
  "scheduled_start",
] as const;
export type ValidityStartTrigger = (typeof VALIDITY_START_TRIGGERS)[number];
