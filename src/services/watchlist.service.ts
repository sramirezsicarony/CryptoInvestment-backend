import { config } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { cmcClient } from '../integrations/coinmarketcap/coinmarketcap.client.js';
import { events } from '../lib/events.js';
import { logger } from '../lib/logger.js';
import { cryptocurrencyRepository } from '../repositories/cryptocurrency.repository.js';
import { snapshotRepository } from '../repositories/snapshot.repository.js';
import { watchlistRepository } from '../repositories/watchlist.repository.js';
import { toCoinDto, toQuoteDto, type CoinDto, type QuoteDto } from '../utils/coin.mapper.js';
import { quoteCache } from './quote-cache.js';

export interface WatchlistEntryDto extends CoinDto {
  addedAt: string;
  position: number;
  historyBackfilled: boolean;
  quote: QuoteDto | null;
}

export interface Warning {
  code: string;
  message: string;
}

type ItemWithCoin = Awaited<ReturnType<typeof watchlistRepository.list>>[number];

function toEntryDto(item: ItemWithCoin, quote: QuoteDto | null): WatchlistEntryDto {
  return {
    ...toCoinDto(item.cryptocurrency),
    addedAt: item.createdAt.toISOString(),
    position: item.position,
    historyBackfilled: item.historyBackfilledAt !== null,
    quote,
  };
}

async function findCoinOrFail(cmcId: number) {
  const coin = await cryptocurrencyRepository.findByCmcId(cmcId);
  if (!coin) {
    throw new AppError('COIN_NOT_FOUND', 'La moneda no existe en el catálogo', 404);
  }
  return coin;
}

async function findItemOrFail(cmcId: number) {
  const coin = await findCoinOrFail(cmcId);
  const item = await watchlistRepository.findByCryptocurrencyId(coin.id);
  if (!item) {
    throw new AppError('NOT_FOUND', 'La moneda no está en la lista de seguimiento', 404);
  }
  return item;
}

function warningFrom(error: unknown): Warning {
  if (error instanceof AppError) return { code: error.code, message: error.message };
  return { code: 'INTERNAL_ERROR', message: 'No se pudo completar la operación con el proveedor' };
}

/**
 * Lista de seguimiento persistente y compartida (F2): es la misma desde cualquier
 * dispositivo porque vive en MySQL, no en el navegador.
 */
export const watchlistService = {
  /** Monedas seguidas, cada una con su última cotización guardada. */
  async list(): Promise<WatchlistEntryDto[]> {
    const items = await watchlistRepository.list();
    const snapshots = await snapshotRepository.latestForCoins(
      items.map((item) => item.cryptocurrencyId),
    );
    const byCoin = new Map(snapshots.map((s) => [s.cryptocurrencyId, s]));
    return items.map((item) => {
      const snapshot = byCoin.get(item.cryptocurrencyId);
      return toEntryDto(item, snapshot ? toQuoteDto(snapshot) : null);
    });
  },

  /**
   * Agrega una moneda y trae su cotización actual (1 crédito) para mostrarla de inmediato.
   * Si CoinMarketCap falla, la moneda se agrega igual y se devuelve un aviso: la próxima
   * instantánea programada completará sus datos.
   */
  async add(cmcId: number): Promise<{ entry: WatchlistEntryDto; warning: Warning | null }> {
    const coin = await findCoinOrFail(cmcId);

    if (await watchlistRepository.findByCryptocurrencyId(coin.id)) {
      throw new AppError(
        'ALREADY_IN_WATCHLIST',
        `${coin.name} (${coin.symbol}) ya está en la lista de seguimiento`,
        409,
      );
    }
    if ((await watchlistRepository.count()) >= config.watchlistMaxItems) {
      throw new AppError(
        'WATCHLIST_FULL',
        `La lista admite como máximo ${config.watchlistMaxItems} monedas`,
        422,
      );
    }

    const item = await watchlistRepository.create(coin.id);
    let quote: QuoteDto | null = null;
    let warning: Warning | null = null;

    try {
      const [latest] = await cmcClient.getLatestQuotes([cmcId]);
      if (latest) {
        await snapshotRepository.insertMany([
          { cryptocurrencyId: coin.id, quote: latest, source: 'snapshot' },
        ]);
        const [saved] = await snapshotRepository.latestForCoins([coin.id]);
        quote = saved ? toQuoteDto(saved) : null;
      } else {
        warning = {
          code: 'NO_QUOTE',
          message: 'CoinMarketCap no tiene cotización en USD para esta moneda por ahora',
        };
      }
    } catch (error) {
      logger.warn({ err: error, cmcId }, 'No se pudo obtener la cotización al agregar');
      warning = warningFrom(error);
      // Si ya hay datos guardados de antes (se quitó y se volvió a agregar), se muestran.
      const [previous] = await snapshotRepository.latestForCoins([coin.id]);
      quote = previous ? toQuoteDto(previous) : null;
    }

    quoteCache.invalidate();
    events.emit('watchlist.changed', { action: 'added', cmcId });
    return { entry: toEntryDto(item, quote), warning };
  },

  /** Quita la moneda de la lista. Su historial se conserva (supuesto S-06). */
  async remove(cmcId: number): Promise<void> {
    const item = await findItemOrFail(cmcId);
    await watchlistRepository.delete(item.id);
    quoteCache.invalidate();
    events.emit('watchlist.changed', { action: 'removed', cmcId });
  },

  /**
   * Precarga el historial de los últimos N días (por defecto 30) a intervalo de 1 h
   * (~8 créditos, una sola vez por moneda), para que la gráfica tenga datos desde el inicio.
   * La SPA la llama en una petición aparte, después de agregar, para no demorar el alta.
   */
  async backfillHistory(cmcId: number): Promise<{ inserted: number; alreadyBackfilled: boolean }> {
    const item = await findItemOrFail(cmcId);
    if (item.historyBackfilledAt || config.backfillDays === 0) {
      return { inserted: 0, alreadyBackfilled: true };
    }

    const to = new Date();
    const from = new Date(to.getTime() - config.backfillDays * 24 * 60 * 60 * 1000);
    const quotes = await cmcClient.getHistoricalQuotes(cmcId, from, to, '1h');
    const inserted = await snapshotRepository.insertMany(
      quotes.map((quote) => ({
        cryptocurrencyId: item.cryptocurrencyId,
        quote,
        source: 'backfill',
      })),
    );
    await watchlistRepository.markHistoryBackfilled(item.id);

    events.emit('history.updated', { cmcId, inserted });
    logger.info({ cmcId, inserted }, 'Historial precargado');
    return { inserted, alreadyBackfilled: false };
  },
};
