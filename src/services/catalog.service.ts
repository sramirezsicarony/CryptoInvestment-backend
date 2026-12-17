import { cmcClient } from '../integrations/coinmarketcap/coinmarketcap.client.js';
import { logger } from '../lib/logger.js';
import { cryptocurrencyRepository } from '../repositories/cryptocurrency.repository.js';
import { toCoinDto, type CoinDto } from '../utils/coin.mapper.js';

export interface SearchResult extends CoinDto {
  inWatchlist: boolean;
}

/** Cuántas candidatas se traen de la base antes de ordenar por relevancia. */
const CANDIDATES = 100;

/**
 * Catálogo de monedas: búsqueda local (F1) y sincronización diaria con CoinMarketCap.
 */
export const catalogService = {
  /**
   * Busca por nombre o símbolo sin llamar a CoinMarketCap (0 créditos, respuesta inmediata).
   * Orden: símbolo exacto, nombre exacto, prefijo del nombre y luego ranking de capitalización.
   * Así "btc" muestra primero Bitcoin y no una de las otras monedas con símbolo BTC.
   */
  async search(query: string, limit: number): Promise<SearchResult[]> {
    const term = query.trim();
    const candidates = await cryptocurrencyRepository.searchCandidates(term, CANDIDATES);
    const lower = term.toLowerCase();

    const score = (coin: (typeof candidates)[number]): number => {
      if (coin.symbol.toLowerCase() === lower) return 0;
      if (coin.name.toLowerCase() === lower) return 1;
      if (coin.name.toLowerCase().startsWith(lower)) return 2;
      if (coin.symbol.toLowerCase().startsWith(lower)) return 3;
      return 4;
    };
    const rank = (coin: (typeof candidates)[number]) => coin.cmcRank ?? Number.MAX_SAFE_INTEGER;

    return candidates
      .map((coin, index) => ({ coin, index }))
      .sort((a, b) => {
        const byScore = score(a.coin) - score(b.coin);
        // Entre coincidencias exactas del símbolo (hay varias "BTC") manda el ranking.
        return byScore !== 0 ? byScore : rank(a.coin) - rank(b.coin) || a.index - b.index;
      })
      .slice(0, limit)
      .map(({ coin }) => ({ ...toCoinDto(coin), inWatchlist: coin.watchlistItem !== null }));
  },

  /**
   * Descarga el catálogo completo de /v1/cryptocurrency/map (0 créditos) y lo guarda.
   * Las monedas que dejaron de venir se marcan como inactivas, nunca se borran.
   */
  async syncFromProvider(): Promise<{ total: number; deactivated: number; durationMs: number }> {
    const startedAt = Date.now();
    // DATETIME(3): se trunca a milisegundos para comparar con lo guardado.
    const syncedAt = new Date(Math.floor(startedAt / 1000) * 1000);

    const coins = await cmcClient.getCoinMap();
    await cryptocurrencyRepository.upsertMany(coins, syncedAt);
    const { count: deactivated } =
      coins.length > 0
        ? await cryptocurrencyRepository.deactivateNotSyncedSince(syncedAt)
        : { count: 0 };

    const result = { total: coins.length, deactivated, durationMs: Date.now() - startedAt };
    logger.info(result, 'Catálogo de monedas sincronizado');
    return result;
  },

  /** Al arrancar: si el catálogo está vacío o solo tiene el seed, lo sincroniza. */
  async ensureCatalog(minimumCoins = 100): Promise<void> {
    const count = await cryptocurrencyRepository.count();
    if (count >= minimumCoins) return;
    try {
      await this.syncFromProvider();
    } catch (error) {
      logger.warn({ err: error }, 'No se pudo sincronizar el catálogo al arrancar');
    }
  },
};
