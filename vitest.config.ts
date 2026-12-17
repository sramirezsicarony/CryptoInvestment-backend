import { defineConfig } from 'vitest/config';

/**
 * Los tests usan una base de datos aparte (crypto_investment_node_test) y nunca llaman
 * a CoinMarketCap: el cliente HTTP se reemplaza por respuestas simuladas.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/setup/global-setup.ts'],
    // Los tests de integración comparten la base de datos: se ejecutan en serie.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ?? 'mysql://root:@127.0.0.1:3306/crypto_investment_node_test',
      CMC_API_KEY: 'test-key',
      CMC_BASE_URL: 'https://cmc.test',
      SCHEDULER_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    },
  },
});
