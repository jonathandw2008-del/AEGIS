/**
 * Server-Sent Events client (server mode). Uses fetch streaming so the access token travels in the
 * Authorization header (EventSource cannot set headers). Reconnects with backoff; while disconnected the
 * app falls back to pulling every 30 s.
 */
import type { ServerEvent } from '@aegis/core/contracts/sync';
import { API_CONFIG } from './api';
import { getAccessToken } from './authClient';

export function connectRealtime(onEvent: (e: ServerEvent) => void, onState: (connected: boolean) => void): () => void {
  let stopped = false;
  let ctrl: AbortController | null = null;
  let attempt = 0;

  const run = async () => {
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const token = await getAccessToken();
        if (!token) throw new Error('no token');
        const res = await fetch(`${API_CONFIG.baseUrl}/events/stream`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        attempt = 0;
        onState(true);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
            if (!data) continue;
            try {
              const ev = JSON.parse(data) as { type: string };
              if (ev.type !== 'hello') onEvent(ev as ServerEvent);
            } catch { /* ignore malformed frame */ }
          }
        }
      } catch {
        /* fall through to reconnect */
      }
      onState(false);
      if (stopped) break;
      attempt++;
      await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5))));
    }
  };
  void run();
  return () => { stopped = true; ctrl?.abort(); };
}
