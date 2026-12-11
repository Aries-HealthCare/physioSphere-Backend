import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requireSelfOrPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  age: z.coerce.number().int().min(17).max(100).optional(),
  gender: z.enum(["female", "male", "non_binary", "prefer_not_to_say"]).optional(),
  residentialAddress: z.string().trim().min(5).max(300).optional(),
  residentialCountry: z.string().trim().min(2).max(80).optional(),
  phoneCountryCode: z.string().trim().regex(/^\+\d{1,4}$/).optional(),
  phoneNumber: z.string().trim().regex(/^[0-9\s-]{6,20}$/).optional(),
  avatarDataUrl: z
    .string()
    .trim()
    .refine(
      (val) =>
        val === "" ||
        /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
      "Invalid image format"
    )
    .optional()
    .nullable(),
  marketingConsent: z.boolean().optional(),
});

export const studentsRouter = Router();

studentsRouter.use(requireAuth);

studentsRouter.get(
  "/me/profile",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({
        userId: req.auth!.userId,
      }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }
      sendSuccess(req, res, { profile }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.patch(
  "/me/profile",
  requireAccountType("student"),
  validate({ body: updateProfileSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        { $set: req.body },
        { new: true }
      ).lean();
      if (!updated) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }
      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "STUDENT_PROFILE_UPDATED",
        resourceType: "student",
        resourceId: updated.studentId,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      sendSuccess(req, res, { profile: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.get(
  "/:studentId",
  requireSelfOrPermission("studentId", "students:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({
        studentId: req.params.studentId,
      }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student record not found."));
        return;
      }
      sendSuccess(req, res, { profile }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.get(
  "/:studentId/documents",
  requireSelfOrPermission("studentId", "documents:read_sensitive"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({
        studentId: req.params.studentId,
      })
        .select("studentId")
        .lean();
      if (!profile) {
        next(NotFoundError("STUDENT_NOT_FOUND", "Student record not found."));
        return;
      }
      sendSuccess(
        req,
        res,
        {
          studentId: profile.studentId,
          documents: [],
          vaultStatus: "ready_for_private_s3_integration",
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
