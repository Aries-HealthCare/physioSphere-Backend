import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AppointmentModel } from "../../database/models/appointment.model";
import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { NotificationModel } from "../../database/models/notification.model";
import { OrderModel } from "../../database/models/order.model";
import { ReadinessAssessmentModel } from "../../database/models/readinessAssessment.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentPathwayModel } from "../../database/models/studentPathway.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudyPlanModel } from "../../database/models/studyPlan.model";
import { SupportTicketModel } from "../../database/models/supportTicket.model";
import { UserModel } from "../../database/models/user.model";
import { NotFoundError } from "../../utils/appError";
import { getStudentPersonalisedExperience } from "./personalisation.service";

export interface RecommendedAction {
  type:
    | "correction_required"
    | "complete_academic_profile"
    | "pending_payment"
    | "resume_exam"
    | "book_consultation"
    | "select_destination"
    | "upload_documents"
    | "attempt_mock_exam"
    | "revise_weak_topics"
    | "review_guidance"
    | "up_to_date";
  title: string;
  description: string;
  ctaLabel: string;
  ctaHref: string;
  priority: "urgent" | "high" | "normal";
}

function computeProfileCompletionPercent(
  profile: {
    fullName?: string | null;
    age?: number | null;
    residentialAddress?: string | null;
    residentialCountry?: string | null;
    phoneNumber?: string | null;
    avatarDataUrl?: string | null;
    destinationDecision?: string | null;
    academicProfile?: {
      qualification?: string | null;
      university?: string | null;
      graduationYear?: number | null;
      internshipStatus?: string | null;
      experienceYears?: string | null;
      englishTest?: string | null;
    } | null;
  }
): number {
  const checks = [
    Boolean(profile.fullName),
    Boolean(profile.age),
    Boolean(profile.residentialAddress),
    Boolean(profile.residentialCountry),
    Boolean(profile.phoneNumber),
    Boolean(profile.avatarDataUrl),
    profile.destinationDecision === "decided" || profile.destinationDecision === "not_decided",
    Boolean(profile.academicProfile?.qualification),
    Boolean(profile.academicProfile?.university),
    Boolean(profile.academicProfile?.graduationYear),
    Boolean(profile.academicProfile?.internshipStatus),
    Boolean(profile.academicProfile?.englishTest),
  ];
  const completed = checks.filter(Boolean).length;
  return Math.round((completed / checks.length) * 100);
}

