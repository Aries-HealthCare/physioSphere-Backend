import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  ALL_AUTHORITY_CODES,
  DESTINATION_COUNTRIES,
} from "../../constants/destinations";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ConsultationRequestModel } from "../../database/models/consultationRequest.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { SystemSettingModel } from "../../database/models/systemSetting.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const CONSULTATION_FEE_KEY = "country_consultation_fee_inr_paise";
const DEFAULT_CONSULTATION_FEE_PAISE = 49900;

const createConsultationSchema = z.object({
  qualifications: z.string().trim().min(2).max(200),
  graduationYear: z.coerce.number().int().min(1970).max(2035),
  university: z.string().trim().min(2).max(200),
  internshipDetails: z.string().trim().min(2).max(500),
  professionalExperience: z.string().trim().min(2).max(500),
  professionalRegistration: z.string().trim().min(2).max(200),
  englishProficiency: z.string().trim().min(2).max(200),
  preferredDestinations: z.array(z.string().trim().min(2)).min(1).max(6),
  budget: z.string().trim().min(2).max(120),
  expectedTimeline: z.string().trim().min(2).max(120),
  careerObjectives: z.string().trim().min(5).max(1000),
});

const scheduleAppointmentSchema = z.object({
  appointmentAt: z.string().datetime(),
});

const adminConfigSchema = z.object({
  feeMinorUnits: z.coerce.number().int().min(0).max(10_000_000),
});

const adminUpdateConsultationSchema = z.object({
  paymentStatus: z.enum(["pending_payment", "paid", "waived"]).optional(),
  status: z
    .enum([
      "awaiting_payment",
      "submitted",
      "assigned",
      "scheduled",
      "completed",
      "destination_confirmed",
    ])
    .optional(),
  assignedCounsellorId: z.string().trim().nullable().optional(),
  counsellorRecommendations: z.string().trim().max(2000).nullable().optional(),
  recommendedCountryCode: z.enum(DESTINATION_COUNTRIES).nullable().optional(),
  recommendedAuthorityCode: z.enum(ALL_AUTHORITY_CODES).nullable().optional(),
});

async function getConsultationFeePaise(): Promise<number> {
  const setting = await SystemSettingModel.findOne({ key: CONSULTATION_FEE_KEY }).lean();
  if (setting && typeof setting.value === "number") {
    return setting.value;
  }
  return DEFAULT_CONSULTATION_FEE_PAISE;
}

export const consultationsRouter = Router();

consultationsRouter.get("/config", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const feeMinorUnits = await getConsultationFeePaise();
    sendSuccess(
      req,
      res,
      {
        feeMinorUnits,
        currency: "INR",
        displayAmount: `₹${(feeMinorUnits / 100).toLocaleString("en-IN")}`,
        disclaimer:
          "Country Selection Guidance provides personalised educational and regulatory pathway analysis. PhysioSphere does not guarantee employment, immigration visas, or regulatory registration approval.",
      },
      200
    );
  } catch (err) {
    next(err);
  }
});

consultationsRouter.patch(
  "/admin/config",
  requireAuth,
  requirePermissions("pricing:write"),
  validate({ body: adminConfigSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { feeMinorUnits } = req.body as z.infer<typeof adminConfigSchema>;
      await SystemSettingModel.updateOne(
        { key: CONSULTATION_FEE_KEY },
        {
          $set: {
            value: feeMinorUnits,
            description: "Country Selection Guidance consultation fee in INR paise",
            updatedBy: req.auth!.userId,
          },
        },
        { upsert: true }
      );

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONSULTATION_FEE_UPDATED",
        resourceType: "system_setting",
        resourceId: CONSULTATION_FEE_KEY,
        requestId: req.requestId,
        metadata: { feeMinorUnits },
      });

      sendSuccess(req, res, { feeMinorUnits, currency: "INR" }, 200);
    } catch (err) {
      next(err);
    }
  }
);

consultationsRouter.post(
  "/",
  requireAuth,
  requireAccountType("student"),
  validate({ body: createConsultationSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const feeMinorUnits = await getConsultationFeePaise();
      const requestId = `CONS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

      const created = await ConsultationRequestModel.create({
        ...req.body,
        requestId,
        studentUserId: req.auth!.userId,
        studentId: profile.studentId,
        feeMinorUnits,
        currency: "INR",
        paymentStatus: feeMinorUnits === 0 ? "waived" : "pending_payment",
        status: feeMinorUnits === 0 ? "submitted" : "awaiting_payment",
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "CONSULTATION_REQUESTED",
        resourceType: "consultation",
        resourceId: created.requestId,
        requestId: req.requestId,
        metadata: { feeMinorUnits },
      });

      sendSuccess(req, res, { consultation: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

consultationsRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const consultations = await ConsultationRequestModel.find({
        studentUserId: req.auth!.userId,
      })
        .sort({ createdAt: -1 })
        .lean();

      sendSuccess(req, res, { consultations }, 200);
    } catch (err) {
      next(err);
    }
  }
);

consultationsRouter.patch(
  "/:requestId/schedule",
  requireAuth,
  requireAccountType("student"),
  validate({ body: scheduleAppointmentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await ConsultationRequestModel.findOne({
        requestId: req.params.requestId,
        studentUserId: req.auth!.userId,
      });

      if (!doc) {
        next(NotFoundError("CONSULTATION_NOT_FOUND", "Consultation request not found."));
        return;
      }

      if (doc.paymentStatus === "pending_payment") {
        next(
          BadRequestError(
            "PAYMENT_REQUIRED",
            "Verified payment is required before booking your consultation appointment."
          )
        );
        return;
      }

      doc.appointmentAt = new Date(req.body.appointmentAt);
      doc.status = "scheduled";
      await doc.save();

      sendSuccess(req, res, { consultation: doc.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

consultationsRouter.get(
  "/admin/list",
  requireAuth,
  requirePermissions("consultations:read"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const consultations = await ConsultationRequestModel.find()
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      sendSuccess(req, res, { consultations }, 200);
    } catch (err) {
      next(err);
    }
  }
);

consultationsRouter.patch(
  "/admin/:requestId",
  requireAuth,
  requirePermissions("consultations:write"),
  validate({ body: adminUpdateConsultationSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await ConsultationRequestModel.findOne({
        requestId: req.params.requestId,
      });
      if (!doc) {
        next(NotFoundError("CONSULTATION_NOT_FOUND", "Consultation request not found."));
        return;
      }

      Object.assign(doc, req.body);
      if (
        (req.body.paymentStatus === "paid" || req.body.paymentStatus === "waived") &&
        doc.status === "awaiting_payment"
      ) {
        doc.status = "submitted";
      }
      await doc.save();

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "CONSULTATION_UPDATED",
        resourceType: "consultation",
        resourceId: doc.requestId,
        requestId: req.requestId,
        metadata: req.body,
      });

      sendSuccess(req, res, { consultation: doc.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
