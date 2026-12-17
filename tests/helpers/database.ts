import { prisma } from '../../src/lib/prisma.js';

/** Vacía las tablas de la base de pruebas (en orden por las llaves foráneas). */
export async function resetDatabase(): Promise<void> {
  await prisma.priceSnapshot.deleteMany();
  await prisma.watchlistItem.deleteMany();
  await prisma.cryptocurrency.deleteMany();
}

export async function createCoin(
  cmcId: number,
  name: string,
  symbol: string,
  cmcRank: number | null,
) {
  return prisma.cryptocurrency.create({
    data: { cmcId, name, symbol, slug: name.toLowerCase().replace(/\s+/g, '-'), cmcRank },
  });
}

export { prisma };
