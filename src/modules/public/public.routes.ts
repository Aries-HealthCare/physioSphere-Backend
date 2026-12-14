import { Router, type NextFunction, type Request, type Response } from "express";
import { COUNTRY_TO_DEFAULT_PATHWAY } from "../../constants/destinations";
import {
  CONTENT_TYPES,
  ContentItemModel,
} from "../../database/models/contentItem.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { z } from "zod";
import { REGISTRATION_FUNNEL_EVENTS } from "../../database/models/registrationFunnelEvent.model";
import { apiRateLimiter } from "../../middleware/rateLimiter";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";
import { capturePublicLead, getPublicFormOptions } from "../leads/leadCapture.service";
import {
  getRegistrationUniverseData,
  recordRegistrationFunnelEvent,
} from "./registrationUniverse.service";

export const publicRouter = Router();

publicRouter.get("/form-options", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const options = await getPublicFormOptions();
    sendSuccess(req, res, options, 200);
  } catch (err) {
    next(err);
  }
});

publicRouter.get(
  "/registration-universe-data",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await getRegistrationUniverseData();
      sendSuccess(req, res, data, 200);
    } catch (err) {
      next(err);
    }
  }
);

const registrationEventSchema = z.object({
  eventName: z.enum(REGISTRATION_FUNNEL_EVENTS),
  sphereKey: z.string().trim().max(64).optional().nullable(),
  originatingPage: z.string().trim().max(200).optional(),
  deviceType: z.enum(["desktop", "tablet", "mobile"]).optional(),
  campaign: z.string().trim().max(120).optional(),
  trafficSource: z.string().trim().max(80).optional(),
  countryContext: z.string().trim().max(40).optional().nullable(),
});

publicRouter.post(
  "/registration-events",
  apiRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      for (const forbidden of [
        "email",
        "normalizedEmail",
        "phone",
        "mobile",
        "mobileNumber",
        "fullName",
        "name",
        "password",
        "address",
      ]) {
        if (forbidden in rawBody) {
          throw BadRequestError(
            "PII_NOT_ALLOWED_IN_ANALYTICS",
            `Telemetry field '${forbidden}' is prohibited.`
          );
        }
      }
      const parsed = registrationEventSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw BadRequestError("INVALID_ANALYTICS_EVENT", "Invalid registration funnel event.");
      }
      const result = await recordRegistrationFunnelEvent({
        rawBody,
        ...parsed.data,
      });
      sendSuccess(req, res, result, 201);
    } catch (err) {
      next(err);
    }
  }
);

publicRouter.post(
  "/leads",
  apiRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const headerKey =
        typeof req.headers["x-idempotency-key"] === "string"
          ? req.headers["x-idempotency-key"]
          : typeof req.body?.idempotencyKey === "string"
            ? req.body.idempotencyKey
            : null;
      const result = await capturePublicLead((req.body ?? {}) as Record<string, unknown>, {
        idempotencyKey: headerKey,
        ipAddress: req.ip,
        requestId: req.requestId,
        requireExplicitConsent: true,
      });
      sendSuccess(
        req,
        res,
        result,
        result.idempotentReplay || result.isRepeatEnquiry ? 200 : 201
      );
    } catch (err) {
      next(err);
    }
  }
);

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

publicRouter.get("/content", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const filter: Record<string, unknown> = {
      status: "published",
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
      ],
    };
    if (
      typeof req.query.contentType === "string" &&
      CONTENT_TYPES.includes(req.query.contentType as never)
    ) {
      filter.contentType = req.query.contentType;
    }
    if (typeof req.query.category === "string" && req.query.category.trim()) {
      filter.category = req.query.category.trim();
    }
    if (typeof req.query.country === "string" && req.query.country.trim()) {
      const code = req.query.country.trim().toUpperCase();
      (filter.$and as Record<string, unknown>[]).push({
        $or: [{ targetCountries: { $size: 0 } }, { targetCountries: code }],
      });
    }

    const items = await ContentItemModel.find(filter)
      .sort({ displayOrder: 1, publishedAt: -1 })
      .limit(100)
      .select(
        "contentType title slug category summary body badgeText ctaLabel ctaHref seoTitle seoDescription targetCountries publishedAt"
      )
      .lean();

    sendSuccess(req, res, { items }, 200);
  } catch (err) {
    next(err);
  }
});
