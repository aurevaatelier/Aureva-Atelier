'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { errorText } from './auth-shell';

interface Start {
  manualKey: string;
  otpauthUri: string;
  qrDataUrl: string;
}

/** Recovery codes are shown exactly once; the admin must confirm they saved them. */
export function RecoveryCodes({
  codes,
  onAcknowledge,
  busy,
  label = 'Continue to dashboard',
}: {
  codes: string[];
  onAcknowledge: () => void;
  busy?: boolean;
  label?: string;
}) {
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Aureva Atelier admin recovery codes\nEach code works once.\n\n${text}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aureva-admin-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <p className="text-cocoa-500 text-sm leading-relaxed">
        Save these 10 recovery codes somewhere safe. Each works once if you lose your phone. They will not be shown again.
      </p>
      <ul data-testid="recovery-codes" className="bg-ivory-100 border-cocoa-100 mt-4 grid grid-cols-2 gap-2 border p-4 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="mt-3 flex gap-4 text-xs">
        <button type="button" className="underline" onClick={() => void navigator.clipboard.writeText(text)}>
          Copy codes
        </button>
        <button type="button" className="underline" onClick={download}>
          Download as text file
        </button>
      </div>
      <label className="mt-5 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-1" />
        <span>I have saved my recovery codes.</span>
      </label>
      <Button className="mt-5 w-full" disabled={!saved} loading={busy} onClick={onAcknowledge}>
        {label}
      </Button>
    </div>
  );
}

/**
 * QR enrolment: scan, confirm with a 6-digit code, then see the recovery codes. `challengeToken`
 * belongs to the sign-in; `onDone` runs after the codes are acknowledged.
 */
export function Enroll2fa({ challengeToken, onComplete }: { challengeToken: string; onComplete: () => Promise<void> }) {
  const [start, setStart] = useState<Start>();
  const [codes, setCodes] = useState<string[]>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<Start>('/admin-auth/2fa/enroll/start', { method: 'POST', body: JSON.stringify({ challengeToken }) })
      .then(setStart)
      .catch((e) => setError(errorText(e, 'This setup step has expired. Please sign in again.')));
  }, [challengeToken]);

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await apiFetch<{ recoveryCodes: string[] }>('/admin-auth/2fa/enroll/confirm', {
        method: 'POST',
        body: JSON.stringify({ challengeToken, code }),
      });
      setCodes(res.recoveryCodes);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (codes) {
    return (
      <RecoveryCodes
        codes={codes}
        busy={busy}
        onAcknowledge={async () => {
          setBusy(true);
          try {
            await onComplete();
          } catch (err) {
            setError(errorText(err));
            setBusy(false);
          }
        }}
      />
    );
  }
  return (
    <div>
      <ol className="text-cocoa-500 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
        <li>Open Google Authenticator, Microsoft Authenticator or a compatible app.</li>
        <li>Scan this QR code, or enter the setup key by hand.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      {start ? (
        <div className="mt-5 flex flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, not a remote image */}
          <img src={start.qrDataUrl} alt="QR code for your authenticator app" width={220} height={220} className="border-cocoa-100 border bg-white p-2" />
          <details className="text-xs">
            <summary className="cursor-pointer underline">Can&apos;t scan? Enter the key manually</summary>
            <p className="mt-2 break-all font-mono text-sm" data-testid="manual-key">{start.manualKey}</p>
            <p className="text-cocoa-300 mt-1">Account: Aureva Atelier · Time based</p>
          </details>
        </div>
      ) : (
        !error && <p className="text-cocoa-300 mt-5 text-sm">Preparing your QR code…</p>
      )}
      <form onSubmit={confirm} className="mt-6 space-y-4">
        <Input label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} error={error} required />
        <Button type="submit" className="w-full" loading={busy} disabled={!start || code.length !== 6}>
          Verify and turn on two-factor authentication
        </Button>
      </form>
    </div>
  );
}
