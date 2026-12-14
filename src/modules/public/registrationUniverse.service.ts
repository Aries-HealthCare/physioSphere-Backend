import { CoachingProgrammeModel } from "../../database/models/coachingProgramme.model";
import { CountryModel } from "../../database/models/country.model";
import { ExaminationModel } from "../../database/models/examination.model";
import { LeadModel } from "../../database/models/lead.model";
import { LicensingAuthorityModel } from "../../database/models/licensingAuthority.model";
import { OrderModel } from "../../database/models/order.model";
import { QuestionModel } from "../../database/models/question.model";
import {
  RegistrationFunnelEventModel,
  type RegistrationFunnelEventName,
} from "../../database/models/registrationFunnelEvent.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { BadRequestError } from "../../utils/appError";

const FORBIDDEN_TELEMETRY_KEYS = [
  "email",
  "normalizedEmail",
  "phone",
  "mobile",
  "mobileNumber",
  "fullName",
  "name",
  "password",
  "address",
];

export interface RegistrationUniversePublicData {
  generatedAt: string;
  destinations: Array<{
    countryCode: string;
    countryName: string;
    authorityCode: string;
    authorityName: string;
    examName: string | null;
  }>;
  examLibraries: Array<{
    examCategory: string;
    countryCode: string;
    publishedPapers: number;
  }>;
  subjectCategories: {
    source: "database" | "curriculum_reference";
    items: string[];
  };
  welcomeConsultation: {
    serviceCode: string;
    serviceName: string;
    isFree: false;
    inrStandardInr: number;
    inrOfferInr: number | null;
    inrDiscountInr: number;
    usdFlatPrice: number;
    hasActiveIntroOffer: boolean;
    durationMinutes: number | null;
    eligibilityNote: string;
  } | null;
  onlineLectures: {
    hasActiveProgrammes: boolean;
    activeProgrammesCount: number;
    programmes: Array<{
      code: string;
      title: string;
      examCategory: string;
      upcomingSessionsCount: number;
    }>;
  };
}

const REFERENCE_SUBJECTS = [
  "Musculoskeletal Physiotherapy",
  "Neurological Physiotherapy",
  "Cardiopulmonary Physiotherapy",
  "Paediatric Physiotherapy",
  "Clinical Reasoning",
  "Professional Practice",
  "Research and Evidence-Based Practice",
  "Anatomy and Physiology",
];

