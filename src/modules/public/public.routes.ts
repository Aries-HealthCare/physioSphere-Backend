import { Router, type NextFunction, type Request, type Response } from "express";
import { COUNTRY_TO_DEFAULT_PATHWAY } from "../../constants/destinations";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

export const publicRouter = Router();

/**
 * Opaque Student ID verification endpoint.
 * Strictly returns only public educational membership status and display details.
 * Never exposes email, phone, residential address, age, or private documents.
 */
publicRouter.get(
  "/verify-student-id/:code",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = String(req.params.code || "").trim();
      const profile = await StudentProfileModel.findOne({
        qrVerificationCode: code,
      })
        .select(
          "userId studentId fullName destinationDecision targetCountryCode targetAuthorityCode targetExamCode createdAt"
        )
        .lean();

      if (!profile) {
        next(
          NotFoundError(
            "VERIFICATION_CODE_NOT_FOUND",
            "No active PhysioSphere educational membership matches this verification code."
          )
        );
        return;
      }

      const user = await UserModel.findById(profile.userId)
        .select("emailVerified status")
        .lean();

      if (!user || user.status === "suspended") {
        next(
          NotFoundError(
            "VERIFICATION_CODE_INACTIVE",
            "This PhysioSphere educational membership is inactive or suspended."
          )
        );
        return;
      }

      const countryInfo = profile.targetCountryCode
        ? COUNTRY_TO_DEFAULT_PATHWAY[profile.targetCountryCode]
        : null;

      sendSuccess(
        req,
        res,
        {
          valid: true,
          studentId: profile.studentId,
          displayName: profile.fullName,
          verificationStatus: user.emailVerified ? "Verified Account" : "Pending Verification",
          targetDestination:
            profile.destinationDecision === "decided" && countryInfo
              ? `${countryInfo.countryName}${profile.targetAuthorityCode ? ` (${profile.targetAuthorityCode})` : ""}`
              : "Undecided",
          targetExam: profile.targetExamCode,
          memberSince: profile.createdAt,
          disclaimer:
            "PhysioSphere Educational Membership ID only. This verification confirms account membership with PhysioSphere and is NOT a government identity document or professional physiotherapy licence.",
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);
