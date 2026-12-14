import mongoose from "mongoose";
import { AppointmentModel } from "../../database/models/appointment.model";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { ExaminationAttemptModel } from "../../database/models/examinationAttempt.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { InternalNoteModel } from "../../database/models/internalNote.model";
import { InterventionTaskModel } from "../../database/models/interventionTask.model";
import { LeadModel } from "../../database/models/lead.model";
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
import { computeMarketingRegistrationKpis } from "../public/registrationUniverse.service";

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

export type OverviewDateRange =
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "this_month"
  | "prev_month"
  | "this_quarter"
  | "this_year"
  | "all"
  | "custom";

function resolveDateWindow(params?: {
  range?: OverviewDateRange;
  from?: string;
  to?: string;
}): { range: OverviewDateRange; fromDate: Date | null; toDate: Date | null } {
  const range = params?.range ?? "30d";
  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  switch (range) {
    case "today":
      return { range, fromDate: startOfToday, toDate: now };
    case "yesterday": {
      const yStart = new Date(startOfToday.getTime() - 86_400_000);
      return { range, fromDate: yStart, toDate: startOfToday };
    }
    case "7d":
      return { range, fromDate: new Date(now.getTime() - 7 * 86_400_000), toDate: now };
    case "30d":
      return { range, fromDate: new Date(now.getTime() - 30 * 86_400_000), toDate: now };
    case "this_month":
      return {
        range,
        fromDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
        toDate: now,
      };
    case "prev_month":
      return {
        range,
        fromDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
        toDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
      };
    case "this_quarter": {
      const qMonth = Math.floor(now.getUTCMonth() / 3) * 3;
      return {
        range,
        fromDate: new Date(Date.UTC(now.getUTCFullYear(), qMonth, 1)),
        toDate: now,
      };
    }
    case "this_year":
      return {
        range,
        fromDate: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)),
        toDate: now,
      };
    case "custom": {
      const parsedFrom = params?.from ? new Date(params.from) : null;
      const parsedTo = params?.to ? new Date(params.to) : null;
      return {
        range,
        fromDate: parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : null,
        toDate: parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : now,
      };
    }
    default:
      return { range: "all", fromDate: null, toDate: null };
  }
}

export async function getAdminCounters() {
  const [
    unverifiedStudents,
    pendingDocuments,
    openTickets,
    pendingConsultations,
    activeInterventions,
    deadLetterJobs,
  ] = await Promise.all([
    UserModel.countDocuments({ accountType: "student", emailVerified: false }),
    StudentDocumentModel.countDocuments({
      status: { $in: ["uploaded", "pending_scan", "under_review"] },
    }),
    SupportTicketModel.countDocuments({
      status: { $in: ["open", "in_progress", "waiting_on_student"] },
    }),
    ConsultationRequestModel.countDocuments({
      status: { $in: ["submitted", "assigned", "scheduled"] },
    }),
    InterventionTaskModel.countDocuments({ status: { $in: ["open", "in_progress"] } }),
    BackgroundJobModel.countDocuments({ status: "dead_letter" }),
  ]);

  return {
    unverifiedStudents,
    pendingDocuments,
    openTickets,
    pendingConsultations,
    activeInterventions,
    deadLetterJobs,
  };
}

export interface BusinessTargetsConfig {
  monthlyRevenueTargetInr: number;
  weeklyLeadTarget: number;
  monthlyRegistrationTarget: number;
  dailyRegistrationTargetInitial?: number;
  dailyRegistrationTargetGrowth?: number;
  dailyRegistrationTargetAdvanced?: number;
  activeDailyRegistrationTarget?: number;
  monthlyConsultationTarget: number;
  monthlyMockExamSalesTarget: number;
  monthlyPackageSalesTarget: number;
  monthlyOperatingExpensesInr: number;
}

export const DEFAULT_BUSINESS_TARGETS: BusinessTargetsConfig = {
  monthlyRevenueTargetInr: 1_000_000, // ₹10,00,000 initial configurable target
  weeklyLeadTarget: 50,
  monthlyRegistrationTarget: 100,
  dailyRegistrationTargetInitial: 50,
  dailyRegistrationTargetGrowth: 100,
  dailyRegistrationTargetAdvanced: 300,
  activeDailyRegistrationTarget: 50,
  monthlyConsultationTarget: 30,
  monthlyMockExamSalesTarget: 40,
  monthlyPackageSalesTarget: 20,
  monthlyOperatingExpensesInr: 0,
};

