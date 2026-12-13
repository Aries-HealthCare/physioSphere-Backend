import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { STAGE_CATEGORIES } from "../../database/models/pathwayTemplate.model";
import { STAGE_STATUSES } from "../../database/models/studentPathway.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import * as pathwaysService from "./pathways.service";

const stageDefSchema = z.object({
  stageKey: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(160),
  order: z.coerce.number().int().min(1),
  description: z.string().trim().min(3).max(1000),
  category: z.enum(STAGE_CATEGORIES),
  isOptional: z.boolean().default(false),
  isConditional: z.boolean().default(false),
  parallelGroup: z.string().nullable().default(null),
  requiredDocuments: z.array(z.string()).default([]),
  optionalDocuments: z.array(z.string()).default([]),
  servicePriceMinorUnits: z.coerce.number().int().min(0).default(0),
  regulatorFeeDisplay: z.string().default("Official authority fee separate"),
  currency: z.string().default("INR"),
  estimatedDuration: z.string().default("2–4 weeks"),
  assignedDepartment: z.string().default("Licensing"),
  approvalRequired: z.boolean().default(true),
  completionCriteria: z.string().default("Review & verification"),
  studentInstructions: z.string().default(""),
  supportingResources: z
    .array(z.object({ label: z.string(), url: z.string().url() }))
    .default([]),
  position: z.object({
    x: z.coerce.number().default(0),
    y: z.coerce.number().default(0),
  }),
});

const dependencySchema = z.object({
  fromStageKey: z.string().trim().min(1),
  toStageKey: z.string().trim().min(1),
  condition: z.string().optional(),
});

const createTemplateSchema = z.object({
  templateKey: z.string().trim().min(2).max(80),
  countryCode: z.string().trim().min(2).max(5),
  authorityCode: z.string().trim().min(2).max(20),
  name: z.string().trim().min(3).max(180),
  officialReferenceUrl: z.string().url(),
  scopeLimitationNote: z.string().optional().default(""),
  stages: z.array(stageDefSchema).min(1),
  dependencies: z.array(dependencySchema).default([]),
});

const updateTemplateSchema = z.object({
  name: z.string().trim().min(3).max(180).optional(),
  officialReferenceUrl: z.string().url().optional(),
  scopeLimitationNote: z.string().optional(),
  stages: z.array(stageDefSchema).min(1).optional(),
  dependencies: z.array(dependencySchema).optional(),
});

const addStudentStageSchema = z.object({
  stage: stageDefSchema,
  afterStageKey: z.string().trim().optional(),
  reason: z.string().trim().min(3).max(300),
});

const updateStudentStageSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  evidenceRef: z.string().trim().max(200).optional().nullable(),
  stageStatus: z.enum(STAGE_STATUSES).optional(),
  paymentStatus: z.enum(["not_required", "pending", "paid", "refunded"]).optional(),
  serviceStatus: z.enum(["not_started", "in_progress", "completed"]).optional(),
  regulatoryOutcomeStatus: z
    .enum(["not_applicable", "pending", "approved", "rejected", "appeal"])
    .optional(),
  studentVisibleNotes: z.string().max(2000).optional(),
  confidentialInternalNotes: z.string().max(2000).optional(),
  deadlineAt: z.string().datetime().nullable().optional(),
  internalCompetencyScore: z.coerce.number().min(0).max(100).nullable().optional(),
});

export const pathwaysRouter = Router();

pathwaysRouter.get("/templates", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeAll =
      req.query.all === "true" &&
      Boolean(req.auth && hasPermission(req.auth.permissions, "pathways:read"));
    const templates = await pathwaysService.listPathwayTemplates(includeAll);
    sendSuccess(req, res, { templates }, 200);
  } catch (err) {
    next(err);
  }
});

