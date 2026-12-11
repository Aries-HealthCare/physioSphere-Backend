import type { Request } from "express";
import mongoose from "mongoose";
import { AdminProfileModel } from "../database/models/adminProfile.model";
import { MentorAssignmentModel } from "../database/models/mentorAssignment.model";
import { StudentProfileModel } from "../database/models/studentProfile.model";
import { hasPermission } from "../middleware/rbac";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "./appError";

export async function resolveStudentByIdOrUserId(identifier: string) {
  const isObjectId = mongoose.Types.ObjectId.isValid(identifier);
  const profile = isObjectId
    ? await StudentProfileModel.findOne({ userId: new mongoose.Types.ObjectId(identifier) }).lean()
    : await StudentProfileModel.findOne({ studentId: identifier }).lean();

  if (!profile) {
    throw NotFoundError("STUDENT_NOT_FOUND", "Student profile not found.");
  }
  return profile;
}

/**
 * Verifies that an admin/staff caller may access a specific student's record.
 * - Rejects students immediately (403).
 * - Full-scope roles (`*`, `students:read`) pass directly.
 * - Scoped roles (`students:read_assigned`) must hold an active `MentorAssignment`.
 */
export async function assertStaffCanAccessStudent(
  req: Request,
  studentUserId: string | mongoose.Types.ObjectId,
  options?: { allowFinanceReadOnly?: boolean }
): Promise<void> {
  if (!req.auth) {
    throw UnauthorizedError("AUTH_REQUIRED", "Authentication is required.");
  }
  if (req.auth.accountType !== "admin") {
    throw ForbiddenError("ADMIN_ACCESS_REQUIRED", "Administrator or mentor access is required.");
  }

  const perms = req.auth.permissions;
  if (hasPermission(perms, "*") || hasPermission(perms, "students:read")) {
    return;
  }

  if (options?.allowFinanceReadOnly && hasPermission(perms, "finance:read")) {
    return;
  }

  if (hasPermission(perms, "students:read_assigned")) {
    const assignment = await MentorAssignmentModel.findOne({
      studentUserId: new mongoose.Types.ObjectId(String(studentUserId)),
      mentorUserId: new mongoose.Types.ObjectId(req.auth.userId),
      status: "active",
    }).lean();

    if (!assignment) {
      throw ForbiddenError(
        "MENTOR_ASSIGNMENT_REQUIRED",
        "Mentors may only access students assigned to them."
      );
    }
    return;
  }

  throw ForbiddenError(
    "INSUFFICIENT_PERMISSIONS",
    "You do not have permission to access this student record."
  );
}

export async function getStaffDisplayName(userId: string): Promise<string> {
  const profile = await AdminProfileModel.findOne({
    userId: new mongoose.Types.ObjectId(userId),
  })
    .select("fullName")
    .lean();
  return profile?.fullName || "PhysioSphere Specialist";
}
