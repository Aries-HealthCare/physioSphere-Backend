import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AppointmentModel } from "../../database/models/appointment.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { ExaminationResultModel } from "../../database/models/examinationResult.model";
import { LeadModel } from "../../database/models/lead.model";
import { MentorAssignmentModel } from "../../database/models/mentorAssignment.model";
import { OrderModel } from "../../database/models/order.model";
import { PaymentModel } from "../../database/models/payment.model";
import { RefundModel } from "../../database/models/refund.model";
import { StudentPathwayModel } from "../../database/models/studentPathway.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { UserModel } from "../../database/models/user.model";
import { BadRequestError } from "../../utils/appError";
import { getBusinessTargetsConfig } from "../dashboard/dashboard.service";
import {
  computeMarketingRegistrationKpis,
  type MarketingRegistrationKpis,
} from "../public/registrationUniverse.service";

export const REPORT_PERIODS = [
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "yearly",
  "custom",
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const EXPORT_REPORT_TYPES = [
  "executive",
  "leads",
  "countries",
  "pathways",
  "commerce",
  "professors",
  "employees",
  "consultations",
  "revenue",
  "pnl",
  "targets",
] as const;

export type ExportReportType = (typeof EXPORT_REPORT_TYPES)[number];

export const FINANCE_RESTRICTED_REPORT_TYPES = new Set<ExportReportType>([
  "revenue",
  "pnl",
  "targets",
  "commerce",
]);

export interface EnterpriseReport {
  generatedAt: string;
  window: {
    period: ReportPeriod;
    start: string;
    end: string;
    days: number;
  };
  executive: {
    totalLeads: number;
    totalEnquiries: number;
    repeatEnquiries: number;
    googleSearchLeads: number;
    websiteLeads: number;
    convertedLeads: number;
    registeredLeads: number;
    leadConversionRatePercent: number;
    leadToRegistrationRatePercent: number;
    studentRegistrations: number;
    emailVerifiedStudents: number;
    paidStudents: number;
    consultationRequests: number;
    appointmentsBooked: number;
    appointmentsCompleted: number;
  };
  leadSources: {
    source: string;
    totalLeads: number;
    convertedLeads: number;
    conversionRatePercent: number;
  }[];
  countries: {
    separationNotice: string;
    byResidenceCountry: {
      country: string;
      registeredStudents: number;
      verifiedStudents: number;
      paidStudents: number;
    }[];
    bySelectedDestination: {
      destinationCode: string;
      students: number;
      paidOrders: number;
      grossRevenueInr: number;
    }[];
  };
  pathways: {
    totalAssigned: number;
    averageCompletionPercent: number;
    byCountry: {
      countryCode: string;
      students: number;
      avgCompletionPercent: number;
      completedMilestones: number;
      overdueMilestones: number;
    }[];
  };
  commerce: {
    totalPaidOrders: number;
    mockExamSalesCount: number;
    predefinedPackageSalesCount: number;
    customPackageSalesCount: number;
    byService: {
      itemCode: string;
      itemName: string;
      itemType: string;
      unitsSold: number;
      grossAmountInr: number;
    }[];
  };
  operations: {
    studentPerformance: {
      evaluatedAttempts: number;
      meanScorePercent: number;
      benchmarkMetCount: number;
      byExamCategory: {
        examCategory: string;
        attempts: number;
        meanScorePercent: number;
      }[];
    };
    professorPerformance: {
      userId: string;
      fullName: string;
      designation: string;
      assignedStudents: number;
      scheduledCalls: number;
      completedCalls: number;
      publishedReports: number;
      totalTeachingMinutes: number;
    }[];
    employeePerformance: {
      userId: string;
      fullName: string;
      designation: string;
      assignedLeads: number;
      convertedLeads: number;
      conversionRatePercent: number;
    }[];
    consultations: {
      requestsTotal: number;
      requestsPaid: number;
      appointmentsScheduled: number;
      appointmentsCompleted: number;
      appointmentsCancelled: number;
    };
  };
  financeRestricted: boolean;
  marketingRegistrationKpis: MarketingRegistrationKpis;
  finance: {
    currency: "INR";
    usdToInrRate: number;
    grossCollectionsInr: number;
    discountsInr: number;
    taxesInr: number;
    refundsInr: number;
    refundCount: number;
    netCollectionsInr: number;
    gatewayFeesInr: number;
    operatingExpensesInr: number;
    estimatedOperatingProfitInr: number;
    outstandingReceivablesInr: number;
    businessTargets: {
      revenue: { actual: number; target: number; achievementPercent: number };
      leads: { actual: number; target: number; achievementPercent: number };
      registrations: { actual: number; target: number; achievementPercent: number };
      consultations: { actual: number; target: number; achievementPercent: number };
      mockExamSales: { actual: number; target: number; achievementPercent: number };
      packageSales: { actual: number; target: number; achievementPercent: number };
    };
  } | null;
  metricDefinitions: {
    metric: string;
    formula: string;
    source: string;
  }[];
}

export function resolveDateWindow(
  period: ReportPeriod,
  startDateStr?: string,
  endDateStr?: string
): { period: ReportPeriod; start: Date; end: Date; days: number } {
  const now = new Date();
  let start: Date;
  let end = now;

  switch (period) {
    case "daily":
      start = new Date(now.getTime() - 24 * 60 * 60_000);
      break;
    case "weekly":
      start = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
      break;
    case "monthly":
      start = new Date(now.getTime() - 30 * 24 * 60 * 60_000);
      break;
    case "quarterly":
      start = new Date(now.getTime() - 90 * 24 * 60 * 60_000);
      break;
    case "yearly":
      start = new Date(now.getTime() - 365 * 24 * 60 * 60_000);
      break;
    case "custom": {
      if (!startDateStr || !endDateStr) {
        throw BadRequestError(
          "INVALID_CUSTOM_DATE_RANGE",
          "startDate and endDate are required when period=custom."
        );
      }
      const parsedStart = new Date(startDateStr);
      const parsedEnd = new Date(endDateStr);
      if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
        throw BadRequestError("INVALID_CUSTOM_DATE_RANGE", "startDate or endDate is invalid.");
      }
      if (parsedEnd.getTime() < parsedStart.getTime()) {
        throw BadRequestError(
          "INVALID_CUSTOM_DATE_RANGE",
          "endDate must be equal to or after startDate."
        );
      }
      // Extend date-only YYYY-MM-DD end bound to end of UTC day
      const adjustedEnd =
        endDateStr.length <= 10
          ? new Date(parsedEnd.getTime() + 24 * 60 * 60_000 - 1)
          : parsedEnd;
      start = parsedStart;
      end = adjustedEnd;
      break;
    }
  }

  const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60_000)));
  return { period, start, end, days };
}

