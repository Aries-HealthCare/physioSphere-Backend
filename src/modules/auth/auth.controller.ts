import type { NextFunction, Request, Response } from "express";
import {
  REFRESH_COOKIE_NAME,
  getClearRefreshCookieOptions,
  getRefreshCookieOptions,
} from "../../config/security";
import { sendSuccess } from "../../utils/response";
import * as authService from "./auth.service";

function extractRequestMeta(req: Request) {
  return {
    requestId: req.requestId,
    ipAddress: req.ip || req.socket.remoteAddress || "unknown",
    userAgent: req.header("user-agent") || "unknown",
  };
}

export async function registerHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.registerStudent(req.body, extractRequestMeta(req));
    sendSuccess(req, res, result, 201);
  } catch (err) {
    next(err);
  }
}

export async function verifyEmailHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const token =
      typeof req.body?.token === "string"
        ? req.body.token
        : typeof req.query?.token === "string"
        ? req.query.token
        : "";
    const result = await authService.verifyStudentEmail(token, extractRequestMeta(req));
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function resendVerificationHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.resendVerificationEmail(
      req.body.email,
      extractRequestMeta(req)
    );
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function loginHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.loginUser(req.body, extractRequestMeta(req));
    if ("rawRefreshToken" in result && result.rawRefreshToken) {
      const { rawRefreshToken, ...publicData } = result;
      res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
      sendSuccess(req, res, publicData, 200);
      return;
    }
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function mfaSetupHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.initiateMfaSetup({
      mfaToken: req.body?.mfaToken,
      authenticatedUserId: req.auth?.userId,
    });
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function mfaVerifySetupHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.verifyAndEnableMfaSetup(
      {
        mfaToken: req.body?.mfaToken,
        authenticatedUserId: req.auth?.userId,
        code: req.body.code,
      },
      extractRequestMeta(req)
    );
    if ("rawRefreshToken" in result && result.rawRefreshToken) {
      const { rawRefreshToken, ...publicData } = result;
      res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
      sendSuccess(req, res, publicData, 200);
      return;
    }
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function mfaVerifyLoginHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.verifyMfaLogin(req.body, extractRequestMeta(req));
    const { rawRefreshToken, ...publicData } = result;
    res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
    sendSuccess(req, res, publicData, 200);
  } catch (err) {
    next(err);
  }
}

export async function refreshHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const result = await authService.rotateRefreshToken(
      rawRefreshToken || "",
      extractRequestMeta(req)
    );
    const { rawRefreshToken: nextToken, ...publicData } = result;
    res.cookie(REFRESH_COOKIE_NAME, nextToken, getRefreshCookieOptions());
    sendSuccess(req, res, publicData, 200);
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());
    next(err);
  }
}

export async function logoutHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const result = await authService.logoutCurrentSession(
      rawRefreshToken,
      extractRequestMeta(req)
    );
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function logoutAllHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.revokeAllUserSessions(
      req.auth!.userId,
      "user_logout_all",
      extractRequestMeta(req)
    );
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function listSessionsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const sessions = await authService.listUserSessions(req.auth!.userId);
    sendSuccess(req, res, { sessions }, 200);
  } catch (err) {
    next(err);
  }
}

export async function revokeSessionHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.revokeSpecificSession(
      req.auth!.userId,
      String(req.params.sessionId)
    );
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function forgotPasswordHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.requestPasswordReset(
      req.body.email,
      extractRequestMeta(req)
    );
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function resetPasswordHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await authService.resetPasswordWithToken(
      { token: req.body.token, password: req.body.password },
      extractRequestMeta(req)
    );
    sendSuccess(req, res, result, 200);
  } catch (err) {
    next(err);
  }
}

export async function meHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await authService.getAuthenticatedProfile(req.auth!.userId);
    sendSuccess(req, res, profile, 200);
  } catch (err) {
    next(err);
  }
}
