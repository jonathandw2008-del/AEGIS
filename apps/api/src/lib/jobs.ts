/** Producer side of the BullMQ job queue (the worker app consumes it). */
import { Queue } from 'bullmq';

export const QUEUE = 'aegis';

export interface Jobs {
  /** Debounced model recompute (collapses bursts of commands into one run). */
  recompute(trigger: string): Promise<void>;
  close(): Promise<void>;
}

export function createJobs(redisUrl: string | null): Jobs {
  if (!redisUrl) return { recompute: async () => undefined, close: async () => undefined };
  const url = new URL(redisUrl);
  const queue = new Queue(QUEUE, { connection: { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, maxRetriesPerRequest: null } });
  queue.on('error', () => undefined);
  return {
    recompute: async (trigger) => {
      await queue.add('recompute-model', { trigger }, { deduplication: { id: 'recompute-model', ttl: 3000 }, delay: 1500, removeOnComplete: 100, removeOnFail: 100 })
        .catch(() => undefined);
    },
    close: () => queue.close(),
  };
}
