'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { emailSchema, indianPhoneSchema } from '@aureva/shared';
import type { AddressView, CheckoutConfig, DeliveryCheck } from '@aureva/shared';
import { OrderSummary } from '@/components/checkout/order-summary';
import {
  AddressForm,
  EMPTY_ADDRESS,
  validateAddress,
  type AddressErrors,
  type AddressFields,
} from '@/components/checkout/address-form';
import { useAuth } from '@/components/providers/auth-provider';
import { useCart } from '@/components/providers/cart-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn, formatPrice } from '@/lib/cn';
import { ApiRequestError, clientFetch, errorMessage } from '@/lib/client-api';
import { ApiUnavailableError } from '@/lib/resilient-fetch';

const STEPS = ['Information', 'Address', 'Delivery', 'Review', 'Payment'] as const;
type Step = (typeof STEPS)[number];
const DRAFT_KEY = 'aureva:checkout-draft';

interface Draft {
  email: string;
  phone: string;
  address: AddressFields;
  saveAddress: boolean;
  note: string;
  key: string;
}

const newKey = () => crypto.randomUUID();

function loadDraft(): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

export function CheckoutFlow() {
  const router = useRouter();
  const { user, ready } = useAuth();
  const bag = useCart();
  const cart = bag.cart;

  const [step, setStep] = useState<Step>('Information');
  const [done, setDone] = useState<Set<Step>>(new Set());
  const [config, setConfig] = useState<CheckoutConfig | null>(null);
  const [saved, setSaved] = useState<AddressView[]>([]);
  const [addressId, setAddressId] = useState<string | null>(null); // null = new address form
  const [draft, setDraft] = useState<Draft>({
    email: '',
    phone: '',
    address: EMPTY_ADDRESS,
    saveAddress: false,
    note: '',
    key: '',
  });
  const [errors, setErrors] = useState<{ email?: string; phone?: string; address?: AddressErrors }>(
    {},
  );
  const [payment, setPayment] = useState('COD');
  const [pinError, setPinError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [placeError, setPlaceError] = useState<{ message: string; code?: string } | null>(null);
  const placing = useRef(false);
  const summaryRef = useRef<HTMLDetailsElement>(null);
  const cartReady = cart !== null;
  // The order summary is expanded on desktop and collapsed on phones so the form stays in view.
  useEffect(() => {
    if (summaryRef.current)
      summaryRef.current.open = window.matchMedia('(min-width: 1024px)').matches;
  }, [cartReady]);

  // Restore the draft (survives a refresh) and prefill from the signed-in account.
  useEffect(() => {
    const d = loadDraft();
    setDraft((cur) => ({ ...cur, ...(d ?? {}), key: d?.key || newKey() }));
  }, []);
  useEffect(() => {
    if (!draft.key) return;
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* ignore */
    }
  }, [draft]);
  useEffect(() => {
    if (!user) return;
    setDraft((d) => ({
      ...d,
      email: d.email || user.email,
      address: { ...d.address, fullName: d.address.fullName || user.name },
    }));
  }, [user]);

  useEffect(() => {
    void clientFetch<CheckoutConfig>('/checkout/config')
      .then(setConfig)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!user) {
      setSaved([]);
      setAddressId(null);
      return;
    }
    void clientFetch<{ items: AddressView[] }>('/account/addresses')
      .then((r) => {
        setSaved(r.items);
        setAddressId(
          (cur) => cur ?? r.items.find((a) => a.isDefault)?.id ?? r.items[0]?.id ?? null,
        );
      })
      .catch(() => undefined);
  }, [user]);

  const guestBlocked = ready && !user && config?.guestCheckout === false;
  const method = cart?.shippingMethod ?? null;
  const chosenMethod = cart?.shippingMethods.find((m) => m.code === method);
  const savedAddress = saved.find((a) => a.id === addressId) ?? null;

  const addressForOrder: AddressFields | null = useMemo(() => {
    if (savedAddress) {
      return {
        fullName: savedAddress.fullName,
        phone: savedAddress.phone,
        email: savedAddress.email ?? draft.email,
        houseNumber: savedAddress.houseNumber,
        street: savedAddress.street,
        landmark: savedAddress.landmark ?? '',
        addressType: savedAddress.addressType ?? 'HOME',
        city: savedAddress.city,
        state: savedAddress.state,
        pincode: savedAddress.pincode,
        country: 'IN',
      };
    }
    return draft.address;
  }, [savedAddress, draft.address, draft.email]);

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const markDone = (s: Step) => setDone((d) => new Set(d).add(s));

  function goTo(s: Step) {
    setErrors({});
    setStep(s);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function nextFromInformation() {
    const e = emailSchema.safeParse(draft.email);
    const p = indianPhoneSchema.safeParse(draft.phone);
    const errs = {
      email: e.success ? undefined : 'Enter a valid email address',
      phone: p.success ? undefined : 'Enter a valid 10-digit Indian mobile number',
    };
    setErrors(errs);
    if (errs.email || errs.phone) return;
    // Convenience: the address form inherits the contact details.
    setDraft((d) => ({
      ...d,
      address: { ...d.address, email: d.email, phone: d.address.phone || d.phone },
    }));
    markDone('Information');
    goTo('Address');
  }

  async function nextFromAddress() {
    if (!savedAddress) {
      const errs = validateAddress({ ...draft.address, email: draft.email });
      if (Object.keys(errs).length) return setErrors({ address: errs });
    }
    // Say so now rather than at the last step; the server enforces the same rule on the order.
    const pincode = savedAddress?.pincode ?? draft.address.pincode;
    const check = await clientFetch<DeliveryCheck>(`/delivery/check?pincode=${pincode}`).catch(
      () => null,
    );
    setPinError(check && !check.deliverable ? check.message : null);
    if (check && !check.deliverable) return;
    markDone('Address');
    goTo('Delivery');
  }

  async function nextFromDelivery() {
    if (!method) return;
    await bag.refresh(method);
    markDone('Delivery');
    goTo('Review');
  }

  async function placeOrder() {
    if (placing.current || !cart || !method || !addressForOrder) return;
    placing.current = true; // synchronous guard against double clicks
    setSubmitting(true);
    setPlaceError(null);
    try {
      const res = await clientFetch<{ orderNumber: string; accessToken: string }>(
        '/checkout/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            contact: { email: draft.email, phone: draft.phone },
            ...(savedAddress
              ? { addressId: savedAddress.id }
              : { address: { ...draft.address, email: draft.email } }),
            saveAddress: !savedAddress && !!user && draft.saveAddress,
            shippingMethod: method,
            paymentMethod: payment,
            note: draft.note.trim() || undefined,
            idempotencyKey: draft.key,
          }),
        },
      );
      try {
        window.sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      router.push(`/order-confirmation/${res.orderNumber}?token=${res.accessToken}`);
      void bag.refresh(); // the bag was converted to the order
    } catch (err) {
      placing.current = false;
      if (err instanceof ApiUnavailableError) {
        // The outcome is unknown. Keep the bag and the same idempotency key on screen: sending
        // again returns the order if it was already placed, so it can never be duplicated.
        setPlaceError({
          message:
            'We could not confirm your order. Please wait a minute and press the button again. It will not create a second order.',
        });
        setSubmitting(false);
        return;
      }
      const body = err instanceof ApiRequestError ? err.body : null;
      const msg = Array.isArray(body?.message) ? body.message.join(' · ') : errorMessage(err);
      setPlaceError({ message: msg, code: body?.code });
      // Whatever went wrong, show the bag as it is now (prices/stock may have changed).
      void bag.refresh(method);
      setSubmitting(false);
    }
  }

  // ───────── render ─────────

  if (!cart || !config || !draft.key) {
    return (
      <div className="container-luxe py-16" aria-busy="true" aria-label="Loading checkout">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="mt-10 h-72 w-full max-w-2xl" />
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className="container-luxe py-24 text-center">
        <h1 className="text-4xl">Your bag is empty</h1>
        <p className="text-cocoa-400 mt-3">Add a piece to your bag before checking out.</p>
        <Link href="/shop" className="mt-8 inline-block">
          <Button size="lg">Continue shopping</Button>
        </Link>
      </div>
    );
  }

  if (!config.checkoutEnabled) {
    return (
      <div className="container-luxe py-24 text-center">
        <h1 className="text-4xl">Ordering opens soon</h1>
        <p className="text-cocoa-400 mx-auto mt-3 max-w-md">
          We&rsquo;re putting the finishing touches on online ordering. Your bag has been saved, so
          you can complete your order as soon as we open.
        </p>
        <Link href="/shop" className="mt-8 inline-block">
          <Button size="lg">Continue browsing</Button>
        </Link>
      </div>
    );
  }

  const stepIndex = STEPS.indexOf(step);

  return (
    <div className="container-luxe py-10 lg:py-14">
      <h1 className="text-4xl sm:text-5xl">Checkout</h1>

      <ol
        className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-[11px]"
        aria-label="Checkout progress"
      >
        {STEPS.map((s, i) => (
          <li key={s} aria-current={s === step ? 'step' : undefined}>
            <button
              type="button"
              disabled={!(done.has(s) || i <= stepIndex)}
              onClick={() => goTo(s)}
              className={cn(
                'tracking-luxe min-h-10 uppercase transition-colors',
                s === step
                  ? 'text-cocoa-700 font-medium'
                  : done.has(s)
                    ? 'text-champagne-600'
                    : 'text-cocoa-300',
              )}
            >
              {i + 1}. {s}
            </button>
          </li>
        ))}
      </ol>

      {!cart.canCheckout && (
        <div role="alert" className="border-danger/40 bg-danger/5 mt-8 border p-4 text-sm">
          <p className="text-danger font-medium">Your bag needs attention before you can order:</p>
          <ul className="text-cocoa-500 mt-2 list-disc space-y-1 pl-5">
            {cart.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <Link href="/cart" className="mt-3 inline-block underline underline-offset-4">
            Review your bag
          </Link>
        </div>
      )}

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_24rem] lg:gap-16">
        <div className="order-2 lg:order-1">
          {guestBlocked ? (
            <Panel title="Sign in to continue">
              <p className="text-cocoa-400 text-sm">
                Guest checkout is not available. Please sign in or create an account.
              </p>
              <Link href="/account?next=/checkout" className="mt-6 inline-block">
                <Button>Sign in</Button>
              </Link>
            </Panel>
          ) : (
            <>
              {step === 'Information' && (
                <Panel title="Customer information">
                  {!user && (
                    <p className="text-cocoa-400 mb-6 text-sm">
                      Already have an account?{' '}
                      <Link
                        href="/account?next=/checkout"
                        className="text-cocoa-600 underline underline-offset-4"
                      >
                        Sign in
                      </Link>{' '}
                      to use your saved addresses. Or continue as a guest.
                    </p>
                  )}
                  {user && (
                    <p className="text-cocoa-400 mb-6 text-sm">Signed in as {user.email}.</p>
                  )}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Input
                      label="Email"
                      type="email"
                      autoComplete="email"
                      value={draft.email}
                      error={errors.email}
                      onChange={(e) => patch({ email: e.target.value })}
                    />
                    <Input
                      label="Mobile number"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={10}
                      value={draft.phone}
                      error={errors.phone}
                      onChange={(e) => patch({ phone: e.target.value.replace(/\D/g, '') })}
                    />
                  </div>
                  <Actions>
                    <Button onClick={nextFromInformation}>Continue to address</Button>
                  </Actions>
                </Panel>
              )}

              {step === 'Address' && (
                <Panel title="Shipping address">
                  {saved.length > 0 && (
                    <fieldset className="mb-6 space-y-3">
                      <legend className="sr-only">Saved addresses</legend>
                      {saved.map((a) => (
                        <label
                          key={a.id}
                          className={cn(
                            'flex cursor-pointer gap-3 border p-4 text-sm',
                            addressId === a.id
                              ? 'border-cocoa-500 bg-ivory-100'
                              : 'border-cocoa-100',
                          )}
                        >
                          <input
                            type="radio"
                            name="saved-address"
                            checked={addressId === a.id}
                            onChange={() => setAddressId(a.id)}
                            className="accent-cocoa-500 mt-1"
                          />
                          <span>
                            <span className="text-cocoa-600 font-medium">{a.fullName}</span>
                            {a.isDefault && (
                              <span className="text-champagne-600 ml-2 text-xs">Default</span>
                            )}
                            <br />
                            {a.houseNumber}, {a.street}, {a.city}, {a.state} {a.pincode}
                            <br />
                            <span className="text-cocoa-300">{a.phone}</span>
                          </span>
                        </label>
                      ))}
                      <label
                        className={cn(
                          'flex cursor-pointer gap-3 border p-4 text-sm',
                          addressId === null ? 'border-cocoa-500 bg-ivory-100' : 'border-cocoa-100',
                        )}
                      >
                        <input
                          type="radio"
                          name="saved-address"
                          checked={addressId === null}
                          onChange={() => setAddressId(null)}
                          className="accent-cocoa-500 mt-1"
                        />
                        Use a different address
                      </label>
                    </fieldset>
                  )}
                  {!savedAddress && (
                    <>
                      <AddressForm
                        value={draft.address}
                        errors={errors.address ?? {}}
                        showEmail={false}
                        onChange={(address) => patch({ address })}
                      />
                      {user && (
                        <label className="mt-5 flex items-center gap-3 text-sm">
                          <input
                            type="checkbox"
                            checked={draft.saveAddress}
                            onChange={(e) => patch({ saveAddress: e.target.checked })}
                            className="accent-cocoa-500 size-4"
                          />
                          Save this address to my account
                        </label>
                      )}
                    </>
                  )}
                  {pinError && (
                    <p role="alert" className="text-danger mt-5 text-sm">
                      {pinError}
                    </p>
                  )}
                  <Actions>
                    <Button variant="ghost" onClick={() => goTo('Information')}>
                      Back
                    </Button>
                    <Button onClick={() => void nextFromAddress()}>Continue to delivery</Button>
                  </Actions>
                </Panel>
              )}

              {step === 'Delivery' && (
                <Panel title="Delivery method">
                  <fieldset className="space-y-3">
                    <legend className="sr-only">Delivery method</legend>
                    {cart.shippingMethods.map((m) => (
                      <label
                        key={m.code}
                        className={cn(
                          'flex gap-3 border p-4 text-sm',
                          !m.available && 'opacity-60',
                          m.code === method ? 'border-cocoa-500 bg-ivory-100' : 'border-cocoa-100',
                          m.available && 'cursor-pointer',
                        )}
                      >
                        <input
                          type="radio"
                          name="delivery"
                          disabled={!m.available}
                          checked={m.code === method}
                          onChange={() => {
                            bag.setShippingMethod(m.code);
                            void bag.refresh(m.code);
                          }}
                          className="accent-cocoa-500 mt-1"
                        />
                        <span className="flex-1">
                          <span className="text-cocoa-600 font-medium">{m.name}</span>
                          {m.description && (
                            <span className="text-cocoa-400 block">{m.description}</span>
                          )}
                          {m.estimatedDays && (
                            <span className="text-cocoa-300 block text-xs">{m.estimatedDays}</span>
                          )}
                          {m.message && !m.free && (
                            <span className="text-danger block text-xs">{m.message}</span>
                          )}
                        </span>
                        <span className="text-cocoa-600">
                          {m.fee === null ? '—' : m.fee === 0 ? 'Free' : formatPrice(m.fee)}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <Actions>
                    <Button variant="ghost" onClick={() => goTo('Address')}>
                      Back
                    </Button>
                    <Button disabled={!method} onClick={() => void nextFromDelivery()}>
                      Review order
                    </Button>
                  </Actions>
                </Panel>
              )}

              {step === 'Review' && addressForOrder && (
                <Panel title="Review your order">
                  <dl className="grid gap-6 text-sm sm:grid-cols-2">
                    <ReviewBlock title="Contact" onEdit={() => goTo('Information')}>
                      {draft.email}
                      <br />
                      {draft.phone}
                    </ReviewBlock>
                    <ReviewBlock title="Ship to" onEdit={() => goTo('Address')}>
                      {addressForOrder.fullName}
                      <br />
                      {addressForOrder.houseNumber}, {addressForOrder.street}
                      {addressForOrder.landmark && <> ({addressForOrder.landmark})</>}
                      <br />
                      {addressForOrder.city}, {addressForOrder.state} {addressForOrder.pincode}
                      <br />
                      India
                    </ReviewBlock>
                    <ReviewBlock title="Delivery" onEdit={() => goTo('Delivery')}>
                      {chosenMethod?.name}
                      {chosenMethod?.estimatedDays && ` · ${chosenMethod.estimatedDays}`}
                      <br />
                      {cart.shipping === 0
                        ? 'Free'
                        : cart.shipping === null
                          ? '—'
                          : formatPrice(cart.shipping)}
                    </ReviewBlock>
                  </dl>
                  <div className="mt-8">
                    <label
                      htmlFor="note"
                      className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] uppercase"
                    >
                      Order note (optional)
                    </label>
                    <textarea
                      id="note"
                      rows={3}
                      maxLength={500}
                      value={draft.note}
                      onChange={(e) => patch({ note: e.target.value })}
                      className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
                    />
                  </div>
                  <Actions>
                    <Button variant="ghost" onClick={() => goTo('Delivery')}>
                      Back
                    </Button>
                    <Button
                      disabled={!cart.canCheckout}
                      onClick={() => {
                        markDone('Review');
                        goTo('Payment');
                      }}
                    >
                      Continue to payment
                    </Button>
                  </Actions>
                </Panel>
              )}

              {step === 'Payment' && (
                <Panel title="Payment method">
                  <fieldset className="space-y-3">
                    <legend className="sr-only">Payment method</legend>
                    {config.paymentMethods.map((m) => (
                      <label
                        key={m.code}
                        className={cn(
                          'flex gap-3 border p-4 text-sm',
                          !m.enabled && 'opacity-60',
                          payment === m.code ? 'border-cocoa-500 bg-ivory-100' : 'border-cocoa-100',
                          m.enabled && 'cursor-pointer',
                        )}
                      >
                        <input
                          type="radio"
                          name="payment"
                          disabled={!m.enabled}
                          checked={payment === m.code}
                          onChange={() => setPayment(m.code)}
                          className="accent-cocoa-500 mt-1"
                        />
                        <span>
                          <span className="text-cocoa-600 font-medium">{m.label}</span>
                          {m.note && <span className="text-cocoa-400 block">{m.note}</span>}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <p className="text-cocoa-400 mt-6 text-sm">
                    You will pay{' '}
                    <span className="text-cocoa-600 font-medium">{formatPrice(cart.total)}</span> on
                    delivery. The total is confirmed by our server when you place the order.
                  </p>
                  {placeError && (
                    <div
                      role="alert"
                      className="border-danger/40 bg-danger/5 mt-6 border p-4 text-sm"
                    >
                      <p className="text-danger font-medium">We couldn’t place your order</p>
                      <p className="text-cocoa-500 mt-1">{placeError.message}</p>
                      {placeError.code === 'LOGIN_REQUIRED' ? (
                        <Link
                          href="/account?next=/checkout"
                          className="mt-2 inline-block underline underline-offset-4"
                        >
                          Sign in
                        </Link>
                      ) : (
                        <Link
                          href="/cart"
                          className="mt-2 inline-block underline underline-offset-4"
                        >
                          Review your bag
                        </Link>
                      )}
                    </div>
                  )}
                  <Actions>
                    <Button variant="ghost" onClick={() => goTo('Review')} disabled={submitting}>
                      Back
                    </Button>
                    <Button
                      size="lg"
                      loading={submitting}
                      disabled={
                        !cart.canCheckout ||
                        !config.paymentMethods.some((m) => m.code === payment && m.enabled)
                      }
                      onClick={() => void placeOrder()}
                    >
                      Place order · {formatPrice(cart.total)}
                    </Button>
                  </Actions>
                </Panel>
              )}
            </>
          )}
        </div>

        <aside className="order-1 lg:order-2">
          <details
            ref={summaryRef}
            className="bg-ivory-100 border-cocoa-100 group border p-6 lg:sticky lg:top-40"
            id="summary"
          >
            <summary className="font-display text-cocoa-600 flex cursor-pointer list-none items-center justify-between text-2xl lg:pointer-events-none [&::-webkit-details-marker]:hidden">
              Order summary
              <span className="text-cocoa-400 font-sans text-sm lg:hidden">
                {formatPrice(cart.total)}
              </span>
            </summary>
            <div className="mt-6">
              <OrderSummary cart={cart} />
              <Link
                href="/cart"
                className="text-cocoa-400 mt-3 flex min-h-10 items-center text-xs underline underline-offset-4"
              >
                Edit bag
              </Link>
            </div>
          </details>
        </aside>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-cocoa-100 bg-ivory-50 border p-6 sm:p-8">
      <h2 className="mb-6 text-3xl">{title}</h2>
      {children}
    </section>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">{children}</div>
  );
}

function ReviewBlock({
  title,
  children,
  onEdit,
}: {
  title: string;
  children: ReactNode;
  onEdit: () => void;
}) {
  return (
    <div>
      <dt className="tracking-luxe text-cocoa-300 flex items-center justify-between text-[11px] uppercase">
        {title}
        <button
          type="button"
          onClick={onEdit}
          className="text-cocoa-500 -my-2 inline-flex min-h-9 items-center normal-case underline underline-offset-4"
        >
          Edit
        </button>
      </dt>
      <dd className="text-cocoa-500 mt-2 leading-relaxed">{children}</dd>
    </div>
  );
}
