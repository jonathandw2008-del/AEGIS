import { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { SERVER_MODE } from '@/services/api';
import { currentUser } from '@/services/authClient';
import { connectRealtime } from '@/services/realtime';

/**
 * Server mode only: keeps the signed-in session live — verifies the OIDC token, pulls the visible world,
 * listens for realtime changes (falls back to 30 s polling) and refreshes when the tab regains focus.
 */
export function useServerSession() {
  const session = useAppStore((s) => s.session);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!SERVER_MODE || !session) return;
    let off = () => undefined as void;
    let cancelled = false;
    void currentUser().then((u) => {
      if (cancelled) return;
      if (!u || u.expired) { useAppStore.setState({ session: null }); return; }
      void useAppStore.getState().runSync();
      off = connectRealtime((ev) => useAppStore.getState().ingestServerEvent(ev), setConnected);
    });
    const onFocus = () => { if (document.visibilityState === 'visible') void useAppStore.getState().pullNow(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { cancelled = true; off(); document.removeEventListener('visibilitychange', onFocus); };
  }, [session?.operatorId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!SERVER_MODE || !session || connected) return;
    const t = setInterval(() => void useAppStore.getState().pullNow(), 30_000);
    return () => clearInterval(t);
  }, [connected, session]);
  return connected;
}
