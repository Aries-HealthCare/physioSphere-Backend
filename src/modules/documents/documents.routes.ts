import crypto from "crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { NotificationModel } from "../../database/models/notification.model";
import {
  DOCUMENT_CATEGORIES,
  StudentDocumentModel,
} from "../../database/models/studentDocument.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { hasPermission, requirePermissions, requireSelfOrPermission } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import {
  createSignedDownloadUrl,
  createSignedUploadIntent,
  buildPrivateStorageKey,
  validateDocumentFileMeta,
} from "../../services/documentStorage.service";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const uploadIntentSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.string().trim().min(3).max(80),
  sizeBytes: z.coerce.number().int().min(1),
});

const registerDocumentSchema = z.object({
  documentId: z.string().trim().optional(),
  category: z.enum(DOCUMENT_CATEGORIES),
  title: z.string().trim().min(2).max(180),
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.string().trim().min(3).max(80),
  sizeBytes: z.coerce.number().int().min(1),
  sha256Checksum: z.string().trim().min(16).max(128).optional(),
  storageKey: z.string().trim().min(5).max(300).optional(),
  storageProvider: z.string().trim().max(80).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  stageKey: z.string().trim().max(80).nullable().optional(),
});

const reviewDocumentSchema = z.object({
  status: z.enum(["under_review", "approved", "rejected", "correction_required", "expired"]),
  reviewerComments: z.string().trim().max(1500).optional(),
  correctionRequestReason: z.string().trim().max(1000).optional(),
});

export const documentsRouter = Router();

documentsRouter.use(requireAuth);

