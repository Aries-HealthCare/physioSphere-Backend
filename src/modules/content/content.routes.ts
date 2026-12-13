import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import {
  CONTENT_STATUSES,
  CONTENT_TYPES,
  ContentItemModel,
} from "../../database/models/contentItem.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ConflictError, ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

function isSafeCtaHref(href: string | null | undefined): boolean {
  if (!href) return true;
  const trimmed = href.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//");
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function toSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ensureContentPermission(req: Request, action: "read" | "write" | "publish"): boolean {
  if (!req.auth || req.auth.accountType !== "admin") return false;
  const perms = req.auth.permissions;
  if (hasPermission(perms, "*")) return true;
  if (action === "read") {
    return (
      hasPermission(perms, "content:read") ||
      hasPermission(perms, "content:write") ||
      hasPermission(perms, "content:publish") ||
      hasPermission(perms, "pathways:publish") ||
      hasPermission(perms, "users:manage")
    );
  }
  if (action === "write") {
    return (
      hasPermission(perms, "content:write") ||
      hasPermission(perms, "content:publish") ||
      hasPermission(perms, "pathways:publish") ||
      hasPermission(perms, "users:manage")
    );
  }
  return (
    hasPermission(perms, "content:publish") ||
    hasPermission(perms, "pathways:publish") ||
    hasPermission(perms, "users:manage")
  );
}

const createContentSchema = z.object({
  contentType: z.enum(CONTENT_TYPES),
  title: z.string().trim().min(3).max(200),
  slug: z.string().trim().min(3).max(140).optional(),
  category: z.string().trim().min(2).max(80).default("General"),
  summary: z.string().trim().min(5).max(600),
  body: z.string().trim().min(5).max(30000),
  badgeText: z.string().trim().max(60).nullable().optional(),
  ctaLabel: z.string().trim().max(80).nullable().optional(),
  ctaHref: z
    .string()
    .trim()
    .max(300)
    .nullable()
    .optional()
    .refine(isSafeCtaHref, "ctaHref must be a relative path (/...) or http(s) URL."),
  seoTitle: z.string().trim().max(160).nullable().optional(),
  seoDescription: z.string().trim().max(320).nullable().optional(),
  targetCountries: z.array(z.string().trim().min(2).max(8)).default([]),
  displayOrder: z.number().int().min(-1000).max(10000).default(0),
  status: z.enum(CONTENT_STATUSES).default("draft"),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
});

const updateContentSchema = createContentSchema.partial();

export const contentRouter = Router();
contentRouter.use(requireAuth);

contentRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!ensureContentPermission(req, "read")) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Content access permissions required."));
      return;
    }

    const filter: Record<string, unknown> = {};
    if (typeof req.query.contentType === "string" && CONTENT_TYPES.includes(req.query.contentType as never)) {
      filter.contentType = req.query.contentType;
    }
    if (typeof req.query.status === "string" && CONTENT_STATUSES.includes(req.query.status as never)) {
      filter.status = req.query.status;
    }
    if (typeof req.query.category === "string" && req.query.category.trim()) {
      filter.category = req.query.category.trim();
    }
    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), "i");
      filter.$or = [{ title: rx }, { summary: rx }, { slug: rx }, { category: rx }];
    }

    const [items, categories, allStatuses] = await Promise.all([
      ContentItemModel.find(filter).sort({ displayOrder: 1, updatedAt: -1 }).limit(200).lean(),
      ContentItemModel.distinct("category"),
      ContentItemModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const statusCounts = Object.fromEntries(allStatuses.map((s) => [s._id, s.count]));
    sendSuccess(
      req,
      res,
      {
        items,
        categories: categories.filter(Boolean).sort(),
        summary: {
          total: (statusCounts.draft ?? 0) + (statusCounts.published ?? 0) + (statusCounts.unpublished ?? 0),
          published: statusCounts.published ?? 0,
          draft: statusCounts.draft ?? 0,
          unpublished: statusCounts.unpublished ?? 0,
        },
      },
      200
    );
  } catch (err) {
    next(err);
  }
});