export async function getRegistrationUniverseData(): Promise<RegistrationUniversePublicData> {
  const [countries, authorities, publishedExams, dbSubjects, consultService, coaching] =
    await Promise.all([
      CountryModel.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean(),
      LicensingAuthorityModel.find({ isActive: true }).sort({ countryCode: 1, code: 1 }).lean(),
      ExaminationModel.aggregate<{ _id: string; countryCode: string; count: number }>([
        { $match: { status: "published" } },
        {
          $group: {
            _id: "$examCategory",
            countryCode: { $first: "$countryCode" },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      QuestionModel.distinct("subject", {
        approvalStatus: { $in: ["approved", "in_review", "draft"] },
      }),
      ServiceItemModel.findOne({
        $or: [
          { code: "GLOBAL-1ON1-CONSULT" },
          { category: "Consultation", status: { $in: ["published", "draft"] } },
        ],
      })
        .sort({ code: 1 })
        .lean(),
      CoachingProgrammeModel.find({ status: "active" })
        .sort({ createdAt: -1 })
        .limit(8)
        .select("code title examCategory sessions")
        .lean(),
    ]);

  const countryNameByCode = new Map(countries.map((c) => [c.code.toUpperCase(), c.name]));

  const destinations = authorities.map((a) => ({
    countryCode: a.countryCode,
    countryName: countryNameByCode.get(a.countryCode.toUpperCase()) || a.countryCode,
    authorityCode: a.code,
    authorityName: a.name,
    examName: a.examName || null,
  }));

  const cleanedSubjects = (dbSubjects as string[])
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter((s) => s.length >= 3)
    .slice(0, 12);

  let welcomeConsultation: RegistrationUniversePublicData["welcomeConsultation"] = null;
  if (consultService) {
    const inr = consultService.prices?.find((p) => p.currency === "INR");
    const usd = consultService.prices?.find((p) => p.currency === "USD");
    const inrStd = inr ? Math.round(inr.amountMinorUnits / 100) : 1599;
    const promoMinor =
      consultService.promotionalOffer?.enabled && inr?.promoAmountMinorUnits
        ? inr.promoAmountMinorUnits
        : inr?.promoAmountMinorUnits ?? null;
    const inrOffer = promoMinor !== null ? Math.round(promoMinor / 100) : null;
    const hasOffer =
      Boolean(consultService.promotionalOffer?.enabled) &&
      inrOffer !== null &&
      inrOffer < inrStd;

    welcomeConsultation = {
      serviceCode: consultService.code,
      serviceName: consultService.name,
      isFree: false,
      inrStandardInr: inrStd,
      inrOfferInr: hasOffer ? inrOffer : null,
      inrDiscountInr: hasOffer && inrOffer !== null ? Math.max(0, inrStd - inrOffer) : 0,
      usdFlatPrice: usd ? Math.round(usd.amountMinorUnits / 100) : 59,
      hasActiveIntroOffer: hasOffer,
      durationMinutes: consultService.consultationConfig?.sessionDurationMinutes ?? 30,
      eligibilityNote: hasOffer
        ? "Introductory welcome pricing applies to eligible newly registered and verified Indian students; backend enforces all eligibility rules."
        : "Separate service charges apply; consultations are not included free with registration.",
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    destinations,
    examLibraries: publishedExams.map((e) => ({
      examCategory: e._id,
      countryCode: e.countryCode,
      publishedPapers: e.count,
    })),
    subjectCategories: {
      source: cleanedSubjects.length >= 4 ? "database" : "curriculum_reference",
      items: cleanedSubjects.length >= 4 ? cleanedSubjects : REFERENCE_SUBJECTS,
    },
    welcomeConsultation,
    onlineLectures: {
      hasActiveProgrammes: coaching.length > 0,
      activeProgrammesCount: coaching.length,
      programmes: coaching.map((c) => ({
        code: c.code,
        title: c.title,
        examCategory: c.examCategory,
        upcomingSessionsCount: (c.sessions || []).filter((s) => s.status === "upcoming").length,
      })),
    },
  };
}

export async function recordRegistrationFunnelEvent(input: {
  rawBody: Record<string, unknown>;
  eventName: RegistrationFunnelEventName;
  sphereKey?: string | null;
  originatingPage?: string;
  deviceType?: "desktop" | "tablet" | "mobile";
  campaign?: string;
  trafficSource?: string;
  countryContext?: string | null;
}) {
  for (const key of Object.keys(input.rawBody)) {
    if (FORBIDDEN_TELEMETRY_KEYS.includes(key)) {
      throw BadRequestError(
        "PII_NOT_ALLOWED_IN_ANALYTICS",
        `Telemetry field '${key}' is prohibited.`
      );
    }
  }

  const created = await RegistrationFunnelEventModel.create({
    eventName: input.eventName,
    sphereKey: input.sphereKey ? String(input.sphereKey).trim().slice(0, 64) : null,
    originatingPage: (input.originatingPage || "/").trim().slice(0, 200) || "/",
    deviceType: input.deviceType || "desktop",
    campaign: (input.campaign || "Free Student Registration").trim().slice(0, 120),
    trafficSource: (input.trafficSource || "direct_website").trim().slice(0, 80),
    countryContext: input.countryContext ? String(input.countryContext).trim().slice(0, 40) : null,
  });

  return {
    recorded: true,
    eventId: String(created._id),
    eventName: created.eventName,
  };
}

export interface MarketingRegistrationKpis {
  todayRegistrations: number;
  weeklyRegistrations: number;
  monthlyRegistrations: number;
  organicRegistrations: number;
  verifiedRegistrations: number;
  totalRegistrationsInWindow: number;
  registrationConversionRatePercent: number;
  registrationUniverseViews: number;
  registrationUniverseCtaClicks: number;
  registrationUniverseRegistrations: number;
  registrationUniverseConversionRatePercent: number;
  registrationsByCountryInterest: Array<{ countryCode: string; count: number }>;
  registrationsByOriginatingPage: Array<{ originatingPage: string; count: number }>;
  mostExploredServiceSpheres: Array<{ sphereKey: string; eventCount: number }>;
  newStudentConsultationConversions: number;
  leadToRegistrationRatePercent: number;
  registrationToPaidConversionRatePercent: number;
  dailyTargets: {
    initial: number;
    growth: number;
    advanced: number;
    activeTarget: number;
  };
}

export async function computeMarketingRegistrationKpis(options?: {
  windowStart?: Date | null;
  windowEnd?: Date | null;
  dailyTargets?: {
    initial: number;
    growth: number;
    advanced: number;
    activeTarget: number;
  };
}): Promise<MarketingRegistrationKpis> {
  const now = new Date();
  const startOfToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60_000);

  const windowFilter =
    options?.windowStart || options?.windowEnd
      ? {
          createdAt: {
            ...(options.windowStart ? { $gte: options.windowStart } : {}),
            ...(options.windowEnd ? { $lte: options.windowEnd } : {}),
          },
        }
      : {};

  const pct = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

  const [
    todayRegistrations,
    weeklyRegistrations,
    monthlyRegistrations,
    totalStudentsInWindow,
    verifiedStudentsInWindow,
    organicRegistrations,
    universeRegistrations,
    byCountryAgg,
    byPageAgg,
    universeViews,
    universeCtaClicks,
    spheresAgg,
    totalLeadsInWindow,
    registeredLeadsInWindow,
    paidOrdersInWindow,
    consultationConversions,
  ] = await Promise.all([
    UserModel.countDocuments({ accountType: "student", createdAt: { $gte: startOfToday } }),
    UserModel.countDocuments({ accountType: "student", createdAt: { $gte: sevenDaysAgo } }),
    UserModel.countDocuments({ accountType: "student", createdAt: { $gte: thirtyDaysAgo } }),
    UserModel.countDocuments({ accountType: "student", ...windowFilter }),
    UserModel.countDocuments({
      accountType: "student",
      emailVerified: true,
      ...windowFilter,
    }),
    StudentProfileModel.countDocuments({
      ...windowFilter,
      $or: [
        { "registrationAttribution.source": { $in: ["organic_search", "google_organic", "bing_organic", "Website"] } },
        { "registrationAttribution.referrer": /google\.|bing\.|duckduckgo\./i },
        { "registrationAttribution.component": "Registration Universe", "registrationAttribution.utmMedium": { $in: [null, "", "organic"] } },
      ],
    }),
    StudentProfileModel.countDocuments({
      ...windowFilter,
      "registrationAttribution.component": { $in: ["Registration Universe", "Compact Registration Banner"] },
    }),
    StudentProfileModel.aggregate<{ _id: string; count: number }>([
      { $match: windowFilter },
      {
        $group: {
          _id: { $ifNull: ["$targetCountryCode", "UNDECIDED"] },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]),
    StudentProfileModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          ...windowFilter,
          "registrationAttribution.originatingPage": { $nin: [null, ""] },
        },
      },
      { $group: { _id: "$registrationAttribution.originatingPage", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 12 },
    ]),
    RegistrationFunnelEventModel.countDocuments({
      ...windowFilter,
      eventName: "registration_universe_view",
    }),
    RegistrationFunnelEventModel.countDocuments({
      ...windowFilter,
      eventName: "free_registration_cta_clicked",
    }),
    RegistrationFunnelEventModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          ...windowFilter,
          sphereKey: { $nin: [null, ""] },
        },
      },
      { $group: { _id: "$sphereKey", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    LeadModel.countDocuments(windowFilter),
    LeadModel.countDocuments({
      ...windowFilter,
      $or: [
        { linkedStudentUserId: { $ne: null } },
        { registrationStatus: { $in: ["registered_unverified", "registered_verified"] } },
      ],
    }),
    OrderModel.distinct("studentUserId", {
      status: { $in: ["paid", "partially_refunded", "refunded"] },
      ...windowFilter,
    }),
    OrderModel.countDocuments({
      status: { $in: ["paid", "partially_refunded", "refunded"] },
      "items.itemCode": /CONSULT/i,
      ...windowFilter,
    }),
  ]);

  const paidUniqueUsers = paidOrdersInWindow.length;

  return {
    todayRegistrations,
    weeklyRegistrations,
    monthlyRegistrations,
    organicRegistrations,
    verifiedRegistrations: verifiedStudentsInWindow,
    totalRegistrationsInWindow: totalStudentsInWindow,
    registrationConversionRatePercent: pct(verifiedStudentsInWindow, totalStudentsInWindow),
    registrationUniverseViews: universeViews,
    registrationUniverseCtaClicks: universeCtaClicks,
    registrationUniverseRegistrations: universeRegistrations,
    registrationUniverseConversionRatePercent: pct(universeRegistrations, universeCtaClicks),
    registrationsByCountryInterest: byCountryAgg.map((r) => ({
      countryCode: r._id || "UNDECIDED",
      count: r.count,
    })),
    registrationsByOriginatingPage: byPageAgg.map((p) => ({
      originatingPage: p._id || "/",
      count: p.count,
    })),
    mostExploredServiceSpheres: spheresAgg.map((s) => ({
      sphereKey: s._id,
      eventCount: s.count,
    })),
    newStudentConsultationConversions: consultationConversions,
    leadToRegistrationRatePercent: pct(registeredLeadsInWindow, totalLeadsInWindow),
    registrationToPaidConversionRatePercent: pct(paidUniqueUsers, totalStudentsInWindow),
    dailyTargets: options?.dailyTargets ?? {
      initial: 50,
      growth: 100,
      advanced: 300,
      activeTarget: 50,
    },
  };
}
