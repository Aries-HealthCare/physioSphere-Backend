import crypto from "crypto";
import mongoose from "mongoose";
import { buildLeadAcknowledgementEmail, sendTransactionalEmail } from "../../config/email";
import { env } from "../../config/env";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { CountryModel } from "../../database/models/country.model";
import {
  LEAD_SOURCES,
  LeadModel,
  type ILead,
  type ILeadAttributionSnapshot,
  type LeadSource,
} from "../../database/models/lead.model";
import { LicensingAuthorityModel } from "../../database/models/licensingAuthority.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { enqueueJob } from "../../jobs/jobQueue.service";
import { BadRequestError, ConflictError } from "../../utils/appError";
import { logger } from "../../utils/logger";
import { createNotification } from "../notifications/notification.service";

export const STANDARD_QUALIFICATIONS = [
  "BPT — Currently Studying",
  "BPT — Internship",
  "BPT — Completed",
  "MPT — Currently Studying",
  "MPT — Completed",
  "Doctor of Physical Therapy",
  "Diploma in Physiotherapy",
  "Practicing Physiotherapist",
  "Other",
] as const;

export const FORBIDDEN_PUBLIC_CRM_FIELDS = [
  "status",
  "pipelineStatus",
  "assignedToUserId",
  "assignedToName",
  "assignedDepartment",
  "linkedStudentUserId",
  "linkedStudentId",
  "convertedAt",
  "registeredAt",
  "registrationStatus",
  "consultationStatus",
  "paymentStatus",
  "notes",
  "tasks",
  "enquiryCount",
  "enquiryActivities",
  "duplicateFlags",
  "stageHistory",
  "acknowledgementEmail",
] as const;

const DUPLICATE_LEGACY_WINDOW_MS = 30 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FAKE_DIGIT_SEQUENCES = new Set([
  "0000000000",
  "1111111111",
  "2222222222",
  "3333333333",
  "4444444444",
  "5555555555",
  "6666666666",
  "7777777777",
  "8888888888",
  "9999999999",
  "1234567890",
  "0123456789",
]);

export interface NormalizedPhoneResult {
  valid: boolean;
  countryCallingCode: string;
  rawLocalNumber: string;
  normalizedE164: string;
  error?: string;
}

export function stripUnsafeHtml(value: unknown, maxLen = 1000): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/javascript:/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function normalizePhoneNumber(params: {
  countryCallingCode?: string;
  mobileNumber?: string;
  normalizedPhone?: string;
}): NormalizedPhoneResult {
  const defaultCode = (params.countryCallingCode || "+91").trim();
  const cleanCode = defaultCode.startsWith("+")
    ? `+${defaultCode.replace(/[^\d]/g, "")}`
    : `+${defaultCode.replace(/[^\d]/g, "") || "91"}`;

  const inputRaw = (params.mobileNumber || params.normalizedPhone || "").trim();
  if (!inputRaw) {
    return {
      valid: false,
      countryCallingCode: cleanCode,
      rawLocalNumber: "",
      normalizedE164: "",
      error: "Mobile / WhatsApp number is required.",
    };
  }

  // Handle full international string starting with +
  if (inputRaw.startsWith("+")) {
    const allDigits = inputRaw.replace(/[^\d]/g, "");
    // Check known calling codes longest-first
    const knownCodes = ["+971", "+353", "+974", "+966", "+965", "+968", "+973", "+91", "+44", "+61", "+64", "+49", "+65", "+1"];
    let matchedCode = knownCodes.find((c) => allDigits.startsWith(c.slice(1)));
    if (!matchedCode && cleanCode.length > 1 && allDigits.startsWith(cleanCode.slice(1))) {
      matchedCode = cleanCode;
    }
    if (!matchedCode && allDigits.length >= 10 && allDigits.length <= 15) {
      matchedCode = cleanCode.length >= 2 ? cleanCode : `+${allDigits.slice(0, 2)}`;
    }
    const codeDigits = matchedCode ? matchedCode.slice(1) : "";
    const localDigits = matchedCode && allDigits.startsWith(codeDigits)
      ? allDigits.slice(codeDigits.length)
      : allDigits;

    return validateByCallingCode(matchedCode || cleanCode, localDigits);
  }

  let digits = inputRaw.replace(/[^\d]/g, "");
  const codeDigits = cleanCode.slice(1);
  if (cleanCode === "+91" && digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (cleanCode === "+91" && digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (
    cleanCode !== "+91" &&
    digits.length > 10 &&
    digits.startsWith(codeDigits)
  ) {
    digits = digits.slice(codeDigits.length);
  } else if (digits.startsWith("0") && digits.length >= 10 && cleanCode !== "+1") {
    digits = digits.slice(1);
  }

  return validateByCallingCode(cleanCode, digits);
}

function validateByCallingCode(
  callingCode: string,
  localDigits: string
): NormalizedPhoneResult {
  if (!/^\+\d{1,4}$/.test(callingCode)) {
    return {
      valid: false,
      countryCallingCode: callingCode,
      rawLocalNumber: localDigits,
      normalizedE164: "",
      error: "Invalid country calling code.",
    };
  }

  if (FAKE_DIGIT_SEQUENCES.has(localDigits) || /^(\d)\1{6,}$/.test(localDigits)) {
    return {
      valid: false,
      countryCallingCode: callingCode,
      rawLocalNumber: localDigits,
      normalizedE164: "",
      error: "Please enter a genuine mobile / WhatsApp number.",
    };
  }

  if (callingCode === "+91") {
    if (!/^[6-9]\d{9}$/.test(localDigits)) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: "Indian mobile numbers must be 10 digits starting with 6, 7, 8, or 9.",
      };
    }
  } else if (callingCode === "+1") {
    if (!/^[2-9]\d{9}$/.test(localDigits)) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: "US / Canada numbers must be 10 valid digits.",
      };
    }
  } else if (callingCode === "+44") {
    if (!/^\d{10}$/.test(localDigits)) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: "UK mobile numbers must be 10 digits (excluding leading 0).",
      };
    }
  } else if (callingCode === "+971") {
    if (!/^5\d{8}$/.test(localDigits)) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: "UAE mobile numbers must be 9 digits starting with 5.",
      };
    }
  } else if (callingCode === "+61" || callingCode === "+353") {
    if (!/^\d{9}$/.test(localDigits)) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: `Please enter a valid 9-digit mobile number for ${callingCode}.`,
      };
    }
  } else {
    const totalLen = callingCode.length - 1 + localDigits.length;
    if (localDigits.length < 6 || localDigits.length > 13 || totalLen < 8 || totalLen > 15) {
      return {
        valid: false,
        countryCallingCode: callingCode,
        rawLocalNumber: localDigits,
        normalizedE164: "",
        error: "Please enter a valid international mobile number.",
      };
    }
  }

  return {
    valid: true,
    countryCallingCode: callingCode,
    rawLocalNumber: localDigits,
    normalizedE164: `${callingCode}${localDigits}`,
  };
}

