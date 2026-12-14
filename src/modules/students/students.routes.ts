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
import { STUDENT_GOALS } from "../../constants/personalisation";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { QuestionModel } from "../../database/models/question.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import {
  composeResidentialAddress,
  StudentProfileModel,
} from "../../database/models/studentProfile.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requireSelfOrPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { NotFoundError, ValidationAppError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { generateOpaqueToken } from "../../utils/tokens";
import { instantiateStudentPathway } from "../pathways/pathways.service";
import { getStudentPersonalisedExperience } from "./personalisation.service";
import { getStudentDashboardSummary } from "./studentDashboard.service";

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  age: z.coerce.number().int().min(17).max(100).optional(),
  gender: z.enum(["female", "male", "non_binary", "prefer_not_to_say"]).optional(),
  residentialAddress: z.string().trim().min(5).max(500).optional(),
  addressLine1: z.string().trim().max(200).optional().nullable(),
  streetAddress: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state: z.string().trim().max(100).optional().nullable(),
  pinCode: z.string().trim().max(20).optional().nullable(),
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
  targetState: z.string().trim().max(80).optional().nullable(),
  targetExamDate: z.union([z.coerce.date(), z.null()]).optional(),
  primaryGoal: z.enum(STUDENT_GOALS).optional().nullable(),
  secondaryGoals: z.array(z.enum(STUDENT_GOALS)).max(5).optional(),
  academicProfile: z
    .object({
      qualification: z.string().trim().max(150).nullable().optional(),
      university: z.string().trim().max(200).nullable().optional(),
      college: z.string().trim().max(200).nullable().optional(),
      graduationYear: z.coerce.number().int().min(1970).max(2035).nullable().optional(),
      internshipStatus: z.string().trim().max(120).nullable().optional(),
      experienceYears: z.string().trim().max(80).nullable().optional(),
      registrationNumber: z.string().trim().max(120).nullable().optional(),
      englishTest: z.string().trim().max(80).nullable().optional(),
      englishScore: z.string().trim().max(60).nullable().optional(),
    })
    .optional(),
});

const selectDestinationSchema = z.object({
  targetCountryCode: z.enum(DESTINATION_COUNTRIES),
  targetAuthorityCode: z.enum(UAE_AUTHORITIES).optional().nullable(),
  targetState: z.string().trim().max(80).optional().nullable(),
  primaryGoal: z.enum(STUDENT_GOALS).optional().nullable(),
  secondaryGoals: z.array(z.enum(STUDENT_GOALS)).max(5).optional(),
});

const updateGoalsSchema = z.object({
  primaryGoal: z.enum(STUDENT_GOALS),
  secondaryGoals: z.array(z.enum(STUDENT_GOALS)).max(5).optional(),
  completedRequirements: z.array(z.string().trim().min(1)).optional(),
});

const updateShortlistSchema = z.object({
  countryCodes: z.array(z.enum(DESTINATION_COUNTRIES)).max(6),
});

