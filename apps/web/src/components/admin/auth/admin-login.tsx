'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { apiFetch } from '@/lib/api';
import { adoptSession, useAdminSession } from '@/lib/admin-session';
import { AuthShell, errorText } from './auth-shell';
import { Enroll2fa } from './enroll-2fa';

type Step =
  | { id: 'credentials' }
  | { id: 'verify'; challengeToken: string }
  | { id: 'enroll'; challengeToken: string };

export function AdminLogin() {
  const router = useRouter();
  const session = useAdminSession();
  const [step, setStep] = useState<Step>({ id: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session.status === 'authed') router.replace('/admin');
  }, [session.status, router]);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await apiFetch<{ step: 'verify' | 'enroll'; challengeToken: string }>('/admin-auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setPassword('');
      setStep({ id: res.step, challengeToken: res.challengeToken });
    } catch (err) {
      setError(errorText(err, 'Could not sign in'));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (step.id !== 'verify') return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await apiFetch<Parameters<typeof adoptSession>[0]>('/admin-auth/2fa/verify', {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ challengeToken: step.challengeToken, ...(useRecovery ? { recoveryCode: code } : { code }) }),
      });
      adoptSession(res);
      router.replace('/admin');
    } catch (err) {
      setError(errorText(err, 'That code did not work'));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  if (step.id === 'enroll') {
    return (
      <AuthShell title="Set up two-factor authentication" lead="Two-factor authentication is required for every administrator before the dashboard opens.">
        <Enroll2fa
          challengeToken={step.challengeToken}
          onComplete={async () => {
            const res = await apiFetch<Parameters<typeof adoptSession>[0]>('/admin-auth/2fa/enroll/complete', {
              method: 'POST',
              credentials: 'include',
              body: JSON.stringify({ challengeToken: step.challengeToken }),
            });
            adoptSession(res);
            router.replace('/admin');
          }}
        />
      </AuthShell>
    );
  }

  if (step.id === 'verify') {
    return (
      <AuthShell
        title="Two-factor verification"
        lead={useRecovery ? 'Enter one of your unused recovery codes.' : 'Open your authenticator app and enter the current 6-digit code.'}
      >
        <form onSubmit={submitCode} className="space-y-5">
          <Input
            label={useRecovery ? 'Recovery code' : 'Authenticator code'}
            name="code"
            autoComplete="one-time-code"
            inputMode={useRecovery ? 'text' : 'numeric'}
            maxLength={useRecovery ? 24 : 6}
            value={code}
            onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, ''))}
            error={error}
            autoFocus
            required
          />
          <Button type="submit" className="w-full" loading={busy} disabled={useRecovery ? code.length < 8 : code.length !== 6}>
            Verify
          </Button>
        </form>
        <div className="mt-5 flex justify-between text-xs">
          <button type="button" className="underline" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setError(undefined); }}>
            {useRecovery ? 'Use authenticator app instead' : 'Use a recovery code'}
          </button>
          <button type="button" className="underline" onClick={() => { setStep({ id: 'credentials' }); setCode(''); setError(undefined); }}>
            Start over
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Sign in">
      <form onSubmit={submitPassword} className="space-y-5" noValidate={false}>
        <Input label="Email" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <PasswordInput label="Password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} required />
        <Button type="submit" loading={busy} className="w-full">
          Sign In
        </Button>
      </form>
      <p className="mt-5 text-center text-xs">
        <Link href="/admin/forgot-password" className="underline">
          Forgot password?
        </Link>
      </p>
    </AuthShell>
  );
}
