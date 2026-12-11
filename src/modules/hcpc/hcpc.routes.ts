import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { recordAuditLog } from "../../database/models/auditLog.model";
import {
  HcpcSopMappingModel,
  type IHcpcSopMapping,
} from "../../database/models/hcpcSopMapping.model";
import { SopStandardModel } from "../../database/models/sopStandard.model";
import { StudentDocumentModel } from "../../database/models/studentDocument.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { requireAccountType, requireAuth } from "../../middleware/auth";
import { requirePermissions } from "../../middleware/rbac";
import { validate } from "../../middleware/validate";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { sendSuccess } from "../../utils/response";

const docReferenceInputSchema = z.object({
  documentId: z.string().trim().min(12),
  pageNumber: z.string().trim().min(1).max(40),
  paragraphRef: z.string().trim().max(80).optional().default(""),
});

const upsertSopEntrySchema = z.object({
  primaryQualificationEvidence: z.string().trim().max(3000).default(""),
  furtherEducationEvidence: z.string().trim().max(3000).default(""),
  professionalExperienceEvidence: z.string().trim().max(3000).default(""),
  documentReferences: z.array(docReferenceInputSchema).default([]),
  learningOutcomes: z.string().trim().max(2000).default(""),
  missingEvidence: z.string().trim().max(1500).default(""),
});

const adminReviewEntrySchema = z.object({
  entryStatus: z.enum(["draft", "submitted", "correction_required", "approved"]),
  reviewerComments: z.string().trim().min(2).max(1500),
});

async function getOrInitStudentSopMapping(
  studentUserId: string,
  studentId: string
): Promise<IHcpcSopMapping> {
  let mapping = await HcpcSopMappingModel.findOne({ studentUserId });
  if (mapping) return mapping;

  const standards = await SopStandardModel.find({ isActive: true })
    .sort({ domainNumber: 1, code: 1 })
    .lean();

  mapping = await HcpcSopMappingModel.create({
    studentUserId,
    studentId,
    version: 1,
    status: "draft",
    entries: standards.map((std) => ({
      standardCode: std.code,
      domainTitle: std.domainTitle,
      standardText: std.standardText,
      primaryQualificationEvidence: "",
      furtherEducationEvidence: "",
      professionalExperienceEvidence: "",
      documentReferences: [],
      learningOutcomes: "",
      missingEvidence: "",
      entryStatus: "draft",
      reviewerComments: null,
    })),
    history: [],
  });

  return mapping;
}

export const hcpcRouter = Router();

hcpcRouter.get("/standards", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const standards = await SopStandardModel.find({ isActive: true })
      .sort({ domainNumber: 1, code: 1 })
      .lean();
    sendSuccess(req, res, { standards }, 200);
  } catch (err) {
    next(err);
  }
});

