import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { authRateLimiter } from "../../middleware/rateLimiter";
import { validate } from "../../middleware/validate";
import * as authController from "./auth.controller";
import {
  forgotPasswordBodySchema,
  loginBodySchema,
  mfaSetupBodySchema,
  mfaVerifyLoginBodySchema,
  mfaVerifySetupBodySchema,
  registerStudentBodySchema,
  resendVerificationBodySchema,
  resetPasswordBodySchema,
  verifyEmailBodySchema,
} from "./auth.validation";

export const authRouter = Router();

authRouter.post(
  "/register",
  authRateLimiter,
  validate({ body: registerStudentBodySchema }),
  authController.registerHandler
);

authRouter.post(
  "/verify-email",
  authRateLimiter,
  validate({ body: verifyEmailBodySchema }),
  authController.verifyEmailHandler
);

authRouter.get("/verify-email", authRateLimiter, authController.verifyEmailHandler);

authRouter.post(
  "/resend-verification",
  authRateLimiter,
  validate({ body: resendVerificationBodySchema }),
  authController.resendVerificationHandler
);

authRouter.post(
  "/login",
  authRateLimiter,
  validate({ body: loginBodySchema }),
  authController.loginHandler
);

authRouter.post(
  "/mfa/setup",
  authRateLimiter,
  validate({ body: mfaSetupBodySchema }),
  authController.mfaSetupHandler
);

authRouter.post(
  "/mfa/verify-setup",
  authRateLimiter,
  validate({ body: mfaVerifySetupBodySchema }),
  authController.mfaVerifySetupHandler
);

authRouter.post(
  "/mfa/verify-login",
  authRateLimiter,
  validate({ body: mfaVerifyLoginBodySchema }),
  authController.mfaVerifyLoginHandler
);

authRouter.post("/refresh", authController.refreshHandler);
authRouter.post("/logout", authController.logoutHandler);
authRouter.post("/logout-all", requireAuth, authController.logoutAllHandler);
authRouter.get("/sessions", requireAuth, authController.listSessionsHandler);
authRouter.delete("/sessions/:sessionId", requireAuth, authController.revokeSessionHandler);

authRouter.post(
  "/forgot-password",
  authRateLimiter,
  validate({ body: forgotPasswordBodySchema }),
  authController.forgotPasswordHandler
);

authRouter.post(
  "/reset-password",
  authRateLimiter,
  validate({ body: resetPasswordBodySchema }),
  authController.resetPasswordHandler
);

authRouter.get("/me", requireAuth, authController.meHandler);
