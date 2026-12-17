import { config } from '../config/env.js';
import type { CreditUsage } from '../integrations/coinmarketcap/cmc.types.js';
import { cmcClient } from '../integrations/coinmarketcap/coinmarketcap.client.js';
import { providerHealth } from '../integrations/coinmarketcap/provider-health.js';
import { cache } from '../lib/memory-cache.js';
import { cryptocurrencyRepository } from '../repositories/cryptocurrency.repository.js';
import { snapshotRepository } from '../repositories/snapshot.repository.js';
import { watchlistRepository } from '../repositories/watchlist.repository.js';
import { staleThresholdMs } from './quote.service.js';

/** /v1/key/info no gasta créditos, pero sí cuenta para el límite por minuto: se cachea 10 min. */
const CREDITS_TTL_MS = 10 * 60_000;

export type HealthLevel = 'ok' | 'degraded' | 'down';

/**
 * Estado del sistema para el indicador de la interfaz (verde / ámbar / rojo).
 */
export const statusService = {
  async getStatus() {
    const [lastSnapshotAt, watchlistCount, catalogCount, credits] = await Promise.all([
      snapshotRepository.latestSnapshotAt(),
      watchlistRepository.count(),
      cryptocurrencyRepository.count(),
      this.getCredits(),
    ]);

    const health = providerHealth.snapshot();
    const cooldownUntil = cmcClient.cooldownUntil();
    const stale =
      watchlistCount > 0 &&
      (lastSnapshotAt === null || Date.now() - lastSnapshotAt.getTime() > staleThresholdMs());

    let level: HealthLevel = 'ok';
    if (!cmcClient.isConfigured) level = 'down';
    else if (health.lastError || stale) level = 'degraded';

    return {
      level,
      provider: {
        configured: cmcClient.isConfigured,
        lastSuccessAt: health.lastSuccessAt,
        lastError: health.lastError,
        cooldownUntil:
          cooldownUntil && cooldownUntil.getTime() > Date.now()
            ? cooldownUntil.toISOString()
            : null,
      },
      data: {
        lastSnapshotAt: lastSnapshotAt?.toISOString() ?? null,
        stale,
        watchlistCount,
        catalogCount,
      },
      credits,
      settings: {
        snapshotIntervalMinutes: config.scheduler.snapshotIntervalMinutes,
        schedulerEnabled: config.scheduler.enabled,
        watchlistMaxItems: config.watchlistMaxItems,
        displayTimezone: config.displayTimezone,
        currency: config.cmc.convert,
      },
      serverTime: new Date().toISOString(),
    };
  },

  /** Créditos del plan; si CMC no responde, se omiten sin romper el estado. */
  async getCredits(): Promise<CreditUsage | null> {
    if (!cmcClient.isConfigured) return null;
    try {
      return await cache.remember('cmc:credits', CREDITS_TTL_MS, () => cmcClient.getCreditUsage());
    } catch {
      return null;
    }
  },
};
