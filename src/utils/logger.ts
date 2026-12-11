import pino from "pino";
import { env } from "../config/env";

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "*.password",
      "*.confirmPassword",
      "*.passwordHash",
      "*.refreshToken",
      "*.accessToken",
      "*.mfaSecret",
      "*.mfaSecretEncrypted",
      "*.MONGODB_URI",
      "*.token",
    ],
    censor: "[REDACTED]",
  },
  base: {
    service: "physiosphere-backend",
    env: env.NODE_ENV,
  },
});
