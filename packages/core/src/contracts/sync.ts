/** Wire contract between the browser and the AEGIS API for commands and offline sync. */
import type { EntityChange } from '../engine/entities';
import type { Operator } from '../auth/roles';

export interface PushEvent {
  /** Idempotency key: the queued SyncEvent's UUID. Replays return the stored result. */
  id: string;
  command: { name: string; input: unknown };
  ids?: string[];
  keys: { key: string; baseVersion: number }[];
  createdAt: string;
  offline: boolean;
  /** Operator chose "keep my change" for a conflict: skip the version check (audited). */
  force?: boolean;
}
export interface PushRequest { deviceId: string; events: PushEvent[] }

export type PushResult =
  | { id: string; ok: true; versions: Record<string, number> }
  | { id: string; ok: false; conflict: { key: string; value: unknown; by: string; at: string; version: number } }
  | { id: string; ok: false; error: string; denied?: boolean };
export interface PushResponse { results: PushResult[]; cursor: string }

export interface PullResponse {
  /** Pass back as ?since= on the next pull. */
  cursor: string;
  /** Hash of the caller's role + zones. When it changes the client must do a full resync. */
  scope: string;
  /** true when `changes` is the complete visible world (since=0 or scope changed). */
  full: boolean;
  changes: EntityChange[];
  /** Current version of every sync key in the visible world (sent on full pulls). */
  versions?: Record<string, number>;
}

/** Server operator profile (never includes credentials). */
/** Operator as exposed by the API (credentials are never part of an operator record). */
export type PublicOperator = Operator;

export interface MeResponse {
  operator: PublicOperator;
  mode: 'demo' | 'production';
}

/** Realtime notification pushed over Server-Sent Events. */
export interface ServerEvent {
  type: 'world.changed' | 'world.reset' | 'activity' | 'alert' | 'model.updated' | 'operator.changed';
  cursor?: string;
  actorId?: string | null;
  event?: { kind: string; title: string; detail: string; link?: string; tone?: string };
}
