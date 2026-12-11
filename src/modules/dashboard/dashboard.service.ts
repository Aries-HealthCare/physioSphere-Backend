import mongoose from "mongoose";
import { AppointmentModel } from "../../database/models/appointment.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { NotificationModel } from "../../database/models/notification.model";
import { OrderModel } from "../../database/models/order.model";
import { PaymentModel } from "../../database/models/payment.model";
import { ReadinessAssessmentModel } from "../../database/models/readinessAssessment.model";
import { RefundModel } from "../../database/models/refund.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentGuidanceModel } from "../../database/models/studentGuidance.model";
import { StudentPathwayModel } from "../../database/models/studentPathway.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudyPlanModel } from "../../database/models/studyPlan.model";
import { SupportTicketModel } from "../../database/models/supportTicket.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { UserModel } from "../../database/models/user.model";
import { hasPermission } from "../../middleware/rbac";
import { NotFoundError } from "../../utils/appError";

const DEFAULT_MONTHLY_TARGET_INR_MINOR = 100_000_000; // ₹10,00,000 in paise
const DEFAULT_USD_TO_INR_RATE = 84;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getMonthBoundsUtc(monthStr?: string): {
  year: number;
  monthIndex: number;
  start: Date;
  end: Date;
  monthKey: string;
} {
  const now = new Date();
  let year = now.getUTCFullYear();
  let monthIndex = now.getUTCMonth();

  if (monthStr && /^\d{4}-\d{2}$/.test(monthStr)) {
    const [y, m] = monthStr.split("-").map(Number);
    if (y >= 2020 && m >= 1 && m <= 12) {
      year = y;
      monthIndex = m - 1;
    }
  }

  const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  return { year, monthIndex, start, end, monthKey };
}

export async function getAdminOverviewKpis(permissions: string[]) {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const canReadFinance =
    hasPermission(permissions, "*") ||
    hasPermission(permissions, "analytics:revenue") ||
    hasPermission(permissions, "finance:read");

  const [
    totalStudents,
    newRegistrations7d,
    verifiedStudents,
    decidedStudents,
    undecidedStudents,
    countryDistribution,
    pendingDocuments,
    attemptsStarted,
    attemptsCompleted,
    attemptsExpired,
    avgScoreAgg,
    readinessDistribution,
    openTickets,
    pendingConsultations,
    paidOrdersCount,
  ] = await Promise.all([
    UserModel.countDocuments({ accountType: "student" }),
    UserModel.countDocuments({ accountType: "student", createdAt: { $gte: sevenDaysAgo } }),
    UserModel.countDocuments({ accountType: "student", emailVerified: true }),
    StudentProfileModel.countDocuments({ destinationDecision: "decided" }),
    StudentProfileModel.countDocuments({ destinationDecision: "not_decided" }),
    StudentProfileModel.aggregate<{ _id: string | null; count: number }>([
      { $group: { _id: "$targetCountryCode", count: { $sum: 1 } } },
    ]),
    StudentDocumentModel.countDocuments({
      status: { $in: ["uploaded", "pending_scan", "under_review"] },
    }),
    ExaminationAttemptModel.countDocuments(),
    ExaminationAttemptModel.countDocuments({ status: "submitted" }),
    ExaminationAttemptModel.countDocuments({ status: "timed_out" }),
    ExaminationResultModel.aggregate<{ avgPercent: number; avgDurationSec: number }>([
      {
        $group: {
          _id: null,
          avgPercent: { $avg: "$percentage" },
          avgDurationSec: { $avg: "$totalDurationSeconds" },
        },
      },
    ]),
    ReadinessAssessmentModel.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$classification", count: { $sum: 1 } } },
    ]),
    SupportTicketModel.countDocuments({
      status: { $in: ["open", "in_progress", "waiting_on_student"] },
    }),
    ConsultationRequestModel.countDocuments({
      status: { $in: ["submitted", "assigned", "scheduled"] },
    }),
    OrderModel.distinct("studentUserId", { status: { $in: ["paid", "partially_refunded"] } }),
  ]);

  let financialSummary: Record<string, unknown> | null = null;
  if (canReadFinance) {
    const rev = await getRevenueCommandCentreData();
    financialSummary = {
      monthlyTargetInrMinorUnits: rev.monthlyTargetInrMinorUnits,
      actualGrossCollectionsInrMinorUnits: rev.actualGrossCollectionsInrMinorUnits,
      actualGrossCollectionsUsdMinorUnits: rev.actualGrossCollectionsUsdMinorUnits,
      combinedInrEquivalentGrossMinorUnits: rev.combinedInrEquivalentGrossMinorUnits,
      netCollectionsInrMinorUnits: rev.netCollectionsInrMinorUnits,
      refundsInrMinorUnits: rev.refundsInrMinorUnits,
      targetAchievementPercent: rev.targetAchievementPercent,
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    students: {
      totalRegistrations: totalStudents,
      newRegistrationsLast7Days: newRegistrations7d,
      verifiedStudents,
      unverifiedStudents: Math.max(0, totalStudents - verifiedStudents),
      decidedStudents,
      undecidedStudents,
      payingStudents: paidOrdersCount.length,
      countryDistribution: countryDistribution.map((c) => ({
        countryCode: c._id ?? "UNDECIDED",
        count: c.count,
      })),
    },
    examinations: {
      attemptsStarted,
      attemptsCompleted,
      incompleteAttempts: Math.max(0, attemptsStarted - attemptsCompleted - attemptsExpired),
      expiredAttempts: attemptsExpired,
      averageScorePercent:
        avgScoreAgg[0] && typeof avgScoreAgg[0].avgPercent === "number"
          ? Math.round(avgScoreAgg[0].avgPercent * 10) / 10
          : 0,
      averageDurationSeconds:
        avgScoreAgg[0] && typeof avgScoreAgg[0].avgDurationSec === "number"
          ? Math.round(avgScoreAgg[0].avgDurationSec)
          : 0,
      readinessDistribution: readinessDistribution.map((r) => ({
        classification: r._id,
        count: r.count,
      })),
    },
    operations: {
      pendingDocumentReviews: pendingDocuments,
      openSupportTickets: openTickets,
      activeConsultationRequests: pendingConsultations,
    },
    financial: financialSummary,
  };
}

