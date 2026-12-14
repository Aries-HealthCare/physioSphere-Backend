# PhysioSphere — Complete REST API Reference (v1)

**Base URL (Local Dev):** `http://localhost:4000/api/v1`  
**Base URL (Production):** `https://api.physiosphere.in/api/v1`  
**OpenAPI Interactive UI:** `GET /api/docs` (Swagger UI when enabled) · Spec JSON: `GET /api/docs.json`  
**Authentication Scheme:** HTTP Bearer JWT Access Token (`15m` TTL) + HttpOnly SameSite Refresh Cookie (`7d` TTL, rotation + reuse detection) · Mandatory TOTP MFA for privileged admin roles.  
**Total Documented Endpoints:** `242` endpoints across `28` modules (`38` v1 router mounts).  

> **Security Notice:** All example payloads below use strictly synthetic placeholders (`PS-2026-0001`, `student@example.in`, `Bearer <JWT_ACCESS_TOKEN>`). Never paste live credentials, Razorpay webhook secrets, or real student PII.

## Standard Error Response Envelope & HTTP Status Codes

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please check the submitted fields and try again.",
    "details": { "email": ["Invalid email address"] },
    "requestId": "req_01J...",
  }
}
```

| Status | Meaning | Common Error Codes |
| :--- | :--- | :--- |
| `200` / `201` | Request succeeded / Resource created | — |
| `400` | Invalid state transition, domain rule, or malformed input | `EMPTY_CUSTOM_PACKAGE`, `CURRENCY_BILLING_COUNTRY_MISMATCH`, `INVALID_PACKAGE_PRICE` |
| `401` | Missing, expired, or revoked access/refresh token | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `SECURITY_REFRESH_TOKEN_REUSE` |
| `403` | Authenticated user lacks required RBAC permission, MFA, or resource ownership | `FORBIDDEN`, `MFA_REQUIRED`, `ENTITLEMENT_REQUIRED`, `COUNTRY_SCOPE_RESTRICTED` |
| `404` | Requested entity or route does not exist | `NOT_FOUND`, `ROUTE_NOT_FOUND`, `SERVICE_NOT_AVAILABLE` |
| `409` | Duplicate unique identifier or idempotency conflict | `DUPLICATE_EMAIL`, `DUPLICATE_CODE` |
| `422` | Zod request schema validation failure | `VALIDATION_ERROR` |
| `429` | API or auth rate limiter threshold exceeded | `RATE_LIMIT_EXCEEDED` |
| `503` | Database readiness degraded or external integration unconfigured | `SERVICE_UNAVAILABLE` |

## Endpoint Summary by Module

| Module | Endpoints | Related Database Models | Related Frontend Views |
| :--- | ---: | :--- | :--- |
| [`admin`](#module-admin) | 27 | User, AdminProfile, Role, AuditLog, Session | AdminPortalShell.tsx, /admin/admin-management/, /admin/roles/, /admin/system-health/, /admin/audit-logs/, /admin/crm/ |
| [`analytics`](#module-analytics) | 6 | ExaminationResult, ExaminationAttempt, ReadinessAssessment, InterventionTask, StudentPathway | /student/performance/, /admin/analytics/ |
| [`auth`](#module-auth) | 9 | User, Session, StudentProfile, AdminProfile, VerificationToken, PasswordResetToken | /login/, /register/, /verify-email/, /forgot-password/, /reset-password/ |
| [`coaching`](#module-coaching) | 9 | CoachingProgramme, Appointment, Entitlement, AdminProfile | /student/coaching/, /student/appointments/, /admin/mentorship/ |
| [`commerce`](#module-commerce) | 30 | ServiceItem, PackageItem, CustomPackage, Coupon, PromotionRedemption, SystemSetting | AdminServiceCataloguePanel.tsx, AdminPackagesAndFulfillmentPanel.tsx, CustomPackageBuilderView.tsx, /student/packages/ |
| [`consultations`](#module-consultations) | 6 | ConsultationRequest, Appointment, Entitlement | /student/consultation/, /admin/leads/ |
| [`content`](#module-content) | 2 | ContentItem, AuditLog | /admin/content/, /blog/, /faq/, /books/ |
| [`coru`](#module-coru) | 4 | CoruCase, StudentDocument | /student/coru/, /admin/compliance/ |
| [`dashboard`](#module-dashboard) | 8 | User, StudentProfile, Lead, Order, Payment, Refund, Examination, ExaminationAttempt, AuditLog, SystemSetting | /admin/page.tsx, AdminPortalShell.tsx |
| [`docs`](#module-docs) | 1 | OpenAPI 3.1 Spec | /api/docs Swagger UI |
| [`documents`](#module-documents) | 7 | StudentDocument, AuditLog | /student/documents/, /admin/compliance/ |
| [`exam-engine`](#module-exam-engine) | 12 | Examination, ExaminationAttempt, StudentAnswer, ExaminationResult, Entitlement, AuditLog | /student/exams/attempt/, /student/exams/results/ |
| [`examinations`](#module-examinations) | 10 | Examination, ExaminationProfile, ExaminationAttempt, Entitlement | /admin/exams/, /admin/exam-configurations/, /student/exams/ |
| [`hcpc`](#module-hcpc) | 6 | HcpcSopMapping, SopStandard, StudentDocument | /student/hcpc-sop/, /admin/compliance/ |
| [`health`](#module-health) | 2 | None (ping check) | Render / Vercel Liveness Probe |
| [`imports`](#module-imports) | 5 | ImportBatch, Examination, Question, ClinicalCase, ServiceItem | /admin/exams/?tab=imports |
| [`leads`](#module-leads) | 11 | Lead, InternalNote, InterventionTask, StudentProfile | /admin/leads/, LeadEnquiryForm |
| [`mentors`](#module-mentors) | 11 | AdminProfile, MentorAssignment, StudentGuidance, StudentProfile | /admin/mentorship/, /student/guidance/ |
| [`notifications`](#module-notifications) | 6 | Notification, MessageTemplate, BackgroundJob | /student/notifications/, /admin/communications/ |
| [`pathways`](#module-pathways) | 12 | PathwayTemplate, StudentPathway, Country, LicensingAuthority | FlightToYourFuture.tsx, /student/journey/, /admin/pathways/ |
| [`payments`](#module-payments) | 19 | Order, Payment, Invoice, Refund, Entitlement, CustomPackage, AuditLog | /student/payments/, /admin/commerce/?tab=payments, /admin/invoices/, /admin/refunds/ |
| [`public`](#module-public) | 1 | ContentItem, Country, Lead, ConsultationRequest, StudentProfile | Homepage, LeadEnquiryForm, /verify-id/ |
| [`question-bank`](#module-question-bank) | 10 | Question, ClinicalCase, StudentAnswer | /admin/exams/?tab=questions, /admin/exams/?tab=cases, /student/topics/ |
| [`reports`](#module-reports) | 3 | Order, Payment, Refund, Lead, StudentProfile, ExaminationResult | /admin/analytics/, /admin/revenue/ |
| [`settings`](#module-settings) | 5 | SystemSetting, AuditLog | /admin/settings/ |
| [`students`](#module-students) | 13 | User, StudentProfile, StudentPathway, StudentGuidance, Entitlement, AuditLog | StudentPortalLayout.tsx, StudentDashboardView.tsx, /student/profile/, /student/id-card/, /admin/students/ |
| [`study-planner`](#module-study-planner) | 3 | StudyPlan, MentorAssignment | /student/study-planner/, /admin/mentorship/?tab=planner |
| [`support`](#module-support) | 4 | SupportTicket, AuditLog | /student/support/, /admin/support/ |

---

## Module: `admin`

- **Related DB Models:** `User`, `AdminProfile`, `Role`, `AuditLog`, `Session`
- **Frontend Consumers:** `AdminPortalShell.tsx`, `/admin/admin-management/`, `/admin/roles/`, `/admin/system-health/`, `/admin/audit-logs/`, `/admin/crm/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/me/workspace` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/roles` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/roles/:key` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/users` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/users` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/users/:userId/roles` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/users/:userId/profile` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/users/:userId/status` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/users/:userId/revoke-sessions` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/audit-logs` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/audit-logs/export` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/search` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/students/:userId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/students/:userId/destination` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/students/:userId/verifications` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/students/bulk/preview` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/students/bulk/execute` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/tags` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/tags` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `DELETE` | `/api/v1/admin/tags/:tagId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/segments` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/segments` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `DELETE` | `/api/v1/admin/segments/:segmentId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/segments/evaluate` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `GET` | `/api/v1/admin/interventions` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `PATCH` | `/api/v1/admin/interventions/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |
| `POST` | `/api/v1/admin/questions/publish` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/admin/admin.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/admin/me/workspace</code></summary>

