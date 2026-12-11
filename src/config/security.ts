import type { CookieOptions } from "express";
import type { HelmetOptions } from "helmet";
import { env } from "./env";
import { parseDurationToMs } from "../utils/tokens";

export const REFRESH_COOKIE_NAME = "ps_refresh_token";

export const helmetConfig: HelmetOptions = {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
  crossOriginResourcePolicy: { policy: "cross-origin" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
};

export function getRefreshCookieOptions(): CookieOptions {
  const isProd = env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: `/api/${env.API_VERSION}/auth`,
    maxAge: parseDurationToMs(env.REFRESH_TOKEN_EXPIRY),
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export function getClearRefreshCookieOptions(): CookieOptions {
  const isProd = env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: `/api/${env.API_VERSION}/auth`,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}
