/**
 * Datos de prueba: un catálogo mínimo con monedas conocidas y una lista de seguimiento inicial,
 * para que la aplicación tenga contenido antes de la primera sincronización con CoinMarketCap.
 *
 * No se generan precios ficticios: el historial siempre proviene de CoinMarketCap
 * (tarea programada o precarga), así la gráfica nunca muestra datos inventados.
 *
 * Uso: npm run db:seed
 */
import { prisma } from '../src/lib/prisma.js';

const coins = [
  { cmcId: 1, name: 'Bitcoin', symbol: 'BTC', slug: 'bitcoin', cmcRank: 1 },
  { cmcId: 1027, name: 'Ethereum', symbol: 'ETH', slug: 'ethereum', cmcRank: 2 },
  { cmcId: 825, name: 'Tether USDt', symbol: 'USDT', slug: 'tether', cmcRank: 3 },
  { cmcId: 52, name: 'XRP', symbol: 'XRP', slug: 'xrp', cmcRank: 4 },
  { cmcId: 1839, name: 'BNB', symbol: 'BNB', slug: 'bnb', cmcRank: 5 },
  { cmcId: 5426, name: 'Solana', symbol: 'SOL', slug: 'solana', cmcRank: 6 },
  { cmcId: 3408, name: 'USDC', symbol: 'USDC', slug: 'usd-coin', cmcRank: 7 },
  { cmcId: 74, name: 'Dogecoin', symbol: 'DOGE', slug: 'dogecoin', cmcRank: 8 },
  { cmcId: 2010, name: 'Cardano', symbol: 'ADA', slug: 'cardano', cmcRank: 9 },
  { cmcId: 1958, name: 'TRON', symbol: 'TRX', slug: 'tron', cmcRank: 10 },
];

/** Monedas que aparecen en el tablero desde el primer arranque. */
const initialWatchlist = [1, 1027, 5426];

async function main(): Promise<void> {
  for (const coin of coins) {
    await prisma.cryptocurrency.upsert({
      where: { cmcId: coin.cmcId },
      update: {},
      create: coin,
    });
  }

  for (const [position, cmcId] of initialWatchlist.entries()) {
    const coin = await prisma.cryptocurrency.findUniqueOrThrow({ where: { cmcId } });
    await prisma.watchlistItem.upsert({
      where: { cryptocurrencyId: coin.id },
      update: {},
      create: { cryptocurrencyId: coin.id, position },
    });
  }

  // eslint-disable-next-line no-console
  console.log(
    `Seed listo: ${coins.length} monedas en el catálogo y ${initialWatchlist.length} en seguimiento.`,
  );
}

main()
  .catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