```http
GET /api/v1/admin/me/workspace HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "admin",
    "status": "ok"
  }
}
```
</details>

## Module: `analytics`

- **Related DB Models:** `ExaminationResult`, `ExaminationAttempt`, `ReadinessAssessment`, `InterventionTask`, `StudentPathway`
- **Frontend Consumers:** `/student/performance/`, `/admin/analytics/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/analytics/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |
| `GET` | `/api/v1/analytics/examinations` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |
| `POST` | `/api/v1/analytics/examinations/:examCode/regrade` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |
| `GET` | `/api/v1/readiness/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |
| `POST` | `/api/v1/readiness/evaluate` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |
| `POST` | `/api/v1/readiness/:studentUserId/mentor-assessment` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/analytics/analytics.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/analytics/me</code></summary>

```http
GET /api/v1/analytics/me HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "analytics",
    "status": "ok"
  }
}
```
</details>

## Module: `auth`

- **Related DB Models:** `User`, `Session`, `StudentProfile`, `AdminProfile`, `VerificationToken`, `PasswordResetToken`
- **Frontend Consumers:** `/login/`, `/register/`, `/verify-email/`, `/forgot-password/`, `/reset-password/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/verify-email` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `GET` | `/api/v1/auth/verify-email` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/login` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/mfa/setup` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/mfa/verify-setup` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/mfa/verify-login` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/refresh` | Bearer JWT | Authenticated User | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |
| `POST` | `/api/v1/auth/reset-password` | Public / Signed Webhook | None | `authRateLimiter` | Route/Controller validated | `src/modules/auth/auth.routes.ts` |

<details><summary>Sanitised Example for <code>POST /api/v1/auth/register</code></summary>

```http
POST /api/v1/auth/register HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "auth",
    "status": "ok"
  }
}
```
</details>

## Module: `coaching`

- **Related DB Models:** `CoachingProgramme`, `Appointment`, `Entitlement`, `AdminProfile`
- **Frontend Consumers:** `/student/coaching/`, `/student/appointments/`, `/admin/mentorship/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/coaching` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `POST` | `/api/v1/coaching/:id/enroll` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `POST` | `/api/v1/coaching/:id/sessions` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `POST` | `/api/v1/coaching/:id/materials` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `POST` | `/api/v1/coaching/:id/assignments` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `GET` | `/api/v1/appointments` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `PATCH` | `/api/v1/appointments/:id/reschedule` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `POST` | `/api/v1/appointments/:id/report` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |
| `PATCH` | `/api/v1/appointments/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coaching/coaching.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/coaching</code></summary>

