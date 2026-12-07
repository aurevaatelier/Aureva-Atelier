'use client';

import { useCallback, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { PasswordInput } from '@/components/ui/password-input';
import { adminFetch, adoptSession, needsReauth } from '@/lib/admin-session';
import { errorText } from './auth-shell';

/**
 * Sensitive operations need a password and a fresh authenticator code entered within the last few
 * minutes. `guard(fn)` runs `fn`; when the server answers REAUTH_REQUIRED it asks for both, refreshes
 * the session, and runs `fn` again.
 */
export function useReauth() {
  const [open, setOpen] = useState(false);
  const resolver = useRef<{ ok: () => void; cancel: () => void }>(undefined);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const ask = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        resolver.current = { ok: resolve, cancel: () => reject(new Error('Cancelled')) };
        setOpen(true);
      }),
    [],
  );

  const guard = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (e) {
        if (!needsReauth(e)) throw e;
        await ask();
        return fn();
      }
    },
    [ask],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await adminFetch<Parameters<typeof adoptSession>[0]>('/admin-auth/reauth', { method: 'POST', body: JSON.stringify({ password, code }) });
      adoptSession(res);
      setOpen(false);
      setPassword('');
      setCode('');
      resolver.current?.ok();
    } catch (err) {
      setError(errorText(err, 'Your password or code is not correct.'));
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <Modal
      open={open}
      onClose={() => {
        setOpen(false);
        resolver.current?.cancel();
      }}
      title="Confirm it's you"
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-cocoa-400 text-sm">This change is sensitive. Enter your password and a fresh code from your authenticator app (wait for the next code if you just used one).</p>
        <PasswordInput label="Password" name="reauth-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Input label="Authenticator code" name="reauth-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} error={error} required />
        <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6 || !password}>Confirm</Button>
      </form>
    </Modal>
  );
  return { guard, dialog };
}
