import crypto from "crypto";
import { ClinicalCaseModel } from "../models/clinicalCase.model";
import { ExaminationModel } from "../models/examination.model";
import { ExaminationProfileModel } from "../models/examinationProfile.model";
import {
  EXAM_CATEGORIES,
  PackageItemModel,
  type ExamCategory,
} from "../models/packageItem.model";
import { QuestionModel } from "../models/question.model";
import { buildFrozenQuestionSnapshots } from "../../modules/examinations/examinations.routes";

const TIER_CONFIG = [
  { tier: "Essential" as const, mocks: 1, validityDays: 30 },
  { tier: "Advanced" as const, mocks: 3, validityDays: 60 },
  { tier: "Professional" as const, mocks: 5, validityDays: 90 },
  { tier: "Elite" as const, mocks: 10, validityDays: 180 },
];

const PRICING_MATRIX: Record<
  ExamCategory,
  { inrPaise: number[]; usdCents: number[]; label: string; scopeNote: string }
> = {
  NPTE: {
    label: "NPTE",
    inrPaise: [99900, 249900, 399900, 699900],
    usdCents: [1900, 4900, 7900, 12900],
    scopeNote: "5-section CBT simulation inspired by FSBPT format.",
  },
  CPTE_WRITTEN: {
    label: "CPTE Written",
    inrPaise: [99900, 249900, 399900, 699900],
    usdCents: [1900, 4900, 7900, 12900],
    scopeNote: "Written Theory component only; complete CPTE also contains an oral assessment.",
  },
  APC_WRITTEN: {
    label: "APC Written",
    inrPaise: [99900, 249900, 399900, 699900],
    usdCents: [1900, 4900, 7900, 12900],
    scopeNote: "Written Theory preparation only (2-paper case format); clinical assessment excluded.",
  },
  DHA: {
    label: "DHA",
    inrPaise: [59900, 149900, 249900, 399900],
    usdCents: [1200, 2900, 4900, 7900],
    scopeNote: "Prometric-style DHA physiotherapy simulation.",
  },
  DOH: {
    label: "DOH",
    inrPaise: [59900, 149900, 249900, 399900],
    usdCents: [1200, 2900, 4900, 7900],
    scopeNote: "Independent Pearson VUE-style Abu Dhabi DOH simulation.",
  },
  MOHAP: {
    label: "MOHAP",
    inrPaise: [59900, 149900, 249900, 399900],
    usdCents: [1200, 2900, 4900, 7900],
    scopeNote: "Independent Prometric-style UAE MOHAP simulation.",
  },
};

