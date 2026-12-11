import { env } from "./env";

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "PhysioSphere Enterprise Backend API",
    version: "1.0.0",
    description:
      "REST API for PhysioSphere international physiotherapy licensing, student management, payments, and examination engine.",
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
        summary: "Liveness check",
        responses: { "200": { description: "Service process is alive" } },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        summary: "Readiness check including MongoDB ping",
        responses: {
          "200": { description: "Database connected and service ready" },
          "503": { description: "Database not ready" },
        },
      },
    },
    "/api/v1/auth/register": {
      post: {
        tags: ["Auth"],
        summary: "Register a new student account and reserve PS-YYYY-XXXXXX Student ID",
        responses: {
          "201": { description: "Account created; verification email sent" },
          "409": { description: "Email already registered" },
          "422": { description: "Validation failed" },
        },
      },
    },
    "/api/v1/auth/verify-email": {
      post: {
        tags: ["Auth"],
        summary: "Verify single-use email token and activate Student ID",
        responses: {
          "200": { description: "Email verified and Student ID activated" },
          "400": { description: "Invalid, expired, or already-used token" },
        },
      },
    },
    "/api/v1/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Authenticate student or admin user",
        responses: {
          "200": { description: "Authenticated or MFA challenge issued" },
          "401": { description: "Invalid credentials" },
          "403": { description: "Unverified or suspended account" },
        },
      },
    },
    "/api/v1/auth/refresh": {
      post: {
        tags: ["Auth"],
        summary: "Rotate refresh token cookie and return fresh access token",
        responses: { "200": { description: "Access token refreshed" }, "401": { description: "Invalid or reused refresh token" } },
      },
    },
    "/api/v1/auth/me": {
      get: {
        tags: ["Auth"],
        security: [{ bearerAuth: [] }],
        summary: "Get authenticated user, profile, and resolved RBAC permissions",
        responses: { "200": { description: "Authenticated user context" } },
      },
    },
    "/api/v1/students/{studentId}": {
      get: {
        tags: ["Students"],
        security: [{ bearerAuth: [] }],
        summary: "Fetch student profile (enforces student self-isolation or students:read permission)",
        responses: { "200": { description: "Student profile" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/admin/roles": {
      get: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "List RBAC roles and permissions",
        responses: { "200": { description: "Role list" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/leads": {
      post: {
        tags: ["Leads"],
        summary: "Persist public profile evaluation enquiry",
        responses: { "201": { description: "Lead persisted" }, "409": { description: "Duplicate recent lead" } },
      },
    },
  },
};
