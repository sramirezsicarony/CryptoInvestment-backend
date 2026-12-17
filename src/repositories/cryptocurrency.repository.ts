import { Prisma } from '../generated/prisma/client.js';
import type { CoinMapData } from '../integrations/coinmarketcap/cmc.types.js';
import { prisma } from '../lib/prisma.js';

/** Filas que se insertan por sentencia al sincronizar el catálogo. */
const UPSERT_CHUNK_SIZE = 1000;

/** Acceso a datos del catálogo de monedas. */
export const cryptocurrencyRepository = {
  findByCmcId(cmcId: number) {
    return prisma.cryptocurrency.findUnique({ where: { cmcId } });
  },

  count() {
    return prisma.cryptocurrency.count();
  },

  /**
   * Candidatas para la búsqueda: coincidencia por prefijo del símbolo o por parte del nombre.
   * La intercalación utf8mb4_unicode_ci hace que la comparación ignore mayúsculas.
   * Se piden las mejor rankeadas; el orden final lo decide el servicio.
   */
  searchCandidates(term: string, take: number) {
    return prisma.cryptocurrency.findMany({
      where: {
        isActive: true,
        OR: [{ symbol: { startsWith: term } }, { name: { contains: term } }],
      },
      orderBy: [{ cmcRank: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take,
      include: { watchlistItem: { select: { id: true } } },
    });
  },

  /**
   * Inserta o actualiza el catálogo en bloques con INSERT ... ON DUPLICATE KEY UPDATE.
   * Con miles de monedas es mucho más rápido que un upsert por fila.
   */
  async upsertMany(coins: CoinMapData[], syncedAt: Date): Promise<void> {
    for (let i = 0; i < coins.length; i += UPSERT_CHUNK_SIZE) {
      const chunk = coins.slice(i, i + UPSERT_CHUNK_SIZE);
      const values = chunk.map(
        (coin) =>
          Prisma.sql`(${coin.cmcId}, ${coin.name}, ${coin.symbol}, ${coin.slug}, ${coin.cmcRank}, ${coin.isActive}, ${syncedAt}, ${syncedAt})`,
      );
      await prisma.$executeRaw`
        INSERT INTO cryptocurrencies (cmc_id, name, symbol, slug, cmc_rank, is_active, created_at, updated_at)
        VALUES ${Prisma.join(values)}
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          symbol = VALUES(symbol),
          slug = VALUES(slug),
          cmc_rank = VALUES(cmc_rank),
          is_active = VALUES(is_active),
          updated_at = VALUES(updated_at)`;
    }
  },

  /**
   * Marca como inactivas las monedas que ya no vinieron en la sincronización.
   * Nunca se borran: pueden tener historial o estar en la lista de seguimiento.
   */
  deactivateNotSyncedSince(syncedAt: Date) {
    return prisma.cryptocurrency.updateMany({
      where: { updatedAt: { lt: syncedAt }, isActive: true },
      data: { isActive: false },
    });
  },
};
