import "express";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  accountType: "student" | "admin";
  roleKeys: string[];
  permissions: string[];
  studentProfileId?: string;
  studentId?: string;
  adminProfileId?: string;
  isHiddenOwner?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthenticatedContext;
    }
  }
}
