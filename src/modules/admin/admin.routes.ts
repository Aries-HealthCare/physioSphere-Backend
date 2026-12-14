import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { ALL_AUTHORITY_CODES, DESTINATION_COUNTRIES } from "../../constants/destinations";
import { GRANULAR_PERMISSION_CATALOG, PRIMARY_EMPLOYEE_ROLE_KEYS } from "../../constants/roles";
import { AdminProfileModel } from "../../database/models/adminProfile.model";
import { AuditLogModel, recordAuditLog } from "../../database/models/auditLog.model";
import { InterventionTaskModel } from "../../database/models/interventionTask.model";
import { RoleModel } from "../../database/models/role.model";
import { SessionModel } from "../../database/models/session.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { StudentSegmentModel } from "../../database/models/studentSegment.model";
import { UserModel } from "../../database/models/user.model";
import { requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import {
  assertNotLastActiveSuperAdmin,
  authorisedGlobalSearch,
  changeStudentDestinationByAdmin,
  createAdminAccount,
  createCustomRole,
  createStudentByAdmin,
  createTag,
  deleteTagById,
  evaluateSegmentRules,
  executeBulkAction,
  getLiveSystemHealth,
  listInterventions,
  listTagsWithCounts,
  previewBulkAction,
  resendStudentVerificationByAdmin,
  scanAndCreateInterventions,
  updateAdminEmployeeProfile,
  updateAdminUserRoles,
  updateRolePermissions,
  updateStudentByAdmin,
  updateStudentVerificationsByAdmin,
} from "./adminCrm.service";
import { getEmployeeWorkspacePayload } from "./workspace.service";

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  accountType: z.enum(["student", "admin"]).optional(),
  status: z.enum(["pending_verification", "active", "suspended"]).optional(),
  roleKey: z.string().trim().min(2).max(60).optional(),
});

const updateUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().min(3).max(300).optional(),
});

const createAdminUserSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(10).max(128),
  fullName: z.string().trim().min(2).max(120),
  employeeCode: z.string().trim().max(40).optional().nullable(),
  username: z.string().trim().max(60).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  department: z.string().trim().min(2).max(80).default("Operations"),
  designation: z.string().trim().min(2).max(80).default("Administrator"),
  roleKeys: z.array(z.string().trim().min(2)).min(1),
  assignedCountryCodes: z.array(z.string().trim().max(10)).optional(),
  assignedStudentUserIds: z.array(z.string().trim()).optional(),
});

const updateAdminProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  employeeCode: z.string().trim().max(40).nullable().optional(),
  username: z.string().trim().max(60).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  department: z.string().trim().min(2).max(80).optional(),
  designation: z.string().trim().min(2).max(80).optional(),
  assignedCountryCodes: z.array(z.string().trim().max(10)).optional(),
  assignedStudentUserIds: z.array(z.string().trim()).optional(),
});

const createCustomRoleSchema = z.object({
  key: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(5).max(300),
  requiresMfa: z.boolean().default(true),
  permissions: z.array(z.string().trim().min(2)).min(1),
});

const updateRolePermissionsSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().min(5).max(300).optional(),
  permissions: z.array(z.string().trim().min(2)).min(1),
});

const updateUserRolesSchema = z.object({
  roleKeys: z.array(z.string().trim().min(2)).min(1),
  reason: z.string().trim().min(3).max(300).optional(),
});

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().trim().optional(),
  resourceType: z.string().trim().optional(),
  actorUserId: z.string().trim().optional(),
  actorAccountType: z.enum(["admin", "student", "system"]).optional(),
  search: z.string().trim().max(120).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

const AUDIT_SECRET_KEY_PATTERN = /(password|secret|token|authorization|hash|private_key|api_key)/i;

function escapeAuditRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeAuditMetadata(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(sanitizeAuditMetadata);
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = AUDIT_SECRET_KEY_PATTERN.test(k) ? "[REDACTED]" : sanitizeAuditMetadata(v);
    }
    return out;
  }
  return val;
}

