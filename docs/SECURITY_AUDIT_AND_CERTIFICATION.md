# PhysioSphere Security Audit, Production Checklist & Certification Matrix

## 1. Security Architecture & Implemented Controls

- **Authentication & Sessions:** Password hashing via `bcryptjs` (`src/utils/password.ts`); short-lived JWT access tokens (`15m`) paired with opaque rotating refresh tokens stored hashed in MongoDB (`sessions`) with HttpOnly cookies (`src/modules/auth/`). Refresh-token reuse revokes the active session family immediately. Expiring single-use email verification & password reset tokens stored hashed with TTL indexes.
- **MFA & Failed-Login Protection:** Mandatory TOTP MFA for all 13 privileged administrative roles (`ROLE_DEFINITIONS` in `src/constants/roles.ts`), failed login lockout counters, and immediate session revocation upon account suspension.
- **Role-Based Access Control (RBAC) & Data Isolation:** Enforced at Express middleware + service + ownership layers (`src/middleware/rbac.ts`, `src/utils/studentAccess.ts`):
  - Students cannot read other students' records, confidential `internal_notes`, `isInternal` support replies, or unreleased answer keys.
  - `clinical_mentor` roles are scoped strictly via `MentorAssignmentModel` (`students:read_assigned`).
  - `finance_manager` roles are blocked from reading student academic/identity documents inside 360° CRM (`documentsRestricted: true`).
  - `question_author` cannot approve or publish questions or paid packages (`CLINICAL_VERIFICATION_REQUIRED`).
- **Injection, XSS, CSRF & Transport Hardening:** Custom NoSQL `$` / prototype-pollution key sanitizer (`src/middleware/sanitize.ts`) + Zod validation across all routes; `helmet` CSP/HSTS/nosniff (`src/config/security.ts`), exact-origin CORS (`src/config/cors.ts`, no wildcard `*` with credentials), rate limiting (`src/middleware/rateLimiter.ts`), and CSV formula-injection neutralization (`csvEscape` in `src/modules/reports/reports.routes.ts`).
- **Payments & Examination Integrity:** Razorpay HMAC-SHA256 verification over `req.rawBody`, `gatewayEventId` idempotency, integer minor currency units (`paise`/`cents`), and server-authoritative UTC attempt deadlines (`src/modules/exam-engine/examEngine.service.ts`) that strip `correctOptionKey` / `correctRationale` during active `authentic` sessions.
- **Private Object Storage:** Expiring S3/Backblaze B2 pre-signed URLs (`src/services/documentStorage.service.ts`) with `forcePathStyle: true` — documents are never stored publicly or committed to local Render ephemeral disk.

---

## 2. Production Deployment Go/No-Go Checklist

- [x] `PhysioSphere-Backend` builds independently (`npm run build`) and passes all automated suites (`npm test`).
- [x] `PhysioSphere` Next.js 15 frontend builds independently (`npm run build`) and passes all automated component/domain tests.
- [x] `.env.example` contains empty credential placeholders only; `.env` is gitignored.
- [x] `main` production branch preserved untouched while development proceeds on `feat/enterprise-platform`.
- [ ] **Owner Action:** Add Render / developer static IPs to MongoDB Atlas **Network Access -> IP Access List**.
- [ ] **Owner Action:** Create a **bucket-scoped Backblaze B2 Application Key** (replacing the Master Application Key used in local `.env`) and populate Render environment variables.
- [ ] **Owner Action:** Configure live Razorpay keys & webhook URL (`https://api.physiosphere.in/api/v1/payments/webhook/razorpay`) and verified Resend sender domain.
- [ ] **Owner Action:** Import `Physiosphere assistance at various levels.xlsx` via `npm run import:catalogue` once the workbook is placed on the host, and perform clinical reviewer sign-off on paid mock question banks before flipping draft packages to `status: "published"`.
- [ ] **Owner Action:** Verify Vercel (`NEXT_PUBLIC_API_BASE_URL`), Render (`physiosphere-backend`), and Cloudflare DNS records match exact provider values, then approve merge of `feat/enterprise-platform` -> `main`.

---

## 3. Known Limitations & External Dependencies Ledger

