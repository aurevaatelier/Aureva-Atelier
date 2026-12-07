'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  safeRelativePath,
  type AuthConfig,
} from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { ApiRequestError, clientFetch, errorMessage } from '@/lib/client-api';
import { AuthLayout } from './auth-layout';

/** Only same-site relative paths are allowed as a post-login destination. */
/** Post-sign-in destination: a path on this site only (see safeRelativePath for the rules). */
export const safeNext = (n: string | null) => safeRelativePath(n, '/account');

type Errors = Record<string, string>;

const issuesToErrors = (issues: { path: (string | number)[]; message: string }[]): Errors => {
  const out: Errors = {};
  for (const i of issues) out[String(i.path[0])] ??= i.message;
  return out;
};

function FormError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="border-danger/30 bg-danger/5 text-danger border px-4 py-3 text-sm">
      {children}
    </p>
  );
}

/** Focus the first invalid field after a failed submit so the failure is never silent. */
function useFocusFirstError(errors: Errors, form: React.RefObject<HTMLFormElement | null>) {
  const key = Object.keys(errors).join('|');
  useEffect(() => {
    if (key) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [key, form]);
}

const GOLD_LINK = 'text-cocoa-600 hover:text-champagne-600 underline underline-offset-4';

// ───────────────────────── Sign in ─────────────────────────

export function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const form = useRef<HTMLFormElement>(null);
  const [v, setV] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useFocusFirstError(errors, form);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(undefined);
    const parsed = loginSchema.safeParse(v);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues));
    setErrors({});
    setLoading(true);
    try {
      await login(parsed.data.email, v.password);
      router.push(next);
    } catch (err) {
      setFormError(
        err instanceof ApiRequestError && err.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : errorMessage(err, 'Could not sign in. Please try again.'),
      );
    } finally {
      setLoading(false);
    }
  }

  const qs = next !== '/account' ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <AuthLayout
      eyebrow="My account"
      title="Sign in"
      intro="Welcome back. Your bag, addresses and orders are saved to your account."
      footer={
        <>
          New to Aureva?{' '}
          <Link href={`/account/register${qs}`} className={GOLD_LINK}>
            Create an account
          </Link>
        </>
      }
    >
      <form ref={form} onSubmit={submit} noValidate className="space-y-5">
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          value={v.email}
          error={errors.email}
          onChange={(e) => setV({ ...v, email: e.target.value })}
        />
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="current-password"
          value={v.password}
          error={errors.password}
          onChange={(e) => setV({ ...v, password: e.target.value })}
        />
        <div className="flex justify-end">
          <Link
            href="/account/forgot-password"
            className="text-cocoa-400 hover:text-cocoa-600 text-sm underline underline-offset-4"
          >
            Forgot password?
          </Link>
        </div>
        <FormError>{formError}</FormError>
        <Button type="submit" size="lg" loading={loading} className="w-full">
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}

// ───────────────────────── Register ─────────────────────────

