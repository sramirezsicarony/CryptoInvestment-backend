import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  CmcRateLimitError,
  CmcUnavailableError,
} from '../../src/integrations/coinmarketcap/cmc.errors.js';
import type { QuoteData } from '../../src/integrations/coinmarketcap/cmc.types.js';
import { cmcClient } from '../../src/integrations/coinmarketcap/coinmarketcap.client.js';
import { providerHealth } from '../../src/integrations/coinmarketcap/provider-health.js';
import { cache } from '../../src/lib/memory-cache.js';
import { snapshotService } from '../../src/services/snapshot.service.js';
import { createCoin, prisma, resetDatabase } from '../helpers/database.js';

const app = createApp();

function quote(cmcId: number, price: number, quotedAt = new Date()): QuoteData {
  return {
    cmcId,
    price,
    percentChange1h: 0.1,
    percentChange24h: -2.5,
    percentChange7d: 5,
    volume24h: 1_000_000,
    marketCap: 2_000_000_000,
    quotedAt,
  };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  cache.clear();
  providerHealth.reset();
  await resetDatabase();
  await createCoin(1, 'Bitcoin', 'BTC', 1);
  await createCoin(1027, 'Ethereum', 'ETH', 2);
  await createCoin(31469, 'Bitcoin Cash', 'BCH', 15);
  await createCoin(99999, 'Batcat', 'BTC', null);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/coins/search', () => {
  it('encuentra por símbolo sin importar mayúsculas y prioriza la coincidencia exacta con mejor ranking', async () => {
    const res = await request(app).get('/api/coins/search?q=btc').expect(200);

    expect(res.body.data[0]).toMatchObject({ cmcId: 1, symbol: 'BTC', inWatchlist: false });
    expect(res.body.data[1]).toMatchObject({ cmcId: 99999 });
    expect(res.body.data[0].logoUrl).toContain('/64x64/1.png');
  });

  it('encuentra por nombre', async () => {
    const res = await request(app).get('/api/coins/search?q=bitcoin').expect(200);

    expect(res.body.data.map((c: { cmcId: number }) => c.cmcId)).toEqual([1, 31469]);
  });

  it('valida que la búsqueda no esté vacía', async () => {
    const res = await request(app).get('/api/coins/search?q=%20').expect(422);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('Lista de seguimiento', () => {
  it('agrega una moneda con su cotización actual y la marca en la búsqueda', async () => {
    const spy = vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([quote(1, 45000)]);

    const res = await request(app).post('/api/watchlist').send({ cmcId: 1 }).expect(201);

    expect(spy).toHaveBeenCalledWith([1]);
    expect(res.body.data).toMatchObject({ cmcId: 1, symbol: 'BTC', quote: { price: 45000 } });
    expect(res.body.warning).toBeNull();

    const list = await request(app).get('/api/watchlist').expect(200);
    expect(list.body.data).toHaveLength(1);
    const search = await request(app).get('/api/coins/search?q=btc');
    expect(search.body.data[0].inWatchlist).toBe(true);
  });

  it('no duplica una moneda ya seguida', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([quote(1, 45000)]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 }).expect(201);

    const res = await request(app).post('/api/watchlist').send({ cmcId: 1 }).expect(409);

    expect(res.body.error.code).toBe('ALREADY_IN_WATCHLIST');
  });

  it('si CoinMarketCap falla, agrega la moneda igual y devuelve un aviso', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockRejectedValue(new CmcUnavailableError('timeout'));

    const res = await request(app).post('/api/watchlist').send({ cmcId: 1027 }).expect(201);

    expect(res.body.data.quote).toBeNull();
    expect(res.body.warning.code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('responde 404 si la moneda no está en el catálogo', async () => {
    const res = await request(app).post('/api/watchlist').send({ cmcId: 123456 }).expect(404);

    expect(res.body.error.code).toBe('COIN_NOT_FOUND');
  });

  it('valida el cuerpo de la petición', async () => {
    const res = await request(app).post('/api/watchlist').send({ cmcId: 'abc' }).expect(422);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('quita la moneda pero conserva su historial', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([quote(1, 45000)]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 }).expect(201);

    await request(app).delete('/api/watchlist/1').expect(204);

    const list = await request(app).get('/api/watchlist');
    expect(list.body.data).toHaveLength(0);
    expect(await prisma.priceSnapshot.count()).toBe(1);
    await request(app).delete('/api/watchlist/1').expect(404);
  });

  it('precarga el historial una sola vez', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([quote(1, 45000)]);
    const historical = vi
      .spyOn(cmcClient, 'getHistoricalQuotes')
      .mockResolvedValue([
        quote(1, 40000, new Date(Date.now() - 3 * 3600_000)),
        quote(1, 41000, new Date(Date.now() - 2 * 3600_000)),
      ]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 }).expect(201);

    const first = await request(app).post('/api/watchlist/1/backfill').expect(200);
    const second = await request(app).post('/api/watchlist/1/backfill').expect(200);

    expect(first.body.data).toEqual({ inserted: 2, alreadyBackfilled: false });
    expect(second.body.data.alreadyBackfilled).toBe(true);
    expect(historical).toHaveBeenCalledTimes(1);
  });
});

describe('Instantáneas y cotizaciones', () => {
  it('la tarea guarda una fila por moneda y no duplica el mismo dato de CMC', async () => {
    const quotedAt = new Date('2026-12-17T12:00:00Z');
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([
      quote(1, 45000, quotedAt),
      quote(1027, 1500, quotedAt),
    ]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 });
    await request(app).post('/api/watchlist').send({ cmcId: 1027 });

    const first = await snapshotService.takeSnapshot();
    const second = await snapshotService.takeSnapshot();

    expect(first).toEqual({ coins: 2, received: 2, inserted: 0 });
    expect(second.inserted).toBe(0);
    expect(await prisma.priceSnapshot.count()).toBe(2);
  });

  it('GET /api/quotes devuelve la última cotización y marca los datos viejos como desactualizados', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([
      quote(1, 45000, new Date(Date.now() - 60 * 60_000)),
    ]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 });

    const res = await request(app).get('/api/quotes').expect(200);

    expect(res.body.data[0]).toMatchObject({ cmcId: 1, price: 45000, percentChange24h: -2.5 });
    expect(res.body.meta.stale).toBe(true);
    expect(res.body.meta.snapshotIntervalMinutes).toBe(5);
  });

  it('informa el límite de consultas excedido en /api/quotes y /api/status', async () => {
    vi.spyOn(cmcClient, 'getLatestQuotes').mockResolvedValue([quote(1, 45000)]);
    await request(app).post('/api/watchlist').send({ cmcId: 1 });
    const error = new CmcRateLimitError(new Date(Date.now() + 60_000), 1008);
    providerHealth.recordFailure(error);
    vi.spyOn(cmcClient, 'getLatestQuotes').mockRejectedValue(error);
    vi.spyOn(cmcClient, 'getCreditUsage').mockRejectedValue(error);

    await expect(snapshotService.takeSnapshot()).rejects.toThrow();
    cache.clear();
    const quotes = await request(app).get('/api/quotes').expect(200);
    const status = await request(app).get('/api/status').expect(200);

    expect(quotes.body.data).toHaveLength(1);
    expect(quotes.body.meta.providerError.code).toBe('PROVIDER_RATE_LIMIT');
    expect(status.body.level).toBe('degraded');
    expect(status.body.credits).toBeNull();
  });
});

