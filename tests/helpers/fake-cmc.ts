/**
 * Utilidades para simular CoinMarketCap en los tests sin gastar créditos.
 */

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function cmcError(status: number, errorCode: number | string, message: string): Response {
  return jsonResponse(
    {
      status: {
        timestamp: new Date().toISOString(),
        error_code: errorCode,
        error_message: message,
      },
      data: null,
    },
    status,
  );
}

export function cmcOk<T>(data: T, creditCount = 1): Response {
  return jsonResponse({
    status: {
      timestamp: new Date().toISOString(),
      error_code: 0,
      error_message: null,
      credit_count: creditCount,
    },
    data,
  });
}

/** Elemento de quotes/latest v3 con el formato real (quote como arreglo). */
export function latestQuoteItem(
  cmcId: number,
  price: number,
  lastUpdated = '2026-12-17T12:00:00.000Z',
) {
  return {
    id: cmcId,
    name: `Coin ${cmcId}`,
    symbol: `C${cmcId}`,
    slug: `coin-${cmcId}`,
    cmc_rank: cmcId,
    last_updated: lastUpdated,
    quote: [
      {
        symbol: 'USD',
        price,
        volume_24h: 1_000_000,
        percent_change_1h: 0.5,
        percent_change_24h: -1.25,
        percent_change_7d: 3.75,
        market_cap: 50_000_000,
        last_updated: lastUpdated,
      },
    ],
  };
}

type Handler = (url: URL) => Response | Promise<Response>;

/**
 * Crea un `fetch` falso que enruta por ruta de la URL y registra las llamadas.
 */
export function createFakeFetch(routes: Record<string, Handler | Handler[]>) {
  const calls: URL[] = [];
  const counters = new Map<string, number>();

  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    calls.push(url);
    const handler = routes[url.pathname];
    if (!handler) throw new Error(`Ruta no simulada: ${url.pathname}`);
    if (Array.isArray(handler)) {
      const index = counters.get(url.pathname) ?? 0;
      counters.set(url.pathname, index + 1);
      const next = handler[Math.min(index, handler.length - 1)];
      return next!(url);
    }
    return handler(url);
  }) as typeof fetch;

  return { fetchFn, calls };
}
