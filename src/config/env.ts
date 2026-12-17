import 'dotenv/config';
import { z } from 'zod';

/**
 * Variables de entorno validadas al arrancar. Si falta algo obligatorio o tiene un
 * formato inválido, el proceso termina con un mensaje claro en lugar de fallar más tarde.
 */
const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().startsWith('mysql://', 'DATABASE_URL debe empezar por mysql://'),

  CMC_API_KEY: z.string().default(''),
  CMC_BASE_URL: z.url().default('https://pro-api.coinmarketcap.com'),
  CMC_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
  CMC_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  CMC_CONVERT: z.string().default('USD'),

  SCHEDULER_ENABLED: booleanFromString.default(true),
  SNAPSHOT_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  CATALOG_SYNC_CRON: z.string().default('15 3 * * *'),

  WATCHLIST_MAX_ITEMS: z.coerce.number().int().min(1).max(250).default(50),
  BACKFILL_DAYS: z.coerce.number().int().min(0).max(30).default(30),
  HISTORY_MAX_POINTS: z.coerce.number().int().min(50).max(5000).default(500),
  DISPLAY_TIMEZONE: z.string().default('America/Bogota'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  // El logger depende de esta configuración, así que aquí se usa la consola.
  // eslint-disable-next-line no-console
  console.error(`Configuración inválida en las variables de entorno:\n${details}`);
  process.exit(1);
}

const env = parsed.data;

export const config = {
  env: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  port: env.PORT,
  corsOrigins: env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  logLevel: env.LOG_LEVEL,
  databaseUrl: env.DATABASE_URL,
  cmc: {
    apiKey: env.CMC_API_KEY,
    baseUrl: env.CMC_BASE_URL.replace(/\/$/, ''),
    timeoutMs: env.CMC_TIMEOUT_MS,
    maxRetries: env.CMC_MAX_RETRIES,
    convert: env.CMC_CONVERT,
  },
  scheduler: {
    enabled: env.SCHEDULER_ENABLED,
    snapshotIntervalMinutes: env.SNAPSHOT_INTERVAL_MINUTES,
    catalogSyncCron: env.CATALOG_SYNC_CRON,
  },
  watchlistMaxItems: env.WATCHLIST_MAX_ITEMS,
  backfillDays: env.BACKFILL_DAYS,
  historyMaxPoints: env.HISTORY_MAX_POINTS,
  displayTimezone: env.DISPLAY_TIMEZONE,
} as const;

export type AppConfig = typeof config;