export async function getAdminOverviewKpis(
  permissions: string[],
  filters?: {
    range?: OverviewDateRange;
    from?: string;
    to?: string;
    countryCode?: string;
    residenceCountry?: string;
    authorityCode?: string;
    examCategory?: string;
    leadSource?: string;
    currency?: "ALL" | "INR" | "USD";
  }
) {
  const { range, fromDate, toDate } = resolveDateWindow(filters);
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const sevenDaysAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const canReadFinance =
    hasPermission(permissions, "*") ||
    hasPermission(permissions, "analytics:revenue") ||
    hasPermission(permissions, "finance:read");

  const profileFilter: Record<string, unknown> = {};
  if (filters?.countryCode) {
    profileFilter.targetCountryCode =
      filters.countryCode === "UNDECIDED" ? null : filters.countryCode;
  }
  if (filters?.authorityCode) {
    profileFilter.targetAuthorityCode = filters.authorityCode;
  }
  if (filters?.residenceCountry) {
    profileFilter.residentialCountry = new RegExp(
      `^${escapeRegex(filters.residenceCountry.trim())}$`,
      "i"
    );
  }
  const hasProfileScope =
    Boolean(filters?.countryCode) ||
    Boolean(filters?.authorityCode) ||
    Boolean(filters?.residenceCountry);

  const matchedProfileUsers = hasProfileScope
    ? await StudentProfileModel.find(profileFilter).select("userId").lean()
    : null;
  const scopedUserIds = matchedProfileUsers ? matchedProfileUsers.map((p) => p.userId) : null;

  const dateBounds =
    fromDate || toDate
      ? {
          ...(fromDate ? { $gte: fromDate } : {}),
          ...(toDate ? { $lte: toDate } : {}),
        }
      : null;

  const userDateFilter: Record<string, unknown> = { accountType: "student" };
  if (scopedUserIds) userDateFilter._id = { $in: scopedUserIds };
  const rangeUserFilter = { ...userDateFilter };
  if (dateBounds) {
    rangeUserFilter.createdAt = dateBounds;
  }

  const attemptFilter: Record<string, unknown> = {};
  if (filters?.examCategory) attemptFilter.examCategory = filters.examCategory;
  if (scopedUserIds) attemptFilter.studentUserId = { $in: scopedUserIds };
  if (dateBounds) attemptFilter.startedAt = dateBounds;

  const resultFilter: Record<string, unknown> = {};
  if (filters?.examCategory) resultFilter.examCategory = filters.examCategory;
  if (scopedUserIds) resultFilter.studentUserId = { $in: scopedUserIds };
  if (dateBounds) resultFilter.scoredAt = dateBounds;

  const leadFilter: Record<string, unknown> = {};
  if (filters?.leadSource) leadFilter.leadSource = filters.leadSource;
  if (dateBounds) leadFilter.createdAt = dateBounds;
  if (filters?.countryCode && filters.countryCode !== "UNDECIDED") {
    leadFilter.preferredPathway = new RegExp(escapeRegex(filters.countryCode), "i");
  }

  const paidOrderFilter: Record<string, unknown> = {
    status: { $in: ["paid", "partially_refunded"] },
  };
  if (scopedUserIds) paidOrderFilter.studentUserId = { $in: scopedUserIds };
  if (dateBounds) paidOrderFilter.paidAt = dateBounds;
  if (filters?.currency && filters.currency !== "ALL") {
    paidOrderFilter.currency = filters.currency;
  }

  const pendingOrderFilter: Record<string, unknown> = {
    status: { $in: ["created", "payment_pending"] },
  };
  if (scopedUserIds) pendingOrderFilter.studentUserId = { $in: scopedUserIds };
  if (filters?.currency && filters.currency !== "ALL") {
    pendingOrderFilter.currency = filters.currency;
  }

  const [
    totalStudents,
    newRegistrationsInRange,
    verifiedStudents,
    decidedStudents,
    undecidedStudents,
    countryDistribution,
    residenceDistribution,
    pendingDocuments,
    correctionDocuments,
    pendingProfileVerifications,
    pendingAcademicVerifications,
    attemptsStarted,
    attemptsCompleted,
    attemptsExpired,
    avgScoreAgg,
    readinessDistribution,
    openTickets,
    pendingConsultations,
    upcomingAppointmentsCount,
    activeInterventions,
    deadLetterJobs,
    expiringServicesCount,
    blockedMilestonesCount,
    paidStudentIds,
    activePathwaysCount,
    pathwayStagesAgg,
    registrationTrendAgg,
    totalLeads,
    newLeads,
    qualifiedLeads,
    followUpLeads,
    convertedLeads,
    leadsBySourceAgg,
    leadEnquiryTotalsAgg,
    leadConflictCount,
    attemptsByCategoryAgg,
    paidOrdersList,
    pendingOrdersList,
    businessTargetsConfig,
    weeklyLeadsCount,
    monthlyRegistrationsCount,
    monthlyConsultationsCount,
  ] = await Promise.all([
    UserModel.countDocuments(userDateFilter),
    UserModel.countDocuments(
      fromDate || toDate
        ? rangeUserFilter
        : { ...userDateFilter, createdAt: { $gte: sevenDaysAgo } }
    ),
    UserModel.countDocuments({ ...userDateFilter, emailVerified: true }),
    StudentProfileModel.countDocuments({ ...profileFilter, destinationDecision: "decided" }),
    StudentProfileModel.countDocuments({ ...profileFilter, destinationDecision: "not_decided" }),
    StudentProfileModel.aggregate<{ _id: string | null; count: number }>([
      { $match: profileFilter },
      { $group: { _id: "$targetCountryCode", count: { $sum: 1 } } },
    ]),
    StudentProfileModel.aggregate<{ _id: string | null; count: number }>([
      { $match: profileFilter },
      { $group: { _id: "$residentialCountry", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    StudentDocumentModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: { $in: ["uploaded", "pending_scan", "under_review"] },
    }),
    StudentDocumentModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: "correction_required",
    }),
    StudentProfileModel.countDocuments({
      ...profileFilter,
      profileVerificationStatus: "pending",
    }),
    StudentProfileModel.countDocuments({
      ...profileFilter,
      academicVerificationStatus: "pending",
    }),
    ExaminationAttemptModel.countDocuments(attemptFilter),
    ExaminationAttemptModel.countDocuments({ ...attemptFilter, status: "submitted" }),
    ExaminationAttemptModel.countDocuments({ ...attemptFilter, status: "timed_out" }),
    ExaminationResultModel.aggregate<{ avgPercent: number; avgDurationSec: number }>([
      { $match: resultFilter },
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
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: { $in: ["open", "in_progress", "waiting_on_student"] },
    }),
    ConsultationRequestModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: { $in: ["submitted", "assigned", "scheduled"] },
    }),
    AppointmentModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: { $in: ["scheduled", "confirmed"] },
      scheduledFor: { $gte: now },
    }),
    InterventionTaskModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: { $in: ["open", "in_progress"] },
    }),
    BackgroundJobModel.countDocuments({ status: "dead_letter" }),
    EntitlementModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: "active",
      validUntil: { $gte: now, $lte: sevenDaysAhead },
    }),
    StudentPathwayModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      "stages.status": "blocked",
    }),
    OrderModel.distinct("studentUserId", paidOrderFilter),
    StudentPathwayModel.countDocuments({
      ...(scopedUserIds ? { studentUserId: { $in: scopedUserIds } } : {}),
      status: "active",
    }),
    StudentPathwayModel.aggregate<{ _id: string; count: number }>([
      ...(scopedUserIds ? [{ $match: { studentUserId: { $in: scopedUserIds } } }] : []),
      { $unwind: "$stages" },
      { $group: { _id: "$stages.status", count: { $sum: 1 } } },
    ]),
    UserModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          ...userDateFilter,
          createdAt: {
            $gte: fromDate ?? new Date(Date.now() - 30 * 86_400_000),
            ...(toDate ? { $lte: toDate } : {}),
          },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    LeadModel.countDocuments(leadFilter),
    LeadModel.countDocuments({ ...leadFilter, status: "New" }),
    LeadModel.countDocuments({ ...leadFilter, status: "Qualified" }),
    LeadModel.countDocuments({ ...leadFilter, status: "FollowUp" }),
    LeadModel.countDocuments({ ...leadFilter, status: "Converted" }),
    LeadModel.aggregate<{ _id: string; count: number }>([
      { $match: leadFilter },
      { $group: { _id: "$leadSource", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    LeadModel.aggregate<{
      totalEnquiries: number;
      repeatEnquiries: number;
      googleSearchLeads: number;
      registeredLeads: number;
    }>([
      { $match: leadFilter },
      {
        $group: {
          _id: null,
          totalEnquiries: { $sum: { $ifNull: ["$enquiryCount", 1] } },
          repeatEnquiries: {
            $sum: { $max: [0, { $subtract: [{ $ifNull: ["$enquiryCount", 1] }, 1] }] },
          },
          googleSearchLeads: {
            $sum: {
              $cond: [{ $eq: ["$leadSource", "google_organic"] }, 1, 0],
            },
          },
          registeredLeads: {
            $sum: {
              $cond: [{ $ne: [{ $ifNull: ["$linkedStudentUserId", null] }, null] }, 1, 0],
            },
          },
        },
      },
    ]),
    LeadModel.countDocuments({
      ...leadFilter,
      "duplicateFlags.hasConflict": true,
      "duplicateFlags.resolution": "pending",
    }),
    ExaminationAttemptModel.aggregate<{ _id: string; count: number }>([
      { $match: attemptFilter },
      { $group: { _id: "$examCategory", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    canReadFinance
      ? OrderModel.find(paidOrderFilter)
          .select("studentUserId currency totalMinorUnits items paidAt createdAt")
          .lean()
      : Promise.resolve([]),
    canReadFinance
      ? OrderModel.find(pendingOrderFilter)
          .select("currency totalMinorUnits createdAt")
          .lean()
      : Promise.resolve([]),
    getBusinessTargetsConfig(),
    LeadModel.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    UserModel.countDocuments({
      accountType: "student",
      createdAt: { $gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) },
    }),
    ConsultationRequestModel.countDocuments({
      createdAt: { $gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) },
    }),
  ]);

  let financialSummary: Record<string, unknown> | null = null;
  let revenueTrend: { month: string; grossInrMinorUnits: number; ordersCount?: number }[] = [];
  let servicePerformance: { itemCode: string; inrMinorUnits: number }[] = [];
  let recentPayments: unknown[] = [];
  let revenueByDestination: { countryCode: string; inrEquivalentMinorUnits: number; orderCount: number }[] = [];
  let examSalesByCategory: { category: string; attempts: number; revenueInrMinorUnits: number }[] = [];
  let pendingPaymentAgeing: { bucket: string; count: number; amountMinorUnits: number }[] = [];
  let revenueVsExpenses: { label: string; revenueInr: number; expensesInr: number }[] = [];
  let usdToInrRate = DEFAULT_USD_TO_INR_RATE;
  let mockExamSalesCount = 0;
  let packageSalesCount = 0;

  if (canReadFinance) {
    const [rev, latestPays] = await Promise.all([
      getRevenueCommandCentreData(),
      PaymentModel.find()
        .sort({ createdAt: -1 })
        .limit(8)
        .select("orderId studentId amountMinorUnits currency gatewayPaymentId status capturedAt createdAt")
        .lean(),
    ]);
    usdToInrRate = rev.usdToInrReferenceRate;

    // Pending payments & ageing buckets (real OrderModel)
    const buckets: Record<"0-7d" | "8-30d" | "30d+", { count: number; amountMinorUnits: number }> = {
      "0-7d": { count: 0, amountMinorUnits: 0 },
      "8-30d": { count: 0, amountMinorUnits: 0 },
      "30d+": { count: 0, amountMinorUnits: 0 },
    };
    let pendingPaymentsMinorUnits = 0;
    let abandonedCheckoutsCount = 0;
    for (const po of pendingOrdersList) {
      const fx = po.currency === "USD" ? usdToInrRate : 1;
      const inrEq = Math.round((po.totalMinorUnits || 0) * fx);
      pendingPaymentsMinorUnits += inrEq;
      const ageMs = now.getTime() - new Date(po.createdAt).getTime();
      if (po.createdAt <= twoHoursAgo) abandonedCheckoutsCount += 1;
      const ageDays = ageMs / 86_400_000;
      const key = ageDays <= 7 ? "0-7d" : ageDays <= 30 ? "8-30d" : "30d+";
      buckets[key].count += 1;
      buckets[key].amountMinorUnits += inrEq;
    }
    pendingPaymentAgeing = [
      { bucket: "0–7 days", ...buckets["0-7d"] },
      { bucket: "8–30 days", ...buckets["8-30d"] },
      { bucket: "30+ days", ...buckets["30d+"] },
    ];

    // Paid orders commerce breakdown + destination revenue (joining StudentProfile targetCountryCode)
    const paidStudentUserObjs = Array.from(
      new Set(paidOrdersList.map((o) => String(o.studentUserId)))
    ).map((id) => new mongoose.Types.ObjectId(id));
    const destProfiles =
      paidStudentUserObjs.length > 0
        ? await StudentProfileModel.find({ userId: { $in: paidStudentUserObjs } })
            .select("userId targetCountryCode")
            .lean()
        : [];
    const destMap = new Map(
      destProfiles.map((p) => [String(p.userId), p.targetCountryCode || "UNDECIDED"])
    );
    const revByDestMap = new Map<string, { inr: number; count: number }>();
    const revByCatMap = new Map<string, number>();

    for (const ord of paidOrdersList) {
      const fx = ord.currency === "USD" ? usdToInrRate : 1;
      const destCode = destMap.get(String(ord.studentUserId)) || "UNDECIDED";
      const curDest = revByDestMap.get(destCode) || { inr: 0, count: 0 };
      curDest.inr += Math.round((ord.totalMinorUnits || 0) * fx);
      curDest.count += 1;
      revByDestMap.set(destCode, curDest);

      for (const item of ord.items || []) {
        if (item.itemType === "package") {
          packageSalesCount += item.quantity || 1;
        }
        if ((item.mockCredits || 0) > 0 || item.examCategory) {
          mockExamSalesCount += item.quantity || 1;
        }
        if (item.examCategory) {
          revByCatMap.set(
            item.examCategory,
            (revByCatMap.get(item.examCategory) ?? 0) +
              Math.round((item.unitAmountMinorUnits || 0) * (item.quantity || 1) * fx)
          );
        }
      }
    }

    revenueByDestination = Array.from(revByDestMap.entries()).map(([countryCode, v]) => ({
      countryCode,
      inrEquivalentMinorUnits: v.inr,
      orderCount: v.count,
    }));

    const catAttemptMap = new Map(attemptsByCategoryAgg.map((a) => [a._id, a.count]));
    const allCats = new Set([...catAttemptMap.keys(), ...revByCatMap.keys()]);
    examSalesByCategory = Array.from(allCats).map((category) => ({
      category,
      attempts: catAttemptMap.get(category) ?? 0,
      revenueInrMinorUnits: revByCatMap.get(category) ?? 0,
    }));

    const operatingExpensesMinor = Math.round(
      (businessTargetsConfig.monthlyOperatingExpensesInr || 0) * 100
    );
    const estimatedOperatingProfitMinor = Math.max(
      0,
      rev.netCollectionsInrMinorUnits - rev.gatewayChargesInrMinorUnits - operatingExpensesMinor
    );

    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const ordersMonthlyAgg = await OrderModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          status: { $in: ["paid", "partially_refunded", "refunded"] },
          paidAt: { $gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
          count: { $sum: 1 },
        },
      },
    ]);
    const ordersCountMap = new Map(ordersMonthlyAgg.map((o) => [o._id, o.count]));
    revenueTrend = rev.historicalMonthlyTrend.map((t) => ({
      ...t,
      ordersCount: ordersCountMap.get(t.month) ?? (t.grossInrMinorUnits > 0 ? 1 : 0),
    }));

    const curMonthKey = `${monthStart.getUTCFullYear()}-${String(monthStart.getUTCMonth() + 1).padStart(2, "0")}`;
    revenueVsExpenses = revenueTrend.slice(-3).map((t) => ({
      label: t.month,
      revenueInr: Math.round(t.grossInrMinorUnits / 100),
      expensesInr:
        t.month === curMonthKey
          ? Math.round((operatingExpensesMinor + rev.gatewayChargesInrMinorUnits) / 100)
          : Math.round(operatingExpensesMinor / 100),
    }));

    financialSummary = {
      monthlyTargetInrMinorUnits: rev.monthlyTargetInrMinorUnits,
      actualGrossCollectionsInrMinorUnits: rev.actualGrossCollectionsInrMinorUnits,
      actualGrossCollectionsUsdMinorUnits: rev.actualGrossCollectionsUsdMinorUnits,
      combinedInrEquivalentGrossMinorUnits: rev.combinedInrEquivalentGrossMinorUnits,
      netCollectionsInrMinorUnits: rev.netCollectionsInrMinorUnits,
      refundsInrMinorUnits: rev.refundsInrMinorUnits,
      gatewayChargesInrMinorUnits: rev.gatewayChargesInrMinorUnits,
      operatingExpensesInrMinorUnits: operatingExpensesMinor,
      estimatedOperatingProfitInrMinorUnits: estimatedOperatingProfitMinor,
      pendingPaymentsCount: pendingOrdersList.length,
      pendingPaymentsMinorUnits,
      abandonedCheckoutsCount,
      mockExamSalesCount,
      packageSalesCount,
      consultationBookingsCount: pendingConsultations + upcomingAppointmentsCount,
      targetAchievementPercent: rev.targetAchievementPercent,
      averageOrderValueMinorUnits: rev.averageOrderValueMinorUnits,
      registrationToPurchaseConversionPercent: rev.registrationToPurchaseConversionPercent,
    };
    servicePerformance = rev.revenueByPackage;
    recentPayments = latestPays;
  }

  // Remaining days in current UTC month for pace projections
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const remainingDaysInMonth = Math.max(1, daysInMonth - now.getUTCDate() + 1);

  const buildTargetRow = (
    key: string,
    label: string,
    unit: "INR" | "count",
    actual: number,
    target: number,
    daysLeft: number
  ) => {
    const safeTarget = Math.max(1, target);
    const remaining = Math.max(0, target - actual);
    return {
      key,
      label,
      unit,
      actual,
      target,
      achievementPercent: Math.round((actual / safeTarget) * 1000) / 10,
      remaining,
      requiredDailyPace: Math.ceil(remaining / Math.max(1, daysLeft)),
    };
  };

  const actualMonthlyRevInr =
    financialSummary && typeof financialSummary.combinedInrEquivalentGrossMinorUnits === "number"
      ? Math.round(financialSummary.combinedInrEquivalentGrossMinorUnits / 100)
      : 0;

  const businessTargets = [
    buildTargetRow(
      "monthlyRevenueTargetInr",
      "Monthly Revenue (INR)",
      "INR",
      actualMonthlyRevInr,
      businessTargetsConfig.monthlyRevenueTargetInr,
      remainingDaysInMonth
    ),
    buildTargetRow(
      "weeklyLeadTarget",
      "Weekly Leads",
      "count",
      weeklyLeadsCount,
      businessTargetsConfig.weeklyLeadTarget,
      7
    ),
    buildTargetRow(
      "monthlyRegistrationTarget",
      "Monthly Registrations",
      "count",
      monthlyRegistrationsCount,
      businessTargetsConfig.monthlyRegistrationTarget,
      remainingDaysInMonth
    ),
    buildTargetRow(
      "monthlyConsultationTarget",
      "Monthly Consultations",
      "count",
      monthlyConsultationsCount,
      businessTargetsConfig.monthlyConsultationTarget,
      remainingDaysInMonth
    ),
    buildTargetRow(
      "monthlyMockExamSalesTarget",
      "Mock Exam Sales",
      "count",
      mockExamSalesCount,
      businessTargetsConfig.monthlyMockExamSalesTarget,
      remainingDaysInMonth
    ),
    buildTargetRow(
      "monthlyPackageSalesTarget",
      "Package Sales",
      "count",
      packageSalesCount,
      businessTargetsConfig.monthlyPackageSalesTarget,
      remainingDaysInMonth
    ),
  ];

  const abandonedCount =
    financialSummary && typeof financialSummary.abandonedCheckoutsCount === "number"
      ? financialSummary.abandonedCheckoutsCount
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    filters: {
      range,
      from: fromDate ? fromDate.toISOString() : null,
      to: toDate ? toDate.toISOString() : null,
      countryCode: filters?.countryCode ?? null,
      residenceCountry: filters?.residenceCountry ?? null,
      authorityCode: filters?.authorityCode ?? null,
      examCategory: filters?.examCategory ?? null,
      leadSource: filters?.leadSource ?? null,
      currency: filters?.currency ?? "ALL",
    },
    leads: {
      totalLeads,
      totalEnquiries: leadEnquiryTotalsAgg[0]?.totalEnquiries ?? totalLeads,
      repeatEnquiries: leadEnquiryTotalsAgg[0]?.repeatEnquiries ?? 0,
      googleSearchLeads: leadEnquiryTotalsAgg[0]?.googleSearchLeads ?? 0,
      registeredLeads: leadEnquiryTotalsAgg[0]?.registeredLeads ?? 0,
      duplicateConflictsPending: leadConflictCount,
      newLeads,
      qualifiedLeads,
      followUpLeads,
      convertedLeads,
      leadConversionRatePercent:
        totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 1000) / 10 : 0,
      leadToRegistrationRatePercent:
        totalLeads > 0
          ? Math.round(((leadEnquiryTotalsAgg[0]?.registeredLeads ?? 0) / totalLeads) * 1000) / 10
          : 0,
      leadsBySource: leadsBySourceAgg.map((l) => ({ source: l._id || "other", count: l.count })),
    },
    students: {
      totalRegistrations: totalStudents,
      newRegistrationsLast7Days: newRegistrationsInRange,
      verifiedStudents,
      unverifiedStudents: Math.max(0, totalStudents - verifiedStudents),
      decidedStudents,
      undecidedStudents,
      payingStudents: paidStudentIds.length,
      nonPayingStudents: Math.max(0, totalStudents - paidStudentIds.length),
      activePathways: activePathwaysCount,
      interventionRequired: activeInterventions,
      countryDistribution: countryDistribution.map((c) => ({
        countryCode: c._id ?? "UNDECIDED",
        count: c.count,
      })),
    },
    geo: {
      byResidenceCountry: residenceDistribution.map((r) => ({
        country: r._id || "Not Specified",
        count: r.count,
      })),
      byDestinationCountry: countryDistribution.map((c) => ({
        countryCode: c._id ?? "UNDECIDED",
        count: c.count,
      })),
      revenueByDestination,
      fxMethodology: {
        reportingCurrency: "INR",
        usdToInrRate,
        currencyFilter: filters?.currency ?? "ALL",
        note: `Original INR and USD collections preserved separately; INR equivalent converts USD at configured 1 USD = ₹${usdToInrRate} reference rate.`,
      },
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
      correctionRequests: correctionDocuments,
      pendingProfileVerifications,
      pendingAcademicVerifications,
      openSupportTickets: openTickets,
      activeConsultationRequests: pendingConsultations,
      upcomingConsultationsCount: pendingConsultations + upcomingAppointmentsCount,
      activeInterventions,
      abandonedCheckoutsCount: abandonedCount,
      expiringServicesCount,
      blockedMilestonesCount,
      deadLetterJobs,
    },
    financial: financialSummary,
    businessTargets,
    businessTargetsConfig,
    marketingRegistrationKpis: await computeMarketingRegistrationKpis({
      windowStart: fromDate,
      windowEnd: toDate,
      dailyTargets: {
        initial: businessTargetsConfig.dailyRegistrationTargetInitial ?? 50,
        growth: businessTargetsConfig.dailyRegistrationTargetGrowth ?? 100,
        advanced: businessTargetsConfig.dailyRegistrationTargetAdvanced ?? 300,
        activeTarget: businessTargetsConfig.activeDailyRegistrationTarget ?? 50,
      },
    }),
    recentPayments,
    charts: {
      registrationTrend: registrationTrendAgg.map((r) => ({ date: r._id, count: r.count })),
      revenueTrend,
      conversionFunnel: [
        { stage: "Leads", count: totalLeads },
        { stage: "Registered", count: totalStudents },
        { stage: "Email Verified", count: verifiedStudents },
        { stage: "Destination Decided", count: decidedStudents },
        { stage: "Paid Customers", count: paidStudentIds.length },
      ],
      pathwayProgressDistribution: pathwayStagesAgg.map((s) => ({
        status: s._id,
        count: s.count,
      })),
      servicePerformance,
      examSalesByCategory,
      pendingPaymentAgeing,
      revenueVsExpenses,
    },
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

