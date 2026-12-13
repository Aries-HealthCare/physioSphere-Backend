import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { OrderModel } from "../../database/models/order.model";
import { ReadinessAssessmentModel } from "../../database/models/readinessAssessment.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { getStudentPerformanceAnalytics } from "../analytics/analytics.service";
import {
  EXPORT_REPORT_TYPES,
  FINANCE_RESTRICTED_REPORT_TYPES,
  REPORT_PERIODS,
  buildEnterpriseReport,
  buildReportExportRows,
  formatExcelSpreadsheetXml,
  type ExportReportType,
  type ReportPeriod,
} from "./reports.service";

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR) and quotes CSV cells safely.
 */
export function csvEscape(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const enterpriseQuerySchema = z.object({
  period: z.enum(REPORT_PERIODS).default("monthly"),
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().optional(),
});

const exportQuerySchema = z.object({
  reportType: z.enum(EXPORT_REPORT_TYPES).default("executive"),
  format: z.enum(["csv", "excel"]).default("csv"),
  period: z.enum(REPORT_PERIODS).default("monthly"),
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().optional(),
});

reportsRouter.get(
  "/enterprise",
  validate({ query: enterpriseQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const perms = req.auth!.permissions;
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(perms, "*") &&
          !hasPermission(perms, "analytics:read") &&
          !hasPermission(perms, "analytics:revenue") &&
          !hasPermission(perms, "finance:read"))
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Analytics or finance read permission is required for enterprise reports."
          )
        );
        return;
      }

      const includeFinance =
        hasPermission(perms, "*") ||
        hasPermission(perms, "analytics:revenue") ||
        hasPermission(perms, "finance:read");

      const query = req.query as unknown as z.infer<typeof enterpriseQuerySchema>;
      const report = await buildEnterpriseReport({
        period: query.period as ReportPeriod,
        startDate: query.startDate,
        endDate: query.endDate,
        includeFinance,
      });

      sendSuccess(req, res, report, 200);
    } catch (err) {
      next(err);
    }
  }
);

reportsRouter.get(
  "/export",
  validate({ query: exportQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const perms = req.auth!.permissions;
      const query = req.query as unknown as z.infer<typeof exportQuerySchema>;
      const reportType = query.reportType as ExportReportType;
      const isFinanceExport = FINANCE_RESTRICTED_REPORT_TYPES.has(reportType);

      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access required."));
        return;
      }

      if (isFinanceExport) {
        if (
          !hasPermission(perms, "*") &&
          !hasPermission(perms, "finance:export") &&
          !hasPermission(perms, "analytics:revenue")
        ) {
          next(
            ForbiddenError(
              "INSUFFICIENT_PERMISSIONS",
              "Finance export or analytics:revenue permission is required to export financial reports."
            )
          );
          return;
        }
      } else if (
        !hasPermission(perms, "*") &&
        !hasPermission(perms, "analytics:read") &&
        !hasPermission(perms, "students:read")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "Analytics or student read permission is required to export operational reports."
          )
        );
        return;
      }

      const report = await buildEnterpriseReport({
        period: query.period as ReportPeriod,
        startDate: query.startDate,
        endDate: query.endDate,
        includeFinance: isFinanceExport || hasPermission(perms, "*") || hasPermission(perms, "finance:read"),
      });

      const { filenameBase, sheetName, columns, rows } = buildReportExportRows(report, reportType);

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "ENTERPRISE_REPORT_EXPORTED",
        resourceType: "report",
        resourceId: `${reportType}.${query.format}`,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          reportType,
          format: query.format,
          period: query.period,
          rowCount: rows.length,
        },
      });

      if (query.format === "excel") {
        const xml = formatExcelSpreadsheetXml(sheetName, columns, rows);
        res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${filenameBase}.xls"`);
        res.status(200).send(xml);
        return;
      }

      const header = columns.map(csvEscape).join(",");
      const csvLines = rows.map((r) => r.map(csvEscape).join(","));
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filenameBase}.csv"`);
      res.status(200).send([header, ...csvLines].join("\n"));
    } catch (err) {
      next(err);
    }
  }
);

reportsRouter.get("/revenue.csv", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "finance:export") &&
        !hasPermission(req.auth!.permissions, "analytics:revenue"))
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Finance export permission is required."));
      return;
    }

    const orders = await OrderModel.find({
      status: { $in: ["paid", "partially_refunded", "refunded"] },
    })
      .sort({ paidAt: -1 })
      .limit(1000)
      .lean();

    const header = [
      "OrderNumber",
      "StudentID",
      "Currency",
      "SubtotalMinor",
      "DiscountMinor",
      "TaxMinor",
      "TotalMinor",
      "Status",
      "PaidAt",
    ]
      .map(csvEscape)
      .join(",");

    const lines = orders.map((o) =>
      [
        o.orderNumber,
        o.studentId,
        o.currency,
        o.subtotalMinorUnits,
        o.discountMinorUnits,
        o.taxMinorUnits,
        o.totalMinorUnits,
        o.status,
        o.paidAt ? new Date(o.paidAt).toISOString() : "",
      ]
        .map(csvEscape)
        .join(",")
    );

    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "REVENUE_REPORT_EXPORTED",
      resourceType: "report",
      resourceId: "revenue.csv",
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { rowCount: orders.length },
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="physiosphere-revenue.csv"');
    res.status(200).send([header, ...lines].join("\n"));
  } catch (err) {
    next(err);
  }
});

reportsRouter.get("/students.csv", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !(
          hasPermission(req.auth!.permissions, "students:read") &&
          hasPermission(req.auth!.permissions, "audit:read")
        ))
    ) {
      next(
        ForbiddenError(
          "INSUFFICIENT_PERMISSIONS",
          "Exporting student roster requires students:read and audit:read."
        )
      );
      return;
    }

    const profiles = await StudentProfileModel.find()
      .sort({ createdAt: -1 })
      .limit(2000)
      .select(
        "studentId fullName destinationDecision targetCountryCode targetAuthorityCode residentialCountry createdAt"
      )
      .lean();

    const header = [
      "StudentID",
      "FullName",
      "DestinationDecision",
      "TargetCountry",
      "TargetAuthority",
      "ResidentialCountry",
      "RegisteredAt",
    ]
      .map(csvEscape)
      .join(",");

    const lines = profiles.map((p) =>
      [
        p.studentId,
        p.fullName,
        p.destinationDecision,
        p.targetCountryCode || "",
        p.targetAuthorityCode || "",
        p.residentialCountry,
        p.createdAt ? new Date(p.createdAt).toISOString() : "",
      ]
        .map(csvEscape)
        .join(",")
    );

    await recordAuditLog({
      actorUserId: req.auth!.userId,
      actorAccountType: "admin",
      action: "STUDENT_ROSTER_EXPORTED",
      resourceType: "report",
      resourceId: "students.csv",
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { rowCount: profiles.length },
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="physiosphere-students.csv"');
    res.status(200).send([header, ...lines].join("\n"));
  } catch (err) {
    next(err);
  }
});

reportsRouter.get(
  "/student-performance/me",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [analytics, readiness] = await Promise.all([
        getStudentPerformanceAnalytics(req.auth!.userId),
        ReadinessAssessmentModel.find({
          studentUserId: new mongoose.Types.ObjectId(req.auth!.userId),
        }).lean(),
      ]);

      sendSuccess(
        req,
        res,
        {
          generatedAt: new Date().toISOString(),
          studentId: req.auth!.studentId,
          analytics,
          readiness,
          disclaimer:
            "Performance summary generated from recorded PhysioSphere mock assessments only. Does not constitute an official licensing score or pass prediction.",
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