function toInrUnits(minorUnits: number, currency: string, usdToInrRate: number): number {
  const major = minorUnits / 100;
  return currency === "USD" ? major * usdToInrRate : major;
}

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

export async function buildEnterpriseReport(params: {
  period: ReportPeriod;
  startDate?: string;
  endDate?: string;
  includeFinance: boolean;
}): Promise<EnterpriseReport> {
  const window = resolveDateWindow(params.period, params.startDate, params.endDate);
  const dateFilter = { $gte: window.start, $lte: window.end };

  const [
    fxSetting,
    targetsConfig,
    leads,
    studentProfiles,
    studentUsers,
    paidOrders,
    unpaidOrders,
    payments,
    refunds,
    pathways,
    examResults,
    consultRequests,
    appointments,
    staffUsers,
    adminProfiles,
    mentorAssignments,
  ] = await Promise.all([
    SystemSettingModel.findOne({ key: "usd_to_inr_reference_rate" }).lean(),
    getBusinessTargetsConfig(),
    LeadModel.find({ createdAt: dateFilter }).lean(),
    StudentProfileModel.find({ createdAt: dateFilter }).lean(),
    UserModel.find({ accountType: "student", createdAt: dateFilter })
      .select("_id emailVerified")
      .lean(),
    OrderModel.find({
      status: { $in: ["paid", "partially_refunded", "refunded"] },
      $or: [{ paidAt: dateFilter }, { paidAt: null, createdAt: dateFilter }],
    }).lean(),
    OrderModel.find({
      status: { $in: ["created", "payment_pending"] },
      createdAt: dateFilter,
    }).lean(),
    PaymentModel.find({
      status: "captured",
      $or: [{ capturedAt: dateFilter }, { capturedAt: null, createdAt: dateFilter }],
    }).lean(),
    RefundModel.find({
      status: "processed",
      processedAt: dateFilter,
    }).lean(),
    StudentPathwayModel.find({ createdAt: dateFilter }).lean(),
    ExaminationResultModel.find({ scoredAt: dateFilter }).lean(),
    ConsultationRequestModel.find({ createdAt: dateFilter }).lean(),
    AppointmentModel.find({ scheduledFor: dateFilter }).lean(),
    UserModel.find({ accountType: "admin", status: "active", isHiddenOwner: { $ne: true } })
      .select("_id email roleKeys")
      .lean(),
    AdminProfileModel.find().select("userId fullName designation").lean(),
    MentorAssignmentModel.find({ status: "active" }).select("mentorUserId studentUserId").lean(),
  ]);

  const usdToInrRate =
    typeof fxSetting?.value === "number" && fxSetting.value > 0 ? fxSetting.value : 84;

  // All student profiles for mapping paid orders back to residence / destination countries cleanly
  const paidOrderStudentIds = [...new Set(paidOrders.map((o) => String(o.studentUserId)))];
  const paidStudentProfiles =
    paidOrderStudentIds.length > 0
      ? await StudentProfileModel.find({ userId: { $in: paidOrderStudentIds } })
          .select("userId residentialCountry targetCountryCode")
          .lean()
      : [];
  const profileByUserId = new Map(paidStudentProfiles.map((p) => [String(p.userId), p]));
  const paidUserSet = new Set(paidOrderStudentIds);

  // Executive & Lead Sources
  const totalLeads = leads.length;
  const totalEnquiries = leads.reduce((sum, l) => sum + Math.max(1, l.enquiryCount ?? 1), 0);
  const repeatEnquiries = Math.max(0, totalEnquiries - totalLeads);
  const googleSearchLeads = leads.filter(
    (l) =>
      l.leadSource === "google_organic" ||
      (l.leadSource === "organic_search" && (l.referrer || "").toLowerCase().includes("google."))
  ).length;
  const websiteLeads = leads.filter((l) =>
    ["direct_website", "organic_search", "google_organic", "bing_organic"].includes(l.leadSource)
  ).length;
  const registeredLeads = leads.filter(
    (l) =>
      Boolean(l.linkedStudentUserId) ||
      l.registrationStatus === "registered_unverified" ||
      l.registrationStatus === "registered_verified"
  ).length;
  const convertedLeads = leads.filter((l) => l.status === "Converted").length;

  const sourceMap = new Map<string, { totalLeads: number; convertedLeads: number }>();
  for (const lead of leads) {
    const key = lead.leadSource || "other";
    const entry = sourceMap.get(key) ?? { totalLeads: 0, convertedLeads: 0 };
    entry.totalLeads += 1;
    if (lead.status === "Converted") entry.convertedLeads += 1;
    sourceMap.set(key, entry);
  }
  const leadSources = [...sourceMap.entries()]
    .map(([source, vals]) => ({
      source,
      totalLeads: vals.totalLeads,
      convertedLeads: vals.convertedLeads,
      conversionRatePercent: pct(vals.convertedLeads, vals.totalLeads),
    }))
    .sort((a, b) => b.totalLeads - a.totalLeads);

  const verifiedUserSet = new Set(studentUsers.filter((u) => u.emailVerified).map((u) => String(u._id)));

  // Country Separation: Residence vs Destination
  const residenceMap = new Map<
    string,
    { registeredStudents: number; verifiedStudents: number; paidStudents: number }
  >();
  const destinationMap = new Map<
    string,
    { students: number; paidOrders: number; grossRevenueInr: number }
  >();

  for (const sp of studentProfiles) {
    const resCountry = (sp.residentialCountry || "Unknown").trim() || "Unknown";
    const resEntry = residenceMap.get(resCountry) ?? {
      registeredStudents: 0,
      verifiedStudents: 0,
      paidStudents: 0,
    };
    resEntry.registeredStudents += 1;
    if (verifiedUserSet.has(String(sp.userId))) resEntry.verifiedStudents += 1;
    if (paidUserSet.has(String(sp.userId))) resEntry.paidStudents += 1;
    residenceMap.set(resCountry, resEntry);

    const destKey =
      sp.destinationDecision === "decided" && sp.targetCountryCode
        ? sp.targetCountryCode
        : "UNDECIDED";
    const destEntry = destinationMap.get(destKey) ?? {
      students: 0,
      paidOrders: 0,
      grossRevenueInr: 0,
    };
    destEntry.students += 1;
    destinationMap.set(destKey, destEntry);
  }

  for (const order of paidOrders) {
    const prof = profileByUserId.get(String(order.studentUserId));
    const destKey = prof?.targetCountryCode || "UNDECIDED";
    const destEntry = destinationMap.get(destKey) ?? {
      students: 0,
      paidOrders: 0,
      grossRevenueInr: 0,
    };
    destEntry.paidOrders += 1;
    destEntry.grossRevenueInr += Math.round(toInrUnits(order.totalMinorUnits, order.currency, usdToInrRate));
    destinationMap.set(destKey, destEntry);
  }

  const byResidenceCountry = [...residenceMap.entries()]
    .map(([country, v]) => ({ country, ...v }))
    .sort((a, b) => b.registeredStudents - a.registeredStudents);

  const bySelectedDestination = [...destinationMap.entries()]
    .map(([destinationCode, v]) => ({ destinationCode, ...v }))
    .sort((a, b) => b.grossRevenueInr - a.grossRevenueInr || b.students - a.students);

  // Pathways
  const pathwayByCountryMap = new Map<
    string,
    { students: number; completionSum: number; completedMilestones: number; overdueMilestones: number }
  >();
  let totalCompletionSum = 0;
  const nowMs = Date.now();

  for (const pw of pathways) {
    const stages = pw.stages || [];
    const completedCount = stages.filter(
      (s) => s.stageStatus === "Completed" || s.stageStatus === "Verified"
    ).length;
    const overdueCount = stages.filter(
      (s) =>
        s.stageStatus !== "Completed" &&
        s.stageStatus !== "Verified" &&
        s.deadlineAt &&
        new Date(s.deadlineAt).getTime() < nowMs
    ).length;
    const compPct = stages.length > 0 ? Math.round((completedCount / stages.length) * 100) : 0;
    totalCompletionSum += compPct;

    const cc = pw.countryCode || "OTHER";
    const row = pathwayByCountryMap.get(cc) ?? {
      students: 0,
      completionSum: 0,
      completedMilestones: 0,
      overdueMilestones: 0,
    };
    row.students += 1;
    row.completionSum += compPct;
    row.completedMilestones += completedCount;
    row.overdueMilestones += overdueCount;
    pathwayByCountryMap.set(cc, row);
  }

  // Commerce breakdown
  let mockExamSalesCount = 0;
  let predefinedPackageSalesCount = 0;
  let customPackageSalesCount = 0;
  const itemSalesMap = new Map<
    string,
    { itemCode: string; itemName: string; itemType: string; unitsSold: number; grossAmountInr: number }
  >();

  for (const order of paidOrders) {
    if (order.purchaseModel === "predefined_package") predefinedPackageSalesCount += 1;
    if (order.purchaseModel === "custom_package") customPackageSalesCount += 1;

    for (const item of order.items || []) {
      const isMock = Boolean(item.examCategory) || (item.mockCredits ?? 0) > 0;
      if (isMock) mockExamSalesCount += item.quantity || 1;
      const existing = itemSalesMap.get(item.itemCode) ?? {
        itemCode: item.itemCode,
        itemName: item.itemName,
        itemType: item.itemType,
        unitsSold: 0,
        grossAmountInr: 0,
      };
      existing.unitsSold += item.quantity || 1;
      existing.grossAmountInr += Math.round(
        toInrUnits((item.unitAmountMinorUnits || 0) * (item.quantity || 1), order.currency, usdToInrRate)
      );
      itemSalesMap.set(item.itemCode, existing);
    }
  }

  // Student Exam Performance
  const examCatMap = new Map<string, { attempts: number; pctSum: number }>();
  let totalScoreSum = 0;
  let benchmarkMetCount = 0;
  for (const res of examResults) {
    totalScoreSum += res.percentage || 0;
    if (res.meetsInternalBenchmark) benchmarkMetCount += 1;
    const cat = res.examCategory || "OTHER";
    const entry = examCatMap.get(cat) ?? { attempts: 0, pctSum: 0 };
    entry.attempts += 1;
    entry.pctSum += res.percentage || 0;
    examCatMap.set(cat, entry);
  }

  // Professor & Employee Performance
  const adminProfileMap = new Map(adminProfiles.map((p) => [String(p.userId), p]));
  const facultyUsers = staffUsers.filter((u) =>
    u.roleKeys.some((r) =>
      [
        "professor",
        "teacher",
        "mentor",
        "counselor",
        "clinical_mentor",
        "country_counsellor",
      ].includes(r)
    )
  );
  const professorPerformance = facultyUsers.map((u) => {
    const uid = String(u._id);
    const prof = adminProfileMap.get(uid);
    const hostAppts = appointments.filter((a) => String(a.hostUserId) === uid);
    const completed = hostAppts.filter((a) => a.status === "completed");
    return {
      userId: uid,
      fullName: prof?.fullName || u.email,
      designation: prof?.designation || "Faculty",
      assignedStudents: mentorAssignments.filter((m) => String(m.mentorUserId) === uid).length,
      scheduledCalls: hostAppts.filter((a) => a.status === "scheduled").length,
      completedCalls: completed.length,
      publishedReports: hostAppts.filter((a) => a.consultationReport?.published).length,
      totalTeachingMinutes: completed.reduce((sum, a) => sum + (a.durationMinutes || 0), 0),
    };
  });

  const employeePerfMap = new Map<
    string,
    { userId: string; fullName: string; designation: string; assignedLeads: number; convertedLeads: number }
  >();
  for (const lead of leads) {
    const uid = lead.assignedToUserId ? String(lead.assignedToUserId) : "unassigned";
    const prof = lead.assignedToUserId ? adminProfileMap.get(uid) : null;
    const entry = employeePerfMap.get(uid) ?? {
      userId: uid,
      fullName: prof?.fullName || lead.assignedToName || "Unassigned Queue",
      designation: prof?.designation || "Admissions / Sales",
      assignedLeads: 0,
      convertedLeads: 0,
    };
    entry.assignedLeads += 1;
    if (lead.status === "Converted") entry.convertedLeads += 1;
    employeePerfMap.set(uid, entry);
  }

  // Finance & P&L (strictly RBAC-gated)
  let finance: EnterpriseReport["finance"] = null;
  if (params.includeFinance) {
    const grossCollectionsInr = Math.round(
      paidOrders.reduce((sum, o) => sum + toInrUnits(o.totalMinorUnits, o.currency, usdToInrRate), 0)
    );
    const discountsInr = Math.round(
      paidOrders.reduce((sum, o) => sum + toInrUnits(o.discountMinorUnits, o.currency, usdToInrRate), 0)
    );
    const taxesInr = Math.round(
      paidOrders.reduce((sum, o) => sum + toInrUnits(o.taxMinorUnits, o.currency, usdToInrRate), 0)
    );
    const refundsInr = Math.round(
      refunds.reduce((sum, r) => sum + toInrUnits(r.amountMinorUnits, r.currency, usdToInrRate), 0)
    );
    const gatewayFeesInr = Math.round(
      payments.reduce(
        (sum, p) => sum + toInrUnits(p.gatewayFeeMinorUnits || 0, p.currency, usdToInrRate),
        0
      )
    );
    const netCollectionsInr = Math.max(0, grossCollectionsInr - refundsInr - taxesInr);
    const operatingExpensesInr = Math.round(
      (targetsConfig.monthlyOperatingExpensesInr * window.days) / 30
    );
    const estimatedOperatingProfitInr =
      netCollectionsInr - gatewayFeesInr - operatingExpensesInr;
    const outstandingReceivablesInr = Math.round(
      unpaidOrders.reduce((sum, o) => sum + toInrUnits(o.totalMinorUnits, o.currency, usdToInrRate), 0)
    );

    const monthFactor = window.days / 30;
    const revTarget = Math.max(1, Math.round(targetsConfig.monthlyRevenueTargetInr * monthFactor));
    const leadTarget = Math.max(
      1,
      Math.round((targetsConfig.weeklyLeadTarget * window.days) / 7)
    );
    const regTarget = Math.max(1, Math.round(targetsConfig.monthlyRegistrationTarget * monthFactor));
    const consultTarget = Math.max(
      1,
      Math.round(targetsConfig.monthlyConsultationTarget * monthFactor)
    );
    const mockTarget = Math.max(1, Math.round(targetsConfig.monthlyMockExamSalesTarget * monthFactor));
    const pkgTarget = Math.max(1, Math.round(targetsConfig.monthlyPackageSalesTarget * monthFactor));

    const pkgActual = predefinedPackageSalesCount + customPackageSalesCount;

    finance = {
      currency: "INR",
      usdToInrRate,
      grossCollectionsInr,
      discountsInr,
      taxesInr,
      refundsInr,
      refundCount: refunds.length,
      netCollectionsInr,
      gatewayFeesInr,
      operatingExpensesInr,
      estimatedOperatingProfitInr,
      outstandingReceivablesInr,
      businessTargets: {
        revenue: {
          actual: grossCollectionsInr,
          target: revTarget,
          achievementPercent: pct(grossCollectionsInr, revTarget),
        },
        leads: {
          actual: totalLeads,
          target: leadTarget,
          achievementPercent: pct(totalLeads, leadTarget),
        },
        registrations: {
          actual: studentProfiles.length,
          target: regTarget,
          achievementPercent: pct(studentProfiles.length, regTarget),
        },
        consultations: {
          actual: consultRequests.length + appointments.length,
          target: consultTarget,
          achievementPercent: pct(consultRequests.length + appointments.length, consultTarget),
        },
        mockExamSales: {
          actual: mockExamSalesCount,
          target: mockTarget,
          achievementPercent: pct(mockExamSalesCount, mockTarget),
        },
        packageSales: {
          actual: pkgActual,
          target: pkgTarget,
          achievementPercent: pct(pkgActual, pkgTarget),
        },
      },
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    window: {
      period: window.period,
      start: window.start.toISOString(),
      end: window.end.toISOString(),
      days: window.days,
    },
    executive: {
      totalLeads,
      totalEnquiries,
      repeatEnquiries,
      googleSearchLeads,
      websiteLeads,
      convertedLeads,
      registeredLeads,
      leadConversionRatePercent: pct(convertedLeads, totalLeads),
      leadToRegistrationRatePercent: pct(registeredLeads, totalLeads),
      studentRegistrations: studentProfiles.length,
      emailVerifiedStudents: verifiedUserSet.size,
      paidStudents: paidOrders.length > 0 ? paidUserSet.size : 0,
      consultationRequests: consultRequests.length,
      appointmentsBooked: appointments.length,
      appointmentsCompleted: appointments.filter((a) => a.status === "completed").length,
    },
    leadSources,
    countries: {
      separationNotice:
        "Student residence country (residentialCountry) is aggregated independently from selected international career destination (targetCountryCode).",
      byResidenceCountry,
      bySelectedDestination,
    },
    pathways: {
      totalAssigned: pathways.length,
      averageCompletionPercent:
        pathways.length > 0 ? Math.round(totalCompletionSum / pathways.length) : 0,
      byCountry: [...pathwayByCountryMap.entries()].map(([countryCode, v]) => ({
        countryCode,
        students: v.students,
        avgCompletionPercent: Math.round(v.completionSum / Math.max(1, v.students)),
        completedMilestones: v.completedMilestones,
        overdueMilestones: v.overdueMilestones,
      })),
    },
    commerce: {
      totalPaidOrders: paidOrders.length,
      mockExamSalesCount,
      predefinedPackageSalesCount,
      customPackageSalesCount,
      byService: [...itemSalesMap.values()].sort((a, b) => b.grossAmountInr - a.grossAmountInr),
    },
    operations: {
      studentPerformance: {
        evaluatedAttempts: examResults.length,
        meanScorePercent:
          examResults.length > 0 ? Math.round((totalScoreSum / examResults.length) * 10) / 10 : 0,
        benchmarkMetCount,
        byExamCategory: [...examCatMap.entries()].map(([examCategory, v]) => ({
          examCategory,
          attempts: v.attempts,
          meanScorePercent: Math.round((v.pctSum / Math.max(1, v.attempts)) * 10) / 10,
        })),
      },
      professorPerformance,
      employeePerformance: [...employeePerfMap.values()].map((e) => ({
        ...e,
        conversionRatePercent: pct(e.convertedLeads, e.assignedLeads),
      })),
      consultations: {
        requestsTotal: consultRequests.length,
        requestsPaid: consultRequests.filter(
          (c) => c.paymentStatus === "paid" || c.paymentStatus === "waived"
        ).length,
        appointmentsScheduled: appointments.filter((a) => a.status === "scheduled").length,
        appointmentsCompleted: appointments.filter((a) => a.status === "completed").length,
        appointmentsCancelled: appointments.filter((a) => a.status === "cancelled").length,
      },
    },
    financeRestricted: !params.includeFinance,
    marketingRegistrationKpis: await computeMarketingRegistrationKpis({
      windowStart: window.start,
      windowEnd: window.end,
      dailyTargets: {
        initial: targetsConfig.dailyRegistrationTargetInitial ?? 50,
        growth: targetsConfig.dailyRegistrationTargetGrowth ?? 100,
        advanced: targetsConfig.dailyRegistrationTargetAdvanced ?? 300,
        activeTarget: targetsConfig.activeDailyRegistrationTarget ?? 50,
      },
    }),
    finance,
    metricDefinitions: [
      {
        metric: "Gross Collections (INR)",
        formula: "Sum of paid, partially refunded, and refunded orders converted to INR at reference FX rate.",
        source: "OrderModel (paidAt / createdAt inside selected date window)",
      },
      {
        metric: "Net Collections (INR)",
        formula: "Gross Collections - Processed Refunds - Collected Taxes (INR).",
        source: "OrderModel + RefundModel",
      },
      {
        metric: "Estimated Operating Profit (INR)",
        formula: "Net Collections - Gateway Fees - Prorated Operating Expenses (monthlyOperatingExpensesInr * windowDays / 30).",
        source: "PaymentModel + SystemSettingModel(business_targets_config)",
      },
      {
        metric: "Country Separation",
        formula: "Residence Country reads StudentProfile.residentialCountry; Career Destination reads StudentProfile.targetCountryCode.",
        source: "StudentProfileModel",
      },
      {
        metric: "Lead Conversion Rate (%)",
        formula: "(Converted Leads / Total Leads Created in Window) * 100.",
        source: "LeadModel",
      },
    ],
  };
}

export function neutralizeSpreadsheetFormula(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

export function buildReportExportRows(
  report: EnterpriseReport,
  reportType: ExportReportType
): { filenameBase: string; sheetName: string; columns: string[]; rows: (string | number)[][] } {
  switch (reportType) {
    case "leads":
      return {
        filenameBase: `physiosphere-leads-${report.window.period}`,
        sheetName: "Lead Sources",
        columns: ["LeadSource", "TotalLeads", "ConvertedLeads", "ConversionRatePercent"],
        rows: report.leadSources.map((r) => [
          r.source,
          r.totalLeads,
          r.convertedLeads,
          r.conversionRatePercent,
        ]),
      };
    case "countries":
      return {
        filenameBase: `physiosphere-countries-${report.window.period}`,
        sheetName: "Country Intelligence",
        columns: ["Dimension", "CountryOrDestination", "Students", "VerifiedOrPaidOrders", "GrossRevenueINR"],
        rows: [
          ...report.countries.byResidenceCountry.map((r) => [
            "ResidenceCountry",
            r.country,
            r.registeredStudents,
            r.verifiedStudents,
            0,
          ]),
          ...report.countries.bySelectedDestination.map((d) => [
            "SelectedDestination",
            d.destinationCode,
            d.students,
            d.paidOrders,
            d.grossRevenueInr,
          ]),
        ],
      };
    case "pathways":
      return {
        filenameBase: `physiosphere-pathways-${report.window.period}`,
        sheetName: "Pathway Completion",
        columns: ["CountryCode", "Students", "AvgCompletionPercent", "CompletedMilestones", "OverdueMilestones"],
        rows: report.pathways.byCountry.map((p) => [
          p.countryCode,
          p.students,
          p.avgCompletionPercent,
          p.completedMilestones,
          p.overdueMilestones,
        ]),
      };
    case "commerce":
      return {
        filenameBase: `physiosphere-commerce-${report.window.period}`,
        sheetName: "Commerce Sales",
        columns: ["ItemCode", "ItemName", "ItemType", "UnitsSold", "GrossAmountINR"],
        rows: report.commerce.byService.map((s) => [
          s.itemCode,
          s.itemName,
          s.itemType,
          s.unitsSold,
          s.grossAmountInr,
        ]),
      };
    case "professors":
      return {
        filenameBase: `physiosphere-professors-${report.window.period}`,
        sheetName: "Professor Performance",
        columns: [
          "FullName",
          "Designation",
          "AssignedStudents",
          "ScheduledCalls",
          "CompletedCalls",
          "PublishedReports",
          "TotalTeachingMinutes",
        ],
        rows: report.operations.professorPerformance.map((p) => [
          p.fullName,
          p.designation,
          p.assignedStudents,
          p.scheduledCalls,
          p.completedCalls,
          p.publishedReports,
          p.totalTeachingMinutes,
        ]),
      };
    case "employees":
      return {
        filenameBase: `physiosphere-employees-${report.window.period}`,
        sheetName: "Employee Performance",
        columns: ["FullName", "Designation", "AssignedLeads", "ConvertedLeads", "ConversionRatePercent"],
        rows: report.operations.employeePerformance.map((e) => [
          e.fullName,
          e.designation,
          e.assignedLeads,
          e.convertedLeads,
          e.conversionRatePercent,
        ]),
      };
    case "consultations":
      return {
        filenameBase: `physiosphere-consultations-${report.window.period}`,
        sheetName: "Consultations",
        columns: ["Metric", "Count"],
        rows: [
          ["ConsultationRequestsTotal", report.operations.consultations.requestsTotal],
          ["ConsultationRequestsPaid", report.operations.consultations.requestsPaid],
          ["AppointmentsScheduled", report.operations.consultations.appointmentsScheduled],
          ["AppointmentsCompleted", report.operations.consultations.appointmentsCompleted],
          ["AppointmentsCancelled", report.operations.consultations.appointmentsCancelled],
        ],
      };
    case "revenue":
    case "pnl": {
      const f = report.finance;
      return {
        filenameBase: `physiosphere-${reportType}-${report.window.period}`,
        sheetName: reportType === "pnl" ? "Profit and Loss" : "Revenue Summary",
        columns: ["LineItem", "AmountINR"],
        rows: f
          ? [
              ["GrossCollectionsINR", f.grossCollectionsInr],
              ["DiscountsINR", f.discountsInr],
              ["TaxesINR", f.taxesInr],
              ["RefundsINR", f.refundsInr],
              ["NetCollectionsINR", f.netCollectionsInr],
              ["GatewayFeesINR", f.gatewayFeesInr],
              ["OperatingExpensesINR", f.operatingExpensesInr],
              ["EstimatedOperatingProfitINR", f.estimatedOperatingProfitInr],
              ["OutstandingReceivablesINR", f.outstandingReceivablesInr],
            ]
          : [],
      };
    }
    case "targets": {
      const bt = report.finance?.businessTargets;
      return {
        filenameBase: `physiosphere-targets-${report.window.period}`,
        sheetName: "Business Targets",
        columns: ["TargetCategory", "Actual", "Target", "AchievementPercent"],
        rows: bt
          ? Object.entries(bt).map(([k, v]) => [k, v.actual, v.target, v.achievementPercent])
          : [],
      };
    }
    case "executive":
    default:
      return {
        filenameBase: `physiosphere-executive-${report.window.period}`,
        sheetName: "Executive Summary",
        columns: ["KPI", "Value"],
        rows: [
          ["TotalLeads", report.executive.totalLeads],
          ["WebsiteLeads", report.executive.websiteLeads],
          ["ConvertedLeads", report.executive.convertedLeads],
          ["LeadConversionRatePercent", report.executive.leadConversionRatePercent],
          ["StudentRegistrations", report.executive.studentRegistrations],
          ["EmailVerifiedStudents", report.executive.emailVerifiedStudents],
          ["PaidStudents", report.executive.paidStudents],
          ["ConsultationRequests", report.executive.consultationRequests],
          ["AppointmentsBooked", report.executive.appointmentsBooked],
          ["AppointmentsCompleted", report.executive.appointmentsCompleted],
        ],
      };
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatExcelSpreadsheetXml(
  sheetName: string,
  columns: string[],
  rows: (string | number)[][]
): string {
  const safeSheet = escapeXml(sheetName.slice(0, 31));
  const headerXml = `<Row>${columns
    .map((c) => `<Cell><Data ss:Type="String">${escapeXml(neutralizeSpreadsheetFormula(c))}</Data></Cell>`)
    .join("")}</Row>`;
  const rowsXml = rows
    .map(
      (r) =>
        `<Row>${r
          .map((cell) => {
            if (typeof cell === "number" && Number.isFinite(cell)) {
              return `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`;
            }
            return `<Cell><Data ss:Type="String">${escapeXml(
              neutralizeSpreadsheetFormula(cell)
            )}</Data></Cell>`;
          })
          .join("")}</Row>`
    )
    .join("");

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${safeSheet}">
  <Table>
   ${headerXml}
   ${rowsXml}
  </Table>
 </Worksheet>
</Workbook>`;
}
