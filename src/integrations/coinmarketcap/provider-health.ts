import type { AppError } from '../../errors/app-error.js';

/**
 * Estado de la conexión con CoinMarketCap, visible en /api/status y /api/quotes.
 *
 * El navegador nunca llama a CMC: lee de nuestra base de datos. Por eso, cuando la tarea
 * programada falla, este registro es la forma de avisarle al usuario (F7) que los datos
 * que ve pueden estar desactualizados y por qué.
 */
export interface ProviderError {
  code: string;
  message: string;
  at: string;
  retryAt?: string;
}

export interface ProviderHealthState {
  lastSuccessAt: string | null;
  lastError: ProviderError | null;
}

export class ProviderHealth {
  private state: ProviderHealthState = { lastSuccessAt: null, lastError: null };

  recordSuccess(at = new Date()): void {
    this.state = { lastSuccessAt: at.toISOString(), lastError: null };
  }

  recordFailure(error: AppError, at = new Date()): void {
    const details = error.details as { retryAt?: string } | undefined;
    this.state = {
      ...this.state,
      lastError: {
        code: error.code,
        message: error.message,
        at: at.toISOString(),
        retryAt: details?.retryAt,
      },
    };
  }

  snapshot(): ProviderHealthState {
    return { ...this.state };
  }

  reset(): void {
    this.state = { lastSuccessAt: null, lastError: null };
  }
}

export const providerHealth = new ProviderHealth();
