import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/app-error.js';
import { Prisma } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';

function isPrismaError(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error as { code: string }).code === code
  );
}

/** Ruta no encontrada dentro de /api. */
export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(AppError.notFound('La ruta solicitada no existe'));
}

/**
 * Manejador único de errores. Todas las respuestas de error tienen la forma
 * `{ "error": { "code", "message", "details?" } }` y nunca exponen trazas internas.
 */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  // Express identifica los manejadores de error por sus 4 argumentos.
  _next: NextFunction,
): void {
  if (error instanceof AppError) {
    if (error.status >= 500) {
      logger.warn({ code: error.code }, error.message);
    }
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
    });
    return;
  }

  // Violación de un índice único (p. ej. dos altas simultáneas de la misma moneda).
  if (isPrismaError(error, 'P2002')) {
    res.status(409).json({
      error: {
        code: 'ALREADY_IN_WATCHLIST',
        message: 'La moneda ya está en la lista de seguimiento',
      },
    });
    return;
  }

  // JSON mal formado en el cuerpo de la petición.
  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'El cuerpo de la petición no es un JSON válido' },
    });
    return;
  }

  logger.error({ err: error }, 'Error no controlado');
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'Ocurrió un error inesperado en el servidor' },
  });
}
