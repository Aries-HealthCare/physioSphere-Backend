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
  getAdminCounters,
  getAdminOverviewKpis,
  getBusinessTargetsConfig,
  getCrmStudentList,
  getRevenueCommandCentreData,
  getRevenueTargetsConfig,
  getStudent360CrmProfile,
  updateBusinessTargetsConfig,
  type OverviewDateRange,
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

const revenueTargetsConfigSchema = z.object({
  monthlyTargetInr: z.number().min(10_000).max(1_000_000_000),
  quarterlyTargetInr: z.number().min(10_000).max(5_000_000_000).optional(),
  annualTargetInr: z.number().min(10_000).max(20_000_000_000).optional(),
  countryTargetsInr: z.record(z.string(), z.number().min(0)).optional(),
  examTargetsInr: z.record(z.string(), z.number().min(0)).optional(),
});

const businessTargetsConfigSchema = z.object({
  monthlyRevenueTargetInr: z.number().min(10_000).max(1_000_000_000),
  weeklyLeadTarget: z.number().int().min(1).max(100_000),
  monthlyRegistrationTarget: z.number().int().min(1).max(100_000),
  dailyRegistrationTargetInitial: z.number().int().min(1).max(50_000).optional(),
  dailyRegistrationTargetGrowth: z.number().int().min(1).max(50_000).optional(),
  dailyRegistrationTargetAdvanced: z.number().int().min(1).max(100_000).optional(),
  activeDailyRegistrationTarget: z.number().int().min(1).max(100_000).optional(),
  monthlyConsultationTarget: z.number().int().min(1).max(100_000),
  monthlyMockExamSalesTarget: z.number().int().min(1).max(100_000),
  monthlyPackageSalesTarget: z.number().int().min(1).max(100_000),
  monthlyOperatingExpensesInr: z.number().min(0).max(1_000_000_000).default(0),
});

const crmSearchSchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tab: z.string().trim().max(40).optional(),
  countryCode: z.string().trim().max(20).optional(),
  authorityCode: z.string().trim().max(20).optional(),
  examCategory: z.string().trim().max(40).optional(),
  verificationStatus: z.string().trim().max(40).optional(),
  tag: z.string().trim().max(80).optional(),
  mentorId: z.string().trim().max(60).optional(),
  sortBy: z.enum(["createdAt", "fullName", "studentId"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get("/admin/counters", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
      return;
    }
    const counters = await getAdminCounters();
    sendSuccess(req, res, counters, 200);
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get("/counters", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
      return;
    }
    const counters = await getAdminCounters();
    sendSuccess(req, res, counters, 200);
  } catch (err) {
    next(err);
  }
});

const overviewHandler = async (req: Request, res: Response, next: NextFunction) => {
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

    const overview = await getAdminOverviewKpis(perms, {
      range:
        typeof req.query.range === "string"
          ? (req.query.range as OverviewDateRange)
          : undefined,
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      countryCode:
        typeof req.query.countryCode === "string" ? req.query.countryCode : undefined,
      residenceCountry:
        typeof req.query.residenceCountry === "string" ? req.query.residenceCountry : undefined,
      authorityCode:
        typeof req.query.authorityCode === "string" ? req.query.authorityCode : undefined,
      examCategory:
        typeof req.query.examCategory === "string" ? req.query.examCategory : undefined,
      leadSource:
        typeof req.query.leadSource === "string" ? req.query.leadSource : undefined,
      currency:
        req.query.currency === "INR" || req.query.currency === "USD" || req.query.currency === "ALL"
          ? req.query.currency
          : undefined,
    });
    sendSuccess(req, res, overview, 200);
  } catch (err) {
    next(err);
  }
};

dashboardRouter.get("/overview", overviewHandler);
dashboardRouter.get("/admin/overview", overviewHandler);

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

dashboardRouter.get("/admin/revenue/targets", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
      return;
    }
    if (
      !hasPermission(req.auth!.permissions, "*") &&
      !hasPermission(req.auth!.permissions, "analytics:revenue") &&
      !hasPermission(req.auth!.permissions, "finance:read")
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Revenue permission required."));
      return;
    }
    const config = await getRevenueTargetsConfig();
    sendSuccess(req, res, config, 200);
  } catch (err) {
    next(err);
  }
});