function sanitizeCsvCell(raw: unknown): string {
  const s = raw === null || raw === undefined ? "" : String(raw);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildAuditFilter(params: z.infer<typeof auditQuerySchema>): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  if (params.action) filter.action = { $regex: escapeAuditRegex(params.action), $options: "i" };
  if (params.resourceType) {
    filter.resourceType = { $regex: escapeAuditRegex(params.resourceType), $options: "i" };
  }
  if (params.actorUserId && mongoose.Types.ObjectId.isValid(params.actorUserId)) {
    filter.actorUserId = new mongoose.Types.ObjectId(params.actorUserId);
  }
  if (params.actorAccountType) {
    filter.actorAccountType = params.actorAccountType;
  }
  if (params.search) {
    const rx = new RegExp(escapeAuditRegex(params.search), "i");
    filter.$or = [{ action: rx }, { resourceType: rx }, { resourceId: rx }];
  }
  if (params.from || params.to) {
    const dateRange: Record<string, Date> = {};
    if (params.from) {
      const d = new Date(params.from);
      if (!Number.isNaN(d.getTime())) dateRange.$gte = d;
    }
    if (params.to) {
      const d = new Date(params.to);
      if (!Number.isNaN(d.getTime())) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(params.to.trim())) {
          d.setUTCHours(23, 59, 59, 999);
        }
        dateRange.$lte = d;
      }
    }
    if (Object.keys(dateRange).length > 0) filter.createdAt = dateRange;
  }
  return filter;
}

const createStudentSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  age: z.coerce.number().int().min(17).max(100),
  gender: z.enum(["female", "male", "non_binary", "prefer_not_to_say"]),
  residentialAddress: z.string().trim().min(3).max(500),
  addressLine1: z.string().trim().max(200).nullable().optional(),
  streetAddress: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  state: z.string().trim().max(100).nullable().optional(),
  pinCode: z.string().trim().max(20).nullable().optional(),
  residentialCountry: z.string().trim().min(2).max(80),
  phoneCountryCode: z.string().trim().min(1).max(10),
  phoneNumber: z.string().trim().min(5).max(25),
  avatarDataUrl: z.string().max(350000).nullable().optional(),
  destinationDecision: z.enum(["decided", "not_decided"]),
  targetCountryCode: z.enum(DESTINATION_COUNTRIES).nullable().optional(),
  targetAuthorityCode: z.enum(ALL_AUTHORITY_CODES).nullable().optional(),
  targetState: z.string().trim().max(80).nullable().optional(),
  academicProfile: z
    .object({
      qualification: z.string().trim().max(120).nullable().optional(),
      university: z.string().trim().max(160).nullable().optional(),
      college: z.string().trim().max(160).nullable().optional(),
      graduationYear: z.coerce.number().int().min(1960).max(2040).nullable().optional(),
      internshipStatus: z.string().trim().max(80).nullable().optional(),
      experienceYears: z.string().trim().max(40).nullable().optional(),
      registrationNumber: z.string().trim().max(80).nullable().optional(),
      englishTest: z.string().trim().max(60).nullable().optional(),
      englishScore: z.string().trim().max(40).nullable().optional(),
    })
    .nullable()
    .optional(),
  assignedMentorId: z.string().trim().nullable().optional(),
  assignedCounsellorId: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim().max(60)).max(20).optional(),
  onboardingNote: z.string().trim().max(2000).optional(),
  sendInviteEmail: z.boolean().optional(),
});

const updateStudentSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  age: z.coerce.number().int().min(17).max(100).optional(),
  gender: z.enum(["female", "male", "non_binary", "prefer_not_to_say"]).optional(),
  residentialAddress: z.string().trim().min(3).max(500).optional(),
  addressLine1: z.string().trim().max(200).nullable().optional(),
  streetAddress: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  state: z.string().trim().max(100).nullable().optional(),
  pinCode: z.string().trim().max(20).nullable().optional(),
  residentialCountry: z.string().trim().min(2).max(80).optional(),
  phoneCountryCode: z.string().trim().min(1).max(10).optional(),
  phoneNumber: z.string().trim().min(5).max(25).optional(),
  targetState: z.string().trim().max(80).nullable().optional(),
  assignedMentorId: z.string().trim().nullable().optional(),
  assignedCounsellorId: z.string().trim().nullable().optional(),
  tags: z.array(z.string().trim().max(60)).max(20).optional(),
  archived: z.boolean().optional(),
  academicProfile: createStudentSchema.shape.academicProfile.optional(),
  reason: z.string().trim().max(300).optional(),
});

const changeDestinationSchema = z.object({
  destinationDecision: z.enum(["decided", "not_decided"]),
  targetCountryCode: z.enum(DESTINATION_COUNTRIES).nullable().optional(),
  targetAuthorityCode: z.enum(ALL_AUTHORITY_CODES).nullable().optional(),
  targetExamCode: z.string().trim().max(40).nullable().optional(),
  targetState: z.string().trim().max(80).nullable().optional(),
  reason: z.string().trim().min(3).max(400),
});

