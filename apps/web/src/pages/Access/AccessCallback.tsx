import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo } from '@/components/common';
import { completeSignIn } from '@/services/authClient';
import { apiFetch } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import { toast } from '@/store/useToastStore';
import { ROLES, canOpenRoute } from '@/auth/roles';
import type { MeResponse } from '@aegis/core/contracts/sync';

/** OIDC redirect target: completes sign-in, loads the operator from the API and opens their portal. */
export default function AccessCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    void (async () => {
      try {
        const { next } = await completeSignIn();
        const me = await apiFetch<MeResponse>('/me');
        await useAppStore.getState().startServerSession(me);
        const key = next.replace(/^\/dashboard\/?/, '').split(/[?/]/)[0];
        toast.success(`Welcome, ${me.operator.name.split(' ')[0]}`, `${ROLES[me.operator.roleId].portal} portal · permissions enforced by the AEGIS server.`);
        navigate(next.startsWith('/dashboard') && canOpenRoute(me.operator.roleId, key) ? next : '/dashboard', { replace: true });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Sign-in failed.');
      }
    })();
  }, [navigate]);
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-6 text-center">
      <div>
        <div className="mb-6 flex justify-center"><Logo /></div>
        {error ? (
          <>
            <p role="alert" className="text-sm text-critical">{error}</p>
            <Link to="/access" className="mt-4 inline-block text-sm text-brand hover:text-brand-bright">Back to sign-in</Link>
          </>
        ) : <p className="text-sm text-fg-muted">Completing secure sign-in…</p>}
      </div>
    </div>
  );
}
