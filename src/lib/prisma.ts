import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { config } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Convierte DATABASE_URL (mysql://usuario:clave@host:puerto/base) en la configuración del
 * pool del adaptador. El adaptador `mariadb` funciona tanto con MySQL 8 como con MariaDB.
 */
function poolConfigFromUrl(databaseUrl: string) {
  const url = new URL(databaseUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit: 10,
    // MySQL 8 usa caching_sha2_password: sin TLS hace falta pedir la llave pública.
    allowPublicKeyRetrieval: true,
    // Todas las fechas se leen y escriben en UTC.
    timezone: 'Z',
  };
}

const adapter = new PrismaMariaDb(poolConfigFromUrl(config.databaseUrl));

/** Cliente único de Prisma para todo el proceso. */
export const prisma = new PrismaClient({ adapter });

export type { PrismaClient };
