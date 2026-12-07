'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { RecoveryCodes } from '@/components/admin/auth/enroll-2fa';
import { useReauth } from '@/components/admin/auth/use-reauth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { PasswordInput } from '@/components/ui/password-input';
import { useToast } from '@/components/ui/toast';
import { adminFetch } from '@/lib/admin-session';
import { ApiRequestError } from '@/lib/api';

interface Session {
  id: string;
  current: boolean;
  ip: string | null;
  userAgent: string | null;
  lastUsedAt: string | null;
  signedInAt: string;
  expiresAt: string;
}
const message = (e: unknown) => (e instanceof ApiRequestError ? e.message : e instanceof Error ? e.message : 'Something went wrong');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

export function SecurityPage() {
  return <AdminShell title="My security">{() => <Security />}</AdminShell>;
}

function Security() {
  const toast = useToast();
  const { guard, dialog } = useReauth();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [codesLeft, setCodesLeft] = useState<number>();
  const [codes, setCodes] = useState<string[]>();
  const [panel, setPanel] = useState<'codes' | 'replace' | undefined>();

  const load = useCallback(async () => {
    const [s, me] = await Promise.all([adminFetch<Session[]>('/admin-auth/sessions'), adminFetch<{ recoveryCodesLeft: number }>('/admin-auth/me')]);
    setSessions(s);
    setCodesLeft(me.recoveryCodesLeft);
  }, []);
  useEffect(() => {
    load().catch((e) => toast.error('Could not load security settings', message(e)));
  }, [load, toast]);

  return (
    <div className="max-w-3xl space-y-12">
      {dialog}
      <section aria-labelledby="pw-h">
        <h2 id="pw-h" className="text-2xl">Password</h2>
        <PasswordForm guard={guard} onDone={() => { toast.success('Password changed', 'Your other sessions were signed out.'); void load(); }} />
      </section>

      <section aria-labelledby="2fa-h">
        <h2 id="2fa-h" className="text-2xl">Two-factor authentication</h2>
        <p className="text-cocoa-400 mt-2 text-sm">Required for every administrator. You have <strong>{codesLeft ?? '…'}</strong> unused recovery codes.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button variant="secondary" size="sm" onClick={() => setPanel('codes')}>Regenerate recovery codes</Button>
          <Button variant="secondary" size="sm" onClick={() => setPanel('replace')}>Replace authenticator app</Button>
        </div>
      </section>

      <section aria-labelledby="sess-h">
        <h2 id="sess-h" className="text-2xl">Active sessions</h2>
        <ul className="mt-4 space-y-3">
          {sessions.map((s) => (
            <li key={s.id} className="border-cocoa-100 flex flex-wrap items-center justify-between gap-3 border p-4 text-sm">
              <div>
                <p>{s.userAgent ?? 'Unknown device'} {s.current && <span className="text-champagne-600 ml-2 text-xs">This session</span>}</p>
                <p className="text-cocoa-300 text-xs">{s.ip ?? 'unknown IP'} · signed in {when(s.signedInAt)} · last used {when(s.lastUsedAt)} · ends {when(s.expiresAt)}</p>
              </div>
              {!s.current && (
                <Button size="sm" variant="ghost" onClick={async () => { await adminFetch(`/admin-auth/sessions/${s.id}`, { method: 'DELETE' }); toast.success('Session signed out'); void load(); }}>Sign out</Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <ReauthPanel
        open={panel !== undefined}
        mode={panel ?? 'codes'}
        onClose={() => setPanel(undefined)}
        onCodes={(c) => { setPanel(undefined); setCodes(c); void load(); }}
      />
      <Modal open={!!codes} onClose={() => setCodes(undefined)} title="Your new recovery codes">
        {codes && <RecoveryCodes codes={codes} label="Done" onAcknowledge={() => setCodes(undefined)} />}
      </Modal>
    </div>
  );
}

function PasswordForm({ guard, onDone }: { guard: <T>(fn: () => Promise<T>) => Promise<T>; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await guard(() => adminFetch('/admin-auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) }));
      setCurrent('');
      setNext('');
      onDone();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-4 max-w-sm space-y-4">
      <PasswordInput label="Current password" name="current-password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      <PasswordInput label="New password" name="new-password" autoComplete="new-password" meter value={next} onChange={(e) => setNext(e.target.value)} hint="12+ characters with upper and lower case, a number and a symbol." error={error} required />
      <Button type="submit" loading={busy}>Change password</Button>
    </form>
  );
}

/** Regenerating codes / replacing the authenticator both start with password + current code. */
function ReauthPanel({ open, mode, onClose, onCodes }: { open: boolean; mode: 'codes' | 'replace'; onClose: () => void; onCodes: (c: string[]) => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [qr, setQr] = useState<{ qrDataUrl: string; manualKey: string }>();
  const [newCode, setNewCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const reset = () => { setPassword(''); setCode(''); setQr(undefined); setNewCode(''); setError(undefined); setUseRecovery(false); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const proof = { password, ...(useRecovery ? { recoveryCode: code } : { code }) };
    try {
      if (mode === 'codes') {
        const res = await adminFetch<{ recoveryCodes: string[] }>('/admin-auth/recovery-codes', { method: 'POST', body: JSON.stringify(proof) });
        reset();
        onCodes(res.recoveryCodes);
      } else if (!qr) {
        setQr(await adminFetch('/admin-auth/2fa/replace/start', { method: 'POST', body: JSON.stringify(proof) }));
      } else {
        const res = await adminFetch<{ recoveryCodes: string[] }>('/admin-auth/2fa/replace/confirm', { method: 'POST', body: JSON.stringify({ code: newCode }) });
        reset();
        onCodes(res.recoveryCodes);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title={mode === 'codes' ? 'Regenerate recovery codes' : 'Replace authenticator app'}>
      <form onSubmit={submit} className="space-y-4">
        {!qr ? (
          <>
            <p className="text-cocoa-400 text-sm">{mode === 'codes' ? 'Your old codes stop working the moment new ones are created.' : 'Confirm it is you, then scan a new QR code. The old authenticator stops working and your other sessions are signed out.'}</p>
            <PasswordInput label="Password" name="proof-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <Input label={useRecovery ? 'Recovery code' : 'Authenticator code'} name="proof-code" inputMode={useRecovery ? 'text' : 'numeric'} maxLength={useRecovery ? 24 : 6} value={code} onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, ''))} error={error} required />
            <button type="button" className="text-xs underline" onClick={() => { setUseRecovery(!useRecovery); setCode(''); }}>{useRecovery ? 'Use authenticator code' : 'Lost your phone? Use a recovery code'}</button>
          </>
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL */}
            <img src={qr.qrDataUrl} alt="QR code for your new authenticator" width={200} height={200} className="mx-auto border bg-white p-2" />
            <p className="break-all text-center font-mono text-xs">{qr.manualKey}</p>
            <Input label="Code from the new app" name="new-code" inputMode="numeric" maxLength={6} value={newCode} onChange={(e) => setNewCode(e.target.value.replace(/\D/g, ''))} error={error} required />
          </>
        )}
        <Button type="submit" className="w-full" loading={busy} disabled={!qr ? !password || code.length < 6 : newCode.length !== 6}>
          {mode === 'codes' ? 'Generate new codes' : qr ? 'Confirm replacement' : 'Continue'}
        </Button>
      </form>
    </Modal>
  );
}
