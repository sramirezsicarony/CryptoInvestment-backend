import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { apiRouter } from './routes/index.js';

/**
 * Construye la aplicación Express sin abrir el puerto, para poder probarla con Supertest.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  // Detrás de un proxy (Caddy / Nginx) la IP real llega en X-Forwarded-For.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '10kb' }));

  if (!config.isTest) {
    app.use(
      pinoHttp({
        logger,
        autoLogging: { ignore: (req) => req.url === '/api/health' },
        // Solo lo necesario para depurar: método, ruta y estado (sin cabeceras).
        serializers: {
          req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
          res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        },
      }),
    );
  }

  // Protección básica contra abuso: 120 peticiones por minuto por IP.
  // El canal SSE queda fuera porque es una conexión larga, no una ráfaga de peticiones.
  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.path === '/stream' || config.isTest,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: 'Demasiadas peticiones. Intenta de nuevo en un minuto.',
        },
      });
    },
  });

  app.use('/api', apiLimiter, apiRouter);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}
