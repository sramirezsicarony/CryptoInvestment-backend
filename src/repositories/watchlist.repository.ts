import { prisma } from '../lib/prisma.js';

const withCoin = { cryptocurrency: true } as const;

/** Acceso a datos de la lista de seguimiento compartida. */
export const watchlistRepository = {
  list() {
    return prisma.watchlistItem.findMany({
      include: withCoin,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
  },

  count() {
    return prisma.watchlistItem.count();
  },

  findByCryptocurrencyId(cryptocurrencyId: number) {
    return prisma.watchlistItem.findUnique({ where: { cryptocurrencyId }, include: withCoin });
  },

  /** Agrega la moneda al final del tablero. */
  async create(cryptocurrencyId: number) {
    const last = await prisma.watchlistItem.aggregate({ _max: { position: true } });
    const position = (last._max.position ?? -1) + 1;
    return prisma.watchlistItem.create({
      data: { cryptocurrencyId, position },
      include: withCoin,
    });
  },

  delete(id: number) {
    return prisma.watchlistItem.delete({ where: { id } });
  },

  markHistoryBackfilled(id: number, at = new Date()) {
    return prisma.watchlistItem.update({ where: { id }, data: { historyBackfilledAt: at } });
  },
};
