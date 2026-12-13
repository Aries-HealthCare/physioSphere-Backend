import type {
  DashboardVariant,
  PortalFeatureKey,
  StudentGoal,
} from "../../constants/personalisation";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { NotFoundError } from "../../utils/appError";
import { reconcileExpiredEntitlements } from "../payments/payments.service";

export interface DynamicNavChild {
  key: string;
  label: string;
  href: string;
  featureKey?: PortalFeatureKey;
  badge?: string;
}

export interface DynamicNavItem {
  key: string;
  label: string;
  href: string;
  iconKey:
    | "dashboard"
    | "countries"
    | "consultation"
    | "journey"
    | "my_services"
    | "preparation"
    | "performance"
    | "packages"
    | "purchases"
    | "profile"
    | "support"
    | "settings";
  badge?: string;
  count?: number;
  children?: DynamicNavChild[];
}

export interface PersonalisedStudentExperience {
  studentId: string;
  destinationDecision: "decided" | "not_decided";
  targetCountryCode: string | null;
  targetAuthorityCode: string | null;
  targetExamCode: string | null;
  primaryGoal: StudentGoal | null;
  secondaryGoals: StudentGoal[];
  workspaceMode: "pre_activation" | "consultation_only" | "active_paid";
  dashboardVariant: DashboardVariant;
  activeFeatures: PortalFeatureKey[];
  showExamStats: boolean;
  showDocumentationChecklist: boolean;
  showJourney: boolean;
  sidebar: DynamicNavItem[];
  activeServices: {
    id: string;
    sourceItemCode: string;
    serviceCode: string | null;
    serviceName: string;
    examCategory: string | null;
    entitlementType: string;
    purchasedQuantity: number;
    totalCredits: number;
    remainingCredits: number;
    validFrom: Date;
    validUntil: Date;
    deliveryDeadlineAt: Date | null;
    deliveryWorkflowType: string | null;
    deliveryStatus: string;
    portalFeatures: string[];
    purchasePriceMinorUnits: number;
    purchaseCurrency: string | null;
    status: string;
  }[];
  pendingActivationServices: {
    id: string;
    serviceCode: string | null;
    serviceName: string;
    validityStartTrigger: string;
    validityDays: number;
    status: string;
  }[];
  expiredServices: {
    id: string;
    sourceItemCode: string;
    serviceCode: string | null;
    serviceName: string;
    examCategory: string | null;
    validUntil: Date;
    deliveryStatus: string;
    status: string;
  }[];
}

