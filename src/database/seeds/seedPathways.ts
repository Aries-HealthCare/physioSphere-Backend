import { CountryModel } from "../models/country.model";
import { LicensingAuthorityModel } from "../models/licensingAuthority.model";
import {
  PathwayTemplateModel,
  type IPathwayDependency,
  type IPathwayStageDef,
} from "../models/pathwayTemplate.model";
import { SopStandardModel } from "../models/sopStandard.model";
import { SystemSettingModel } from "../models/systemSetting.model";

const COUNTRIES_SEED = [
  {
    code: "UK",
    name: "United Kingdom",
    region: "UK & Europe",
    flagCode: "gb",
    summary: "Direct HCPC international registration pathway without a written licensure exam.",
    careerOverview: "Practice within NHS Trusts or private MSK/neuro clinics once HCPC registered.",
    displayOrder: 1,
  },
  {
    code: "US",
    name: "United States",
    region: "North America",
    flagCode: "us",
    summary: "State-board credentialing, FCCPT/FSBPT eligibility, and the NPTE-PT licensing exam.",
    careerOverview: "High demand across outpatient orthopaedics, acute hospitals, and home health.",
    displayOrder: 2,
  },
  {
    code: "CA",
    name: "Canada",
    region: "North America",
    flagCode: "ca",
    summary: "CAPR credential evaluation followed by the Canadian Physiotherapy Examination (CPTE).",
    careerOverview: "Strong provincial opportunities across Ontario, British Columbia, and Alberta.",
    displayOrder: 3,
  },
  {
    code: "AU",
    name: "Australia",
    region: "Australia",
    flagCode: "au",
    summary: "Australian Physiotherapy Council (APC) assessment pathway toward Ahpra registration.",
    careerOverview: "Established clinical autonomy in hospital, sports, and community rehabilitation.",
    displayOrder: 4,
  },
  {
    code: "IE",
    name: "Ireland",
    region: "UK & Europe",
    flagCode: "ie",
    summary: "Two-step CORU Qualification Recognition followed by CORU Physiotherapy Registration.",
    careerOverview: "HSE public health service and private clinic roles across Ireland.",
    displayOrder: 5,
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    region: "Middle East",
    flagCode: "ae",
    summary: "Independent Emirate licensing via DHA (Dubai), DOH (Abu Dhabi), or MOHAP (UAE).",
    careerOverview: "Rapidly growing international healthcare hubs with tax-free clinical compensation.",
    displayOrder: 6,
  },
];

