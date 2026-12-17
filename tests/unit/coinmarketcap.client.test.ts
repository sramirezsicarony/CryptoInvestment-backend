import { describe, expect, it } from 'vitest';
import { CoinMarketCapClient } from '../../src/integrations/coinmarketcap/coinmarketcap.client.js';
import { ProviderHealth } from '../../src/integrations/coinmarketcap/provider-health.js';
import { MemoryCache } from '../../src/lib/memory-cache.js';
import { cmcError, cmcOk, createFakeFetch, latestQuoteItem } from '../helpers/fake-cmc.js';

function buildClient(fetchFn: typeof fetch, apiKey = 'test-key') {
  const cache = new MemoryCache();
  const health = new ProviderHealth();
  const client = new CoinMarketCapClient({
    apiKey,
    baseUrl: 'https://cmc.test',
    timeoutMs: 1000,
    maxRetries: 2,
    convert: 'USD',
    fetchFn,
    cache,
    health,
    sleep: async () => {},
  });
  return { client, cache, health };
}

describe('CoinMarketCapClient', () => {
  it('normaliza quotes/latest v3 y envía id, convert y skip_invalid', async () => {
    const { fetchFn, calls } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': () =>
        cmcOk([latestQuoteItem(1, 45000.5), latestQuoteItem(1027, 1500)]),
    });
    const { client, health } = buildClient(fetchFn);

    const quotes = await client.getLatestQuotes([1, 1027, 1]);

    expect(quotes).toHaveLength(2);
    expect(quotes[0]).toMatchObject({ cmcId: 1, price: 45000.5, percentChange24h: -1.25 });
    expect(quotes[0]?.quotedAt.toISOString()).toBe('2026-12-17T12:00:00.000Z');
    expect(calls[0]?.searchParams.get('id')).toBe('1,1027');
    expect(calls[0]?.searchParams.get('skip_invalid')).toBe('true');
    expect(calls[0]?.searchParams.get('convert')).toBe('USD');
    expect(health.snapshot().lastSuccessAt).not.toBeNull();
  });

  it('acepta el formato antiguo con quote.USD como objeto', async () => {
    const legacy = { ...latestQuoteItem(1, 10), quote: { USD: latestQuoteItem(1, 10).quote[0] } };
    const { fetchFn } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': () => cmcOk({ 1: legacy }),
    });
    const { client } = buildClient(fetchFn);

    const quotes = await client.getLatestQuotes([1]);

    expect(quotes[0]?.price).toBe(10);
  });

  it('reintenta ante errores 5xx y luego responde', async () => {
    const { fetchFn, calls } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': [
        () => cmcError(500, 500, 'Internal error'),
        () => cmcOk([latestQuoteItem(1, 1)]),
      ],
    });
    const { client } = buildClient(fetchFn);

    await expect(client.getLatestQuotes([1])).resolves.toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('tras agotar los reintentos lanza PROVIDER_UNAVAILABLE y lo registra', async () => {
    const { fetchFn, calls } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': () => {
        throw new TypeError('fetch failed');
      },
    });
    const { client, health } = buildClient(fetchFn);

    await expect(client.getLatestQuotes([1])).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
    expect(calls).toHaveLength(3);
    expect(health.snapshot().lastError?.code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('ante un 429 activa una pausa y no vuelve a llamar a CMC durante ella', async () => {
    const { fetchFn, calls } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': () =>
        cmcError(429, 1008, "You've exceeded your API Key's HTTP request rate limit."),
    });
    const { client } = buildClient(fetchFn);

    await expect(client.getLatestQuotes([1])).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMIT',
    });
    await expect(client.getLatestQuotes([1])).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMIT',
    });
    expect(calls).toHaveLength(1);
    expect(client.cooldownUntil()!.getTime()).toBeGreaterThan(Date.now());
  });

  it('el límite mensual (1010) pausa hasta el día 1 del mes siguiente', async () => {
    const { fetchFn } = createFakeFetch({
      '/v3/cryptocurrency/quotes/latest': () =>
        cmcError(429, '1010', 'monthly credit limit reached'),
    });
    const { client } = buildClient(fetchFn);

    await expect(client.getLatestQuotes([1])).rejects.toThrow();
    const until = client.cooldownUntil()!;
    expect(until.getUTCDate()).toBe(1);
    expect(until.getUTCHours()).toBe(0);
  });

  it('traduce una clave inválida (401, error_code como texto) a PROVIDER_NOT_CONFIGURED sin reintentar', async () => {
    const { fetchFn, calls } = createFakeFetch({
      '/v1/key/info': () => cmcError(401, '1001', 'This API Key is invalid.'),
    });
    const { client } = buildClient(fetchFn);

    await expect(client.getCreditUsage()).rejects.toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED',
    });
    expect(calls).toHaveLength(1);
  });

  it('sin clave configurada no llama a CMC', async () => {
    const { fetchFn, calls } = createFakeFetch({});
    const { client } = buildClient(fetchFn, '');

    await expect(client.getLatestQuotes([1])).rejects.toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED',
    });
    expect(calls).toHaveLength(0);
  });

  it('pagina el catálogo de /v1/cryptocurrency/map', async () => {
    const page = (start: number, size: number) =>
      Array.from({ length: size }, (_, i) => ({
        id: start + i,
        name: `Coin ${start + i}`,
        symbol: `C${start + i}`,
        slug: `coin-${start + i}`,
        rank: start + i,
        is_active: 1,
      }));
    const { fetchFn, calls } = createFakeFetch({
      '/v1/cryptocurrency/map': (url) =>
        url.searchParams.get('start') === '1' ? cmcOk(page(1, 5000), 0) : cmcOk(page(5001, 3), 0),
    });
    const { client } = buildClient(fetchFn);

    const coins = await client.getCoinMap();

    expect(coins).toHaveLength(5003);
    expect(calls).toHaveLength(2);
  });

  it('lee la serie histórica en sus dos formatos de respuesta', async () => {
    const point = (timestamp: string, price: number) => ({
      timestamp,
      quote: { USD: { ...latestQuoteItem(1, price).quote[0], timestamp } },
    });
    const { fetchFn } = createFakeFetch({
      '/v3/cryptocurrency/quotes/historical': () =>
        cmcOk(
          {
            1: {
              id: 1,
              name: 'Bitcoin',
              symbol: 'BTC',
              quotes: [point('2026-12-01T00:00:00.000Z', 1), point('2026-12-01T01:00:00.000Z', 2)],
            },
          },
          8,
        ),
    });
    const { client } = buildClient(fetchFn);

    const quotes = await client.getHistoricalQuotes(
      1,
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-02T00:00:00Z'),
    );

    expect(quotes.map((q) => q.price)).toEqual([1, 2]);
    expect(quotes[1]?.quotedAt.toISOString()).toBe('2026-12-01T01:00:00.000Z');
  });
});