const EXAM_PROFILES_SEED = [
  {
    examCategory: "NPTE" as const,
    displayName: "USA – NPTE-PT Practice Simulation",
    testingProvider: "FSBPT / Prometric",
    officialReferenceUrl: "https://www.fsbpt.org/demoexam",
    dateReviewed: "2026-12-05",
    layoutProfile: "npte_fsbpt" as const,
    defaultQuestionCount: 225,
    defaultDurationMinutes: 300,
    defaultSectionsCount: 5,
    defaultPaperCount: 1,
    navigationRules: "Section-locked navigation; submitting a section locks prior items permanently.",
    breakPolicy: "Scheduled break permitted after Section 2.",
    permittedTools: ["Flag for Review", "Clinical Exhibits", "Section Timer"],
    scopeNote: "Independent FSBPT-inspired CBT simulation; raw scores only.",
  },
  {
    examCategory: "DHA" as const,
    displayName: "Dubai – DHA Prometric Practice Simulation",
    testingProvider: "Prometric",
    officialReferenceUrl: "https://www.prometric.com/exams/dha",
    dateReviewed: "2026-12-05",
    layoutProfile: "dha_prometric" as const,
    defaultQuestionCount: 150,
    defaultDurationMinutes: 180,
    defaultSectionsCount: 1,
    defaultPaperCount: 1,
    navigationRules: "Previous, Next, Flag, and Review grid controls.",
    breakPolicy: "Unscheduled breaks count against countdown timer.",
    permittedTools: ["Flag for Review", "Grid Review"],
    scopeNote: "Configurable Prometric-style DHA workspace.",
  },
  {
    examCategory: "DOH" as const,
    displayName: "Abu Dhabi – DOH Pearson VUE Practice Simulation",
    testingProvider: "Pearson VUE",
    officialReferenceUrl: "https://www.pearsonvue.com/us/en/doh.html",
    dateReviewed: "2026-12-05",
    layoutProfile: "doh_pearson_vue" as const,
    defaultQuestionCount: 150,
    defaultDurationMinutes: 180,
    defaultSectionsCount: 1,
    defaultPaperCount: 1,
    navigationRules: "Question navigator with review screen and termination confirmation.",
    breakPolicy: "Unscheduled breaks count against countdown timer.",
    permittedTools: ["Highlight", "Answer Elimination", "Clinical Exhibits", "Flag for Review"],
    scopeNote: "Independent Abu Dhabi DOH blueprint and scoring.",
  },
  {
    examCategory: "CPTE_WRITTEN" as const,
    displayName: "Canada – CPTE Written Practice Simulation",
    testingProvider: "CAPR (risr/assess)",
    officialReferenceUrl: "https://demo.capr.assess.risr.global/",
    dateReviewed: "2026-12-05",
    layoutProfile: "cpte_risr" as const,
    defaultQuestionCount: 100,
    defaultDurationMinutes: 150,
    defaultSectionsCount: 1,
    defaultPaperCount: 1,
    navigationRules: "Three-panel layout (Navigator | Persistent Clinical Vignette | Question & Options).",
    breakPolicy: "Continuous 150-minute session.",
    permittedTools: ["Flagging", "Notes", "Highlight", "Answer Elimination", "Overview"],
    scopeNote: "Written Theory component only. Complete CPTE also contains an oral assessment.",
  },
  {
    examCategory: "APC_WRITTEN" as const,
    displayName: "Australia – APC Written Practice Simulation",
    testingProvider: "Australian Physiotherapy Council",
    officialReferenceUrl: "https://cdn.physiocouncil.com.au/assets/volumes/downloads/Written-Assessment-Information-Booklet.pdf",
    dateReviewed: "2026-12-05",
    layoutProfile: "apc_case_papers" as const,
    defaultQuestionCount: 120,
    defaultDurationMinutes: 240,
    defaultSectionsCount: 2,
    defaultPaperCount: 2,
    navigationRules: "Two papers (60 questions, 2 hours per paper) with persistent left clinical case panel.",
    breakPolicy: "Break between Paper 1 and Paper 2; Paper 1 locks on completion.",
    permittedTools: ["Back/Review/Next", "Clinical Findings & Investigations Panel", "Paper Lock"],
    scopeNote: "Written Theory scope only.",
  },
  {
    examCategory: "MOHAP" as const,
    displayName: "UAE – MOHAP Prometric Practice Simulation",
    testingProvider: "Prometric",
    officialReferenceUrl: "https://www.prometric.com/exams/emoh/",
    dateReviewed: "2026-12-05",
    layoutProfile: "mohap_prometric" as const,
    defaultQuestionCount: 150,
    defaultDurationMinutes: 180,
    defaultSectionsCount: 1,
    defaultPaperCount: 1,
    navigationRules: "Independent Prometric-style navigation and final confirmation.",
    breakPolicy: "Continuous countdown timer.",
    permittedTools: ["Flag for Review", "Review Screen"],
    scopeNote: "Independent UAE MOHAP taxonomy and configuration.",
  },
];

function hashQuestion(text: string, opts: { key: string; text: string }[]): string {
  return crypto
    .createHash("sha256")
    .update(`${text.trim().toLowerCase()}|${opts.map((o) => o.text.trim().toLowerCase()).join("|")}`)
    .digest("hex");
}

