/**
 * Realtime fan-out. Every API instance publishes to one Redis channel and filters per connected client
 * (role, zones, operator) before writing to its Server-Sent Events stream. Without Redis (tests, single
 * instance) an in-process emitter is used.
 */
import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { ServerEvent } from '@aegis/core/contracts/sync';

export interface BusMessage {
  /** Regions the change concerns; null = network-wide. Coordinators only receive messages for their zones. */
  regions: string[] | null;
  audience: 'all' | 'admins' | { operatorId: string };
  event: ServerEvent;
}

export interface Bus {
  publish(m: BusMessage): Promise<void>;
  subscribe(fn: (m: BusMessage) => void): () => void;
  close(): Promise<void>;
}

const CHANNEL = 'aegis:events';

export function createBus(redisUrl: string | null): Bus {
  const local = new EventEmitter();
  local.setMaxListeners(0);
  if (!redisUrl) {
    return {
      publish: async (m) => { local.emit('m', m); },
      subscribe: (fn) => { local.on('m', fn); return () => local.off('m', fn); },
      close: async () => undefined,
    };
  }
  const pub = new Redis(redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
  const sub = new Redis(redisUrl, { lazyConnect: false });
  void sub.subscribe(CHANNEL);
  sub.on('message', (_ch, raw) => {
    try { local.emit('m', JSON.parse(raw) as BusMessage); } catch { /* ignore malformed */ }
  });
  pub.on('error', () => undefined);
  sub.on('error', () => undefined);
  return {
    publish: async (m) => { await pub.publish(CHANNEL, JSON.stringify(m)).catch(() => local.emit('m', m)); },
    subscribe: (fn) => { local.on('m', fn); return () => local.off('m', fn); },
    close: async () => { sub.disconnect(); pub.disconnect(); },
  };
}

/** Whether a connected operator should receive a message. */
export function audienceMatches(m: BusMessage, op: { id: string; roleId: string; zones: string[] }): boolean {
  if (typeof m.audience === 'object') return m.audience.operatorId === op.id;
  if (m.audience === 'admins' && op.roleId !== 'admin') return false;
  if (op.roleId !== 'coordinator' || !m.regions) return true;
  return m.regions.some((r) => op.zones.includes(r));
}