contentRouter.post(
  "/",
  validate({ body: createContentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createContentSchema>;
      const needsPublish = body.status === "published";
      if (!ensureContentPermission(req, needsPublish ? "publish" : "write")) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to create or publish content."));
        return;
      }

      const baseSlug = toSlug(body.slug || body.title) || `content-${Date.now()}`;
      let slug = baseSlug;
      const existing = await ContentItemModel.findOne({ slug }).select("_id").lean();
      if (existing) {
        if (body.slug) {
          next(ConflictError("CONTENT_SLUG_EXISTS", `Content slug '${slug}' already exists.`));
          return;
        }
        slug = `${baseSlug.slice(0, 100)}-${Date.now().toString(36)}`;
      }

      const item = await ContentItemModel.create({
        contentType: body.contentType,
        title: body.title,
        slug,
        category: body.category,
        summary: body.summary,
        body: body.body,
        badgeText: body.badgeText ?? null,
        ctaLabel: body.ctaLabel ?? null,
        ctaHref: body.ctaHref ?? null,
        seoTitle: body.seoTitle ?? null,
        seoDescription: body.seoDescription ?? null,
        targetCountries: body.targetCountries,
        displayOrder: body.displayOrder,
        status: body.status,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        publishedAt: body.status === "published" ? new Date() : null,
        createdBy: new mongoose.Types.ObjectId(req.auth!.userId),
        updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONTENT_ITEM_CREATED",
        resourceType: "content_item",
        resourceId: item.slug,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          contentType: item.contentType,
          status: item.status,
          category: item.category,
        },
      });

      sendSuccess(req, res, { item }, 201);
    } catch (err) {
      next(err);
    }
  }
);

contentRouter.patch(
  "/:id",
  validate({ body: updateContentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateContentSchema>;
      if (!ensureContentPermission(req, body.status === "published" ? "publish" : "write")) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Permission required to update content."));
        return;
      }

      const updates: Record<string, unknown> = {
        ...body,
        updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
      };
      if (body.slug) {
        updates.slug = toSlug(body.slug);
      }
      if (body.startsAt !== undefined) {
        updates.startsAt = body.startsAt ? new Date(body.startsAt) : null;
      }
      if (body.endsAt !== undefined) {
        updates.endsAt = body.endsAt ? new Date(body.endsAt) : null;
      }
      if (body.status === "published") {
        updates.publishedAt = new Date();
      }

      const item = await ContentItemModel.findByIdAndUpdate(
        req.params.id,
        { $set: updates },
        { new: true }
      ).lean();

      if (!item) {
        next(NotFoundError("CONTENT_NOT_FOUND", "Content item not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONTENT_ITEM_UPDATED",
        resourceType: "content_item",
        resourceId: item.slug,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          updatedFields: Object.keys(body),
          status: item.status,
        },
      });

      sendSuccess(req, res, { item }, 200);
    } catch (err) {
      next(err);
    }
  }
);

contentRouter.post("/:id/publish", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!ensureContentPermission(req, "publish")) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Content publish permission required."));
      return;
    }

    const item = await ContentItemModel.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status: "published",
          publishedAt: new Date(),
          updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
        },
      },
      { new: true }
    ).lean();

    if (!item) {
      next(NotFoundError("CONTENT_NOT_FOUND", "Content item not found."));
      return;
    }

    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "CONTENT_ITEM_PUBLISHED",
      resourceType: "content_item",
      resourceId: item.slug,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { contentType: item.contentType, title: item.title },
    });

    sendSuccess(req, res, { item }, 200);
  } catch (err) {
    next(err);
  }
});

contentRouter.post("/:id/unpublish", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!ensureContentPermission(req, "publish")) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Content publish permission required."));
      return;
    }

    const item = await ContentItemModel.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status: "unpublished",
          updatedBy: new mongoose.Types.ObjectId(req.auth!.userId),
        },
      },
      { new: true }
    ).lean();

    if (!item) {
      next(NotFoundError("CONTENT_NOT_FOUND", "Content item not found."));
      return;
    }

    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "CONTENT_ITEM_UNPUBLISHED",
      resourceType: "content_item",
      resourceId: item.slug,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { contentType: item.contentType, title: item.title },
    });

    sendSuccess(req, res, { item }, 200);
  } catch (err) {
    next(err);
  }
});

contentRouter.delete("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!ensureContentPermission(req, "publish")) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Content management permission required."));
      return;
    }

    const item = await ContentItemModel.findByIdAndDelete(req.params.id).lean();
    if (!item) {
      next(NotFoundError("CONTENT_NOT_FOUND", "Content item not found."));
      return;
    }

    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "CONTENT_ITEM_DELETED",
      resourceType: "content_item",
      resourceId: item.slug,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { contentType: item.contentType, title: item.title },
    });

    sendSuccess(req, res, { deleted: true, slug: item.slug }, 200);
  } catch (err) {
    next(err);
  }
});
