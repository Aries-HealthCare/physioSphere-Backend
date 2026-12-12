import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { LEAD_SOURCES, LeadModel, type LeadSource } from "../../database/models/lead.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { apiRateLimiter } from "../../middleware/rateLimiter";
import { validate } from "../../middleware/validate";
import { ConflictError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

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
  status: z.enum(["New", "Contacted", "Converted", "Archived"]).optional(),
  leadSource: z.enum(LEAD_SOURCES).optional(),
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

      const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const lead = await LeadModel.create({
        ...payload,
        leadSource: resolvedLeadSource,
        leadId,
        status: "New",
        fingerprint,
        submittedAt: new Date(),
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
      const { page, limit, status, leadSource } = req.query as unknown as z.infer<
        typeof listLeadsQuerySchema
      >;
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;
      if (leadSource) filter.leadSource = leadSource;
      const skip = (page - 1) * limit;

      const [leads, total, breakdownRows] = await Promise.all([
        LeadModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        LeadModel.countDocuments(filter),
        LeadModel.aggregate<{ _id: LeadSource; count: number }>([
          { $group: { _id: "$leadSource", count: { $sum: 1 } } },
        ]),
      ]);

      const sourceBreakdown: Record<string, number> = {};
      for (const row of breakdownRows) {
        sourceBreakdown[row._id] = row.count;
      }

      sendSuccess(req, res, { leads, sourceBreakdown }, 200, {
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
