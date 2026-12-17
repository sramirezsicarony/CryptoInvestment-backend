import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { events } from '../../src/lib/events.js';

describe('GET /api/stream (Server-Sent Events)', () => {
  const server = createApp().listen(0);
  let baseUrl: string;

  beforeAll(() => {
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('envía el evento de conexión y luego los eventos de dominio', async () => {
    const controller = new AbortController();
    const response = await fetch(`${baseUrl}/api/stream`, { signal: controller.signal });

    expect(response.headers.get('content-type')).toContain('text/event-stream');

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';

    const readUntil = async (text: string) => {
      while (!received.includes(text)) {
        const { value, done } = await reader.read();
        if (done) break;
        received += decoder.decode(value);
      }
    };

    await readUntil('event: connected');
    events.emit('watchlist.changed', { action: 'added', cmcId: 1 });
    await readUntil('event: watchlist.changed');

    expect(received).toContain('data: {"action":"added","cmcId":1}');
    controller.abort();
  });
});
