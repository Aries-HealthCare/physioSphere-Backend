import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import {
  LEAD_SOURCES,
  LEAD_STAGES,
  LEAD_TASK_TYPES,
  LeadModel,
  type LeadSource,
} from "../../database/models/lead.model";
import { OrderModel } from "../../database/models/order.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { apiRateLimiter } from "../../middleware/rateLimiter";
import { validate } from "../../middleware/validate";
import { BadRequestError, ConflictError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { getStaffDisplayName } from "../../utils/studentAccess";

const DUPLICATE_WINDOW_MS = 30 * 60 * 1000;

export function deriveLeadSource(input: {
  leadSource?: LeadSource;
  utmSource?: string;
  utmMedium?: string;
  referrer?: string;
}): LeadSource {
  if (input.leadSource && LEAD_SOURCES.includes(input.leadSource)) {
    return input.leadSource;
  }

  const medium = (input.utmMedium || "").trim().toLowerCase();
  const source = (input.utmSource || "").trim().toLowerCase();
  const referrer = (input.referrer || "").trim().toLowerCase();

  if (
    ["cpc", "ppc", "paid", "paid_search", "paid_social", "meta_ads", "google_ads"].includes(
      medium
    ) ||
    ["meta_ads", "google_ads", "ppc"].includes(source)
  ) {
    return "paid_ads";
  }

  if (source.includes("whatsapp") || source === "wa" || medium === "whatsapp") {
    return "whatsapp";
  }

  if (
    medium === "social" ||
    ["instagram", "facebook", "fb", "linkedin", "youtube", "twitter", "x"].some((s) =>
      source.includes(s)
    )
  ) {
    return "social_media";
  }

  if (medium === "referral" || source === "referral") {
    return "referral";
  }

  if (
    ["google.", "bing.", "duckduckgo.", "yahoo."].some((engine) =>
      referrer.includes(engine)
    )
  ) {
    return "organic_search";
  }

  return "direct_website";
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildLeadLookupQuery(identifier: string): Record<string, unknown> {
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    return { $or: [{ leadId: identifier }, { _id: new mongoose.Types.ObjectId(identifier) }] };
  }
  return { leadId: identifier };
}

const createLeadSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required.").max(120),
  normalizedPhone: z.string().trim().min(7).max(30),
  email: z.string().trim().toLowerCase().email().max(160),
  cityState: z.string().trim().max(120).optional().default(""),
  qualification: z.string().trim().min(2).max(100),
  preferredPathway: z.string().trim().min(2).max(100),
  consultationTime: z.string().trim().max(100).optional().default(""),
  experienceYears: z.string().trim().max(50).optional().default("Not specified"),
  message: z.string().trim().max(1000).optional().default(""),
  leadSource: z.enum(LEAD_SOURCES).optional(),
  sourcePage: z.string().trim().max(200).optional().default("/"),
  landingPage: z.string().trim().max(200).optional().default("/"),
  referrer: z.string().trim().max(300).optional().default("direct"),
  formId: z.string().trim().max(80).optional().default("smart_enquiry_form"),
  utmSource: z.string().trim().max(100).optional().default(""),
  utmMedium: z.string().trim().max(100).optional().default(""),
  utmCampaign: z.string().trim().max(100).optional().default(""),
  utmTerm: z.string().trim().max(100).optional().default(""),
  utmContent: z.string().trim().max(100).optional().default(""),
});

const listLeadsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(LEAD_STAGES).optional(),
  leadSource: z.enum(LEAD_SOURCES).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  assignedToUserId: z.string().trim().optional(),
  followUp: z.enum(["overdue", "due_today", "upcoming"]).optional(),
  futureProspectsOnly: z.coerce.boolean().optional(),
  q: z.string().trim().max(120).optional(),
});

const leadReportQuerySchema = z.object({
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  leadSource: z.enum(LEAD_SOURCES).optional(),
  assignedToUserId: z.string().trim().optional(),
});

const updateLeadSchema = z.object({
  status: z.enum(LEAD_STAGES).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  leadSource: z.enum(LEAD_SOURCES).optional(),
  assignedToUserId: z.string().trim().nullable().optional(),
  nextFollowUpAt: z.string().trim().nullable().optional(),
  lastContactedAt: z.string().trim().nullable().optional(),
  interestedServices: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  recommendedPackageCode: z.string().trim().max(80).nullable().optional(),
  expectedPurchaseAmountInr: z.number().min(0).max(50_000_000).nullable().optional(),
  isFutureProspect: z.boolean().optional(),
  nonConversionReason: z.string().trim().max(400).nullable().optional(),
  reason: z.string().trim().max(400).optional(),
});

const adminCreateLeadSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(160),
  normalizedPhone: z.string().trim().min(7).max(30),
  cityState: z.string().trim().max(120).optional().default(""),
  qualification: z.string().trim().min(2).max(100),
  preferredPathway: z.string().trim().min(2).max(100),
  leadSource: z.enum(LEAD_SOURCES).default("manual_entry"),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  status: z.enum(LEAD_STAGES).default("New"),
  message: z.string().trim().max(1000).optional().default(""),
  interestedServices: z.array(z.string().trim().min(1).max(80)).max(20).optional().default([]),
  recommendedPackageCode: z.string().trim().max(80).nullable().optional(),
  expectedPurchaseAmountInr: z.number().min(0).max(50_000_000).nullable().optional(),
  isFutureProspect: z.boolean().optional().default(false),
  nonConversionReason: z.string().trim().max(400).nullable().optional(),
  nextFollowUpAt: z.string().trim().nullable().optional(),
  assignedToUserId: z.string().trim().nullable().optional(),
});

const importLeadRowSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(160),
  normalizedPhone: z.string().trim().min(7).max(30),
  qualification: z.string().trim().min(2).max(100).optional().default("BPT"),
  preferredPathway: z.string().trim().min(2).max(100).optional().default("Undecided"),
  cityState: z.string().trim().max(120).optional().default(""),
  leadSource: z.enum(LEAD_SOURCES).optional(),
  message: z.string().trim().max(1000).optional().default(""),
  expectedPurchaseAmountInr: z.number().min(0).max(50_000_000).nullable().optional(),
  interestedServices: z.array(z.string().trim().min(1).max(80)).optional(),
});

const bulkImportLeadsSchema = z
  .object({
    rows: z.array(importLeadRowSchema).max(200).optional(),
    csvText: z.string().trim().max(150_000).optional(),
  })
  .refine((v) => (v.rows && v.rows.length > 0) || Boolean(v.csvText), {
    message: "Provide either non-empty rows array or csvText.",
  });

function sanitizeCsvField(val: string, allowLeadingPlus = false): string {
  const trimmed = val.trim().replace(/^"(.*)"$/, "$1").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("=") || trimmed.startsWith("@") || trimmed.startsWith("-")) {
    return trimmed.slice(1).trim();
  }
  if (!allowLeadingPlus && trimmed.startsWith("+")) {
    return trimmed.slice(1).trim();
  }
  return trimmed;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

const addLeadNoteSchema = z.object({
  body: z.string().trim().min(2, "Note cannot be empty.").max(2000),
});

const createLeadTaskSchema = z.object({
  title: z.string().trim().min(2).max(240),
  taskType: z.enum(LEAD_TASK_TYPES).default("call"),
  dueAt: z.string().trim().min(4),
  assignedToUserId: z.string().trim().nullable().optional(),
});

const updateLeadTaskSchema = z.object({
  status: z.enum(["open", "completed", "cancelled"]).optional(),
  title: z.string().trim().min(2).max(240).optional(),
  dueAt: z.string().trim().optional(),
  completionNote: z.string().trim().max(1000).nullable().optional(),
});

export const leadsRouter = Router();

