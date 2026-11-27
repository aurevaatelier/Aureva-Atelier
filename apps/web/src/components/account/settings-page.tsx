'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  changePasswordSchema,
  updateProfileSchema,
  type AccountProfile,
  type AuthTokens,
} from '@aureva/shared';
import { PageShell, RequireSignIn } from '@/components/account/orders/order-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { useToast } from '@/components/ui/toast';
import { clientFetch, errorMessage, getAuth, setAuth } from '@/lib/client-api';

export function SettingsPage() {
  return (
    <RequireSignIn>
      <Settings />
    </RequireSignIn>
  );
}

type Errors = Record<string, string>;
const toErrors = (issues: { path: (string | number)[]; message: string }[]): Errors => {
  const out: Errors = {};
  for (const i of issues) out[String(i.path[0])] ??= i.message;
  return out;
};

function Settings() {
  const toast = useToast();
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [p, setP] = useState({ name: '', phone: '' });
  const [pErrors, setPErrors] = useState<Errors>({});
  const [pError, setPError] = useState<string>();
  const [pSaving, setPSaving] = useState(false);

  const [c, setC] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [cErrors, setCErrors] = useState<Errors>({});
  const [cError, setCError] = useState<string>();
  const [cSaving, setCSaving] = useState(false);

  useEffect(() => {
    clientFetch<AccountProfile>('/account/me')
      .then((r) => {
        setProfile(r);
        setP({ name: r.name, phone: r.phone ?? '' });
      })
      .catch((e) => setLoadError(errorMessage(e, 'We could not load your profile.')));
  }, []);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (pSaving) return;
    setPError(undefined);
    const parsed = updateProfileSchema.safeParse(p);
    if (!parsed.success) return setPErrors(toErrors(parsed.error.issues));
    setPErrors({});
    setPSaving(true);
    try {
      const r = await clientFetch<AccountProfile>('/account/me', {
        method: 'PATCH',
        body: JSON.stringify({ name: parsed.data.name, phone: parsed.data.phone ?? '' }),
      });
      setProfile(r);
      const auth = getAuth();
      if (auth) setAuth({ ...auth, user: { ...auth.user, name: r.name } });
      toast.success('Profile updated');
    } catch (err) {
      setPError(errorMessage(err, 'We could not update your profile.'));
    } finally {
      setPSaving(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (cSaving) return;
    setCError(undefined);
    const parsed = changePasswordSchema.safeParse(c);
    const errs = parsed.success ? {} : toErrors(parsed.error.issues);
    if (c.newPassword !== c.confirm) errs.confirm = 'Passwords do not match';
    if (Object.keys(errs).length) return setCErrors(errs);
    setCErrors({});
    setCSaving(true);
    try {
      const r = await clientFetch<{ tokens: AuthTokens }>('/account/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: c.currentPassword, newPassword: c.newPassword }),
      });
      // Other devices are signed out; this one continues with fresh tokens.
      const auth = getAuth();
      if (auth) setAuth({ ...auth, ...r.tokens });
      setC({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed', 'Your other sessions have been signed out.');
    } catch (err) {
      setCError(errorMessage(err, 'We could not change your password.'));
    } finally {
      setCSaving(false);
    }
  }

  return (
    <PageShell eyebrow="My account" title="Account settings">
      {loadError && (
        <p role="alert" className="text-danger mb-6 text-sm">
          {loadError}
        </p>
      )}

      <form
        onSubmit={saveProfile}
        noValidate
        className="border-cocoa-100 bg-ivory-50 max-w-xl space-y-5 border p-5 sm:p-8"
      >
        <h2 className="text-2xl">Profile</h2>
        <Input
          label="Full name"
          autoComplete="name"
          value={p.name}
          error={pErrors.name}
          onChange={(e) => setP({ ...p, name: e.target.value })}
        />
        <Input
          label="Email"
          value={profile?.email ?? ''}
          readOnly
          disabled
          hint="Your email is your sign-in and cannot be changed here."
        />
        <Input
          label="Mobile number"
          type="tel"
          inputMode="numeric"
          maxLength={10}
          autoComplete="tel-national"
          value={p.phone}
          error={pErrors.phone}
          onChange={(e) => setP({ ...p, phone: e.target.value.replace(/\D/g, '') })}
        />
        {pError && (
          <p
            role="alert"
            className="border-danger/30 bg-danger/5 text-danger border px-4 py-3 text-sm"
          >
            {pError}
          </p>
        )}
        <Button type="submit" loading={pSaving}>
          Save changes
        </Button>
      </form>

      <form
        onSubmit={changePassword}
        noValidate
        className="border-cocoa-100 bg-ivory-50 mt-8 max-w-xl space-y-5 border p-5 sm:p-8"
      >
        <h2 className="text-2xl">Change password</h2>
        <PasswordInput
          label="Current password"
          autoComplete="current-password"
          value={c.currentPassword}
          error={cErrors.currentPassword}
          onChange={(e) => setC({ ...c, currentPassword: e.target.value })}
        />
        <PasswordInput
          label="New password"
          autoComplete="new-password"
          meter
          value={c.newPassword}
          error={cErrors.newPassword}
          hint="At least 8 characters, with a letter and a number"
          onChange={(e) => setC({ ...c, newPassword: e.target.value })}
        />
        <PasswordInput
          label="Confirm new password"
          autoComplete="new-password"
          value={c.confirm}
          error={cErrors.confirm}
          onChange={(e) => setC({ ...c, confirm: e.target.value })}
        />
        {cError && (
          <p
            role="alert"
            className="border-danger/30 bg-danger/5 text-danger border px-4 py-3 text-sm"
          >
            {cError}
          </p>
        )}
        <Button type="submit" loading={cSaving}>
          Update password
        </Button>
      </form>
    </PageShell>
  );
}
