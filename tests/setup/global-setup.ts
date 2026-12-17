import { execSync } from 'node:child_process';

/**
 * Antes de toda la suite: aplica las migraciones a la base de datos de pruebas.
 * La base debe existir (ver README: "Ejecutar los tests").
 */
export default function setup(): void {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ?? 'mysql://root:@127.0.0.1:3306/crypto_investment_node_test';

  execSync('npx prisma migrate deploy', {
    stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
}
