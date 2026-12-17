import { pino } from 'pino';
import { config } from '../config/env.js';

/**
 * Logger estructurado (JSON en producción, legible en desarrollo).
 * Se ocultan cabeceras sensibles para que la clave de CoinMarketCap nunca llegue a los logs.
 */
export const logger = pino({
  level: config.isTest ? 'silent' : config.logLevel,
  redact: ['req.headers.authorization', 'req.headers.cookie', '*.headers["X-CMC_PRO_API_KEY"]'],
  transport: config.isProduction
    ? undefined
    : { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } },
});
