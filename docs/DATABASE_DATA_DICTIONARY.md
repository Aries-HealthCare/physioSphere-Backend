# PhysioSphere — Enterprise Database Data Dictionary

**Database Engine:** MongoDB Atlas (Production) · `MongoMemoryReplSet` (Development / CI Testing)  
**ODM:** Mongoose v8.13.2 (`strict: true`)  
**Total Models Documented:** `53` schemas across `5` migration sets (`001_initial_indexes` – `005_m5_indexes`)  

## Data Retention & Audit Policy Summary
- **Immutable Financial & Audit Ledgers (`AuditLog`, `Order`, `Payment`, `Invoice`, `Refund`, `PromotionRedemption`):** Never hard-deleted (`retention >= 7 years` recommended for financial compliance); edits create revision/version snapshots.
- **Student Privacy & Identity (`StudentProfile`, `StudentDocument`):** Private files reside in Backblaze B2 / S3 private buckets accessible only via short-lived pre-signed URLs; sensitive fields excluded from public QR verification endpoints.
- **Session & Security Tokens (`Session`, `VerificationToken`, `PasswordResetToken`):** Automatically cleaned up via MongoDB TTL indexes upon expiry or revoked immediately on password reset / RBAC change.

## Model Summary Index

| # | Model Name | Collection Name | Fields | Indexes | Timestamps | Primary Purpose |
|---:|---|---|---:|---:|:---:|---|
| 1 | [`AdminProfile`](#adminprofile) | `admin_profiles` | 20 | 0 | Yes | Stores employee metadata, designations, employee codes, assigned countries/students, and encrypted Google Calendar OAuth tokens. |
| 2 | [`Appointment`](#appointment) | `appointments` | 29 | 1 | Yes | Tracks 1-on-1 consultations, coaching sessions, Google Meet links, calendar sync status, and cancellation/completion lifecycle. |
| 3 | [`AuditLog`](#auditlog) | `audit_logs` | 8 | 2 | Custom | Append-only immutable audit trail recording actor, action, target entity, IP/request metadata, and change deltas. |
| 4 | [`BackgroundJob`](#backgroundjob) | `background_jobs` | 11 | 3 | Yes | Durable MongoDB-backed job queue tracking email, WhatsApp, and Google Meet conference polling retries and dead-letter errors. |
| 5 | [`ClinicalCase`](#clinicalcase) | `clinical_cases` | 12 | 0 | Yes | Shared patient clinical vignette / stem linked to multi-part MCQs (e.g., APC case sets). |
| 6 | [`CoachingProgramme`](#coachingprogramme) | `coaching_programmes` | 7 | 0 | Yes | Structured examination coaching cohorts, faculty rosters, schedules, and student enrolment mappings. |
| 7 | [`ConsultationRequest`](#consultationrequest) | `consultation_requests` | 24 | 1 | Yes | Country selection and career counselling requests submitted via public web forms or Student Portal. |
| 8 | [`ContentItem`](#contentitem) | `content_items` | 19 | 1 | Yes | CMS-managed public website sections, FAQs, announcements, and blog/article blocks. |
| 9 | [`CoruCase`](#corucase) | `coru_cases` | 6 | 0 | Yes | Ireland CORU qualification recognition filing dossiers, stages, and compliance checklists. |
| 10 | [`Counter`](#counter) | `counters` | 2 | 0 | Yes | Atomic sequence generator (`PS-YYYY-XXXXXX`, invoices, orders, tickets, leads) ensuring race-free IDs. |
| 11 | [`Country`](#country) | `countries` | 8 | 0 | Yes | Supported international physiotherapy destinations (UK, IE, US, CA, AU, AE, etc.) and regulatory scope metadata. |
| 12 | [`Coupon`](#coupon) | `coupons` | 20 | 2 | Yes | Promotional codes and auto-linked service offers tracking redemption counts, currency limits, and audience restrictions. |
| 13 | [`CustomPackage`](#custompackage) | `custom_packages` | 18 | 1 | Yes | Student-built or Admin-quoted bespoke service bundles with authoritative subtotal, 5% tier discount, tax, and checkout snapshot. |
| 14 | [`Entitlement`](#entitlement) | `entitlements` | 39 | 1 | Yes | Centralised student access grants tracking purchased services/packages, mapped exam IDs, credits, remaining attempts, start/expiry, and extensions. |
| 15 | [`Examination`](#examination) | `examinations` | 3 | 0 | Yes | Published or draft mock examination papers linking sections, frozen question snapshots, independent exam configs, and prices. |
| 16 | [`ExaminationAttempt`](#examinationattempt) | `examination_attempts` | 8 | 1 | Yes | Server-authoritative timed exam sessions storing candidate answers, start/end deadlines, pauses, integrity telemetry, and submission state. |
| 17 | [`ExaminationProfile`](#examinationprofile) | `examination_profiles` | 14 | 0 | Yes | Regulator-specific exam configuration templates (duration, sections, break rules, layout mode, passing thresholds). |
| 18 | [`ExaminationResult`](#examinationresult) | `examination_results` | 4 | 1 | Yes | Calculated exam scorecards, domain/topic breakdowns, timing analytics, weaknesses, and learning recommendations. |
| 19 | [`HcpcSopMapping`](#hcpcsopmapping) | `sop_evidence_mappings` | 4 | 0 | Yes | Student evidence mappings linking academic transcripts and experience letters to UK HCPC Standards of Proficiency. |
| 20 | [`ImportBatch`](#importbatch) | `import_batches` | 23 | 1 | Yes | Audit batches for the 22-XML Moodle Quiz and Excel Service Catalogue importers including SHA-256 deduplication logs. |
| 21 | [`InternalNote`](#internalnote) | `internal_notes` | 6 | 1 | Yes | Staff-only confidential CRM notes attached to leads and student dossiers (strictly hidden from students). |
| 22 | [`InterventionTask`](#interventiontask) | `intervention_tasks` | 4 | 1 | Yes | Automated/manual academic or operational intervention flags for at-risk or blocked students. |
| 23 | [`Invoice`](#invoice) | `invoices` | 13 | 0 | Yes | Tax-broken-down billing documents issued per captured payment with itemised service snapshots and discount allocations. |
| 24 | [`Lead`](#lead) | `leads` | 4 | 5 | Yes | Sales CRM prospect records capturing enquiry source, preferred country, pipeline stage, counsellor assignment, follow-ups, and student link. |
| 25 | [`LicensingAuthority`](#licensingauthority) | `licensing_authorities` | 2 | 0 | Yes | National regulatory bodies (HCPC, CORU, FSBPT, CAPR, APC, DHA, DOH, MOHAP) mapped to countries. |
| 26 | [`MentorAssignment`](#mentorassignment) | `mentor_assignments` | 7 | 0 | Yes | Maps specific mentors/professors to assigned students so role-scoped staff see only authorised mentees. |
| 27 | [`MessageTemplate`](#messagetemplate) | `message_templates` | 11 | 0 | Yes | Reusable email, SMS, and WhatsApp notification templates with placeholder metadata. |
| 28 | [`Migration`](#migration) | `schema_migrations` | 3 | 0 | Custom | Applied MongoDB index and schema migration ledger (`001`–`005`). |
| 29 | [`Notification`](#notification) | `notifications` | 16 | 3 | Yes | In-app and multi-channel notifications pushed to students and administrators. |
| 30 | [`Order`](#order) | `orders` | 24 | 1 | Yes | Authoritative commerce order aggregate binding line items, billing country/currency, discounts, tax, and Razorpay order references. |
| 31 | [`PackageItem`](#packageitem) | `packages` | 3 | 0 | Yes | Admin-authored Predefined Packages referencing Master Services (without duplicating definitions) with bundle pricing and savings. |
| 32 | [`PasswordResetToken`](#passwordresettoken) | `password_reset_tokens` | 4 | 1 | Yes | Single-use hashed, expiring tokens for secure password reset workflows. |
| 33 | [`PathwayTemplate`](#pathwaytemplate) | `pathway_templates` | 20 | 1 | Yes | Country- and authority-specific sequential milestone templates governing Flight to Your Future progressions. |
| 34 | [`Payment`](#payment) | `payments` | 10 | 0 | Yes | Razorpay payment transaction ledger tracking signature verification, webhook reconciliation, and idempotency keys. |
| 35 | [`Question`](#question) | `questions` | 28 | 1 | Yes | Master Question Bank MCQs and clinical items with options, topic tags, difficulty, media refs, and approval workflow state. |
| 36 | [`ReadinessAssessment`](#readinessassessment) | `readiness_assessments` | 10 | 1 | Yes | Computed candidate readiness indices combining mock scores, topic mastery, and pathway milestone progress. |
| 37 | [`Refund`](#refund) | `refunds` | 10 | 0 | Yes | Full and partial refund records, gateway status, allocated discount impact, and entitlement revocation tracking. |
| 38 | [`Role`](#role) | `roles` | 6 | 0 | Yes | Built-in and custom RBAC role definitions storing granular permission keys and mandatory MFA requirements. |
| 39 | [`ServiceItem`](#serviceitem) | `services` | 7 | 0 | Yes | Master Service Catalogue single source of truth including regional/country pricing, promo config, mock mapping, validity, and portal features. |
| 40 | [`Session`](#session) | `sessions` | 8 | 2 | Yes | Active refresh-token sessions supporting rotation, reuse detection, device tracking, and immediate RBAC revocation. |
| 41 | [`SopStandard`](#sopstandard) | `sop_standards` | 7 | 0 | Yes | Reference catalogue of UK HCPC Standards of Proficiency items used inside the SOP Mapping workspace. |
| 42 | [`StudentAnswer`](#studentanswer) | `student_answers` | 17 | 1 | Yes | Normalized per-question response and timing telemetry linked to ExaminationAttempt records. |
| 43 | [`StudentDocument`](#studentdocument) | `documents` | 10 | 1 | Yes | Metadata and private B2/S3 object keys for uploaded identity, academic, and regulatory documents with review status. |
| 44 | [`StudentGuidance`](#studentguidance) | `student_guidance` | 7 | 1 | Yes | Counsellor/mentor recommendations, next-step advisories, and pathway notes visible in Student Portal. |
| 45 | [`StudentPathway`](#studentpathway) | `student_pathways` | 30 | 1 | Yes | Student-specific instantiated career journey tracking completed, active, blocked, and overdue milestones. |
| 46 | [`StudentProfile`](#studentprofile) | `student_profiles` | 35 | 1 | Yes | Authoritative student record holding `PS-YYYY-XXXXXX`, residence vs billing vs target country, KYC/academic data, and QR token. |
| 47 | [`StudentSegment`](#studentsegment) | `student_segments` | 3 | 0 | Yes | Dynamic/saved student cohort filters for targeted CRM actions and promotions. |
| 48 | [`StudentTag`](#studenttag) | `student_tags` | 5 | 0 | Yes | Operational labels applied to student profiles by authorised admins. |
| 49 | [`StudyPlan`](#studyplan) | `study_plans` | 4 | 1 | Yes | Weekly and topic-focused preparation schedules calibrated by mentors/professors or students. |
| 50 | [`SupportTicket`](#supportticket) | `support_tickets` | 6 | 1 | Yes | Bidirectional Student <-> Support Desk ticket threads with category, priority, SLA tracking, and assignee. |
| 51 | [`SystemSetting`](#systemsetting) | `system_settings` | 4 | 0 | Yes | Editable operational settings (`monthly_revenue_target_inr_minor`, `commerce.discount_rules`, `commerce.promotions`, security flags). |
| 52 | [`User`](#user) | `users` | 16 | 1 | Yes | Core authentication identity (`email`, `passwordHash`, `accountType`, `roleKeys`, `isHiddenOwner`, TOTP MFA state, account status). |
| 53 | [`VerificationToken`](#verificationtoken) | `verification_tokens` | 4 | 1 | Yes | Single-use hashed tokens for mandatory free-registration email verification. |

## Core Entity Relationship Diagram (Mermaid)

```mermaid
erDiagram
    User ||--o| StudentProfile : "1:1 student account"
    User ||--o| AdminProfile : "1:1 employee profile"
    User ||--o{ Session : "holds refresh sessions"
    Lead ||--o| StudentProfile : "converts into"
    StudentProfile ||--o{ StudentPathway : "executes"
    PathwayTemplate ||--o{ StudentPathway : "instantiates"
    Country ||--o{ LicensingAuthority : "hosts"
    StudentProfile ||--o{ StudentDocument : "uploads to vault"
    ServiceItem }o--o{ PackageItem : "bundled in predefined pkg"
    StudentProfile ||--o{ CustomPackage : "builds bespoke pkg"
    StudentProfile ||--o{ Order : "places checkout order"
    Order ||--o{ Payment : "settled via Razorpay"
    Order ||--o| Invoice : "generates GST/Intl invoice"
    Payment ||--o{ Refund : "reconciles refund"
    Order ||--o{ Entitlement : "unlocks credits/features"
    ServiceItem ||--o{ Examination : "maps mock tests"
    Examination ||--o{ Question : "contains frozen snapshot"
    StudentProfile ||--o{ ExaminationAttempt : "attempts CBT test"
    ExaminationAttempt ||--o| ExaminationResult : "scores analytics"
    StudentProfile ||--o{ Appointment : "books Google Meet slot"
    StudentProfile ||--o{ SupportTicket : "submits help thread"
```

---

### AdminProfile

- **MongoDB Collection:** `admin_profiles`
- **Source File:** `PhysioSphere-Backend/src/database/models/adminProfile.model.ts`
- **Purpose:** Stores employee metadata, designations, employee codes, assigned countries/students, and encrypted Google Calendar OAuth tokens.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `userId` | `Schema.Types.ObjectId` | Yes | — | UNIQUE | `User` |
| `employeeCode` | `String` | No | `null` | — | — |
| `username` | `String` | No | `null` | — | — |
| `fullName` | `String` | Yes | — | — | — |
| `phone` | `String` | No | `null` | — | — |
| `department` | `String` | Yes | `"Operations"` | — | — |
| `designation` | `String` | Yes | `"Administrator"` | — | — |
| `assignedCountryCodes` | `[String]` | No | `[]` | — | — |
| `assignedStudentUserIds` | `[{ type: Schema.Types.ObjectId, ref: "User" }]` | No | `[]` | — | `User` |
| `qualifications` | `String` | No | `""` | — | — |
| `experienceYears` | `Number` | No | `0` | — | — |
| `specialisations` | `[String]` | No | `[]` | — | — |
| `supportedExamCategories` | `[String]` | No | `[]` | — | — |
| `subjects` | `[String]` | No | `[]` | — | — |
| `consultationFeeMinorUnits` | `Number` | No | `99900` | — | — |
| `currency` | `String` | No | `"INR"` | enum: `INR | USD` | — |
| `timezone` | `String` | No | `"Asia/Kolkata"` | — | — |
| `availabilitySlots` | `[ { dayOfWeek: { type: Number, min: 0, max: 6, required: true }, startTime: { type: String, required: true, trim: true }, endTime: { type: String, required: true, trim: true }, isActive: { type: Boolean, default: true }, }, ]` | Yes | `true` | — | — |
| `googleCalendar` | `Boolean` | No | `false` | — | — |
| `isActive` | `Boolean` | Yes | `true` | INDEXED | — |

### Appointment

- **MongoDB Collection:** `appointments`
- **Source File:** `PhysioSphere-Backend/src/database/models/appointment.model.ts`
- **Purpose:** Tracks 1-on-1 consultations, coaching sessions, Google Meet links, calendar sync status, and cancellation/completion lifecycle.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `studentId` | `String` | Yes | — | — | — |
| `hostUserId` | `Schema.Types.ObjectId` | No | `null` | INDEXED | `User` |
| `hostName` | `String` | Yes | — | — | — |
| `hostRole` | `String` | Yes | `"Clinical Mentor"` | — | — |
| `consultationType` | `String` | No | `"clinical_mentorship"` | enum: `country_guidance | exam_strategy | clinical_mentorship | document_review | coaching_1on1` | — |
| `topic` | `String` | Yes | — | — | — |
| `scheduledFor` | `Date` | Yes | — | INDEXED | — |
| `durationMinutes` | `Number` | Yes | `45` | — | — |
| `timezone` | `String` | No | `"Asia/Kolkata"` | — | — |
| `feeMinorUnits` | `Number` | No | `0` | — | — |
| `currency` | `String` | No | `"INR"` | — | — |
| `billingStatus` | `String` | No | `"admin_booked"` | enum: `credit_applied | paid | admin_booked | pending_payment` | — |
| `entitlementId` | `Schema.Types.ObjectId` | No | `null` | — | `Entitlement` |
| `serviceCode` | `String` | No | `null` | — | — |
| `creditState` | `String` | No | `"none"` | enum: `none | reserved | consumed | released` | — |
| `creditConsumptionPolicy` | `String` | No | `"on_booking"` | enum: `on_booking | on_completion | on_completion_or_no_show` | — |
| `meetingUrl` | `String` | No | `""` | — | — |
| `googleCalendarEventId` | `String` | No | `null` | — | — |
| `googleMeetStatus` | `String` | No | `"not_configured"` | enum: `not_configured | pending | created | failed` | — |
| `googleMeetError` | `String` | No | `null` | — | — |
| `status` | `String` | Yes | `"scheduled"` | INDEXED; enum: `scheduled | completed | cancelled | no_show` | — |
| `rescheduleCount` | `Number` | No | `0` | — | — |
| `cancellationReason` | `String` | No | `null` | — | — |
| `studentNotes` | `String` | No | `""` | — | — |
| `summaryNotes` | `String` | No | `""` | — | — |
| `notificationDelivery` | `String` | No | `"pending"` | enum: `pending | sent | failed | skipped` | — |
| `consultationReport` | `Boolean` | No | `false` | — | — |
| `internalNotes` | `String` | No | `""` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, scheduledFor: 1 }`

### AuditLog

- **MongoDB Collection:** `audit_logs`
- **Source File:** `PhysioSphere-Backend/src/database/models/auditLog.model.ts`
- **Purpose:** Append-only immutable audit trail recording actor, action, target entity, IP/request metadata, and change deltas.
- **Timestamps:** Custom / Manual

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `actorUserId` | `Schema.Types.ObjectId` | No | `null` | INDEXED | `User` |
| `actorAccountType` | `String` | Yes | `"system"` | enum: `student | admin | system` | — |
| `action` | `String` | Yes | — | INDEXED | — |
| `resourceType` | `String` | Yes | — | INDEXED | — |
| `resourceId` | `String` | No | `null` | INDEXED | — |
| `requestId` | `String` | No | `null` | — | — |
| `ipAddress` | `String` | No | `null` | — | — |
| `metadata` | `Schema.Types.Mixed` | No | `{` | — | — |

**Defined Indexes:**
- `{ createdAt: -1 }`
- `{ action: 1, createdAt: -1 }`

### BackgroundJob

- **MongoDB Collection:** `background_jobs`
- **Source File:** `PhysioSphere-Backend/src/database/models/backgroundJob.model.ts`
- **Purpose:** Durable MongoDB-backed job queue tracking email, WhatsApp, and Google Meet conference polling retries and dead-letter errors.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `jobType` | `String` | Yes | — | INDEXED | — |
| `dedupeKey` | `String` | No | `null` | — | — |
| `payload` | `Schema.Types.Mixed` | No | `{` | — | — |
| `status` | `String` | Yes | `"pending"` | enum: `pending | leased | completed | failed | dead_letter` | — |
| `runAt` | `Date` | Yes | `() => new Date()` | — | — |
| `leaseOwner` | `String` | No | `null` | — | — |
| `leaseExpiresAt` | `Date` | No | `null` | — | — |
| `attempts` | `Number` | Yes | `0` | — | — |
| `maxAttempts` | `Number` | Yes | `5` | — | — |
| `lastError` | `String` | No | `null` | — | — |
| `completedAt` | `Date` | No | `null` | — | — |

**Defined Indexes:**
- `{ status: 1, runAt: 1 }`
- `{ status: 1, leaseExpiresAt: 1 }`
- `{ dedupeKey: 1 }` · options: `{ unique: true, sparse: true }`

### ClinicalCase

- **MongoDB Collection:** `clinical_cases`
- **Source File:** `PhysioSphere-Backend/src/database/models/clinicalCase.model.ts`
- **Purpose:** Shared patient clinical vignette / stem linked to multi-part MCQs (e.g., APC case sets).
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `caseCode` | `String` | Yes | — | UNIQUE | — |
| `examCategory` | `String` | Yes | — | INDEXED | — |
| `title` | `String` | Yes | — | — | — |
| `patientDemographics` | `String` | Yes | — | — | — |
| `clinicalVignette` | `String` | Yes | — | — | — |
| `clinicalFindings` | `String` | No | `""` | — | — |
| `investigations` | `String` | No | `""` | — | — |
| `mediaUrls` | `[String]` | No | `[]` | — | — |
| `authorId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `clinicalReviewerId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `approvalStatus` | `String` | No | `"draft"` | INDEXED; enum: `draft | in_review | approved | archived` | — |
| `version` | `Number` | Yes | `1` | — | — |

### CoachingProgramme

- **MongoDB Collection:** `coaching_programmes`
- **Source File:** `PhysioSphere-Backend/src/database/models/coachingProgramme.model.ts`
- **Purpose:** Structured examination coaching cohorts, faculty rosters, schedules, and student enrolment mappings.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `title` | `String` | Yes | — | — | — |
| `scheduledAt` | `Date` | Yes | — | — | — |
| `durationMinutes` | `Number` | Yes | `60` | — | — |
| `topic` | `String` | Yes | — | — | — |
| `meetingUrl` | `String` | No | `""` | — | — |
| `googleCalendarEventId` | `String` | No | `null` | — | — |
| `status` | `String` | No | `"upcoming"` | enum: `upcoming | completed | cancelled` | — |

### ConsultationRequest

- **MongoDB Collection:** `consultation_requests`
- **Source File:** `PhysioSphere-Backend/src/database/models/consultationRequest.model.ts`
- **Purpose:** Country selection and career counselling requests submitted via public web forms or Student Portal.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `requestId` | `String` | Yes | — | UNIQUE | — |
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `studentId` | `String` | Yes | — | INDEXED | — |
| `qualifications` | `String` | Yes | — | — | — |
| `graduationYear` | `Number` | Yes | — | — | — |
| `university` | `String` | Yes | — | — | — |
| `internshipDetails` | `String` | Yes | — | — | — |
| `professionalExperience` | `String` | Yes | — | — | — |
| `professionalRegistration` | `String` | Yes | — | — | — |
| `englishProficiency` | `String` | Yes | — | — | — |
| `preferredDestinations` | `[String]` | Yes | `[]` | — | — |
| `budget` | `String` | Yes | — | — | — |
| `expectedTimeline` | `String` | Yes | — | — | — |
| `careerObjectives` | `String` | Yes | — | — | — |
| `feeMinorUnits` | `Number` | Yes | — | — | — |
| `currency` | `String` | Yes | `"INR"` | — | — |
| `paymentStatus` | `String` | Yes | `"pending_payment"` | enum: `pending_payment | paid | waived` | — |
| `status` | `String` | Yes | `"awaiting_payment"` | INDEXED; enum: `awaiting_payment | submitted | assigned | scheduled | completed | destination_confirmed` | — |
| `assignedCounsellorId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `appointmentAt` | `Date` | No | `null` | — | — |
| `counsellorRecommendations` | `String` | No | `null` | — | — |
| `recommendedCountryCode` | `String` | No | `null` | — | — |
| `recommendedAuthorityCode` | `String` | No | `null` | — | — |
| `confirmedDestinationAt` | `Date` | No | `null` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, createdAt: -1 }`

### ContentItem

- **MongoDB Collection:** `content_items`
- **Source File:** `PhysioSphere-Backend/src/database/models/contentItem.model.ts`
- **Purpose:** CMS-managed public website sections, FAQs, announcements, and blog/article blocks.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `contentType` | `String` | Yes | — | INDEXED | — |
| `title` | `String` | Yes | — | — | — |
| `slug` | `String` | Yes | — | UNIQUE | — |
| `category` | `String` | Yes | `"General"` | INDEXED | — |
| `summary` | `String` | Yes | — | — | — |
| `body` | `String` | Yes | — | — | — |
| `badgeText` | `String` | No | `null` | — | — |
| `ctaLabel` | `String` | No | `null` | — | — |
| `ctaHref` | `String` | No | `null` | — | — |
| `seoTitle` | `String` | No | `null` | — | — |
| `seoDescription` | `String` | No | `null` | — | — |
| `targetCountries` | `[String]` | No | `[]` | — | — |
| `displayOrder` | `Number` | No | `0` | — | — |
| `status` | `String` | No | `"draft"` | INDEXED | — |
| `startsAt` | `Date` | No | `null` | — | — |
| `endsAt` | `Date` | No | `null` | — | — |
| `publishedAt` | `Date` | No | `null` | — | — |
| `createdBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `updatedBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |

**Defined Indexes:**
- `{ status: 1, contentType: 1, displayOrder: 1, publishedAt: -1 }`

### CoruCase

- **MongoDB Collection:** `coru_cases`
- **Source File:** `PhysioSphere-Backend/src/database/models/coruCase.model.ts`
- **Purpose:** Ireland CORU qualification recognition filing dossiers, stages, and compliance checklists.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | UNIQUE | `User` |
| `studentId` | `String` | Yes | — | UNIQUE | — |
| `qualificationRecognition` | `String` | No | `"not_started"` | enum: `not_started | in_progress | submitted | compensation_measure_required | approved | refused` | — |
| `registrationApplication` | `String` | No | `"locked_until_recognition"` | enum: `locked_until_recognition | eligible | in_progress | submitted | approved | refused` | — |
| `appeal` | `Boolean` | No | `false` | enum: `none | submitted | under_review | resolved` | — |
| `updatedBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |

### Counter

- **MongoDB Collection:** `counters`
- **Source File:** `PhysioSphere-Backend/src/database/models/counter.model.ts`
- **Purpose:** Atomic sequence generator (`PS-YYYY-XXXXXX`, invoices, orders, tickets, leads) ensuring race-free IDs.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `key` | `String` | Yes | — | UNIQUE | — |
| `seq` | `Number` | Yes | `0` | — | — |

### Country

- **MongoDB Collection:** `countries`
- **Source File:** `PhysioSphere-Backend/src/database/models/country.model.ts`
- **Purpose:** Supported international physiotherapy destinations (UK, IE, US, CA, AU, AE, etc.) and regulatory scope metadata.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `code` | `String` | Yes | — | UNIQUE | — |
| `name` | `String` | Yes | — | — | — |
| `region` | `String` | Yes | — | — | — |
| `flagCode` | `String` | Yes | — | — | — |
| `summary` | `String` | Yes | — | — | — |
| `careerOverview` | `String` | Yes | — | — | — |
| `isActive` | `Boolean` | Yes | `true` | INDEXED | — |
| `displayOrder` | `Number` | Yes | `1` | — | — |

### Coupon

- **MongoDB Collection:** `coupons`
- **Source File:** `PhysioSphere-Backend/src/database/models/coupon.model.ts`
- **Purpose:** Promotional codes and auto-linked service offers tracking redemption counts, currency limits, and audience restrictions.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `code` | `String` | Yes | — | UNIQUE | — |
| `discountType` | `String` | Yes | — | enum: `percentage | flat_minor_units` | — |
| `discountValue` | `Number` | Yes | — | — | — |
| `currency` | `String` | No | `"ALL"` | enum: `...SUPPORTED_CURRENCIES | ALL` | — |
| `applicableCurrencies` | `[String]` | No | `[]` | — | — |
| `serviceCodes` | `[String]` | No | `[]` | INDEXED | — |
| `applicationMode` | `String` | No | `"manual"` | enum: `manual | automatic` | — |
| `audience` | `String` | No | `"all"` | enum: `all | new_registered | existing_students | segments` | — |
| `segmentTags` | `[String]` | No | `[]` | — | — |
| `requireEmailVerified` | `Boolean` | No | `false` | — | — |
| `firstPurchaseOnly` | `Boolean` | No | `false` | — | — |
| `registrationWindowDays` | `Number` | No | `null` | — | — |
| `maxRedemptions` | `Number` | Yes | `100000` | — | — |
| `maxRedemptionsPerStudent` | `Number` | Yes | `1` | — | — |
| `redemptionCount` | `Number` | Yes | `0` | — | — |
| `allowStacking` | `Boolean` | No | `true` | — | — |
| `restoreOnRefund` | `Boolean` | No | `false` | — | — |
| `validFrom` | `Date` | Yes | `() => new Date()` | — | — |
| `validUntil` | `Date` | No | `null` | — | — |
| `isActive` | `Boolean` | Yes | `true` | — | — |

**Defined Indexes:**
- `{ couponCode: 1, orderId: 1 }` · options: `{ unique: true }`
- `{ couponCode: 1, studentUserId: 1, status: 1 }`

### CustomPackage

- **MongoDB Collection:** `custom_packages`
- **Source File:** `PhysioSphere-Backend/src/database/models/customPackage.model.ts`
- **Purpose:** Student-built or Admin-quoted bespoke service bundles with authoritative subtotal, 5% tier discount, tax, and checkout snapshot.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `serviceCode` | `String` | Yes | — | — | — |
| `serviceName` | `String` | Yes | — | — | — |
| `serviceVersion` | `Number` | Yes | `1` | — | — |
| `category` | `String` | Yes | — | — | — |
| `examCategory` | `String` | No | `null` | — | — |
| `quantity` | `Number` | Yes | — | — | — |
| `unitAmountMinorUnits` | `Number` | Yes | — | — | — |
| `originalUnitAmountMinorUnits` | `Number` | No | `0` | — | — |
| `allocatedPackageDiscountMinorUnits` | `Number` | No | `0` | — | — |
| `taxRateBps` | `Number` | Yes | `1800` | — | — |
| `validityDays` | `Number` | Yes | — | — | — |
| `deliveryDurationDays` | `Number` | Yes | — | — | — |
| `validityModel` | `String` | No | `"fixed_period"` | — | — |
| `validityStartTrigger` | `String` | No | `"confirmed_payment"` | — | — |
| `usageLimit` | `Number` | No | `1` | — | — |
| `mockAccessSummary` | `String` | No | `""` | — | — |
| `portalFeatures` | `[String]` | No | `[]` | — | — |
| `deliveryWorkflowType` | `String` | No | `"general"` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, status: 1, createdAt: -1 }`

### Entitlement

- **MongoDB Collection:** `entitlements`
- **Source File:** `PhysioSphere-Backend/src/database/models/entitlement.model.ts`
- **Purpose:** Centralised student access grants tracking purchased services/packages, mapped exam IDs, credits, remaining attempts, start/expiry, and extensions.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `studentId` | `String` | Yes | — | INDEXED | — |
| `sourceOrderId` | `Schema.Types.ObjectId` | No | `null` | — | `Order` |
| `sourceItemCode` | `String` | Yes | — | — | — |
| `serviceCode` | `String` | No | `null` | — | — |
| `serviceName` | `String` | No | `null` | — | — |
| `serviceVersion` | `Number` | Yes | `1` | — | — |
| `sourcePackageCode` | `String` | No | `null` | — | — |
| `sourceCustomPackageId` | `Schema.Types.ObjectId` | No | `null` | — | `CustomPackage` |
| `purchasePriceMinorUnits` | `Number` | No | `0` | — | — |
| `allocatedPaidMinorUnits` | `Number` | No | `0` | — | — |
| `purchaseCurrency` | `String` | No | `null` | enum: `...SUPPORTED_CURRENCIES | null` | — |
| `entitlementType` | `String` | Yes | — | enum: `mock_exam | service | diagnostic` | — |
| `examCategory` | `String` | No | `null` | INDEXED | — |
| `mockAccessModel` | `String` | No | `"none"` | — | — |
| `allowedExamCodes` | `[String]` | No | `[]` | — | — |
| `includeFuturePublishedExams` | `Boolean` | No | `false` | — | — |
| `attemptsPerExam` | `Number` | No | `null` | — | — |
| `perExamUsage` | `Schema.Types.Mixed` | No | `{` | — | — |
| `unlimitedAttempts` | `Boolean` | No | `false` | — | — |
| `examPermissions` | `Schema.Types.Mixed` | No | `null` | — | — |
| `mappedContentSnapshot` | `Schema.Types.Mixed` | No | `null` | — | — |
| `totalCredits` | `Number` | Yes | `1` | — | — |
| `usedCredits` | `Number` | Yes | `0` | — | — |
| `remainingCredits` | `Number` | Yes | `1` | — | — |
| `purchasedQuantity` | `Number` | Yes | `1` | — | — |
| `reservedQuantity` | `Number` | Yes | `0` | — | — |
| `validityModel` | `String` | No | `"fixed_period"` | — | — |
| `validityStartTrigger` | `String` | No | `"confirmed_payment"` | — | — |
| `validityDays` | `Number` | No | `90` | — | — |
| `activatedAt` | `Date` | No | `null` | — | — |
| `validFrom` | `Date` | Yes | `() => new Date()` | — | — |
| `validUntil` | `Date` | Yes | — | — | — |
| `deliveryDeadlineAt` | `Date` | No | `null` | — | — |
| `portalFeatures` | `[String]` | No | `[]` | — | — |
| `deliveryWorkflowType` | `String` | No | `null` | — | — |
| `deliveryStatus` | `String` | No | `"in_progress"` | enum: `pending_setup | in_progress | awaiting_student | under_review | completed | cancelled` | — |
| `assignedEmployeeId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `status` | `String` | Yes | `"active"` | INDEXED; enum: `pending_activation | active | exhausted | expired | revoked` | — |

**Defined Indexes:**
- `{ studentUserId: 1, examCategory: 1, status: 1 }`

### Examination

- **MongoDB Collection:** `examinations`
- **Source File:** `PhysioSphere-Backend/src/database/models/examination.model.ts`
- **Purpose:** Published or draft mock examination papers linking sections, frozen question snapshots, independent exam configs, and prices.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `currency` | `String` | Yes | — | enum: `INR | USD` | — |
| `amountMinorUnits` | `Number` | Yes | — | — | — |
| `taxRateBps` | `Number` | No | `1800` | — | — |

### ExaminationAttempt

- **MongoDB Collection:** `examination_attempts`
- **Source File:** `PhysioSphere-Backend/src/database/models/examinationAttempt.model.ts`
- **Purpose:** Server-authoritative timed exam sessions storing candidate answers, start/end deadlines, pauses, integrity telemetry, and submission state.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `sectionIndex` | `Number` | Yes | — | — | — |
| `title` | `String` | Yes | — | — | — |
| `durationSeconds` | `Number` | Yes | — | — | — |
| `lockOnSubmit` | `Boolean` | No | `false` | — | — |
| `startedAt` | `Date` | No | `null` | — | — |
| `deadlineAt` | `Date` | No | `null` | — | — |
| `lockedAt` | `Date` | No | `null` | — | — |
| `status` | `String` | No | `"pending"` | enum: `pending | active | locked` | — |

**Defined Indexes:**
- `{ status: 1, deadlineAt: 1 }`

### ExaminationProfile

- **MongoDB Collection:** `examination_profiles`
- **Source File:** `PhysioSphere-Backend/src/database/models/examinationProfile.model.ts`
- **Purpose:** Regulator-specific exam configuration templates (duration, sections, break rules, layout mode, passing thresholds).
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `examCategory` | `String` | Yes | — | UNIQUE | — |
| `displayName` | `String` | Yes | — | — | — |
| `testingProvider` | `String` | Yes | — | — | — |
| `officialReferenceUrl` | `String` | Yes | — | — | — |
| `dateReviewed` | `String` | Yes | — | — | — |
| `layoutProfile` | `String` | Yes | — | — | — |
| `defaultQuestionCount` | `Number` | Yes | — | — | — |
| `defaultDurationMinutes` | `Number` | Yes | — | — | — |
| `defaultSectionsCount` | `Number` | Yes | `1` | — | — |
| `defaultPaperCount` | `Number` | Yes | `1` | — | — |
| `navigationRules` | `String` | Yes | — | — | — |
| `breakPolicy` | `String` | Yes | — | — | — |
| `permittedTools` | `[String]` | No | `[]` | — | — |
| `scopeNote` | `String` | No | `""` | — | — |

### ExaminationResult

- **MongoDB Collection:** `examination_results`
- **Source File:** `PhysioSphere-Backend/src/database/models/examinationResult.model.ts`
- **Purpose:** Calculated exam scorecards, domain/topic breakdowns, timing analytics, weaknesses, and learning recommendations.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `label` | `String` | Yes | — | — | — |
| `total` | `Number` | Yes | — | — | — |
| `correct` | `Number` | Yes | — | — | — |
| `accuracyPercent` | `Number` | Yes | — | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, scoredAt: -1 }`

### HcpcSopMapping

- **MongoDB Collection:** `sop_evidence_mappings`
- **Source File:** `PhysioSphere-Backend/src/database/models/hcpcSopMapping.model.ts`
- **Purpose:** Student evidence mappings linking academic transcripts and experience letters to UK HCPC Standards of Proficiency.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `documentId` | `Schema.Types.ObjectId` | Yes | — | — | `StudentDocument` |
| `documentTitle` | `String` | Yes | — | — | — |
| `pageNumber` | `String` | Yes | — | — | — |
| `paragraphRef` | `String` | No | `""` | — | — |

### ImportBatch

- **MongoDB Collection:** `import_batches`
- **Source File:** `PhysioSphere-Backend/src/database/models/importBatch.model.ts`
- **Purpose:** Audit batches for the 22-XML Moodle Quiz and Excel Service Catalogue importers including SHA-256 deduplication logs.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `fileName` | `String` | Yes | — | — | — |
| `fileChecksum` | `String` | No | `null` | — | — |
| `detectedFormat` | `String` | No | `"moodle_xml"` | — | — |
| `countryCode` | `String` | No | `null` | — | — |
| `authorityCode` | `String` | No | `null` | — | — |
| `examCategory` | `String` | No | `null` | — | — |
| `bucket` | `Number` | No | `null` | — | — |
| `difficultyTier` | `String` | No | `null` | — | — |
| `examCode` | `String` | No | `null` | — | — |
| `priceInrMinor` | `Number` | No | `null` | — | — |
| `validityDays` | `Number` | No | `null` | — | — |
| `questionsFound` | `Number` | No | `0` | — | — |
| `validRecords` | `Number` | No | `0` | — | — |
| `invalidRecords` | `Number` | No | `0` | — | — |
| `missingAnswers` | `Number` | No | `0` | — | — |
| `embeddedImagesCount` | `Number` | No | `0` | — | — |
| `clinicalCasesUpserted` | `Number` | No | `0` | — | — |
| `questionsInserted` | `Number` | No | `0` | — | — |
| `duplicatesSkipped` | `Number` | No | `0` | — | — |
| `servicesUpserted` | `Number` | No | `0` | — | — |
| `warnings` | `[String]` | No | `[]` | — | — |
| `errors` | `[String]` | No | `[]` | — | — |
| `status` | `String` | Yes | — | enum: `imported | partial | failed` | — |

**Defined Indexes:**
- `{ createdAt: -1 }`

### InternalNote

- **MongoDB Collection:** `internal_notes`
- **Source File:** `PhysioSphere-Backend/src/database/models/internalNote.model.ts`
- **Purpose:** Staff-only confidential CRM notes attached to leads and student dossiers (strictly hidden from students).
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `authorUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `authorName` | `String` | Yes | — | — | — |
| `confidentialityLevel` | `String` | Yes | `"internal_staff"` | enum: `internal_staff | clinical_confidential` | — |
| `body` | `String` | Yes | — | — | — |
| `tags` | `[String]` | No | `[]` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, createdAt: -1 }`

### InterventionTask

- **MongoDB Collection:** `intervention_tasks`
- **Source File:** `PhysioSphere-Backend/src/database/models/interventionTask.model.ts`
- **Purpose:** Automated/manual academic or operational intervention flags for at-risk or blocked students.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `authorUserId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `authorName` | `String` | Yes | — | — | — |
| `note` | `String` | Yes | — | — | — |
| `createdAt` | `Date` | No | `() => new Date()` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, category: 1, status: 1 }`

### Invoice

- **MongoDB Collection:** `invoices`
- **Source File:** `PhysioSphere-Backend/src/database/models/invoice.model.ts`
- **Purpose:** Tax-broken-down billing documents issued per captured payment with itemised service snapshots and discount allocations.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `invoiceNumber` | `String` | Yes | — | UNIQUE | — |
| `orderId` | `Schema.Types.ObjectId` | Yes | — | UNIQUE | `Order` |
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `studentId` | `String` | Yes | — | — | — |
| `studentName` | `String` | Yes | — | — | — |
| `currency` | `String` | Yes | — | — | — |
| `lineItems` | `[ { description: String, serviceCode: { type: String, default: null }, quantity: Number, unitAmountMinorUnits: Number, originalUnitAmountMinorUnits: { type: Number, default: 0 }, individualDiscountMinorUnits: { type: Number, default: 0 }, allocatedPackageDiscountMinorUnits: { type: Number, default: 0 }, allocatedCouponDiscountMinorUnits: { type: Number, default: 0 }, netAmountMinorUnits: { type: Number, default: 0 }, taxRateBps: Number, }, ]` | Yes | `null` | — | — |
| `subtotalMinorUnits` | `Number` | Yes | — | — | — |
| `discountMinorUnits` | `Number` | Yes | `0` | — | — |
| `taxMinorUnits` | `Number` | Yes | `0` | — | — |
| `totalMinorUnits` | `Number` | Yes | — | — | — |
| `issuedAt` | `Date` | Yes | `() => new Date()` | — | — |
| `disclaimer` | `String` | No | `"PhysioSphere educational service/mock examination fee invoice. Official regulatory authority fees are separate."` | — | — |

### Lead

- **MongoDB Collection:** `leads`
- **Source File:** `PhysioSphere-Backend/src/database/models/lead.model.ts`
- **Purpose:** Sales CRM prospect records capturing enquiry source, preferred country, pipeline stage, counsellor assignment, follow-ups, and student link.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `authorUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `authorName` | `String` | Yes | — | — | — |
| `body` | `String` | Yes | — | — | — |
| `createdAt` | `Date` | Yes | `() => new Date()` | — | — |

**Defined Indexes:**
- `{ fingerprint: 1, submittedAt: -1 }`
- `{ leadSource: 1, createdAt: -1 }`
- `{ status: 1, nextFollowUpAt: 1 }`
- `{ assignedToUserId: 1, status: 1 }`
- `{ createdAt: -1 }`

### LicensingAuthority

- **MongoDB Collection:** `licensing_authorities`
- **Source File:** `PhysioSphere-Backend/src/database/models/licensingAuthority.model.ts`
- **Purpose:** National regulatory bodies (HCPC, CORU, FSBPT, CAPR, APC, DHA, DOH, MOHAP) mapped to countries.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `label` | `String` | Yes | — | — | — |
| `url` | `String` | Yes | — | — | — |

### MentorAssignment

- **MongoDB Collection:** `mentor_assignments`
- **Source File:** `PhysioSphere-Backend/src/database/models/mentorAssignment.model.ts`
- **Purpose:** Maps specific mentors/professors to assigned students so role-scoped staff see only authorised mentees.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `mentorUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `assignmentRole` | `String` | Yes | `"clinical_mentor"` | enum: `clinical_mentor | country_counsellor | documentation_specialist` | — |
| `status` | `String` | Yes | `"active"` | INDEXED; enum: `active | ended` | — |
| `assignedBy` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `assignedAt` | `Date` | Yes | `() => new Date()` | — | — |
| `endedAt` | `Date` | No | `null` | — | — |

### MessageTemplate

- **MongoDB Collection:** `message_templates`
- **Source File:** `PhysioSphere-Backend/src/database/models/messageTemplate.model.ts`
- **Purpose:** Reusable email, SMS, and WhatsApp notification templates with placeholder metadata.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `code` | `String` | Yes | — | UNIQUE | — |
| `name` | `String` | Yes | — | — | — |
| `channel` | `String` | Yes | — | enum: `email | whatsapp | in_app` | — |
| `category` | `String` | Yes | `"transactional"` | enum: `transactional | marketing` | — |
| `eventType` | `String` | Yes | — | INDEXED | — |
| `subject` | `String` | No | `""` | — | — |
| `body` | `String` | Yes | — | — | — |
| `variables` | `[String]` | No | `[]` | — | — |
| `whatsappTemplateName` | `String` | No | `null` | — | — |
| `isActive` | `Boolean` | No | `true` | INDEXED | — |
| `updatedBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |

### Migration

- **MongoDB Collection:** `schema_migrations`
- **Source File:** `PhysioSphere-Backend/src/database/models/migration.model.ts`
- **Purpose:** Applied MongoDB index and schema migration ledger (`001`–`005`).
- **Timestamps:** Custom / Manual

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `version` | `String` | Yes | — | UNIQUE | — |
| `description` | `String` | Yes | — | — | — |
| `appliedAt` | `Date` | Yes | `() => new Date()` | — | — |

### Notification

- **MongoDB Collection:** `notifications`
- **Source File:** `PhysioSphere-Backend/src/database/models/notification.model.ts`
- **Purpose:** In-app and multi-channel notifications pushed to students and administrators.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `recipientUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `channel` | `String` | Yes | `"in_app"` | enum: `in_app | email | whatsapp` | — |
| `category` | `String` | Yes | `"transactional"` | enum: `transactional | marketing` | — |
| `eventType` | `String` | Yes | — | INDEXED | — |
| `title` | `String` | Yes | — | — | — |
| `body` | `String` | Yes | — | — | — |
| `actionUrl` | `String` | No | `null` | — | — |
| `dedupeKey` | `String` | No | `undefined` | — | — |
| `templateCode` | `String` | No | `null` | — | — |
| `scheduledFor` | `Date` | No | `null` | INDEXED | — |
| `deliveryStatus` | `String` | Yes | `"sent"` | enum: `pending | sent | failed | read` | — |
| `providerMessageId` | `String` | No | `null` | — | — |
| `readAt` | `Date` | No | `null` | — | — |
| `sentAt` | `Date` | No | `() => new Date()` | — | — |
| `retryCount` | `Number` | No | `0` | — | — |
| `lastError` | `String` | No | `null` | — | — |

**Defined Indexes:**
- `{ recipientUserId: 1, createdAt: -1 }`
- `{ recipientUserId: 1, deliveryStatus: 1 }`
- `{ dedupeKey: 1 }` · options: `{ unique: true, sparse: true }`

### Order

- **MongoDB Collection:** `orders`
- **Source File:** `PhysioSphere-Backend/src/database/models/order.model.ts`
- **Purpose:** Authoritative commerce order aggregate binding line items, billing country/currency, discounts, tax, and Razorpay order references.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `itemType` | `String` | Yes | — | enum: `package | service` | — |
| `itemCode` | `String` | Yes | — | — | — |
| `itemName` | `String` | Yes | — | — | — |
| `quantity` | `Number` | Yes | `1` | — | — |
| `unitAmountMinorUnits` | `Number` | Yes | — | — | — |
| `originalUnitAmountMinorUnits` | `Number` | No | `0` | — | — |
| `discountMinorUnits` | `Number` | No | `0` | — | — |
| `allocatedPackageDiscountMinorUnits` | `Number` | No | `0` | — | — |
| `allocatedCouponDiscountMinorUnits` | `Number` | No | `0` | — | — |
| `netPaidMinorUnits` | `Number` | No | `0` | — | — |
| `taxRateBps` | `Number` | Yes | `0` | — | — |
| `taxInclusive` | `Boolean` | No | `false` | — | — |
| `appliedPromotionCode` | `String` | No | `null` | — | — |
| `examCategory` | `String` | No | `null` | — | — |
| `mockCredits` | `Number` | No | `0` | — | — |
| `validityDays` | `Number` | No | `30` | — | — |
| `serviceVersion` | `Number` | No | `1` | — | — |
| `sourcePackageCode` | `String` | No | `null` | — | — |
| `deliveryDurationDays` | `Number` | No | `30` | — | — |
| `validityModel` | `String` | No | `"fixed_period"` | — | — |
| `validityStartTrigger` | `String` | No | `"confirmed_payment"` | — | — |
| `usageLimit` | `Number` | No | `1` | — | — |
| `portalFeatures` | `[String]` | No | `[]` | — | — |
| `deliveryWorkflowType` | `String` | No | `null` | — | — |

**Defined Indexes:**
- `{ status: 1, paidAt: -1 }`

### PackageItem

- **MongoDB Collection:** `packages`
- **Source File:** `PhysioSphere-Backend/src/database/models/packageItem.model.ts`
- **Purpose:** Admin-authored Predefined Packages referencing Master Services (without duplicating definitions) with bundle pricing and savings.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `serviceCode` | `String` | Yes | — | — | — |
| `quantity` | `Number` | Yes | `1` | — | — |
| `validityDaysOverride` | `Number` | No | `null` | — | — |

### PasswordResetToken

- **MongoDB Collection:** `password_reset_tokens`
- **Source File:** `PhysioSphere-Backend/src/database/models/passwordResetToken.model.ts`
- **Purpose:** Single-use hashed, expiring tokens for secure password reset workflows.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `userId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `tokenHash` | `String` | Yes | — | UNIQUE | — |
| `usedAt` | `Date` | No | `null` | — | — |
| `expiresAt` | `Date` | Yes | — | — | — |

**Defined Indexes:**
- `{ expiresAt: 1 }` · options: `{ expireAfterSeconds: 0 }`

### PathwayTemplate

- **MongoDB Collection:** `pathway_templates`
- **Source File:** `PhysioSphere-Backend/src/database/models/pathwayTemplate.model.ts`
- **Purpose:** Country- and authority-specific sequential milestone templates governing Flight to Your Future progressions.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `stageKey` | `String` | Yes | — | — | — |
| `name` | `String` | Yes | — | — | — |
| `order` | `Number` | Yes | — | — | — |
| `description` | `String` | Yes | — | — | — |
| `category` | `String` | Yes | — | — | — |
| `isOptional` | `Boolean` | Yes | `false` | — | — |
| `isConditional` | `Boolean` | Yes | `false` | — | — |
| `parallelGroup` | `String` | No | `null` | — | — |
| `requiredDocuments` | `[String]` | No | `[]` | — | — |
| `optionalDocuments` | `[String]` | No | `[]` | — | — |
| `servicePriceMinorUnits` | `Number` | Yes | `0` | — | — |
| `regulatorFeeDisplay` | `String` | No | `"Official authority fee separate"` | — | — |
| `currency` | `String` | Yes | `"INR"` | — | — |
| `estimatedDuration` | `String` | Yes | `"2–4 weeks"` | — | — |
| `assignedDepartment` | `String` | Yes | `"Licensing"` | — | — |
| `approvalRequired` | `Boolean` | Yes | `true` | — | — |
| `completionCriteria` | `String` | Yes | `"Document & review verification"` | — | — |
| `studentInstructions` | `String` | Yes | `""` | — | — |
| `supportingResources` | `[{ label: String, url: String }]` | No | `[]` | — | — |
| `position` | `Number` | Yes | `0` | — | — |

**Defined Indexes:**
- `{ templateKey: 1, version: 1 }` · options: `{ unique: true }`

### Payment

- **MongoDB Collection:** `payments`
- **Source File:** `PhysioSphere-Backend/src/database/models/payment.model.ts`
- **Purpose:** Razorpay payment transaction ledger tracking signature verification, webhook reconciliation, and idempotency keys.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `gatewayPaymentId` | `String` | Yes | — | UNIQUE | — |
| `orderId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `Order` |
| `orderNumber` | `String` | Yes | — | — | — |
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `amountMinorUnits` | `Number` | Yes | — | — | — |
| `currency` | `String` | Yes | — | — | — |
| `method` | `String` | No | `"unknown"` | — | — |
| `status` | `String` | Yes | — | enum: `captured | failed | refunded` | — |
| `gatewayFeeMinorUnits` | `Number` | No | `0` | — | — |
| `capturedAt` | `Date` | No | `null` | — | — |

### Question

- **MongoDB Collection:** `questions`
- **Source File:** `PhysioSphere-Backend/src/database/models/question.model.ts`
- **Purpose:** Master Question Bank MCQs and clinical items with options, topic tags, difficulty, media refs, and approval workflow state.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `questionCode` | `String` | Yes | — | UNIQUE | — |
| `examCategories` | `[String]` | Yes | — | INDEXED | — |
| `countryCode` | `String` | Yes | — | — | — |
| `subject` | `String` | Yes | — | INDEXED | — |
| `topic` | `String` | Yes | — | INDEXED | — |
| `subtopic` | `String` | No | `""` | — | — |
| `clinicalSystem` | `String` | Yes | — | INDEXED | — |
| `competency` | `String` | No | `"Clinical Assessment"` | — | — |
| `difficulty` | `String` | Yes | — | enum: `easy | moderate | hard` | — |
| `cognitiveLevel` | `String` | No | `"clinical_reasoning"` | enum: `recall | application | clinical_reasoning` | — |
| `questionType` | `String` | No | `"standalone"` | enum: `standalone | case_based | media_enhanced` | — |
| `clinicalCaseId` | `Schema.Types.ObjectId` | No | `null` | — | `ClinicalCase` |
| `questionText` | `String` | Yes | — | — | — |
| `options` | `[{ key: String, text: String }]` | Yes | — | — | — |
| `correctOptionKey` | `String` | Yes | — | — | — |
| `correctRationale` | `String` | Yes | — | — | — |
| `distractorExplanations` | `Schema.Types.Mixed` | No | `{` | — | — |
| `clinicalReferences` | `[String]` | No | `[]` | — | — |
| `mediaUrls` | `[String]` | No | `[]` | — | — |
| `isAiDraft` | `Boolean` | No | `false` | — | — |
| `authorId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `clinicalReviewerId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `version` | `Number` | Yes | `1` | — | — |
| `approvalStatus` | `String` | No | `"draft"` | INDEXED; enum: `draft | in_review | approved | archived | retired` | — |
| `lastReviewedAt` | `Date` | No | `null` | — | — |
| `blueprintTag` | `String` | No | `"Core"` | — | — |
| `importBatchId` | `Schema.Types.ObjectId` | No | `null` | INDEXED | `ImportBatch` |
| `contentHash` | `String` | Yes | — | UNIQUE | — |

**Defined Indexes:**
- `{ examCategories: 1, approvalStatus: 1, subject: 1 }`

### ReadinessAssessment

- **MongoDB Collection:** `readiness_assessments`
- **Source File:** `PhysioSphere-Backend/src/database/models/readinessAssessment.model.ts`
- **Purpose:** Computed candidate readiness indices combining mock scores, topic mastery, and pathway milestone progress.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `studentId` | `String` | Yes | — | INDEXED | — |
| `examCategory` | `String` | Yes | — | — | — |
| `classification` | `String` | Yes | `"insufficient_data"` | — | — |
| `compositeIndex` | `Number` | Yes | `0` | — | — |
| `disclaimer` | `String` | Yes | `"Internal preparation readiness indicator only — not an official pass probability or regulatory licensing prediction."` | — | — |
| `factors` | `Number` | Yes | `0` | — | — |
| `factorExplanations` | `[String]` | No | `[]` | — | — |
| `evaluatedAt` | `Date` | Yes | `() => new Date()` | — | — |
| `mentorAssessment` | `Schema.Types.ObjectId` | Yes | `null` | — | `User` |

**Defined Indexes:**
- `{ studentUserId: 1, examCategory: 1 }` · options: `{ unique: true }`

### Refund

- **MongoDB Collection:** `refunds`
- **Source File:** `PhysioSphere-Backend/src/database/models/refund.model.ts`
- **Purpose:** Full and partial refund records, gateway status, allocated discount impact, and entitlement revocation tracking.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `refundNumber` | `String` | Yes | — | UNIQUE | — |
| `orderId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `Order` |
| `paymentId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `Payment` |
| `amountMinorUnits` | `Number` | Yes | — | — | — |
| `currency` | `String` | Yes | — | — | — |
| `type` | `String` | Yes | — | enum: `full | partial` | — |
| `reason` | `String` | Yes | — | — | — |
| `status` | `String` | No | `"processed"` | enum: `processed | failed` | — |
| `processedBy` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `processedAt` | `Date` | Yes | `() => new Date()` | — | — |

### Role

- **MongoDB Collection:** `roles`
- **Source File:** `PhysioSphere-Backend/src/database/models/role.model.ts`
- **Purpose:** Built-in and custom RBAC role definitions storing granular permission keys and mandatory MFA requirements.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `key` | `String` | Yes | — | UNIQUE | — |
| `name` | `String` | Yes | — | — | — |
| `description` | `String` | Yes | — | — | — |
| `permissions` | `[String]` | Yes | `[]` | — | — |
| `requiresMfa` | `Boolean` | Yes | `true` | — | — |
| `isSystem` | `Boolean` | Yes | `false` | — | — |

### ServiceItem

- **MongoDB Collection:** `services`
- **Source File:** `PhysioSphere-Backend/src/database/models/serviceItem.model.ts`
- **Purpose:** Master Service Catalogue single source of truth including regional/country pricing, promo config, mock mapping, validity, and portal features.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `currency` | `String` | Yes | — | — | — |
| `amountMinorUnits` | `Number` | Yes | — | — | — |
| `taxRateBps` | `Number` | Yes | `1800` | — | — |
| `taxInclusive` | `Boolean` | No | `false` | — | — |
| `promoAmountMinorUnits` | `Number` | No | `null` | — | — |
| `discountType` | `String` | No | `null` | enum: `fixed | percentage | null` | — |
| `discountValue` | `Number` | No | `null` | — | — |

### Session

- **MongoDB Collection:** `sessions`
- **Source File:** `PhysioSphere-Backend/src/database/models/session.model.ts`
- **Purpose:** Active refresh-token sessions supporting rotation, reuse detection, device tracking, and immediate RBAC revocation.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `userId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `tokenFamilyId` | `String` | Yes | — | INDEXED | — |
| `refreshTokenHash` | `String` | Yes | — | UNIQUE | — |
| `userAgent` | `String` | No | `"unknown"` | — | — |
| `ipAddress` | `String` | No | `"unknown"` | — | — |
| `revokedAt` | `Date` | No | `null` | — | — |
| `revokedReason` | `String` | No | `null` | — | — |
| `expiresAt` | `Date` | Yes | — | — | — |

**Defined Indexes:**
- `{ expiresAt: 1 }` · options: `{ expireAfterSeconds: 0 }`
- `{ userId: 1, revokedAt: 1 }`

### SopStandard

- **MongoDB Collection:** `sop_standards`
- **Source File:** `PhysioSphere-Backend/src/database/models/sopStandard.model.ts`
- **Purpose:** Reference catalogue of UK HCPC Standards of Proficiency items used inside the SOP Mapping workspace.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `code` | `String` | Yes | — | UNIQUE | — |
| `domainNumber` | `Number` | Yes | — | INDEXED | — |
| `domainTitle` | `String` | Yes | — | — | — |
| `standardText` | `String` | Yes | — | — | — |
| `guidancePrompt` | `String` | Yes | — | — | — |
| `version` | `String` | Yes | `"HCPC-PT-2023"` | — | — |
| `isActive` | `Boolean` | Yes | `true` | — | — |

### StudentAnswer

- **MongoDB Collection:** `student_answers`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentAnswer.model.ts`
- **Purpose:** Normalized per-question response and timing telemetry linked to ExaminationAttempt records.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `attemptId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `ExaminationAttempt` |
| `questionId` | `String` | Yes | — | — | — |
| `sectionIndex` | `Number` | Yes | — | — | — |
| `selectedOptionKey` | `String` | No | `null` | — | — |
| `isFlagged` | `Boolean` | No | `false` | — | — |
| `eliminatedOptions` | `[String]` | No | `[]` | — | — |
| `highlights` | `[String]` | No | `[]` | — | — |
| `noteText` | `String` | No | `""` | — | — |
| `firstVisitedAt` | `Date` | No | `null` | — | — |
| `lastVisitedAt` | `Date` | No | `null` | — | — |
| `cumulativeQuestionTimeMs` | `Number` | No | `0` | — | — |
| `caseViewingTimeMs` | `Number` | No | `0` | — | — |
| `revisitCount` | `Number` | No | `0` | — | — |
| `answerSelectedAt` | `Date` | No | `null` | — | — |
| `answerChangeCount` | `Number` | No | `0` | — | — |
| `answerHistory` | `[{ optionKey: String, changedAt: Date }]` | No | `[]` | — | — |
| `savedVersion` | `Number` | No | `1` | — | — |

**Defined Indexes:**
- `{ attemptId: 1, questionId: 1 }` · options: `{ unique: true }`

### StudentDocument

- **MongoDB Collection:** `documents`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentDocument.model.ts`
- **Purpose:** Metadata and private B2/S3 object keys for uploaded identity, academic, and regulatory documents with review status.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `versionNumber` | `Number` | Yes | — | — | — |
| `fileName` | `String` | Yes | — | — | — |
| `mimeType` | `String` | Yes | — | — | — |
| `sizeBytes` | `Number` | Yes | — | — | — |
| `sha256Checksum` | `String` | Yes | — | — | — |
| `storageProvider` | `String` | Yes | — | — | — |
| `storageKey` | `String` | Yes | — | — | — |
| `scanStatus` | `String` | Yes | `"clean"` | enum: `pending | clean | quarantined` | — |
| `uploadedBy` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `uploadedAt` | `Date` | Yes | `() => new Date()` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, category: 1 }`

### StudentGuidance

- **MongoDB Collection:** `student_guidance`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentGuidance.model.ts`
- **Purpose:** Counsellor/mentor recommendations, next-step advisories, and pathway notes visible in Student Portal.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `studentUserId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `authorUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `authorName` | `String` | Yes | — | — | — |
| `category` | `String` | Yes | `"general"` | enum: `academic | exam_prep | pathway | coaching | general` | — |
| `title` | `String` | Yes | — | — | — |
| `body` | `String` | Yes | — | — | — |
| `recommendedExamCode` | `String` | No | `null` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, createdAt: -1 }`

### StudentPathway

- **MongoDB Collection:** `student_pathways`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentPathway.model.ts`
- **Purpose:** Student-specific instantiated career journey tracking completed, active, blocked, and overdue milestones.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `stageKey` | `String` | Yes | — | — | — |
| `name` | `String` | Yes | — | — | — |
| `order` | `Number` | Yes | — | — | — |
| `description` | `String` | Yes | — | — | — |
| `category` | `String` | Yes | — | — | — |
| `isOptional` | `Boolean` | Yes | `false` | — | — |
| `isConditional` | `Boolean` | Yes | `false` | — | — |
| `parallelGroup` | `String` | No | `null` | — | — |
| `requiredDocuments` | `[String]` | No | `[]` | — | — |
| `optionalDocuments` | `[String]` | No | `[]` | — | — |
| `servicePriceMinorUnits` | `Number` | Yes | `0` | — | — |
| `regulatorFeeDisplay` | `String` | No | `""` | — | — |
| `currency` | `String` | Yes | `"INR"` | — | — |
| `estimatedDuration` | `String` | Yes | `"2–4 weeks"` | — | — |
| `assignedDepartment` | `String` | Yes | `"Licensing"` | — | — |
| `assignedMentorId` | `Schema.Types.ObjectId` | No | `null` | — | `User` |
| `approvalRequired` | `Boolean` | Yes | `true` | — | — |
| `completionCriteria` | `String` | Yes | `""` | — | — |
| `studentInstructions` | `String` | Yes | `""` | — | — |
| `supportingResources` | `[{ label: String, url: String }]` | No | `[]` | — | — |
| `position` | `Number` | Yes | `0` | — | — |
| `stageStatus` | `String` | Yes | `"Not Started"` | — | — |
| `paymentStatus` | `String` | Yes | `"not_required"` | enum: `not_required | pending | paid | refunded` | — |
| `serviceStatus` | `String` | Yes | `"not_started"` | enum: `not_started | in_progress | completed` | — |
| `regulatoryOutcomeStatus` | `String` | Yes | `"not_applicable"` | enum: `not_applicable | pending | approved | rejected | appeal` | — |
| `studentVisibleNotes` | `String` | No | `""` | — | — |
| `confidentialInternalNotes` | `String` | No | `""` | — | — |
| `deadlineAt` | `Date` | No | `null` | — | — |
| `internalCompetencyScore` | `Number` | No | `null` | — | — |
| `changeLog` | `[ { actorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null }, changedAt: { type: Date, required: true }, reason: { type: String, required: true }, evidenceRef: { type: String, default: null }, changes: { type: Schema.Types.Mixed, default: {} }, }, ]` | Yes | `null` | — | `User` |

**Defined Indexes:**
- `{ studentUserId: 1, status: 1 }`

### StudentProfile

- **MongoDB Collection:** `student_profiles`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentProfile.model.ts`
- **Purpose:** Authoritative student record holding `PS-YYYY-XXXXXX`, residence vs billing vs target country, KYC/academic data, and QR token.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `userId` | `Schema.Types.ObjectId` | Yes | — | UNIQUE | `User` |
| `studentId` | `String` | Yes | — | UNIQUE | — |
| `fullName` | `String` | Yes | — | — | — |
| `age` | `Number` | Yes | — | — | — |
| `gender` | `String` | Yes | — | enum: `female | male | non_binary | prefer_not_to_say` | — |
| `residentialAddress` | `String` | Yes | — | — | — |
| `residentialCountry` | `String` | Yes | — | — | — |
| `billingCountry` | `String` | No | `null` | — | — |
| `phoneCountryCode` | `String` | Yes | — | — | — |
| `phoneNumber` | `String` | Yes | — | — | — |
| `avatarDataUrl` | `String` | No | `null` | — | — |
| `destinationDecision` | `String` | Yes | — | INDEXED; enum: `decided | not_decided` | — |
| `targetCountryCode` | `String` | No | `null` | INDEXED; enum: `...DESTINATION_COUNTRIES | null` | — |
| `targetAuthorityCode` | `String` | No | `null` | INDEXED; enum: `...ALL_AUTHORITY_CODES | null` | — |
| `targetExamCode` | `String` | No | `null` | — | — |
| `targetState` | `String` | No | `null` | — | — |
| `qrVerificationCode` | `String` | Yes | — | UNIQUE | — |
| `termsAcceptedAt` | `Date` | Yes | — | — | — |
| `privacyAcceptedAt` | `Date` | Yes | — | — | — |
| `marketingConsent` | `Boolean` | Yes | `false` | — | — |
| `firstLoginCompleted` | `Boolean` | Yes | `false` | — | — |
| `assignedMentorId` | `Schema.Types.ObjectId` | No | `null` | INDEXED | `User` |
| `assignedCounsellorId` | `Schema.Types.ObjectId` | No | `null` | INDEXED | `User` |
| `tags` | `[String]` | No | `[]` | INDEXED | — |
| `archivedAt` | `Date` | No | `null` | INDEXED | — |
| `profileVerificationStatus` | `String` | No | `"pending"` | INDEXED; enum: `pending | verified | correction_required | rejected` | — |
| `academicVerificationStatus` | `String` | No | `"pending"` | INDEXED; enum: `pending | verified | correction_required | rejected` | — |
| `registrationVerificationStatus` | `String` | No | `"pending"` | INDEXED; enum: `pending | verified | correction_required | rejected` | — |
| `academicProfile` | `String` | No | `null` | — | — |
| `shortlistedCountries` | `[String]` | No | `[]` | enum: `...DESTINATION_COUNTRIES` | — |
| `bookmarkedQuestionCodes` | `[String]` | No | `[]` | — | — |
| `targetExamDate` | `Date` | No | `null` | — | — |
| `primaryGoal` | `String` | No | `null` | INDEXED; enum: `...STUDENT_GOALS | null` | — |
| `secondaryGoals` | `[String]` | No | `[]` | — | — |
| `completedRequirements` | `[String]` | No | `[]` | — | — |

**Defined Indexes:**
- `{ destinationDecision: 1, targetCountryCode: 1, targetAuthorityCode: 1 }`

### StudentSegment

- **MongoDB Collection:** `student_segments`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentSegment.model.ts`
- **Purpose:** Dynamic/saved student cohort filters for targeted CRM actions and promotions.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `field` | `String` | Yes | — | — | — |
| `operator` | `String` | Yes | — | — | — |
| `value` | `Schema.Types.Mixed` | Yes | — | — | — |

### StudentTag

- **MongoDB Collection:** `student_tags`
- **Source File:** `PhysioSphere-Backend/src/database/models/studentTag.model.ts`
- **Purpose:** Operational labels applied to student profiles by authorised admins.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `name` | `String` | Yes | — | — | — |
| `slug` | `String` | Yes | — | UNIQUE | — |
| `color` | `String` | Yes | `"#163D73"` | — | — |
| `description` | `String` | No | `""` | — | — |
| `createdBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |

### StudyPlan

- **MongoDB Collection:** `study_plans`
- **Source File:** `PhysioSphere-Backend/src/database/models/studyPlan.model.ts`
- **Purpose:** Weekly and topic-focused preparation schedules calibrated by mentors/professors or students.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `weekNumber` | `Number` | Yes | — | — | — |
| `focusTopics` | `[String]` | No | `[]` | — | — |
| `targetHours` | `Number` | Yes | — | — | — |
| `targetMocks` | `Number` | Yes | `1` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, examCategory: 1, status: 1 }`

### SupportTicket

- **MongoDB Collection:** `support_tickets`
- **Source File:** `PhysioSphere-Backend/src/database/models/supportTicket.model.ts`
- **Purpose:** Bidirectional Student <-> Support Desk ticket threads with category, priority, SLA tracking, and assignee.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `senderUserId` | `Schema.Types.ObjectId` | Yes | — | — | `User` |
| `senderAccountType` | `String` | Yes | — | enum: `student | admin` | — |
| `senderName` | `String` | Yes | — | — | — |
| `body` | `String` | Yes | — | — | — |
| `isInternal` | `Boolean` | Yes | `false` | — | — |
| `createdAt` | `Date` | Yes | `() => new Date()` | — | — |

**Defined Indexes:**
- `{ studentUserId: 1, updatedAt: -1 }`

### SystemSetting

- **MongoDB Collection:** `system_settings`
- **Source File:** `PhysioSphere-Backend/src/database/models/systemSetting.model.ts`
- **Purpose:** Editable operational settings (`monthly_revenue_target_inr_minor`, `commerce.discount_rules`, `commerce.promotions`, security flags).
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `key` | `String` | Yes | — | UNIQUE | — |
| `value` | `Schema.Types.Mixed` | Yes | — | — | — |
| `description` | `String` | Yes | — | — | — |
| `updatedBy` | `Schema.Types.ObjectId` | No | `null` | — | `User` |

### User

- **MongoDB Collection:** `users`
- **Source File:** `PhysioSphere-Backend/src/database/models/user.model.ts`
- **Purpose:** Core authentication identity (`email`, `passwordHash`, `accountType`, `roleKeys`, `isHiddenOwner`, TOTP MFA state, account status).
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `email` | `String` | Yes | — | UNIQUE | — |
| `passwordHash` | `String` | Yes | — | — | — |
| `accountType` | `String` | Yes | — | INDEXED; enum: `student | admin` | — |
| `roleKeys` | `[String]` | Yes | `[]` | — | — |
| `emailVerified` | `Boolean` | Yes | `false` | — | — |
| `emailVerifiedAt` | `Date` | No | `null` | — | — |
| `status` | `String` | Yes | `"pending_verification"` | INDEXED; enum: `pending_verification | active | suspended` | — |
| `suspensionReason` | `String` | No | `null` | — | — |
| `failedLoginAttempts` | `Number` | Yes | `0` | — | — |
| `lockUntil` | `Date` | No | `null` | — | — |
| `mfaEnabled` | `Boolean` | Yes | `false` | — | — |
| `mfaRequired` | `Boolean` | Yes | `false` | — | — |
| `mfaSecretEncrypted` | `String` | No | `null` | — | — |
| `mfaRecoveryCodesHash` | `[String]` | No | `[]` | — | — |
| `lastLoginAt` | `Date` | No | `null` | — | — |
| `isHiddenOwner` | `Boolean` | Yes | `false` | INDEXED | — |

**Defined Indexes:**
- `{ accountType: 1, status: 1 }`

### VerificationToken

- **MongoDB Collection:** `verification_tokens`
- **Source File:** `PhysioSphere-Backend/src/database/models/verificationToken.model.ts`
- **Purpose:** Single-use hashed tokens for mandatory free-registration email verification.
- **Timestamps:** `createdAt`, `updatedAt` (auto-managed by Mongoose)

| Field Name | Type | Mandatory | Default | Constraints / Allowed Enums | Relationship (`ref`) |
|---|---|:---:|---|---|---|
| `userId` | `Schema.Types.ObjectId` | Yes | — | INDEXED | `User` |
| `tokenHash` | `String` | Yes | — | UNIQUE | — |
| `usedAt` | `Date` | No | `null` | — | — |
| `expiresAt` | `Date` | Yes | — | — | — |

**Defined Indexes:**
- `{ expiresAt: 1 }` · options: `{ expireAfterSeconds: 0 }`