const toggleBookmarkSchema = z.object({
  questionCode: z.string().trim().min(2).max(60),
  action: z.enum(["add", "remove", "toggle"]).default("toggle"),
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
      const existing = await StudentProfileModel.findOne({
        userId: req.auth!.userId,
      }).lean();
      if (!existing) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const updates = { ...req.body } as Record<string, unknown>;
      const touchesStructured =
        "addressLine1" in updates ||
        "streetAddress" in updates ||
        "city" in updates ||
        "state" in updates ||
        "pinCode" in updates;

      if (touchesStructured) {
        const mergedAddress = composeResidentialAddress({
          addressLine1:
            updates.addressLine1 !== undefined
              ? (updates.addressLine1 as string | null)
              : existing.addressLine1,
          streetAddress:
            updates.streetAddress !== undefined
              ? (updates.streetAddress as string | null)
              : existing.streetAddress,
          city: updates.city !== undefined ? (updates.city as string | null) : existing.city,
          state: updates.state !== undefined ? (updates.state as string | null) : existing.state,
          pinCode:
            updates.pinCode !== undefined
              ? (updates.pinCode as string | null)
              : existing.pinCode,
          fallback:
            typeof updates.residentialAddress === "string"
              ? updates.residentialAddress
              : existing.residentialAddress,
        });
        if (mergedAddress) {
          updates.residentialAddress = mergedAddress;
        }
      }

      const updated = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        { $set: updates },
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

      const latestActiveEntitlement = await EntitlementModel.findOne({
        studentUserId: req.auth!.userId,
        status: "active",
        validUntil: { $gt: new Date() },
      })
        .sort({ validUntil: -1 })
        .select("validUntil")
        .lean();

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
            packageValidityUntil: latestActiveEntitlement?.validUntil ?? null,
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

studentsRouter.get(
  "/me/navigation",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const personalisation = await getStudentPersonalisedExperience(req.auth!.userId);
      sendSuccess(req, res, { personalisation }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.patch(
  "/me/goals",
  requireAccountType("student"),
  validate({ body: updateGoalsSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { primaryGoal, secondaryGoals, completedRequirements } = req.body as z.infer<
        typeof updateGoalsSchema
      >;

      const updates: Record<string, unknown> = {
        primaryGoal,
        ...(secondaryGoals ? { secondaryGoals: Array.from(new Set(secondaryGoals)) } : {}),
        ...(completedRequirements ? { completedRequirements } : {}),
      };

      const profile = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        { $set: updates },
        { new: true }
      ).lean();

      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const personalisation = await getStudentPersonalisedExperience(req.auth!.userId);

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "STUDENT_GOALS_UPDATED",
        resourceType: "student",
        resourceId: profile.studentId,
        requestId: req.requestId,
        metadata: { primaryGoal, secondaryGoals: profile.secondaryGoals },
      });

      sendSuccess(req, res, { profile, personalisation }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.get(
  "/me/dashboard-summary",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const summary = await getStudentDashboardSummary(req.auth!.userId);
      sendSuccess(req, res, { summary }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.patch(
  "/me/shortlist",
  requireAccountType("student"),
  validate({ body: updateShortlistSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { countryCodes } = req.body as z.infer<typeof updateShortlistSchema>;
      const uniqueCodes = Array.from(new Set(countryCodes));
      const updated = await StudentProfileModel.findOneAndUpdate(
        { userId: req.auth!.userId },
        { $set: { shortlistedCountries: uniqueCodes } },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "SHORTLIST_UPDATED",
        resourceType: "student",
        resourceId: updated.studentId,
        requestId: req.requestId,
        metadata: { shortlistedCountries: uniqueCodes },
      });

      sendSuccess(req, res, { shortlistedCountries: updated.shortlistedCountries }, 200);
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.get(
  "/me/bookmarks",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId })
        .select("bookmarkedQuestionCodes studentId")
        .lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const codes = profile.bookmarkedQuestionCodes || [];
      const questions =
        codes.length > 0
          ? await QuestionModel.find({
              questionCode: { $in: codes },
              approvalStatus: "approved",
            })
              .select("questionCode examCategories countryCode subject topic clinicalSystem difficulty questionText options")
              .lean()
          : [];

      sendSuccess(
        req,
        res,
        {
          bookmarkedQuestionCodes: codes,
          questions,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

studentsRouter.post(
  "/me/bookmarks",
  requireAccountType("student"),
  validate({ body: toggleBookmarkSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { questionCode, action } = req.body as z.infer<typeof toggleBookmarkSchema>;
      const normalizedCode = questionCode.toUpperCase();

      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId });
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const current = new Set(profile.bookmarkedQuestionCodes || []);
      let bookmarked: boolean;
      if (action === "add") {
        current.add(normalizedCode);
        bookmarked = true;
      } else if (action === "remove") {
        current.delete(normalizedCode);
        bookmarked = false;
      } else {
        if (current.has(normalizedCode)) {
          current.delete(normalizedCode);
          bookmarked = false;
        } else {
          current.add(normalizedCode);
          bookmarked = true;
        }
      }

      profile.bookmarkedQuestionCodes = Array.from(current);
      await profile.save();

      sendSuccess(
        req,
        res,
        {
          bookmarkedQuestionCodes: profile.bookmarkedQuestionCodes,
          bookmarked,
          questionCode: normalizedCode,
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
      const { targetCountryCode, targetAuthorityCode, targetState, primaryGoal, secondaryGoals } =
        req.body as z.infer<typeof selectDestinationSchema>;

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
            targetState: targetCountryCode === "US" ? targetState || null : null,
            ...(primaryGoal ? { primaryGoal } : {}),
            ...(secondaryGoals ? { secondaryGoals } : {}),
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