export function deriveLeadAttribution(input: {
  leadSource?: string;
  leadSubsource?: string;
  originatingPage?: string;
  utmSource?: string;
  utmMedium?: string;
  referrer?: string;
}): { source: LeadSource; subsource: string } {
  const page = (input.originatingPage || "/").trim().toLowerCase();
  let subsource = (input.leadSubsource || "").trim();
  if (!subsource) {
    if (page === "/" || page === "") subsource = "homepage";
    else if (page.includes("contact")) subsource = "contact_us";
    else if (page.includes("career-evaluation")) subsource = "career_evaluation";
    else if (page.includes("mock-test")) subsource = "mock_tests";
    else if (page.includes("books")) subsource = "books_study_materials";
    else if (page.includes("coaching")) subsource = "online_coaching";
    else if (page.includes("country-comparison")) subsource = "country_comparison";
    else if (page.includes("pathways")) subsource = "pathways_directory";
    else subsource = "country_pathway";
  }

  const explicit = (input.leadSource || "").trim() as LeadSource;
  if (explicit && LEAD_SOURCES.includes(explicit)) {
    return { source: explicit, subsource };
  }

  const medium = (input.utmMedium || "").trim().toLowerCase();
  const utmSource = (input.utmSource || "").trim().toLowerCase();
  const referrer = (input.referrer || "").trim().toLowerCase();

  if (
    ["cpc", "ppc", "paid", "paid_search", "paid_social", "meta_ads", "google_ads"].includes(
      medium
    ) ||
    ["meta_ads", "google_ads", "ppc"].includes(utmSource)
  ) {
    return { source: "paid_ads", subsource };
  }

  if (medium === "email" || utmSource.includes("email") || utmSource.includes("newsletter")) {
    return { source: "email_campaign", subsource };
  }

  if (utmSource.includes("college") || utmSource.includes("university") || medium === "campus") {
    return { source: "college_campaign", subsource };
  }

  if (utmSource.includes("student_ref") || medium === "student_referral") {
    return { source: "student_referral", subsource };
  }

  if (utmSource.includes("whatsapp") || utmSource === "wa" || medium === "whatsapp") {
    return { source: "whatsapp", subsource };
  }

  if (utmSource.includes("instagram") || referrer.includes("instagram.com")) {
    return { source: "instagram", subsource };
  }
  if (utmSource.includes("facebook") || utmSource === "fb" || referrer.includes("facebook.com")) {
    return { source: "facebook", subsource };
  }
  if (utmSource.includes("linkedin") || referrer.includes("linkedin.com")) {
    return { source: "linkedin", subsource };
  }
  if (utmSource.includes("youtube") || referrer.includes("youtube.com")) {
    return { source: "youtube", subsource };
  }

  if (medium === "social" || utmSource.includes("social")) {
    return { source: "social_media", subsource };
  }

  if (medium === "referral" || utmSource === "referral") {
    return { source: "referral", subsource };
  }

  if (referrer.includes("google.")) {
    return { source: "google_organic", subsource };
  }
  if (referrer.includes("bing.")) {
    return { source: "bing_organic", subsource };
  }
  if (referrer.includes("duckduckgo.") || referrer.includes("yahoo.")) {
    return { source: "organic_search", subsource };
  }

  if (!referrer || referrer === "direct" || referrer === "none") {
    return { source: "direct_website", subsource };
  }

  if (referrer.startsWith("http")) {
    if (referrer.includes("physiosphere.in")) {
      return { source: "direct_website", subsource };
    }
    return { source: "referral", subsource };
  }

  return { source: "unknown", subsource };
}

export interface CaptureLeadOptions {
  idempotencyKey?: string | null;
  ipAddress?: string;
  requestId?: string;
  legacyStrictDuplicateWindow?: boolean;
  requireExplicitConsent?: boolean;
  preserveLegacySourceEnum?: boolean;
}

