import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { ImportBatchModel } from "../../database/models/importBatch.model";
import { requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { sendSuccess } from "../../utils/response";
import {
  importExcelCatalogueWorkbook,
  importXmlMockTestDirectory,
  rollbackImportBatch,
} from "./mockTestAndCatalogueImporter.service";

export const importsRouter = Router();

importsRouter.get(
  "/batches",
  requireAuth,
  requirePermissions("questions:read"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const batches = await ImportBatchModel.find()
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();
      sendSuccess(_req, res, { batches }, 200);
    } catch (err) {
      next(err);
    }
  }
);

const xmlBatchSchema = z
  .object({
    dryRun: z.boolean().default(false),
    publishExams: z.boolean().default(true),
  })
  .default({ dryRun: false, publishExams: true });

importsRouter.post(
  "/xml-batch",
  requireAuth,
  requirePermissions("questions:write"),
  validate({ body: xmlBatchSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { dryRun, publishExams } = (req.body || {}) as z.infer<typeof xmlBatchSchema>;
      const defaultDir = path.resolve(process.cwd(), "imports/mock-tests-xml");
      const batch = await importXmlMockTestDirectory({
        directoryPath: defaultDir,
        triggeredByUserId: req.auth!.userId,
        dryRun: Boolean(dryRun),
        publishExams: publishExams !== false,
      });
      sendSuccess(req, res, { batch }, dryRun ? 200 : 201);
    } catch (err) {
      next(err);
    }
  }
);

importsRouter.post(
  "/batches/:batchCode/rollback",
  requireAuth,
  requirePermissions("questions:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await rollbackImportBatch({
        batchCode: String(req.params.batchCode || ""),
        actorUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { rollback: result }, 200);
    } catch (err) {
      next(err);
    }
  }
);

const excelBodySchema = z.object({
  filePath: z.string().trim().min(3).max(400),
});

importsRouter.post(
  "/excel-catalogue",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: excelBodySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof excelBodySchema>;
      const batch = await importExcelCatalogueWorkbook({
        filePath: body.filePath,
        triggeredByUserId: req.auth!.userId,
      });
      sendSuccess(req, res, { batch }, 201);
    } catch (err) {
      next(err);
    }
  }
);
