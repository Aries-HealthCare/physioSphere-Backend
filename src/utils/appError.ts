export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
    isOperational = true
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export const BadRequestError = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);

export const UnauthorizedError = (code: string, message: string, details?: unknown) =>
  new AppError(401, code, message, details);

export const ForbiddenError = (code: string, message: string, details?: unknown) =>
  new AppError(403, code, message, details);

export const NotFoundError = (code: string, message: string, details?: unknown) =>
  new AppError(404, code, message, details);

export const ConflictError = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);

export const ValidationAppError = (message: string, details?: unknown) =>
  new AppError(422, "VALIDATION_ERROR", message, details);

export const TooManyRequestsError = (message: string) =>
  new AppError(429, "RATE_LIMITED", message);

export const ServiceUnavailableError = (code: string, message: string, details?: unknown) =>
  new AppError(503, code, message, details);
