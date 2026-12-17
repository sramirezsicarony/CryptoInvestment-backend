import { config } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { cryptocurrencyRepository } from '../repositories/cryptocurrency.repository.js';
import { snapshotRepository } from '../repositories/snapshot.repository.js';
import { downsample, type TimePoint } from '../utils/downsample.js';

export type QuickRange = '24h' | '7d' | '30d';

const QUICK_RANGE_MS: Record<QuickRange, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

export type HistoryQuery = { range: QuickRange } | { from: Date; to: Date };

export interface HistoryResponse {
  data: TimePoint[];
  meta: {
    cmcId: number;
    symbol: string;
    name: string;
    from: string;
    to: string;
    /** Puntos guardados en el rango, antes del muestreo. */
    totalPoints: number;
    points: number;
    sampled: boolean;
  };
}

/** Convierte un rango rápido o un rango personalizado en fechas absolutas (UTC). */
export function resolveRange(query: HistoryQuery, now = new Date()): { from: Date; to: Date } {
  if ('range' in query) {
    return { from: new Date(now.getTime() - QUICK_RANGE_MS[query.range]), to: now };
  }
  return { from: query.from, to: query.to };
}

/**
 * Historial de precios por moneda (F5), construido con los datos que guarda el propio sistema.
 * Un rango sin datos NO es un error: devuelve `data: []` y la interfaz muestra el aviso.
 */
export const historyService = {
  async getHistory(cmcId: number, query: HistoryQuery): Promise<HistoryResponse> {
    const coin = await cryptocurrencyRepository.findByCmcId(cmcId);
    if (!coin) {
      throw new AppError('COIN_NOT_FOUND', 'La moneda no existe en el catálogo', 404);
    }

    const { from, to } = resolveRange(query);
    const rows = await snapshotRepository.findRange(coin.id, from, to);
    const points = rows.map((row) => ({
      t: row.quotedAt.getTime(),
      price: row.priceUsd.toNumber(),
    }));
    const data = downsample(points, config.historyMaxPoints);

    return {
      data,
      meta: {
        cmcId,
        symbol: coin.symbol,
        name: coin.name,
        from: from.toISOString(),
        to: to.toISOString(),
        totalPoints: points.length,
        points: data.length,
        sampled: data.length < points.length,
      },
    };
  },
};
