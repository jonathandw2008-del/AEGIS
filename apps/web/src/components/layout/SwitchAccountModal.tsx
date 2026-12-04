import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { Modal, Button, Field, TextInput } from '@/components/common';
import { ROLES, type RoleId } from '@/auth/roles';
import { API_CONFIG, ApiError, SERVER_MODE, apiFetch } from '@/services/api';
import { adoptSwitchedSession, getAccessToken, type SwitchTokens } from '@/services/authClient';
import { verifyDemoPassword } from '@/auth/demoHash';
import { useAppStore } from '@/store/useAppStore';
import type { MeResponse } from '@aegis/core/contracts/sync';

export interface SwitchAccount { id: string; name: string; email: string; roleId: RoleId; zones: readonly string[] }

/**
 * Password confirmation for "Switch demo account". Server mode: the API checks the password with the identity provider
 * and returns the new session only on success. Browser-only demo mode has no server, so it verifies the bundled salted
 * PBKDF2 hash, exactly like the access page. A wrong password or Cancel leaves the current session untouched.
 */
export function SwitchAccountModal({ account, onClose, onSwitched }: { account: SwitchAccount; onClose: () => void; onSwitched: () => void }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (!password) return setError('Enter the password for this account.');
    setBusy(true);
    setError('');
    try {
      if (SERVER_MODE) {
        // Plain fetch (not apiFetch): a 401 here means "wrong password", not "session expired".
        const token = await getAccessToken();
        const res = await fetch(`${API_CONFIG.baseUrl}/auth/switch`, {
          method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ email: account.email, password }),
        });
        const body = (await res.json().catch(() => null)) as { error?: string; tokens?: SwitchTokens } | null;
        if (!res.ok || !body?.tokens) throw new ApiError(res.status, body?.error ?? 'Account switch failed. Your current session is unchanged.');
        await adoptSwitchedSession(body.tokens);
        const me = await apiFetch<MeResponse>('/me');
        await useAppStore.getState().startServerSession(me);
      } else {
        if (!(await verifyDemoPassword(account.email, password))) throw new Error('Incorrect password. Your current session is unchanged.');
        const res = useAppStore.getState().login(account.id, { switched: true });
        if (!res.ok) throw new Error(res.error);
      }
      setPassword('');
      onSwitched();
    } catch (err) {
      setPassword('');
      setError(err instanceof Error ? err.message : 'Account switch failed.');
    } finally {
      setBusy(false);
    }
  };

  const role = ROLES[account.roleId];
  return (
    <Modal open onClose={busy ? () => undefined : onClose} size="sm" title="Switch account" description="Enter this account's password to continue."
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy} data-testid="switch-cancel">Cancel</Button>
        <Button onClick={() => void submit()} loading={busy} data-testid="switch-continue">Continue</Button>
      </>}>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" data-testid="switch-modal">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-md border border-line bg-surface px-3 py-2.5 text-[12px]">
          <dt className="text-fg-subtle">Name</dt><dd className="font-semibold text-fg" data-testid="switch-name">{account.name}</dd>
          <dt className="text-fg-subtle">Email</dt><dd className="mono text-fg" data-testid="switch-email">{account.email}</dd>
          <dt className="text-fg-subtle">Role</dt><dd className="text-fg" data-testid="switch-role">{role.label}{account.zones.length ? ` · ${account.zones.join(', ')}` : ` · ${role.portal}`}</dd>
        </dl>
        <Field label="Password" htmlFor="switch-password" error={error || undefined}>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <TextInput id="switch-password" type={show ? 'text' : 'password'} autoComplete="current-password" autoFocus value={password} invalid={!!error}
              onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }} className="h-11 pl-9 pr-10" placeholder="••••••••" />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} data-testid="switch-toggle"
              className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-fg-subtle hover:text-fg">
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>
        <p className="text-[10px] text-fg-subtle">{SERVER_MODE ? 'Verified by the AEGIS server through the identity provider. The switch is recorded in the audit log.' : 'Browser demo mode: checked against the bundled salted hash (no server). The switch is recorded in the local audit log.'}</p>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
