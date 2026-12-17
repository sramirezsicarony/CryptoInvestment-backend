import type { Request, Response } from 'express';
import type { HistoryQueryInput, SearchQuery } from '../schemas/api.schemas.js';
import { catalogService } from '../services/catalog.service.js';
import { historyService } from '../services/history.service.js';

/** GET /api/coins/search?q=btc&limit=10 */
export async function searchCoins(_req: Request, res: Response): Promise<void> {
  const { q, limit } = res.locals.query as SearchQuery;
  const data = await catalogService.search(q, limit);
  res.json({ data });
}

/** GET /api/coins/:cmcId/history?range=7d  |  ?from=...&to=... */
export async function getCoinHistory(_req: Request, res: Response): Promise<void> {
  const { cmcId } = res.locals.params as { cmcId: number };
  const query = res.locals.query as HistoryQueryInput;
  res.json(await historyService.getHistory(cmcId, query));
}
