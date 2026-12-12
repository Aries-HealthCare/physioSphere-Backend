import type { NextFunction, Request, Response } from "express";
import { recordAuditLog } from "../database/models/auditLog.model";
import { ForbiddenError, UnauthorizedError } from "../utils/appError";

function logRbacDenial(
  req: Request,
  reasonCode: string,
  requiredPermissions: string[]
): void {
  if (!req.auth) return;
  void recordAuditLog({
    actorUserId: req.auth.userId,
    actorAccountType: req.auth.accountType,
    action: "RBAC_ACCESS_DENIED",
    resourceType: "rbac_guard",
    resourceId: `${req.method} ${req.originalUrl}`,
    requestId: req.requestId,
    ipAddress: req.ip,
    metadata: {
      reasonCode,
      requiredPermissions,
      actorRoleKeys: req.auth.roleKeys,
      method: req.method,
      path: req.originalUrl,
    },
  }).catch(() => {});
}

export function hasPermission(granted: string[], required: string): boolean {
  if (granted.includes("*")) return true;
  if (granted.includes(required)) return true;
  const [resource] = required.split(":");
  if (resource && granted.includes(`${resource}:*`)) {
    return true;
  }
  return false;
}

export function requirePermissions(...requiredPermissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(UnauthorizedError("AUTH_REQUIRED", "Authentication is required."));
      return;
    }
    if (req.auth.accountType !== "admin") {
      logRbacDenial(req, "ADMIN_ACCESS_REQUIRED", requiredPermissions);
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
      return;
    }

    const ok = requiredPermissions.every((perm) =>
      hasPermission(req.auth!.permissions, perm)
    );
    if (!ok) {
      logRbacDenial(req, "INSUFFICIENT_PERMISSIONS", requiredPermissions);
      next(
        ForbiddenError(
          "INSUFFICIENT_PERMISSIONS",
          "You do not have permission to perform this action."
        )
      );
      return;
    }
    next();
  };
}

/**
 * Enforces strict student data isolation:
 * - A student may only access their own Student ID (`req.params[paramName] === req.auth.studentId` or `req.auth.userId`).
 * - An admin must hold the specified permission.
 */
export function requireSelfOrPermission(
  paramName: string,
  adminPermission: string
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(UnauthorizedError("AUTH_REQUIRED", "Authentication is required."));
      return;
    }

    const targetId = req.params[paramName];

    if (req.auth.accountType === "student") {
      if (
        targetId &&
        (targetId === req.auth.studentId ||
          targetId === req.auth.userId ||
          targetId === req.auth.studentProfileId)
      ) {
        next();
        return;
      }
      logRbacDenial(req, "STUDENT_ISOLATION_DENIED", [adminPermission]);
      next(
        ForbiddenError(
          "STUDENT_ISOLATION_DENIED",
          "Students may only access their own records."
        )
      );
      return;
    }

    if (
      req.auth.accountType === "admin" &&
      hasPermission(req.auth.permissions, adminPermission)
    ) {
      next();
      return;
    }

    logRbacDenial(req, "INSUFFICIENT_PERMISSIONS", [adminPermission]);
    next(
      ForbiddenError(
        "INSUFFICIENT_PERMISSIONS",
        "You are not authorized to access this student record."
      )
    );
  };
}
