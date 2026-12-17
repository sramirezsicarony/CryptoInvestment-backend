import { AppError } from '../errors/app-error.js';
import { cmcClient } from '../integrations/coinmarketcap/coinmarketcap.client.js';
import { events } from '../lib/events.js';
import { logger } from '../lib/logger.js';
import { snapshotRepository } from '../repositories/snapshot.repository.js';
import { watchlistRepository } from '../repositories/watchlist.repository.js';
import { quoteCache } from './quote-cache.js';

export interface SnapshotResult {
  coins: number;
  received: number;
  inserted: number;
}

/**
 * Instantáneas de cotizaciones: construyen el historial propio del sistema (F5).
 */
export const snapshotService = {
  /**
   * Pide en UNA sola llamada (1 crédito) la cotización de todas las monedas seguidas y la
   * guarda. Si CMC no actualizó el dato desde la última vez, el índice único evita duplicarlo.
   */
  async takeSnapshot(): Promise<SnapshotResult> {
    const items = await watchlistRepository.list();
    if (items.length === 0) return { coins: 0, received: 0, inserted: 0 };

    const idByCmcId = new Map(
      items.map((item) => [item.cryptocurrency.cmcId, item.cryptocurrencyId]),
    );

    let quotes;
    try {
      quotes = await cmcClient.getLatestQuotes([...idByCmcId.keys()]);
    } catch (error) {
      if (error instanceof AppError) {
        events.emit('provider.status', { ok: false, code: error.code, message: error.message });
      }
      throw error;
    }

    const inserted = await snapshotRepository.insertMany(
      quotes.flatMap((quote) => {
        const cryptocurrencyId = idByCmcId.get(quote.cmcId);
        return cryptocurrencyId ? [{ cryptocurrencyId, quote, source: 'snapshot' as const }] : [];
      }),
    );

    quoteCache.invalidate();
    const result = { coins: items.length, received: quotes.length, inserted };
    events.emit('quotes.updated', { at: new Date().toISOString(), coins: items.length, inserted });
    logger.info(result, 'Instantánea de cotizaciones guardada');
    return result;
  },
};