export interface CaptureLeadResult {
  leadId: string;
  enquiryRef: string;
  status: string;
  pipelineStatus: string;
  leadSource: LeadSource;
  leadSubsource: string;
  persisted: true;
  isRepeatEnquiry: boolean;
  idempotentReplay: boolean;
  hasDuplicateConflict: boolean;
  acknowledgementEmailStatus: string;
  registrationStatus: string;
  message: string;
}

export async function capturePublicLead(
  rawBody: Record<string, unknown>,
  options: CaptureLeadOptions = {}
): Promise<CaptureLeadResult> {
  if (!rawBody || typeof rawBody !== "object") {
    throw BadRequestError("INVALID_REQUEST", "Invalid lead enquiry payload.");
  }

  // Reject any attempt to tamper with internal CRM/admin fields from public endpoints
  for (const forbidden of FORBIDDEN_PUBLIC_CRM_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(rawBody, forbidden) && rawBody[forbidden] !== undefined) {
      throw BadRequestError(
        "FORBIDDEN_PUBLIC_FIELDS",
        `Public enquiry submissions cannot set protected CRM field '${forbidden}'.`
      );
    }
  }

  // Honeypot check (never persist bots)
  const honeypot = typeof rawBody.companyWebsite === "string" ? rawBody.companyWebsite.trim() : "";
  if (honeypot.length > 0) {
    throw BadRequestError(
      "SPAM_BLOCKED",
      "Enquiry could not be processed. Please contact PhysioSphere directly if you need assistance."
    );
  }

  // Validate full name (disallow script injection tags, accept letters, spaces, hyphens, apostrophes, dots)
  const rawNameStr = typeof rawBody.fullName === "string" ? rawBody.fullName : "";
  if (/<script|javascript:|onerror=|onload=/i.test(rawNameStr)) {
    throw BadRequestError("INVALID_INPUT", "Invalid characters detected in Full Name.");
  }
  const fullName = stripUnsafeHtml(rawNameStr, 120);
  if (fullName.length < 2 || !/[a-zA-Z]/.test(fullName)) {
    throw BadRequestError("VALIDATION_ERROR", "Please enter a valid Full Name (at least 2 characters).", {
      fullName: ["Please enter your full name."],
    });
  }

  // Validate & normalize email
  const rawEmail = typeof rawBody.email === "string" ? rawBody.email.trim().toLowerCase() : "";
  if (!EMAIL_REGEX.test(rawEmail) || rawEmail.length > 160 || /[<>]/.test(rawEmail)) {
    throw BadRequestError("VALIDATION_ERROR", "Please enter a valid email address.", {
      email: ["Please enter a valid email address."],
    });
  }

  // Validate & normalize mobile/WhatsApp number
  const phoneCheck = normalizePhoneNumber({
    countryCallingCode:
      typeof rawBody.countryCallingCode === "string" ? rawBody.countryCallingCode : undefined,
    mobileNumber:
      typeof rawBody.mobileNumber === "string"
        ? rawBody.mobileNumber
        : typeof rawBody.phone === "string"
          ? rawBody.phone
          : undefined,
    normalizedPhone:
      typeof rawBody.normalizedPhone === "string" ? rawBody.normalizedPhone : undefined,
  });
  if (!phoneCheck.valid) {
    throw BadRequestError("VALIDATION_ERROR", phoneCheck.error || "Invalid mobile number.", {
      mobileNumber: [phoneCheck.error || "Please enter a valid mobile number."],
    });
  }

  // Validate qualification + conditional "Other"
  const qualification = stripUnsafeHtml(rawBody.qualification, 100) || "Other";
  const qualificationOther = stripUnsafeHtml(rawBody.qualificationOther, 140);
  if (
    rawBody.requireQualificationOther === true &&
    qualification === "Other" &&
    qualificationOther.length < 2
  ) {
    throw BadRequestError("VALIDATION_ERROR", "Please specify your qualification.", {
      qualificationOther: ["Please specify your qualification."],
    });
  }

  // Target career country / pathway
  const preferredPathway =
    stripUnsafeHtml(rawBody.preferredPathway, 120) ||
    stripUnsafeHtml(rawBody.licensingPathway, 120) ||
    stripUnsafeHtml(rawBody.targetCareerCountry, 120) ||
    "Not Decided Yet — Need Country Selection Guidance";
  const targetCareerCountry =
    stripUnsafeHtml(rawBody.targetCareerCountry, 120) || preferredPathway;
  const licensingPathway =
    stripUnsafeHtml(rawBody.licensingPathway, 140) || preferredPathway;
  const interestedExamination = stripUnsafeHtml(rawBody.interestedExamination, 120);

  // Consent validation
  const consentObj =
    rawBody.consent && typeof rawBody.consent === "object"
      ? (rawBody.consent as Record<string, unknown>)
      : null;
  const contactPermission =
    typeof rawBody.consent === "boolean"
      ? rawBody.consent
      : consentObj
        ? consentObj.contactPermission === true
        : options.requireExplicitConsent
          ? false
          : true;
  if (options.requireExplicitConsent && !contactPermission) {
    throw BadRequestError(
      "CONSENT_REQUIRED",
      "Please acknowledge contact permission so PhysioSphere can respond to your enquiry.",
      { consent: ["Please confirm contact permission to submit your enquiry."] }
    );
  }
  const marketingConsent = Boolean(
    consentObj?.marketingConsent ?? rawBody.marketingConsent ?? false
  );
  const privacyPolicyVersion = stripUnsafeHtml(
    consentObj?.privacyPolicyVersion || rawBody.privacyPolicyVersion || "2026-04-v1",
    40
  );

  // Sanitize remaining fields
  const message = stripUnsafeHtml(rawBody.message, 1000);
  const examTimeline = stripUnsafeHtml(rawBody.examTimeline, 140);
  const cityState = stripUnsafeHtml(rawBody.cityState, 120);
  const currentCity = stripUnsafeHtml(rawBody.currentCity, 80);
  const currentState = stripUnsafeHtml(rawBody.currentState, 80);
  const countryOfResidence = stripUnsafeHtml(rawBody.countryOfResidence, 80);
  const graduationYear = stripUnsafeHtml(rawBody.graduationYear, 20);
  const consultationTime = stripUnsafeHtml(rawBody.consultationTime, 100);
  const experienceYears = stripUnsafeHtml(rawBody.experienceYears, 50) || "Not specified";
  const preferredContactMethod = stripUnsafeHtml(rawBody.preferredContactMethod, 60);
  const howDidYouHear = stripUnsafeHtml(rawBody.howDidYouHear, 120);

  const originatingPage =
    stripUnsafeHtml(rawBody.originatingPage || rawBody.sourcePage || "/", 200) || "/";
  const landingPage = stripUnsafeHtml(rawBody.landingPage || originatingPage, 200) || "/";
  const referrer = stripUnsafeHtml(rawBody.referrer || "direct", 300) || "direct";
  const formType = stripUnsafeHtml(rawBody.formType || "general_enquiry", 80) || "general_enquiry";
  const formName =
    stripUnsafeHtml(rawBody.formName || "Website Enquiry Form", 120) || "Website Enquiry Form";
  const formId = stripUnsafeHtml(rawBody.formId || formType, 80) || "lead_capture_form";

  const utmSource = stripUnsafeHtml(rawBody.utmSource, 100);
  const utmMedium = stripUnsafeHtml(rawBody.utmMedium, 100);
  const utmCampaign = stripUnsafeHtml(rawBody.utmCampaign, 100);
  const utmTerm = stripUnsafeHtml(rawBody.utmTerm, 100);
  const utmContent = stripUnsafeHtml(rawBody.utmContent, 100);

  const interestedServiceId = stripUnsafeHtml(rawBody.interestedServiceId, 80) || null;
  const interestedServiceName = stripUnsafeHtml(rawBody.interestedServiceName, 160) || null;
  const interestedPackageId = stripUnsafeHtml(rawBody.interestedPackageId, 80) || null;
  const interestedPackageName = stripUnsafeHtml(rawBody.interestedPackageName, 160) || null;

  const consultationInterest =
    Boolean(rawBody.consultationInterest) ||
    formType.includes("consultation") ||
    formType.includes("evaluation");
  const mockTestInterest = Boolean(rawBody.mockTestInterest) || formType.includes("mock_test");
  const coachingInterest = Boolean(rawBody.coachingInterest) || formType.includes("coaching");
  const documentationInterest =
    Boolean(rawBody.documentationInterest) || formType.includes("documentation");

  const incomingServices: string[] = [];
  if (interestedServiceName) incomingServices.push(interestedServiceName);
  if (interestedPackageName) incomingServices.push(interestedPackageName);
  if (Array.isArray(rawBody.interestedServices)) {
    for (const s of rawBody.interestedServices) {
      const clean = stripUnsafeHtml(s, 80);
      if (clean && !incomingServices.includes(clean)) incomingServices.push(clean);
    }
  }

  const attrDerived = deriveLeadAttribution({
    leadSource: typeof rawBody.leadSource === "string" ? rawBody.leadSource : undefined,
    leadSubsource: typeof rawBody.leadSubsource === "string" ? rawBody.leadSubsource : undefined,
    originatingPage,
    utmSource,
    utmMedium,
    referrer,
  });
  if (
    options.preserveLegacySourceEnum &&
    (attrDerived.source === "google_organic" || attrDerived.source === "bing_organic")
  ) {
    attrDerived.source = "organic_search";
  }

  const cleanIdempotencyKey = options.idempotencyKey
    ? stripUnsafeHtml(options.idempotencyKey, 120)
    : null;

  // Idempotency replay guard (exact key already stored)
  if (cleanIdempotencyKey) {
    const replayLead = await LeadModel.findOne({ idempotencyKeys: cleanIdempotencyKey }).lean();
    if (replayLead) {
      const matchedAct = replayLead.enquiryActivities?.find(
        (a) => a.idempotencyKey === cleanIdempotencyKey
      );
      return {
        leadId: replayLead.leadId,
        enquiryRef: matchedAct?.enquiryRef || `ENQ-${replayLead.leadId}`,
        status: replayLead.status,
        pipelineStatus: replayLead.pipelineStatus || "New Lead",
        leadSource: replayLead.leadSource,
        leadSubsource: replayLead.leadSubsource || attrDerived.subsource,
        persisted: true,
        isRepeatEnquiry: false,
        idempotentReplay: true,
        hasDuplicateConflict: Boolean(replayLead.duplicateFlags?.hasConflict),
        acknowledgementEmailStatus: replayLead.acknowledgementEmail?.status || "not_sent",
        registrationStatus: replayLead.registrationStatus || "not_registered",
        message: "Your enquiry is already safely recorded with PhysioSphere.",
      };
    }
  }

  const now = new Date();
  const fingerprint = crypto
    .createHash("sha256")
    .update(`${phoneCheck.normalizedE164}|${rawEmail}|${preferredPathway.toLowerCase()}`)
    .digest("hex");

  // Preserve strict legacy 30-min same-pathway reject behaviour only when called from legacy /leads without idempotencyKey
  if (options.legacyStrictDuplicateWindow && !cleanIdempotencyKey) {
    const recentCutoff = new Date(Date.now() - DUPLICATE_LEGACY_WINDOW_MS);
    const legacyDup = await LeadModel.findOne({
      fingerprint,
      submittedAt: { $gte: recentCutoff },
    }).lean();
    if (legacyDup) {
      throw ConflictError(
        "DUPLICATE_LEAD",
        "We already received your recent enquiry for this pathway. Our team will contact you shortly."
      );
    }
  }

  const enquiryRef = `ENQ-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const activityEntry = {
    enquiryRef,
    formType,
    formName,
    originatingPage,
    landingPage,
    targetCareerCountry,
    licensingPathway,
    interestedExamination,
    interestedServiceId,
    interestedServiceName,
    interestedPackageId,
    interestedPackageName,
    qualification:
      qualification === "Other" && qualificationOther
        ? `Other: ${qualificationOther}`
        : qualification,
    message: [message, examTimeline].filter(Boolean).join(" | ").slice(0, 1000),
    leadSource: attrDerived.source,
    leadSubsource: attrDerived.subsource,
    utmSource,
    utmMedium,
    utmCampaign,
    idempotencyKey: cleanIdempotencyKey,
    submittedAt: now,
  };

  const attributionSnapshot: ILeadAttributionSnapshot = {
    source: attrDerived.source,
    subsource: attrDerived.subsource,
    formType,
    formName,
    landingPage,
    originatingPage,
    referrer,
    utmSource,
    utmMedium,
    utmCampaign,
    utmContent,
    utmTerm,
    capturedAt: now,
  };

  // Match existing non-archived leads by normalized email or normalized E.164 phone
  const matchingLeads = await LeadModel.find({
    status: { $ne: "Archived" },
    $or: [{ email: rawEmail }, { normalizedPhone: phoneCheck.normalizedE164 }],
  }).sort({ createdAt: 1 });

  const emailMatches = matchingLeads.filter((l) => l.email === rawEmail);
  const phoneMatches = matchingLeads.filter(
    (l) => l.normalizedPhone === phoneCheck.normalizedE164
  );

  // Check if an email-matching verified student has a different phone number
  const verifiedEmailUser = await UserModel.findOne({
    accountType: "student",
    email: rawEmail,
  })
    .select("_id email emailVerified")
    .lean();
  const verifiedStudentProfile = verifiedEmailUser
    ? await StudentProfileModel.findOne({ userId: verifiedEmailUser._id })
        .select("studentId phoneCountryCode phoneNumber")
        .lean()
    : null;
  const studentNormalizedPhone = verifiedStudentProfile
    ? `${verifiedStudentProfile.phoneCountryCode || ""}${verifiedStudentProfile.phoneNumber || ""}`.replace(
        /[^\d+]/g,
        ""
      )
    : "";

  const isVerifiedStudentPhoneMismatch = Boolean(
    verifiedEmailUser?.emailVerified &&
      studentNormalizedPhone &&
      studentNormalizedPhone !== phoneCheck.normalizedE164
  );

  const distinctMatchedIds = new Set(matchingLeads.map((l) => l.leadId));
  const hasIdentityConflict =
    distinctMatchedIds.size > 1 ||
    (emailMatches.length > 0 &&
      emailMatches.some(
        (l) => l.normalizedPhone && l.normalizedPhone !== phoneCheck.normalizedE164
      ) &&
      phoneMatches.some((l) => l.email !== rawEmail)) ||
    (emailMatches.length === 1 &&
      phoneMatches.length === 0 &&
      Boolean(emailMatches[0].normalizedPhone) &&
      emailMatches[0].normalizedPhone !== phoneCheck.normalizedE164 &&
      emailMatches[0].emailVerifiedStatus === "verified") ||
    isVerifiedStudentPhoneMismatch;

  let savedLead: ILead;
  let isRepeatEnquiry = false;

  if (matchingLeads.length === 1 && !hasIdentityConflict) {
    // Confident single lead match -> merge repeat enquiry safely while keeping first-touch attribution intact
    const existing = matchingLeads[0];
    isRepeatEnquiry = true;

    existing.enquiryCount = (existing.enquiryCount || 1) + 1;
    existing.lastEnquiryAt = now;
    existing.latestTouchAttribution = attributionSnapshot;
    existing.enquiryActivities.push(activityEntry);

    if (cleanIdempotencyKey) {
      existing.idempotencyKeys = [...(existing.idempotencyKeys || []).slice(-19), cleanIdempotencyKey];
    }

    // Merge service interests & non-verified optional context without overwriting verified contact identity
    const mergedServices = new Set([
      ...(existing.interestedServices || []),
      ...incomingServices,
    ]);
    existing.interestedServices = [...mergedServices].slice(0, 25);
    if (interestedServiceId) existing.interestedServiceId = interestedServiceId;
    if (interestedServiceName) existing.interestedServiceName = interestedServiceName;
    if (interestedPackageId) existing.interestedPackageId = interestedPackageId;
    if (interestedPackageName) existing.interestedPackageName = interestedPackageName;
    if (consultationInterest) existing.consultationInterest = true;
    if (mockTestInterest) existing.mockTestInterest = true;
    if (coachingInterest) existing.coachingInterest = true;
    if (documentationInterest) existing.documentationInterest = true;
    if (targetCareerCountry) existing.targetCareerCountry = targetCareerCountry;
    if (licensingPathway) existing.licensingPathway = licensingPathway;
    if (interestedExamination) existing.interestedExamination = interestedExamination;
    if (message && !existing.message) existing.message = message;

    if (!existing.firstTouchAttribution) {
      existing.firstTouchAttribution = {
        source: existing.leadSource,
        subsource: existing.leadSubsource || "website",
        formType: existing.formType || "general_enquiry",
        formName: existing.formName || "Website Enquiry Form",
        landingPage: existing.landingPage || "/",
        originatingPage: existing.originatingPage || existing.sourcePage || "/",
        referrer: existing.referrer || "direct",
        utmSource: existing.utmSource || "",
        utmMedium: existing.utmMedium || "",
        utmCampaign: existing.utmCampaign || "",
        utmContent: existing.utmContent || "",
        utmTerm: existing.utmTerm || "",
        capturedAt: existing.submittedAt || existing.createdAt || now,
      };
    }

    existing.stageHistory.push({
      fromStage: existing.pipelineStatus || existing.status,
      toStage: existing.pipelineStatus || existing.status,
      changedByUserId: null,
      changedByName: "Public Website",
      reason: `Repeat enquiry (${enquiryRef}) from ${originatingPage} (${formName})`,
      changedAt: now,
    });

    // Ensure phone matches if previously blank & not verified-locked
    if (existing.emailVerifiedStatus !== "verified" && existing.email !== rawEmail && emailMatches.length === 0) {
      // Never blindly overwrite primary email
    }

    savedLead = await existing.save();
  } else {
    // New lead (or conflicting identity flagged for Admin review without auto-merging)
    const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const conflictIds = hasIdentityConflict ? matchingLeads.map((l) => l.leadId) : [];
    const conflictReason = hasIdentityConflict
      ? isVerifiedStudentPhoneMismatch
        ? "Email matches an existing verified student account using a different phone number."
        : "Email or mobile number partially conflicts with another active lead record."
      : null;

    const autoTask = {
      title: `Follow up website enquiry (${preferredPathway})`,
      taskType: "call" as const,
      dueAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      status: "open" as const,
      assignedToUserId: null,
      assignedToName: null,
      createdByUserId:
        verifiedEmailUser?._id ?? new mongoose.Types.ObjectId("000000000000000000000000"),
      completedAt: null,
      completionNote: null,
      createdAt: now,
    };

    const initialRegStatus = verifiedEmailUser
      ? verifiedEmailUser.emailVerified
        ? "registered_verified"
        : "registered_unverified"
      : "not_registered";

    savedLead = await LeadModel.create({
      leadId,
      status: "New",
      pipelineStatus: "New Lead",
      priority: consultationInterest ? "high" : "medium",
      leadSource: attrDerived.source,
      leadSubsource: attrDerived.subsource,
      formType,
      formName,
      originatingPage,
      fullName,
      countryCallingCode: phoneCheck.countryCallingCode,
      rawMobileNumber: phoneCheck.rawLocalNumber,
      normalizedPhone: phoneCheck.normalizedE164,
      email: rawEmail,
      emailVerifiedStatus: verifiedEmailUser?.emailVerified ? "verified" : "unverified",
      mobileVerifiedStatus: "unverified",
      cityState: cityState || [currentCity, currentState].filter(Boolean).join(", "),
      currentCity,
      currentState,
      countryOfResidence,
      qualification,
      qualificationOther,
      graduationYear,
      preferredPathway,
      targetCareerCountry,
      licensingPathway,
      interestedExamination,
      examTimeline,
      consultationTime,
      preferredContactMethod,
      howDidYouHear,
      experienceYears,
      message,
      sourcePage: originatingPage,
      landingPage,
      referrer,
      formId,
      utmSource,
      utmMedium,
      utmCampaign,
      utmTerm,
      utmContent,
      firstTouchAttribution: attributionSnapshot,
      latestTouchAttribution: attributionSnapshot,
      fingerprint,
      interestedServiceId,
      interestedServiceName,
      interestedPackageId,
      interestedPackageName,
      consultationInterest,
      mockTestInterest,
      coachingInterest,
      documentationInterest,
      interestedServices: incomingServices,
      registrationStatus: hasIdentityConflict ? "not_registered" : initialRegStatus,
      consultationStatus: consultationInterest ? "interested" : "none",
      paymentStatus: "unpaid",
      linkedStudentUserId: !hasIdentityConflict && verifiedEmailUser ? verifiedEmailUser._id : null,
      linkedStudentId:
        !hasIdentityConflict && verifiedStudentProfile ? verifiedStudentProfile.studentId : null,
      enquiryCount: 1,
      lastEnquiryAt: now,
      enquiryActivities: [activityEntry],
      communicationHistory: [],
      duplicateFlags: {
        hasConflict: hasIdentityConflict,
        conflictingLeadIds: conflictIds,
        conflictReason,
        resolution: hasIdentityConflict ? "pending" : null,
        reviewedByUserId: null,
        reviewedAt: null,
      },
      consent: {
        contactPermission,
        marketingConsent,
        consentTimestamp: now,
        privacyPolicyVersion,
        consentSource: originatingPage,
      },
      acknowledgementEmail: {
        status: "not_sent",
        provider: null,
        messageId: null,
        sentAt: null,
        lastError: null,
      },
      idempotencyKeys: cleanIdempotencyKey ? [cleanIdempotencyKey] : [],
      tasks: options.preserveLegacySourceEnum ? [] : [autoTask],
      submittedAt: now,
      stageHistory: [
        {
          fromStage: null,
          toStage: options.preserveLegacySourceEnum ? "New" : "New Lead",
          changedByUserId: null,
          changedByName: "Public Website",
          reason: `Captured via ${formName} (${originatingPage})`,
          changedAt: now,
        },
      ],
    });

    if (hasIdentityConflict && matchingLeads.length > 0) {
      await LeadModel.updateMany(
        { _id: { $in: matchingLeads.map((m) => m._id) } },
        {
          $set: {
            "duplicateFlags.hasConflict": true,
            "duplicateFlags.resolution": "pending",
            "duplicateFlags.conflictReason":
              conflictReason || "Conflicting email/mobile enquiry detected.",
          },
          $addToSet: {
            "duplicateFlags.conflictingLeadIds": savedLead.leadId,
          },
        }
      );
    }
  }

  // Post-persistence non-blocking side effects (notifications, acknowledgement email, audit log)
  let emailStatus: string = savedLead.acknowledgementEmail?.status || "not_sent";
  try {
    emailStatus = await dispatchLeadAcknowledgementEmail({
      lead: savedLead,
      targetLabel: licensingPathway || targetCareerCountry || preferredPathway,
      enquiryRef,
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), leadId: savedLead.leadId },
      "Non-blocking lead acknowledgement email error"
    );
  }

  try {
    await notifyAdminsOfWebsiteEnquiry({
      lead: savedLead,
      isRepeatEnquiry,
      enquiryRef,
      originatingPage,
      targetCountry: targetCareerCountry || preferredPathway,
      interestedService:
        interestedServiceName || interestedPackageName || licensingPathway || preferredPathway,
      hasConflict: hasIdentityConflict,
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), leadId: savedLead.leadId },
      "Non-blocking admin notification error"
    );
  }

  try {
    await recordAuditLog({
      actorUserId: null,
      actorAccountType: "system",
      action: isRepeatEnquiry ? "LEAD_REPEAT_ENQUIRY_CAPTURED" : "LEAD_CAPTURED_PUBLIC",
      resourceType: "lead",
      resourceId: savedLead.leadId,
      requestId: options.requestId,
      ipAddress: options.ipAddress,
      metadata: {
        enquiryRef,
        formType,
        originatingPage,
        leadSource: savedLead.leadSource,
        leadSubsource: savedLead.leadSubsource,
        isRepeatEnquiry,
        hasConflict: hasIdentityConflict,
      },
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), leadId: savedLead.leadId },
      "Non-blocking audit log error"
    );
  }

  return {
    leadId: savedLead.leadId,
    enquiryRef,
    status: savedLead.status,
    pipelineStatus: savedLead.pipelineStatus || "New Lead",
    leadSource: savedLead.leadSource,
    leadSubsource: savedLead.leadSubsource,
    persisted: true,
    isRepeatEnquiry,
    idempotentReplay: false,
    hasDuplicateConflict: Boolean(savedLead.duplicateFlags?.hasConflict),
    acknowledgementEmailStatus: emailStatus,
    registrationStatus: savedLead.registrationStatus || "not_registered",
    message: isRepeatEnquiry
      ? "Thank you! We added this enquiry to your existing PhysioSphere profile."
      : "Thank you! Your enquiry has been recorded cleanly with PhysioSphere.",
  };
}

async function dispatchLeadAcknowledgementEmail(params: {
  lead: ILead;
  targetLabel: string;
  enquiryRef: string;
}): Promise<string> {
  const { lead, targetLabel, enquiryRef } = params;
  const registrationUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/register/`;

  if (env.NODE_ENV !== "test" && env.EMAIL_PROVIDER === "console") {
    const status = "skipped_unconfigured";
    await LeadModel.updateOne(
      { _id: lead._id },
      {
        $set: {
          "acknowledgementEmail.status": status,
          "acknowledgementEmail.provider": "console",
          "acknowledgementEmail.lastError":
            "EMAIL_PROVIDER is set to console; live SMTP/Resend delivery not active.",
        },
        $push: {
          communicationHistory: {
            channel: "email",
            direction: "outbound",
            summary: `Acknowledgement email skipped (${enquiryRef}) — EMAIL_PROVIDER=console.`,
            deliveryStatus: status,
            recordedByUserId: null,
            recordedByName: "System Automation",
            recordedAt: new Date(),
          },
        },
      }
    );
    return status;
  }

  try {
    const result = await sendTransactionalEmail(
      buildLeadAcknowledgementEmail({
        to: lead.email,
        fullName: lead.fullName,
        targetLabel,
        leadReference: enquiryRef,
        registrationUrl,
      })
    );
    const now = new Date();
    await LeadModel.updateOne(
      { _id: lead._id },
      {
        $set: {
          "acknowledgementEmail.status": "sent",
          "acknowledgementEmail.provider": result.provider,
          "acknowledgementEmail.messageId": result.messageId ?? null,
          "acknowledgementEmail.sentAt": now,
          "acknowledgementEmail.lastError": null,
        },
        $push: {
          communicationHistory: {
            channel: "email",
            direction: "outbound",
            summary: `Acknowledgement email delivered (${enquiryRef}) via ${result.provider}.`,
            deliveryStatus: "sent",
            recordedByUserId: null,
            recordedByName: "System Automation",
            recordedAt: now,
          },
        },
      }
    );
    return "sent";
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await LeadModel.updateOne(
      { _id: lead._id },
      {
        $set: {
          "acknowledgementEmail.status": "failed",
          "acknowledgementEmail.provider": env.EMAIL_PROVIDER,
          "acknowledgementEmail.lastError": errMsg.slice(0, 400),
        },
      }
    );
    await enqueueJob({
      jobType: "send_lead_acknowledgement_email",
      dedupeKey: `lead_ack_${enquiryRef}`,
      payload: {
        leadId: lead.leadId,
        leadReference: enquiryRef,
        targetLabel,
      },
    });
    return "failed";
  }
}