pathwaysRouter.get(
  "/admin/templates",
  requireAuth,
  requirePermissions("pathways:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const templates = await pathwaysService.listPathwayTemplates(true);
      sendSuccess(req, res, { templates }, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.post(
  "/templates",
  requireAuth,
  requirePermissions("pathways:write"),
  validate({ body: createTemplateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const template = await pathwaysService.createPathwayTemplate(req.body);
      sendSuccess(req, res, { template }, 201);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.patch(
  "/templates/:id",
  requireAuth,
  requirePermissions("pathways:write"),
  validate({ body: updateTemplateSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await pathwaysService.updatePathwayTemplate(
        String(req.params.id),
        req.body
      );
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.post(
  "/templates/:id/publish",
  requireAuth,
  requirePermissions("pathways:publish"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const template = await pathwaysService.publishPathwayTemplate(
        String(req.params.id)
      );
      sendSuccess(req, res, { template }, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.post(
  "/templates/:id/archive",
  requireAuth,
  requirePermissions("pathways:publish"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const template = await pathwaysService.archivePathwayTemplate(
        String(req.params.id)
      );
      sendSuccess(req, res, { template }, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await pathwaysService.getStudentActivePathway(req.auth!.userId);
      if (!result) {
        next(
          NotFoundError(
            "PATHWAY_NOT_ASSIGNED",
            "No licensing pathway is active yet. Select your target destination first."
          )
        );
        return;
      }
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.get(
  "/me/all",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await pathwaysService.listStudentIsolatedPathways(req.auth!.userId);
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

const additionalPathwaySchema = z.object({
  countryCode: z.string().trim().min(2).max(5),
  authorityCode: z.string().trim().min(2).max(20),
  sourceEntitlementId: z.string().trim().min(10),
  reason: z.string().trim().min(3).max(300),
});

pathwaysRouter.post(
  "/admin/students/:studentUserId/additional",
  requireAuth,
  requirePermissions("pathways:write"),
  validate({ body: additionalPathwaySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pathway = await pathwaysService.activateAdditionalPaidPathway({
        studentUserId: String(req.params.studentUserId),
        countryCode: req.body.countryCode,
        authorityCode: req.body.authorityCode,
        sourceEntitlementId: req.body.sourceEntitlementId,
        actorUserId: req.auth!.userId,
        reason: req.body.reason,
      });
      sendSuccess(req, res, { pathway }, 201);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.get(
  "/admin/student-pathways",
  requireAuth,
  requirePermissions("pathways:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await pathwaysService.listAdminStudentPathways({
        countryCode: typeof req.query.countryCode === "string" ? req.query.countryCode : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        overdueOnly: req.query.overdueOnly === "true",
        search: typeof req.query.search === "string" ? req.query.search : undefined,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.get(
  "/students/:studentId",
  requireAuth,
  requirePermissions("pathways:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await pathwaysService.getStudentPathwayForAdmin(
        String(req.params.studentId)
      );
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.post(
  "/students/:studentId/stages",
  requireAuth,
  requirePermissions("pathways:write"),
  validate({ body: addStudentStageSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pathway = await pathwaysService.addCustomStageToStudentPathway({
        studentId: String(req.params.studentId),
        stage: req.body.stage,
        afterStageKey: req.body.afterStageKey,
        actorUserId: req.auth!.userId,
        reason: req.body.reason,
      });
      sendSuccess(req, res, { pathway }, 201);
    } catch (err) {
      next(err);
    }
  }
);

pathwaysRouter.patch(
  "/students/:studentId/stages/:stageKey",
  requireAuth,
  requirePermissions("pathways:write"),
  validate({ body: updateStudentStageSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reason, evidenceRef, deadlineAt, ...rest } = req.body;
      const pathway = await pathwaysService.updateStudentPathwayStage({
        studentId: String(req.params.studentId),
        stageKey: String(req.params.stageKey),
        actorUserId: req.auth!.userId,
        reason,
        evidenceRef,
        updates: {
          ...rest,
          ...(deadlineAt !== undefined
            ? { deadlineAt: deadlineAt ? new Date(deadlineAt) : null }
            : {}),
        },
      });
      sendSuccess(req, res, { pathway }, 200);
    } catch (err) {
      next(err);
    }
  }
);
