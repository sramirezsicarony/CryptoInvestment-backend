/**
 * Códigos de error que expone la API. El frontend decide el mensaje y el
 * comportamiento según el código, nunca según el texto.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'ALREADY_IN_WATCHLIST'
  | 'WATCHLIST_FULL'
  | 'COIN_NOT_FOUND'
  | 'TOO_MANY_REQUESTS'
  | 'PROVIDER_RATE_LIMIT'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_PLAN_RESTRICTED'
  | 'PROVIDER_BAD_REQUEST'
  | 'INTERNAL_ERROR';

/** Error de dominio con código estable y estado HTTP. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static notFound(message = 'Recurso no encontrado'): AppError {
    return new AppError('NOT_FOUND', message, 404);
  }

  static validation(message: string, details?: unknown): AppError {
    return new AppError('VALIDATION_ERROR', message, 422, details);
  }
}