async function notifyAdminsOfWebsiteEnquiry(params: {
  lead: ILead;
  isRepeatEnquiry: boolean;
  enquiryRef: string;
  originatingPage: string;
  targetCountry: string;
  interestedService: string;
  hasConflict: boolean;
}): Promise<void> {
  const { lead, isRepeatEnquiry, enquiryRef, originatingPage, targetCountry, interestedService, hasConflict } =
    params;

  const recipients = await UserModel.find({
    accountType: "admin",
    status: "active",
    roleKeys: { $in: ["super_admin", "admin", "counselor", "admission_manager", "sales_manager"] },
  })
    .select("_id")
    .limit(25)
    .lean();

  const recipientIds = new Set<string>(recipients.map((r) => String(r._id)));
  if (lead.assignedToUserId) {
    recipientIds.add(String(lead.assignedToUserId));
  }

  if (recipientIds.size === 0) return;

  const title = hasConflict
    ? `Website Enquiry (Duplicate Conflict Flagged): ${lead.fullName}`
    : isRepeatEnquiry
      ? `Repeat Website Enquiry: ${lead.fullName}`
      : `New Website Enquiry: ${lead.fullName}`;

  const body = [
    `Student: ${lead.fullName}`,
    `Qualification: ${lead.qualification}`,
    `Target Country: ${targetCountry}`,
    `Interested Service: ${interestedService}`,
    `Source: ${originatingPage} (${lead.leadSource})`,
    `Ref: ${lead.leadId} / ${enquiryRef}`,
  ].join(" | ");

  const actionUrl = `/admin/leads/?leadId=${encodeURIComponent(lead.leadId)}`;

  await Promise.all(
    [...recipientIds].map((userId) =>
      createNotification({
        recipientUserId: userId,
        channel: "in_app",
        category: "transactional",
        eventType: isRepeatEnquiry ? "repeat_website_enquiry" : "new_website_enquiry",
        title: title.slice(0, 200),
        body: body.slice(0, 2000),
        actionUrl,
        dedupeKey: `lead_notif_${enquiryRef}_${userId}`,
      })
    )
  );
}

