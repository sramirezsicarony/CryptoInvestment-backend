/**
 * Sincroniza el catálogo de monedas con /v1/cryptocurrency/map (0 créditos) y termina.
 * Conviene ejecutarlo una vez tras instalar, para que la búsqueda tenga todas las monedas.
 *
 * Uso: npm run jobs:sync-coins
 */
import { prisma } from '../lib/prisma.js';
import { catalogService } from '../services/catalog.service.js';

try {
  const { total, deactivated, durationMs } = await catalogService.syncFromProvider();
  // eslint-disable-next-line no-console
  console.log(
    `Catálogo sincronizado: ${total} monedas activas, ${deactivated} marcadas como inactivas (${(durationMs / 1000).toFixed(1)} s).`,
  );
} catch (error) {
  // eslint-disable-next-line no-console
  console.error(
    'No se pudo sincronizar el catálogo:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
