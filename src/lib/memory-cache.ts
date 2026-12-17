/**
 * Caché en memoria con expiración por clave.
 *
 * Se usa para lo que no necesita sobrevivir a un reinicio: la pausa (cooldown) tras un 429 de
 * CoinMarketCap, el resultado de /v1/key/info y respuestas de lectura muy frecuentes.
 * El historial y la lista NO viven aquí: están en MySQL.
 */
export class MemoryCache {
  private readonly entries = new Map<string, { value: unknown; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  /** Devuelve el valor en caché o lo calcula, lo guarda y lo devuelve. */
  async remember<T>(key: string, ttlMs: number, factory: () => Promise<T>): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const value = await factory();
    this.set(key, value, ttlMs);
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** Instancia compartida por todo el proceso. */
export const cache = new MemoryCache();