export async function seedM3Data(): Promise<void> {
  // 1. Seed Section 21 Draft Paid Packages + Published Free Diagnostics
  for (const cat of EXAM_CATEGORIES) {
    const info = PRICING_MATRIX[cat];
    for (let i = 0; i < TIER_CONFIG.length; i += 1) {
      const cfg = TIER_CONFIG[i];
      const code = `${cat}-${cfg.tier.toUpperCase()}`;
      await PackageItemModel.updateOne(
        { code },
        {
          $setOnInsert: {
            code,
            name: `${info.label} – ${cfg.tier} (${cfg.mocks} Mock${cfg.mocks > 1 ? "s" : ""})`,
            tier: cfg.tier,
            examCategory: cat,
            mockCredits: cfg.mocks,
            validityDays: cfg.validityDays,
            prices: [
              { currency: "INR", amountMinorUnits: info.inrPaise[i], taxRateBps: 1800 },
              { currency: "USD", amountMinorUnits: info.usdCents[i], taxRateBps: 0 },
            ],
            includedServiceCodes: [],
            deliverables: [
              `${cfg.mocks} full-length ${info.label} CBT mock examination credit(s)`,
              "Server-authoritative timing & detailed subject/topic analytics",
              "Post-submission clinical rationales",
            ],
            exclusions: [info.scopeNote, "Official regulatory authority fees excluded"],
            isFreeDiagnostic: false,
            clinicallyVerified: false,
            status: "draft",
          },
        },
        { upsert: true }
      );
    }

    const diagCode = `DIAG-${cat}`;
    await PackageItemModel.updateOne(
      { code: diagCode },
      {
        $setOnInsert: {
          code: diagCode,
          name: `${info.label} – Baseline Diagnostic Assessment`,
          tier: "Diagnostic",
          examCategory: cat,
          mockCredits: 1,
          validityDays: 90,
          prices: [
            { currency: "INR", amountMinorUnits: 49900, taxRateBps: 1800 },
            { currency: "USD", amountMinorUnits: 900, taxRateBps: 0 },
          ],
          includedServiceCodes: [],
          deliverables: [`1 paid ${info.label} diagnostic practice assessment`, "Instant post-exam analytics"],
          exclusions: [info.scopeNote],
          isFreeDiagnostic: false,
          clinicallyVerified: true,
          status: "published",
        },
      },
      { upsert: true }
    );
  }

  // 2. Seed 6 Official Examination Profiles
  for (const profile of EXAM_PROFILES_SEED) {
    await ExaminationProfileModel.updateOne(
      { examCategory: profile.examCategory },
      { $set: profile },
      { upsert: true }
    );
  }

  // 3. Seed Approved Clinical Cases & Sample Diagnostic Questions across all 6 Exams
  const cpteCase = await ClinicalCaseModel.findOneAndUpdate(
    { caseCode: "CASE-CPTE-001" },
    {
      $setOnInsert: {
        caseCode: "CASE-CPTE-001",
        examCategory: "CPTE_WRITTEN",
        title: "Post-Stroke Inpatient Mobility Assessment",
        patientDemographics: "64-year-old male, Day 5 post left MCA ischemic stroke",
        clinicalVignette:
          "A 64-year-old male presents with right hemiparesis (3/5 lower extremity, 2/5 upper extremity), mild expressive aphasia, and orthostatic blood pressure drops upon initial sitting at edge of bed.",
        clinicalFindings: "Resting BP 134/82 mmHg supine; drops to 104/68 mmHg after 2 minutes sitting with mild dizziness.",
        investigations: "CT Head confirms left MCA territory infarct; ECG normal sinus rhythm.",
        approvalStatus: "approved",
        version: 1,
      },
    },
    { upsert: true, new: true }
  );

  const apcCase = await ClinicalCaseModel.findOneAndUpdate(
    { caseCode: "CASE-APC-001" },
    {
      $setOnInsert: {
        caseCode: "CASE-APC-001",
        examCategory: "APC_WRITTEN",
        title: "Acute Thoracic Back Pain with Red Flags",
        patientDemographics: "58-year-old female presenting to private physiotherapy clinic",
        clinicalVignette:
          "Reports 4 weeks of progressive mid-thoracic pain unresponsive to rest, night pain waking her at 2 AM, unexplained 5 kg weight loss over 2 months, and history of breast carcinoma 6 years ago.",
        clinicalFindings: "Localized percussion tenderness over T6 spinous process; normal lower limb myotomes.",
        investigations: "No recent spinal imaging available.",
        approvalStatus: "approved",
        version: 1,
      },
    },
    { upsert: true, new: true }
  );

  const sampleQuestionsSeed = [
    {
      questionCode: "Q-NPTE-001",
      examCategories: ["NPTE", "DHA"] as ExamCategory[],
      countryCode: "US",
      subject: "Musculoskeletal",
      topic: "Knee Ligament Injury",
      clinicalSystem: "Musculoskeletal System",
      difficulty: "moderate" as const,
      questionType: "standalone" as const,
      clinicalCaseId: null,
      questionText:
        "A 22-year-old basketball player reports an audible pop and immediate knee joint effusion after a non-contact pivoting deceleration. Which special test provides the highest diagnostic sensitivity for the suspected injury in the acute phase?",
      options: [
        { key: "A", text: "Lachman test" },
        { key: "B", text: "McMurray test" },
        { key: "C", text: "Posterior drawer test" },
        { key: "D", text: "Ober test" },
      ],
      correctOptionKey: "A",
      correctRationale:
        "The Lachman test (performed at 20–30 degrees of knee flexion) has the highest sensitivity for acute anterior cruciate ligament (ACL) tear because hamstring spasm and effusion limit 90-degree flexion.",
    },
    {
      questionCode: "Q-NPTE-002",
      examCategories: ["NPTE", "DOH", "MOHAP"] as ExamCategory[],
      countryCode: "US",
      subject: "Cardiopulmonary",
      topic: "Exercise Contraindications",
      clinicalSystem: "Cardiovascular & Pulmonary",
      difficulty: "moderate" as const,
      questionType: "standalone" as const,
      clinicalCaseId: null,
      questionText:
        "During Phase I inpatient cardiac rehabilitation ambulation, which finding requires immediate termination of the exercise session?",
      options: [
        { key: "A", text: "Systolic BP increase of 18 mmHg from resting baseline" },
        { key: "B", text: "Systolic BP drop of 15 mmHg below resting baseline with dizziness" },
        { key: "C", text: "Heart rate increase of 20 bpm above resting rate" },
        { key: "D", text: "Borg RPE rating of 11/20" },
      ],
      correctOptionKey: "B",
      correctRationale:
        "A drop in systolic blood pressure >10 mmHg below baseline accompanied by symptoms of ischemia or dizziness indicates inadequate cardiac output and is an absolute stop criterion.",
    },
    {
      questionCode: "Q-CPTE-001",
      examCategories: ["CPTE_WRITTEN"] as ExamCategory[],
      countryCode: "CA",
      subject: "Neurology",
      topic: "Post-Stroke Mobilization",
      clinicalSystem: "Neuromuscular System",
      difficulty: "moderate" as const,
      questionType: "case_based" as const,
      clinicalCaseId: cpteCase._id,
      questionText:
        "Based on the patient's hemodynamic response during edge-of-bed sitting, what is the MOST appropriate immediate physiotherapy action?",
      options: [
        { key: "A", text: "Return the patient to a semi-recumbent position, monitor vitals, and implement gradual head-of-bed elevation" },
        { key: "B", text: "Proceed immediately to standing pivot transfer with two-person assist" },
        { key: "C", text: "Administer oral antihypertensive medication before continuing" },
        { key: "D", text: "Discontinue all physiotherapy for 14 days" },
      ],
      correctOptionKey: "A",
      correctRationale:
        "A systolic drop >=20 mmHg with dizziness indicates symptomatic orthostatic hypotension; safely lowering the patient, monitoring vitals, and using graded elevation prevents syncope and cerebral hypoperfusion.",
    },
    {
      questionCode: "Q-APC-001",
      examCategories: ["APC_WRITTEN"] as ExamCategory[],
      countryCode: "AU",
      subject: "Clinical Safety & Red Flags",
      topic: "Spinal Malignancy Screening",
      clinicalSystem: "Musculoskeletal System",
      difficulty: "hard" as const,
      questionType: "case_based" as const,
      clinicalCaseId: apcCase._id,
      questionText:
        "Given the clinical history and examination findings, what is the priority management decision?",
      options: [
        { key: "A", text: "Perform thoracic grade IV joint mobilization to reduce stiffness" },
        { key: "B", text: "Defer manual therapy and refer promptly to a medical practitioner for urgent investigation" },
        { key: "C", text: "Prescribe high-load thoracic extension strengthening" },
        { key: "D", text: "Apply therapeutic ultrasound over T6" },
      ],
      correctOptionKey: "B",
      correctRationale:
        "History of breast cancer, unexplained weight loss, unrelenting night pain, and localized bony tenderness are major red flags for spinal metastasis requiring urgent medical referral before any manual therapy.",
    },
    {
      questionCode: "Q-APC-002",
      examCategories: ["APC_WRITTEN", "DHA", "DOH", "MOHAP"] as ExamCategory[],
      countryCode: "AU",
      subject: "Neurology",
      topic: "Cauda Equina Syndrome",
      clinicalSystem: "Neuromuscular System",
      difficulty: "hard" as const,
      questionType: "standalone" as const,
      clinicalCaseId: null,
      questionText:
        "Which combination of clinical features requires immediate emergency surgical referral for suspected Cauda Equina Syndrome?",
      options: [
        { key: "A", text: "Unilateral L5 dermatome paresthesia improving with prone extension" },
        { key: "B", text: "Saddle anesthesia, new-onset urinary retention, and bilateral lower extremity weakness" },
        { key: "C", text: "Morning lumbar stiffness lasting 20 minutes" },
        { key: "D", text: "Localized piriformis tenderness on palpation" },
      ],
      correctOptionKey: "B",
      correctRationale:
        "Saddle anesthesia paired with acute bladder dysfunction and progressive neurological deficit constitutes a surgical emergency (Cauda Equina Syndrome).",
    },
  ];

  const questionIdsByCode = new Map<string, unknown>();
  for (const q of sampleQuestionsSeed) {
    const contentHash = hashQuestion(q.questionText, q.options);
    const saved = await QuestionModel.findOneAndUpdate(
      { questionCode: q.questionCode },
      {
        $setOnInsert: {
          ...q,
          approvalStatus: "approved",
          contentHash,
          version: 1,
          lastReviewedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
    questionIdsByCode.set(q.questionCode, saved._id);
  }

  // 4. Seed 6 Published Paid Diagnostic Simulations (no free mock tests)
  const diagnosticExams = [
    {
      examCode: "NPTE-DIAG-01",
      title: "NPTE-PT Baseline Diagnostic Simulation (2-Section Sample)",
      examCategory: "NPTE" as const,
      layoutProfile: "npte_fsbpt" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "Section 1 — Musculoskeletal",
          durationSeconds: 900,
          lockOnSubmit: true,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-NPTE-001")],
        },
        {
          sectionIndex: 1,
          title: "Section 2 — Cardiopulmonary",
          durationSeconds: 900,
          lockOnSubmit: true,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-NPTE-002")],
        },
      ],
      allowNotes: false,
    },
    {
      examCode: "DHA-DIAG-01",
      title: "DHA Prometric Baseline Diagnostic Simulation",
      examCategory: "DHA" as const,
      layoutProfile: "dha_prometric" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "DHA Clinical Practice",
          durationSeconds: 900,
          lockOnSubmit: false,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-NPTE-001"), questionIdsByCode.get("Q-APC-002")],
        },
      ],
      allowNotes: false,
    },
    {
      examCode: "DOH-DIAG-01",
      title: "DOH Abu Dhabi Pearson VUE Baseline Diagnostic Simulation",
      examCategory: "DOH" as const,
      layoutProfile: "doh_pearson_vue" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "DOH Physiotherapy Assessment",
          durationSeconds: 900,
          lockOnSubmit: false,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-NPTE-002"), questionIdsByCode.get("Q-APC-002")],
        },
      ],
      allowNotes: false,
    },
    {
      examCode: "CPTE-DIAG-01",
      title: "CPTE Written Baseline Diagnostic Simulation (3-Panel Vignette)",
      examCategory: "CPTE_WRITTEN" as const,
      layoutProfile: "cpte_risr" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "CPTE Written Theory",
          durationSeconds: 900,
          lockOnSubmit: false,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-CPTE-001")],
        },
      ],
      allowNotes: true,
    },
    {
      examCode: "APC-DIAG-01",
      title: "APC Written Baseline Diagnostic Simulation (2-Paper Case Format)",
      examCategory: "APC_WRITTEN" as const,
      layoutProfile: "apc_case_papers" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "Paper 1 — Clinical Screening",
          durationSeconds: 900,
          lockOnSubmit: true,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-APC-001")],
        },
        {
          sectionIndex: 1,
          title: "Paper 2 — Neurological Safety",
          durationSeconds: 900,
          lockOnSubmit: true,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-APC-002")],
        },
      ],
      allowNotes: false,
    },
    {
      examCode: "MOHAP-DIAG-01",
      title: "MOHAP UAE Prometric Baseline Diagnostic Simulation",
      examCategory: "MOHAP" as const,
      layoutProfile: "mohap_prometric" as const,
      sections: [
        {
          sectionIndex: 0,
          title: "MOHAP Clinical Core",
          durationSeconds: 900,
          lockOnSubmit: false,
          breakAfterSeconds: 0,
          questionIds: [questionIdsByCode.get("Q-NPTE-002"), questionIdsByCode.get("Q-APC-002")],
        },
      ],
      allowNotes: false,
    },
  ];

  const COUNTRY_MAP: Record<string, string> = {
    NPTE: "US",
    DHA: "AE",
    DOH: "AE",
    MOHAP: "AE",
    CPTE_WRITTEN: "CA",
    APC_WRITTEN: "AU",
  };

  for (const d of diagnosticExams) {
    const existing = await ExaminationModel.findOne({ examCode: d.examCode }).lean();
    if (existing) continue;

    const snapshot = await buildFrozenQuestionSnapshots(d.sections, new Set());
    const totalDurationSeconds = d.sections.reduce((acc, s) => acc + s.durationSeconds, 0);

    await ExaminationModel.create({
      examCode: d.examCode,
      title: d.title,
      examCategory: d.examCategory,
      countryCode: COUNTRY_MAP[d.examCategory] || "US",
      bucket: 1,
      difficultyTier: "moderate",
      validityDays: 90,
      prices: [
        { currency: "INR", amountMinorUnits: 49900, taxRateBps: 1800 },
        { currency: "USD", amountMinorUnits: 900, taxRateBps: 0 },
      ],
      layoutProfile: d.layoutProfile,
      mode: "authentic",
      isFreeDiagnostic: false,
      version: 1,
      status: "published",
      sections: d.sections,
      totalDurationSeconds,
      allowQuestionTimerVisibility: true,
      allowBackNavigation: true,
      allowFlagging: true,
      allowHighlight: true,
      allowElimination: true,
      allowNotes: d.allowNotes,
      internalBenchmarkPercent: 65,
      publishedSnapshotAt: new Date(),
      frozenQuestionsSnapshot: snapshot,
    });
  }
}