hcpcRouter.get(
  "/me",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const mapping = await getOrInitStudentSopMapping(req.auth!.userId, profile.studentId);
      sendSuccess(req, res, { mapping: mapping.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

hcpcRouter.put(
  "/me/entries/:standardCode",
  requireAuth,
  requireAccountType("student"),
  validate({ body: upsertSopEntrySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const body = req.body as z.infer<typeof upsertSopEntrySchema>;

      // Grounding safeguard: every referenced document MUST exist and belong to this student
      const resolvedRefs = [];
      for (const ref of body.documentReferences) {
        if (!mongoose.Types.ObjectId.isValid(ref.documentId)) {
          next(
            BadRequestError(
              "UNGROUNDED_DOCUMENT_REFERENCE",
              `Document reference '${ref.documentId}' is not a valid uploaded document.`
            )
          );
          return;
        }
        const doc = await StudentDocumentModel.findOne({
          _id: ref.documentId,
          studentUserId: req.auth!.userId,
        })
          .select("_id title")
          .lean();

        if (!doc) {
          next(
            BadRequestError(
              "UNGROUNDED_DOCUMENT_REFERENCE",
              `Document '${ref.documentId}' was not found in your Document Vault. Evidence mapping must reference genuine uploaded documents.`
            )
          );
          return;
        }

        resolvedRefs.push({
          documentId: doc._id,
          documentTitle: doc.title,
          pageNumber: ref.pageNumber,
          paragraphRef: ref.paragraphRef,
        });
      }

      const mapping = await getOrInitStudentSopMapping(req.auth!.userId, profile.studentId);
      const entry = mapping.entries.find(
        (e) => e.standardCode === req.params.standardCode
      );
      if (!entry) {
        next(
          NotFoundError(
            "SOP_STANDARD_NOT_FOUND",
            `HCPC standard '${req.params.standardCode}' not found.`
          )
        );
        return;
      }

      entry.primaryQualificationEvidence = body.primaryQualificationEvidence;
      entry.furtherEducationEvidence = body.furtherEducationEvidence;
      entry.professionalExperienceEvidence = body.professionalExperienceEvidence;
      entry.documentReferences = resolvedRefs as typeof entry.documentReferences;
      entry.learningOutcomes = body.learningOutcomes;
      entry.missingEvidence = body.missingEvidence;
      if (entry.entryStatus === "correction_required") {
        entry.entryStatus = "draft";
      }

      await mapping.save();
      sendSuccess(req, res, { mapping: mapping.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

hcpcRouter.post(
  "/me/submit",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }

      const mapping = await getOrInitStudentSopMapping(req.auth!.userId, profile.studentId);
      const populatedCount = mapping.entries.filter(
        (e) =>
          e.primaryQualificationEvidence.trim() ||
          e.furtherEducationEvidence.trim() ||
          e.professionalExperienceEvidence.trim()
      ).length;

      if (populatedCount === 0) {
        next(
          BadRequestError(
            "EMPTY_SOP_MAPPING",
            "Please document evidence for at least one HCPC Standard of Proficiency before submitting."
          )
        );
        return;
      }

      mapping.status = "submitted";
      for (const entry of mapping.entries) {
        if (entry.entryStatus === "draft") entry.entryStatus = "submitted";
      }
      mapping.history.push({
        version: mapping.version,
        submittedAt: new Date(),
        summary: `Submitted ${populatedCount} mapped standard(s) for HCPC review.`,
      });
      mapping.version += 1;

      await mapping.save();
      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "student",
        action: "HCPC_SOP_SUBMITTED",
        resourceType: "hcpc_sop_mapping",
        resourceId: profile.studentId,
        requestId: req.requestId,
        metadata: { version: mapping.version - 1, populatedCount },
      });

      sendSuccess(req, res, { mapping: mapping.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);

hcpcRouter.get(
  "/me/export",
  requireAuth,
  requireAccountType("student"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await StudentProfileModel.findOne({ userId: req.auth!.userId }).lean();
      if (!profile) {
        next(NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found."));
        return;
      }
      const mapping = await getOrInitStudentSopMapping(req.auth!.userId, profile.studentId);

      const lines = [
        `# HCPC Standards of Proficiency Evidence Mapping`,
        `Candidate: ${profile.fullName} (${profile.studentId})`,
        `Status: ${mapping.status} | Version: ${mapping.version}`,
        `Generated: ${new Date().toISOString()}`,
        "",
        ...mapping.entries.flatMap((entry) => [
          `## Standard ${entry.standardCode} — ${entry.domainTitle}`,
          `**Standard:** ${entry.standardText}`,
          `**Primary Qualification Evidence:** ${entry.primaryQualificationEvidence || "Not provided"}`,
          `**Further Education Evidence:** ${entry.furtherEducationEvidence || "Not provided"}`,
          `**Professional Experience Evidence:** ${entry.professionalExperienceEvidence || "Not provided"}`,
          `**Learning Outcomes:** ${entry.learningOutcomes || "Not provided"}`,
          `**Document References:** ${
            entry.documentReferences.length > 0
              ? entry.documentReferences
                  .map(
                    (r) =>
                      `${r.documentTitle} (Page ${r.pageNumber}${r.paragraphRef ? `, ${r.paragraphRef}` : ""})`
                  )
                  .join("; ")
              : "None attached"
          }`,
          `**Missing Evidence Notes:** ${entry.missingEvidence || "None"}`,
          "",
        ]),
      ];

      sendSuccess(
        req,
        res,
        {
          fileName: `${profile.studentId}-HCPC-SOP-Mapping-v${mapping.version}.md`,
          markdown: lines.join("\n"),
          mapping: mapping.toObject(),
        },
        200
      );
    } catch (err) {
      next(err);
    }
  }
);

hcpcRouter.get(
  "/admin/list",
  requireAuth,
  requirePermissions("hcpc:review"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mappings = await HcpcSopMappingModel.find()
        .sort({ updatedAt: -1 })
        .limit(100)
        .lean();
      sendSuccess(req, res, { mappings }, 200);
    } catch (err) {
      next(err);
    }
  }
);

hcpcRouter.patch(
  "/admin/:studentId/entries/:standardCode/review",
  requireAuth,
  requirePermissions("hcpc:review"),
  validate({ body: adminReviewEntrySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mapping = await HcpcSopMappingModel.findOne({
        studentId: req.params.studentId,
      });
      if (!mapping) {
        next(NotFoundError("SOP_MAPPING_NOT_FOUND", "HCPC SOP mapping not found for student."));
        return;
      }

      const entry = mapping.entries.find(
        (e) => e.standardCode === req.params.standardCode
      );
      if (!entry) {
        next(NotFoundError("SOP_STANDARD_NOT_FOUND", "Standard entry not found."));
        return;
      }

      entry.entryStatus = req.body.entryStatus;
      entry.reviewerComments = req.body.reviewerComments;

      if (req.body.entryStatus === "correction_required") {
        mapping.status = "correction_required";
      } else if (mapping.entries.every((e) => e.entryStatus === "approved")) {
        mapping.status = "approved";
      } else {
        mapping.status = "under_review";
      }

      await mapping.save();
      await recordAuditLog({
        actorUserId: req.auth!.userId,
        actorAccountType: "admin",
        action: "HCPC_SOP_ENTRY_REVIEWED",
        resourceType: "hcpc_sop_mapping",
        resourceId: `${req.params.studentId}:${req.params.standardCode}`,
        requestId: req.requestId,
        metadata: { entryStatus: req.body.entryStatus },
      });

      sendSuccess(req, res, { mapping: mapping.toObject() }, 200);
    } catch (err) {
      next(err);
    }
  }
);
