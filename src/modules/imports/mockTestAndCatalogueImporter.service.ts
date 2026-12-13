import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Types } from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
import { ClinicalCaseModel } from "../../database/models/clinicalCase.model";
import {
  ExaminationModel,
  type IExamPriceEntry,
} from "../../database/models/examination.model";
import type { ExamLayoutProfile } from "../../database/models/examinationProfile.model";
import {
  ImportBatchModel,
  type IImportFileLog,
} from "../../database/models/importBatch.model";
import type { ExamCategory } from "../../database/models/packageItem.model";
import { QuestionModel } from "../../database/models/question.model";
import { ServiceItemModel } from "../../database/models/serviceItem.model";
import { BadRequestError, NotFoundError } from "../../utils/appError";
import { logger } from "../../utils/logger";
import { buildFrozenQuestionSnapshots } from "../examinations/examinations.routes";
import { parseMoodleXml } from "../question-bank/moodleImport";
import { parseServiceCatalogueWorkbook } from "../../scripts/import-service-catalogue";

export interface ClassifiedMockTestMeta {
  examCategory: ExamCategory;
  countryCode: string;
  authorityCode: string;
  layoutProfile: ExamLayoutProfile;
  bucket: number;
  difficultyTier: "easy" | "moderate" | "hard" | "hardest";
  questionDifficulty: "easy" | "moderate" | "hard";
  examCode: string;
  title: string;
  validityDays: number;
  prices: IExamPriceEntry[];
  durationPerQuestionSeconds: number;
}

const COUNTRY_NAME_TO_CODE: Record<string, { countryCode: string; defaultAuthority: string }> = {
  "united kingdom": { countryCode: "UK", defaultAuthority: "HCPC" },
  uk: { countryCode: "UK", defaultAuthority: "HCPC" },
  hcpc: { countryCode: "UK", defaultAuthority: "HCPC" },
  "united states": { countryCode: "US", defaultAuthority: "NPTE" },
  usa: { countryCode: "US", defaultAuthority: "NPTE" },
  us: { countryCode: "US", defaultAuthority: "NPTE" },
  npte: { countryCode: "US", defaultAuthority: "NPTE" },
  canada: { countryCode: "CA", defaultAuthority: "CAPR" },
  cpte: { countryCode: "CA", defaultAuthority: "CAPR" },
  australia: { countryCode: "AU", defaultAuthority: "APC" },
  apc: { countryCode: "AU", defaultAuthority: "APC" },
  ireland: { countryCode: "IE", defaultAuthority: "CORU" },
  coru: { countryCode: "IE", defaultAuthority: "CORU" },
  dubai: { countryCode: "AE", defaultAuthority: "DHA" },
  dha: { countryCode: "AE", defaultAuthority: "DHA" },
  "abu dhabi": { countryCode: "AE", defaultAuthority: "DOH" },
  doh: { countryCode: "AE", defaultAuthority: "DOH" },
  mohap: { countryCode: "AE", defaultAuthority: "MOHAP" },
  uae: { countryCode: "AE", defaultAuthority: "DHA" },
  "united arab emirates": { countryCode: "AE", defaultAuthority: "DHA" },
};

