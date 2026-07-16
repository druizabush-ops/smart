export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "Требуется вход в систему.") => new AppError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "Недостаточно прав.") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "Ресурс не найден.") => new AppError(404, "NOT_FOUND", message);
export const conflict = (message, details) => new AppError(409, "CONFLICT", message, details);
export const validationError = (message, details) => new AppError(422, "VALIDATION_ERROR", message, details);
