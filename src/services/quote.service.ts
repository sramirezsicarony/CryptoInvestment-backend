import { config } from '../config/env.js';
import {
  providerHealth,
  type ProviderError,
} from '../integrations/coinmarketcap/provider-health.js';
import { snapshotRepository } from '../repositories/snapshot.repository.js';
import { watchlistRepository } from '../repositories/watchlist.repository.js';
import { toQuoteDto, type QuoteDto } from '../utils/coin.mapper.js';
import { quoteCache } from './quote-cache.js';

export interface CurrentQuote extends QuoteDto {
  cmcId: number;
}

export interface QuotesMeta {
  /** Dato más reciente entre las monedas seguidas (hora de CMC, UTC). */
  lastUpdatedAt: string | null;
  /** true si el dato más reciente es más viejo que 2 intervalos de instantánea. */
  stale: boolean;
  snapshotIntervalMinutes: number;
  serverTime: string;
  providerError: ProviderError | null;
}

/** Edad a partir de la cual los datos se consideran desactualizados. */
export function staleThresholdMs(): number {
  return config.scheduler.snapshotIntervalMinutes * 2 * 60_000 + 60_000;
}

/**
 * Cotizaciones actuales de la lista (F3, F4). Lee SOLO de la base de datos: el polling de
 * los navegadores nunca consume créditos de CoinMarketCap, sin importar cuántos haya.
 */
export const quoteService = {
  getCurrent(): Promise<{ data: CurrentQuote[]; meta: Omit<QuotesMeta, 'serverTime'> }> {
    return quoteCache.remember(async () => {
      const items = await watchlistRepository.list();
      const snapshots = await snapshotRepository.latestForCoins(
        items.map((item) => item.cryptocurrencyId),
      );
      const cmcIdById = new Map(
        items.map((item) => [item.cryptocurrencyId, item.cryptocurrency.cmcId]),
      );

      const data = snapshots.flatMap((snapshot) => {
        const cmcId = cmcIdById.get(snapshot.cryptocurrencyId);
        return cmcId ? [{ cmcId, ...toQuoteDto(snapshot) }] : [];
      });

      const latest = data.reduce<string | null>(
        (max, quote) => (max === null || quote.quotedAt > max ? quote.quotedAt : max),
        null,
      );
      const stale =
        items.length > 0 &&
        (latest === null || Date.now() - new Date(latest).getTime() > staleThresholdMs());

      return {
        data,
        meta: {
          lastUpdatedAt: latest,
          stale,
          snapshotIntervalMinutes: config.scheduler.snapshotIntervalMinutes,
          providerError: providerHealth.snapshot().lastError,
        },
      };
    });
  },
};
