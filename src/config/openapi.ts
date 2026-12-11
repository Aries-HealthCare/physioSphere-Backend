import { env } from "./env";

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "PhysioSphere Enterprise Backend API",
    version: "1.0.0",
    description:
      "REST API for PhysioSphere international physiotherapy licensing, student management, payments, server-authoritative CBT examinations, readiness analytics, CRM, and durable operations.",
  },
  servers: [
    {
      url: env.PUBLIC_API_URL,
      description: `Environment (${env.NODE_ENV})`,
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
  },
  paths: {
    "/health/live": {
      get: {
        tags: ["Health"],
        summary: "Liveness probe",
        responses: { "200": { description: "Process is alive" } },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        summary: "Readiness probe including MongoDB connectivity ping",
        responses: {
          "200": { description: "Database connected and service ready" },
          "503": { description: "Database disconnected" },
        },
      },
    },
    "/api/v1/auth/register": {
      post: {
        tags: ["Auth"],
        summary: "Register student account and atomically reserve PS-YYYY-XXXXXX Student ID",
        responses: {
          "201": { description: "Account created; verification email sent" },
          "409": { description: "Duplicate email" },
          "422": { description: "Validation error" },
        },
      },
    },
    "/api/v1/auth/verify-email": {
      post: {
        tags: ["Auth"],
        summary: "Consume single-use email token and activate Student ID",
        responses: {
          "200": { description: "Email verified and Student ID active" },
          "400": { description: "Invalid, expired, or reused token" },
        },
      },
    },
    "/api/v1/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Authenticate student or admin user (with mandatory TOTP MFA for privileged admins)",
        responses: {
          "200": { description: "Tokens issued or MFA challenge returned" },
          "401": { description: "Invalid credentials" },
          "403": { description: "Unverified or suspended account" },
        },
      },
    },
    "/api/v1/auth/refresh": {
      post: {
        tags: ["Auth"],
        summary: "Rotate refresh token cookie with reuse revocation",
        responses: { "200": { description: "Access token rotated" }, "401": { description: "Token expired or reused" } },
      },
    },
    "/api/v1/auth/logout": {
      post: {
        tags: ["Auth"],
        security: [{ bearerAuth: [] }],
        summary: "Revoke active session and clear refresh cookie",
        responses: { "200": { description: "Logged out" } },
      },
    },
    "/api/v1/auth/me": {
      get: {
        tags: ["Auth"],
        security: [{ bearerAuth: [] }],
        summary: "Return authenticated user, profile, and resolved permissions",
        responses: { "200": { description: "Current session context" } },
      },
    },
    "/api/v1/auth/forgot-password": {
      post: {
        tags: ["Auth"],
        summary: "Issue single-use expiring password reset email",
        responses: { "200": { description: "Accepted" } },
      },
    },
    "/api/v1/auth/reset-password": {
      post: {
        tags: ["Auth"],
        summary: "Reset password and revoke all active sessions",
        responses: { "200": { description: "Password reset completed" } },
      },
    },
    "/api/v1/students/{studentId}": {
      get: {
        tags: ["Students"],
        security: [{ bearerAuth: [] }],
        summary: "Fetch student profile (enforces student self-isolation or students:read)",
        responses: { "200": { description: "Student profile" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/public/verify-id/{code}": {
      get: {
        tags: ["Public"],
        summary: "Verify Digital Student ID membership using opaque QR code without exposing PII",
        responses: { "200": { description: "Educational membership status" }, "404": { description: "Not found" } },
      },
    },
    "/api/v1/leads": {
      post: {
        tags: ["Leads"],
        summary: "Submit public career evaluation / contact enquiry",
        responses: { "201": { description: "Lead saved" } },
      },
    },
    "/api/v1/countries": {
      get: {
        tags: ["Countries & Pathways"],
        summary: "List destination countries, licensing authorities, and official references",
        responses: { "200": { description: "Country matrix" } },
      },
    },
    "/api/v1/consultations": {
      post: {
        tags: ["Consultations"],
        security: [{ bearerAuth: [] }],
        summary: "Submit Country Selection Guidance consultation request",
        responses: { "201": { description: "Consultation created" } },
      },
    },
    "/api/v1/pathways/templates": {
      get: {
        tags: ["Pathways"],
        security: [{ bearerAuth: [] }],
        summary: "List country pathway templates and stages",
        responses: { "200": { description: "Pathway templates" } },
      },
    },
    "/api/v1/pathways/my": {
      get: {
        tags: ["Pathways"],
        security: [{ bearerAuth: [] }],
        summary: "Fetch student's active dynamic licensing pathway",
        responses: { "200": { description: "Student pathway" } },
      },
    },
    "/api/v1/documents": {
      get: {
        tags: ["Documents"],
        security: [{ bearerAuth: [] }],
        summary: "List student's uploaded private documents",
        responses: { "200": { description: "Document metadata list" } },
      },
      post: {
        tags: ["Documents"],
        security: [{ bearerAuth: [] }],
        summary: "Initiate private Backblaze B2 upload or record versioned document",
        responses: { "201": { description: "Document created" } },
      },
    },
    "/api/v1/hcpc/sop": {
      get: {
        tags: ["HCPC & CORU"],
        security: [{ bearerAuth: [] }],
        summary: "Fetch student HCPC Standards of Proficiency mapping grounded in uploaded documents",
        responses: { "200": { description: "HCPC SOP mapping" } },
      },
    },
    "/api/v1/coru/cases": {
      get: {
        tags: ["HCPC & CORU"],
        security: [{ bearerAuth: [] }],
        summary: "Fetch distinct CORU Recognition vs Registration workflow records",
        responses: { "200": { description: "CORU case records" } },
      },
    },
    "/api/v1/packages": {
      get: {
        tags: ["Commerce"],
        summary: "List published examination packages and pricing",
        responses: { "200": { description: "Packages list" } },
      },
    },
    "/api/v1/services": {
      get: {
        tags: ["Commerce"],
        summary: "List individual consultation/documentation services",
        responses: { "200": { description: "Services list" } },
      },
    },
    "/api/v1/coupons": {
      get: {
        tags: ["Commerce"],
        security: [{ bearerAuth: [] }],
        summary: "List promotional coupons",
        responses: { "200": { description: "Coupons" } },
      },
    },
    "/api/v1/orders": {
      post: {
        tags: ["Payments"],
        security: [{ bearerAuth: [] }],
        summary: "Create server-priced minor-unit order with idempotency support",
        responses: { "201": { description: "Order created" }, "422": { description: "Validation failed" } },
      },
    },
    "/api/v1/payments/webhook/razorpay": {
      post: {
        tags: ["Payments"],
        summary: "Verify Razorpay HMAC-SHA256 webhook signature and fulfill entitlements idempotently",
        responses: { "200": { description: "Webhook processed" }, "401": { description: "Invalid signature" } },
      },
    },
    "/api/v1/refunds": {
      post: {
        tags: ["Payments"],
        security: [{ bearerAuth: [] }],
        summary: "Process full or partial refund and update entitlements",
        responses: { "201": { description: "Refund recorded" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/invoices": {
      get: {
        tags: ["Payments"],
        security: [{ bearerAuth: [] }],
        summary: "List tax invoices for authenticated student or admin",
        responses: { "200": { description: "Invoices" } },
      },
    },
    "/api/v1/entitlements": {
      get: {
        tags: ["Payments"],
        security: [{ bearerAuth: [] }],
        summary: "List active and historical student entitlements and remaining exam credits",
        responses: { "200": { description: "Entitlements" } },
      },
    },
    "/api/v1/question-bank": {
      get: {
        tags: ["Question Bank"],
        security: [{ bearerAuth: [] }],
        summary: "Search questions with approval workflow filter",
        responses: { "200": { description: "Questions list" } },
      },
    },
    "/api/v1/clinical-cases": {
      get: {
        tags: ["Question Bank"],
        security: [{ bearerAuth: [] }],
        summary: "List vignette-based clinical cases",
        responses: { "200": { description: "Clinical cases" } },
      },
    },
    "/api/v1/examinations": {
      get: {
        tags: ["Examinations"],
        security: [{ bearerAuth: [] }],
        summary: "List mock examinations and free diagnostics",
        responses: { "200": { description: "Examinations list" } },
      },
    },
    "/api/v1/exam-attempts/start": {
      post: {
        tags: ["Exam Engine"],
        security: [{ bearerAuth: [] }],
        summary: "Confirm attempt consumption, validate entitlement, start server-timed CBT session",
        responses: { "200": { description: "Active attempt started without answer keys" }, "403": { description: "Insufficient credits" } },
      },
    },
    "/api/v1/exam-attempts/{attemptId}/answers": {
      patch: {
        tags: ["Exam Engine"],
        security: [{ bearerAuth: [] }],
        summary: "Autosave selected answer, flags, notes, and cumulative timing under active session token",
        responses: { "200": { description: "Saved" }, "409": { description: "Session superseded or section locked" } },
      },
    },
    "/api/v1/exam-attempts/{attemptId}/submit": {
      post: {
        tags: ["Exam Engine"],
        security: [{ bearerAuth: [] }],
        summary: "Idempotently finalize examination attempt and generate score breakdown",
        responses: { "200": { description: "Result generated" } },
      },
    },
    "/api/v1/exam-results/{attemptId}": {
      get: {
        tags: ["Exam Engine"],
        security: [{ bearerAuth: [] }],
        summary: "Retrieve scored result and post-submission clinical rationales",
        responses: { "200": { description: "Exam result" }, "403": { description: "Blocked while attempt in progress" } },
      },
    },
    "/api/v1/analytics/me": {
      get: {
        tags: ["Analytics & Readiness"],
        security: [{ bearerAuth: [] }],
        summary: "Student performance trends and subject/clinical-system accuracy breakdowns",
        responses: { "200": { description: "Student analytics" } },
      },
    },
    "/api/v1/analytics/examinations": {
      get: {
        tags: ["Analytics & Readiness"],
        security: [{ bearerAuth: [] }],
        summary: "Admin aggregate item analysis, mean/median scores, and completion metrics",
        responses: { "200": { description: "Examination analytics" } },
      },
    },
    "/api/v1/readiness/me": {
      get: {
        tags: ["Analytics & Readiness"],
        security: [{ bearerAuth: [] }],
        summary: "Compute and return explainable internal readiness factors with non-probability disclaimer",
        responses: { "200": { description: "Readiness assessment" } },
      },
    },
    "/api/v1/readiness/{studentUserId}/mentor-assessment": {
      post: {
        tags: ["Analytics & Readiness"],
        security: [{ bearerAuth: [] }],
        summary: "Attach separate clinical mentor assessment without altering computed exam scores",
        responses: { "200": { description: "Mentor assessment recorded" } },
      },
    },
    "/api/v1/study-planner/generate": {
      post: {
        tags: ["Study Planner"],
        security: [{ bearerAuth: [] }],
        summary: "Generate personalised study plan prioritizing weak exam topics",
        responses: { "201": { description: "Study plan generated" } },
      },
    },
    "/api/v1/mentors": {
      get: {
        tags: ["Mentors & CRM"],
        security: [{ bearerAuth: [] }],
        summary: "List mentors and counsellors with active student load",
        responses: { "200": { description: "Mentors list" } },
      },
    },
    "/api/v1/mentors/guidance/me": {
      get: {
        tags: ["Mentors & CRM"],
        security: [{ bearerAuth: [] }],
        summary: "Student-visible mentor guidance feed (strictly excludes confidential internal notes)",
        responses: { "200": { description: "Student guidance items" } },
      },
    },
    "/api/v1/mentors/students/{studentUserId}/internal-notes": {
      get: {
        tags: ["Mentors & CRM"],
        security: [{ bearerAuth: [] }],
        summary: "Staff-only confidential internal notes (403 for students and unassigned mentors)",
        responses: { "200": { description: "Internal notes" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/coaching": {
      get: {
        tags: ["Coaching & Appointments"],
        security: [{ bearerAuth: [] }],
        summary: "List active coaching cohorts and enrollment state",
        responses: { "200": { description: "Coaching programmes" } },
      },
    },
    "/api/v1/appointments": {
      get: {
        tags: ["Coaching & Appointments"],
        security: [{ bearerAuth: [] }],
        summary: "List scoped mentoring/counselling appointments",
        responses: { "200": { description: "Appointments" } },
      },
    },
    "/api/v1/dashboard/overview": {
      get: {
        tags: ["Admin CRM & Revenue"],
        security: [{ bearerAuth: [] }],
        summary: "Real database KPIs across students, exams, operations, and permission-gated finance",
        responses: { "200": { description: "Overview KPIs" } },
      },
    },
    "/api/v1/dashboard/revenue-command-centre": {
      get: {
        tags: ["Admin CRM & Revenue"],
        security: [{ bearerAuth: [] }],
        summary: "₹10,00,000 monthly target progress based solely on verified payments and refunds",
        responses: { "200": { description: "Revenue command data" } },
      },
    },
    "/api/v1/dashboard/crm/students/{studentUserId}": {
      get: {
        tags: ["Admin CRM & Revenue"],
        security: [{ bearerAuth: [] }],
        summary: "Full Student 360° CRM dossier (documents restricted from finance roles)",
        responses: { "200": { description: "360° profile" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/notifications/me": {
      get: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "List in-app notifications for current user",
        responses: { "200": { description: "Notifications" } },
      },
    },
    "/api/v1/support/tickets": {
      post: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "Create student support ticket with atomic TKT-YYYY-XXXXXX identifier",
        responses: { "201": { description: "Ticket created" } },
      },
    },
    "/api/v1/reports/revenue.csv": {
      get: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "Export formula-injection-safe revenue ledger CSV",
        responses: { "200": { description: "CSV export" } },
      },
    },
    "/api/v1/reports/students.csv": {
      get: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "Export audited student roster CSV",
        responses: { "200": { description: "CSV export" } },
      },
    },
    "/api/v1/settings": {
      get: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "Inspect platform configuration settings",
        responses: { "200": { description: "Settings list" } },
      },
    },
    "/api/v1/settings/jobs": {
      get: {
        tags: ["Operations"],
        security: [{ bearerAuth: [] }],
        summary: "Inspect durable MongoDB background job queue and dead-letter jobs",
        responses: { "200": { description: "Jobs and status counts" } },
      },
    },
    "/api/v1/admin/roles": {
      get: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "List 13 enterprise RBAC roles and permissions",
        responses: { "200": { description: "Role definitions" } },
      },
    },
    "/api/v1/admin/audit-logs": {
      get: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "Paginated security, financial, and operational audit trail",
        responses: { "200": { description: "Audit logs" } },
      },
    },
  },
};
