import type { CorsOptions } from "cors";
import { env } from "./env";
import { ForbiddenError } from "../utils/appError";

const PHYSIOSPHERE_VERCEL_PREVIEW_REGEX =
  /^https:\/\/physio-sphere(?:-[a-z0-9-]+)?-(?:ariesxperts-projects|physiosphere)\.vercel\.app$/i;

function isPhysioSphereVercelPreviewOrigin(origin: string): boolean {
  return PHYSIOSPHERE_VERCEL_PREVIEW_REGEX.test(origin) || origin.toLowerCase() === "https://physio-sphere.vercel.app";
}

export function isAllowedOrigin(origin: string, allowedOrigins: string[]): boolean {
  if (allowedOrigins.includes(origin)) {
    return true;
  }

  // Only allow scoped PhysioSphere Vercel preview subdomains if preview origins are configured in allowlist
  const previewAllowlistEnabled = allowedOrigins.some((entry) =>
    isPhysioSphereVercelPreviewOrigin(entry)
  );
  if (previewAllowlistEnabled && isPhysioSphereVercelPreviewOrigin(origin)) {
    return true;
  }

  return false;
}

export function buildCorsOptions(allowedOrigins = env.corsAllowedOriginsList): CorsOptions {
  return {
    origin(origin, callback) {
      // Allow non-browser server-to-server / curl / supertest requests without Origin header
      if (!origin) {
        callback(null, true);
        return;
      }

      if (isAllowedOrigin(origin, allowedOrigins)) {
        callback(null, true);
        return;
      }

      callback(ForbiddenError("CORS_ORIGIN_DENIED", `Origin '${origin}' is not allowed by CORS policy.`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id", "X-Requested-With"],
    exposedHeaders: ["X-Request-Id"],
    maxAge: 600,
  };
}