```http
GET /api/v1/coaching HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "coaching",
    "status": "ok"
  }
}
```
</details>

## Module: `commerce`

- **Related DB Models:** `ServiceItem`, `PackageItem`, `CustomPackage`, `Coupon`, `PromotionRedemption`, `SystemSetting`
- **Frontend Consumers:** `AdminServiceCataloguePanel.tsx`, `AdminPackagesAndFulfillmentPanel.tsx`, `CustomPackageBuilderView.tsx`, `/student/packages/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/packages` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/packages` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `PATCH` | `/api/v1/packages/:code` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/packages/calculate-value` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/packages/:code/duplicate` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/packages/admin/analytics` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/services` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/services/admin/all` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/services/admin/content-catalog` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/services/preview-pricing` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/services/:code/quote` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/services/:code/duplicate` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/services` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `PATCH` | `/api/v1/services/:code` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `PATCH` | `/api/v1/services/:code/status` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/coupons` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/coupons` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/coupons/promotions` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/coupons/admin/discount-rules` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `PUT` | `/api/v1/coupons/admin/discount-rules` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `GET` | `/api/v1/coupons/admin/promotions` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `PUT` | `/api/v1/coupons/admin/promotions` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/commerce.routes.ts` |
| `POST` | `/api/v1/custom-packages/calculate` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `GET` | `/api/v1/custom-packages/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `POST` | `/api/v1/custom-packages` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `PATCH` | `/api/v1/custom-packages/:packageCode` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `POST` | `/api/v1/custom-packages/:packageCode/checkout` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `GET` | `/api/v1/custom-packages/admin/all` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `POST` | `/api/v1/custom-packages/admin/quote` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |
| `PATCH` | `/api/v1/custom-packages/admin/:packageCode` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/commerce/customPackage.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/packages</code></summary>

```http
GET /api/v1/packages HTTP/1.1
Host: api.physiosphere.in
Authorization: Bearer <JWT_ACCESS_TOKEN>
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "commerce",
    "status": "ok"
  }
}
```
</details>

## Module: `consultations`

- **Related DB Models:** `ConsultationRequest`, `Appointment`, `Entitlement`
- **Frontend Consumers:** `/student/consultation/`, `/admin/leads/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/consultations/config` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |
| `POST` | `/api/v1/consultations` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |
| `GET` | `/api/v1/consultations/me` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |
| `PATCH` | `/api/v1/consultations/:requestId/schedule` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |
| `GET` | `/api/v1/consultations/admin/list` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |
| `PATCH` | `/api/v1/consultations/admin/:requestId` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/consultations/consultations.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/consultations/config</code></summary>

```http
GET /api/v1/consultations/config HTTP/1.1
Host: api.physiosphere.in
Authorization: Bearer <JWT_ACCESS_TOKEN>
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "consultations",
    "status": "ok"
  }
}
```
</details>

## Module: `content`

- **Related DB Models:** `ContentItem`, `AuditLog`
- **Frontend Consumers:** `/admin/content/`, `/blog/`, `/faq/`, `/books/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/content` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/content/content.routes.ts` |
| `PATCH` | `/api/v1/content/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/content/content.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/content</code></summary>

```http
GET /api/v1/content HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "content",
    "status": "ok"
  }
}
```
</details>

## Module: `coru`

- **Related DB Models:** `CoruCase`, `StudentDocument`
- **Frontend Consumers:** `/student/coru/`, `/admin/compliance/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/coru/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coru/coru.routes.ts` |
| `PATCH` | `/api/v1/coru/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coru/coru.routes.ts` |
| `GET` | `/api/v1/coru/admin/list` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coru/coru.routes.ts` |
| `PATCH` | `/api/v1/coru/admin/:studentId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/coru/coru.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/coru/me</code></summary>

```http
GET /api/v1/coru/me HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "coru",
    "status": "ok"
  }
}
```
</details>

## Module: `dashboard`

- **Related DB Models:** `User`, `StudentProfile`, `Lead`, `Order`, `Payment`, `Refund`, `Examination`, `ExaminationAttempt`, `AuditLog`, `SystemSetting`
- **Frontend Consumers:** `/admin/page.tsx`, `AdminPortalShell.tsx`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/dashboard/admin/counters` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `POST` | `/api/v1/dashboard/revenue-command-centre/scenario` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `PATCH` | `/api/v1/dashboard/revenue-command-centre/target` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `GET` | `/api/v1/dashboard/admin/revenue/targets` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `GET` | `/api/v1/dashboard/business-targets` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `PUT` | `/api/v1/dashboard/business-targets` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `GET` | `/api/v1/dashboard/crm/students` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |
| `GET` | `/api/v1/dashboard/crm/students/:studentUserId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/dashboard/dashboard.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/dashboard/admin/counters</code></summary>

```http
GET /api/v1/dashboard/admin/counters HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "dashboard",
    "status": "ok"
  }
}
```
</details>

## Module: `docs`

- **Related DB Models:** `OpenAPI 3.1 Spec`
- **Frontend Consumers:** `/api/docs Swagger UI`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/docs.json` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/app.ts` |

<details><summary>Sanitised Example for <code>GET /api/docs.json</code></summary>

```http
GET /api/docs.json HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "docs",
    "status": "ok"
  }
}
```
</details>

## Module: `documents`

- **Related DB Models:** `StudentDocument`, `AuditLog`
- **Frontend Consumers:** `/student/documents/`, `/admin/compliance/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/documents/upload-intent` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `POST` | `/api/v1/documents` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `GET` | `/api/v1/documents/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `GET` | `/api/v1/documents/admin/all` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `GET` | `/api/v1/documents/student/:studentId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `GET` | `/api/v1/documents/:docId/download-url` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |
| `PATCH` | `/api/v1/documents/:docId/review` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/documents/documents.routes.ts` |