const updateVerificationsSchema = z.object({
  profileVerificationStatus: z
    .enum(["pending", "verified", "correction_required", "rejected"])
    .optional(),
  academicVerificationStatus: z
    .enum(["pending", "verified", "correction_required", "rejected"])
    .optional(),
  registrationVerificationStatus: z
    .enum(["pending", "verified", "correction_required", "rejected"])
    .optional(),
  reason: z.string().trim().min(3).max(400),
});

const bulkPreviewSchema = z.object({
  action: z.enum([
    "assign_mentor",
    "assign_counsellor",
    "add_tags",
    "remove_tags",
    "send_verification_reminder",
    "archive_accounts",
  ]),
  studentUserIds: z.array(z.string().trim()).min(1).max(200),
});

const bulkExecuteSchema = bulkPreviewSchema.extend({
  mentorUserId: z.string().trim().optional(),
  counsellorUserId: z.string().trim().optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  reason: z.string().trim().min(3).max(400),
});

const createTagSchema = z.object({
  name: z.string().trim().min(2).max(60),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/).default("#163D73"),
  description: z.string().trim().max(250).optional(),
});

const segmentRuleSchema = z.object({
  field: z.string().trim().min(2).max(60),
  operator: z.string().trim().min(2).max(30).default("equals"),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

const evaluateSegmentSchema = z.object({
  matchMode: z.enum(["all", "any"]).default("all"),
  rules: z.array(segmentRuleSchema).max(20),
});

const createSegmentSchema = evaluateSegmentSchema.extend({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(300).optional(),
});

const createInterventionSchema = z.object({
  studentUserId: z.string().trim(),
  reason: z.string().trim().min(5).max(500),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  assignedMentorId: z.string().trim().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
  recommendedAction: z.string().trim().min(5).max(500),
});

const updateInterventionSchema = z.object({
  status: z.enum(["open", "in_progress", "resolved", "dismissed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  assignedMentorId: z.string().trim().nullable().optional(),
  followUpNote: z.string().trim().min(2).max(1000).optional(),
});

export const adminRouter = Router();
adminRouter.use(requireAuth);

adminRouter.get("/me/workspace", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator or employee access is required."));
      return;
    }
    const workspace = await getEmployeeWorkspacePayload({
      userId: req.auth!.userId,
      roleKeys: req.auth!.roleKeys,
      permissions: req.auth!.permissions,
    });
    sendSuccess(req, res, workspace, 200);
  } catch (err) {
    next(err);
  }
});

adminRouter.get(
  "/roles",
  requirePermissions("roles:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const roles = await RoleModel.find().sort({ key: 1 }).lean();
      sendSuccess(
        req,
        res,
        {
          roles,
          primaryRoleKeys: [...PRIMARY_EMPLOYEE_ROLE_KEYS],
          permissionCatalog: GRANULAR_PERMISSION_CATALOG,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/roles",
  requirePermissions("roles:manage"),
  validate({ body: createCustomRoleSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createCustomRoleSchema>;
      const role = await createCustomRole({
        actorUserId: req.auth!.userId,
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { role }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/roles/:key",
  requirePermissions("roles:manage"),
  validate({ body: updateRolePermissionsSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateRolePermissionsSchema>;
      const role = await updateRolePermissions({
        actorUserId: req.auth!.userId,
        key: String(req.params.key),
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { role }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/users",
  requirePermissions("users:read"),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, accountType, status, roleKey } = req.query as unknown as z.infer<
        typeof paginationQuerySchema
      >;
      const filter: Record<string, unknown> = {
        isHiddenOwner: { $ne: true },
      };
      if (accountType) filter.accountType = accountType;
      if (status) filter.status = status;
      if (roleKey) filter.roleKeys = roleKey;

      const skip = (page - 1) * limit;
      const [usersRaw, total] = await Promise.all([
        UserModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("email accountType roleKeys emailVerified status mfaEnabled lastLoginAt createdAt")
          .lean(),
        UserModel.countDocuments(filter),
      ]);

      const userIds = usersRaw.map((u) => u._id);
      const adminUserIds = usersRaw
        .filter((u) => u.accountType === "admin")
        .map((u) => u._id);

      const [adminProfiles, activeSessionAgg] = await Promise.all([
        adminUserIds.length > 0
          ? AdminProfileModel.find({ userId: { $in: adminUserIds } })
              .select("userId employeeCode username fullName phone department designation assignedCountryCodes assignedStudentUserIds isActive")
              .lean()
          : [],
        userIds.length > 0
          ? SessionModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
              {
                $match: {
                  userId: { $in: userIds },
                  revokedAt: null,
                  expiresAt: { $gt: new Date() },
                },
              },
              { $group: { _id: "$userId", count: { $sum: 1 } } },
            ])
          : [],
      ]);

      const profileMap = new Map(adminProfiles.map((p) => [String(p.userId), p]));
      const sessionCountMap = new Map(activeSessionAgg.map((s) => [String(s._id), s.count]));

      const users = usersRaw.map((u) => {
        const emp = profileMap.get(String(u._id));
        return {
          ...u,
          employeeProfile: emp
            ? {
                employeeCode: emp.employeeCode ?? null,
                username: emp.username ?? null,
                fullName: emp.fullName,
                phone: emp.phone ?? null,
                department: emp.department,
                designation: emp.designation,
                assignedCountryCodes: emp.assignedCountryCodes ?? [],
                assignedStudentUserIds: (emp.assignedStudentUserIds ?? []).map((id) => String(id)),
                isActive: emp.isActive,
              }
            : null,
          activeSessionCount: sessionCountMap.get(String(u._id)) ?? 0,
        };
      });

      sendSuccess(req, res, { users }, 200, {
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

adminRouter.post(
  "/users",
  requirePermissions("users:manage"),
  validate({ body: createAdminUserSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createAdminUserSchema>;
      const created = await createAdminAccount({
        actorUserId: req.auth!.userId,
        actorRoleKeys: req.auth!.roleKeys,
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { user: created }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:userId/roles",
  requirePermissions("users:manage"),
  validate({ body: updateUserRolesSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateUserRolesSchema>;
      const result = await updateAdminUserRoles({
        actorUserId: req.auth!.userId,
        actorRoleKeys: req.auth!.roleKeys,
        actorIsHiddenOwner: Boolean(req.auth!.isHiddenOwner),
        targetUserId: String(req.params.userId),
        roleKeys: body.roleKeys,
        reason: body.reason,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:userId/profile",
  requirePermissions("users:manage"),
  validate({ body: updateAdminProfileSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateAdminProfileSchema>;
      const profile = await updateAdminEmployeeProfile({
        actorUserId: req.auth!.userId,
        actorIsHiddenOwner: Boolean(req.auth!.isHiddenOwner),
        targetUserId: String(req.params.userId),
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { profile }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:userId/status",
  requirePermissions("users:manage"),
  validate({ body: updateUserStatusSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, reason } = req.body as z.infer<typeof updateUserStatusSchema>;
      const existingUser = await UserModel.findById(req.params.userId).lean();
      if (!existingUser || (existingUser.isHiddenOwner && !req.auth!.isHiddenOwner)) {
        next(NotFoundError("USER_NOT_FOUND", "User account not found."));
        return;
      }

      if (
        existingUser.accountType === "admin" &&
        existingUser.roleKeys.includes("super_admin")
      ) {
        if (!req.auth!.roleKeys.includes("super_admin")) {
          next(
            ForbiddenError(
              "SUPER_ADMIN_REQUIRED",
              "Only Super Admin may modify the status of a Super Admin account."
            )
          );
          return;
        }
        if (status === "suspended") {
          await assertNotLastActiveSuperAdmin(String(existingUser._id));
        }
      }

      const user = await UserModel.findByIdAndUpdate(
        req.params.userId,
        {
          $set: {
            status,
            suspensionReason: status === "suspended" ? reason || "Administrative action" : null,
          },
        },
        { new: true }
      ).lean();

      if (status === "suspended" && user) {
        await SessionModel.updateMany(
          { userId: user._id, revokedAt: null },
          { $set: { revokedAt: new Date(), revokedReason: "account_suspended" } }
        );
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: status === "suspended" ? "USER_SUSPENDED" : "USER_REACTIVATED",
        resourceType: "user",
        resourceId: String(existingUser._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { reason: reason ?? null },
      });

      sendSuccess(
        req,
        res,
        {
          userId: String(existingUser._id),
          status: user?.status ?? status,
          suspensionReason: user?.suspensionReason ?? null,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/users/:userId/revoke-sessions",
  requirePermissions("users:manage"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const target = await UserModel.findById(req.params.userId).lean();
      if (!target || (target.isHiddenOwner && !req.auth!.isHiddenOwner)) {
        next(NotFoundError("USER_NOT_FOUND", "User account not found."));
        return;
      }

      if (
        target.accountType === "admin" &&
        target.roleKeys.includes("super_admin") &&
        !req.auth!.roleKeys.includes("super_admin")
      ) {
        next(
          ForbiddenError(
            "SUPER_ADMIN_REQUIRED",
            "Only Super Admin may revoke sessions for a Super Admin account."
          )
        );
        return;
      }

      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "admin_revoked";

      const result = await SessionModel.updateMany(
        { userId: target._id, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "USER_SESSIONS_REVOKED",
        resourceType: "user",
        resourceId: String(target._id),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          revokedCount: result.modifiedCount,
          reason,
        },
      });

      sendSuccess(
        req,
        res,
        {
          userId: String(target._id),
          revokedCount: result.modifiedCount,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/audit-logs",
  requirePermissions("audit:read"),
  validate({ query: auditQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const query = req.query as unknown as z.infer<typeof auditQuerySchema>;
      const filter = buildAuditFilter(query);
      if (!req.auth!.isHiddenOwner) {
        const hiddenIds = await UserModel.find({ isHiddenOwner: true }).distinct("_id");
        if (hiddenIds.length > 0) {
          filter.$and = [...((filter.$and as unknown[]) || []), { actorUserId: { $nin: hiddenIds } }];
        }
      }

      const skip = (query.page - 1) * query.limit;
      const [rawLogs, total] = await Promise.all([
        AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.limit).lean(),
        AuditLogModel.countDocuments(filter),
      ]);

      const actorIds = Array.from(
        new Set(
          rawLogs
            .map((l) => (l.actorUserId ? String(l.actorUserId) : ""))
            .filter((id) => mongoose.Types.ObjectId.isValid(id))
        )
      ).map((id) => new mongoose.Types.ObjectId(id));

      const users =
        actorIds.length > 0
          ? await UserModel.find({ _id: { $in: actorIds } })
              .select("email accountType")
              .lean()
          : [];
      const userEmailById = Object.fromEntries(users.map((u) => [String(u._id), u.email]));

      const logs = rawLogs.map((l) => ({
        ...l,
        actorEmail: l.actorUserId ? userEmailById[String(l.actorUserId)] || null : null,
        metadata: sanitizeAuditMetadata(l.metadata),
      }));

      sendSuccess(req, res, { logs }, 200, {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/audit-logs/export",
  requirePermissions("audit:read"),
  validate({ query: auditQuerySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const query = req.query as unknown as z.infer<typeof auditQuerySchema>;
      const filter = buildAuditFilter(query);
      if (!req.auth!.isHiddenOwner) {
        const hiddenIds = await UserModel.find({ isHiddenOwner: true }).distinct("_id");
        if (hiddenIds.length > 0) {
          filter.$and = [...((filter.$and as unknown[]) || []), { actorUserId: { $nin: hiddenIds } }];
        }
      }
      const rawLogs = await AuditLogModel.find(filter).sort({ createdAt: -1 }).limit(1000).lean();

      const actorIds = Array.from(
        new Set(
          rawLogs
            .map((l) => (l.actorUserId ? String(l.actorUserId) : ""))
            .filter((id) => mongoose.Types.ObjectId.isValid(id))
        )
      ).map((id) => new mongoose.Types.ObjectId(id));

      const users =
        actorIds.length > 0
          ? await UserModel.find({ _id: { $in: actorIds } }).select("email").lean()
          : [];
      const userEmailById = Object.fromEntries(users.map((u) => [String(u._id), u.email]));

      const headers = [
        "Timestamp (UTC)",
        "Action",
        "Resource Type",
        "Resource ID",
        "Actor Type",
        "Actor Email",
        "Request ID",
        "Metadata",
      ];
      const rows = rawLogs.map((l) =>
        [
          new Date(l.createdAt).toISOString(),
          l.action,
          l.resourceType,
          l.resourceId || "",
          l.actorAccountType,
          l.actorUserId ? userEmailById[String(l.actorUserId)] || "" : "system",
          l.requestId || "",
          JSON.stringify(sanitizeAuditMetadata(l.metadata)),
        ]
          .map(sanitizeCsvCell)
          .join(",")
      );

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="physiosphere-audit-logs.csv"');
      res.status(200).send([headers.map(sanitizeCsvCell).join(","), ...rows].join("\n"));
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get("/search", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.auth!.accountType !== "admin") {
      next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access required."));
      return;
    }

    const q = typeof req.query.q === "string" ? req.query.q : "";
    const results = await authorisedGlobalSearch({
      query: q,
      permissions: req.auth!.permissions,
    });
    sendSuccess(req, res, results, 200);
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/system-health", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "audit:read") &&
        !hasPermission(req.auth!.permissions, "users:manage"))
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions to view system health."));
      return;
    }

    const health = await getLiveSystemHealth();
    sendSuccess(req, res, health, 200);
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  "/students",
  requirePermissions("students:write"),
  validate({ body: createStudentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createStudentSchema>;
      const adminProfile = await AdminProfileModel.findOne({
        userId: new mongoose.Types.ObjectId(req.auth!.userId),
      })
        .select("fullName")
        .lean();

      const created = await createStudentByAdmin({
        actorUserId: req.auth!.userId,
        actorName: adminProfile?.fullName ?? req.auth!.email,
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { student: created }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/students/:userId",
  requirePermissions("students:write"),
  validate({ body: updateStudentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reason, ...updates } = req.body as z.infer<typeof updateStudentSchema>;
      const profile = await updateStudentByAdmin({
        actorUserId: req.auth!.userId,
        studentUserId: String(req.params.userId),
        updates,
        reason,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { studentProfile: profile }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/students/:userId/destination",
  requirePermissions("students:write"),
  validate({ body: changeDestinationSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof changeDestinationSchema>;
      const result = await changeStudentDestinationByAdmin({
        actorUserId: req.auth!.userId,
        studentUserId: String(req.params.userId),
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/students/:userId/verifications",
  requirePermissions("documents:review"),
  validate({ body: updateVerificationsSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof updateVerificationsSchema>;
      const updated = await updateStudentVerificationsByAdmin({
        actorUserId: req.auth!.userId,
        studentUserId: String(req.params.userId),
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, updated, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/students/:userId/resend-verification",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.auth!.accountType !== "admin") {
        next(ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator access is required."));
        return;
      }
      const perms = req.auth!.permissions;
      if (
        !hasPermission(perms, "*") &&
        !hasPermission(perms, "students:write") &&
        !hasPermission(perms, "students:read")
      ) {
        next(
          ForbiddenError(
            "INSUFFICIENT_PERMISSIONS",
            "You do not have permission to resend student verification links."
          )
        );
        return;
      }

      const result = await resendStudentVerificationByAdmin({
        actorUserId: req.auth!.userId,
        studentUserId: String(req.params.userId),
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/students/bulk/preview",
  requirePermissions("students:write"),
  validate({ body: bulkPreviewSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof bulkPreviewSchema>;
      const preview = await previewBulkAction(body);
      sendSuccess(req, res, preview, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/students/bulk/execute",
  requirePermissions("students:write"),
  validate({ body: bulkExecuteSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof bulkExecuteSchema>;
      const result = await executeBulkAction({
        actorUserId: req.auth!.userId,
        ...body,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, result, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/tags",
  requirePermissions("students:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tags = await listTagsWithCounts();
      sendSuccess(req, res, { tags }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/tags",
  requirePermissions("students:write"),
  validate({ body: createTagSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createTagSchema>;
      const tag = await createTag({
        actorUserId: req.auth!.userId,
        ...body,
      });
      sendSuccess(req, res, { tag }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.delete(
  "/tags/:tagId",
  requirePermissions("students:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await deleteTagById(String(req.params.tagId));
      sendSuccess(req, res, { deleted: true }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/segments",
  requirePermissions("students:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const segments = await StudentSegmentModel.find().sort({ createdAt: -1 }).lean();
      sendSuccess(req, res, { segments }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/segments",
  requirePermissions("students:write"),
  validate({ body: createSegmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createSegmentSchema>;
      const segment = await StudentSegmentModel.create({
        name: body.name,
        description: body.description ?? "",
        matchMode: body.matchMode,
        rules: body.rules,
        createdBy: new mongoose.Types.ObjectId(req.auth!.userId),
      });
      sendSuccess(req, res, { segment }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.delete(
  "/segments/:segmentId",
  requirePermissions("students:write"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const seg = await StudentSegmentModel.findByIdAndDelete(req.params.segmentId).lean();
      if (!seg) {
        next(NotFoundError("SEGMENT_NOT_FOUND", "Student segment not found."));
        return;
      }
      sendSuccess(req, res, { deleted: true }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/segments/evaluate",
  requirePermissions("students:read"),
  validate({ body: evaluateSegmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof evaluateSegmentSchema>;
      const evaluation = await evaluateSegmentRules(body);
      sendSuccess(req, res, evaluation, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get("/interventions", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "analytics:read") &&
        !hasPermission(req.auth!.permissions, "students:read") &&
        !hasPermission(req.auth!.permissions, "students:read_assigned"))
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions."));
      return;
    }

    const status =
      typeof req.query.status === "string"
        ? (req.query.status as "open" | "in_progress" | "resolved" | "dismissed")
        : undefined;
    const priority =
      typeof req.query.priority === "string"
        ? (req.query.priority as "low" | "medium" | "high" | "urgent")
        : undefined;
    const assignedMentorId =
      typeof req.query.assignedMentorId === "string" ? req.query.assignedMentorId : undefined;

    const tasks = await listInterventions({ status, priority, assignedMentorId });
    sendSuccess(req, res, { interventions: tasks }, 200);
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/interventions/scan", async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (
      req.auth!.accountType !== "admin" ||
      (!hasPermission(req.auth!.permissions, "*") &&
        !hasPermission(req.auth!.permissions, "students:write") &&
        !hasPermission(req.auth!.permissions, "interventions:write") &&
        !hasPermission(req.auth!.permissions, "analytics:read"))
    ) {
      next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions to scan interventions."));
      return;
    }

    const result = await scanAndCreateInterventions();
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  "/interventions",
  validate({ body: createInterventionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions."));
        return;
      }

      const body = req.body as z.infer<typeof createInterventionSchema>;
      const profile = await StudentProfileModel.findOne({
        userId: new mongoose.Types.ObjectId(body.studentUserId),
      }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student profile not found."));
        return;
      }

      const task = await InterventionTaskModel.create({
        studentUserId: profile.userId,
        studentId: profile.studentId,
        studentName: profile.fullName,
        reason: body.reason,
        category: "manual",
        classification: "Additional Preparation Recommended",
        priority: body.priority,
        assignedMentorId: body.assignedMentorId
          ? new mongoose.Types.ObjectId(body.assignedMentorId)
          : profile.assignedMentorId ?? null,
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        recommendedAction: body.recommendedAction,
        status: "open",
      });

      sendSuccess(req, res, { intervention: task }, 201);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/interventions/:id",
  validate({ body: updateInterventionSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (
        req.auth!.accountType !== "admin" ||
        (!hasPermission(req.auth!.permissions, "*") &&
          !hasPermission(req.auth!.permissions, "students:write") &&
          !hasPermission(req.auth!.permissions, "guidance:write"))
      ) {
        next(ForbiddenError("INSUFFICIENT_PERMISSIONS", "Insufficient permissions."));
        return;
      }

      const body = req.body as z.infer<typeof updateInterventionSchema>;
      const task = await InterventionTaskModel.findById(req.params.id);
      if (!task) {
        next(NotFoundError("INTERVENTION_NOT_FOUND", "Intervention task not found."));
        return;
      }

      if (body.status) {
        task.status = body.status;
        if (body.status === "resolved") task.resolvedAt = new Date();
      }
      if (body.priority) task.priority = body.priority;
      if (body.assignedMentorId !== undefined) {
        task.assignedMentorId = body.assignedMentorId
          ? new mongoose.Types.ObjectId(body.assignedMentorId)
          : null;
      }
      if (body.followUpNote) {
        const adminProfile = await AdminProfileModel.findOne({
          userId: new mongoose.Types.ObjectId(req.auth!.userId),
        })
          .select("fullName")
          .lean();
        task.followUps.push({
          authorUserId: new mongoose.Types.ObjectId(req.auth!.userId),
          authorName: adminProfile?.fullName ?? req.auth!.email,
          note: body.followUpNote,
          createdAt: new Date(),
        });
      }

      await task.save();
      sendSuccess(req, res, { intervention: task }, 200);
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/questions/publish",
  requirePermissions("questions:publish"),
  (req: Request, res: Response) => {
    sendSuccess(req, res, { allowed: true }, 200);
  }
);
