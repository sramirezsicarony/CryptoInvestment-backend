import type { Request, Response } from 'express';
import { events, type DomainEventName, type DomainEvents } from '../lib/events.js';
import { logger } from '../lib/logger.js';

/** Comentario periódico para que proxies y navegadores no cierren la conexión inactiva. */
const HEARTBEAT_MS = 25_000;

/**
 * GET /api/stream — Server-Sent Events.
 *
 * Empuja a cada navegador los cambios en cuanto ocurren: nuevas cotizaciones (tarea
 * programada), altas y bajas en la lista hechas desde otro dispositivo, historial precargado
 * y errores del proveedor. El navegador reacciona pidiendo de nuevo los datos a la API.
 *
 * Es una mejora sobre el polling, no un reemplazo: si la conexión SSE se cae, la SPA sigue
 * actualizándose con su intervalo configurado.
 */
export function streamEvents(req: Request, res: Response): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Evita que Nginx guarde la respuesta en búfer y retrase los eventos.
    'X-Accel-Buffering': 'no',
  });

  const send = (name: string, payload: unknown): void => {
    res.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  // Si se pierde la conexión, el navegador reintenta a los 5 s.
  res.write('retry: 5000\n\n');
  send('connected', { at: new Date().toISOString() });

  const unsubscribe = events.onAny(<K extends DomainEventName>(name: K, payload: DomainEvents[K]) =>
    send(name, payload),
  );
  const heartbeat = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), HEARTBEAT_MS);

  logger.debug({ clients: events.listenerCount() }, 'Cliente SSE conectado');

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    logger.debug({ clients: events.listenerCount() }, 'Cliente SSE desconectado');
  });
}