dashboardRouter.put(
  "/admin/revenue/targets",
  validate({ body: revenueTargetsConfigSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        !req.auth!.roleKeys.includes("super_admin")
      ) {
        next(
          ForbiddenError(
            "SUPER_ADMIN_REQUIRED",
            "Only Super Admin can configure multi-horizon revenue targets."
          )
        );
        return;
      }

      const body = req.body as z.infer<typeof revenueTargetsConfigSchema>;
      const minorUnits = Math.round(body.monthlyTargetInr * 100);
      const targetsConfig = {
        monthlyTargetInr: body.monthlyTargetInr,
        quarterlyTargetInr: body.quarterlyTargetInr ?? body.monthlyTargetInr * 3,
        annualTargetInr: body.annualTargetInr ?? body.monthlyTargetInr * 12,
        countryTargetsInr: body.countryTargetsInr ?? {},
        examTargetsInr: body.examTargetsInr ?? {},
      };

      await Promise.all([
        SystemSettingModel.findOneAndUpdate(
          { key: "monthly_revenue_target_inr_minor" },
          {
            $set: {
              value: minorUnits,
              description: "Monthly gross revenue target in INR minor currency units (paise).",
              updatedBy: req.auth!.userId,
            },
          },
          { upsert: true, new: true }
        ),
        SystemSettingModel.findOneAndUpdate(
          { key: "revenue_targets_config" },
          {
            $set: {
              value: targetsConfig,
              description: "Configured monthly, quarterly, annual, country, and exam revenue targets.",
              updatedBy: req.auth!.userId,
            },
          },
          { upsert: true, new: true }
        ),
      ]);

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "REVENUE_TARGETS_CONFIG_UPDATED",
        resourceType: "system_setting",
        resourceId: "revenue_targets_config",
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: targetsConfig,
      });

      sendSuccess(req, res, targetsConfig, 200);
    } catch (err) {
      next(err);
    }
  }
);

dashboardRouter.get(
  "/business-targets",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
        return;
      }
      if (
        !hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "analytics:revenue") &&
        !hasPermission(req.auth!.permissions, "analytics:read")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Analytics or revenue permission required to view business targets."
          )
        );
        return;
      }
      const config = await getBusinessTargetsConfig();
      sendSuccess(req, res, config, 200);
    } catch (err) {
      next(err);
    }
  }
);

dashboardRouter.put(
  "/business-targets",
  validate({ body: businessTargetsConfigSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
        return;
      }
      if (
        !hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "analytics:revenue") &&
        !hasPermission(req.auth!.permissions, "finance:write")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Revenue or finance write permission required to update business targets."
          )
        );
        return;
      }

      const body = req.body as z.infer<typeof businessTargetsConfigSchema>;
      const saved = await updateBusinessTargetsConfig(req.auth!.userId, body);

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "BUSINESS_TARGETS_UPDATED",
        resourceType: "system_setting",
        resourceId: "business_targets_config",
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { ...saved },
      });

      sendSuccess(req, res, saved, 200);
    } catch (err) {
      next(err);
    }
  }
);

const crmStudentsHandler = async (req: Request, res: Response, next: NextFunction) => {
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

    const q = req.query as unknown as z.infer<typeof crmSearchSchema>;
    const { students, total, kpis } = await getCrmStudentList({
      callerUserId: req.auth!.userId,
      permissions: perms,
      search: q.search,
      page: q.page,
      limit: q.limit,
      tab: q.tab,
      countryCode: q.countryCode,
      authorityCode: q.authorityCode,
      examCategory: q.examCategory,
      verificationStatus: q.verificationStatus,
      tag: q.tag,
      mentorId: q.mentorId,
      sortBy: q.sortBy,
      sortOrder: q.sortOrder,
    });

    sendSuccess(req, res, { students, kpis }, 200, {
      page: q.page,
      limit: q.limit,
      total,
      totalPages: Math.ceil(total / q.limit),
    });
  } catch (err) {
    next(err);
  }
};

dashboardRouter.get("/crm/students", validate({ query: crmSearchSchema }), crmStudentsHandler);
dashboardRouter.get(
  "/admin/crm/students",
  validate({ query: crmSearchSchema }),
  crmStudentsHandler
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