<details><summary>Sanitised Example for <code>POST /api/v1/documents/upload-intent</code></summary>

```http
POST /api/v1/documents/upload-intent HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "documents",
    "status": "ok"
  }
}
```
</details>

## Module: `exam-engine`

- **Related DB Models:** `Examination`, `ExaminationAttempt`, `StudentAnswer`, `ExaminationResult`, `Entitlement`, `AuditLog`
- **Frontend Consumers:** `/student/exams/attempt/`, `/student/exams/results/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/exam-attempts/start` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `GET` | `/api/v1/exam-attempts/:attemptId/state` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `PATCH` | `/api/v1/exam-attempts/:attemptId/answers` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/:attemptId/takeover-session` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/:attemptId/sections/:sectionIndex/lock` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/:attemptId/submit` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/:attemptId/security-event` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `GET` | `/api/v1/exam-attempts/admin/list` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/admin/:attemptId/integrity-review` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `POST` | `/api/v1/exam-attempts/admin/reconcile-expired` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `GET` | `/api/v1/exam-results/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |
| `GET` | `/api/v1/exam-results/:attemptId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/exam-engine/examEngine.routes.ts` |

<details><summary>Sanitised Example for <code>POST /api/v1/exam-attempts/start</code></summary>

```http
POST /api/v1/exam-attempts/start HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "exam-engine",
    "status": "ok"
  }
}
```
</details>