export async function getRevenueCommandCentreData(monthStr?: string) {
  const { start, end, monthKey, year, monthIndex } = getMonthBoundsUtc(monthStr);

  const [targetSetting, fxSetting, monthOrders, monthPayments, monthRefunds, totalStudents] =
    await Promise.all([
      SystemSettingModel.findOne({ key: "monthly_revenue_target_inr_minor" }).lean(),
      SystemSettingModel.findOne({ key: "usd_to_inr_reference_rate" }).lean(),
      OrderModel.find({
        status: { $in: ["paid", "partially_refunded", "refunded"] },
        paidAt: { $gte: start, $lt: end },
      }).lean(),
      PaymentModel.find({
        status: { $in: ["captured", "refunded"] },
        capturedAt: { $gte: start, $lt: end },
      }).lean(),
      RefundModel.find({
        status: "processed",
        processedAt: { $gte: start, $lt: end },
      }).lean(),
      UserModel.countDocuments({ accountType: "student" }),
    ]);

  const monthlyTargetInrMinorUnits =
    typeof targetSetting?.value === "number" && targetSetting.value > 0
      ? targetSetting.value
      : DEFAULT_MONTHLY_TARGET_INR_MINOR;
  const usdToInrRate =
    typeof fxSetting?.value === "number" && fxSetting.value > 0
      ? fxSetting.value
      : DEFAULT_USD_TO_INR_RATE;

  let grossInrMinor = 0;
  let grossUsdMinor = 0;
  let gatewayFeesInrMinor = 0;
  for (const p of monthPayments) {
    if (p.currency === "INR") {
      grossInrMinor += p.amountMinorUnits;
      gatewayFeesInrMinor += p.gatewayFeeMinorUnits || 0;
    } else if (p.currency === "USD") {
      grossUsdMinor += p.amountMinorUnits;
      gatewayFeesInrMinor += Math.round((p.gatewayFeeMinorUnits || 0) * usdToInrRate);
    }
  }

  let refundsInrMinor = 0;
  let refundsUsdMinor = 0;
  for (const r of monthRefunds) {
    if (r.currency === "INR") refundsInrMinor += r.amountMinorUnits;
    else refundsUsdMinor += r.amountMinorUnits;
  }

  let taxInrMinor = 0;
  const revenueByPackage = new Map<string, number>();
  const revenueByExam = new Map<string, number>();
  const paidStudentSet = new Set<string>();

  for (const ord of monthOrders) {
    paidStudentSet.add(String(ord.studentUserId));
    const fxMultiplier = ord.currency === "USD" ? usdToInrRate : 1;
    taxInrMinor += Math.round((ord.taxMinorUnits || 0) * fxMultiplier);

    for (const item of ord.items ?? []) {
      const lineInrMinor = Math.round(item.unitAmountMinorUnits * item.quantity * fxMultiplier);
      revenueByPackage.set(
        item.itemCode,
        (revenueByPackage.get(item.itemCode) ?? 0) + lineInrMinor
      );
      if (item.examCategory) {
        revenueByExam.set(
          item.examCategory,
          (revenueByExam.get(item.examCategory) ?? 0) + lineInrMinor
        );
      }
    }
  }

  // Group revenue by student target country
  const paidIds = Array.from(paidStudentSet).map((id) => new mongoose.Types.ObjectId(id));
  const paidProfiles =
    paidIds.length > 0
      ? await StudentProfileModel.find({ userId: { $in: paidIds } })
          .select("userId targetCountryCode")
          .lean()
      : [];
  const countryMap = new Map(paidProfiles.map((p) => [String(p.userId), p.targetCountryCode || "UNDECIDED"]));
  const revenueByCountry = new Map<string, number>();
  for (const ord of monthOrders) {
    const country = countryMap.get(String(ord.studentUserId)) ?? "UNDECIDED";
    const fxMultiplier = ord.currency === "USD" ? usdToInrRate : 1;
    revenueByCountry.set(
      country,
      (revenueByCountry.get(country) ?? 0) + Math.round(ord.totalMinorUnits * fxMultiplier)
    );
  }

  const combinedInrEquivalentGrossMinorUnits =
    grossInrMinor + Math.round(grossUsdMinor * usdToInrRate);
  const refundsInrEquivalentMinor =
    refundsInrMinor + Math.round(refundsUsdMinor * usdToInrRate);
  const netCollectionsInrMinorUnits = Math.max(
    0,
    combinedInrEquivalentGrossMinorUnits - refundsInrEquivalentMinor
  );

  const revenueRemainingMinorUnits = Math.max(
    0,
    monthlyTargetInrMinorUnits - combinedInrEquivalentGrossMinorUnits
  );
  const targetAchievementPercent =
    monthlyTargetInrMinorUnits > 0
      ? Math.round((combinedInrEquivalentGrossMinorUnits / monthlyTargetInrMinorUnits) * 1000) / 10
      : 0;

  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const now = new Date();
  const isCurrentMonth =
    now.getUTCFullYear() === year && now.getUTCMonth() === monthIndex;
  const elapsedDays = isCurrentMonth ? Math.max(1, now.getUTCDate()) : daysInMonth;
  const remainingDays = isCurrentMonth ? Math.max(1, daysInMonth - elapsedDays) : 1;

  const dailyAverageMinorUnits = Math.round(combinedInrEquivalentGrossMinorUnits / elapsedDays);
  const requiredRemainingDailyMinorUnits =
    revenueRemainingMinorUnits > 0 ? Math.round(revenueRemainingMinorUnits / remainingDays) : 0;

  const paidStudentCount = paidStudentSet.size;
  const averageOrderValueMinorUnits =
    monthOrders.length > 0
      ? Math.round(combinedInrEquivalentGrossMinorUnits / monthOrders.length)
      : 0;
  const registrationToPurchaseConversionPercent =
    totalStudents > 0 ? Math.round((paidStudentCount / totalStudents) * 1000) / 10 : 0;

  // Last 6 months historical trend
  const sixMonthsStart = new Date(Date.UTC(year, monthIndex - 5, 1, 0, 0, 0, 0));
  const historicalPayments = await PaymentModel.find({
    status: { $in: ["captured", "refunded"] },
    capturedAt: { $gte: sixMonthsStart, $lt: end },
  })
    .select("amountMinorUnits currency capturedAt")
    .lean();

  const trendBuckets = new Map<string, number>();
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, monthIndex - i, 1));
    trendBuckets.set(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, 0);
  }
  for (const hp of historicalPayments) {
    if (!hp.capturedAt) continue;
    const d = new Date(hp.capturedAt);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    if (trendBuckets.has(key)) {
      const addMinor =
        hp.currency === "USD" ? Math.round(hp.amountMinorUnits * usdToInrRate) : hp.amountMinorUnits;
      trendBuckets.set(key, (trendBuckets.get(key) ?? 0) + addMinor);
    }
  }

  return {
    isProjection: false,
    month: monthKey,
    usdToInrReferenceRate: usdToInrRate,
    monthlyTargetInrMinorUnits,
    actualGrossCollectionsInrMinorUnits: grossInrMinor,
    actualGrossCollectionsUsdMinorUnits: grossUsdMinor,
    combinedInrEquivalentGrossMinorUnits,
    refundsInrMinorUnits: refundsInrEquivalentMinor,
    netCollectionsInrMinorUnits,
    taxCollectedInrMinorUnits: taxInrMinor,
    gatewayChargesInrMinorUnits: gatewayFeesInrMinor,
    targetAchievementPercent,
    revenueRemainingMinorUnits,
    dailyAverageMinorUnits,
    requiredRemainingDailyMinorUnits,
    paidStudentCount,
    ordersCount: monthOrders.length,
    averageOrderValueMinorUnits,
    registrationToPurchaseConversionPercent,
    revenueByCountry: Array.from(revenueByCountry.entries()).map(([countryCode, inrMinorUnits]) => ({
      countryCode,
      inrMinorUnits,
    })),
    revenueByExam: Array.from(revenueByExam.entries()).map(([examCategory, inrMinorUnits]) => ({
      examCategory,
      inrMinorUnits,
    })),
    revenueByPackage: Array.from(revenueByPackage.entries()).map(([itemCode, inrMinorUnits]) => ({
      itemCode,
      inrMinorUnits,
    })),
    historicalMonthlyTrend: Array.from(trendBuckets.entries()).map(([month, grossInrMinorUnits]) => ({
      month,
      grossInrMinorUnits,
    })),
  };
}