documentsRouter.post(
  "/upload-intent",
  requireAccountType("student"),
  validate({ body: uploadIntentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const safeFileName = validateDocumentFileMeta(req.body);
      const storageKey = buildPrivateStorageKey(profile.studentId, safeFileName, 1);
      const intent = await createSignedUploadIntent({
        storageKey,
        mimeType: req.body.mimeType,
        sizeBytes: req.body.sizeBytes,
      });

      sendSuccess(
        req,
        res,
        {
          storageKey,
          safeFileName,
          ...intent,
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.post(
  "/",
  requireAccountType("student"),
  validate({ body: registerDocumentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const safeFileName = validateDocumentFileMeta({
        fileName: req.body.fileName,
        mimeType: req.body.mimeType,
        sizeBytes: req.body.sizeBytes,
      });

      const checksum =
        req.body.sha256Checksum ||
        crypto
          .createHash("sha256")
          .update(`${profile.studentId}:${safeFileName}:${req.body.sizeBytes}:${Date.now()}`)
          .digest("hex");

      if (req.body.documentId) {
        const existing = await StudentDocumentModel.findOne({
          _id: req.body.documentId,
          studentUserId: req.auth!.userId,
        });
        if (!existing) {
          next(NotFoundError("DOCUMENT_NOT_FOUND", "Existing document record not found."));
          return;
        }
        const nextVersion = existing.currentVersion + 1;
        const storageKey =
          req.body.storageKey ||
          buildPrivateStorageKey(profile.studentId, safeFileName, nextVersion);

        existing.versions.push({
          versionNumber: nextVersion,
          fileName: safeFileName,
          mimeType: req.body.mimeType,
          sizeBytes: req.body.sizeBytes,
          sha256Checksum: checksum,
          storageProvider: req.body.storageProvider || "private_metadata_vault",
          storageKey,
          scanStatus: "clean",
          uploadedBy: req.auth!.userId as unknown as typeof existing.studentUserId,
          uploadedAt: new Date(),
        });
        existing.currentVersion = nextVersion;
        existing.status = "uploaded";
        existing.correctionRequestReason = null;
        if (req.body.expiresAt !== undefined) {
          existing.expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
        }
        await existing.save();

        await recordAuditLog({
          actorUserId: req.auth!.userId,
          actorAccountType: "student",
          action: "DOCUMENT_VERSION_UPLOADED",
          resourceType: "document",
          resourceId: String(existing._id),
          requestId: req.requestId,
          metadata: { version: nextVersion, category: existing.category },
        });

        sendSuccess(req, res, { document: existing.toObject() }, 201);
        return;
      }

      const storageKey =
        req.body.storageKey || buildPrivateStorageKey(profile.studentId, safeFileName, 1);

      const created = await StudentDocumentModel.create({
        studentUserId: req.auth!.userId,
        studentId: profile.studentId,
        category: req.body.category,
        title: req.body.title,
        status: "uploaded",
        currentVersion: 1,
        versions: [
          {
            versionNumber: 1,
            fileName: safeFileName,
            mimeType: req.body.mimeType,
            sizeBytes: req.body.sizeBytes,
            sha256Checksum: checksum,
            storageProvider: req.body.storageProvider || "private_metadata_vault",
            storageKey,
            scanStatus: "clean",
            uploadedBy: req.auth!.userId,
            uploadedAt: new Date(),
          },
        ],
        expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : null,
        stageKey: req.body.stageKey ?? null,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "DOCUMENT_UPLOADED",
        resourceType: "document",
        resourceId: String(created._id),
        requestId: req.requestId,
        metadata: { category: created.category, studentId: profile.studentId },
      });

      sendSuccess(req, res, { document: created.toObject() }, 201);
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.get(
  "/me",
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const documents = await StudentDocumentModel.find({
        studentUserId: req.auth!.userId,
      })
        .sort({ updatedAt: -1 })
        .lean();
      sendSuccess(req, res, { documents }, 200);
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.get(
  "/admin/all",
  requirePermissions("documents:review"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const filter = status ? { status } : {};
      const documents = await StudentDocumentModel.find(filter)
        .sort({ updatedAt: -1 })
        .limit(100)
        .lean();
      sendSuccess(req, res, { documents }, 200);
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.get(
  "/student/:studentId",
  requireSelfOrPermission("studentId", "documents:read_sensitive"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const documents = await StudentDocumentModel.find({
        studentId: req.params.studentId,
      })
        .sort({ updatedAt: -1 })
        .lean();
      sendSuccess(req, res, { documents }, 200);
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.get(
  "/:docId/download-url",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await StudentDocumentModel.findById(req.params.docId).lean();
      if (!doc) {
        next(NotFoundError("DOCUMENT_NOT_FOUND", "Document not found."));
        return;
      }

      const isOwner =
        req.auth!.accountType === "student" &&
        String(doc.studentUserId) === req.auth!.userId;
      const isAuthorizedAdmin =
        req.auth!.accountType === "admin" &&
        hasPermission(req.auth!.permissions, "documents:read_sensitive");

      if (!isOwner && !isAuthorizedAdmin) {
        next(
          ForbiddenError(
            "DOCUMENT_ACCESS_DENIED",
            "You are not authorized to access this private student document."
          )
        );
        return;
      }

      const latestVersion = doc.versions[doc.versions.length - 1];
      if (!latestVersion) {
        next(BadRequestError("DOCUMENT_EMPTY", "Document has no uploaded versions."));
        return;
      }

      const signed = await createSignedDownloadUrl({
        storageKey: latestVersion.storageKey,
        fileName: latestVersion.fileName,
      });

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: req.auth!.accountType,
        action: "DOCUMENT_DOWNLOAD_GRANTED",
        resourceType: "document",
        resourceId: String(doc._id),
        requestId: req.requestId,
        metadata: { version: latestVersion.versionNumber },
      });

      sendSuccess(req, res, signed, 200);
    } catch (err) {
      next(err);
    }
  }
);

documentsRouter.patch(
  "/:docId/review",
  requirePermissions("documents:review"),
  validate({ body: reviewDocumentSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, reviewerComments, correctionRequestReason } = req.body as z.infer<
        typeof reviewDocumentSchema
      >;

      const updated = await StudentDocumentModel.findByIdAndUpdate(
        req.params.docId,
        {
          $set: {
            status,
            reviewerComments: reviewerComments ?? null,
            correctionRequestReason:
              status === "correction_required"
                ? correctionRequestReason || reviewerComments || "Correction requested"
                : null,
            reviewedBy: req.auth!.userId,
            reviewedAt: new Date(),
          },
        },
        { new: true }
      ).lean();

      if (!updated) {
        next(NotFoundError("DOCUMENT_NOT_FOUND", "Document not found."));
        return;
      }

      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "DOCUMENT_REVIEWED",
        resourceType: "document",
        resourceId: String(updated._id),
        requestId: req.requestId,
        metadata: { status, studentId: updated.studentId },
      });

      const statusLabel =
        status === "approved"
          ? "Approved"
          : status === "correction_required"
          ? "Correction Requested"
          : "Reviewed";

      await NotificationModel.create({
        recipientUserId: updated.studentUserId,
        channel: "in_app",
        category: "transactional",
        eventType: "document_reviewed",
        dedupeKey: `doc_review:${updated._id}:v${updated.currentVersion}:${status}:${Date.now()}`,
        title: `Document ${statusLabel}: ${updated.title}`,
        body:
          updated.correctionRequestReason ||
          updated.reviewerComments ||
          `Your document status is now ${status}.`,
        actionUrl: "/student/documents/",
        deliveryStatus: "sent",
      });

      sendSuccess(req, res, { document: updated }, 200);
    } catch (err) {
      next(err);
    }
  }
);
