import type { Types } from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
import {
  PathwayTemplateModel,
  type IPathwayDependency,
  type IPathwayStageDef,
  type IPathwayTemplate,
} from "../../database/models/pathwayTemplate.model";
import {
  StudentPathwayModel,
  type IStudentStageRecord,
  type StageStatus,
} from "../../database/models/studentPathway.model";
import { EntitlementModel } from "../../database/models/entitlement.model";
import { NotificationModel } from "../../database/models/notification.model";
import { StudentProfileModel } from "../../database/models/studentProfile.model";
import { UserModel } from "../../database/models/user.model";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../utils/appError";
import {
  computeSeparateProgress,
  stripConfidentialNotesForStudent,
  validatePathwayDag,
} from "./pathwayDag";

function toStudentStageRecords(stages: IPathwayStageDef[]): IStudentStageRecord[] {
  return stages.map((st, idx) => ({
    stageKey: st.stageKey,
    name: st.name,
    order: st.order,
    description: st.description,
    category: st.category,
    isOptional: st.isOptional,
    isConditional: st.isConditional,
    parallelGroup: st.parallelGroup,
    requiredDocuments: [...st.requiredDocuments],
    optionalDocuments: [...st.optionalDocuments],
    servicePriceMinorUnits: st.servicePriceMinorUnits,
    regulatorFeeDisplay: st.regulatorFeeDisplay,
    currency: st.currency,
    estimatedDuration: st.estimatedDuration,
    assignedDepartment: st.assignedDepartment,
    assignedMentorId: null,
    approvalRequired: st.approvalRequired,
    completionCriteria: st.completionCriteria,
    studentInstructions: st.studentInstructions,
    supportingResources: [...st.supportingResources],
    position: { ...st.position },
    stageStatus: idx === 0 ? "Available" : "Not Started",
    paymentStatus: st.servicePriceMinorUnits > 0 ? "pending" : "not_required",
    serviceStatus: "not_started",
    regulatoryOutcomeStatus:
      st.category === "regulatory_outcome" ? "pending" : "not_applicable",
    studentVisibleNotes: "",
    confidentialInternalNotes: "",
    deadlineAt: null,
    internalCompetencyScore: null,
    changeLog: [],
  }));
}

export async function instantiateStudentPathway(params: {
  studentUserId: string | Types.ObjectId;
  studentId: string;
  countryCode: string;
  authorityCode: string;
}) {
  const template = await PathwayTemplateModel.findOne({
    countryCode: params.countryCode.toUpperCase(),
    authorityCode: params.authorityCode.toUpperCase(),
    status: "published",
  })
    .sort({ version: -1 })
    .lean();

  if (!template) {
    return null;
  }

  // Archive only prior primary pathways for this student; keep isolated additional_paid pathways untouched
  await StudentPathwayModel.updateMany(
    {
      studentUserId: params.studentUserId,
      status: "active",
      pathwayRole: { $ne: "additional_paid" },
    },
    { $set: { status: "archived" } }
  );

  const created = await StudentPathwayModel.create({
    studentUserId: params.studentUserId,
    studentId: params.studentId,
    templateId: template._id,
    templateKey: template.templateKey,
    templateVersion: template.version,
    countryCode: template.countryCode,
    authorityCode: template.authorityCode,
    name: template.name,
    scopeLimitationNote: template.scopeLimitationNote,
    pathwayRole: "primary",
    isPaidAddon: false,
    status: "active",
    stages: toStudentStageRecords(template.stages),
    dependencies: template.dependencies,
  });

  return created.toObject();
}

export async function getStudentActivePathway(studentUserId: string) {
  const existing = await StudentPathwayModel.findOne({
    studentUserId,
    status: "active",
    pathwayRole: { $ne: "additional_paid" },
  }).lean();

  if (existing) {
    return {
      pathway: stripConfidentialNotesForStudent(existing),
      progressByDomain: computeSeparateProgress(existing.stages),
    };
  }

  const profile = await StudentProfileModel.findOne({ userId: studentUserId }).lean();
  if (
    profile &&
    profile.destinationDecision === "decided" &&
    profile.targetCountryCode &&
    profile.targetAuthorityCode
  ) {
    const created = await instantiateStudentPathway({
      studentUserId,
      studentId: profile.studentId,
      countryCode: profile.targetCountryCode,
      authorityCode: profile.targetAuthorityCode,
    });
    if (created) {
      return {
        pathway: stripConfidentialNotesForStudent(created),
        progressByDomain: computeSeparateProgress(created.stages),
      };
    }
  }

  return null;
}