## Module: `examinations`

- **Related DB Models:** `Examination`, `ExaminationProfile`, `ExaminationAttempt`, `Entitlement`
- **Frontend Consumers:** `/admin/exams/`, `/admin/exam-configurations/`, `/student/exams/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/examinations/profiles` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `PATCH` | `/api/v1/examinations/profiles/:examCategory` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `GET` | `/api/v1/examinations/topics/summary` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `POST` | `/api/v1/examinations/topics/practice-set` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `POST` | `/api/v1/examinations/topics/practice-check` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `GET` | `/api/v1/examinations` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `POST` | `/api/v1/examinations/:id/publish` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `GET` | `/api/v1/examinations/:id` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `PATCH` | `/api/v1/examinations/:id` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |
| `DELETE` | `/api/v1/examinations/:id` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/examinations/examinations.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/examinations/profiles</code></summary>

```http
GET /api/v1/examinations/profiles HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "examinations",
    "status": "ok"
  }
}
```
</details>

## Module: `hcpc`

- **Related DB Models:** `HcpcSopMapping`, `SopStandard`, `StudentDocument`
- **Frontend Consumers:** `/student/hcpc-sop/`, `/admin/compliance/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/hcpc/standards` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |
| `PUT` | `/api/v1/hcpc/me/entries/:standardCode` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |
| `POST` | `/api/v1/hcpc/me/submit` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |
| `GET` | `/api/v1/hcpc/me/export` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |
| `GET` | `/api/v1/hcpc/admin/list` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |
| `PATCH` | `/api/v1/hcpc/admin/:studentId/entries/:standardCode/review` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/hcpc/hcpc.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/hcpc/standards</code></summary>

```http
GET /api/v1/hcpc/standards HTTP/1.1
Host: api.physiosphere.in
Authorization: Bearer <JWT_ACCESS_TOKEN>
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "hcpc",
    "status": "ok"
  }
}
```
</details>