export async function getStudentPersonalisedExperience(
  studentUserId: string
): Promise<PersonalisedStudentExperience> {
  await reconcileExpiredEntitlements(studentUserId);

  const [profile, entitlements, completedResultsCount, activeMentorAssignment] =
    await Promise.all([
      StudentProfileModel.findOne({ userId: studentUserId }).lean(),
      EntitlementModel.find({ studentUserId }).sort({ createdAt: -1 }).lean(),
      ExaminationResultModel.countDocuments({ studentUserId }),
      MentorAssignmentModel.findOne({ studentUserId, status: "active" }).lean(),
    ]);

  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const now = new Date();
  const activeEntitlements = entitlements.filter(
    (e) => e.status === "active" && (!e.validUntil || new Date(e.validUntil) > now)
  );
  const pendingActivation = entitlements.filter((e) => e.status === "pending_activation");
  const expiredOrUsed = entitlements.filter(
    (e) => e.status === "expired" || e.status === "exhausted" || e.status === "revoked"
  );

  const features = new Set<PortalFeatureKey>();
  const isUndecided = profile.destinationDecision === "not_decided";
  const isUk = profile.targetCountryCode === "UK" || profile.targetAuthorityCode === "HCPC";
  const isIe = profile.targetCountryCode === "IE" || profile.targetAuthorityCode === "CORU";
  const isExamCountry = ["US", "CA", "AU", "AE"].includes(profile.targetCountryCode || "");

  // 1. Determine active goals cleanly (backwards-compatible when primaryGoal is null)
  const hasExplicitGoal = Boolean(profile.primaryGoal);
  const effectivePrimaryGoal: StudentGoal =
    profile.primaryGoal ||
    (isUndecided ? "country_guidance" : "complete_licensing");

  const allGoals = new Set<StudentGoal>([
    effectivePrimaryGoal,
    ...(profile.secondaryGoals || []),
  ]);

  // 2. Grant features strictly from active (non-expired) entitlements
  let hasExamEntitlement = false;
  let hasDocEntitlement = false;
  let hasCustomPurchase = false;

  for (const ent of activeEntitlements) {
    if (ent.sourceCustomPackageId) hasCustomPurchase = true;
    for (const fk of ent.portalFeatures || []) {
      features.add(fk);
    }
    if (
      ent.entitlementType === "mock_exam" ||
      ent.entitlementType === "diagnostic" ||
      ent.deliveryWorkflowType === "mock_exam"
    ) {
      hasExamEntitlement = true;
      features.add("exam_centre");
      features.add("performance_analytics");
    }
    if (ent.deliveryWorkflowType === "topic_practice") {
      features.add("topic_practice");
      features.add("study_planner");
    }
    if (ent.deliveryWorkflowType === "coaching") {
      features.add("coaching_programme");
      features.add("study_planner");
      features.add("topic_practice");
      features.add("exam_centre");
      hasExamEntitlement = true;
    }
    if (
      ent.deliveryWorkflowType === "documentation" ||
      ent.deliveryWorkflowType === "credential_evaluation"
    ) {
      hasDocEntitlement = true;
      features.add("journey_pathway");
      features.add("document_vault");
    }
    if (ent.deliveryWorkflowType === "sop_mapping" && isUk) {
      hasDocEntitlement = true;
      features.add("journey_pathway");
      features.add("document_vault");
      features.add("hcpc_sop_workspace");
    }
    if (ent.deliveryWorkflowType === "coru_recognition" && isIe) {
      hasDocEntitlement = true;
      features.add("journey_pathway");
      features.add("document_vault");
      features.add("coru_workspace");
    }
    if (ent.deliveryWorkflowType === "consultation") {
      features.add("country_consultation");
      features.add("appointments");
    }
    if (ent.deliveryWorkflowType === "mentorship") {
      features.add("mentor_guidance");
      features.add("appointments");
      features.add("study_planner");
    }
  }

  // 3. Grant goal-appropriate workspace navigation (without showing unrelated countries or tools)
  if (isUndecided || allGoals.has("country_guidance")) {
    features.add("country_discovery");
    features.add("country_consultation");
  }

  if (!isUndecided && allGoals.has("complete_licensing")) {
    features.add("journey_pathway");
    features.add("document_vault");
    if (isUk) features.add("hcpc_sop_workspace");
    if (isIe) features.add("coru_workspace");
    if (isExamCountry) {
      features.add("exam_centre");
      features.add("topic_practice");
      features.add("study_planner");
    }
  }

  if (!isUndecided && (allGoals.has("documentation_only") || allGoals.has("credential_evaluation"))) {
    features.add("journey_pathway");
    features.add("document_vault");
    if (isUk) features.add("hcpc_sop_workspace");
    if (isIe) features.add("coru_workspace");
  }

  if (allGoals.has("mock_exams_only")) {
    features.add("exam_centre");
    if (hasExamEntitlement || completedResultsCount > 0) {
      features.add("performance_analytics");
    }
  }

  if (allGoals.has("exam_coaching")) {
    features.add("exam_centre");
    features.add("topic_practice");
    features.add("coaching_programme");
    features.add("study_planner");
    features.add("mentor_guidance");
  }

  if (allGoals.has("topic_preparation")) {
    features.add("topic_practice");
    features.add("study_planner");
  }

  if (allGoals.has("personal_mentorship") || profile.assignedMentorId || activeMentorAssignment) {
    features.add("mentor_guidance");
    features.add("appointments");
  }

  // Strictly enforce country isolation for UK HCPC & IE CORU (never leak to wrong destination)
  if (!isUk) features.delete("hcpc_sop_workspace");
  if (!isIe) features.delete("coru_workspace");

  // Historical exam results preserve performance analytics view even after package expiry
  if (completedResultsCount > 0) {
    features.add("performance_analytics");
  }

  // Determine Dashboard Variant
  let dashboardVariant: DashboardVariant;
  if (isUndecided) {
    dashboardVariant = "destination_undecided";
  } else if (
    effectivePrimaryGoal === "custom_package" ||
    (!hasExplicitGoal && hasCustomPurchase)
  ) {
    dashboardVariant = "custom_package";
  } else if (effectivePrimaryGoal === "mock_exams_only") {
    dashboardVariant = "mock_exam_prep";
  } else if (
    effectivePrimaryGoal === "documentation_only" ||
    effectivePrimaryGoal === "credential_evaluation"
  ) {
    dashboardVariant = "documentation_assistance";
  } else if (effectivePrimaryGoal === "exam_coaching") {
    dashboardVariant = "coaching_prep";
  } else if (effectivePrimaryGoal === "topic_preparation") {
    dashboardVariant = "topic_practice";
  } else {
    dashboardVariant = "complete_licensing";
  }

  const showExamStats =
    features.has("performance_analytics") && (hasExamEntitlement || completedResultsCount > 0);
  const showDocumentationChecklist =
    !isUndecided && (features.has("document_vault") || hasDocEntitlement);
  const showJourney = !isUndecided && features.has("journey_pathway");

  // Build compact dynamic sidebar matching the 10-slot architecture
  const sidebar: DynamicNavItem[] = [
    {
      key: "dashboard",
      label: "Dashboard",
      href: "/student/",
      iconKey: "dashboard",
    },
  ];

  if (features.has("country_discovery")) {
    sidebar.push({
      key: "countries",
      label: "Explore Countries",
      href: "/student/countries/",
      iconKey: "countries",
    });
  }

  if (features.has("country_consultation")) {
    sidebar.push({
      key: "consultation",
      label: "Country Guidance",
      href: "/student/consultation/",
      iconKey: "consultation",
      badge: isUndecided ? "Recommended" : undefined,
    });
  }

  if (showJourney) {
    const journeyChildren: DynamicNavChild[] = [];
    if (features.has("document_vault")) {
      journeyChildren.push({
        key: "documents",
        label: "My Documents",
        href: "/student/documents/",
        featureKey: "document_vault",
      });
    }
    if (features.has("hcpc_sop_workspace") && isUk) {
      journeyChildren.push({
        key: "hcpc_sop",
        label: "HCPC SOP Mapping",
        href: "/student/hcpc-sop/",
        featureKey: "hcpc_sop_workspace",
        badge: "UK",
      });
    }
    if (features.has("coru_workspace") && isIe) {
      journeyChildren.push({
        key: "coru",
        label: "CORU Assistance",
        href: "/student/coru/",
        featureKey: "coru_workspace",
        badge: "IE",
      });
    }

    sidebar.push({
      key: "journey",
      label: "My Journey",
      href: "/student/journey/",
      iconKey: "journey",
      badge: profile.targetAuthorityCode || undefined,
      children: journeyChildren,
    });
  }

  sidebar.push({
    key: "my_services",
    label: "My Services",
    href: "/student/my-services/",
    iconKey: "my_services",
    count: activeEntitlements.length > 0 ? activeEntitlements.length : undefined,
  });

  // Compact My Preparation menu showing ONLY activated/relevant prep sub-items
  const prepChildren: DynamicNavChild[] = [];
  if (features.has("exam_centre")) {
    prepChildren.push({
      key: "exam_centre",
      label: profile.targetExamCode ? `${profile.targetExamCode} Mock Exams` : "Mock Examinations",
      href: "/student/exams/",
      featureKey: "exam_centre",
    });
  }
  if (features.has("topic_practice")) {
    prepChildren.push({
      key: "topics",
      label: "Topic Practice",
      href: "/student/topics/",
      featureKey: "topic_practice",
    });
  }
  if (features.has("coaching_programme")) {
    prepChildren.push({
      key: "coaching",
      label: "My Coaching",
      href: "/student/coaching/",
      featureKey: "coaching_programme",
    });
  }
  if (features.has("study_planner")) {
    prepChildren.push({
      key: "study_planner",
      label: "Study Planner",
      href: "/student/study-planner/",
      featureKey: "study_planner",
    });
  }
  if (features.has("mentor_guidance")) {
    prepChildren.push({
      key: "guidance",
      label: "Mentor Guidance",
      href: "/student/guidance/",
      featureKey: "mentor_guidance",
    });
  }
  if (features.has("appointments")) {
    prepChildren.push({
      key: "appointments",
      label: "Appointments",
      href: "/student/appointments/",
      featureKey: "appointments",
    });
  }

  if (prepChildren.length > 0) {
    sidebar.push({
      key: "preparation",
      label: "My Preparation",
      href: prepChildren[0].href,
      iconKey: "preparation",
      children: prepChildren,
    });
  }

  if (showExamStats) {
    sidebar.push({
      key: "performance",
      label: "My Performance",
      href: "/student/performance/",
      iconKey: "performance",
    });
  }

  sidebar.push(
    {
      key: "packages",
      label: "Services & Packages",
      href: "/student/packages/",
      iconKey: "packages",
      children: [
        {
          key: "custom_package",
          label: "Build Custom Package",
          href: "/student/custom-package/",
          badge: "Custom",
        },
      ],
    },
    {
      key: "purchases",
      label: "My Purchases",
      href: "/student/payments/",
      iconKey: "purchases",
    },
    {
      key: "profile",
      label: "My Profile",
      href: "/student/profile/",
      iconKey: "profile",
      children: [
        {
          key: "id_card",
          label: "Digital Student ID",
          href: "/student/id-card/",
        },
      ],
    },
    {
      key: "support",
      label: "Help & Support",
      href: "/student/support/",
      iconKey: "support",
    },
    {
      key: "settings",
      label: "Settings",
      href: "/student/settings/",
      iconKey: "settings",
    }
  );

  const workspaceMode: "pre_activation" | "consultation_only" | "active_paid" =
    activeEntitlements.length === 0
      ? "pre_activation"
      : activeEntitlements.every((e) => e.deliveryWorkflowType === "consultation")
      ? "consultation_only"
      : "active_paid";

  return {
    studentId: profile.studentId,
    destinationDecision: profile.destinationDecision,
    targetCountryCode: profile.targetCountryCode,
    targetAuthorityCode: profile.targetAuthorityCode,
    targetExamCode: profile.targetExamCode,
    primaryGoal: profile.primaryGoal,
    secondaryGoals: profile.secondaryGoals || [],
    workspaceMode,
    dashboardVariant,
    activeFeatures: Array.from(features),
    showExamStats,
    showDocumentationChecklist,
    showJourney,
    sidebar,
    activeServices: activeEntitlements.map((e) => ({
      id: String(e._id),
      sourceItemCode: e.sourceItemCode,
      serviceCode: e.serviceCode ?? null,
      serviceName: e.serviceName || e.sourceItemCode,
      examCategory: e.examCategory ?? null,
      entitlementType: e.entitlementType,
      purchasedQuantity: e.purchasedQuantity || 1,
      totalCredits: e.totalCredits,
      remainingCredits: e.remainingCredits,
      validFrom: e.validFrom,
      validUntil: e.validUntil,
      deliveryDeadlineAt: e.deliveryDeadlineAt ?? null,
      deliveryWorkflowType: e.deliveryWorkflowType ?? null,
      deliveryStatus: e.deliveryStatus || "in_progress",
      portalFeatures: e.portalFeatures || [],
      purchasePriceMinorUnits: e.purchasePriceMinorUnits || 0,
      purchaseCurrency: e.purchaseCurrency ?? null,
      status: e.status,
    })),
    pendingActivationServices: pendingActivation.map((e) => ({
      id: String(e._id),
      serviceCode: e.serviceCode ?? null,
      serviceName: e.serviceName || e.sourceItemCode,
      validityStartTrigger: e.validityStartTrigger || "admin_activation",
      validityDays: e.validityDays || 90,
      status: e.status,
    })),
    expiredServices: expiredOrUsed.map((e) => ({
      id: String(e._id),
      sourceItemCode: e.sourceItemCode,
      serviceCode: e.serviceCode ?? null,
      serviceName: e.serviceName || e.sourceItemCode,
      examCategory: e.examCategory ?? null,
      validUntil: e.validUntil,
      deliveryStatus: e.deliveryStatus || "completed",
      status: e.status,
    })),
  };
}
