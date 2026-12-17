import { EventEmitter } from 'node:events';

/**
 * Eventos de dominio que se publican a los navegadores conectados por Server-Sent Events.
 * Con ellos, un cambio hecho desde un dispositivo se refleja en los demás al instante.
 */
export interface DomainEvents {
  /** La tarea programada guardó nuevas cotizaciones. */
  'quotes.updated': { at: string; coins: number; inserted: number };
  /** Se agregó o quitó una moneda de la lista. */
  'watchlist.changed': { action: 'added' | 'removed'; cmcId: number };
  /** Se precargó el historial de una moneda. */
  'history.updated': { cmcId: number; inserted: number };
  /** Cambió el estado del proveedor (error o recuperación). */
  'provider.status': { ok: boolean; code?: string; message?: string };
}

export type DomainEventName = keyof DomainEvents;

class DomainEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // Cada navegador conectado por SSE es un oyente.
    this.emitter.setMaxListeners(0);
  }

  emit<K extends DomainEventName>(name: K, payload: DomainEvents[K]): void {
    this.emitter.emit(name, payload);
    this.emitter.emit('*', name, payload);
  }

  /** Se suscribe a todos los eventos. Devuelve la función para cancelar la suscripción. */
  onAny(listener: <K extends DomainEventName>(name: K, payload: DomainEvents[K]) => void) {
    this.emitter.on('*', listener);
    return () => this.emitter.off('*', listener);
  }

  listenerCount(): number {
    return this.emitter.listenerCount('*');
  }
}

export const events = new DomainEventBus();