export async function getStudentDashboardSummary(studentUserId: string) {
  const [user, profile] = await Promise.all([
    UserModel.findById(studentUserId)
      .select("email emailVerified emailVerifiedAt accountType status lastLoginAt")
      .lean(),
    StudentProfileModel.findOne({ userId: studentUserId }).lean(),
  ]);

  if (!user || !profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const [
    pathway,
    documents,
    entitlements,
    inProgressAttempts,
    examResults,
    readiness,
    studyPlan,
    appointments,
    guidanceList,
    consultations,
    orders,
    unreadNotifications,
    openTicketsCount,
    assignedMentor,
    coachingProgrammes,
    personalisation,
  ] = await Promise.all([
    StudentPathwayModel.findOne({ studentUserId, status: "active" }).lean(),
    StudentDocumentModel.find({ studentUserId }).sort({ updatedAt: -1 }).lean(),
    EntitlementModel.find({ studentUserId, status: { $in: ["active", "exhausted"] } }).lean(),
    ExaminationAttemptModel.find({ studentUserId, status: "in_progress" })
      .select("-frozenQuestionsSnapshot -activeSessionToken")
      .sort({ startedAt: -1 })
      .limit(5)
      .lean(),
    ExaminationResultModel.find({ studentUserId })
      .select("-questionReviews")
      .sort({ scoredAt: -1 })
      .limit(10)
      .lean(),
    ReadinessAssessmentModel.findOne({ studentUserId }).sort({ evaluatedAt: -1 }).lean(),
    StudyPlanModel.findOne({ studentUserId, status: "active" }).lean(),
    AppointmentModel.find({
      studentUserId,
      status: "scheduled",
      scheduledFor: { $gte: new Date(Date.now() - 3600_000) },
    })
      .sort({ scheduledFor: 1 })
      .limit(5)
      .lean(),
    StudentGuidanceModel.find({ studentUserId }).sort({ createdAt: -1 }).limit(5).lean(),
    ConsultationRequestModel.find({ studentUserId }).sort({ createdAt: -1 }).limit(3).lean(),
    OrderModel.find({ studentUserId }).sort({ createdAt: -1 }).limit(10).lean(),
    NotificationModel.countDocuments({ recipientUserId: studentUserId, readAt: null }),
    SupportTicketModel.countDocuments({
      studentUserId,
      status: { $in: ["open", "in_progress", "waiting_on_student"] },
    }),
    profile.assignedMentorId
      ? AdminProfileModel.findOne({ userId: profile.assignedMentorId })
          .select("fullName designation department")
          .lean()
      : Promise.resolve(null),
    CoachingProgrammeModel.find({
      enrolledStudentUserIds: studentUserId,
      status: "active",
    })
      .select("code title examCategory scheduleSummary sessions")
      .lean(),
    getStudentPersonalisedExperience(studentUserId),
  ]);

  // Pathway breakdown (never include confidentialInternalNotes)
  const sanitizedStages = (pathway?.stages || []).map((st) => ({
    stageKey: st.stageKey,
    name: st.name,
    order: st.order,
    category: st.category,
    stageStatus: st.stageStatus,
    paymentStatus: st.paymentStatus,
    serviceStatus: st.serviceStatus,
    regulatoryOutcomeStatus: st.regulatoryOutcomeStatus,
    requiredDocuments: st.requiredDocuments,
    deadlineAt: st.deadlineAt,
    estimatedDuration: st.estimatedDuration,
    studentVisibleNotes: st.studentVisibleNotes,
  }));

  const applicableStages = sanitizedStages.filter((s) => s.stageStatus !== "Not Applicable");
  const completedStages = applicableStages.filter(
    (s) => s.stageStatus === "Completed" || s.stageStatus === "Verified"
  );
  const currentStage =
    applicableStages.find(
      (s) => s.stageStatus !== "Completed" && s.stageStatus !== "Verified"
    ) || null;

  const pathwayCompletionPercent =
    applicableStages.length > 0
      ? Math.round((completedStages.length / applicableStages.length) * 100)
      : 0;

  // Documents breakdown
  const correctionRequiredDocs = documents.filter((d) => d.status === "correction_required");
  const pendingReviewDocs = documents.filter(
    (d) => d.status === "uploaded" || d.status === "under_review" || d.status === "pending_scan"
  );
  const approvedDocs = documents.filter((d) => d.status === "approved");

  // Required doc categories from active pathway stages not yet approved
  const requiredCategories = Array.from(
    new Set(sanitizedStages.flatMap((s) => s.requiredDocuments || []))
  );
  const uploadedCategories = new Set(documents.map((d) => String(d.category)));
  const missingDocCategories = requiredCategories.filter((c) => !uploadedCategories.has(c));

  // Entitlements & mock credits
  const now = new Date();
  const activeEntitlements = entitlements.filter(
    (e) => e.status === "active" && (!e.validUntil || new Date(e.validUntil) > now)
  );
  const remainingMockCredits = activeEntitlements
    .filter((e) => e.entitlementType === "mock_exam" || e.entitlementType === "diagnostic")
    .reduce((sum, e) => sum + (e.remainingCredits || 0), 0);

  // Examination metrics
  const latestResult = examResults[0] || null;
  const averageScorePercent =
    examResults.length > 0
      ? Math.round(
          examResults.reduce((acc, r) => acc + (r.percentage || 0), 0) / examResults.length
        )
      : null;

  // Pending orders
  const pendingOrders = orders.filter(
    (o) => o.status === "created" || o.status === "payment_pending"
  );

  // Upcoming coaching sessions from active coaching programmes
  const upcomingCoachingSessions = coachingProgrammes
    .flatMap((cp) =>
      (cp.sessions || [])
        .filter((s) => s.status === "upcoming" && new Date(s.scheduledAt) >= now)
        .map((s) => ({
          programmeCode: cp.code,
          programmeTitle: cp.title,
          examCategory: cp.examCategory,
          title: s.title,
          topic: s.topic,
          scheduledAt: s.scheduledAt,
          durationMinutes: s.durationMinutes,
        }))
    )
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())
    .slice(0, 5);

  // Study planner pending tasks
  const pendingStudyTasks = (studyPlan?.tasks || []).filter(
    (t) => t.status === "pending" || t.status === "in_progress"
  );

  // Target exam countdown (prefer profile.targetExamDate, fallback to studyPlan.targetExamDate)
  const targetExamDate = profile.targetExamDate || studyPlan?.targetExamDate || null;
  const daysToTargetExam = targetExamDate
    ? Math.max(
        0,
        Math.ceil((new Date(targetExamDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
      )
    : null;

  // Derive genuine next recommended action
  let nextRecommendedAction: RecommendedAction;
  if (correctionRequiredDocs.length > 0) {
    nextRecommendedAction = {
      type: "correction_required",
      title: `Resolve Document Correction (${correctionRequiredDocs[0].title})`,
      description:
        correctionRequiredDocs[0].correctionRequestReason ||
        "Our documentation team requested a corrected file before proceeding with your file review.",
      ctaLabel: "Fix in Document Vault",
      ctaHref: "/student/documents/",
      priority: "urgent",
    };
  } else if (!profile.academicProfile?.qualification || !profile.academicProfile?.university) {
    nextRecommendedAction = {
      type: "complete_academic_profile",
      title: "Complete Your Academic & Licensure Profile",
      description:
        "Add your physiotherapy qualification, university, and registration status so mentors can calibrate your eligibility.",
      ctaLabel: "Complete Profile",
      ctaHref: "/student/profile/",
      priority: "high",
    };
  } else if (pendingOrders.length > 0) {
    nextRecommendedAction = {
      type: "pending_payment",
      title: `Complete Checkout for Order ${pendingOrders[0].orderNumber}`,
      description: "You have an awaiting payment order that will activate your package entitlements.",
      ctaLabel: "Review Order",
      ctaHref: "/student/packages/",
      priority: "high",
    };
  } else if (inProgressAttempts.length > 0) {
    nextRecommendedAction = {
      type: "resume_exam",
      title: `Resume In-Progress Examination (${inProgressAttempts[0].examCode})`,
      description: "Your server-timed examination session is still active. Resume before the deadline expires.",
      ctaLabel: "Resume Attempt",
      ctaHref: `/student/exams/attempt/?attemptCode=${encodeURIComponent(inProgressAttempts[0].attemptCode)}`,
      priority: "urgent",
    };
  } else if (profile.destinationDecision === "not_decided" && consultations.length === 0) {
    nextRecommendedAction = {
      type: "book_consultation",
      title: "Book Country Selection Guidance or Compare Destinations",
      description:
        "Compare NPTE, CPTE, APC, HCPC, CORU, and UAE authorities side by side or schedule a personalised counsellor review.",
      ctaLabel: "Explore Countries",
      ctaHref: "/student/countries/",
      priority: "high",
    };
  } else if (personalisation.showDocumentationChecklist && missingDocCategories.length > 0) {
    nextRecommendedAction = {
      type: "upload_documents",
      title: `Upload Required Licensing Documents (${missingDocCategories.length} remaining)`,
      description: `Next stage "${currentStage?.name || "Documentation"}" requires supporting documents in your secure vault.`,
      ctaLabel: "Open Document Vault",
      ctaHref: "/student/documents/",
      priority: "high",
    };
  } else if (remainingMockCredits > 0 && personalisation.activeFeatures.includes("exam_centre")) {
    nextRecommendedAction = {
      type: "attempt_mock_exam",
      title: `Attempt Your Available Mock Examination (${remainingMockCredits} credits)`,
      description: "Put your preparation under authentic exam timing to calibrate your internal readiness benchmark.",
      ctaLabel: "Launch Exam Centre",
      ctaHref: "/student/exams/",
      priority: "normal",
    };
  } else if (
    personalisation.showExamStats &&
    readiness?.factors?.weakTopics &&
    readiness.factors.weakTopics.length > 0
  ) {
    nextRecommendedAction = {
      type: "revise_weak_topics",
      title: `Revise Focus Area: ${readiness.factors.weakTopics[0]}`,
      description: "Targeted topic-wise practice sets will strengthen accuracy in your lower-scoring clinical topics.",
      ctaLabel: "Start Topic Practice",
      ctaHref: "/student/topics/",
      priority: "normal",
    };
  } else if (guidanceList.length > 0) {
    nextRecommendedAction = {
      type: "review_guidance",
      title: `Review Mentor Guidance: ${guidanceList[0].title}`,
      description: `Latest recommendation from ${guidanceList[0].authorName}.`,
      ctaLabel: "View Mentor Guidance",
      ctaHref: "/student/guidance/",
      priority: "normal",
    };
  } else {
    nextRecommendedAction = {
      type: "up_to_date",
      title: "All Immediate Tasks On Track",
      description:
        "Explore your licensing roadmap, practice topic-wise questions, or book a mock test session.",
      ctaLabel: "Explore Pathway",
      ctaHref: "/student/journey/",
      priority: "normal",
    };
  }

  return {
    student: {
      studentId: profile.studentId,
      fullName: profile.fullName,
      firstName: profile.fullName.split(" ")[0] || profile.fullName,
      email: user.email,
      emailVerified: Boolean(user.emailVerified || user.emailVerifiedAt),
      emailVerifiedAt: user.emailVerifiedAt,
      avatarDataUrl: profile.avatarDataUrl,
      destinationDecision: profile.destinationDecision,
      targetCountryCode: profile.targetCountryCode,
      targetAuthorityCode: profile.targetAuthorityCode,
      targetExamCode: profile.targetExamCode,
      targetState: profile.targetState,
      targetExamDate,
      daysToTargetExam,
      shortlistedCountries: profile.shortlistedCountries || [],
      bookmarkedQuestionCount: (profile.bookmarkedQuestionCodes || []).length,
      profileVerificationStatus: profile.profileVerificationStatus,
      academicVerificationStatus: profile.academicVerificationStatus,
      registrationVerificationStatus: profile.registrationVerificationStatus,
      profileCompletionPercent: computeProfileCompletionPercent(profile),
      memberSince: profile.createdAt,
      qrVerificationCode: profile.qrVerificationCode,
    },
    pathway: pathway
      ? {
          name: pathway.name,
          countryCode: pathway.countryCode,
          authorityCode: pathway.authorityCode,
          completionPercent: pathwayCompletionPercent,
          completedStagesCount: completedStages.length,
          totalApplicableStages: applicableStages.length,
          currentStage,
          stages: sanitizedStages,
        }
      : null,
    documents: {
      totalUploaded: documents.length,
      approvedCount: approvedDocs.length,
      pendingReviewCount: pendingReviewDocs.length,
      correctionRequiredCount: correctionRequiredDocs.length,
      missingRequiredCategories: missingDocCategories,
    },
    commerce: {
      activeEntitlementsCount: activeEntitlements.length,
      remainingMockCredits,
      activePackages: activeEntitlements.map((e) => ({
        itemCode: e.sourceItemCode,
        entitlementType: e.entitlementType,
        examCategory: e.examCategory,
        remainingCredits: e.remainingCredits,
        totalCredits: e.totalCredits,
        validUntil: e.validUntil,
      })),
      pendingOrdersCount: pendingOrders.length,
      paidOrdersCount: orders.filter((o) => o.status === "paid").length,
    },
    examinations: {
      inProgressCount: inProgressAttempts.length,
      inProgressAttempts: inProgressAttempts.map((a) => ({
        attemptCode: a.attemptCode,
        examCode: a.examCode,
        examCategory: a.examCategory,
        mode: a.mode,
        deadlineAt: a.deadlineAt,
      })),
      completedAttemptsCount: examResults.length,
      latestScorePercent: latestResult ? latestResult.percentage : null,
      latestExamTitle: latestResult ? latestResult.examTitle : null,
      averageScorePercent,
      readiness: readiness
        ? {
            classification: readiness.classification,
            compositeIndex: readiness.compositeIndex,
            weakTopics: readiness.factors?.weakTopics || [],
            strongTopics: readiness.factors?.strongTopics || [],
            disclaimer: readiness.disclaimer,
            evaluatedAt: readiness.evaluatedAt,
          }
        : null,
    },
    studyAndCoaching: {
      hasActiveStudyPlan: Boolean(studyPlan),
      pendingStudyTasksCount: pendingStudyTasks.length,
      nextStudyTask: pendingStudyTasks[0]
        ? {
            title: pendingStudyTasks[0].title,
            topic: pendingStudyTasks[0].topic,
            dueDate: pendingStudyTasks[0].dueDate,
            priority: pendingStudyTasks[0].priority,
          }
        : null,
      upcomingAppointmentsCount: appointments.length,
      upcomingAppointments: appointments,
      upcomingCoachingSessions,
      latestGuidance: guidanceList[0] || null,
      assignedMentor,
      consultationsCount: consultations.length,
      latestConsultationStatus: consultations[0]?.status || null,
    },
    operations: {
      unreadNotificationsCount: unreadNotifications,
      openSupportTicketsCount: openTicketsCount,
    },
    personalisation,
    nextRecommendedAction,
  };
}
