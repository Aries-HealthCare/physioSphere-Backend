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
  reason: z.string().trim().max(400).optional(),
});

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
      const { page, limit, status, leadSource, priority, assignedToUserId, followUp, q } =
        req.query as unknown as z.infer<typeof listLeadsQuerySchema>;
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;
      if (leadSource) filter.leadSource = leadSource;
      if (priority) filter.priority = priority;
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
      }

      if (body.priority) lead.priority = body.priority;
      if (body.leadSource) lead.leadSource = body.leadSource;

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
