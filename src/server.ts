import { createApp } from './app.js';
import { config } from './config/env.js';
import { startScheduler } from './jobs/scheduler.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { catalogService } from './services/catalog.service.js';
import { snapshotService } from './services/snapshot.service.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(`API de CryptoInvestment escuchando en http://localhost:${config.port}/api`);
});

const tasks = config.scheduler.enabled ? startScheduler() : [];

if (config.scheduler.enabled) {
  // Al arrancar: catálogo completo si aún no existe y una instantánea inmediata,
  // para no esperar al primer ciclo del cron.
  void (async () => {
    await catalogService.ensureCatalog();
    await snapshotService.takeSnapshot().catch((error: unknown) => {
      logger.warn({ err: error }, 'La instantánea inicial falló');
    });
  })();
} else {
  logger.info('SCHEDULER_ENABLED=false: las tareas programadas se ejecutan fuera de la API');
}

function shutdown(signal: string): void {
  logger.info(`${signal} recibido, cerrando el servidor...`);
  for (const task of tasks) void task.stop();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  // Las conexiones SSE son largas: si no se cierran a tiempo, se fuerza la salida.
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
