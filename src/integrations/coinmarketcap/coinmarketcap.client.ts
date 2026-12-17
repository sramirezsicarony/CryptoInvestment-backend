import { config } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { cache as sharedCache, type MemoryCache } from '../../lib/memory-cache.js';
import {
  CmcBadRequestError,
  CmcNotConfiguredError,
  CmcPlanRestrictedError,
  CmcRateLimitError,
  CmcUnavailableError,
} from './cmc.errors.js';
import type {
  CmcHistoricalItem,
  CmcKeyInfo,
  CmcLatestQuoteItem,
  CmcMapItem,
  CmcQuoteConversion,
  CmcResponse,
  CoinMapData,
  CreditUsage,
  QuoteData,
} from './cmc.types.js';
import { providerHealth as sharedHealth, type ProviderHealth } from './provider-health.js';

export interface CoinMarketCapClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  convert: string;
  fetchFn?: typeof fetch;
  cache?: MemoryCache;
  health?: ProviderHealth;
  /** Espera entre reintentos (inyectable para que los tests no esperen). */
  sleep?: (ms: number) => Promise<void>;
}

type QueryParams = Record<string, string | number | boolean>;

export const COOLDOWN_CACHE_KEY = 'cmc:cooldown';

/** Tamaño máximo de página de /v1/cryptocurrency/map. */
const MAP_PAGE_SIZE = 5000;
/** Cada página del catálogo pesa ~1 MB: se le da más tiempo que al resto. */
const MAP_TIMEOUT_MS = 45_000;
/** quotes/latest admite muchos ids por llamada; 1 crédito cada 100 monedas como máximo. */
const QUOTES_BATCH_SIZE = 100;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Única clase del sistema que habla con CoinMarketCap y conoce la API key.
 *
 * Responsabilidades: autenticación, timeout y reintentos, traducir los errores de CMC a
 * errores propios, respetar una pausa (cooldown) tras un 429 y normalizar las respuestas a
 * DTO independientes de la versión de la API.
 */
