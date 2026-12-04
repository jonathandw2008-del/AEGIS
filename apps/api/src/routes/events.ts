import type { FastifyInstance } from 'fastify';
import { audienceMatches, type Bus } from '../lib/bus';

/**
 * Server-Sent Events: one long-lived stream per signed-in client. Messages are filtered per operator
 * (coordinators only receive changes in their zones). Clients react by pulling changes.
 */
export function registerEventRoutes(app: FastifyInstance, { bus }: { bus: Bus }) {
  app.get('/events/stream', async (req, reply) => {
    const actor = req.actor!;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(req.headers.origin ? { 'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin' } : {}),
    });
    const send = (data: unknown, event?: string) => res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
    send({ type: 'hello', operatorId: actor.id }, 'hello');
    const off = bus.subscribe((m) => { if (audienceMatches(m, actor)) send(m.event); });
    const ping = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
    req.raw.on('close', () => { clearInterval(ping); off(); });
  });
}