const AUTHORITIES_SEED = [
  {
    code: "HCPC",
    countryCode: "UK",
    name: "Health and Care Professions Council",
    examName: null,
    serviceScopeNote:
      "Documentation, Course Information Form, Experience Letter drafting, and Standards of Proficiency mapping.",
    academicEligibility: "Recognised Physiotherapy Degree (BPT / MPT) comparable to UK Honours level.",
    experienceRequirements: "Clinical internship and post-qualification experience strengthen SOP mapping.",
    englishRequirements: "IELTS 7.0 overall (min 6.5 per band) or TOEFL iBT 100 (or UK-taught exemption).",
    examinationRequirements: "No written licensure exam; competency assessed via international scrutiny dossier.",
    documentationRequirements: "Course Information Form, Degree, Transcripts, SOP Mapping, Experience Letters.",
    estimatedTimeline: "4–8 months (regulatory scrutiny subject to HCPC queues).",
    officialAuthorityFees: "HCPC International Scrutiny Fee + Registration Fee (paid directly to HCPC in GBP).",
    physioSphereServiceSummary:
      "Profile assessment, CIF assistance, experience letters, HCPC SOP mapping, and application review.",
    officialLinks: [
      { label: "HCPC International Registration", url: "https://www.hcpc-uk.org/registration/getting-on-the-register/international-applications/" },
    ],
  },
  {
    code: "FSBPT",
    countryCode: "US",
    name: "Federation of State Boards of Physical Therapy",
    examName: "NPTE-PT",
    serviceScopeNote: "State eligibility, credential evaluation guidance, NPTE coaching, and mock tests.",
    academicEligibility: "Substantially equivalent entry-level PT degree verified via FCCPT / IERF / ICD.",
    experienceRequirements: "Depends on state board; academic coursework equivalence is primary.",
    englishRequirements: "TOEFL iBT required by most US state boards unless exempted.",
    examinationRequirements: "NPTE-PT (225 questions, 5 sections, 5 hours) + State Jurisprudence where required.",
    documentationRequirements: "Degree, Transcripts, Course Syllabi, State Registration Verification.",
    estimatedTimeline: "9–16 months including credential evaluation and exam scheduling.",
    officialAuthorityFees: "FCCPT Credential Evaluation + FSBPT NPTE Exam Fee + State Board Fee (USD).",
    physioSphereServiceSummary:
      "State selection, credentialing assistance, NPTE theory coaching, mock tests, and readiness review.",
    officialLinks: [{ label: "FSBPT NPTE Demo & Info", url: "https://www.fsbpt.org/demoexam" }],
  },
  {
    code: "CAPR",
    countryCode: "CA",
    name: "Canadian Alliance of Physiotherapy Regulators",
    examName: "CPTE Written",
    serviceScopeNote:
      "PhysioSphere preparation scope covers CPTE Written Theory only. The complete CPTE also includes an oral assessment component.",
    academicEligibility: "CAPR credential evaluation confirming substantial equivalence to Canadian PT education.",
    experienceRequirements: "Supervised internship and registration standing verified during CAPR credentialling.",
    englishRequirements: "IELTS / CELPIP / TOEFL meeting CAPR language fluency policy.",
    examinationRequirements:
      "CPTE Written component (100 questions, 150 minutes) plus separate oral assessment component administered by CAPR.",
    documentationRequirements: "Degree, Transcripts, University Direct Verification, Language Proof.",
    estimatedTimeline: "8–14 months depending on CAPR credentialling queue.",
    officialAuthorityFees: "CAPR Credentialing + Exam Fees (CAD, paid directly to CAPR).",
    physioSphereServiceSummary:
      "CAPR credentialling guidance, written theory coaching, written mock tests, and provincial registration roadmap.",
    officialLinks: [{ label: "CAPR CPTE Assessment Demo", url: "https://demo.capr.assess.risr.global/" }],
  },
  {
    code: "APC",
    countryCode: "AU",
    name: "Australian Physiotherapy Council",
    examName: "APC Written",
    serviceScopeNote:
      "PhysioSphere preparation scope for APC covers Written Theory only (clinical assessment is outside current service scope).",
    academicEligibility: "Eligibility Assessment confirming recognised physiotherapy qualification and clinical hours.",
    experienceRequirements: "Post-graduation registration / good standing depending on APC pathway stream.",
    englishRequirements: "OET (Grade B all subtests) or IELTS Academic (7.0 all bands) required by Ahpra.",
    examinationRequirements:
      "APC Written Assessment (2 papers, 60 questions each, 2 hours per paper) followed by APC Clinical Assessment.",
    documentationRequirements: "Degree, Transcripts, Registration Verification, English Test Results.",
    estimatedTimeline: "10–18 months across Eligibility, Written, and Clinical stages.",
    officialAuthorityFees: "APC Eligibility + Written Assessment + Clinical Assessment Fees (AUD).",
    physioSphereServiceSummary:
      "Eligibility assessment guidance, written theory coaching, topic drills, and APC written mock tests.",
    officialLinks: [
      {
        label: "APC Written Assessment Booklet",
        url: "https://cdn.physiocouncil.com.au/assets/volumes/downloads/Written-Assessment-Information-Booklet.pdf",
      },
    ],
  },
  {
    code: "CORU",
    countryCode: "IE",
    name: "CORU – Health and Social Care Professionals",
    examName: null,
    serviceScopeNote:
      "Qualification Recognition and Registration are distinct CORU applications handled sequentially.",
    academicEligibility: "BPT/MPT syllabus demonstrating comparable ECTS/clinical hours to Irish physiotherapy.",
    experienceRequirements: "Clinical placement hours and post-qualification CPD/experience support recognition.",
    englishRequirements: "IELTS Academic 7.0 overall (min 6.5) or OET Grade B required at registration stage.",
    examinationRequirements:
      "No routine exam; CORU may specify an Aptitude Test or Adaptation Period compensation measure if gaps exist.",
    documentationRequirements: "Course Curriculum Syllabi, Transcripts, Degree, Clinical Hours Log, Garda Vetting.",
    estimatedTimeline: "6–12 months across Recognition and Registration.",
    officialAuthorityFees: "CORU Recognition Fee + Registration Fee (EUR, paid directly to CORU).",
    physioSphereServiceSummary:
      "Curriculum documentation, competency mapping, recognition application, conditional compensation-measure & appeal guidance, and separate registration assistance.",
    officialLinks: [{ label: "CORU International Recognition", url: "https://coru.ie/" }],
  },
  {
    code: "DHA",
    countryCode: "AE",
    name: "Dubai Health Authority",
    examName: "DHA Prometric",
    serviceScopeNote: "Sheryan eligibility, DataFlow PSV assistance, and DHA Prometric coaching.",
    academicEligibility: "Recognised Bachelor of Physiotherapy (min 4 years + internship).",
    experienceRequirements: "Typically minimum 2 years post-internship clinical physiotherapy experience.",
    englishRequirements: "No separate IELTS required; Prometric exam is in English.",
    examinationRequirements: "Prometric Computer-Based Test (CBT) for Physiotherapists.",
    documentationRequirements: "Degree, Transcripts, Experience Letters, Good Standing Certificate, Passport.",
    estimatedTimeline: "2–4 months (PSV + Prometric scheduling).",
    officialAuthorityFees: "DHA Application + DataFlow PSV + Prometric Exam Fee (AED / USD).",
    physioSphereServiceSummary: "Eligibility review, PSV assistance, Sheryan guidance, coaching & DHA mock tests.",
    officialLinks: [{ label: "Prometric DHA Portal", url: "https://www.prometric.com/exams/dha" }],
  },
  {
    code: "DOH",
    countryCode: "AE",
    name: "Department of Health – Abu Dhabi",
    examName: "DOH Abu Dhabi",
    serviceScopeNote: "Independent Abu Dhabi TAMM/DOH file prep, DataFlow PSV, and Pearson VUE DOH mock prep.",
    academicEligibility: "Recognised Bachelor/Master of Physiotherapy with clinical internship.",
    experienceRequirements: "Typically minimum 2 years post-qualification clinical experience.",
    englishRequirements: "Exam delivered in English via Pearson VUE.",
    examinationRequirements: "DOH Abu Dhabi Physiotherapy Exam via Pearson VUE.",
    documentationRequirements: "Degree, Transcripts, Experience Letters, Good Standing Certificate, Passport.",
    estimatedTimeline: "2–4 months.",
    officialAuthorityFees: "DOH + DataFlow PSV + Pearson VUE Exam Fee (AED / USD).",
    physioSphereServiceSummary: "Independent DOH eligibility, PSV guidance, Pearson VUE-style mocks, and coaching.",
    officialLinks: [{ label: "Pearson VUE DOH", url: "https://www.pearsonvue.com/us/en/doh.html" }],
  },
  {
    code: "MOHAP",
    countryCode: "AE",
    name: "Ministry of Health & Prevention – UAE",
    examName: "MOHAP UAE",
    serviceScopeNote: "Independent MOHAP Northern Emirates eligibility, PSV, and Prometric coaching.",
    academicEligibility: "Recognised Physiotherapy degree meeting UAE Unified Healthcare Professional PQR.",
    experienceRequirements: "Typically minimum 2 years post-internship clinical experience.",
    englishRequirements: "Exam delivered in English via Prometric.",
    examinationRequirements: "MOHAP Prometric Physiotherapy CBT.",
    documentationRequirements: "Degree, Transcripts, Experience Letters, Good Standing Certificate, Passport.",
    estimatedTimeline: "2–4 months.",
    officialAuthorityFees: "MOHAP + DataFlow PSV + Prometric Exam Fee (AED / USD).",
    physioSphereServiceSummary: "Independent MOHAP eligibility, file prep, PSV guidance, and mock examinations.",
    officialLinks: [{ label: "Prometric MOHAP", url: "https://www.prometric.com/exams/emoh/" }],
  },
];