export async function listPathwayTemplates(includeAllVersions: boolean) {
  const filter = includeAllVersions ? {} : { status: "published" };
  return PathwayTemplateModel.find(filter)
    .sort({ countryCode: 1, authorityCode: 1, version: -1 })
    .lean();
}

export async function createPathwayTemplate(input: {
  templateKey: string;
  countryCode: string;
  authorityCode: string;
  name: string;
  officialReferenceUrl: string;
  scopeLimitationNote?: string;
  stages: IPathwayStageDef[];
  dependencies: IPathwayDependency[];
}) {
  validatePathwayDag(input.stages, input.dependencies);

  const latest = await PathwayTemplateModel.findOne({
    templateKey: input.templateKey.toLowerCase(),
  })
    .sort({ version: -1 })
    .lean();

  const nextVersion = latest ? latest.version + 1 : 1;

  const created = await PathwayTemplateModel.create({
    ...input,
    templateKey: input.templateKey.toLowerCase(),
    version: nextVersion,
    status: "draft",
  });
  return created.toObject();
}

export async function updatePathwayTemplate(
  templateId: string,
  updates: {
    name?: string;
    officialReferenceUrl?: string;
    scopeLimitationNote?: string;
    stages?: IPathwayStageDef[];
    dependencies?: IPathwayDependency[];
  }
): Promise<{ template: IPathwayTemplate; forkedNewVersion: boolean }> {
  const existing = await PathwayTemplateModel.findById(templateId);
  if (!existing) {
    throw NotFoundError("TEMPLATE_NOT_FOUND", "Pathway template not found.");
  }

  const nextStages = updates.stages ?? existing.stages;
  const nextDeps = updates.dependencies ?? existing.dependencies;
  validatePathwayDag(nextStages, nextDeps);

  // Never silently overwrite published templates or active student pathways; fork a new draft version instead
  if (existing.status === "published") {
    const latest = await PathwayTemplateModel.findOne({ templateKey: existing.templateKey })
      .sort({ version: -1 })
      .lean();
    const nextVersion = (latest?.version ?? existing.version) + 1;

    const forked = await PathwayTemplateModel.create({
      templateKey: existing.templateKey,
      countryCode: existing.countryCode,
      authorityCode: existing.authorityCode,
      name: updates.name ?? existing.name,
      version: nextVersion,
      status: "draft",
      officialReferenceUrl: updates.officialReferenceUrl ?? existing.officialReferenceUrl,
      scopeLimitationNote: updates.scopeLimitationNote ?? existing.scopeLimitationNote,
      stages: nextStages,
      dependencies: nextDeps,
    });
    return { template: forked.toObject(), forkedNewVersion: true };
  }

  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.officialReferenceUrl !== undefined) {
    existing.officialReferenceUrl = updates.officialReferenceUrl;
  }
  if (updates.scopeLimitationNote !== undefined) {
    existing.scopeLimitationNote = updates.scopeLimitationNote;
  }
  if (updates.stages !== undefined) existing.stages = updates.stages;
  if (updates.dependencies !== undefined) existing.dependencies = updates.dependencies;

  await existing.save();
  return { template: existing.toObject(), forkedNewVersion: false };
}

export async function publishPathwayTemplate(templateId: string) {
  const template = await PathwayTemplateModel.findById(templateId);
  if (!template) {
    throw NotFoundError("TEMPLATE_NOT_FOUND", "Pathway template not found.");
  }
  validatePathwayDag(template.stages, template.dependencies);

  template.status = "published";
  template.effectiveDate = new Date();
  await template.save();
  return template.toObject();
}

export async function archivePathwayTemplate(templateId: string) {
  const template = await PathwayTemplateModel.findByIdAndUpdate(
    templateId,
    { $set: { status: "archived" } },
    { new: true }
  ).lean();
  if (!template) {
    throw NotFoundError("TEMPLATE_NOT_FOUND", "Pathway template not found.");
  }
  return template;
}