export async function getCrmStudentList(params: {
  callerUserId: string;
  permissions: string[];
  search?: string;
  page: number;
  limit: number;
}) {
  const canReadAll =
    hasPermission(params.permissions, "*") ||
    hasPermission(params.permissions, "students:read") ||
    hasPermission(params.permissions, "finance:read");

  const filter: Record<string, unknown> = {};
  if (!canReadAll) {
    const activeAssigns = await MentorAssignmentModel.find({
      mentorUserId: new mongoose.Types.ObjectId(params.callerUserId),
      status: "active",
    })
      .select("studentUserId")
      .lean();
    filter.userId = { $in: activeAssigns.map((a) => a.studentUserId) };
  }

  if (params.search?.trim()) {
    const rx = new RegExp(escapeRegex(params.search.trim()), "i");
    filter.$or = [{ fullName: rx }, { studentId: rx }, { targetCountryCode: rx }];
  }

  const skip = (params.page - 1) * params.limit;
  const [profiles, total] = await Promise.all([
    StudentProfileModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(params.limit)
      .lean(),
    StudentProfileModel.countDocuments(filter),
  ]);

  const userIds = profiles.map((p) => p.userId);
  const users = await UserModel.find({ _id: { $in: userIds } })
    .select("email emailVerified status lastLoginAt")
    .lean();
  const userById = new Map(users.map((u) => [String(u._id), u]));

  const students = profiles.map((p) => {
    const u = userById.get(String(p.userId));
    return {
      studentUserId: String(p.userId),
      studentId: p.studentId,
      fullName: p.fullName,
      email: u?.email ?? "",
      emailVerified: u?.emailVerified ?? false,
      accountStatus: u?.status ?? "active",
      destinationDecision: p.destinationDecision,
      targetCountryCode: p.targetCountryCode,
      targetAuthorityCode: p.targetAuthorityCode,
      assignedMentorId: p.assignedMentorId ? String(p.assignedMentorId) : null,
      createdAt: p.createdAt,
    };
  });

  return { students, total };
}