export async function getRevenueTargetsConfig() {
  const [monthlySetting, configSetting] = await Promise.all([
    SystemSettingModel.findOne({ key: "monthly_revenue_target_inr_minor" }).lean(),
    SystemSettingModel.findOne({ key: "revenue_targets_config" }).lean(),
  ]);

  const monthlyTargetInr =
    typeof monthlySetting?.value === "number" && monthlySetting.value > 0
      ? Math.round(monthlySetting.value / 100)
      : 1_000_000;

  const extra =
    typeof configSetting?.value === "object" && configSetting.value !== null
      ? (configSetting.value as Record<string, unknown>)
      : {};

  return {
    monthlyTargetInr,
    quarterlyTargetInr:
      typeof extra.quarterlyTargetInr === "number" ? extra.quarterlyTargetInr : monthlyTargetInr * 3,
    annualTargetInr:
      typeof extra.annualTargetInr === "number" ? extra.annualTargetInr : monthlyTargetInr * 12,
    countryTargetsInr:
      typeof extra.countryTargetsInr === "object" && extra.countryTargetsInr !== null
        ? (extra.countryTargetsInr as Record<string, number>)
        : {},
    examTargetsInr:
      typeof extra.examTargetsInr === "object" && extra.examTargetsInr !== null
        ? (extra.examTargetsInr as Record<string, number>)
        : {},
  };
}

