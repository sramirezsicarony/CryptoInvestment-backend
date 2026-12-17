import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { AppError } from '../errors/app-error.js';

type RequestPart = 'body' | 'query' | 'params';

/**
 * Valida y normaliza una parte de la petición con un esquema Zod.
 * El resultado validado queda en `res.locals.<parte>`, con los tipos ya convertidos
 * (por ejemplo, `?limit=10` llega como número).
 */
export function validate(schema: z.ZodType, part: RequestPart = 'body') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[part]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      next(AppError.validation(details[0]?.message ?? 'Datos inválidos', details));
      return;
    }
    res.locals[part] = result.data;
    next();
  };
}
