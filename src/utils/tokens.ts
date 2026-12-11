import crypto from "crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  accountType: "student" | "admin";
  roleKeys: string[];
  type: "access";
}

export interface MfaChallengeTokenPayload {
  sub: string;
  email: string;
  type: "mfa_challenge";
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function signAccessToken(payload: Omit<AccessTokenPayload, "type">): string {
  const options: SignOptions = {
    expiresIn: env.ACCESS_TOKEN_EXPIRY as SignOptions["expiresIn"],
    issuer: "physiosphere-api",
    audience: "physiosphere-clients",
  };
  return jwt.sign({ ...payload, type: "access" }, env.JWT_ACCESS_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    issuer: "physiosphere-api",
    audience: "physiosphere-clients",
  }) as AccessTokenPayload;

  if (decoded.type !== "access" || !decoded.sub) {
    throw new Error("Invalid access token payload");
  }
  return decoded;
}

export function signMfaChallengeToken(payload: Omit<MfaChallengeTokenPayload, "type">): string {
  return jwt.sign({ ...payload, type: "mfa_challenge" }, env.JWT_ACCESS_SECRET, {
    expiresIn: "5m",
    issuer: "physiosphere-api",
    audience: "physiosphere-mfa",
  });
}

export function verifyMfaChallengeToken(token: string): MfaChallengeTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    issuer: "physiosphere-api",
    audience: "physiosphere-mfa",
  }) as MfaChallengeTokenPayload;

  if (decoded.type !== "mfa_challenge" || !decoded.sub) {
    throw new Error("Invalid MFA challenge token");
  }
  return decoded;
}

export function parseDurationToMs(duration: string): number {
  const trimmed = duration.trim();
  const match = /^(\d+)([smhd])$/.exec(trimmed);
  if (!match) {
    return 7 * 24 * 60 * 60 * 1000;
  }
  const value = Number(match[1]);
  const unit = match[2];
  switch (unit) {
    case "s":
      return value * 1000;
    case "m":
      return value * 60 * 1000;
    case "h":
      return value * 60 * 60 * 1000;
    case "d":
      return value * 24 * 60 * 60 * 1000;
    default:
      return 7 * 24 * 60 * 60 * 1000;
  }
}
