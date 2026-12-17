import { Router } from 'express';
import { getCoinHistory, searchCoins } from '../controllers/coins.controller.js';
import { getQuotes, getStatus } from '../controllers/quotes.controller.js';
import { streamEvents } from '../controllers/stream.controller.js';
import {
  addToWatchlist,
  backfillHistory,
  listWatchlist,
  removeFromWatchlist,
} from '../controllers/watchlist.controller.js';
import { validate } from '../middlewares/validate.js';
import {
  addToWatchlistSchema,
  cmcIdParamSchema,
  historyQuerySchema,
  searchQuerySchema,
} from '../schemas/api.schemas.js';

/**
 * API REST propia que consume la SPA de React. Ninguna ruta de lectura llama a
 * CoinMarketCap: solo el alta (1 crédito) y la precarga de historial (~8 créditos, una vez).
 */
export const apiRouter = Router();

/** Comprobación de vida del servicio (para Docker y el balanceador). */
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

apiRouter.get('/coins/search', validate(searchQuerySchema, 'query'), searchCoins);
apiRouter.get(
  '/coins/:cmcId/history',
  validate(cmcIdParamSchema, 'params'),
  validate(historyQuerySchema, 'query'),
  getCoinHistory,
);

apiRouter.get('/watchlist', listWatchlist);
apiRouter.post('/watchlist', validate(addToWatchlistSchema, 'body'), addToWatchlist);
apiRouter.delete('/watchlist/:cmcId', validate(cmcIdParamSchema, 'params'), removeFromWatchlist);
apiRouter.post('/watchlist/:cmcId/backfill', validate(cmcIdParamSchema, 'params'), backfillHistory);

apiRouter.get('/quotes', getQuotes);
apiRouter.get('/status', getStatus);

/** Canal de eventos en tiempo real (Server-Sent Events). */
apiRouter.get('/stream', streamEvents);
