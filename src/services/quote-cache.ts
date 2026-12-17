import { cache } from '../lib/memory-cache.js';

const KEY = 'quotes:current';
/** Muchos navegadores consultando a la vez comparten la misma lectura durante 5 s. */
const TTL_MS = 5_000;

/**
 * Caché corta de la respuesta de /api/quotes. Se invalida cuando cambia algo que la afecta
 * (nueva instantánea o cambio en la lista), así nunca muestra datos viejos.
 */
export const quoteCache = {
  remember<T>(factory: () => Promise<T>): Promise<T> {
    return cache.remember(KEY, TTL_MS, factory);
  },
  invalidate(): void {
    cache.delete(KEY);
  },
};
