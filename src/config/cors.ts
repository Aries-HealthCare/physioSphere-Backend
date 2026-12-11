import type { CorsOptions } from "cors";
import { env } from "./env";
import { ForbiddenError } from "../utils/appError";

export function buildCorsOptions(allowedOrigins = env.corsAllowedOriginsList): CorsOptions {
  const allowedSet = new Set(allowedOrigins);

  return {
    origin(origin, callback) {
      // Allow non-browser server-to-server / curl / supertest requests without Origin header
      if (!origin) {
        callback(null, true);
        return;
      }

      if (allowedSet.has(origin)) {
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
