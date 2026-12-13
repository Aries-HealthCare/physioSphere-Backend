import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  APP_NAME: z.string().min(1).default("PhysioSphere"),
  API_VERSION: z.string().min(1).default("v1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ENABLE_SWAGGER_IN_PROD: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),

  FRONTEND_URL: z.string().url().default("http://localhost:3000"),
  STUDENT_PORTAL_URL: z.string().url().default("http://localhost:3000/student"),
  ADMIN_PORTAL_URL: z.string().url().default("http://localhost:3000/admin"),
  PUBLIC_API_URL: z.string().url().default("http://localhost:5000"),
  CORS_ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),

  MONGODB_URI: z.string().default(""),
  MONGODB_DB_NAME: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9_-]+$/, "MONGODB_DB_NAME must contain only alphanumeric, underscore, or hyphen characters")
    .default("physiosphere_development"),

  JWT_ACCESS_SECRET: z
    .string()
    .default("dev-only-access-secret-minimum-32-chars-replace-in-prod"),
  JWT_REFRESH_SECRET: z
    .string()
    .default("dev-only-refresh-secret-minimum-32-chars-replace-in-prod"),
  MFA_ENCRYPTION_KEY: z
    .string()
    .default("dev-only-mfa-encryption-key-min-32-chars-replace-in-prod"),
  ACCESS_TOKEN_EXPIRY: z.string().min(1).default("15m"),
  REFRESH_TOKEN_EXPIRY: z.string().min(1).default("7d"),
  COOKIE_DOMAIN: z.string().optional().default(""),
  EMAIL_VERIFICATION_TOKEN_EXPIRY: z.coerce.number().int().min(60).default(3600),
  PASSWORD_RESET_TOKEN_EXPIRY: z.coerce.number().int().min(60).default(1800),

  EMAIL_PROVIDER: z.enum(["console", "memory", "resend", "smtp"]).default("console"),
  EMAIL_API_KEY: z.string().optional().default(""),
  EMAIL_FROM: z.string().email().default("noreply@physiosphere.in"),
  SMTP_HOST: z.string().trim().optional().default("smtp.hostinger.com"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_SECURE: z.enum(["true", "false"]).optional(),
  SMTP_USER: z.string().trim().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  SMTP_FROM_NAME: z.string().trim().optional().default("PhysioSphere"),

  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),

  STORAGE_PROVIDER: z.string().optional().default(""),
  STORAGE_ENDPOINT: z.string().optional().default(""),
  STORAGE_REGION: z.string().optional().default(""),
  STORAGE_BUCKET: z.string().optional().default(""),
  STORAGE_ACCESS_KEY_ID: z.string().optional().default(""),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional().default(""),

  QUEUE_PROVIDER: z.enum(["mongodb", "redis"]).default("mongodb"),
  REDIS_URL: z.string().optional().default(""),
  SENTRY_DSN: z.string().optional().default(""),

  BOOTSTRAP_SUPER_ADMIN_EMAIL: z.string().optional().default(""),
  BOOTSTRAP_SUPER_ADMIN_PASSWORD: z.string().optional().default(""),

  HIDDEN_OWNER_EMAIL: z.string().optional().default("ariesxpert@gmail.com"),
  HIDDEN_OWNER_NAME: z.string().optional().default("Akshay Patel"),
  HIDDEN_OWNER_PASSWORD: z.string().optional().default(""),

  GOOGLE_OAUTH_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().optional().default(""),

  WHATSAPP_CLOUD_API_TOKEN: z.string().optional().default(""),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(""),
  WHATSAPP_API_VERSION: z.string().optional().default("v21.0"),
  WHATSAPP_TEMPLATE_APPOINTMENT: z.string().optional().default("appointment_confirmation"),
});

export type EnvConfig = z.infer<typeof envSchema> & {
  corsAllowedOriginsList: string[];
  smtpSecure: boolean;
};

export function validateStrictEnvironment(parsed: z.infer<typeof envSchema>): string[] {
  const errors: string[] = [];
  const isStrict = parsed.NODE_ENV === "production" || parsed.NODE_ENV === "staging";

  const origins = parsed.CORS_ALLOWED_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (origins.includes("*")) {
    errors.push("CORS_ALLOWED_ORIGINS must not contain wildcard '*' when credentialed CORS is active.");
  }

  if (isStrict) {
    if (!parsed.MONGODB_URI || !parsed.MONGODB_URI.startsWith("mongodb")) {
      errors.push("MONGODB_URI must be a valid MongoDB connection string in staging/production.");
    }
    if (parsed.JWT_ACCESS_SECRET.length < 32 || parsed.JWT_ACCESS_SECRET.includes("dev-only")) {
      errors.push("JWT_ACCESS_SECRET must be at least 32 characters and not a default dev secret.");
    }
    if (parsed.JWT_REFRESH_SECRET.length < 32 || parsed.JWT_REFRESH_SECRET.includes("dev-only")) {
      errors.push("JWT_REFRESH_SECRET must be at least 32 characters and not a default dev secret.");
    }
    if (parsed.MFA_ENCRYPTION_KEY.length < 32 || parsed.MFA_ENCRYPTION_KEY.includes("dev-only")) {
      errors.push("MFA_ENCRYPTION_KEY must be at least 32 characters and not a default dev secret.");
    }
    if (origins.length === 0) {
      errors.push("CORS_ALLOWED_ORIGINS must define at least one exact allowed origin in staging/production.");
    }
    if (parsed.QUEUE_PROVIDER === "redis" && !parsed.REDIS_URL) {
      errors.push("REDIS_URL is required when QUEUE_PROVIDER is set to 'redis'.");
    }
    if (parsed.EMAIL_PROVIDER === "smtp") {
      if (!parsed.SMTP_HOST) {
        errors.push("SMTP_HOST is required when EMAIL_PROVIDER is set to 'smtp'.");
      }
      if (!parsed.SMTP_USER) {
        errors.push("SMTP_USER is required when EMAIL_PROVIDER is set to 'smtp'.");
      }
      if (!parsed.SMTP_PASS) {
        errors.push("SMTP_PASS is required when EMAIL_PROVIDER is set to 'smtp'.");
      }
    }
  }

  return errors;
}

export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const parsed = envSchema.parse(rawEnv);
  const strictErrors = validateStrictEnvironment(parsed);
  if (strictErrors.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${strictErrors.join("\n- ")}`);
  }

  const corsAllowedOriginsList = parsed.CORS_ALLOWED_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const smtpSecure =
    parsed.SMTP_SECURE !== undefined
      ? parsed.SMTP_SECURE === "true"
      : parsed.SMTP_PORT === 465;

  return {
    ...parsed,
    corsAllowedOriginsList,
    smtpSecure,
  };
}

export const env: EnvConfig = parseEnv(process.env);