describe('GET /api/coins/:cmcId/history', () => {
  beforeEach(async () => {
    const coin = await prisma.cryptocurrency.findUniqueOrThrow({ where: { cmcId: 1 } });
    const now = Date.now();
    await prisma.priceSnapshot.createMany({
      data: [48, 30, 6, 1].map((hoursAgo, i) => ({
        cryptocurrencyId: coin.id,
        priceUsd: String(40000 + i * 1000),
        quotedAt: new Date(Math.floor((now - hoursAgo * 3600_000) / 1000) * 1000),
      })),
    });
  });

  it('filtra por rango rápido', async () => {
    const res = await request(app).get('/api/coins/1/history?range=24h').expect(200);

    expect(res.body.data.map((p: { price: number }) => p.price)).toEqual([42000, 43000]);
    expect(res.body.meta).toMatchObject({ cmcId: 1, totalPoints: 2, sampled: false });
  });

  it('filtra por rango de fechas personalizado', async () => {
    const from = new Date(Date.now() - 50 * 3600_000).toISOString();
    const to = new Date(Date.now() - 20 * 3600_000).toISOString();

    const res = await request(app).get('/api/coins/1/history').query({ from, to }).expect(200);

    expect(res.body.data).toHaveLength(2);
  });

  it('un rango sin datos devuelve una lista vacía (no es un error)', async () => {
    const res = await request(app)
      .get('/api/coins/1/history')
      .query({ from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z' })
      .expect(200);

    expect(res.body.data).toEqual([]);
  });

  it('rechaza "desde" posterior a "hasta"', async () => {
    const res = await request(app)
      .get('/api/coins/1/history')
      .query({ from: '2026-12-10T00:00:00Z', to: '2026-12-01T00:00:00Z' })
      .expect(422);

    expect(res.body.error.message).toContain('anterior');
  });

  it('rechaza un rango rápido desconocido', async () => {
    await request(app).get('/api/coins/1/history?range=1y').expect(422);
  });
});

describe('Errores generales', () => {
  it('responde 404 con el formato uniforme en rutas inexistentes', async () => {
    const res = await request(app).get('/api/no-existe').expect(404);

    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'La ruta solicitada no existe' },
    });
  });
});
