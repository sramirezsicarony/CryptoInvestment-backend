import { z } from 'zod';

/** Rango máximo de una consulta de historial personalizada. */
const MAX_RANGE_DAYS = 366;

export const cmcIdParamSchema = z.object({
  cmcId: z.coerce
    .number({ error: 'El id de la moneda debe ser un número' })
    .int('El id de la moneda debe ser un entero')
    .positive('El id de la moneda debe ser positivo'),
});

export const searchQuerySchema = z.object({
  q: z
    .string({ error: 'Escribe un nombre o símbolo para buscar' })
    .trim()
    .min(1, 'Escribe al menos 1 carácter para buscar')
    .max(50, 'La búsqueda admite como máximo 50 caracteres'),
  limit: z.coerce.number().int().min(1).max(25).default(10),
});

export const addToWatchlistSchema = z.object({
  cmcId: z.coerce
    .number({ error: 'cmcId es obligatorio y debe ser un número' })
    .int()
    .positive('cmcId debe ser positivo'),
});

const dateParam = (label: string) =>
  z.coerce
    .date({ error: `La fecha "${label}" no es válida (usa ISO 8601, p. ej. 2026-12-01T00:00:00Z)` })
    .refine((date) => !Number.isNaN(date.getTime()), `La fecha "${label}" no es válida`);

/**
 * Historial: un rango rápido (`range=24h|7d|30d`) o un rango personalizado (`from` y `to`).
 */
export const historyQuerySchema = z
  .object({
    range: z.enum(['24h', '7d', '30d'], { error: 'range debe ser 24h, 7d o 30d' }).optional(),
    from: dateParam('desde').optional(),
    to: dateParam('hasta').optional(),
  })
  .superRefine((value, ctx) => {
    if (value.range) return;
    if (!value.from || !value.to) {
      ctx.addIssue({
        code: 'custom',
        message: 'Indica un rango rápido (24h, 7d, 30d) o las fechas "desde" y "hasta"',
        path: ['range'],
      });
      return;
    }
    if (value.from >= value.to) {
      ctx.addIssue({
        code: 'custom',
        message: 'La fecha "desde" debe ser anterior a la fecha "hasta"',
        path: ['from'],
      });
    }
    const days = (value.to.getTime() - value.from.getTime()) / 86_400_000;
    if (days > MAX_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        message: `El rango no puede superar ${MAX_RANGE_DAYS} días`,
        path: ['to'],
      });
    }
  })
  .transform((value) =>
    value.range ? { range: value.range } : { from: value.from!, to: value.to! },
  );

export type SearchQuery = z.infer<typeof searchQuerySchema>;
export type HistoryQueryInput = z.infer<typeof historyQuerySchema>;