function makeStage(
  partial: Partial<IPathwayStageDef> &
    Pick<IPathwayStageDef, "stageKey" | "name" | "order" | "description" | "category">
): IPathwayStageDef {
  return {
    isOptional: false,
    isConditional: false,
    parallelGroup: null,
    requiredDocuments: [],
    optionalDocuments: [],
    servicePriceMinorUnits: 0,
    regulatorFeeDisplay: "Official regulator fee paid directly to authority",
    currency: "INR",
    estimatedDuration: "2–4 weeks",
    assignedDepartment: "Licensing",
    approvalRequired: true,
    completionCriteria: "Verified completion",
    studentInstructions: "Review requirements and upload supporting evidence.",
    supportingResources: [],
    position: { x: (partial.order - 1) * 280, y: 120 },
    ...partial,
  };
}

const PATHWAY_TEMPLATES_SEED: {
  templateKey: string;
  countryCode: string;
  authorityCode: string;
  name: string;
  officialReferenceUrl: string;
  scopeLimitationNote: string;
  stages: IPathwayStageDef[];
  dependencies: IPathwayDependency[];
}[] = [
  {
    templateKey: "uk-hcpc",
    countryCode: "UK",
    authorityCode: "HCPC",
    name: "United Kingdom – HCPC International Registration",
    officialReferenceUrl: "https://www.hcpc-uk.org/registration/",
    scopeLimitationNote:
      "PhysioSphere assists with documentation, CIF, experience letters, and HCPC Standards of Proficiency mapping. Final registration decisions rest solely with HCPC.",
    stages: [
      makeStage({ stageKey: "profile_assessment", name: "Profile Assessment", order: 1, category: "administrative", description: "Evaluate degree, clinical hours, and English eligibility.", requiredDocuments: ["degree_certificate", "academic_transcripts"] }),
      makeStage({ stageKey: "cif_assistance", name: "Course Information Form Assistance", order: 2, category: "documentation", description: "Structured preparation of academic syllabus & clinical hours for HCPC CIF.", requiredDocuments: ["course_information_form", "curriculum_documentation"] }),
      makeStage({ stageKey: "experience_letters", name: "Experience Letter Drafting", order: 3, category: "documentation", description: "Draft and verify role-aligned clinical experience letters.", isConditional: true, requiredDocuments: ["experience_letters"] }),
      makeStage({ stageKey: "sop_mapping", name: "Standards of Proficiency Mapping", order: 4, category: "documentation", description: "Evidence mapping across official HCPC physiotherapy standards grounded in verified documents.", requiredDocuments: ["sop_mapping"] }),
      makeStage({ stageKey: "document_review", name: "Document Review & Dossier QA", order: 5, category: "administrative", description: "Internal QA review of complete HCPC submission dossier." }),
      makeStage({ stageKey: "complete_application", name: "Complete Application Assistance", order: 6, category: "administrative", description: "Guidance through HCPC portal submission and scrutiny fee payment." }),
      makeStage({ stageKey: "conditional_case_study", name: "Conditional Case Study / Further Info", order: 7, category: "credential_evaluation", isOptional: true, isConditional: true, description: "Conditional support if HCPC requests further information or case study evidence." }),
      makeStage({ stageKey: "conditional_appeal", name: "Conditional Appeal Assistance", order: 8, category: "administrative", isOptional: true, isConditional: true, description: "Conditional guidance if an adverse scrutiny decision requires formal appeal." }),
      makeStage({ stageKey: "official_outcome", name: "Official HCPC Application Outcome", order: 9, category: "regulatory_outcome", description: "Record verified HCPC registration or scrutiny decision." }),
    ],
    dependencies: [
      { fromStageKey: "profile_assessment", toStageKey: "cif_assistance" },
      { fromStageKey: "profile_assessment", toStageKey: "experience_letters" },
      { fromStageKey: "cif_assistance", toStageKey: "sop_mapping" },
      { fromStageKey: "experience_letters", toStageKey: "sop_mapping" },
      { fromStageKey: "sop_mapping", toStageKey: "document_review" },
      { fromStageKey: "document_review", toStageKey: "complete_application" },
      { fromStageKey: "complete_application", toStageKey: "conditional_case_study", condition: "If requested by HCPC" },
      { fromStageKey: "complete_application", toStageKey: "official_outcome" },
      { fromStageKey: "conditional_case_study", toStageKey: "official_outcome" },
      { fromStageKey: "official_outcome", toStageKey: "conditional_appeal", condition: "If appeal required" },
    ],
  },
  {
    templateKey: "au-apc",
    countryCode: "AU",
    authorityCode: "APC",
    name: "Australia – APC Pathway (Written Theory Scope)",
    officialReferenceUrl: "https://physiocouncil.com.au/",
    scopeLimitationNote:
      "PhysioSphere preparation service scope for APC covers Written Theory only. Clinical assessment preparation is not included unless separately approved.",
    stages: [
      makeStage({ stageKey: "eligibility_assessment", name: "Eligibility Assessment Assistance", order: 1, category: "credential_evaluation", description: "Checklist and preparation for APC Eligibility Assessment.", requiredDocuments: ["degree_certificate", "academic_transcripts", "professional_registration"] }),
      makeStage({ stageKey: "documentation_checklist", name: "Documentation & English Checklist", order: 2, category: "documentation", description: "Verify transcripts, good standing, and Ahpra English standards.", requiredDocuments: ["good_standing_certificate", "english_language_evidence"] }),
      makeStage({ stageKey: "written_coaching", name: "Written Examination Coaching", order: 3, category: "examination_prep", description: "Structured theory coaching aligned with APC Written Assessment blueprint." }),
      makeStage({ stageKey: "topic_prep", name: "Topic-Wise Preparation", order: 4, category: "examination_prep", description: "Targeted topic drills across musculoskeletal, neuro, cardiopulmonary, and professional practice." }),
      makeStage({ stageKey: "written_mocks", name: "APC Written Mock Tests", order: 5, category: "examination_prep", description: "2-paper APC Written simulation (60 questions per paper, 2 hours per paper)." }),
      makeStage({ stageKey: "readiness_assessment", name: "Examination Readiness Assessment", order: 6, category: "examination_prep", description: "Explainable readiness review prior to booking APC Written Assessment." }),
      makeStage({ stageKey: "official_outcome", name: "Official APC Outcome & External Milestones", order: 7, category: "regulatory_outcome", description: "Record official APC Written Assessment outcome and track subsequent external clinical/Ahpra milestones.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "eligibility_assessment", toStageKey: "documentation_checklist" },
      { fromStageKey: "documentation_checklist", toStageKey: "written_coaching" },
      { fromStageKey: "written_coaching", toStageKey: "topic_prep" },
      { fromStageKey: "topic_prep", toStageKey: "written_mocks" },
      { fromStageKey: "written_mocks", toStageKey: "readiness_assessment" },
      { fromStageKey: "readiness_assessment", toStageKey: "official_outcome" },
    ],
  },
  {
    templateKey: "ie-coru",
    countryCode: "IE",
    authorityCode: "CORU",
    name: "Ireland – CORU Qualification Recognition & Registration",
    officialReferenceUrl: "https://coru.ie/",
    scopeLimitationNote:
      "CORU Qualification Recognition and CORU Registration are strictly distinct regulatory stages. Registration cannot be submitted until Recognition is approved.",
    stages: [
      makeStage({ stageKey: "curriculum_docs", name: "Curriculum Documentation", order: 1, category: "documentation", description: "Compile university syllabi, ECTS/hour breakdowns, and clinical placement logs.", requiredDocuments: ["curriculum_documentation", "academic_transcripts"] }),
      makeStage({ stageKey: "competency_mapping", name: "CORU Competency Mapping", order: 2, category: "documentation", description: "Map academic & clinical learning to CORU Standards of Proficiency." }),
      makeStage({ stageKey: "recognition_application", name: "Qualification Recognition Application", order: 3, category: "credential_evaluation", description: "Prepare and submit Stage 1 CORU Qualification Recognition dossier." }),
      makeStage({ stageKey: "compensation_measure", name: "Conditional Compensation Measure", order: 4, category: "credential_evaluation", isOptional: true, isConditional: true, description: "Conditional aptitude test or adaptation period response if required by CORU." }),
      makeStage({ stageKey: "recognition_outcome", name: "Official Recognition Outcome", order: 5, category: "regulatory_outcome", description: "Record official CORU Qualification Recognition approval before Stage 2 Registration.", requiredDocuments: ["authority_correspondence"] }),
      makeStage({ stageKey: "registration_application", name: "CORU Registration Application", order: 6, category: "administrative", description: "Separate Stage 2 CORU Registration filing with Garda vetting and English proof.", requiredDocuments: ["english_language_evidence", "good_standing_certificate"] }),
      makeStage({ stageKey: "conditional_appeal", name: "Conditional CORU Appeal", order: 7, category: "administrative", isOptional: true, isConditional: true, description: "Conditional appeal preparation if recognition/registration is declined." }),
      makeStage({ stageKey: "registration_outcome", name: "Official Registration Outcome", order: 8, category: "regulatory_outcome", description: "Record verified CORU Physiotherapist Register outcome." }),
    ],
    dependencies: [
      { fromStageKey: "curriculum_docs", toStageKey: "competency_mapping" },
      { fromStageKey: "competency_mapping", toStageKey: "recognition_application" },
      { fromStageKey: "recognition_application", toStageKey: "compensation_measure", condition: "If shortfall identified" },
      { fromStageKey: "recognition_application", toStageKey: "recognition_outcome" },
      { fromStageKey: "compensation_measure", toStageKey: "recognition_outcome" },
      { fromStageKey: "recognition_outcome", toStageKey: "registration_application" },
      { fromStageKey: "registration_application", toStageKey: "registration_outcome" },
      { fromStageKey: "recognition_outcome", toStageKey: "conditional_appeal", condition: "If appeal required" },
    ],
  },
  {
    templateKey: "us-npte",
    countryCode: "US",
    authorityCode: "FSBPT",
    name: "United States – NPTE Licensing Pathway",
    officialReferenceUrl: "https://www.fsbpt.org/demoexam",
    scopeLimitationNote:
      "Includes state selection, credentialing guidance, NPTE coaching & mocks. State licensure issuance remains under each US State Physical Therapy Board.",
    stages: [
      makeStage({ stageKey: "state_selection", name: "Target State Selection & Eligibility", order: 1, category: "administrative", description: "Select optimal US state jurisdiction and verify TOEFL/coursework rules." }),
      makeStage({ stageKey: "credential_evaluation", name: "Credential Evaluation Assistance", order: 2, category: "credential_evaluation", description: "FCCPT / IERF Type 1 or educational credentials evaluation filing.", requiredDocuments: ["degree_certificate", "academic_transcripts", "credential_evaluation_reports"] }),
      makeStage({ stageKey: "exam_eligibility", name: "NPTE Examination Eligibility Tracking", order: 3, category: "administrative", description: "Track FSBPT Authorization to Test (ATT) and Prometric scheduling." }),
      makeStage({ stageKey: "npte_coaching", name: "NPTE Coaching & Topic Prep", order: 4, category: "examination_prep", description: "Systems-based clinical reasoning coaching and weak-area drills." }),
      makeStage({ stageKey: "npte_mocks", name: "NPTE 5-Section Mock Examinations", order: 5, category: "examination_prep", description: "225-question, 5-section, 5-hour CBT practice simulations." }),
      makeStage({ stageKey: "readiness_review", name: "NPTE Readiness Assessment", order: 6, category: "examination_prep", description: "Benchmark evaluation prior to attempting NPTE." }),
      makeStage({ stageKey: "official_outcome", name: "Official NPTE & State Licensing Milestones", order: 7, category: "regulatory_outcome", description: "Record official FSBPT exam result and state jurisprudence/licensing steps.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "state_selection", toStageKey: "credential_evaluation" },
      { fromStageKey: "credential_evaluation", toStageKey: "exam_eligibility" },
      { fromStageKey: "exam_eligibility", toStageKey: "npte_coaching" },
      { fromStageKey: "npte_coaching", toStageKey: "npte_mocks" },
      { fromStageKey: "npte_mocks", toStageKey: "readiness_review" },
      { fromStageKey: "readiness_review", toStageKey: "official_outcome" },
    ],
  },
  {
    templateKey: "ca-cpte",
    countryCode: "CA",
    authorityCode: "CAPR",
    name: "Canada – CPTE Pathway (Written Theory Scope)",
    officialReferenceUrl: "https://demo.capr.assess.risr.global/",
    scopeLimitationNote:
      "PhysioSphere preparation scope covers CPTE Written Theory only. The complete CPTE also contains an oral assessment component not advertised as part of written-only packages.",
    stages: [
      makeStage({ stageKey: "eligibility_assessment", name: "Eligibility Assessment", order: 1, category: "administrative", description: "Assess degree comparability and English/French language requirements." }),
      makeStage({ stageKey: "capr_credentialing", name: "CAPR Credentialing Assistance", order: 2, category: "credential_evaluation", description: "Prepare CAPR portal documentation and university verification.", requiredDocuments: ["degree_certificate", "academic_transcripts", "credential_evaluation_reports"] }),
      makeStage({ stageKey: "written_coaching", name: "Written Examination Coaching", order: 3, category: "examination_prep", description: "Canadian clinical vignette reasoning & written theory preparation." }),
      makeStage({ stageKey: "written_mocks", name: "Standalone Written Mock Tests", order: 4, category: "examination_prep", description: "100-question, 150-minute 3-panel CPTE Written simulations." }),
      makeStage({ stageKey: "written_readiness", name: "Written Examination Readiness Review", order: 5, category: "examination_prep", description: "Readiness review for the written component (oral component noted separately)." }),
      makeStage({ stageKey: "official_outcome", name: "Official Outcome & Provincial Guidance", order: 6, category: "regulatory_outcome", description: "Record CPTE Written result and track provincial regulatory registration.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "eligibility_assessment", toStageKey: "capr_credentialing" },
      { fromStageKey: "capr_credentialing", toStageKey: "written_coaching" },
      { fromStageKey: "written_coaching", toStageKey: "written_mocks" },
      { fromStageKey: "written_mocks", toStageKey: "written_readiness" },
      { fromStageKey: "written_readiness", toStageKey: "official_outcome" },
    ],
  },
  {
    templateKey: "ae-dha",
    countryCode: "AE",
    authorityCode: "DHA",
    name: "Dubai, UAE – DHA Physiotherapy Licensing",
    officialReferenceUrl: "https://www.prometric.com/exams/dha",
    scopeLimitationNote:
      "DHA Sheryan eligibility, DataFlow PSV, and Prometric exam preparation.",
    stages: [
      makeStage({ stageKey: "eligibility_review", name: "DHA Eligibility Review", order: 1, category: "administrative", description: "Verify PQR degree, internship, and 2+ years clinical experience." }),
      makeStage({ stageKey: "file_prep_psv", name: "File Preparation & DataFlow PSV", order: 2, category: "credential_evaluation", description: "Prepare degree, transcripts, experience, and Good Standing for PSV.", requiredDocuments: ["degree_certificate", "experience_letters", "good_standing_certificate", "psv_reports"] }),
      makeStage({ stageKey: "dha_coaching", name: "DHA Prometric Coaching & Topic Prep", order: 3, category: "examination_prep", description: "High-yield musculoskeletal, neuro, and UAE clinical safety modules." }),
      makeStage({ stageKey: "dha_mocks", name: "DHA Prometric Mock Examinations", order: 4, category: "examination_prep", description: "Full-length Prometric-style timed mock assessments." }),
      makeStage({ stageKey: "readiness_assessment", name: "Readiness Assessment", order: 5, category: "examination_prep", description: "Final readiness checkpoint prior to Prometric CBT." }),
      makeStage({ stageKey: "official_outcome", name: "Official DHA Eligibility & Exam Outcome", order: 6, category: "regulatory_outcome", description: "Record verified DHA Prometric pass status and Sheryan eligibility letter.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "eligibility_review", toStageKey: "file_prep_psv" },
      { fromStageKey: "file_prep_psv", toStageKey: "dha_coaching" },
      { fromStageKey: "dha_coaching", toStageKey: "dha_mocks" },
      { fromStageKey: "dha_mocks", toStageKey: "readiness_assessment" },
      { fromStageKey: "readiness_assessment", toStageKey: "official_outcome" },
    ],
  },
  {
    templateKey: "ae-doh",
    countryCode: "AE",
    authorityCode: "DOH",
    name: "Abu Dhabi, UAE – DOH Licensing Pathway",
    officialReferenceUrl: "https://www.pearsonvue.com/us/en/doh.html",
    scopeLimitationNote:
      "Independent Abu Dhabi DOH pathway with Pearson VUE-style exam preparation.",
    stages: [
      makeStage({ stageKey: "eligibility_review", name: "DOH Eligibility Review", order: 1, category: "administrative", description: "Verify Abu Dhabi DOH PQR eligibility and clinical tenure." }),
      makeStage({ stageKey: "file_prep_psv", name: "DOH File Preparation & PSV", order: 2, category: "credential_evaluation", description: "Compile TAMM/DOH documentation and DataFlow PSV verification.", requiredDocuments: ["degree_certificate", "experience_letters", "good_standing_certificate", "psv_reports"] }),
      makeStage({ stageKey: "doh_coaching", name: "DOH Coaching & Topic Preparation", order: 3, category: "examination_prep", description: "DOH blueprint theory coaching and topic mastery." }),
      makeStage({ stageKey: "doh_mocks", name: "DOH Pearson VUE Mock Examinations", order: 4, category: "examination_prep", description: "Independent Pearson VUE-style DOH mock examinations." }),
      makeStage({ stageKey: "official_outcome", name: "Official DOH Licensing Milestones", order: 5, category: "regulatory_outcome", description: "Record verified DOH exam result and Abu Dhabi eligibility status.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "eligibility_review", toStageKey: "file_prep_psv" },
      { fromStageKey: "file_prep_psv", toStageKey: "doh_coaching" },
      { fromStageKey: "doh_coaching", toStageKey: "doh_mocks" },
      { fromStageKey: "doh_mocks", toStageKey: "official_outcome" },
    ],
  },
  {
    templateKey: "ae-mohap",
    countryCode: "AE",
    authorityCode: "MOHAP",
    name: "UAE – MOHAP Licensing Pathway",
    officialReferenceUrl: "https://www.prometric.com/exams/emoh/",
    scopeLimitationNote:
      "Independent MOHAP Northern Emirates pathway with separate blueprint & mock configuration.",
    stages: [
      makeStage({ stageKey: "eligibility_review", name: "MOHAP Eligibility Review", order: 1, category: "administrative", description: "Verify UAE MOHAP PQR academic and experience criteria." }),
      makeStage({ stageKey: "file_prep_psv", name: "MOHAP File Prep & DataFlow PSV", order: 2, category: "credential_evaluation", description: "Prepare MOHAP portal documents and DataFlow PSV file.", requiredDocuments: ["degree_certificate", "experience_letters", "good_standing_certificate", "psv_reports"] }),
      makeStage({ stageKey: "mohap_coaching", name: "MOHAP Coaching & Topic Preparation", order: 3, category: "examination_prep", description: "Targeted coaching aligned to MOHAP physiotherapy taxonomy." }),
      makeStage({ stageKey: "mohap_mocks", name: "MOHAP Prometric Mock Examinations", order: 4, category: "examination_prep", description: "Independent MOHAP Prometric mock simulations." }),
      makeStage({ stageKey: "official_outcome", name: "Official MOHAP Licensing Milestones", order: 5, category: "regulatory_outcome", description: "Record official MOHAP evaluation letter and exam result.", requiredDocuments: ["official_examination_outcomes"] }),
    ],
    dependencies: [
      { fromStageKey: "eligibility_review", toStageKey: "file_prep_psv" },
      { fromStageKey: "file_prep_psv", toStageKey: "mohap_coaching" },
      { fromStageKey: "mohap_coaching", toStageKey: "mohap_mocks" },
      { fromStageKey: "mohap_mocks", toStageKey: "official_outcome" },
    ],
  },
];

const HCPC_SOP_STANDARDS_SEED = [
  {
    code: "1.1",
    domainNumber: 1,
    domainTitle: "Practise safely and effectively within their scope of practice",
    standardText: "Know the limits of their practice and when to seek advice or refer to another professional.",
    guidancePrompt: "Cite clinical placement supervision logs, triage protocols, or red-flag referral documentation.",
  },
  {
    code: "2.1",
    domainNumber: 2,
    domainTitle: "Practise within the legal and ethical boundaries of their profession",
    standardText: "Maintain high standards of personal and professional conduct and respect patient confidentiality and informed consent.",
    guidancePrompt: "Reference ethics coursework, consent procedures, and confidentiality policies from hospital experience.",
  },
  {
    code: "4.1",
    domainNumber: 4,
    domainTitle: "Practise as an autonomous professional, exercising their own professional judgement",
    standardText: "Assess a professional situation, determine the nature and severity of the problem and call upon the required knowledge and experience to deal with it.",
    guidancePrompt: "Document independent assessment and clinical reasoning responsibilities from transcripts and experience letters.",
  },
  {
    code: "8.1",
    domainNumber: 8,
    domainTitle: "Communicate effectively",
    standardText: "Demonstrate effective and appropriate verbal and non-verbal skills in communicating information, advice, instruction and professional opinion.",
    guidancePrompt: "Attach patient education, multidisciplinary team communication, or English proficiency evidence.",
  },
  {
    code: "11.1",
    domainNumber: 11,
    domainTitle: "Reflect on and review practice",
    standardText: "Understand the value of critical reflection on practice and the need to record the outcome of such reflection.",
    guidancePrompt: "Provide CPD logs, case reflections, or clinical audit participation evidence.",
  },
  {
    code: "13.1",
    domainNumber: 13,
    domainTitle: "Understand the key concepts of the knowledge base relevant to physiotherapy",
    standardText: "Understand anatomy, physiology, biomechanics, pathology, and evidence-based physiotherapeutic interventions.",
    guidancePrompt: "Reference specific BPT/MPT academic transcript subjects, credit hours, and syllabus pages.",
  },
  {
    code: "14.1",
    domainNumber: 14,
    domainTitle: "Draw on appropriate knowledge and skills to inform practice",
    standardText: "Select, modify and implement evidence-based physiotherapy assessment and rehabilitation plans safely.",
    guidancePrompt: "Link clinical internship certificates, inpatient/outpatient rotation records, and treatment outcomes.",
  },
  {
    code: "15.1",
    domainNumber: 15,
    domainTitle: "Establish and maintain a safe practice environment",
    standardText: "Comply with infection prevention, manual handling, and clinical risk management standards.",
    guidancePrompt: "Cite clinical safety training, infection control modules, or hospital SOP adherence.",
  },
];

export async function seedM2Data(): Promise<void> {
  await SystemSettingModel.updateOne(
    { key: "country_consultation_fee_inr_paise" },
    {
      $setOnInsert: {
        value: 49900,
        description: "Country Selection Guidance consultation fee in INR paise (default ₹499)",
        updatedBy: null,
      },
    },
    { upsert: true }
  );

  await SystemSettingModel.updateOne(
    { key: "monthly_revenue_target_inr_paise" },
    {
      $setOnInsert: {
        value: 100000000,
        description: "Monthly gross revenue target in INR paise (default ₹10,00,000)",
        updatedBy: null,
      },
    },
    { upsert: true }
  );

  for (const country of COUNTRIES_SEED) {
    await CountryModel.updateOne(
      { code: country.code },
      { $set: { ...country, isActive: true } },
      { upsert: true }
    );
  }

  for (const auth of AUTHORITIES_SEED) {
    await LicensingAuthorityModel.updateOne(
      { code: auth.code },
      { $set: { ...auth, isActive: true, lastVerifiedDate: new Date("2026-12-01") } },
      { upsert: true }
    );
  }

  for (const tpl of PATHWAY_TEMPLATES_SEED) {
    await PathwayTemplateModel.updateOne(
      { templateKey: tpl.templateKey, version: 1 },
      {
        $setOnInsert: {
          ...tpl,
          version: 1,
          status: "published",
          effectiveDate: new Date("2026-12-01"),
          reviewDate: new Date("2027-06-01"),
        },
      },
      { upsert: true }
    );
  }

  for (const std of HCPC_SOP_STANDARDS_SEED) {
    await SopStandardModel.updateOne(
      { code: std.code },
      { $set: { ...std, version: "HCPC-PT-2023", isActive: true } },
      { upsert: true }
    );
  }
}