## Module: `health`

- **Related DB Models:** `None (ping check)`
- **Frontend Consumers:** `Render / Vercel Liveness Probe`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health/live` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/app.ts` |
| `GET` | `/health/ready` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/app.ts` |

<details><summary>Sanitised Example for <code>GET /health/live</code></summary>

```http
GET /health/live HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "health",
    "status": "ok"
  }
}
```
</details>

## Module: `imports`

- **Related DB Models:** `ImportBatch`, `Examination`, `Question`, `ClinicalCase`, `ServiceItem`
- **Frontend Consumers:** `/admin/exams/?tab=imports`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/imports/batches` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/imports/imports.routes.ts` |
| `POST` | `/api/v1/imports/xml-batch` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/imports/imports.routes.ts` |
| `POST` | `/api/v1/imports/xml-upload` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/imports/imports.routes.ts` |
| `POST` | `/api/v1/imports/batches/:batchCode/rollback` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/imports/imports.routes.ts` |
| `POST` | `/api/v1/imports/excel-catalogue` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/imports/imports.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/imports/batches</code></summary>

```http
GET /api/v1/imports/batches HTTP/1.1
Host: api.physiosphere.in
Authorization: Bearer <JWT_ACCESS_TOKEN>
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "imports",
    "status": "ok"
  }
}
```
</details>

## Module: `leads`

- **Related DB Models:** `Lead`, `InternalNote`, `InterventionTask`, `StudentProfile`
- **Frontend Consumers:** `/admin/leads/`, `LeadEnquiryForm`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/leads` | Public / Signed Webhook | None | `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `GET` | `/api/v1/leads` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `GET` | `/api/v1/leads/reports/summary` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `POST` | `/api/v1/leads/admin` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `POST` | `/api/v1/leads/admin/import` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `GET` | `/api/v1/leads/prospects/unconverted` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `GET` | `/api/v1/leads/:leadId` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `PATCH` | `/api/v1/leads/:leadId` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `POST` | `/api/v1/leads/:leadId/notes` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `POST` | `/api/v1/leads/:leadId/tasks` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |
| `PATCH` | `/api/v1/leads/:leadId/tasks/:taskId` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/leads/leads.routes.ts` |

<details><summary>Sanitised Example for <code>POST /api/v1/leads</code></summary>

```http
POST /api/v1/leads HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "leads",
    "status": "ok"
  }
}
```
</details>

## Module: `mentors`

- **Related DB Models:** `AdminProfile`, `MentorAssignment`, `StudentGuidance`, `StudentProfile`
- **Frontend Consumers:** `/admin/mentorship/`, `/student/guidance/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/mentors/google-calendar/callback` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `GET` | `/api/v1/mentors/google-calendar/status` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `GET` | `/api/v1/mentors/google-calendar/auth-url` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `DELETE` | `/api/v1/mentors/google-calendar/disconnect` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `GET` | `/api/v1/mentors/available` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `PATCH` | `/api/v1/mentors/:userId/profile` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `POST` | `/api/v1/mentors/assignments` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `GET` | `/api/v1/mentors/my-students` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `POST` | `/api/v1/mentors/students/:studentUserId/guidance` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `GET` | `/api/v1/mentors/students/:studentUserId/internal-notes` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |
| `POST` | `/api/v1/mentors/students/:studentUserId/internal-notes` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/mentors/mentors.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/mentors/google-calendar/callback</code></summary>

```http
GET /api/v1/mentors/google-calendar/callback HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "mentors",
    "status": "ok"
  }
}
```
</details>

## Module: `notifications`

- **Related DB Models:** `Notification`, `MessageTemplate`, `BackgroundJob`
- **Frontend Consumers:** `/student/notifications/`, `/admin/communications/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/notifications/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |
| `PATCH` | `/api/v1/notifications/read-all` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |
| `GET` | `/api/v1/notifications/admin/overview` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |
| `GET` | `/api/v1/notifications/admin/templates` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |
| `POST` | `/api/v1/notifications/admin/templates` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |
| `POST` | `/api/v1/notifications/admin/:id/retry` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/notifications/notifications.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/notifications/me</code></summary>

