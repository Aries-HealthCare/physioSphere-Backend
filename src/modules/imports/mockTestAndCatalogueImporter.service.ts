import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Types } from "mongoose";
import { recordAuditLog } from "../../database/models/auditLog.model";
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

export async function importXmlMockTestDirectory(params: {
  directoryPath: string;
  triggeredByUserId?: string | null;
}) {
  const resolvedDir = path.resolve(params.directoryPath);
  if (!fs.existsSync(resolvedDir)) {
    throw new Error(`XML import directory does not exist: ${resolvedDir}`);
  }

  const xmlFiles = fs
    .readdirSync(resolvedDir)
    .filter((name) => name.toLowerCase().endsWith(".xml"))
    .sort((a, b) => a.localeCompare(b));

  const batchCode = `IMP-XML-${Date.now().toString(36).toUpperCase()}`;
  const batchDoc = await ImportBatchModel.create({
    batchCode,
    importType: "moodle_xml_mock_tests",
    sourcePath: resolvedDir,
    triggeredByUserId: (params.triggeredByUserId as Types.ObjectId | undefined) ?? null,
    status: "completed",
  });

  const fileLogs: IImportFileLog[] = [];
  let totalQuestionsParsed = 0;
  let totalQuestionsInserted = 0;
  let totalDeduplicated = 0;
  let totalExamsUpserted = 0;
  let totalServicesUpserted = 0;
  let totalWarnings = 0;
  let totalErrors = 0;

  for (const fileName of xmlFiles) {
    const filePath = path.join(resolvedDir, fileName);
    const meta = classifyXmlMockTestFilename(fileName);
    const warnings: string[] = [];
    const errors: string[] = [];

    let questionsFound = 0;
    let questionsInserted = 0;
    let duplicatesSkipped = 0;
    let servicesUpserted = 0;

    try {
      const content = fs.readFileSync(filePath, "utf8");
      const parsed = parseMoodleXml(content, {
        examCategories: [meta.examCategory],
        countryCode: meta.countryCode,
        subject: "General Physiotherapy",
        topic: `Bucket ${meta.bucket} ${meta.difficultyTier}`,
        clinicalSystem: "Multi-System Clinical",
        difficulty: meta.questionDifficulty,
        codePrefix: meta.examCode,
      });

      questionsFound = parsed.questions.length;
      totalQuestionsParsed += questionsFound;

      for (const parseErr of parsed.errors) {
        errors.push(`Q#${parseErr.index}: ${parseErr.reason}`);
      }

      const linkedQuestionIds: Types.ObjectId[] = [];

      for (const q of parsed.questions) {
        const contentHash = computeContentHash(q.questionText, q.options);
        const existing = await QuestionModel.findOne({ contentHash })
          .select("_id examCategories")
          .lean();

        if (existing) {
          duplicatesSkipped += 1;
          totalDeduplicated += 1;
          linkedQuestionIds.push(existing._id as Types.ObjectId);
          if (!existing.examCategories.includes(meta.examCategory)) {
            await QuestionModel.updateOne(
              { _id: existing._id },
              { $addToSet: { examCategories: meta.examCategory } }
            );
          }
          continue;
        }

        const safeCode = `${meta.examCode}-${crypto
          .createHash("md5")
          .update(contentHash)
          .digest("hex")
          .slice(0, 8)
          .toUpperCase()}`;

        const createdQ = await QuestionModel.create({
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
          questionType: q.questionType,
          questionText: q.questionText,
          options: q.options,
          correctOptionKey: q.correctOptionKey,
          correctRationale: q.correctRationale,
          distractorExplanations: q.distractorExplanations,
          clinicalReferences: q.clinicalReferences,
          mediaUrls: q.mediaUrls,
          isAiDraft: false,
          approvalStatus: "approved",
          lastReviewedAt: new Date(),
          blueprintTag: `Bucket-${meta.bucket}`,
          contentHash,
        });

        questionsInserted += 1;
        totalQuestionsInserted += 1;
        linkedQuestionIds.push(createdQ._id as Types.ObjectId);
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

        const snapshot = await buildFrozenQuestionSnapshots(sections, new Set());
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
              importBatchId: batchDoc._id,
              layoutProfile: meta.layoutProfile,
              mode: "authentic",
              isFreeDiagnostic: false,
              status: "published",
              sections,
              totalDurationSeconds,
              publishedSnapshotAt: new Date(),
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
              status: "published",
            },
          },
          { upsert: true, new: true }
        );
        servicesUpserted = 1;
        totalServicesUpserted += 1;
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
      countryCode: meta.countryCode,
      examCategory: meta.examCategory,
      bucket: meta.bucket,
      difficultyTier: meta.difficultyTier,
      examCode: meta.examCode,
      priceInrMinor: meta.prices[0]?.amountMinorUnits ?? null,
      validityDays: meta.validityDays,
      questionsFound,
      questionsInserted,
      duplicatesSkipped,
      servicesUpserted,
      warnings,
      errors,
      status:
        errors.length > 0 && questionsFound === 0
          ? "failed"
          : errors.length > 0 || warnings.length > 0
          ? "partial"
          : "imported",
    });
  }

  batchDoc.summary = {
    filesProcessed: xmlFiles.length,
    questionsParsed: totalQuestionsParsed,
    questionsInserted: totalQuestionsInserted,
    questionsDeduplicated: totalDeduplicated,
    examsUpserted: totalExamsUpserted,
    servicesUpserted: totalServicesUpserted,
    warningCount: totalWarnings,
    errorCount: totalErrors,
  };
  batchDoc.fileLogs = fileLogs;
  batchDoc.status =
    totalErrors > 0 || totalWarnings > 0 ? "completed_with_warnings" : "completed";
  batchDoc.completedAt = new Date();
  await batchDoc.save();

  if (params.triggeredByUserId) {
    await recordAuditLog({
      actorUserId: params.triggeredByUserId,
      actorAccountType: "admin",
      action: "XML_MOCK_BATCH_IMPORTED",
      resourceType: "import_batch",
      resourceId: batchDoc.batchCode,
      metadata: batchDoc.summary,
    });
  }

  return batchDoc.toObject();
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
      countryCode: null,
      examCategory: null,
      bucket: null,
      difficultyTier: null,
      examCode: null,
      priceInrMinor: 999900,
      validityDays: 120,
      questionsFound: parsed.rows.length,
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