export async function getBusinessTargetsConfig(): Promise<BusinessTargetsConfig> {
  const [monthlyRevSetting, businessSetting, expenseSetting] = await Promise.all([
    SystemSettingModel.findOne({ key: "monthly_revenue_target_inr_minor" }).lean(),
    SystemSettingModel.findOne({ key: "business_targets_config" }).lean(),
    SystemSettingModel.findOne({ key: "monthly_operating_expenses_inr_minor" }).lean(),
  ]);

  const raw =
    typeof businessSetting?.value === "object" && businessSetting.value !== null
      ? (businessSetting.value as Partial<BusinessTargetsConfig>)
      : {};

  const monthlyRevenueTargetInr =
    typeof raw.monthlyRevenueTargetInr === "number" && raw.monthlyRevenueTargetInr > 0
      ? raw.monthlyRevenueTargetInr
      : typeof monthlyRevSetting?.value === "number" && monthlyRevSetting.value > 0
      ? Math.round(monthlyRevSetting.value / 100)
      : DEFAULT_BUSINESS_TARGETS.monthlyRevenueTargetInr;

  const monthlyOperatingExpensesInr =
    typeof raw.monthlyOperatingExpensesInr === "number" && raw.monthlyOperatingExpensesInr >= 0
      ? raw.monthlyOperatingExpensesInr
      : typeof expenseSetting?.value === "number" && expenseSetting.value >= 0
      ? Math.round(expenseSetting.value / 100)
      : DEFAULT_BUSINESS_TARGETS.monthlyOperatingExpensesInr;

  return {
    monthlyRevenueTargetInr,
    weeklyLeadTarget:
      typeof raw.weeklyLeadTarget === "number" && raw.weeklyLeadTarget > 0
        ? raw.weeklyLeadTarget
        : DEFAULT_BUSINESS_TARGETS.weeklyLeadTarget,
    monthlyRegistrationTarget:
      typeof raw.monthlyRegistrationTarget === "number" && raw.monthlyRegistrationTarget > 0
        ? raw.monthlyRegistrationTarget
        : DEFAULT_BUSINESS_TARGETS.monthlyRegistrationTarget,
    dailyRegistrationTargetInitial:
      typeof raw.dailyRegistrationTargetInitial === "number" &&
      raw.dailyRegistrationTargetInitial > 0
        ? raw.dailyRegistrationTargetInitial
        : DEFAULT_BUSINESS_TARGETS.dailyRegistrationTargetInitial,
    dailyRegistrationTargetGrowth:
      typeof raw.dailyRegistrationTargetGrowth === "number" &&
      raw.dailyRegistrationTargetGrowth > 0
        ? raw.dailyRegistrationTargetGrowth
        : DEFAULT_BUSINESS_TARGETS.dailyRegistrationTargetGrowth,
    dailyRegistrationTargetAdvanced:
      typeof raw.dailyRegistrationTargetAdvanced === "number" &&
      raw.dailyRegistrationTargetAdvanced > 0
        ? raw.dailyRegistrationTargetAdvanced
        : DEFAULT_BUSINESS_TARGETS.dailyRegistrationTargetAdvanced,
    activeDailyRegistrationTarget:
      typeof raw.activeDailyRegistrationTarget === "number" &&
      raw.activeDailyRegistrationTarget > 0
        ? raw.activeDailyRegistrationTarget
        : DEFAULT_BUSINESS_TARGETS.activeDailyRegistrationTarget,
    monthlyConsultationTarget:
      typeof raw.monthlyConsultationTarget === "number" && raw.monthlyConsultationTarget > 0
        ? raw.monthlyConsultationTarget
        : DEFAULT_BUSINESS_TARGETS.monthlyConsultationTarget,
    monthlyMockExamSalesTarget:
      typeof raw.monthlyMockExamSalesTarget === "number" && raw.monthlyMockExamSalesTarget > 0
        ? raw.monthlyMockExamSalesTarget
        : DEFAULT_BUSINESS_TARGETS.monthlyMockExamSalesTarget,
    monthlyPackageSalesTarget:
      typeof raw.monthlyPackageSalesTarget === "number" && raw.monthlyPackageSalesTarget > 0
        ? raw.monthlyPackageSalesTarget
        : DEFAULT_BUSINESS_TARGETS.monthlyPackageSalesTarget,
    monthlyOperatingExpensesInr,
  };
}