```http
GET /api/v1/notifications/me HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "notifications",
    "status": "ok"
  }
}
```
</details>

## Module: `pathways`

- **Related DB Models:** `PathwayTemplate`, `StudentPathway`, `Country`, `LicensingAuthority`
- **Frontend Consumers:** `FlightToYourFuture.tsx`, `/student/journey/`, `/admin/pathways/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/pathways/templates` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `POST` | `/api/v1/pathways/templates` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `PATCH` | `/api/v1/pathways/templates/:id` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `POST` | `/api/v1/pathways/templates/:id/publish` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `POST` | `/api/v1/pathways/templates/:id/archive` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `GET` | `/api/v1/pathways/me` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `GET` | `/api/v1/pathways/me/all` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `POST` | `/api/v1/pathways/admin/students/:studentUserId/additional` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `GET` | `/api/v1/pathways/admin/student-pathways` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `GET` | `/api/v1/pathways/students/:studentId` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `POST` | `/api/v1/pathways/students/:studentId/stages` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |
| `PATCH` | `/api/v1/pathways/students/:studentId/stages/:stageKey` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/pathways/pathways.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/pathways/templates</code></summary>

```http
GET /api/v1/pathways/templates HTTP/1.1
Host: api.physiosphere.in
Authorization: Bearer <JWT_ACCESS_TOKEN>
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "pathways",
    "status": "ok"
  }
}
```
</details>

## Module: `payments`

- **Related DB Models:** `Order`, `Payment`, `Invoice`, `Refund`, `Entitlement`, `CustomPackage`, `AuditLog`
- **Frontend Consumers:** `/student/payments/`, `/admin/commerce/?tab=payments`, `/admin/invoices/`, `/admin/refunds/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/orders/admin/all` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/orders` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/orders/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/orders/:orderNumber/cancel` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/payments/webhook/razorpay` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/payments/admin/reconciliation` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/payments/reconcile/:orderNumber` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/refunds/admin/all` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/refunds` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/invoices/admin/all` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/invoices/me` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/invoices/:invoiceNumber/document` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/entitlements/me` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/entitlements/me/:id/renew` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `GET` | `/api/v1/entitlements/admin/all` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/entitlements/admin/:id/activate` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `PATCH` | `/api/v1/entitlements/admin/:id/extend` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `PATCH` | `/api/v1/entitlements/admin/:id/delivery` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |
| `POST` | `/api/v1/entitlements/claim-diagnostic` | Bearer JWT | Authenticated User | Global `apiRateLimiter` | Route/Controller validated | `src/modules/payments/payments.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/orders/admin/all</code></summary>

```http
GET /api/v1/orders/admin/all HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "payments",
    "status": "ok"
  }
}
```
</details>

## Module: `public`

- **Related DB Models:** `ContentItem`, `Country`, `Lead`, `ConsultationRequest`, `StudentProfile`
- **Frontend Consumers:** `Homepage`, `LeadEnquiryForm`, `/verify-id/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/public/verify-student-id/:code` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/public/public.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/public/verify-student-id/:code</code></summary>

```http
GET /api/v1/public/verify-student-id/:code HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "public",
    "status": "ok"
  }
}
```
</details>

## Module: `question-bank`

- **Related DB Models:** `Question`, `ClinicalCase`, `StudentAnswer`
- **Frontend Consumers:** `/admin/exams/?tab=questions`, `/admin/exams/?tab=cases`, `/student/topics/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/clinical-cases` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `POST` | `/api/v1/clinical-cases` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `PATCH` | `/api/v1/clinical-cases/:id/approve` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `GET` | `/api/v1/question-bank` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `GET` | `/api/v1/question-bank/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `PATCH` | `/api/v1/question-bank/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `POST` | `/api/v1/question-bank` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `POST` | `/api/v1/question-bank/bulk-import` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `POST` | `/api/v1/question-bank/import/moodle` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |
| `PATCH` | `/api/v1/question-bank/:id/review` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/question-bank/questionBank.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/clinical-cases</code></summary>

```http
GET /api/v1/clinical-cases HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "question-bank",
    "status": "ok"
  }
}
```
</details>

