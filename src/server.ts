import { createApp } from './app.js';
import { config } from './config/env.js';
import { logger } from './lib/logger.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(`API de CryptoInvestment escuchando en http://localhost:${config.port}/api`);
});

function shutdown(signal: string): void {
  logger.info(`${signal} recibido, cerrando el servidor...`);
  server.close(() => process.exit(0));
  // Si alguna conexión larga (SSE) no se cierra a tiempo, se fuerza la salida.
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