export async function updateBusinessTargetsConfig(
  actorUserId: string,
  payload: BusinessTargetsConfig
): Promise<BusinessTargetsConfig> {
  const revMinorUnits = Math.round(payload.monthlyRevenueTargetInr * 100);
  const expMinorUnits = Math.round(payload.monthlyOperatingExpensesInr * 100);

  await Promise.all([
    SystemSettingModel.findOneAndUpdate(
      { key: "business_targets_config" },
      {
        $set: {
          value: payload,
          description: "Configurable multi-KPI monthly/weekly business targets.",
          updatedBy: actorUserId,
        },
      },
      { upsert: true, new: true }
    ),
    SystemSettingModel.findOneAndUpdate(
      { key: "monthly_revenue_target_inr_minor" },
      {
        $set: {
          value: revMinorUnits,
          description: "Monthly gross revenue target in INR minor currency units (paise).",
          updatedBy: actorUserId,
        },
      },
      { upsert: true, new: true }
    ),
    SystemSettingModel.findOneAndUpdate(
      { key: "monthly_operating_expenses_inr_minor" },
      {
        $set: {
          value: expMinorUnits,
          description: "Monthly operating expenses in INR minor currency units (paise).",
          updatedBy: actorUserId,
        },
      },
      { upsert: true, new: true }
    ),
  ]);

  return payload;
}

