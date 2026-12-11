import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env";
import {
  COUNTRY_TO_DEFAULT_PATHWAY,
  DESTINATION_COUNTRIES,
  UAE_AUTHORITIES,
  UAE_AUTHORITY_EXAMS,
  type AuthorityCode,
  type DestinationCountryCode,
} from "../../constants/destinations";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requireSelfOrPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { NotFoundError, ValidationAppError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { generateOpaqueToken } from "../../utils/tokens";
import { instantiateStudentPathway } from "../pathways/pathways.service";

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

const selectDestinationSchema = z.object({
  targetCountryCode: z.enum(DESTINATION_COUNTRIES),
  targetAuthorityCode: z.enum(UAE_AUTHORITIES).optional().nullable(),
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
  "/me/id-card",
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

      const countryInfo = profile.targetCountryCode
        ? COUNTRY_TO_DEFAULT_PATHWAY[profile.targetCountryCode]
        : null;

      sendSuccess(
        req,
        res,
        {
          card: {
            studentId: profile.studentId,
            fullName: profile.fullName,
            avatarDataUrl: profile.avatarDataUrl,
            destinationLabel:
              profile.destinationDecision === "decided" && countryInfo
                ? `${countryInfo.countryName}${profile.targetAuthorityCode ? ` (${profile.targetAuthorityCode})` : ""}`
                : "Destination Undecided",
            targetExamination: profile.targetExamCode || "International Pathway",
            memberSince: profile.createdAt,
            accountVerificationStatus: "Email Verified",
            qrVerificationCode: profile.qrVerificationCode,
            verificationUrl: `${env.FRONTEND_URL.replace(/\/$/, "")}/verify-id/?code=${encodeURIComponent(profile.qrVerificationCode)}`,
            supportEmail: "Physiosphereinc@gmail.com",
            website: "https://www.physiosphere.in",
            disclaimer:
              "Educational Membership Card only. Not a professional licence, regulatory registration, or government-issued identity document.",
          },
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.post(
  "/me/id-card/rotate-qr",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const nextCode = `PSV-${generateOpaqueToken(12).toUpperCase()}`;
      const updated = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        { $set: { qrVerificationCode: nextCode } },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "STUDENT_QR_ROTATED",
        resourceType: "student",
        resourceId: updated.studentId,
        requestId: req.requestId,
      });

      sendSuccess(
        req,
        res,
        {
          qrVerificationCode: nextCode,
          verificationUrl: `${env.FRONTEND_URL.replace(/\/$/, "")}/verify-id/?code=${encodeURIComponent(nextCode)}`,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.post(
  "/me/destination",
  requireAccountType("student"),
  validate({ body: selectDestinationSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { targetCountryCode, targetAuthorityCode } = req.body as z.infer<
        typeof selectDestinationSchema
      >;

      if (targetCountryCode === "AE" && !targetAuthorityCode) {
        next(
          ValidationAppError(
            "Please select DHA, DOH, or MOHAP for United Arab Emirates.",
            { targetAuthorityCode: ["UAE authority is required"] }
          )
        );
        return;
      }

      let resolvedAuthority: AuthorityCode;
      let resolvedExam: string | null;

      if (targetCountryCode === "AE") {
        resolvedAuthority = targetAuthorityCode!;
        resolvedExam = UAE_AUTHORITY_EXAMS[targetAuthorityCode!];
      } else {
        const mapping =
          COUNTRY_TO_DEFAULT_PATHWAY[targetCountryCode as DestinationCountryCode];
        resolvedAuthority = mapping.authorityCode!;
        resolvedExam = mapping.examCode;
      }

      const profile = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        {
          $set: {
            destinationDecision: "decided",
            targetCountryCode,
            targetAuthorityCode: resolvedAuthority,
            targetExamCode: resolvedExam,
          },
        },
        { new: true }
      ).lean();

      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const pathway = await instantiateStudentPathway({
        studentUserId: req.auth!.userId,
        studentId: profile.studentId,
        countryCode: targetCountryCode,
        authorityCode: resolvedAuthority,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "DESTINATION_SELECTED",
        resourceType: "student",
        resourceId: profile.studentId,
        requestId: req.requestId,
        metadata: { targetCountryCode, resolvedAuthority },
      });

      sendSuccess(req, res, { profile, pathway }, 200);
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
      const documents = await StudentDocumentModel.find({
        studentId: profile.studentId,
      })
        .sort({ updatedAt: -1 })
        .lean();

      sendSuccess(
        req,
        res,
        {
          studentId: profile.studentId,
          documents,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
