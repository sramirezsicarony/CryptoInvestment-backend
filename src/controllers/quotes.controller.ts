import type { Request, Response } from 'express';
import { quoteService } from '../services/quote.service.js';
import { statusService } from '../services/status.service.js';

/** GET /api/quotes — últimas cotizaciones guardadas de la lista (no llama a CMC). */
export async function getQuotes(_req: Request, res: Response): Promise<void> {
  const { data, meta } = await quoteService.getCurrent();
  res.set('Cache-Control', 'no-store');
  res.json({ data, meta: { ...meta, serverTime: new Date().toISOString() } });
}

/** GET /api/status — estado del proveedor, de los datos y de los créditos. */
export async function getStatus(_req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  res.json(await statusService.getStatus());
}