export async function getStudent360CrmProfile(params: {
  studentUserId: string;
  callerUserId: string;
  permissions: string[];
}) {
  const userObjId = new mongoose.Types.ObjectId(params.studentUserId);
  const [user, profile] = await Promise.all([
    UserModel.findById(userObjId).select("email emailVerified status lastLoginAt createdAt").lean(),
    StudentProfileModel.findOne({ userId: userObjId }).lean(),
  ]);

  if (!user || !profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student record not found.");
  }

  const hasSensitiveDocs =
    hasPermission(params.permissions, "*") ||
    hasPermission(params.permissions, "documents:read_sensitive");
  const hasAssignedDocs = hasPermission(params.permissions, "documents:read_assigned");

  let canViewDocuments = hasSensitiveDocs;
  if (!canViewDocuments && hasAssignedDocs) {
    const activeAssign = await MentorAssignmentModel.findOne({
      studentUserId: userObjId,
      mentorUserId: new mongoose.Types.ObjectId(params.callerUserId),
      status: "active",
    }).lean();
    canViewDocuments = Boolean(activeAssign);
  }

  const [
    pathways,
    consultations,
    documents,
    entitlements,
    orders,
    payments,
    examAttempts,
    examResults,
    readiness,
    studyPlans,
    appointments,
    guidance,
    internalNotes,
    notifications,
    mentorAssignments,
  ] = await Promise.all([
    StudentPathwayModel.find({ studentUserId: userObjId }).lean(),
    ConsultationRequestModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    canViewDocuments
      ? StudentDocumentModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean()
      : Promise.resolve(null),
    EntitlementModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    OrderModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    PaymentModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    ExaminationAttemptModel.find({ studentUserId: userObjId })
      .select("-frozenQuestionsSnapshot")
      .sort({ startedAt: -1 })
      .lean(),
    ExaminationResultModel.find({ studentUserId: userObjId })
      .select("-questionReviews")
      .sort({ scoredAt: -1 })
      .lean(),
    ReadinessAssessmentModel.find({ studentUserId: userObjId }).lean(),
    StudyPlanModel.find({ studentUserId: userObjId, status: "active" }).lean(),
    AppointmentModel.find({ studentUserId: userObjId }).sort({ scheduledFor: -1 }).lean(),
    StudentGuidanceModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    InternalNoteModel.find({ studentUserId: userObjId }).sort({ createdAt: -1 }).lean(),
    NotificationModel.find({ recipientUserId: userObjId })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    MentorAssignmentModel.find({ studentUserId: userObjId, status: "active" }).lean(),
  ]);

  const timeline: { timestamp: Date; type: string; summary: string }[] = [
    { timestamp: user.createdAt, type: "registration", summary: `Account registered (${profile.studentId})` },
    ...orders.map((o) => ({
      timestamp: o.createdAt,
      type: "order",
      summary: `Order ${o.orderNumber} (${o.status})`,
    })),
    ...examResults.map((r) => ({
      timestamp: r.scoredAt,
      type: "exam_result",
      summary: `Completed ${r.examCode} (${r.mode}): ${r.percentage}%`,
    })),
    ...guidance.map((g) => ({
      timestamp: g.createdAt,
      type: "guidance",
      summary: `Guidance from ${g.authorName}: ${g.title}`,
    })),
    ...appointments.map((a) => ({
      timestamp: a.scheduledFor,
      type: "appointment",
      summary: `Appointment (${a.status}): ${a.topic}`,
    })),
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  return {
    overview: {
      studentUserId: String(user._id),
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: user.email,
      emailVerified: user.emailVerified,
      accountStatus: user.status,
      destinationDecision: profile.destinationDecision,
      targetCountryCode: profile.targetCountryCode,
      targetAuthorityCode: profile.targetAuthorityCode,
      targetExamCode: profile.targetExamCode,
    },
    personalInfo: profile,
    pathways,
    consultations,
    documents,
    documentsRestricted: !canViewDocuments,
    entitlements,
    orders,
    payments,
    examAttempts,
    examResults,
    readiness,
    studyPlans,
    appointments,
    studentGuidance: guidance,
    internalNotes,
    notifications,
    mentorAssignments,
    timeline,
  };
}
