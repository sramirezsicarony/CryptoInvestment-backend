import { schedule, validate, type ScheduledTask } from 'node-cron';
import { config } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { catalogService } from '../services/catalog.service.js';
import { snapshotService } from '../services/snapshot.service.js';

/**
 * Tareas programadas (node-cron, horario UTC):
 *
 * - Instantánea de cotizaciones cada SNAPSHOT_INTERVAL_MINUTES (por defecto 5 min):
 *   1 llamada a quotes/latest con todas las monedas seguidas = 1 crédito.
 *   5 min → 288 créditos/día ≈ 8 640/mes = 58 % del plan gratuito (15 000).
 * - Sincronización diaria del catálogo con /v1/cryptocurrency/map (0 créditos).
 *
 * `noOverlap` evita que una ejecución lenta se solape con la siguiente.
 */
export function snapshotCronExpression(minutes: number): string {
  return minutes === 60 ? '0 * * * *' : `*/${minutes} * * * *`;
}

async function runSafely(name: string, job: () => Promise<unknown>): Promise<void> {
  try {
    await job();
  } catch (error) {
    // Un fallo (API caída, límite excedido) no detiene las ejecuciones siguientes.
    logger.warn({ err: error }, `La tarea "${name}" falló; se reintentará en la próxima ejecución`);
  }
}

export function startScheduler(): ScheduledTask[] {
  const snapshotExpression = snapshotCronExpression(config.scheduler.snapshotIntervalMinutes);
  if (!validate(config.scheduler.catalogSyncCron)) {
    throw new Error(
      `CATALOG_SYNC_CRON no es una expresión cron válida: ${config.scheduler.catalogSyncCron}`,
    );
  }

  const tasks = [
    schedule(
      snapshotExpression,
      () => runSafely('snapshot', () => snapshotService.takeSnapshot()),
      {
        name: 'snapshot',
        timezone: 'UTC',
        noOverlap: true,
      },
    ),
    schedule(
      config.scheduler.catalogSyncCron,
      () => runSafely('catalog-sync', () => catalogService.syncFromProvider()),
      { name: 'catalog-sync', timezone: 'UTC', noOverlap: true },
    ),
  ];

  logger.info(
    { snapshot: snapshotExpression, catalogSync: config.scheduler.catalogSyncCron },
    'Tareas programadas iniciadas (UTC)',
  );
  return tasks;
}