export function RegisterForm() {
  const { register } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const form = useRef<HTMLFormElement>(null);
  const [v, setV] = useState({ name: '', email: '', phone: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useFocusFirstError(errors, form);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(undefined);
    const parsed = registerSchema.safeParse({ ...v, phone: v.phone || undefined });
    const errs = parsed.success ? {} : issuesToErrors(parsed.error.issues);
    if (v.password !== v.confirm) errs.confirm = 'Passwords do not match';
    if (Object.keys(errs).length) return setErrors(errs);
    setErrors({});
    setLoading(true);
    try {
      await register({
        name: v.name,
        email: parsed.success ? parsed.data.email : v.email,
        password: v.password,
        phone: v.phone || undefined,
      });
      router.push(next);
    } catch (err) {
      setFormError(
        err instanceof ApiRequestError && err.status === 409
          ? 'An account with this email already exists. Try signing in instead.'
          : err instanceof ApiRequestError && err.status === 429
            ? 'Too many attempts. Please wait a minute and try again.'
            : errorMessage(err, 'Could not create your account. Please try again.'),
      );
    } finally {
      setLoading(false);
    }
  }

  const qs = next !== '/account' ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <AuthLayout
      eyebrow="Join Aureva"
      title="Create account"
      intro="Save your addresses, track orders and check out faster."
      footer={
        <>
          Already have an account?{' '}
          <Link href={`/account${qs}`} className={GOLD_LINK}>
            Sign in
          </Link>
        </>
      }
    >
      <form ref={form} onSubmit={submit} noValidate className="space-y-5">
        <Input
          label="Full name"
          name="name"
          autoComplete="name"
          value={v.name}
          error={errors.name}
          onChange={(e) => setV({ ...v, name: e.target.value })}
        />
        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={v.email}
          error={errors.email}
          onChange={(e) => setV({ ...v, email: e.target.value })}
        />
        <Input
          label="Mobile number (optional)"
          name="phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={10}
          value={v.phone}
          error={errors.phone}
          onChange={(e) => setV({ ...v, phone: e.target.value.replace(/\D/g, '') })}
        />
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="new-password"
          meter
          value={v.password}
          error={errors.password}
          hint="At least 8 characters, with a letter and a number"
          onChange={(e) => setV({ ...v, password: e.target.value })}
        />
        <PasswordInput
          label="Confirm password"
          name="confirm"
          autoComplete="new-password"
          value={v.confirm}
          error={errors.confirm}
          onChange={(e) => setV({ ...v, confirm: e.target.value })}
        />
        <FormError>{formError}</FormError>
        <Button type="submit" size="lg" loading={loading} className="w-full">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}

// ───────────────────────── Forgot password ─────────────────────────

export function ForgotPasswordForm() {
  const form = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  useFocusFirstError(errors, form);

  useEffect(() => {
    void clientFetch<AuthConfig>('/auth/config')
      .then(setCfg)
      .catch(() => undefined);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(undefined);
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues));
    setErrors({});
    setLoading(true);
    try {
      await clientFetch('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setSent(true);
    } catch (err) {
      setFormError(
        err instanceof ApiRequestError && err.status === 429
          ? 'Too many requests. Please wait a few minutes and try again.'
          : errorMessage(err, 'Something went wrong. Please try again.'),
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="My account"
      title="Reset password"
      intro="Enter the email address for your account and we will send you a link to choose a new password."
      footer={
        <Link href="/account" className={GOLD_LINK}>
          Back to sign in
        </Link>
      }
    >
      {cfg && !cfg.passwordResetEmail && (
        <p className="border-champagne-400/50 bg-champagne-50 text-cocoa-500 mb-6 border px-4 py-3 text-sm">
          Email delivery is not set up on this site yet, so reset links cannot be sent. Please
          contact us for help with your account.
        </p>
      )}
      {sent ? (
        <div role="status" className="border-cocoa-100 border p-6">
          <p className="font-display text-cocoa-600 text-2xl">Check your inbox</p>
          <p className="text-cocoa-400 mt-3 text-sm leading-relaxed">
            If an account exists for <strong className="text-cocoa-600">{email}</strong>, a link to
            reset your password is on its way. It expires in one hour.
          </p>
        </div>
      ) : (
        <form ref={form} onSubmit={submit} noValidate className="space-y-5">
          <Input
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            error={errors.email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <FormError>{formError}</FormError>
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

// ───────────────────────── Reset password ─────────────────────────

export function ResetPasswordForm() {
  const token = useSearchParams().get('token') ?? '';
  const form = useRef<HTMLFormElement>(null);
  const [v, setV] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  useFocusFirstError(errors, form);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setFormError(undefined);
    const parsed = resetPasswordSchema.safeParse({ token, password: v.password });
    const errs = parsed.success ? {} : issuesToErrors(parsed.error.issues);
    delete errs.token;
    if (v.password !== v.confirm) errs.confirm = 'Passwords do not match';
    if (Object.keys(errs).length) return setErrors(errs);
    setErrors({});
    setLoading(true);
    try {
      await clientFetch('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password: v.password }),
      });
      setDone(true);
    } catch (err) {
      setFormError(
        errorMessage(err, 'We could not reset your password. Please request a new link.'),
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="My account"
      title="New password"
      intro={done ? undefined : 'Choose a new password for your account.'}
      footer={
        !done && (
          <Link href="/account/forgot-password" className={GOLD_LINK}>
            Request a new link
          </Link>
        )
      }
    >
      {done ? (
        <div role="status" className="border-cocoa-100 border p-6">
          <p className="font-display text-cocoa-600 text-2xl">Password updated</p>
          <p className="text-cocoa-400 mt-3 text-sm">
            You can now sign in with your new password. For your security, you have been signed out
            everywhere.
          </p>
          <Link href="/account" className="mt-6 inline-block">
            <Button>Sign in</Button>
          </Link>
        </div>
      ) : !token ? (
        <FormError>This reset link is incomplete. Please request a new one.</FormError>
      ) : (
        <form ref={form} onSubmit={submit} noValidate className="space-y-5">
          <PasswordInput
            label="New password"
            name="password"
            autoComplete="new-password"
            meter
            value={v.password}
            error={errors.password}
            hint="At least 8 characters, with a letter and a number"
            onChange={(e) => setV({ ...v, password: e.target.value })}
          />
          <PasswordInput
            label="Confirm new password"
            name="confirm"
            autoComplete="new-password"
            value={v.confirm}
            error={errors.confirm}
            onChange={(e) => setV({ ...v, confirm: e.target.value })}
          />
          <FormError>{formError}</FormError>
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
