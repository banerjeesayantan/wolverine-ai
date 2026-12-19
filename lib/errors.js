export class AppError extends Error {
  constructor(message, code = "APP_ERROR", status = 400) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.status = status;
  }
}
export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") { super(message, "UNAUTHORIZED", 401); }
}
export class NotFoundError extends AppError {
  constructor(message = "Not found") { super(message, "NOT_FOUND", 404); }
}
export class ValidationError extends AppError {
  constructor(message = "Invalid input") { super(message, "VALIDATION_ERROR", 422); }
}
export class RateLimitError extends AppError {
  constructor(message = "Too many requests. Please try again later.") { super(message, "RATE_LIMITED", 429); }
}
export class ForbiddenError extends AppError {
  constructor(message = "Request blocked") { super(message, "FORBIDDEN", 403); }
}

/**
 * Convert any thrown value into an Error that is safe to show to a user.
 * Known AppErrors and zod validation errors keep their message; anything
 * else is logged server-side and replaced with a generic message so internals
 * (SQL, stack traces, secrets) never reach the client.
 */
export function toSafeError(error, context = "operation") {
  if (error instanceof AppError) return error;
  if (error && error.name === "ZodError" && Array.isArray(error.issues)) {
    return new ValidationError(error.issues[0]?.message || "Invalid input");
  }
  console.error(`[${context}]`, error);
  return new AppError("Something went wrong. Please try again.", "INTERNAL", 500);
}
