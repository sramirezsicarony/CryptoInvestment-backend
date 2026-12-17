import { AppError } from '../../errors/app-error.js';

/**
 * Errores de CoinMarketCap traducidos a errores de la API propia.
 * Los mensajes están pensados para mostrarse tal cual al usuario final.
 */
export class CmcRateLimitError extends AppError {
  constructor(
    public readonly retryAt: Date,
    public readonly cmcErrorCode?: number,
  ) {
    super(
      'PROVIDER_RATE_LIMIT',
      'Se alcanzó el límite de consultas a CoinMarketCap. Se mostrarán los últimos datos guardados.',
      503,
      { retryAt: retryAt.toISOString(), cmcErrorCode },
    );
  }
}

export class CmcUnavailableError extends AppError {
  constructor(reason: string) {
    super(
      'PROVIDER_UNAVAILABLE',
      'El proveedor de datos (CoinMarketCap) no responde. Se mostrarán los últimos datos guardados.',
      503,
      { reason },
    );
  }
}

export class CmcNotConfiguredError extends AppError {
  constructor(reason = 'La clave de la API no está configurada o no es válida') {
    super(
      'PROVIDER_NOT_CONFIGURED',
      'El servicio de datos no está configurado correctamente. Contacta al administrador.',
      503,
      { reason },
    );
  }
}

export class CmcPlanRestrictedError extends AppError {
  constructor(reason: string) {
    super(
      'PROVIDER_PLAN_RESTRICTED',
      'Esta consulta no está disponible en el plan gratuito de CoinMarketCap.',
      503,
      { reason },
    );
  }
}

export class CmcBadRequestError extends AppError {
  constructor(reason: string) {
    super('PROVIDER_BAD_REQUEST', 'CoinMarketCap rechazó la consulta.', 502, { reason });
  }
}
