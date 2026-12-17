import type { Cryptocurrency, PriceSnapshot } from '../generated/prisma/client.js';

/** Decimal de Prisma (o null) → number (o null) para la respuesta JSON. */
export function decimalToNumber(value: { toNumber(): number } | null | undefined): number | null {
  return value === null || value === undefined ? null : value.toNumber();
}

/**
 * URL del logo de 64×64 px. CoinMarketCap la publica con un patrón fijo por id
 * (verificado con /v2/cryptocurrency/info), así que no hace falta gastar un crédito en pedirla.
 */
export function logoUrl(cmcId: number): string {
  return `https://s2.coinmarketcap.com/static/img/coins/64x64/${cmcId}.png`;
}

export interface CoinDto {
  cmcId: number;
  name: string;
  symbol: string;
  slug: string;
  rank: number | null;
  logoUrl: string;
}

export function toCoinDto(coin: Cryptocurrency): CoinDto {
  return {
    cmcId: coin.cmcId,
    name: coin.name,
    symbol: coin.symbol,
    slug: coin.slug,
    rank: coin.cmcRank,
    logoUrl: logoUrl(coin.cmcId),
  };
}

export interface QuoteDto {
  price: number;
  percentChange1h: number | null;
  percentChange24h: number | null;
  percentChange7d: number | null;
  volume24h: number | null;
  marketCap: number | null;
  /** Momento del dato según CoinMarketCap (ISO 8601, UTC). */
  quotedAt: string;
}

export function toQuoteDto(snapshot: PriceSnapshot): QuoteDto {
  return {
    price: snapshot.priceUsd.toNumber(),
    percentChange1h: decimalToNumber(snapshot.percentChange1h),
    percentChange24h: decimalToNumber(snapshot.percentChange24h),
    percentChange7d: decimalToNumber(snapshot.percentChange7d),
    volume24h: decimalToNumber(snapshot.volume24h),
    marketCap: decimalToNumber(snapshot.marketCap),
    quotedAt: snapshot.quotedAt.toISOString(),
  };
}