export async function getCrmStudentList(params: {
  callerUserId: string;
  permissions: string[];
  search?: string;
  page: number;
  limit: number;
  tab?: string;
  countryCode?: string;
  authorityCode?: string;
  examCategory?: string;
  verificationStatus?: string;
  tag?: string;
  mentorId?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}) {
  const canReadAll =
    hasPermission(params.permissions, "*") ||
    hasPermission(params.permissions, "students:read") ||
    hasPermission(params.permissions, "finance:read");

  let allowedUserIds: mongoose.Types.ObjectId[] | null = null;
  if (!canReadAll) {
    const activeAssigns = await MentorAssignmentModel.find({
      mentorUserId: new mongoose.Types.ObjectId(params.callerUserId),
      status: "active",
    })
      .select("studentUserId")
      .lean();
    allowedUserIds = activeAssigns.map((a) => a.studentUserId);
  }

  const filter: Record<string, unknown> = {};
  if (allowedUserIds) {
    filter.userId = { $in: allowedUserIds };
  }

  if (params.search?.trim()) {
    const rx = new RegExp(escapeRegex(params.search.trim()), "i");
    filter.$or = [{ fullName: rx }, { studentId: rx }, { targetCountryCode: rx }];
  }

  if (params.countryCode) {
    filter.targetCountryCode = params.countryCode === "UNDECIDED" ? null : params.countryCode;
  }
  if (params.authorityCode) {
    filter.targetAuthorityCode = params.authorityCode;
  }
  if (params.examCategory) {
    filter.targetExamCode = new RegExp(escapeRegex(params.examCategory), "i");
  }
  if (params.tag) {
    filter.tags = params.tag;
  }
  if (params.mentorId && mongoose.Types.ObjectId.isValid(params.mentorId)) {
    filter.assignedMentorId = new mongoose.Types.ObjectId(params.mentorId);
  }
  if (params.verificationStatus) {
    filter.profileVerificationStatus = params.verificationStatus;
  }

  if (params.tab && params.tab !== "all") {
    if (params.tab === "decided") filter.destinationDecision = "decided";
    else if (params.tab === "not_decided") filter.destinationDecision = "not_decided";
    else if (params.tab === "archived") filter.archivedAt = { $ne: null };
    else if (params.tab === "verified") {
      const verifiedUsers = await UserModel.find({ accountType: "student", emailVerified: true })
        .select("_id")
        .lean();
      filter.userId = { $in: verifiedUsers.map((u) => u._id) };
    } else if (params.tab === "unverified") {
      const unverifiedUsers = await UserModel.find({ accountType: "student", emailVerified: false })
        .select("_id")
        .lean();
      filter.userId = { $in: unverifiedUsers.map((u) => u._id) };
    } else if (params.tab === "suspended") {
      const suspendedUsers = await UserModel.find({ accountType: "student", status: "suspended" })
        .select("_id")
        .lean();
      filter.userId = { $in: suspendedUsers.map((u) => u._id) };
    } else if (params.tab === "active_pathways") {
      const pathwayUsers = await StudentPathwayModel.distinct("studentUserId", { status: "active" });
      filter.userId = { $in: pathwayUsers };
    } else if (params.tab === "intervention") {
      const intUsers = await InterventionTaskModel.distinct("studentUserId", {
        status: { $in: ["open", "in_progress"] },
      });
      filter.userId = { $in: intUsers };
    }
  } else if (params.tab !== "archived") {
    // Keep non-archived default unless explicitly requesting archived
  }

  const sortField =
    params.sortBy === "fullName"
      ? "fullName"
      : params.sortBy === "studentId"
      ? "studentId"
      : "createdAt";
  const sortDir = params.sortOrder === "asc" ? 1 : -1;

  const skip = (params.page - 1) * params.limit;
  const [
    profiles,
    total,
    totalAll,
    verifiedCount,
    decidedCount,
    notDecidedCount,
    activePathwayStudentIds,
    paidStudentIds,
  ] = await Promise.all([
    StudentProfileModel.find(filter)
      .sort({ [sortField]: sortDir })
      .skip(skip)
      .limit(params.limit)
      .lean(),
    StudentProfileModel.countDocuments(filter),
    StudentProfileModel.countDocuments(),
    UserModel.countDocuments({ accountType: "student", emailVerified: true }),
    StudentProfileModel.countDocuments({ destinationDecision: "decided" }),
    StudentProfileModel.countDocuments({ destinationDecision: "not_decided" }),
    StudentPathwayModel.distinct("studentUserId", { status: "active" }),
    OrderModel.distinct("studentUserId", { status: { $in: ["paid", "partially_refunded"] } }),
  ]);

  const userIds = profiles.map((p) => p.userId);
  const [users, pathways, orders, readinessDocs] = await Promise.all([
    UserModel.find({ _id: { $in: userIds } })
      .select("email emailVerified status lastLoginAt")
      .lean(),
    StudentPathwayModel.find({ studentUserId: { $in: userIds }, status: "active" })
      .select("studentUserId completionPercent stages")
      .lean(),
    OrderModel.find({
      studentUserId: { $in: userIds },
      status: { $in: ["paid", "partially_refunded"] },
    })
      .select("studentUserId")
      .lean(),
    ReadinessAssessmentModel.find({ studentUserId: { $in: userIds } })
      .sort({ updatedAt: -1 })
      .select("studentUserId classification")
      .lean(),
  ]);

  const userById = new Map(users.map((u) => [String(u._id), u]));
  const pathwayByUserId = new Map(pathways.map((pw) => [String(pw.studentUserId), pw]));
  const paidSet = new Set(orders.map((o) => String(o.studentUserId)));
  const readinessByUserId = new Map<string, string>();
  for (const r of readinessDocs) {
    if (!readinessByUserId.has(String(r.studentUserId))) {
      readinessByUserId.set(String(r.studentUserId), r.classification);
    }
  }

  const students = profiles.map((p) => {
    const uid = String(p.userId);
    const u = userById.get(uid);
    const pw = pathwayByUserId.get(uid) as
      | { completionPercent?: number; stages?: { name: string; status: string }[] }
      | undefined;
    const currentStage =
      pw?.stages?.find((s) => s.status !== "completed" && s.status !== "verified")?.name ?? null;

    return {
      studentUserId: uid,
      studentId: p.studentId,
      fullName: p.fullName,
      email: u?.email ?? "",
      phoneCountryCode: p.phoneCountryCode,
      phoneNumber: p.phoneNumber,
      avatarDataUrl: p.avatarDataUrl,
      emailVerified: u?.emailVerified ?? false,
      accountStatus: u?.status ?? "active",
      lastLoginAt: u?.lastLoginAt ?? null,
      destinationDecision: p.destinationDecision,
      targetCountryCode: p.targetCountryCode,
      targetAuthorityCode: p.targetAuthorityCode,
      targetExamCode: p.targetExamCode,
      targetState: p.targetState ?? null,
      assignedMentorId: p.assignedMentorId ? String(p.assignedMentorId) : null,
      assignedCounsellorId: p.assignedCounsellorId ? String(p.assignedCounsellorId) : null,
      tags: p.tags ?? [],
      archivedAt: p.archivedAt ?? null,
      profileVerificationStatus: p.profileVerificationStatus ?? "pending",
      academicVerificationStatus: p.academicVerificationStatus ?? "pending",
      registrationVerificationStatus: p.registrationVerificationStatus ?? "pending",
      academicProfile: p.academicProfile ?? null,
      pathwayProgressPercent: pw?.completionPercent ?? 0,
      currentMilestone: currentStage,
      isPaid: paidSet.has(uid),
      readinessClassification: readinessByUserId.get(uid) ?? "Insufficient Data",
      createdAt: p.createdAt,
    };
  });

  return {
    students,
    total,
    kpis: {
      total: totalAll,
      verified: verifiedCount,
      unverified: Math.max(0, totalAll - verifiedCount),
      decided: decidedCount,
      notDecided: notDecidedCount,
      activePathways: activePathwayStudentIds.length,
      paying: paidStudentIds.length,
    },
  };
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
