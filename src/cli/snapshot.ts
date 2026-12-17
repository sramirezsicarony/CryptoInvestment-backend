/**
 * Ejecuta UNA instantánea de cotizaciones y termina.
 *
 * Sirve para probar la tarea a mano o para programarla con el cron del sistema operativo
 * cuando la API corre con SCHEDULER_ENABLED=false (p. ej. varias réplicas de la API):
 *
 *   * /5 * * * *  cd /app && node dist/cli/snapshot.js
 *
 * Uso en desarrollo: npm run jobs:snapshot
 */
import { prisma } from '../lib/prisma.js';
import { snapshotService } from '../services/snapshot.service.js';

try {
  const result = await snapshotService.takeSnapshot();
  // eslint-disable-next-line no-console
  console.log(
    `Instantánea guardada: ${result.coins} monedas seguidas, ${result.received} cotizaciones recibidas, ${result.inserted} filas nuevas.`,
  );
} catch (error) {
  // eslint-disable-next-line no-console
  console.error(
    'No se pudo guardar la instantánea:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
