import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "../utils/tokens";
import { ForbiddenError, UnauthorizedError } from "../utils/appError";
import { UserModel } from "../database/models/user.model";
import { RoleModel } from "../database/models/role.model";
import { StudentProfileModel } from "../database/models/studentProfile.model";
import { AdminProfileModel } from "../database/models/adminProfile.model";

export async function resolvePermissionsForRoles(roleKeys: string[]): Promise<string[]> {
  if (roleKeys.length === 0) return [];
  const roles = await RoleModel.find({ key: { $in: roleKeys } }).lean();
  const permSet = new Set<string>();
  for (const role of roles) {
    for (const p of role.permissions) {
      permSet.add(p);
    }
  }
  return Array.from(permSet);
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next(UnauthorizedError("AUTH_REQUIRED", "Authentication token is required."));
      return;
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      next(UnauthorizedError("AUTH_REQUIRED", "Authentication token is required."));
      return;
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      next(UnauthorizedError("TOKEN_INVALID", "Your session token is invalid or has expired."));
      return;
    }

    const user = await UserModel.findById(decoded.sub).lean();
    if (!user) {
      next(UnauthorizedError("ACCOUNT_NOT_FOUND", "Account no longer exists."));
      return;
    }

    if (user.status === "suspended") {
      next(ForbiddenError("ACCOUNT_SUSPENDED", "Your account has been suspended. Please contact support."));
      return;
    }

    if (!user.emailVerified || user.status === "pending_verification") {
      next(
        ForbiddenError(
          "EMAIL_NOT_VERIFIED",
          "Please verify your email address before accessing protected resources."
        )
      );
      return;
    }

    const resolvedPerms = await resolvePermissionsForRoles(user.roleKeys);
    const isHiddenOwner = Boolean(user.isHiddenOwner);
    const permissions = isHiddenOwner
      ? Array.from(new Set([...resolvedPerms, "*"]))
      : resolvedPerms;
    let studentProfileId: string | undefined;
    let studentId: string | undefined;
    let adminProfileId: string | undefined;

    if (user.accountType === "student") {
      const profile = await StudentProfileModel.findOne({ userId: user._id })
        .select("_id studentId")
        .lean();
      if (profile) {
        studentProfileId = String(profile._id);
        studentId = profile.studentId;
      }
    } else {
      const profile = await AdminProfileModel.findOne({ userId: user._id })
        .select("_id isActive")
        .lean();
      if (profile) {
        if (!profile.isActive) {
          next(ForbiddenError("ADMIN_INACTIVE", "Administrator profile is inactive."));
          return;
        }
        adminProfileId = String(profile._id);
      }
    }

    req.auth = {
      userId: String(user._id),
      email: user.email,
      accountType: user.accountType,
      roleKeys: user.roleKeys,
      permissions,
      studentProfileId,
      studentId,
      adminProfileId,
      isHiddenOwner,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next();
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      next();
      return;
    }
    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      next();
      return;
    }
    const user = await UserModel.findById(decoded.sub).lean();
    if (!user || user.status === "suspended" || !user.emailVerified) {
      next();
      return;
    }
    const resolvedOptPerms = await resolvePermissionsForRoles(user.roleKeys);
    const isHiddenOwner = Boolean(user.isHiddenOwner);
    req.auth = {
      userId: String(user._id),
      email: user.email,
      accountType: user.accountType,
      roleKeys: user.roleKeys,
      permissions: isHiddenOwner
        ? Array.from(new Set([...resolvedOptPerms, "*"]))
        : resolvedOptPerms,
      isHiddenOwner,
    };
    next();
  } catch {
    next();
  }
}

export function requireAccountType(accountType: "student" | "admin") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(UnauthorizedError("AUTH_REQUIRED", "Authentication is required."));
      return;
    }
    if (req.auth.accountType !== accountType) {
      next(
        ForbiddenError(
          "ACCOUNT_TYPE_FORBIDDEN",
          `This resource requires a ${accountType} account.`
        )
      );
      return;
    }
    next();
  };
}