export async function getPublicFormOptions() {
  const [countries, authorities, services] = await Promise.all([
    CountryModel.find({ isActive: true }).sort({ displayOrder: 1 }).lean(),
    LicensingAuthorityModel.find({ isActive: true }).sort({ code: 1 }).lean(),
    ServiceItemModel.find({ status: "published" })
      .sort({ name: 1 })
      .select("code name category countryCode authorityCode examCategory")
      .limit(100)
      .lean(),
  ]);

  const countryMap = new Map(countries.map((c) => [c.code, c.name]));

  const pathways = authorities.map((auth) => {
    const countryName = countryMap.get(auth.countryCode) || auth.countryCode;
    return {
      id: auth.code.toLowerCase(),
      code: auth.code,
      label: auth.examName
        ? `${countryName} — ${auth.code} (${auth.examName})`
        : `${countryName} — ${auth.code}`,
      countryCode: auth.countryCode,
      countryName,
      authorityCode: auth.code,
      examName: auth.examName,
    };
  });

  // Include configured active countries that don't yet have an authority row (e.g. Germany DE)
  for (const c of countries) {
    const hasAuth = pathways.some((p) => p.countryCode === c.code);
    if (!hasAuth) {
      pathways.push({
        id: c.code === "DE" ? "germany" : c.code.toLowerCase(),
        code: c.code === "DE" ? "GERMANY" : c.code,
        label: `${c.name} — Licensure / Recognition`,
        countryCode: c.code,
        countryName: c.name,
        authorityCode: c.code,
        examName: null,
      });
    }
  }

  pathways.push(
    {
      id: "undecided",
      code: "UNDECIDED",
      label: "Not Decided Yet — Need Country Selection Guidance",
      countryCode: "GLOBAL",
      countryName: "Not Decided Yet",
      authorityCode: "",
      examName: null,
    },
    {
      id: "other",
      code: "OTHER",
      label: "Other International Destination",
      countryCode: "OTHER",
      countryName: "Other",
      authorityCode: "",
      examName: null,
    }
  );

  return {
    qualifications: STANDARD_QUALIFICATIONS,
    pathways,
    services: services.map((s) => ({
      code: s.code,
      name: s.name,
      category: s.category,
      countryCode: s.countryCode,
      authorityCode: s.authorityCode,
      examCategory: s.examCategory,
    })),
    privacyPolicyVersion: "2026-04-v1",
  };
}
