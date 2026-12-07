'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { apiFetch } from '@/lib/api';
import { adoptSession } from '@/lib/admin-session';
import { useRouter } from 'next/navigation';
import { AuthShell, errorText } from './auth-shell';
import { Enroll2fa } from './enroll-2fa';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/admin-auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
    } catch {
      /* the answer is the same either way */
    }
    setSent(true);
    setBusy(false);
  }
  return (
    <AuthShell title="Forgot password" lead="Enter your admin e-mail. If it belongs to an account, we send a reset link. Two-factor authentication stays on.">
      {sent ? (
        <p role="status" className="text-cocoa-500 text-sm">If that address belongs to an administrator, a reset link is on its way.</p>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <Input label="Email" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
        </form>
      )}
      <p className="mt-5 text-center text-xs"><Link href="/admin/login" className="underline">Back to sign in</Link></p>
    </AuthShell>
  );
}

export function ResetPassword() {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await apiFetch('/admin-auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) });
      setDone(true);
    } catch (err) {
      setError(errorText(err, 'This reset link is invalid or has expired.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Choose a new password">
      {done ? (
        <div role="status" className="text-sm">
          <p>Your password was changed and every session was signed out.</p>
          <Link href="/admin/login" className="mt-4 inline-block underline">Sign in (you will still need your authenticator code)</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <PasswordInput label="New password" name="password" autoComplete="new-password" meter value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 12 characters with upper and lower case, a number and a symbol." error={error} required />
          <Button type="submit" loading={busy} className="w-full" disabled={!token}>Reset password</Button>
        </form>
      )}
    </AuthShell>
  );
}

type Invite = { name: string; email: string; role: string };

export function AcceptInvitation() {
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [info, setInfo] = useState<Invite | 'invalid'>();
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<Invite>(`/admin-auth/invitation?token=${encodeURIComponent(token)}`)
      .then(setInfo)
      .catch(() => setInfo('invalid'));
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await apiFetch<{ challengeToken: string }>('/admin-auth/invitation/accept', { method: 'POST', body: JSON.stringify({ token, password }) });
      setChallenge(res.challengeToken);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (challenge) {
    return (
      <AuthShell title="Set up two-factor authentication" lead="Your password is set. One more step: link your authenticator app.">
        <Enroll2fa
          challengeToken={challenge}
          onComplete={async () => {
            const res = await apiFetch<Parameters<typeof adoptSession>[0]>('/admin-auth/2fa/enroll/complete', { method: 'POST', credentials: 'include', body: JSON.stringify({ challengeToken: challenge }) });
            adoptSession(res);
            router.replace('/admin');
          }}
        />
      </AuthShell>
    );
  }
  if (info === 'invalid') {
    return <AuthShell title="Invitation unavailable" lead="This invitation is invalid, already used or has expired. Ask the Super Admin to send a new one." />;
  }
  return (
    <AuthShell title="Join Aureva Atelier" lead={info ? `Welcome, ${info.name}. Choose a password for ${info.email}.` : 'Checking your invitation…'}>
      {info && (
        <form onSubmit={submit} className="space-y-5">
          <PasswordInput label="Password" name="password" autoComplete="new-password" meter value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 12 characters with upper and lower case, a number and a symbol." error={error} required />
          <Button type="submit" loading={busy} className="w-full">Continue</Button>
        </form>
      )}
    </AuthShell>
  );
}
