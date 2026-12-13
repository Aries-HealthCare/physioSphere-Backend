import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  buildGenericTransactionalEmail,
  getEmailDiagnostics,
  sendTransactionalEmail,
} from "../../config/email";
import { env } from "../../config/env";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { BackgroundJobModel } from "../../database/models/backgroundJob.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { processDueJobs } from "../../jobs/jobQueue.service";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const upsertSettingSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean()]),
  description: z.string().trim().min(3).max(300).optional(),
});

const testEmailSchema = z.object({
  to: z.string().trim().email().optional(),
});

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "users:manage") &&
        !hasPermission(req.auth!.permissions, "audit:read"))
    ) {
      next(
        ForbiddenError(
          "INSUFFICIENT_PERMISSIONS",
          "Administrator privileges required to view system settings."
        )
      );
      return;
    }

    const settings = await SystemSettingModel.find().sort({ key: 1 }).lean();
    sendSuccess(req, res, { settings }, 200);
  } catch (err) {
    next(err);
  }
});

settingsRouter.get(
  "/email-status",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "users:manage"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Administrator privileges required to view email diagnostics."
          )
        );
        return;
      }

      sendSuccess(req, res, { email: getEmailDiagnostics() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

settingsRouter.post(
  "/test-email",
  validate({ body: testEmailSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "users:manage"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Administrator privileges required to send diagnostic test emails."
          )
        );
        return;
      }

      const body = req.body as z.infer<typeof testEmailSchema>;
      const to = body.to || req.auth!.email;
      const diagnostics = getEmailDiagnostics();

      if (env.NODE_ENV !== "test" && env.EMAIL_PROVIDER === "console") {
        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "ADMIN_TEST_EMAIL_ATTEMPTED",
          resourceType: "email",
          resourceId: to,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { provider: "console", delivered: false },
        });

        sendSuccess(
          req,
          res,
          {
            delivered: false,
            provider: "console",
            to,
            messageId: null,
            error:
              "EMAIL_PROVIDER is currently 'console' on the backend, so no real email was sent. Configure EMAIL_PROVIDER=smtp and Hostinger SMTP_* environment variables in Render and redeploy.",
            diagnostics,
          },
          200
        );
        return;
      }

      try {
        const result = await sendTransactionalEmail(
          buildGenericTransactionalEmail({
            to,
            subject: "PhysioSphere SMTP Diagnostic Test Email",
            body: "This is a live transactional email test sent from PhysioSphere-Backend. If you received this message, your Hostinger SMTP configuration is active and delivering mail.",
            template: "general_transactional",
          })
        );

        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "ADMIN_TEST_EMAIL_SENT",
          resourceType: "email",
          resourceId: to,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: {
            provider: result.provider,
            messageId: result.messageId ?? null,
          },
        });

        sendSuccess(
          req,
          res,
          {
            delivered: true,
            provider: result.provider,
            to,
            messageId: result.messageId ?? null,
            error: null,
            diagnostics,
          },
          200
        );
      } catch (err) {
        const errCode =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: unknown }).code || "")
            : "";
        const responseCode =
          typeof err === "object" && err !== null && "responseCode" in err
            ? String((err as { responseCode?: unknown }).responseCode || "")
            : "";
        let rawMessage = err instanceof Error ? err.message : String(err);
        if (env.SMTP_PASS) {
          rawMessage = rawMessage.split(env.SMTP_PASS).join("[REDACTED]");
        }
        const safeMessage = [errCode, responseCode, rawMessage]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 500);

        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "admin",
          action: "ADMIN_TEST_EMAIL_FAILED",
          resourceType: "email",
          resourceId: to,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { provider: env.EMAIL_PROVIDER, error: safeMessage },
        });

        sendSuccess(
          req,
          res,
          {
            delivered: false,
            provider: env.EMAIL_PROVIDER,
            to,
            messageId: null,
            error: safeMessage || "SMTP delivery failed.",
            diagnostics,
          },
          200
        );
      }
    } catch (err) {
      next(err);
    }
  }
);

settingsRouter.put(
  "/:key",
  validate({ body: upsertSettingSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin" || !req.auth!.roleKeys.includes("super_admin")) {
        next(
          ForbiddenError(
            "SUPER_ADMIN_REQUIRED",
            "Only Super Admin may modify platform system settings."
          )
        );
        return;
      }

      const settingKey = String(req.params.key);
      const body = req.body as z.infer<typeof upsertSettingSchema>;
      const updated = await SystemSettingModel.findOneAndUpdate(
        { key: settingKey },
        {
          $set: {
            value: body.value,
            description: body.description ?? `Configured setting ${settingKey}`,
            updatedBy: req.auth!.userId,
          },
        },
        { upsert: true, new: true }
      ).lean();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "SYSTEM_SETTING_UPDATED",
        resourceType: "system_setting",
        resourceId: settingKey,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { value: body.value },
      });

      sendSuccess(req, res, { setting: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

settingsRouter.get("/jobs", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "audit:read") &&
        !hasPermission(req.auth!.permissions, "users:manage"))
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions to view jobs."));
      return;
    }

    const [jobs, counts] = await Promise.all([
      BackgroundJobModel.find().sort({ createdAt: -1 }).limit(100).lean(),
      BackgroundJobModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    sendSuccess(
      req,
      res,
      {
        jobs,
        countsByStatus: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      },
      200
    );
  } catch (err) {
    next(err);
  }
});

settingsRouter.post("/jobs/run-now", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "users:manage"))
    ) {
      next(
        ForbiddenError(
          "INSUFFICIENT_PERMISSIONS",
          "Operations Admin or Super Admin required to trigger worker execution."
        )
      );
      return;
    }

    const summary = await processDueJobs(`manual-${req.auth!.userId}`, 30);
    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "BACKGROUND_JOBS_MANUAL_RUN",
      resourceType: "background_job",
      resourceId: null,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: summary,
    });

    sendSuccess(req, res, { summary }, 200);
  } catch (err) {
    next(err);
  }
});

settingsRouter.post(
  "/jobs/:id/retry",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "users:manage"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Operations permission required."));
        return;
      }

      const job = await BackgroundJobModel.findByIdAndUpdate(
        req.params.id,
        {
          $set: {
            status: "pending",
            attempts: 0,
            runAt: new Date(),
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: null,
          },
        },
        { new: true }
      ).lean();

      if (!job) {
        next(NotFoundError("JOB_NOT_FOUND", "Background job not found."));
        return;
      }

      sendSuccess(req, res, { job }, 200);
    } catch (err) {
      next(err);
    }
  }
);
