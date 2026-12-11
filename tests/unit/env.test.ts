import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env";

describe("Environment configuration validation", () => {
  it("parses valid development environment with defaults", () => {
    const config = parseEnv({
      NODE_ENV: "development",
      PORT: "5000",
      MONGODB_DB_NAME: "physiosphere_development",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000",
    });

    expect(config.NODE_ENV).toBe("development");
    expect(config.PORT).toBe(5000);
    expect(config.MONGODB_DB_NAME).toBe("physiosphere_development");
    expect(config.corsAllowedOriginsList).toEqual(["http://localhost:3000"]);
  });

  it("fails fast in production when mandatory MONGODB_URI or strong secrets are missing", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        PORT: "5000",
        MONGODB_URI: "",
        JWT_ACCESS_SECRET: "short",
        JWT_REFRESH_SECRET: "short",
        MFA_ENCRYPTION_KEY: "short",
        CORS_ALLOWED_ORIGINS: "https://www.physiosphere.in",
      })
    ).toThrow(/MONGODB_URI|JWT_ACCESS_SECRET/);
  });

  it("rejects wildcard '*' in CORS_ALLOWED_ORIGINS", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "development",
        CORS_ALLOWED_ORIGINS: "*",
      })
    ).toThrow(/wildcard/);
  });

  it("accepts complete production environment configuration", () => {
    const config = parseEnv({
      NODE_ENV: "production",
      PORT: "5000",
      MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
      MONGODB_DB_NAME: "physiosphere_production",
      JWT_ACCESS_SECRET: "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
      JWT_REFRESH_SECRET: "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2",
      MFA_ENCRYPTION_KEY: "M1n2O3p4Q5r6S7t8U9v0W1x2Y3z4A5b6C7d8",
      CORS_ALLOWED_ORIGINS: "https://www.physiosphere.in,https://student.physiosphere.in",
    });

    expect(config.NODE_ENV).toBe("production");
    expect(config.corsAllowedOriginsList).toEqual([
      "https://www.physiosphere.in",
      "https://student.physiosphere.in",
    ]);
  });

  it("enforces SMTP credentials in production when EMAIL_PROVIDER=smtp and derives smtpSecure cleanly", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
        JWT_ACCESS_SECRET: "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
        JWT_REFRESH_SECRET: "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2",
        MFA_ENCRYPTION_KEY: "M1n2O3p4Q5r6S7t8U9v0W1x2Y3z4A5b6C7d8",
        CORS_ALLOWED_ORIGINS: "https://physiosphere.in",
        EMAIL_PROVIDER: "smtp",
      })
    ).toThrow(/SMTP_USER|SMTP_PASS/);

    const sslConfig = parseEnv({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
      JWT_ACCESS_SECRET: "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
      JWT_REFRESH_SECRET: "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2",
      MFA_ENCRYPTION_KEY: "M1n2O3p4Q5r6S7t8U9v0W1x2Y3z4A5b6C7d8",
      CORS_ALLOWED_ORIGINS: "https://physiosphere.in",
      EMAIL_PROVIDER: "smtp",
      SMTP_HOST: "smtp.hostinger.com",
      SMTP_PORT: "465",
      SMTP_USER: "noreply@physiosphere.in",
      SMTP_PASS: "app-smtp-password",
    });
    expect(sslConfig.smtpSecure).toBe(true);

    const startTlsConfig = parseEnv({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority",
      JWT_ACCESS_SECRET: "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
      JWT_REFRESH_SECRET: "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2",
      MFA_ENCRYPTION_KEY: "M1n2O3p4Q5r6S7t8U9v0W1x2Y3z4A5b6C7d8",
      CORS_ALLOWED_ORIGINS: "https://physiosphere.in",
      EMAIL_PROVIDER: "smtp",
      SMTP_PORT: "587",
      SMTP_USER: "noreply@physiosphere.in",
      SMTP_PASS: "app-smtp-password",
    });
    expect(startTlsConfig.smtpSecure).toBe(false);
  });
});
