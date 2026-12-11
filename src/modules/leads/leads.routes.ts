import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { LeadModel } from "../../database/models/lead.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { apiRateLimiter } from "../../middleware/rateLimiter";
import { validate } from "../../middleware/validate";
import { ConflictError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const DUPLICATE_WINDOW_MS = 30 * 60 * 1000;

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
  sourcePage: z.string().trim().max(200).optional().default("/"),
  landingPage: z.string().trim().max(200).optional().default("/"),
  utmSource: z.string().trim().max(100).optional().default(""),
  utmMedium: z.string().trim().max(100).optional().default(""),
  utmCampaign: z.string().trim().max(100).optional().default(""),
});

const listLeadsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["New", "Contacted", "Converted", "Archived"]).optional(),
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

      const leadId = `PS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const lead = await LeadModel.create({
        ...payload,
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
      const { page, limit, status } = req.query as unknown as z.infer<
        typeof listLeadsQuerySchema
      >;
      const filter = status ? { status } : {};
      const skip = (page - 1) * limit;

      const [leads, total] = await Promise.all([
        LeadModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        LeadModel.countDocuments(filter),
      ]);

      sendSuccess(req, res, { leads }, 200, {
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
