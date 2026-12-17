/**
 * Tipos de las respuestas de CoinMarketCap (solo los campos que usa el sistema)
 * y los DTO internos a los que se normalizan.
 */

export interface CmcStatus {
  timestamp: string;
  error_code: number | string;
  error_message: string | null;
  credit_count?: number;
}

export interface CmcResponse<T> {
  status: CmcStatus;
  data: T;
}

/** Elemento de /v1/cryptocurrency/map */
export interface CmcMapItem {
  id: number;
  name: string;
  symbol: string;
  slug: string;
  rank: number | null;
  is_active: number;
}

/** Conversión dentro de una cotización (v3: arreglo de conversiones). */
export interface CmcQuoteConversion {
  symbol: string;
  price: number | null;
  volume_24h: number | null;
  percent_change_1h: number | null;
  percent_change_24h: number | null;
  percent_change_7d: number | null;
  market_cap: number | null;
  last_updated?: string;
  /** Solo en quotes/historical: momento del punto. */
  timestamp?: string;
}

/** Elemento de /v3/cryptocurrency/quotes/latest */
export interface CmcLatestQuoteItem {
  id: number;
  name: string;
  symbol: string;
  slug: string;
  cmc_rank: number | null;
  last_updated: string;
  quote: CmcQuoteConversion[];
}

/** Punto de /v3/cryptocurrency/quotes/historical */
export interface CmcHistoricalPoint {
  timestamp: string;
  quote: CmcQuoteConversion[];
}

export interface CmcHistoricalItem {
  id: number;
  name: string;
  symbol: string;
  quotes: CmcHistoricalPoint[];
}

/** /v1/key/info */
export interface CmcKeyInfo {
  plan: {
    credit_limit_monthly: number;
    credit_limit_monthly_reset: string;
    credit_limit_monthly_reset_timestamp: string;
    rate_limit_minute: number;
  };
  usage: {
    current_minute: { requests_made: number; requests_left: number };
    current_day: { credits_used: number; credits_left?: number };
    current_month: { credits_used: number; credits_left: number };
  };
}

// ── DTO internos (independientes de la versión de la API) ──

export interface CoinMapData {
  cmcId: number;
  name: string;
  symbol: string;
  slug: string;
  cmcRank: number | null;
  isActive: boolean;
}

export interface QuoteData {
  cmcId: number;
  price: number;
  percentChange1h: number | null;
  percentChange24h: number | null;
  percentChange7d: number | null;
  volume24h: number | null;
  marketCap: number | null;
  /** Momento del dato según CoinMarketCap (UTC). */
  quotedAt: Date;
}

export interface CreditUsage {
  monthlyLimit: number;
  usedThisMonth: number;
  leftThisMonth: number;
  usedToday: number;
  rateLimitPerMinute: number;
  resetsAt: string;
}
