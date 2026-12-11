import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny } from "zod";
import { ValidationAppError } from "../utils/appError";

interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validate(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const fieldErrors: Record<string, string[]> = {};

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const path = issue.path.length > 0 ? issue.path.join(".") : "_root";
          fieldErrors[path] = fieldErrors[path] || [];
          fieldErrors[path].push(issue.message);
        }
      } else {
        req.body = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const path = issue.path.length > 0 ? `query.${issue.path.join(".")}` : "query";
          fieldErrors[path] = fieldErrors[path] || [];
          fieldErrors[path].push(issue.message);
        }
      } else {
        req.query = result.data as Request["query"];
      }
    }

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const path = issue.path.length > 0 ? `params.${issue.path.join(".")}` : "params";
          fieldErrors[path] = fieldErrors[path] || [];
          fieldErrors[path].push(issue.message);
        }
      } else {
        req.params = result.data as Request["params"];
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      next(ValidationAppError("Please check the submitted fields and try again.", fieldErrors));
      return;
    }

    next();
  };
}
