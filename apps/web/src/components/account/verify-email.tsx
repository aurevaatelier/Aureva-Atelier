'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { GuestOrderLinkResult } from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { LINKED_NOTICE } from '@/lib/guest-orders';
import { AuthLayout } from './auth/auth-layout';

/**
 * /account/verify-email?token=... - opened from the verification e-mail. The token is only sent
 * when the customer presses the button, so link scanners that prefetch e-mail links cannot use up
 * the single-use token.
 */
export function VerifyEmail() {
  const token = useSearchParams().get('token') ?? '';
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<GuestOrderLinkResult | null>(null);

  async function confirm() {
    if (loading) return;
    setLoading(true);
    setError(undefined);
    try {
      setResult(
        await clientFetch<GuestOrderLinkResult>('/auth/verify-email', {
          method: 'POST',
          body: JSON.stringify({ token }),
        }),
      );
    } catch (err) {
      setError(errorMessage(err, 'We could not confirm your email. Please request a new link.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="My account"
      title="Confirm your email"
      intro={
        result || !token
          ? undefined
          : 'Confirm your email address to secure your account. Orders you placed with this address without signing in will then appear in My Orders.'
      }
    >
      {result ? (
        <div role="status" className="border-cocoa-100 border p-6">
          <p className="font-display text-cocoa-600 text-2xl">Email confirmed</p>
          <p className="text-cocoa-400 mt-3 text-sm">
            Thank you. Your email address is now confirmed.
          </p>
          {result.linkedOrders > 0 && (
            <p className="text-cocoa-500 mt-3 text-sm" data-testid="linked-notice">
              {LINKED_NOTICE}
            </p>
          )}
          <Link
            href={user ? '/account/orders' : '/account?next=/account/orders'}
            className="mt-6 inline-block"
          >
            <Button>{user ? 'View my orders' : 'Sign in'}</Button>
          </Link>
        </div>
      ) : !token ? (
        <p
          role="alert"
          className="border-danger/30 bg-danger/5 text-danger border px-4 py-3 text-sm"
        >
          This confirmation link is incomplete. Please request a new one from your account.
        </p>
      ) : (
        <div className="space-y-5">
          {error && (
            <p
              role="alert"
              className="border-danger/30 bg-danger/5 text-danger border px-4 py-3 text-sm"
            >
              {error}
            </p>
          )}
          <Button size="lg" loading={loading} className="w-full" onClick={() => void confirm()}>
            Confirm my email
          </Button>
          {error && (
            <p className="text-cocoa-400 text-center text-sm">
              <Link href="/account" className="text-cocoa-600 underline underline-offset-4">
                Go to my account
              </Link>{' '}
              to request a new link.
            </p>
          )}
        </div>
      )}
    </AuthLayout>
  );
}
