'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type {
  AccountProfile,
  AddressView,
  AuthConfig,
  OrderSummaryView,
  Paginated,
} from '@aureva/shared';
import { LoginForm } from '@/components/account/auth/auth-forms';
import { Callout, StatusBadge, dateOnly } from '@/components/account/orders/order-ui';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPrice } from '@/lib/cn';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { LINKED_NOTICE, syncGuestOrders } from '@/lib/guest-orders';

/** /account: the sign-in screen for guests, the profile overview for signed-in customers. */
export function AccountHome() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="container-luxe max-w-md py-16" role="status" aria-label="Loading">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="mt-8 h-40 w-full" />
      </div>
    );
  }
  return user ? <Overview /> : <LoginForm />;
}

function Overview() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [address, setAddress] = useState<AddressView | null | undefined>(undefined);
  const [orders, setOrders] = useState<OrderSummaryView[] | null>(null);
  const [linked, setLinked] = useState(0);

  useEffect(() => {
    void clientFetch<AccountProfile>('/account/me')
      .then(setProfile)
      .catch(() => undefined);
    void clientFetch<{ items: AddressView[] }>('/addresses')
      .then((r) => setAddress(r.items.find((a) => a.isDefault) ?? r.items[0] ?? null))
      .catch(() => setAddress(null));
    void syncGuestOrders()
      .then((n) => {
        setLinked(n);
        return clientFetch<Paginated<OrderSummaryView>>('/orders?pageSize=3');
      })
      .then((r) => setOrders(r.items))
      .catch(() => setOrders([]));
  }, []);

  return (
    <section>
      <p className="eyebrow">My account</p>
      <h1 className="mt-2 text-4xl sm:text-5xl">
        {profile ? `Hello, ${profile.name.split(' ')[0]}` : 'My profile'}
      </h1>

      {profile && !profile.emailVerified && <VerifyEmailNotice email={profile.email} />}

      <div className="mt-10 grid gap-5 md:grid-cols-2">
        <div className="border-cocoa-100 border p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="tracking-luxe text-cocoa-300 text-[11px] uppercase">Profile</h2>
            <Link
              href="/account/settings"
              className="text-cocoa-500 text-xs underline underline-offset-4"
            >
              Edit
            </Link>
          </div>
          {profile ? (
            <dl className="mt-4 space-y-2 text-sm">
              <Row k="Name" v={profile.name} />
              <Row k="Email" v={profile.email} />
              <Row k="Mobile" v={profile.phone ?? 'Not added'} />
              <Row k="Member since" v={dateOnly(profile.createdAt)} />
            </dl>
          ) : (
            <Skeleton className="mt-4 h-24 w-full" />
          )}
        </div>

        <div className="border-cocoa-100 border p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="tracking-luxe text-cocoa-300 text-[11px] uppercase">Default address</h2>
            <Link
              href="/account/addresses"
              className="text-cocoa-500 text-xs underline underline-offset-4"
            >
              Manage
            </Link>
          </div>
          {address === undefined ? (
            <Skeleton className="mt-4 h-24 w-full" />
          ) : address ? (
            <p className="text-cocoa-500 mt-4 text-sm leading-relaxed">
              <span className="text-cocoa-600 font-medium">{address.fullName}</span>
              <br />
              {address.houseNumber}, {address.street}
              {address.landmark && <> ({address.landmark})</>}
              <br />
              {address.city}, {address.state} {address.pincode}
              <br />
              {address.phone}
            </p>
          ) : (
            <p className="text-cocoa-400 mt-4 text-sm">
              You have no saved address.{' '}
              <Link
                href="/account/addresses"
                className="text-cocoa-600 underline underline-offset-4"
              >
                Add one
              </Link>
            </p>
          )}
        </div>
      </div>

      <div className="mt-12">
        <div className="border-cocoa-100 flex items-end justify-between border-b pb-3">
          <h2 className="text-2xl">Recent orders</h2>
          <Link
            href="/account/orders"
            className="text-cocoa-600 text-sm underline underline-offset-4"
          >
            View all orders
          </Link>
        </div>
        {linked > 0 && (
          <div className="mt-6" role="status" data-testid="linked-notice">
            <Callout>{LINKED_NOTICE}</Callout>
          </div>
        )}
        {orders && orders.length === 0 && (
          <p className="text-cocoa-400 mt-6 text-sm">You haven’t placed any orders yet.</p>
        )}
        <ul className="divide-cocoa-100 divide-y">
          {orders?.map((o) => (
            <li
              key={o.id}
              className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm"
            >
              <div>
                <Link
                  href={`/account/orders/${o.id}`}
                  className="text-cocoa-600 font-medium underline underline-offset-4"
                >
                  {o.orderNumber}
                </Link>
                <p className="text-cocoa-300 text-xs">
                  {dateOnly(o.placedAt)} · {o.itemCount} item(s)
                </p>
              </div>
              <div className="flex items-center gap-4">
                <span>{formatPrice(o.grandTotal)}</span>
                <StatusBadge status={o.status} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * Unverified accounts: guest orders placed with this address appear only after the customer
 * proves they read this inbox. The link always goes to the account's own address.
 */
function VerifyEmailNotice({ email }: { email: string }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string>();

  useEffect(() => {
    void clientFetch<AuthConfig>('/auth/config')
      .then(setCfg)
      .catch(() => undefined);
  }, []);

  async function resend() {
    setState('sending');
    setError(undefined);
    try {
      await clientFetch('/account/verify-email/resend', { method: 'POST' });
      setState('sent');
    } catch (e) {
      setError(errorMessage(e, 'We could not send the link. Please try again shortly.'));
      setState('idle');
    }
  }

  return (
    <div
      className="border-cocoa-100 bg-ivory-100 mt-8 flex flex-wrap items-center justify-between gap-4 border px-5 py-4"
      data-testid="verify-email-notice"
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="text-cocoa-600 font-medium">Confirm your email address</p>
        <p className="text-cocoa-400 mt-1">
          {state === 'sent'
            ? `We have sent a confirmation link to ${email}. It expires in 24 hours.`
            : cfg && !cfg.emailVerification
              ? 'Email confirmation will be available shortly. Orders you placed without signing in will appear here once your address is confirmed.'
              : 'Confirm your address to see orders you placed without signing in, and to keep your account secure.'}
        </p>
        {error && (
          <p role="alert" className="text-danger mt-2">
            {error}
          </p>
        )}
      </div>
      {cfg?.emailVerification && state !== 'sent' && (
        <Button
          variant="secondary"
          size="sm"
          loading={state === 'sending'}
          onClick={() => void resend()}
        >
          Send confirmation link
        </Button>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-cocoa-300">{k}</dt>
      <dd className="text-cocoa-600 text-right">{v}</dd>
    </div>
  );
}