export function classifyXmlMockTestFilename(fileName: string): ClassifiedMockTestMeta {
  const upper = fileName.toUpperCase();

  let examCategory: ExamCategory = "DHA";
  let countryCode = "AE";
  let authorityCode = "DHA";
  let layoutProfile: ExamLayoutProfile = "dha_prometric";
  let baseInrPaise = 99900;
  let baseUsdCents = 1500;
  let durationPerQuestionSeconds = 72;

  if (upper.includes("NPTE")) {
    examCategory = "NPTE";
    countryCode = "US";
    authorityCode = "FSBPT";
    layoutProfile = "npte_fsbpt";
    baseInrPaise = 199900;
    baseUsdCents = 2900;
    durationPerQuestionSeconds = 75;
  } else if (upper.includes("CPTE")) {
    examCategory = "CPTE_WRITTEN";
    countryCode = "CA";
    authorityCode = "CAPR";
    layoutProfile = "cpte_risr";
    baseInrPaise = 199900;
    baseUsdCents = 2900;
    durationPerQuestionSeconds = 80;
  } else if (upper.includes("APC")) {
    examCategory = "APC_WRITTEN";
    countryCode = "AU";
    authorityCode = "APC";
    layoutProfile = "apc_case_papers";
    baseInrPaise = 149900;
    baseUsdCents = 2200;
    durationPerQuestionSeconds = 90;
  }

  const bucketMatch = upper.match(/BUCKET\s*(\d+)/);
  const bucket = bucketMatch ? Number(bucketMatch[1]) : 3;

  let difficultyTier: "easy" | "moderate" | "hard" | "hardest" = "moderate";
  let questionDifficulty: "easy" | "moderate" | "hard" = "moderate";
  let tierBumpInr = 0;
  let tierBumpUsd = 0;

  if (upper.includes("HARDEST")) {
    difficultyTier = "hardest";
    questionDifficulty = "hard";
    tierBumpInr = 50000;
    tierBumpUsd = 700;
  } else if (upper.includes("HARD")) {
    difficultyTier = "hard";
    questionDifficulty = "hard";
    tierBumpInr = 30000;
    tierBumpUsd = 400;
  } else if (upper.includes("MODERATE")) {
    difficultyTier = "moderate";
    questionDifficulty = "moderate";
    tierBumpInr = 10000;
    tierBumpUsd = 200;
  } else if (upper.includes("EASY")) {
    difficultyTier = "easy";
    questionDifficulty = "easy";
  }

  const testNumMatch = upper.match(/TEST[\s_-]*(\d+)/);
  const testNum = testNumMatch ? testNumMatch[1] : difficultyTier === "hardest" ? "FINAL" : "1";

  const shortExam =
    examCategory === "CPTE_WRITTEN"
      ? "CPTE"
      : examCategory === "APC_WRITTEN"
      ? "APC"
      : examCategory;

  const examCode = `${shortExam}-B${bucket}-${difficultyTier.toUpperCase()}-${testNum}`;
  const niceExamLabel =
    examCategory === "CPTE_WRITTEN"
      ? "Canada CPTE Written"
      : examCategory === "APC_WRITTEN"
      ? "Australia APC Written"
      : examCategory === "NPTE"
      ? "USA NPTE"
      : "Dubai DHA Prometric";

  const title = `${niceExamLabel} — Bucket ${bucket} (${difficultyTier.toUpperCase()}) Test ${testNum}`;

  return {
    examCategory,
    countryCode,
    authorityCode,
    layoutProfile,
    bucket,
    difficultyTier,
    questionDifficulty,
    examCode,
    title,
    validityDays: 90,
    prices: [
      { currency: "INR", amountMinorUnits: baseInrPaise + tierBumpInr, taxRateBps: 1800 },
      { currency: "USD", amountMinorUnits: baseUsdCents + tierBumpUsd, taxRateBps: 0 },
    ],
    durationPerQuestionSeconds,
  };
}

function computeContentHash(text: string, options: { key: string; text: string }[]): string {
  return crypto
    .createHash("sha256")
    .update(
      `${text.trim().toLowerCase()}|${options.map((o) => o.text.trim().toLowerCase()).join("|")}`
    )
    .digest("hex");
}

export function resolveBundledXmlDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "imports/mock-tests-xml"),
    path.resolve(__dirname, "../../../imports/mock-tests-xml"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      const hasXml = fs.readdirSync(dir).some((name) => name.toLowerCase().endsWith(".xml"));
      if (hasXml) return dir;
    }
  }
  return null;
}

