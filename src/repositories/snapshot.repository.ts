import type { SnapshotSource } from '../generated/prisma/client.js';
import type { QuoteData } from '../integrations/coinmarketcap/cmc.types.js';
import { prisma } from '../lib/prisma.js';

export interface SnapshotInput {
  cryptocurrencyId: number;
  quote: QuoteData;
  source: SnapshotSource;
}

/** Acceso a datos del historial de precios. */
export const snapshotRepository = {
  /**
   * Inserta instantáneas ignorando las que ya existen para la misma moneda y hora de CMC
   * (índice único). Así la tarea es idempotente: si CMC no actualizó el dato, no se duplica.
   * Devuelve cuántas filas nuevas se guardaron.
   */
  async insertMany(rows: SnapshotInput[]): Promise<number> {
    if (rows.length === 0) return 0;
    const result = await prisma.priceSnapshot.createMany({
      data: rows.map(({ cryptocurrencyId, quote, source }) => ({
        cryptocurrencyId,
        priceUsd: quote.price.toString(),
        percentChange1h: quote.percentChange1h?.toString() ?? null,
        percentChange24h: quote.percentChange24h?.toString() ?? null,
        percentChange7d: quote.percentChange7d?.toString() ?? null,
        volume24h: quote.volume24h?.toFixed(2) ?? null,
        marketCap: quote.marketCap?.toFixed(2) ?? null,
        // La columna es DATETIME(0): se descartan los milisegundos para que el índice
        // único compare exactamente el mismo valor.
        quotedAt: new Date(Math.floor(quote.quotedAt.getTime() / 1000) * 1000),
        source,
      })),
      skipDuplicates: true,
    });
    return result.count;
  },

  /** Última instantánea de cada moneda indicada (usa el índice único por su prefijo). */
  async latestForCoins(cryptocurrencyIds: number[]) {
    if (cryptocurrencyIds.length === 0) return [];
    const latest = await prisma.priceSnapshot.groupBy({
      by: ['cryptocurrencyId'],
      where: { cryptocurrencyId: { in: cryptocurrencyIds } },
      _max: { quotedAt: true },
    });
    const pairs = latest.flatMap((row) =>
      row._max.quotedAt
        ? [{ cryptocurrencyId: row.cryptocurrencyId, quotedAt: row._max.quotedAt }]
        : [],
    );
    if (pairs.length === 0) return [];
    return prisma.priceSnapshot.findMany({ where: { OR: pairs } });
  },

  /** Serie de precios de una moneda en un rango [from, to], en orden cronológico. */
  findRange(cryptocurrencyId: number, from: Date, to: Date) {
    return prisma.priceSnapshot.findMany({
      where: { cryptocurrencyId, quotedAt: { gte: from, lte: to } },
      select: { quotedAt: true, priceUsd: true },
      orderBy: { quotedAt: 'asc' },
    });
  },

  /** Momento del dato más reciente guardado por la tarea programada. */
  async latestSnapshotAt(): Promise<Date | null> {
    const result = await prisma.priceSnapshot.aggregate({
      where: { source: 'snapshot' },
      _max: { quotedAt: true },
    });
    return result._max.quotedAt;
  },
};
