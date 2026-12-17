import type { Request, Response } from 'express';
import { watchlistService } from '../services/watchlist.service.js';

/** GET /api/watchlist */
export async function listWatchlist(_req: Request, res: Response): Promise<void> {
  res.json({ data: await watchlistService.list() });
}

/** POST /api/watchlist  { "cmcId": 1 } */
export async function addToWatchlist(_req: Request, res: Response): Promise<void> {
  const { cmcId } = res.locals.body as { cmcId: number };
  const { entry, warning } = await watchlistService.add(cmcId);
  res.status(201).json({ data: entry, warning });
}

/** DELETE /api/watchlist/:cmcId */
export async function removeFromWatchlist(_req: Request, res: Response): Promise<void> {
  const { cmcId } = res.locals.params as { cmcId: number };
  await watchlistService.remove(cmcId);
  res.status(204).end();
}

/** POST /api/watchlist/:cmcId/backfill */
export async function backfillHistory(_req: Request, res: Response): Promise<void> {
  const { cmcId } = res.locals.params as { cmcId: number };
  res.json({ data: await watchlistService.backfillHistory(cmcId) });
}