## Module: `reports`

- **Related DB Models:** `Order`, `Payment`, `Refund`, `Lead`, `StudentProfile`, `ExaminationResult`
- **Frontend Consumers:** `/admin/analytics/`, `/admin/revenue/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/reports/enterprise` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/reports/reports.routes.ts` |
| `GET` | `/api/v1/reports/export` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/reports/reports.routes.ts` |
| `GET` | `/api/v1/reports/revenue.csv` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/reports/reports.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/reports/enterprise</code></summary>

```http
GET /api/v1/reports/enterprise HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "reports",
    "status": "ok"
  }
}
```
</details>

## Module: `settings`

- **Related DB Models:** `SystemSetting`, `AuditLog`
- **Frontend Consumers:** `/admin/settings/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/settings` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/settings/settings.routes.ts` |
| `GET` | `/api/v1/settings/email-status` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/settings/settings.routes.ts` |
| `POST` | `/api/v1/settings/test-email` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/settings/settings.routes.ts` |
| `PUT` | `/api/v1/settings/:key` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/settings/settings.routes.ts` |
| `GET` | `/api/v1/settings/jobs` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/settings/settings.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/settings</code></summary>

```http
GET /api/v1/settings HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "settings",
    "status": "ok"
  }
}
```
</details>

## Module: `students`

- **Related DB Models:** `User`, `StudentProfile`, `StudentPathway`, `StudentGuidance`, `Entitlement`, `AuditLog`
- **Frontend Consumers:** `StudentPortalLayout.tsx`, `StudentDashboardView.tsx`, `/student/profile/`, `/student/id-card/`, `/admin/students/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/students/me/profile` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `PATCH` | `/api/v1/students/me/profile` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/me/id-card` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `POST` | `/api/v1/students/me/id-card/rotate-qr` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/me/navigation` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `PATCH` | `/api/v1/students/me/goals` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/me/dashboard-summary` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `PATCH` | `/api/v1/students/me/shortlist` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/me/bookmarks` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `POST` | `/api/v1/students/me/bookmarks` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `POST` | `/api/v1/students/me/destination` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/:studentId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |
| `GET` | `/api/v1/students/:studentId/documents` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/students/students.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/students/me/profile</code></summary>

```http
GET /api/v1/students/me/profile HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "students",
    "status": "ok"
  }
}
```
</details>

## Module: `study-planner`

- **Related DB Models:** `StudyPlan`, `MentorAssignment`
- **Frontend Consumers:** `/student/study-planner/`, `/admin/mentorship/?tab=planner`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/study-planner/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/study-planner/studyPlanner.routes.ts` |
| `PATCH` | `/api/v1/study-planner/:planId/tasks/:taskId` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/study-planner/studyPlanner.routes.ts` |
| `POST` | `/api/v1/study-planner/:planId/tasks` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/study-planner/studyPlanner.routes.ts` |

<details><summary>Sanitised Example for <code>GET /api/v1/study-planner/me</code></summary>

```http
GET /api/v1/study-planner/me HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "study-planner",
    "status": "ok"
  }
}
```
</details>

## Module: `support`

- **Related DB Models:** `SupportTicket`, `AuditLog`
- **Frontend Consumers:** `/student/support/`, `/admin/support/`

| Method | Endpoint | Auth | Required Permissions / Roles | Rate Limit | Validation Schema / Fields | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/support/tickets` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/support/support.routes.ts` |
| `GET` | `/api/v1/support/tickets/me` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/support/support.routes.ts` |
| `PATCH` | `/api/v1/support/tickets/:id` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/support/support.routes.ts` |
| `POST` | `/api/v1/support/tickets/:id/reply` | Public / Signed Webhook | None | Global `apiRateLimiter` | Route/Controller validated | `src/modules/support/support.routes.ts` |

<details><summary>Sanitised Example for <code>POST /api/v1/support/tickets</code></summary>

```http
POST /api/v1/support/tickets HTTP/1.1
Host: api.physiosphere.in
Content-Type: application/json
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "module": "support",
    "status": "ok"
  }
}
```
</details>