1. **MongoDB Atlas Live Connection Blocked Locally by IP Whitelist:** Direct `npm run migrate` against Atlas timed out because the current machine IP is not yet in the cluster IP Access List; all backend tests execute deterministically against `MongoMemoryReplSet` until Atlas IP allowlisting is updated.
2. **Service Catalogue Workbook Pending Delivery:** `Physiosphere assistance at various levels.xlsx` is not present in the workspace; `src/scripts/import-service-catalogue.ts` is ready to ingest it upon delivery.
3. **Draft Paid Packages & Diagnostic Seed Scope:** Section 21 INR/USD packages are seeded in `draft` (`clinicallyVerified: false`) by design so unreviewed paid exams cannot be accidentally sold. Six free diagnostic exams and sample clinical cases/questions are seeded and active.
4. **Malware Scanning Hook:** `StudentDocument` tracks `scanStatus` (`pending | clean | quarantined`) and `document_review` workflows; connecting an external AV daemon (e.g., ClamAV sidecar or S3 webhook scanner) is recommended before accepting untrusted public PDFs at high volume.

---

## 4. Final 18-Phase Implementation Certification Matrix

| Phase | Scope Delivered | Primary Implementation Evidence | Status |
| :--- | :--- | :--- | :--- |
| **01** | Repository audit, branch setup, dependency matrix | `PhysioSphere/docs/`, `feat/enterprise-platform` | Verified |
| **02** | Independent `PhysioSphere-Backend` Node/TS service | `PhysioSphere-Backend/package.json`, `src/app.ts`, `src/server.ts` | Verified |
| **03** | MongoDB Atlas integration, migrations `001–004`, validation | `src/config/database.ts`, `src/config/env.ts`, `src/database/migrations/` | Implemented (Atlas IP whitelist pending) |
| **04** | Auth, PS ID allocation, email verification, 13-role RBAC + TOTP | `src/modules/auth/`, `src/constants/roles.ts`, `tests/security/` | Verified |
| **05** | Student Portal shell, profile & interactive 3D Digital ID | `src/app/student/profile/`, `src/app/student/id-card/`, `DigitalStudentIdCard.tsx` | Verified |
| **06** | Country discovery, comparison & Paid Selection Consultation | `src/modules/countries/`, `src/modules/consultations/`, `src/app/student/consultation/` | Verified |
| **07** | Dynamic licensing pathway engine & XYFlow builders | `src/modules/pathways/`, `src/app/student/journey/`, `src/app/admin/pathways/` | Verified |
| **08** | Private document vault (B2/S3), HCPC SOP Mapping, CORU distinction | `src/modules/documents/`, `src/modules/hcpc/`, `src/modules/coru/` | Verified |
| **09** | Services, packages, regional INR/USD pricing, Razorpay & refunds | `src/modules/commerce/`, `src/modules/payments/`, `m3-payments-entitlements.test.ts` | Verified |
| **10** | Question bank, clinical cases, clinical review gate & exam builder | `src/modules/question-bank/`, `src/modules/examinations/`, `src/app/admin/exams/` | Verified |
| **11** | Six authentic CBT layouts (NPTE, DHA, DOH, CPTE, APC, MOHAP) | `PhysioSphere/src/components/exams/*.tsx`, `ExamLayouts.test.tsx` | Verified |
| **12** | Server-authoritative timer, autosave, session takeover, scoring | `src/modules/exam-engine/`, `m3-question-bank-and-exam-engine.test.ts` | Verified |
| **13** | Performance analytics, explainable readiness & study planner | `src/modules/analytics/`, `src/modules/study-planner/`, `src/app/student/performance/` | Verified |
| **14** | 360° CRM, mentor isolation, internal notes, ₹10L Revenue Centre | `src/modules/dashboard/`, `src/modules/mentors/`, `src/app/admin/crm/`, `src/app/admin/revenue/` | Verified |
| **15** | Notifications, support tickets, CSV exports, settings, durable jobs | `src/jobs/jobQueue.service.ts`, `src/modules/notifications|support|reports|settings/` | Verified |
| **16** | Render (`render.yaml`), Dockerfile, Vercel, Cloudflare & GitHub CI | `render.yaml`, `Dockerfile`, `.github/workflows/`, `docs/DEPLOYMENT_AND_HOSTING.md` | Verified |
| **17** | Security, NoSQL injection, CORS, concurrency & WCAG a11y tests | `tests/security/m5-security-and-hardening.test.ts`, `AccessibilityAndHardening.test.tsx` | Verified |
| **18** | Staging readiness, certification matrix, release checklist | `docs/SECURITY_AUDIT_AND_CERTIFICATION.md`, `/api/docs.json` | Verified (Staging/Prod launch gated on owner approvals) |