export class CoinMarketCapClient {
  private readonly fetchFn: typeof fetch;
  private readonly cache: MemoryCache;
  private readonly health: ProviderHealth;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: CoinMarketCapClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.cache = options.cache ?? sharedCache;
    this.health = options.health ?? sharedHealth;
    this.sleep = options.sleep ?? defaultSleep;
  }

  get isConfigured(): boolean {
    return this.options.apiKey.trim().length > 0;
  }

  /** Catálogo completo de monedas activas, paginado (0 créditos). */
  async getCoinMap(): Promise<CoinMapData[]> {
    const coins: CoinMapData[] = [];
    let start = 1;
    let page: CmcMapItem[];

    do {
      const response = await this.get<CmcMapItem[]>(
        '/v1/cryptocurrency/map',
        { listing_status: 'active', sort: 'cmc_rank', start, limit: MAP_PAGE_SIZE },
        MAP_TIMEOUT_MS,
      );
      page = response.data ?? [];
      for (const item of page) {
        coins.push({
          cmcId: item.id,
          name: item.name,
          symbol: item.symbol,
          slug: item.slug,
          cmcRank: item.rank ?? null,
          isActive: item.is_active !== 0,
        });
      }
      start += MAP_PAGE_SIZE;
    } while (page.length === MAP_PAGE_SIZE);

    return coins;
  }

  /**
   * Cotización actual de varias monedas (v3, por id). Con `skip_invalid=true` una moneda
   * retirada no rompe el lote. Devuelve solo las monedas con precio en la conversión pedida.
   */
  async getLatestQuotes(cmcIds: number[]): Promise<QuoteData[]> {
    const uniqueIds = [...new Set(cmcIds)];
    const quotes: QuoteData[] = [];

    for (let i = 0; i < uniqueIds.length; i += QUOTES_BATCH_SIZE) {
      const batch = uniqueIds.slice(i, i + QUOTES_BATCH_SIZE);
      const response = await this.get<CmcLatestQuoteItem[] | Record<string, CmcLatestQuoteItem>>(
        '/v3/cryptocurrency/quotes/latest',
        { id: batch.join(','), convert: this.options.convert, skip_invalid: true },
      );
      const items = Array.isArray(response.data) ? response.data : Object.values(response.data);
      for (const item of items) {
        const converted = this.extractConversion(item.quote);
        const quote =
          converted &&
          this.toQuoteData(item.id, converted, converted.last_updated ?? item.last_updated);
        if (quote) quotes.push(quote);
      }
    }

    return quotes;
  }

  /**
   * Serie histórica de una moneda. A intervalo de 1 h, 30 días cuestan ~8 créditos.
   */
  async getHistoricalQuotes(
    cmcId: number,
    from: Date,
    to: Date,
    interval = '1h',
  ): Promise<QuoteData[]> {
    const response = await this.get<CmcHistoricalItem | Record<string, CmcHistoricalItem>>(
      '/v3/cryptocurrency/quotes/historical',
      {
        id: cmcId,
        time_start: from.toISOString(),
        time_end: to.toISOString(),
        interval,
        count: 10_000,
        convert: this.options.convert,
      },
    );

    const data = response.data as Partial<CmcHistoricalItem> & Record<string, CmcHistoricalItem>;
    const points = data.quotes ?? data[String(cmcId)]?.quotes ?? [];

    return points.flatMap((point) => {
      const converted = this.extractConversion(point.quote);
      // En el histórico la hora del punto es `timestamp`; `last_updated` es otra cosa.
      const timestamp = converted?.timestamp ?? point.timestamp;
      const quote = converted && this.toQuoteData(cmcId, converted, timestamp);
      return quote ? [quote] : [];
    });
  }

  /** Límites del plan y uso de créditos (0 créditos). */
  async getCreditUsage(): Promise<CreditUsage> {
    const { data } = await this.get<CmcKeyInfo>('/v1/key/info');
    return {
      monthlyLimit: data.plan.credit_limit_monthly,
      usedThisMonth: data.usage.current_month.credits_used,
      leftThisMonth: data.usage.current_month.credits_left,
      usedToday: data.usage.current_day.credits_used,
      rateLimitPerMinute: data.plan.rate_limit_minute,
      resetsAt: data.plan.credit_limit_monthly_reset_timestamp,
    };
  }

  /** Momento hasta el cual no se debe llamar a CMC por un 429 previo. */
  cooldownUntil(): Date | null {
    const until = this.cache.get<string>(COOLDOWN_CACHE_KEY);
    return until ? new Date(until) : null;
  }

  // ── Infraestructura HTTP ──────────────────────────────────────────────

  /**
   * GET autenticado con timeout, reintentos ante fallos transitorios (red, timeout, 5xx)
   * y traducción de errores. Los errores definitivos (4xx) no se reintentan.
   */
  private async get<T>(path: string, params: QueryParams = {}, timeoutMs?: number) {
    if (!this.isConfigured) {
      throw this.fail(new CmcNotConfiguredError('CMC_API_KEY no está configurada en .env'));
    }
    const cooldown = this.cooldownUntil();
    if (cooldown && cooldown.getTime() > Date.now()) {
      throw new CmcRateLimitError(cooldown);
    }

    const url = new URL(path, this.options.baseUrl);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }

    let lastReason = 'desconocido';
    for (let attempt = 0; attempt <= this.options.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(500 * 2 ** (attempt - 1));

      let response: Response;
      try {
        response = await this.fetchFn(url, {
          headers: { 'X-CMC_PRO_API_KEY': this.options.apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs ?? this.options.timeoutMs),
        });
      } catch (error) {
        lastReason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        logger.warn({ path, attempt, reason: lastReason }, 'Fallo de red con CoinMarketCap');
        continue;
      }

      const body = (await response.json().catch(() => null)) as CmcResponse<T> | null;

      if (response.ok && body) {
        this.health.recordSuccess();
        if (body.status?.credit_count !== undefined) {
          logger.debug({ path, credits: body.status.credit_count }, 'Consulta a CoinMarketCap');
        }
        return body;
      }

      if (response.status >= 500 || (response.ok && !body)) {
        lastReason = `HTTP ${response.status}`;
        logger.warn(
          { path, attempt, status: response.status },
          'CoinMarketCap respondió con error',
        );
        continue;
      }

      throw this.fail(this.errorFor(response.status, body?.status, path));
    }

    throw this.fail(new CmcUnavailableError(lastReason));
  }

  /** Traduce un error 4xx de CMC al error propio correspondiente. */
  private errorFor(status: number, cmcStatus: CmcStatus | undefined, path: string) {
    // CMC envía error_code a veces como número y a veces como texto ("1002").
    const cmcCode = Number(cmcStatus?.error_code) || undefined;
    const reason = `${path} → HTTP ${status}${cmcCode ? ` (${cmcCode})` : ''}: ${cmcStatus?.error_message ?? 'sin mensaje'}`;
    logger.warn({ status, cmcCode }, `CoinMarketCap rechazó la consulta: ${reason}`);

    if (status === 429) return this.startCooldown(cmcCode);
    if (status === 401 || status === 402) return new CmcNotConfiguredError(reason);
    if (status === 403) return new CmcPlanRestrictedError(reason);
    return new CmcBadRequestError(reason);
  }

  /**
   * Calcula y guarda la pausa según el límite excedido:
   * 1009 = diario (hasta mañana 00:00 UTC), 1010 = mensual (día 1 del mes siguiente),
   * 1008 / 1011 = por minuto o por IP (60 s).
   */
  private startCooldown(cmcCode: number | undefined): CmcRateLimitError {
    const now = new Date();
    let retryAt: Date;
    if (cmcCode === 1009) {
      retryAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    } else if (cmcCode === 1010) {
      retryAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    } else {
      retryAt = new Date(now.getTime() + 60_000);
    }
    this.cache.set(COOLDOWN_CACHE_KEY, retryAt.toISOString(), retryAt.getTime() - now.getTime());
    return new CmcRateLimitError(retryAt, cmcCode);
  }

  private fail<E extends Parameters<ProviderHealth['recordFailure']>[0]>(error: E): E {
    this.health.recordFailure(error);
    return error;
  }

  /**
   * Obtiene el bloque de precios en la moneda de conversión, sea cual sea el formato:
   * v3 devuelve `quote: [{ symbol: "USD", ... }]` y v2 / historical `quote: { USD: { ... } }`.
   */
  private extractConversion(
    quote: CmcQuoteConversion[] | Record<string, CmcQuoteConversion> | undefined,
  ): CmcQuoteConversion | null {
    if (!quote) return null;
    if (Array.isArray(quote)) {
      return quote.find((entry) => entry.symbol === this.options.convert) ?? null;
    }
    return quote[this.options.convert] ?? null;
  }

  private toQuoteData(
    cmcId: number,
    conversion: CmcQuoteConversion,
    quotedAt: string,
  ): QuoteData | null {
    if (conversion.price === null || conversion.price === undefined) return null;
    return {
      cmcId,
      price: conversion.price,
      percentChange1h: conversion.percent_change_1h ?? null,
      percentChange24h: conversion.percent_change_24h ?? null,
      percentChange7d: conversion.percent_change_7d ?? null,
      volume24h: conversion.volume_24h ?? null,
      marketCap: conversion.market_cap ?? null,
      quotedAt: new Date(quotedAt),
    };
  }
}

type CmcStatus = CmcResponse<unknown>['status'];

/** Cliente compartido configurado con las variables de entorno. */
export const cmcClient = new CoinMarketCapClient(config.cmc);