async function importXmlFileBuffers(params: {
  files: { fileName: string; rawBuffer: Buffer }[];
  sourcePath: string;
  triggeredByUserId?: string | null;
  dryRun?: boolean;
  publishExams?: boolean;
}) {
  const dryRun = Boolean(params.dryRun);
  const publishExams = params.publishExams !== false;
  const xmlFiles = [...params.files].sort((a, b) => a.fileName.localeCompare(b.fileName));

  const batchCode = `${dryRun ? "PREVIEW-XML" : "IMP-XML"}-${Date.now().toString(36).toUpperCase()}`;
  const batchDoc = dryRun
    ? null
    : await ImportBatchModel.create({
        batchCode,
        importType: "moodle_xml_mock_tests",
        sourcePath: params.sourcePath,
        triggeredByUserId: (params.triggeredByUserId as Types.ObjectId | undefined) ?? null,
        status: "completed",
      });

  // Preload existing contentHash index for fast deduplication in both dry-run and commit modes
  const existingQuestions = await QuestionModel.find({}, "_id contentHash examCategories").lean();
  const hashIndex = new Map<string, { _id: Types.ObjectId; examCategories: ExamCategory[] }>(
    existingQuestions.map((q) => [
      q.contentHash,
      { _id: q._id as Types.ObjectId, examCategories: q.examCategories as ExamCategory[] },
    ])
  );

  const fileLogs: IImportFileLog[] = [];
  let totalQuestionsParsed = 0;
  let totalQuestionsInserted = 0;
  let totalDeduplicated = 0;
  let totalExamsUpserted = 0;
  let totalServicesUpserted = 0;
  let totalWarnings = 0;
  let totalErrors = 0;

  for (const { fileName, rawBuffer } of xmlFiles) {
    const meta = classifyXmlMockTestFilename(fileName);
    const warnings: string[] = [];
    const errors: string[] = [];

    let fileChecksum: string | null = null;
    let questionsFound = 0;
    let validRecords = 0;
    let invalidRecords = 0;
    let missingAnswers = 0;
    let embeddedImagesCount = 0;
    let clinicalCasesUpserted = 0;
    let questionsInserted = 0;
    let duplicatesSkipped = 0;
    let servicesUpserted = 0;

    try {
      fileChecksum = crypto.createHash("sha256").update(rawBuffer).digest("hex");
      const content = rawBuffer.toString("utf8");

      const parsed = parseMoodleXml(content, {
        examCategories: [meta.examCategory],
        countryCode: meta.countryCode,
        subject: "General Physiotherapy",
        topic: `Bucket ${meta.bucket} ${meta.difficultyTier}`,
        clinicalSystem: "Multi-System Clinical",
        difficulty: meta.questionDifficulty,
        codePrefix: meta.examCode,
      });

      validRecords = parsed.questions.length;
      invalidRecords = parsed.errors.length;
      questionsFound = validRecords + invalidRecords;
      totalQuestionsParsed += questionsFound;

      for (const parseErr of parsed.errors) {
        errors.push(`Q#${parseErr.index}: ${parseErr.reason}`);
        if (parseErr.reason.toLowerCase().includes("positive fraction")) {
          missingAnswers += 1;
        }
      }

      const linkedQuestionIds: Types.ObjectId[] = [];
      const caseIdByCode = new Map<string, Types.ObjectId>();
      const pendingNewDocs: Record<string, unknown>[] = [];
      const seenPendingHashes = new Set<string>();
      const orderedUniqueHashes: string[] = [];
      const uniqueCasesSeen = new Set<string>();

      for (const q of parsed.questions) {
        embeddedImagesCount += q.embeddedImagesCount || 0;
        const contentHash = computeContentHash(q.questionText, q.options);
        if (!orderedUniqueHashes.includes(contentHash)) {
          orderedUniqueHashes.push(contentHash);
        }
        const existing = hashIndex.get(contentHash);

        if (existing || seenPendingHashes.has(contentHash)) {
          duplicatesSkipped += 1;
          totalDeduplicated += 1;
          if (!dryRun && existing && !existing.examCategories.includes(meta.examCategory)) {
            existing.examCategories.push(meta.examCategory);
            await QuestionModel.updateOne(
              { _id: existing._id },
              { $addToSet: { examCategories: meta.examCategory } }
            );
          }
          continue;
        }

        seenPendingHashes.add(contentHash);

        let clinicalCaseId: Types.ObjectId | null = null;
        if (q.detectedCase) {
          const caseCode = `${meta.examCode}-CASE-${q.detectedCase.caseNumber}`;
          uniqueCasesSeen.add(caseCode);
          if (!dryRun) {
            if (!caseIdByCode.has(caseCode)) {
              const upsertedCase = await ClinicalCaseModel.findOneAndUpdate(
                { caseCode },
                {
                  $set: {
                    caseCode,
                    examCategory: meta.examCategory,
                    title: q.detectedCase.title.slice(0, 190),
                    patientDemographics: q.detectedCase.title.slice(0, 480),
                    clinicalVignette: q.detectedCase.vignette.slice(0, 5900),
                    approvalStatus: publishExams ? "approved" : "draft",
                  },
                  $setOnInsert: {
                    clinicalFindings: "",
                    investigations: "",
                    mediaUrls: q.mediaUrls,
                    authorId: params.triggeredByUserId ?? null,
                    clinicalReviewerId: params.triggeredByUserId ?? null,
                  },
                },
                { upsert: true, new: true }
              ).select("_id");
              caseIdByCode.set(caseCode, upsertedCase._id as Types.ObjectId);
              clinicalCasesUpserted += 1;
            }
            clinicalCaseId = caseIdByCode.get(caseCode) ?? null;
          }
        }

        const safeCode = `${meta.examCode}-${crypto
          .createHash("md5")
          .update(contentHash)
          .digest("hex")
          .slice(0, 8)
          .toUpperCase()}`;

        if (dryRun) {
          questionsInserted += 1;
          totalQuestionsInserted += 1;
          hashIndex.set(contentHash, {
            _id: null as unknown as Types.ObjectId,
            examCategories: [...q.examCategories],
          });
        } else {
          pendingNewDocs.push({
            questionCode: safeCode,
            examCategories: q.examCategories,
            countryCode: meta.countryCode,
            subject: q.subject,
            topic: q.topic,
            subtopic: q.subtopic,
            clinicalSystem: q.clinicalSystem,
            competency: q.competency,
            difficulty: meta.questionDifficulty,
            cognitiveLevel: q.cognitiveLevel,
            questionType: clinicalCaseId ? "case_based" : q.questionType,
            clinicalCaseId,
            questionText: q.questionText,
            options: q.options,
            correctOptionKey: q.correctOptionKey,
            correctRationale: q.correctRationale,
            distractorExplanations: q.distractorExplanations,
            clinicalReferences: q.clinicalReferences,
            mediaUrls: q.mediaUrls,
            isAiDraft: false,
            approvalStatus: publishExams ? "approved" : "draft",
            lastReviewedAt: publishExams ? new Date() : null,
            blueprintTag: `Bucket-${meta.bucket}`,
            importBatchId: batchDoc!._id,
            contentHash,
          });
        }
      }

      if (dryRun) {
        clinicalCasesUpserted = uniqueCasesSeen.size;
        if (validRecords > 0) {
          totalExamsUpserted += 1;
          servicesUpserted = 1;
          totalServicesUpserted += 1;
        }
      } else {
        if (pendingNewDocs.length > 0) {
          const insertedDocs = await QuestionModel.insertMany(pendingNewDocs, { ordered: true });
          for (const doc of insertedDocs) {
            questionsInserted += 1;
            totalQuestionsInserted += 1;
            hashIndex.set(doc.contentHash, {
              _id: doc._id as Types.ObjectId,
              examCategories: doc.examCategories as ExamCategory[],
            });
          }
        }
        for (const h of orderedUniqueHashes) {
          const found = hashIndex.get(h);
          if (found?._id) {
            linkedQuestionIds.push(found._id);
          }
        }

        if (linkedQuestionIds.length === 0) {
          errors.push("No valid multiple-choice questions extracted from XML file.");
        } else {
          const sections = [
            {
              sectionIndex: 0,
              title: `${meta.title} — Clinical Vignettes`,
              durationSeconds: Math.max(
                300,
                linkedQuestionIds.length * meta.durationPerQuestionSeconds
              ),
              lockOnSubmit: false,
              breakAfterSeconds: 0,
              questionIds: linkedQuestionIds,
            },
          ];

          const snapshot = publishExams
            ? await buildFrozenQuestionSnapshots(sections, new Set())
            : [];
          const totalDurationSeconds = sections[0].durationSeconds;

          await ExaminationModel.findOneAndUpdate(
            { examCode: meta.examCode },
            {
              $set: {
                examCode: meta.examCode,
                title: meta.title,
                examCategory: meta.examCategory,
                countryCode: meta.countryCode,
                bucket: meta.bucket,
                difficultyTier: meta.difficultyTier,
                validityDays: meta.validityDays,
                prices: meta.prices,
                sourceFileName: fileName,
                importBatchId: batchDoc!._id,
                layoutProfile: meta.layoutProfile,
                mode: "authentic",
                isFreeDiagnostic: false,
                status: publishExams ? "published" : "draft",
                sections,
                totalDurationSeconds,
                publishedSnapshotAt: publishExams ? new Date() : null,
                frozenQuestionsSnapshot: snapshot,
              },
              $setOnInsert: {
                version: 1,
                allowQuestionTimerVisibility: true,
                allowBackNavigation: true,
                allowFlagging: true,
                allowHighlight: true,
                allowElimination: true,
                allowNotes: meta.examCategory === "CPTE_WRITTEN",
                internalBenchmarkPercent: 65,
              },
            },
            { upsert: true, new: true }
          );
          totalExamsUpserted += 1;

          const svcCode = `MOCK-${meta.examCode}`;
          await ServiceItemModel.findOneAndUpdate(
            { code: svcCode },
            {
              $set: {
                code: svcCode,
                name: meta.title,
                category: "Mock Examination",
                countryCode: meta.countryCode,
                authorityCode: meta.authorityCode,
                examCategory: meta.examCategory,
                applicableGoals: ["mock_exams_only", "complete_licensing", "custom_package"],
                description: `Paid CBT mock simulation (${linkedQuestionIds.length} clinical questions, Bucket ${meta.bucket}, ${meta.difficultyTier.toUpperCase()}). Valid for ${meta.validityDays} days.`,
                deliverables: [
                  `1 credit for ${meta.title}`,
                  `${linkedQuestionIds.length} clinical reasoning MCQs with server timer & detailed review`,
                ],
                exclusions: ["Official regulatory examination booking fees excluded."],
                validityDays: meta.validityDays,
                validityModel: "attempt_based",
                validityStartTrigger: "confirmed_payment",
                serviceDeliveryDurationDays: meta.validityDays,
                usageLimit: 1,
                minQuantity: 1,
                maxQuantity: 3,
                allowRenewal: true,
                allowExtension: true,
                eligibleForIndividualPurchase: true,
                eligibleForCustomPackage: true,
                eligibleForPredefinedPackage: true,
                portalFeatures: ["exam_centre", "performance_analytics"],
                deliveryWorkflowType: "mock_exam",
                assignedDepartment: "Assessment & Examination Engine",
                prices: meta.prices,
                status: publishExams ? "published" : "draft",
              },
            },
            { upsert: true, new: true }
          );
          servicesUpserted = 1;
          totalServicesUpserted += 1;
        }
      }

      if (duplicatesSkipped > 0) {
        warnings.push(
          `${duplicatesSkipped} question(s) already existed by contentHash and were linked to this mock paper cleanly.`
        );
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    totalWarnings += warnings.length;
    totalErrors += errors.length;

    fileLogs.push({
      fileName,
      fileChecksum,
      detectedFormat: "moodle_xml",
      countryCode: meta.countryCode,
      authorityCode: meta.authorityCode,
      examCategory: meta.examCategory,
      bucket: meta.bucket,
      difficultyTier: meta.difficultyTier,
      examCode: meta.examCode,
      priceInrMinor: meta.prices[0]?.amountMinorUnits ?? null,
      validityDays: meta.validityDays,
      questionsFound,
      validRecords,
      invalidRecords,
      missingAnswers,
      embeddedImagesCount,
      clinicalCasesUpserted,
      questionsInserted,
      duplicatesSkipped,
      servicesUpserted,
      warnings,
      errors,
      status:
        errors.length > 0 && validRecords === 0
          ? "failed"
          : errors.length > 0 || warnings.length > 0
          ? "partial"
          : "imported",
    });
  }

  const summary = {
    filesProcessed: xmlFiles.length,
    questionsParsed: totalQuestionsParsed,
    questionsInserted: totalQuestionsInserted,
    questionsDeduplicated: totalDeduplicated,
    examsUpserted: totalExamsUpserted,
    servicesUpserted: totalServicesUpserted,
    warningCount: totalWarnings,
    errorCount: totalErrors,
  };

  if (dryRun) {
    return {
      batchCode,
      importType: "moodle_xml_mock_tests" as const,
      sourcePath: params.sourcePath,
      status: "preview" as const,
      summary,
      fileLogs,
      completedAt: new Date().toISOString(),
    };
  }

  batchDoc!.summary = summary;
  batchDoc!.fileLogs = fileLogs;
  batchDoc!.status =
    totalErrors > 0 || totalWarnings > 0 ? "completed_with_warnings" : "completed";
  batchDoc!.completedAt = new Date();
  await batchDoc!.save();

  if (params.triggeredByUserId) {
    await recordAuditLog({
      actorUserId: params.triggeredByUserId,
      actorAccountType: "admin",
      action: "XML_MOCK_BATCH_IMPORTED",
      resourceType: "import_batch",
      resourceId: batchDoc!.batchCode,
      metadata: { ...batchDoc!.summary, publishExams },
    });
  }

  return batchDoc!.toObject();
}

export async function importXmlMockTestDirectory(params: {
  directoryPath: string;
  triggeredByUserId?: string | null;
  dryRun?: boolean;
  publishExams?: boolean;
}) {
  const resolvedDir = path.resolve(params.directoryPath);
  if (!fs.existsSync(resolvedDir)) {
    throw BadRequestError(
      "XML_DIRECTORY_NOT_FOUND",
      `Server XML folder does not exist (${resolvedDir}). Upload your .xml files directly via the Upload XML Mock Test(s) button.`
    );
  }

  const fileNames = fs
    .readdirSync(resolvedDir)
    .filter((name) => name.toLowerCase().endsWith(".xml"))
    .sort((a, b) => a.localeCompare(b));

  return importXmlFileBuffers({
    files: fileNames.map((fileName) => ({
      fileName,
      rawBuffer: fs.readFileSync(path.join(resolvedDir, fileName)),
    })),
    sourcePath: resolvedDir,
    triggeredByUserId: params.triggeredByUserId,
    dryRun: params.dryRun,
    publishExams: params.publishExams,
  });
}

export async function importUploadedXmlFiles(params: {
  files: { fileName: string; content: string }[];
  triggeredByUserId?: string | null;
  dryRun?: boolean;
  publishExams?: boolean;
}) {
  const sanitized = params.files.map((f) => {
    if (/<!(?:DOCTYPE|ENTITY)\b/i.test(f.content)) {
      throw BadRequestError(
        "UNSAFE_XML_ENTITY_REJECTED",
        `Unsafe DOCTYPE or ENTITY declaration detected in '${path.basename(f.fileName)}'.`
      );
    }
    return {
      fileName: path.basename(f.fileName).trim() || "uploaded-mock.xml",
      rawBuffer: Buffer.from(f.content, "utf8"),
    };
  });

  return importXmlFileBuffers({
    files: sanitized,
    sourcePath: `browser-upload:${sanitized.length}-files`,
    triggeredByUserId: params.triggeredByUserId,
    dryRun: params.dryRun,
    publishExams: params.publishExams,
  });
}

export async function ensureBundledXmlMockTestsImported(): Promise<{
  skipped: boolean;
  existingImportedExams: number;
  batchCode?: string;
}> {
  const existingImportedExams = await ExaminationModel.countDocuments({
    sourceFileName: { $ne: null },
  });
  if (existingImportedExams >= 22) {
    return { skipped: true, existingImportedExams };
  }

  const xmlDir = resolveBundledXmlDir();
  if (!xmlDir) {
    logger.info(
      { existingImportedExams },
      "No local imports/mock-tests-xml directory present; admins can upload XMLs directly from the dashboard"
    );
    return { skipped: true, existingImportedExams };
  }

  const batch = await importXmlMockTestDirectory({
    directoryPath: xmlDir,
    dryRun: false,
    publishExams: true,
  });
  logger.info(
    {
      batchCode: batch.batchCode,
      filesProcessed: batch.summary.filesProcessed,
      examsUpserted: batch.summary.examsUpserted,
      questionsInserted: batch.summary.questionsInserted,
    },
    "Auto-imported bundled XML mock tests"
  );
  return {
    skipped: false,
    existingImportedExams,
    batchCode: batch.batchCode,
  };
}

export async function rollbackImportBatch(params: {
  batchCode: string;
  actorUserId: string;
}) {
  const code = params.batchCode.trim().toUpperCase();
  const batch = await ImportBatchModel.findOne({ batchCode: code });
  if (!batch) {
    throw NotFoundError("IMPORT_BATCH_NOT_FOUND", `Import batch '${code}' was not found.`);
  }
  if (batch.status === "rolled_back") {
    throw BadRequestError(
      "IMPORT_BATCH_ALREADY_ROLLED_BACK",
      `Import batch '${code}' was already rolled back.`
    );
  }

  const deletedExams = await ExaminationModel.deleteMany({ importBatchId: batch._id });
  const deletedQuestions = await QuestionModel.deleteMany({ importBatchId: batch._id });

  batch.status = "rolled_back";
  batch.rolledBackAt = new Date();
  batch.rolledBackByUserId = params.actorUserId as unknown as Types.ObjectId;
  await batch.save();

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorAccountType: "admin",
    action: "XML_IMPORT_BATCH_ROLLED_BACK",
    resourceType: "import_batch",
    resourceId: batch.batchCode,
    metadata: {
      deletedExams: deletedExams.deletedCount ?? 0,
      deletedQuestions: deletedQuestions.deletedCount ?? 0,
    },
  });

  return {
    batchCode: batch.batchCode,
    status: batch.status,
    deletedExams: deletedExams.deletedCount ?? 0,
    deletedQuestions: deletedQuestions.deletedCount ?? 0,
    rolledBackAt: batch.rolledBackAt,
  };
}

