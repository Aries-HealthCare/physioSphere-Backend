import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { assertStaffCanAccessStudent } from "../../utils/studentAccess";
import {
  getAdminOverviewKpis,
  getCrmStudentList,
  getRevenueCommandCentreData,
  getStudent360CrmProfile,
} from "./dashboard.service";

const monthQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

const scenarioCalculatorSchema = z.object({
  targetInr: z.number().positive().max(1_000_000_000).optional(),
  scenarios: z
    .array(
      z.object({
        label: z.string().trim().min(2).max(120),
        unitPriceInr: z.number().min(0).max(5_000_000),
        monthlyVolume: z.number().int().min(0).max(100_000),
      })
    )
    .min(1)
    .max(25),
});

const updateTargetSchema = z.object({
  monthlyTargetInr: z.number().min(10_000).max(1_000_000_000),
});

const crmSearchSchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get("/overview", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
      return;
    }

    const perms = req.auth!.permissions;
    if (
      !hasPermission(perms, "*") &&
      !hasPermission(perms, "analytics:read") &&
      !hasPermission(perms, "analytics:revenue") &&
      !hasPermission(perms, "students:read") &&
      !hasPermission(perms, "finance:read")
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions for overview dashboard."));
      return;
    }

    const overview = await getAdminOverviewKpis(perms);
    sendSuccess(req, res, overview, 200);
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get(
  "/revenue-command-centre",
  validate({ query: monthQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
        return;
      }
      if (
        !hasPermission(req.auth!.permissions, "analytics:revenue") &&
        !hasPermission(req.auth!.permissions, "finance:read")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Revenue analytics permission is required."
          )
        );
        return;
      }

      const { month } = req.query as { month?: string };
      const data = await getRevenueCommandCentreData(month);
      sendSuccess(req, res, data, 200);
    } catch (err) {
      next(err);
    }
  }
);

dashboardRouter.post(
  "/revenue-command-centre/scenario",
  validate({ body: scenarioCalculatorSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
        return;
      }
      if (
        !hasPermission(req.auth!.permissions, "analytics:revenue") &&
        !hasPermission(req.auth!.permissions, "finance:read")
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Finance or revenue permission required."));
        return;
      }

      const body = req.body as z.infer<typeof scenarioCalculatorSchema>;
      const targetSetting = await SystemSettingModel.findOne({
        key: "monthly_revenue_target_inr_minor",
      }).lean();
      const configuredTargetInr =
        typeof targetSetting?.value === "number" ? targetSetting.value / 100 : 1_000_000;
      const targetInr = body.targetInr ?? configuredTargetInr;

      const lineProjections = body.scenarios.map((s) => ({
        label: s.label,
        unitPriceInr: s.unitPriceInr,
        monthlyVolume: s.monthlyVolume,
        projectedGrossInr: Math.round(s.unitPriceInr * s.monthlyVolume),
      }));

      const totalProjectedGrossInr = lineProjections.reduce(
        (sum, l) => sum + l.projectedGrossInr,
        0
      );
      const totalUnits = lineProjections.reduce((sum, l) => sum + l.monthlyVolume, 0);

      sendSuccess(
        req,
        res,
        {
          isProjection: true,
          disclaimer:
            "Projected scenario only — never counted as collected revenue in financial records.",
          targetInr,
          totalProjectedGrossInr,
          varianceFromTargetInr: totalProjectedGrossInr - targetInr,
          projectedAchievementPercent:
            targetInr > 0 ? Math.round((totalProjectedGrossInr / targetInr) * 1000) / 10 : 0,
          projectedDailyVelocityInr: Math.round(totalProjectedGrossInr / 30),
          totalProjectedUnits: totalUnits,
          lineProjections,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

dashboardRouter.patch(
  "/revenue-command-centre/target",
  validate({ body: updateTargetSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        !req.auth!.roleKeys.includes("super_admin")
      ) {
        next(
          ForbiddenError(
            "SUPER_ADMIN_REQUIRED",
            "Only Super Admin can modify the monthly revenue target."
          )
        );
        return;
      }

      const { monthlyTargetInr } = req.body as z.infer<typeof updateTargetSchema>;
      const minorUnits = Math.round(monthlyTargetInr * 100);

      await SystemSettingModel.findOneAndUpdate(
        { key: "monthly_revenue_target_inr_minor" },
        {
          $set: {
            value: minorUnits,
            description: "Monthly gross revenue target in INR minor currency units (paise).",
            updatedBy: req.auth!.userId,
          },
        },
        { upsert: true, new: true }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "REVENUE_TARGET_UPDATED",
        resourceType: "system_setting",
        resourceId: "monthly_revenue_target_inr_minor",
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { monthlyTargetInr, minorUnits },
      });

      sendSuccess(
        req,
        res,
        { monthlyTargetInr, monthlyTargetInrMinorUnits: minorUnits },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

dashboardRouter.get(
  "/crm/students",
  validate({ query: crmSearchSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator or mentor access required."));
        return;
      }
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "*") &&
        !hasPermission(perms, "students:read") &&
        !hasPermission(perms, "students:read_assigned") &&
        !hasPermission(perms, "finance:read")
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions to browse CRM."));
        return;
      }

      const { search, page, limit } = req.query as unknown as z.infer<typeof crmSearchSchema>;
      const { students, total } = await getCrmStudentList({
        callerUserId: req.auth!.userId,
        permissions: perms,
        search,
        page,
        limit,
      });

      sendSuccess(req, res, { students }, 200, {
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

dashboardRouter.get(
  "/crm/students/:studentUserId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const studentUserId = String(req.params.studentUserId);
      await assertStaffCanAccessStudent(req, studentUserId, {
        allowFinanceReadOnly: true,
      });
      const profile360 = await getStudent360CrmProfile({
        studentUserId,
        callerUserId: req.auth!.userId,
        permissions: req.auth!.permissions,
      });
      sendSuccess(req, res, profile360, 200);
    } catch (err) {
      next(err);
    }
  }
);