export async function getStudentPathwayForAdmin(studentId: string) {
  const pathway = await StudentPathwayModel.findOne({
    studentId,
    status: "active",
  }).lean();
  if (!pathway) {
    throw NotFoundError("STUDENT_PATHWAY_NOT_FOUND", "Active pathway not found for student.");
  }
  return {
    pathway,
    progressByDomain: computeSeparateProgress(pathway.stages),
  };
}

const BLOCKED_STAGE_STATUSES = new Set([
  "Correction Required",
  "Prerequisite Pending",
  "On Hold",
  "Documents Required",
  "Payment Required",
]);

export async function listAdminStudentPathways(filters?: {
  countryCode?: string;
  status?: string;
  overdueOnly?: boolean;
  search?: string;
}) {
  const query: Record<string, unknown> = {};
  if (filters?.countryCode) {
    query.countryCode = filters.countryCode.trim().toUpperCase();
  }
  if (filters?.status && filters.status !== "all") {
    query.status = filters.status;
  }

  const rawPathways = await StudentPathwayModel.find(query)
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();

  const userIds = Array.from(
    new Set(rawPathways.map((p) => String(p.studentUserId)).filter(Boolean))
  );
  const [profiles, users] = await Promise.all([
    userIds.length > 0
      ? StudentProfileModel.find({ userId: { $in: userIds } })
          .select("userId studentId fullName")
          .lean()
      : [],
    userIds.length > 0
      ? UserModel.find({ _id: { $in: userIds } })
          .select("_id email")
          .lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((pr) => [String(pr.userId), pr]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const nowMs = Date.now();
  const q = filters?.search?.trim().toLowerCase() ?? "";

  const enriched = rawPathways
    .map((pw) => {
      const stages = pw.stages ?? [];
      const totalStages = stages.length;
      const completedStages = stages.filter(
        (s) => s.stageStatus === "Completed" || s.stageStatus === "Verified"
      ).length;
      const progressPercent =
        totalStages > 0 ? Math.round((completedStages / totalStages) * 100) : 0;
      const nextStage = stages.find(
        (s) => s.stageStatus !== "Completed" && s.stageStatus !== "Verified"
      );
      const blockedStagesCount = stages.filter((s) =>
        BLOCKED_STAGE_STATUSES.has(s.stageStatus)
      ).length;
      const overdueStages = stages
        .filter(
          (s) =>
            s.stageStatus !== "Completed" &&
            s.stageStatus !== "Verified" &&
            s.deadlineAt &&
            new Date(s.deadlineAt).getTime() < nowMs
        )
        .map((s) => ({
          stageKey: s.stageKey,
          name: s.name,
          stageStatus: s.stageStatus,
          deadlineAt: s.deadlineAt,
        }));

      const prof = profileMap.get(String(pw.studentUserId));
      const usr = userMap.get(String(pw.studentUserId));

      return {
        _id: String(pw._id),
        studentUserId: String(pw.studentUserId),
        studentId: pw.studentId,
        fullName: prof?.fullName ?? pw.studentId,
        email: usr?.email ?? "",
        countryCode: pw.countryCode,
        authorityCode: pw.authorityCode,
        name: pw.name,
        status: pw.status,
        pathwayRole: pw.pathwayRole,
        templateVersion: pw.templateVersion,
        totalStages,
        completedStages,
        progressPercent,
        currentStageName: nextStage?.name ?? "All Milestones Completed",
        blockedStagesCount,
        overdueStagesCount: overdueStages.length,
        overdueStages,
        stages,
        updatedAt: pw.updatedAt,
      };
    })
    .filter((item) => {
      if (filters?.overdueOnly && item.overdueStagesCount === 0) {
        return false;
      }
      if (q) {
        const hay = `${item.studentId} ${item.fullName} ${item.email} ${item.name} ${item.countryCode} ${item.authorityCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  const totalPathways = enriched.length;
  const activeCount = enriched.filter((p) => p.status === "active").length;
  const totalOverdueStages = enriched.reduce((sum, p) => sum + p.overdueStagesCount, 0);
  const totalBlockedStages = enriched.reduce((sum, p) => sum + p.blockedStagesCount, 0);
  const averageProgressPercent =
    totalPathways > 0
      ? Math.round(enriched.reduce((sum, p) => sum + p.progressPercent, 0) / totalPathways)
      : 0;

  return {
    pathways: enriched,
    summary: {
      totalPathways,
      activeCount,
      totalOverdueStages,
      totalBlockedStages,
      averageProgressPercent,
    },
  };
}

export async function addCustomStageToStudentPathway(params: {
  studentId: string;
  stage: IPathwayStageDef;
  afterStageKey?: string;
  actorUserId: string;
  reason: string;
}) {
  const pathway = await StudentPathwayModel.findOne({
    studentId: params.studentId,
    status: "active",
  });
  if (!pathway) {
    throw NotFoundError("STUDENT_PATHWAY_NOT_FOUND", "Active pathway not found for student.");
  }

  const newStage = toStudentStageRecords([params.stage])[0];
  newStage.changeLog = [
    {
      actorUserId: null,
      changedAt: new Date(),
      reason: params.reason,
      evidenceRef: null,
      changes: { action: "STAGE_ADDED", stageKey: params.stage.stageKey },
    },
  ];

  pathway.stages.push(newStage);
  if (params.afterStageKey) {
    pathway.dependencies.push({
      fromStageKey: params.afterStageKey,
      toStageKey: params.stage.stageKey,
    });
  }

  validatePathwayDag(pathway.stages, pathway.dependencies);
  await pathway.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "STUDENT_PATHWAY_STAGE_ADDED",
    resourceType: "student_pathway",
    resourceId: params.studentId,
    metadata: { stageKey: params.stage.stageKey, reason: params.reason },
  });

  return pathway.toObject();
}

export async function updateStudentPathwayStage(params: {
  studentId: string;
  stageKey: string;
  actorUserId: string;
  reason: string;
  evidenceRef?: string | null;
  updates: {
    stageStatus?: StageStatus;
    paymentStatus?: "not_required" | "pending" | "paid" | "refunded";
    serviceStatus?: "not_started" | "in_progress" | "completed";
    regulatoryOutcomeStatus?: "not_applicable" | "pending" | "approved" | "rejected" | "appeal";
    studentVisibleNotes?: string;
    confidentialInternalNotes?: string;
    deadlineAt?: Date | null;
    internalCompetencyScore?: number | null;
  };
}) {
  if (!params.reason || params.reason.trim().length < 3) {
    throw BadRequestError("REASON_REQUIRED", "A change reason is required for pathway modifications.");
  }

  const pathway = await StudentPathwayModel.findOne({
    studentId: params.studentId,
    status: "active",
  });
  if (!pathway) {
    throw NotFoundError("STUDENT_PATHWAY_NOT_FOUND", "Active pathway not found for student.");
  }

  const stage = pathway.stages.find((s) => s.stageKey === params.stageKey);
  if (!stage) {
    throw NotFoundError("STAGE_NOT_FOUND", `Stage '${params.stageKey}' not found in pathway.`);
  }

  // Payment status is kept strictly independent: updating paymentStatus NEVER marks serviceStatus or regulatoryOutcomeStatus completed
  if (params.updates.stageStatus !== undefined) stage.stageStatus = params.updates.stageStatus;
  if (params.updates.paymentStatus !== undefined) stage.paymentStatus = params.updates.paymentStatus;
  if (params.updates.serviceStatus !== undefined) stage.serviceStatus = params.updates.serviceStatus;
  if (params.updates.regulatoryOutcomeStatus !== undefined) {
    stage.regulatoryOutcomeStatus = params.updates.regulatoryOutcomeStatus;
  }
  if (params.updates.studentVisibleNotes !== undefined) {
    stage.studentVisibleNotes = params.updates.studentVisibleNotes;
  }
  if (params.updates.confidentialInternalNotes !== undefined) {
    stage.confidentialInternalNotes = params.updates.confidentialInternalNotes;
  }
  if (params.updates.deadlineAt !== undefined) stage.deadlineAt = params.updates.deadlineAt;
  if (params.updates.internalCompetencyScore !== undefined) {
    stage.internalCompetencyScore = params.updates.internalCompetencyScore;
  }

  const profile = await StudentProfileModel.findOne({ studentId: params.studentId })
    .select("userId")
    .lean();

  stage.changeLog.push({
    actorUserId: (profile?.userId as Types.ObjectId | undefined) ?? null,
    changedAt: new Date(),
    reason: params.reason.trim(),
    evidenceRef: params.evidenceRef ?? null,
    changes: params.updates as Record<string, unknown>,
  });

  await pathway.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "STUDENT_PATHWAY_STAGE_UPDATED",
    resourceType: "student_pathway",
    resourceId: `${params.studentId}:${params.stageKey}`,
    metadata: { reason: params.reason, updates: params.updates },
  });

  await NotificationModel.create({
    recipientUserId: pathway.studentUserId,
    channel: "in_app",
    category: "transactional",
    eventType: "pathway_milestone_updated",
    dedupeKey: `milestone:${pathway.studentId}:${stage.stageKey}:${stage.stageStatus}:${Date.now()}`,
    title: `Milestone Updated: ${stage.name}`,
    body: `Status updated to ${stage.stageStatus}. ${params.reason}`,
    actionUrl: "/student/journey/",
    deliveryStatus: "sent",
  });

  return pathway.toObject();
}

export async function listStudentIsolatedPathways(studentUserId: string) {
  const primary = await getStudentActivePathway(studentUserId);
  const addons = await StudentPathwayModel.find({
    studentUserId,
    status: "active",
    pathwayRole: "additional_paid",
  })
    .sort({ createdAt: -1 })
    .lean();

  const now = Date.now();
  return {
    primaryPathway: primary,
    additionalPaidPathways: addons.map((p) => ({
      pathway: stripConfidentialNotesForStudent(p),
      progressByDomain: computeSeparateProgress(p.stages),
      isExpired: Boolean(p.validUntil && new Date(p.validUntil).getTime() <= now),
    })),
  };
}

export async function activateAdditionalPaidPathway(params: {
  studentUserId: string;
  countryCode: string;
  authorityCode: string;
  sourceEntitlementId: string;
  actorUserId: string;
  reason: string;
}) {
  const country = params.countryCode.trim().toUpperCase();
  const authority = params.authorityCode.trim().toUpperCase();

  const profile = await StudentProfileModel.findOne({
    userId: params.studentUserId,
  }).lean();
  if (!profile) {
    throw NotFoundError("STUDENT_PROFILE_NOT_FOUND", "Student profile not found.");
  }

  const entitlement = await EntitlementModel.findOne({
    _id: params.sourceEntitlementId,
    studentUserId: params.studentUserId,
    status: "active",
  }).lean();

  if (!entitlement || new Date(entitlement.validUntil).getTime() <= Date.now()) {
    throw ForbiddenError(
      "PAID_PATHWAY_REQUIRED",
      "Additional country pathways require an active, paid, unexpired service entitlement."
    );
  }

  const existingSame = await StudentPathwayModel.findOne({
    studentUserId: params.studentUserId,
    countryCode: country,
    authorityCode: authority,
    status: "active",
  }).lean();

  if (existingSame) {
    throw ConflictError(
      "PATHWAY_ALREADY_ACTIVE",
      `Pathway for ${country} (${authority}) is already active for this student.`
    );
  }

  const template = await PathwayTemplateModel.findOne({
    countryCode: country,
    authorityCode: authority,
    status: "published",
  })
    .sort({ version: -1 })
    .lean();
  if (!template) {
    throw NotFoundError(
      "TEMPLATE_NOT_FOUND",
      `No published pathway template found for ${country} (${authority}).`
    );
  }

  const created = await StudentPathwayModel.create({
    studentUserId: profile.userId,
    studentId: profile.studentId,
    templateId: template._id,
    templateKey: template.templateKey,
    templateVersion: template.version,
    countryCode: template.countryCode,
    authorityCode: template.authorityCode,
    name: `${template.name} (Additional Paid Pathway)`,
    scopeLimitationNote: template.scopeLimitationNote,
    pathwayRole: "additional_paid",
    isPaidAddon: true,
    sourceOrderId: entitlement.sourceOrderId ?? null,
    sourceEntitlementId: entitlement._id,
    validUntil: entitlement.validUntil,
    status: "active",
    stages: toStudentStageRecords(template.stages),
    dependencies: template.dependencies,
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "ADDITIONAL_PAID_PATHWAY_ACTIVATED",
    resourceType: "student_pathway",
    resourceId: `${profile.studentId}:${country}:${authority}`,
    metadata: {
      sourceEntitlementId: String(entitlement._id),
      reason: params.reason,
    },
  });

  return created.toObject();
}