export async function importExcelCatalogueWorkbook(params: {
  filePath: string;
  triggeredByUserId?: string | null;
}) {
  const parsed = parseServiceCatalogueWorkbook(params.filePath);
  const batchCode = `IMP-XLSX-${Date.now().toString(36).toUpperCase()}`;
  const batchDoc = await ImportBatchModel.create({
    batchCode,
    importType: "excel_service_catalogue",
    sourcePath: path.resolve(params.filePath),
    triggeredByUserId: (params.triggeredByUserId as Types.ObjectId | undefined) ?? null,
    status: "completed",
  });

  const warnings: string[] = [];
  const errors: string[] = [];
  let servicesUpserted = 0;

  for (let i = 0; i < parsed.rows.length; i += 1) {
    const row = parsed.rows[i];
    const lookupKey = `${row.country} ${row.authority}`.trim().toLowerCase();
    let countryCode = "GLOBAL";
    let authorityCode = row.authority ? row.authority.toUpperCase().slice(0, 12) : "GENERAL";

    for (const [pattern, mapped] of Object.entries(COUNTRY_NAME_TO_CODE)) {
      if (lookupKey.includes(pattern)) {
        countryCode = mapped.countryCode;
        if (!row.authority) authorityCode = mapped.defaultAuthority;
        break;
      }
    }

    const cleanSlug = row.serviceName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28);
    const serviceCode = `CAT-${countryCode}-${authorityCode}-${cleanSlug}`.slice(0, 58);

    await ServiceItemModel.findOneAndUpdate(
      { code: serviceCode },
      {
        $set: {
          code: serviceCode,
          name: row.serviceName,
          category: row.level || "Licensing Assistance",
          countryCode: countryCode === "GLOBAL" ? null : countryCode,
          authorityCode,
          applicableGoals: ["complete_licensing", "documentation_only", "custom_package"],
          description: row.scope || `${row.serviceName} (${row.country} — ${authorityCode})`,
          deliverables: [row.scope || row.serviceName],
          exclusions: [row.limitations || "Official regulator authority fees excluded."],
          validityDays: 120,
          validityModel: "deliverable_based",
          validityStartTrigger: "confirmed_payment",
          serviceDeliveryDurationDays: 30,
          usageLimit: 1,
          minQuantity: 1,
          maxQuantity: 1,
          allowRenewal: true,
          allowExtension: true,
          eligibleForIndividualPurchase: true,
          eligibleForCustomPackage: true,
          eligibleForPredefinedPackage: true,
          portalFeatures: ["journey_pathway", "document_vault"],
          deliveryWorkflowType: "documentation",
          assignedDepartment: `${countryCode} Licensing`,
          prices: [
            { currency: "INR", amountMinorUnits: 999900, taxRateBps: 1800 },
            { currency: "USD", amountMinorUnits: 12900, taxRateBps: 0 },
          ],
          status: "published",
        },
      },
      { upsert: true, new: true }
    );
    servicesUpserted += 1;
  }

  if (parsed.rawRowCount > parsed.rows.length) {
    warnings.push(
      `${parsed.rawRowCount - parsed.rows.length} row(s) skipped due to missing country or service name.`
    );
  }

  batchDoc.summary = {
    filesProcessed: parsed.sheetNames.length,
    questionsParsed: 0,
    questionsInserted: 0,
    questionsDeduplicated: 0,
    examsUpserted: 0,
    servicesUpserted,
    warningCount: warnings.length,
    errorCount: errors.length,
  };
  batchDoc.fileLogs = [
    {
      fileName: path.basename(params.filePath),
      fileChecksum: null,
      detectedFormat: "excel_workbook",
      countryCode: null,
      authorityCode: null,
      examCategory: null,
      bucket: null,
      difficultyTier: null,
      examCode: null,
      priceInrMinor: 999900,
      validityDays: 120,
      questionsFound: parsed.rows.length,
      validRecords: parsed.rows.length,
      invalidRecords: parsed.rawRowCount - parsed.rows.length,
      missingAnswers: 0,
      embeddedImagesCount: 0,
      clinicalCasesUpserted: 0,
      questionsInserted: 0,
      duplicatesSkipped: 0,
      servicesUpserted,
      warnings,
      errors,
      status: warnings.length > 0 ? "partial" : "imported",
    },
  ];
  batchDoc.status = warnings.length > 0 ? "completed_with_warnings" : "completed";
  batchDoc.completedAt = new Date();
  await batchDoc.save();

  if (params.triggeredByUserId) {
    await recordAuditLog({
      actorUserId: params.triggeredByUserId,
      actorAccountType: "admin",
      action: "EXCEL_CATALOGUE_IMPORTED",
      resourceType: "import_batch",
      resourceId: batchDoc.batchCode,
      metadata: batchDoc.summary,
    });
  }

  return batchDoc.toObject();
}