leadsRouter.post(
  "/",
  apiRateLimiter,
  validate({ body: createLeadSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payload = req.body as z.infer<typeof createLeadSchema>;
      const fingerprint = crypto
        .createHash("sha256")
        .update(
          `${payload.normalizedPhone}|${payload.email}|${payload.preferredPathway.toLowerCase()}`
        )
        .digest("hex");

      const recentCutoff = new Date(Date.now() - DUPLICATE_WINDOW_MS);
      const duplicate = await LeadModel.findOne({
        fingerprint,
        submittedAt: { $gte: recentCutoff },
      }).lean();

      if (duplicate) {
        next(
          ConflictError(
            "DUPLICATE_LEAD",
            "We already received your recent enquiry for this pathway. Our team will contact you shortly."
          )
        );
        return;
      }

      const resolvedLeadSource = deriveLeadSource({
        leadSource: payload.leadSource,
        utmSource: payload.utmSource,
        utmMedium: payload.utmMedium,
        referrer: payload.referrer,
      });

      const submittedAt = new Date();
      const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const lead = await LeadModel.create({
        ...payload,
        leadSource: resolvedLeadSource,
        leadId,
        status: "New",
        fingerprint,
        submittedAt,
        stageHistory: [
          {
            fromStage: null,
            toStage: "New",
            changedByUserId: null,
            changedByName: "Public Website",
            reason: `Captured via ${payload.formId} (${resolvedLeadSource})`,
            changedAt: submittedAt,
          },
        ],
      });

      sendSuccess(
        req,
        res,
        {
          leadId: lead.leadId,
          status: lead.status,
          leadSource: lead.leadSource,
          persisted: true,
        },
        201
      );
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  "/",
  requireAuth,
  requirePermissions("leads:read"),
  validate({ query: listLeadsQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, status, leadSource, priority, assignedToUserId, followUp, futureProspectsOnly, q } =
        req.query as unknown as z.infer<typeof listLeadsQuerySchema>;
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;
      if (leadSource) filter.leadSource = leadSource;
      if (priority) filter.priority = priority;
      if (futureProspectsOnly) {
        filter.$or = [{ isFutureProspect: true }, { status: "FutureProspect" }];
      }
      if (assignedToUserId && mongoose.Types.ObjectId.isValid(assignedToUserId)) {
        filter.assignedToUserId = new mongoose.Types.ObjectId(assignedToUserId);
      }

      const now = new Date();
      const startOfToday = new Date(now);
      startOfToday.setUTCHours(0, 0, 0, 0);
      const endOfToday = new Date(now);
      endOfToday.setUTCHours(23, 59, 59, 999);

      if (followUp === "overdue") {
        filter.status = filter.status ?? { $nin: ["Converted", "Lost", "Archived"] };
        filter.nextFollowUpAt = { $lt: now, $ne: null };
      } else if (followUp === "due_today") {
        filter.status = filter.status ?? { $nin: ["Converted", "Lost", "Archived"] };
        filter.nextFollowUpAt = { $gte: startOfToday, $lte: endOfToday };
      } else if (followUp === "upcoming") {
        filter.nextFollowUpAt = { $gt: endOfToday };
      }

      if (q) {
        const rx = new RegExp(escapeRegex(q), "i");
        filter.$or = [
          { leadId: rx },
          { fullName: rx },
          { email: rx },
          { normalizedPhone: rx },
          { preferredPathway: rx },
        ];
      }

      const skip = (page - 1) * limit;

      const [leads, total, sourceRows, stageRows] = await Promise.all([
        LeadModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        LeadModel.countDocuments(filter),
        LeadModel.aggregate<{ _id: LeadSource; count: number }>([
          { $group: { _id: "$leadSource", count: { $sum: 1 } } },
        ]),
        LeadModel.aggregate<{ _id: string; count: number }>([
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
      ]);

      const sourceBreakdown: Record<string, number> = {};
      for (const row of sourceRows) {
        sourceBreakdown[row._id] = row.count;
      }
      const stageBreakdown: Record<string, number> = {};
      for (const stage of LEAD_STAGES) {
        stageBreakdown[stage] = 0;
      }
      for (const row of stageRows) {
        stageBreakdown[row._id] = row.count;
      }

      sendSuccess(req, res, { leads, sourceBreakdown, stageBreakdown }, 200, {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      });
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  "/reports/summary",
  requireAuth,
  requirePermissions("leads:read"),
  validate({ query: leadReportQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from, to, leadSource, assignedToUserId } = req.query as unknown as z.infer<
        typeof leadReportQuerySchema
      >;
      const match: Record<string, unknown> = {};
      if (leadSource) match.leadSource = leadSource;
      if (assignedToUserId && mongoose.Types.ObjectId.isValid(assignedToUserId)) {
        match.assignedToUserId = new mongoose.Types.ObjectId(assignedToUserId);
      }
      if (from || to) {
        const range: Record<string, Date> = {};
        if (from) {
          const d = new Date(from);
          if (!Number.isNaN(d.getTime())) range.$gte = d;
        }
        if (to) {
          const d = new Date(to);
          if (!Number.isNaN(d.getTime())) range.$lte = d;
        }
        if (Object.keys(range).length > 0) {
          match.createdAt = range;
        }
      }

      const now = new Date();
      const startOfToday = new Date(now);
      startOfToday.setUTCHours(0, 0, 0, 0);
      const endOfToday = new Date(now);
      endOfToday.setUTCHours(23, 59, 59, 999);
      const sevenDaysLater = new Date(now.getTime() + 7 * 86400_000);

      const leads = await LeadModel.find(match).sort({ createdAt: -1 }).lean();
      const totalLeads = leads.length;
      const convertedCount = leads.filter((l) => l.status === "Converted").length;
      const conversionRatePercent =
        totalLeads > 0 ? Number(((convertedCount / totalLeads) * 100).toFixed(1)) : 0;

      const stageCounts = new Map<string, number>();
      for (const s of LEAD_STAGES) stageCounts.set(s, 0);

      const sourceStats = new Map<string, { total: number; converted: number }>();
      const pathwayCounts = new Map<string, number>();

      let overdueCount = 0;
      let dueTodayCount = 0;
      let upcoming7DaysCount = 0;
      let openTasksCount = 0;
      let completedTasksCount = 0;
      const overdueLeads: {
        leadId: string;
        fullName: string;
        email: string;
        status: string;
        leadSource: string;
        preferredPathway: string;
        nextFollowUpAt: Date | null;
        openTaskCount: number;
        assignedToName: string | null;
      }[] = [];

      for (const lead of leads) {
        stageCounts.set(lead.status, (stageCounts.get(lead.status) ?? 0) + 1);

        const src = sourceStats.get(lead.leadSource) ?? { total: 0, converted: 0 };
        src.total += 1;
        if (lead.status === "Converted") src.converted += 1;
        sourceStats.set(lead.leadSource, src);

        const pw = lead.preferredPathway || "Unspecified";
        pathwayCounts.set(pw, (pathwayCounts.get(pw) ?? 0) + 1);

        let leadOpenTasks = 0;
        let hasOverdueTask = false;
        for (const t of lead.tasks || []) {
          if (t.status === "open") {
            openTasksCount += 1;
            leadOpenTasks += 1;
            if (new Date(t.dueAt) < now) {
              hasOverdueTask = true;
            }
          } else if (t.status === "completed") {
            completedTasksCount += 1;
          }
        }

        const isTerminal = ["Converted", "Lost", "Archived"].includes(lead.status);
        const followAt = lead.nextFollowUpAt ? new Date(lead.nextFollowUpAt) : null;
        if (!isTerminal && ((followAt && followAt < now) || hasOverdueTask)) {
          overdueCount += 1;
          if (overdueLeads.length < 20) {
            overdueLeads.push({
              leadId: lead.leadId,
              fullName: lead.fullName,
              email: lead.email,
              status: lead.status,
              leadSource: lead.leadSource,
              preferredPathway: lead.preferredPathway,
              nextFollowUpAt: followAt,
              openTaskCount: leadOpenTasks,
              assignedToName: lead.assignedToName ?? null,
            });
          }
        }
        if (!isTerminal && followAt && followAt >= startOfToday && followAt <= endOfToday) {
          dueTodayCount += 1;
        }
        if (!isTerminal && followAt && followAt > endOfToday && followAt <= sevenDaysLater) {
          upcoming7DaysCount += 1;
        }
      }

      const byStage = LEAD_STAGES.map((stage) => {
        const count = stageCounts.get(stage) ?? 0;
        return {
          stage,
          count,
          sharePercent: totalLeads > 0 ? Number(((count / totalLeads) * 100).toFixed(1)) : 0,
        };
      });

      const bySource = Array.from(sourceStats.entries())
        .map(([source, st]) => ({
          source,
          total: st.total,
          converted: st.converted,
          conversionRatePercent:
            st.total > 0 ? Number(((st.converted / st.total) * 100).toFixed(1)) : 0,
        }))
        .sort((a, b) => b.total - a.total);

      const byPathway = Array.from(pathwayCounts.entries())
        .map(([pathway, count]) => ({ pathway, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      sendSuccess(
        req,
        res,
        {
          totalLeads,
          convertedCount,
          conversionRatePercent,
          byStage,
          bySource,
          byPathway,
          followUps: {
            overdueCount,
            dueTodayCount,
            upcoming7DaysCount,
            openTasksCount,
            completedTasksCount,
          },
          overdueLeads,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  "/admin",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: adminCreateLeadSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payload = req.body as z.infer<typeof adminCreateLeadSchema>;
      const existingDup = await LeadModel.findOne({
        status: { $ne: "Archived" },
        $or: [{ email: payload.email }, { normalizedPhone: payload.normalizedPhone }],
      }).lean();

      if (existingDup) {
        next(
          ConflictError(
            "DUPLICATE_LEAD",
            `Active lead ${existingDup.leadId} already exists for this email or phone number.`
          )
        );
        return;
      }

      const actorName = await getStaffDisplayName(req.auth!.userId);
      const actorObjId = new mongoose.Types.ObjectId(req.auth!.userId);
      let assignedObjId: mongoose.Types.ObjectId | null = null;
      let assignedName: string | null = null;
      if (payload.assignedToUserId && mongoose.Types.ObjectId.isValid(payload.assignedToUserId)) {
        assignedObjId = new mongoose.Types.ObjectId(payload.assignedToUserId);
        assignedName = await getStaffDisplayName(payload.assignedToUserId);
      }

      let parsedFollowUp: Date | null = null;
      if (payload.nextFollowUpAt) {
        const d = new Date(payload.nextFollowUpAt);
        if (Number.isNaN(d.getTime())) {
          next(BadRequestError("INVALID_FOLLOWUP_DATE", "Invalid nextFollowUpAt date."));
          return;
        }
        parsedFollowUp = d;
      }

      const matchedStudent = await UserModel.findOne({
        accountType: "student",
        email: payload.email,
      })
        .select("_id")
        .lean();
      const matchedProfile = matchedStudent
        ? await StudentProfileModel.findOne({ userId: matchedStudent._id }).select("studentId").lean()
        : null;

      const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const fingerprint = crypto
        .createHash("sha256")
        .update(`${payload.normalizedPhone}|${payload.email}|${payload.preferredPathway.toLowerCase()}`)
        .digest("hex");

      const initialTasks = parsedFollowUp
        ? [
            {
              title: "Scheduled follow-up call",
              taskType: "call" as const,
              dueAt: parsedFollowUp,
              status: "open" as const,
              assignedToUserId: assignedObjId ?? actorObjId,
              assignedToName: assignedName ?? actorName,
              createdByUserId: actorObjId,
              createdAt: new Date(),
            },
          ]
        : [];

      const lead = await LeadModel.create({
        leadId,
        fullName: payload.fullName,
        email: payload.email,
        normalizedPhone: payload.normalizedPhone,
        cityState: payload.cityState,
        qualification: payload.qualification,
        preferredPathway: payload.preferredPathway,
        leadSource: payload.leadSource,
        priority: payload.priority,
        status: payload.status,
        message: payload.message,
        interestedServices: payload.interestedServices,
        recommendedPackageCode: payload.recommendedPackageCode ?? null,
        expectedPurchaseAmountInr: payload.expectedPurchaseAmountInr ?? null,
        isFutureProspect: payload.isFutureProspect || payload.status === "FutureProspect",
        nonConversionReason: payload.nonConversionReason ?? null,
        linkedStudentUserId: matchedStudent?._id ?? null,
        linkedStudentId: matchedProfile?.studentId ?? null,
        convertedAt: payload.status === "Converted" ? new Date() : null,
        assignedToUserId: assignedObjId,
        assignedToName: assignedName,
        nextFollowUpAt: parsedFollowUp,
        tasks: initialTasks,
        fingerprint,
        sourcePage: "/admin/leads",
        landingPage: "/admin/leads",
        referrer: "staff_crm_entry",
        formId: "admin_manual_entry",
        submittedAt: new Date(),
        stageHistory: [
          {
            fromStage: null,
            toStage: payload.status,
            changedByUserId: actorObjId,
            changedByName: actorName,
            reason: `Created manually by ${actorName} (${payload.leadSource})`,
            changedAt: new Date(),
          },
        ],
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "LEAD_CREATED_BY_ADMIN",
        resourceType: "lead",
        resourceId: lead.leadId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { leadSource: lead.leadSource, status: lead.status },
      });

      sendSuccess(req, res, { lead }, 201);
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  "/admin/import",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: bulkImportLeadsSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof bulkImportLeadsSchema>;
      let candidateRows: Record<string, unknown>[] = [];

      if (body.rows && body.rows.length > 0) {
        candidateRows = body.rows;
      } else if (body.csvText) {
        const lines = body.csvText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length < 2) {
          next(BadRequestError("INVALID_CSV", "CSV must contain a header row and at least one data row."));
          return;
        }
        const headers = parseCsvLine(lines[0]).map((h) => sanitizeCsvField(h).toLowerCase());
        for (const rawLine of lines.slice(1, 201)) {
          const cols = parseCsvLine(rawLine);
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            const val = cols[idx] ?? "";
            if (h === "fullname" || h === "name" || h === "full_name") obj.fullName = sanitizeCsvField(val);
            else if (h === "email") obj.email = sanitizeCsvField(val).toLowerCase();
            else if (h === "normalizedphone" || h === "phone" || h === "mobile")
              obj.normalizedPhone = sanitizeCsvField(val, true);
            else if (h === "qualification") obj.qualification = sanitizeCsvField(val) || "BPT";
            else if (h === "preferredpathway" || h === "destination" || h === "pathway")
              obj.preferredPathway = sanitizeCsvField(val) || "Undecided";
            else if (h === "citystate" || h === "city") obj.cityState = sanitizeCsvField(val);
            else if (h === "message" || h === "query") obj.message = sanitizeCsvField(val);
            else if (h === "leadsource" || h === "source") {
              const s = sanitizeCsvField(val) as LeadSource;
              if (LEAD_SOURCES.includes(s)) obj.leadSource = s;
            }
          });
          candidateRows.push(obj);
        }
      }

      const actorName = await getStaffDisplayName(req.auth!.userId);
      const actorObjId = new mongoose.Types.ObjectId(req.auth!.userId);

      let importedCount = 0;
      let duplicateCount = 0;
      let invalidCount = 0;
      const createdLeadIds: string[] = [];
      const errors: string[] = [];
      const seenEmails = new Set<string>();
      const seenPhones = new Set<string>();

      for (let i = 0; i < candidateRows.length; i += 1) {
        const parsed = importLeadRowSchema.safeParse(candidateRows[i]);
        if (!parsed.success) {
          invalidCount += 1;
          errors.push(`Row ${i + 1}: invalid email, name, or phone.`);
          continue;
        }
        const row = parsed.data;
        if (seenEmails.has(row.email) || seenPhones.has(row.normalizedPhone)) {
          duplicateCount += 1;
          continue;
        }
        seenEmails.add(row.email);
        seenPhones.add(row.normalizedPhone);

        const existing = await LeadModel.findOne({
          status: { $ne: "Archived" },
          $or: [{ email: row.email }, { normalizedPhone: row.normalizedPhone }],
        })
          .select("leadId")
          .lean();
        if (existing) {
          duplicateCount += 1;
          continue;
        }

        const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        const fingerprint = crypto
          .createHash("sha256")
          .update(`${row.normalizedPhone}|${row.email}|${row.preferredPathway.toLowerCase()}`)
          .digest("hex");

        await LeadModel.create({
          leadId,
          fullName: row.fullName,
          email: row.email,
          normalizedPhone: row.normalizedPhone,
          cityState: row.cityState,
          qualification: row.qualification,
          preferredPathway: row.preferredPathway,
          leadSource: row.leadSource ?? "csv_import",
          message: row.message,
          expectedPurchaseAmountInr: row.expectedPurchaseAmountInr ?? null,
          interestedServices: row.interestedServices ?? [],
          status: "New",
          fingerprint,
          sourcePage: "/admin/leads/import",
          landingPage: "/admin/leads/import",
          referrer: "bulk_csv_import",
          formId: "admin_csv_import",
          submittedAt: new Date(),
          stageHistory: [
            {
              fromStage: null,
              toStage: "New",
              changedByUserId: actorObjId,
              changedByName: actorName,
              reason: `Imported via CSV batch by ${actorName}`,
              changedAt: new Date(),
            },
          ],
        });
        importedCount += 1;
        createdLeadIds.push(leadId);
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "LEADS_BULK_IMPORTED",
        resourceType: "lead",
        resourceId: "csv_import",
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { importedCount, duplicateCount, invalidCount },
      });

      sendSuccess(
        req,
        res,
        { importedCount, duplicateCount, invalidCount, createdLeadIds, errors: errors.slice(0, 20) },
        201
      );
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  "/prospects/unconverted",
  requireAuth,
  requirePermissions("leads:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paidStudentIds = await OrderModel.distinct("studentUserId", {
        status: { $in: ["paid", "partially_refunded"] },
      });

      const unconvertedProfiles = await StudentProfileModel.find({
        userId: { $nin: paidStudentIds },
      })
        .sort({ createdAt: -1 })
        .limit(80)
        .select("userId studentId fullName destinationDecision targetCountryCode targetAuthorityCode createdAt")
        .lean();

      const userIds = unconvertedProfiles.map((p) => p.userId);
      const users =
        userIds.length > 0
          ? await UserModel.find({ _id: { $in: userIds }, accountType: "student" })
              .select("_id email emailVerified status")
              .lean()
          : [];
      const userMap = new Map(users.map((u) => [String(u._id), u]));

      const emails = users.map((u) => u.email.toLowerCase());
      const matchingLeads =
        emails.length > 0
          ? await LeadModel.find({
              $or: [{ linkedStudentUserId: { $in: userIds } }, { email: { $in: emails } }],
            })
              .select("leadId email status nonConversionReason isFutureProspect linkedStudentUserId")
              .lean()
          : [];
      const leadByUserOrEmail = new Map<string, (typeof matchingLeads)[number]>();
      for (const l of matchingLeads) {
        if (l.linkedStudentUserId) leadByUserOrEmail.set(String(l.linkedStudentUserId), l);
        leadByUserOrEmail.set(l.email.toLowerCase(), l);
      }

      const futureProspectsCount = await LeadModel.countDocuments({
        $or: [{ isFutureProspect: true }, { status: "FutureProspect" }],
      });

      const unconvertedStudents = unconvertedProfiles
        .map((p) => {
          const u = userMap.get(String(p.userId));
          if (!u) return null;
          const linkedLead =
            leadByUserOrEmail.get(String(p.userId)) || leadByUserOrEmail.get(u.email.toLowerCase());
          return {
            studentUserId: String(p.userId),
            studentId: p.studentId,
            fullName: p.fullName,
            email: u.email,
            emailVerified: u.emailVerified,
            targetCountryCode: p.targetCountryCode,
            destinationDecision: p.destinationDecision,
            registeredAt: p.createdAt,
            linkedLeadId: linkedLead?.leadId ?? null,
            leadStatus: linkedLead?.status ?? null,
            nonConversionReason: linkedLead?.nonConversionReason ?? null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      sendSuccess(
        req,
        res,
        {
          unconvertedStudents,
          futureProspectsCount,
          totalUnconvertedStudents: unconvertedStudents.length,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.get(
  "/:leadId",
  requireAuth,
  requirePermissions("leads:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const lead = await LeadModel.findOne(buildLeadLookupQuery(String(req.params.leadId))).lean();
      if (!lead) {
        next(NotFoundError("LEAD_NOT_FOUND", "Lead record not found."));
        return;
      }
      sendSuccess(req, res, { lead }, 200);
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.patch(
  "/:leadId",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: updateLeadSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateLeadSchema>;
      const lead = await LeadModel.findOne(buildLeadLookupQuery(String(req.params.leadId)));
      if (!lead) {
        next(NotFoundError("LEAD_NOT_FOUND", "Lead record not found."));
        return;
      }

      const actorName = await getStaffDisplayName(req.auth!.userId);
      const previousStage = lead.status;
      let stageChanged = false;

      if (body.status && body.status !== lead.status) {
        stageChanged = true;
        lead.status = body.status;
        lead.stageHistory.push({
          fromStage: previousStage,
          toStage: body.status,
          changedByUserId: new mongoose.Types.ObjectId(req.auth!.userId),
          changedByName: actorName,
          reason: body.reason ?? null,
          changedAt: new Date(),
        });
        if (["Contacted", "Qualified", "FollowUp"].includes(body.status) && !body.lastContactedAt) {
          lead.lastContactedAt = new Date();
        }
        if (body.status === "Converted" && !lead.convertedAt) {
          lead.convertedAt = new Date();
        }
        if (body.status === "FutureProspect") {
          lead.isFutureProspect = true;
        }
      }

      if (body.priority) lead.priority = body.priority;
      if (body.leadSource) lead.leadSource = body.leadSource;
      if (body.interestedServices !== undefined) lead.interestedServices = body.interestedServices;
      if (body.recommendedPackageCode !== undefined)
        lead.recommendedPackageCode = body.recommendedPackageCode;
      if (body.expectedPurchaseAmountInr !== undefined)
        lead.expectedPurchaseAmountInr = body.expectedPurchaseAmountInr;
      if (body.isFutureProspect !== undefined) lead.isFutureProspect = body.isFutureProspect;
      if (body.nonConversionReason !== undefined) lead.nonConversionReason = body.nonConversionReason;

      if (body.assignedToUserId !== undefined) {
        if (body.assignedToUserId === null || body.assignedToUserId === "") {
          lead.assignedToUserId = null;
          lead.assignedToName = null;
        } else {
          if (!mongoose.Types.ObjectId.isValid(body.assignedToUserId)) {
            next(BadRequestError("INVALID_USER_ID", "Invalid assigned staff user ID."));
            return;
          }
          lead.assignedToUserId = new mongoose.Types.ObjectId(body.assignedToUserId);
          lead.assignedToName = await getStaffDisplayName(body.assignedToUserId);
        }
      }

      if (body.nextFollowUpAt !== undefined) {
        if (body.nextFollowUpAt === null || body.nextFollowUpAt === "") {
          lead.nextFollowUpAt = null;
        } else {
          const parsedDate = new Date(body.nextFollowUpAt);
          if (Number.isNaN(parsedDate.getTime())) {
            next(BadRequestError("INVALID_FOLLOWUP_DATE", "Invalid nextFollowUpAt date."));
            return;
          }
          lead.nextFollowUpAt = parsedDate;
          const alreadyScheduled = lead.tasks.some(
            (t) =>
              t.status === "open" &&
              Math.abs(new Date(t.dueAt).getTime() - parsedDate.getTime()) < 60_000
          );
          if (
            !alreadyScheduled &&
            parsedDate.getTime() > Date.now() &&
            !["Converted", "Lost", "Archived"].includes(lead.status)
          ) {
            lead.tasks.push({
              title: "Scheduled follow-up call",
              taskType: "call",
              dueAt: parsedDate,
              status: "open",
              assignedToUserId: lead.assignedToUserId ?? new mongoose.Types.ObjectId(req.auth!.userId),
              assignedToName: lead.assignedToName ?? actorName,
              createdByUserId: new mongoose.Types.ObjectId(req.auth!.userId),
              completedAt: null,
              completionNote: null,
              createdAt: new Date(),
            });
          }
        }
      }

      if (body.lastContactedAt !== undefined) {
        if (body.lastContactedAt === null || body.lastContactedAt === "") {
          lead.lastContactedAt = null;
        } else {
          const parsedDate = new Date(body.lastContactedAt);
          if (Number.isNaN(parsedDate.getTime())) {
            next(BadRequestError("INVALID_DATE", "Invalid lastContactedAt date."));
            return;
          }
          lead.lastContactedAt = parsedDate;
        }
      }

      await lead.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: stageChanged ? "LEAD_STAGE_CHANGED" : "LEAD_UPDATED",
        resourceType: "lead",
        resourceId: lead.leadId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          fromStage: stageChanged ? previousStage : undefined,
          toStage: stageChanged ? lead.status : undefined,
          priority: lead.priority,
          assignedToUserId: lead.assignedToUserId ? String(lead.assignedToUserId) : null,
          nextFollowUpAt: lead.nextFollowUpAt,
          reason: body.reason ?? null,
        },
      });

      sendSuccess(req, res, { lead }, 200);
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  "/:leadId/notes",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: addLeadNoteSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { body } = req.body as z.infer<typeof addLeadNoteSchema>;
      const lead = await LeadModel.findOne(buildLeadLookupQuery(String(req.params.leadId)));
      if (!lead) {
        next(NotFoundError("LEAD_NOT_FOUND", "Lead record not found."));
        return;
      }

      const authorName = await getStaffDisplayName(req.auth!.userId);
      lead.notes.push({
        authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        authorName,
        body,
        createdAt: new Date(),
      });
      await lead.save();

      const note = lead.notes[lead.notes.length - 1];

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "LEAD_NOTE_ADDED",
        resourceType: "lead",
        resourceId: lead.leadId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { noteId: String(note._id) },
      });

      sendSuccess(req, res, { lead, note }, 201);
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.post(
  "/:leadId/tasks",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: createLeadTaskSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createLeadTaskSchema>;
      const lead = await LeadModel.findOne(buildLeadLookupQuery(String(req.params.leadId)));
      if (!lead) {
        next(NotFoundError("LEAD_NOT_FOUND", "Lead record not found."));
        return;
      }

      const dueAt = new Date(body.dueAt);
      if (Number.isNaN(dueAt.getTime())) {
        next(BadRequestError("INVALID_TASK_DUE_DATE", "Invalid dueAt timestamp."));
        return;
      }

      let assigneeId: mongoose.Types.ObjectId | null = null;
      let assigneeName: string | null = null;
      if (body.assignedToUserId) {
        if (!mongoose.Types.ObjectId.isValid(body.assignedToUserId)) {
          next(BadRequestError("INVALID_USER_ID", "Invalid assigned staff user ID."));
          return;
        }
        assigneeId = new mongoose.Types.ObjectId(body.assignedToUserId);
        assigneeName = await getStaffDisplayName(body.assignedToUserId);
      } else {
        assigneeId = new mongoose.Types.ObjectId(req.auth!.userId);
        assigneeName = await getStaffDisplayName(req.auth!.userId);
      }

      lead.tasks.push({
        title: body.title,
        taskType: body.taskType,
        dueAt,
        status: "open",
        assignedToUserId: assigneeId,
        assignedToName: assigneeName,
        createdByUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        completedAt: null,
        completionNote: null,
        createdAt: new Date(),
      });

      if (!lead.nextFollowUpAt || dueAt < lead.nextFollowUpAt) {
        lead.nextFollowUpAt = dueAt;
      }

      await lead.save();
      const task = lead.tasks[lead.tasks.length - 1];

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "LEAD_TASK_CREATED",
        resourceType: "lead",
        resourceId: lead.leadId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          taskId: String(task._id),
          taskType: body.taskType,
          dueAt,
        },
      });

      sendSuccess(req, res, { lead, task }, 201);
    } catch (err) {
      next(err);
    }
  }
);

leadsRouter.patch(
  "/:leadId/tasks/:taskId",
  requireAuth,
  requirePermissions("leads:write"),
  validate({ body: updateLeadTaskSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateLeadTaskSchema>;
      const lead = await LeadModel.findOne(buildLeadLookupQuery(String(req.params.leadId)));
      if (!lead) {
        next(NotFoundError("LEAD_NOT_FOUND", "Lead record not found."));
        return;
      }

      const task = lead.tasks.find((t) => String(t._id) === String(req.params.taskId));
      if (!task) {
        next(NotFoundError("LEAD_TASK_NOT_FOUND", "Lead follow-up task not found."));
        return;
      }

      if (body.title) task.title = body.title;
      if (body.dueAt) {
        const parsedDue = new Date(body.dueAt);
        if (Number.isNaN(parsedDue.getTime())) {
          next(BadRequestError("INVALID_TASK_DUE_DATE", "Invalid dueAt timestamp."));
          return;
        }
        task.dueAt = parsedDue;
      }
      if (body.completionNote !== undefined) {
        task.completionNote = body.completionNote;
      }
      if (body.status) {
        task.status = body.status;
        if (body.status === "completed") {
          task.completedAt = new Date();
          lead.lastContactedAt = new Date();
        } else if (body.status === "open") {
          task.completedAt = null;
        }
      }

      await lead.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "LEAD_TASK_UPDATED",
        resourceType: "lead",
        resourceId: lead.leadId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          taskId: String(task._id),
          status: task.status,
          completionNote: task.completionNote ?? null,
        },
      });

      sendSuccess(req, res, { lead, task }, 200);
    } catch (err) {
      next(err);
    }
  }
);
