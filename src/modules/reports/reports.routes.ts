import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { OrderModel } from "../../database/models/order.model";
import { ReadinessAssessmentModel } from "../../database/models/readinessAssessment.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission } from "../../middleware/rbac";
import { ForbiddenError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { getStudentPerformanceAnalytics } from "../analytics/analytics.service";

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
