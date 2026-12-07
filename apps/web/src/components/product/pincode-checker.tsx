'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { DeliveryCheck } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/lib/cn';
import { clientFetch, errorMessage } from '@/lib/client-api';

const KEY = 'aureva:pincode';

/** Delivery PIN code checker. Shows only what the shipping configuration actually says. */
export function PincodeChecker() {
  const [pin, setPin] = useState('');
  const [state, setState] = useState<
    | { s: 'idle' }
    | { s: 'loading' }
    | { s: 'ok'; data: DeliveryCheck }
    | { s: 'error'; message: string }
  >({ s: 'idle' });

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(KEY);
      if (saved && /^[1-9]\d{5}$/.test(saved)) setPin(saved);
    } catch {
      /* ignore */
    }
  }, []);

  async function check(e: FormEvent) {
    e.preventDefault();
    if (!/^[1-9]\d{5}$/.test(pin)) {
      return setState({ s: 'error', message: 'Enter a valid 6-digit PIN code.' });
    }
    setState({ s: 'loading' });
    try {
      const data = await clientFetch<DeliveryCheck>(`/delivery/check?pincode=${pin}`);
      try {
        window.localStorage.setItem(KEY, pin);
      } catch {
        /* ignore */
      }
      setState({ s: 'ok', data });
    } catch (err) {
      setState({ s: 'error', message: errorMessage(err, 'We could not check that PIN code.') });
    }
  }

  return (
    <section aria-labelledby="pin-title" className="border-cocoa-100 mt-8 border p-5">
      <h2 id="pin-title" className="tracking-luxe text-cocoa-400 text-[11px] font-medium uppercase">
        Check delivery
      </h2>
      <form onSubmit={check} noValidate className="mt-3 flex gap-2">
        <label className="flex-1">
          <span className="sr-only">PIN code</span>
          <input
            value={pin}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={6}
            placeholder="Enter PIN code"
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            aria-invalid={state.s === 'error'}
            aria-describedby="pin-result"
            className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-11 w-full border px-3 text-sm focus:outline-none"
          />
        </label>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          className="h-11"
          loading={state.s === 'loading'}
        >
          Check
        </Button>
      </form>

      <div id="pin-result" aria-live="polite" className="mt-3 text-sm">
        {state.s === 'error' && (
          <p role="alert" className="text-danger">
            {state.message}
          </p>
        )}
        {state.s === 'ok' && (
          <div className="text-cocoa-500 space-y-1">
            <p>
              <span className={state.data.deliverable ? 'text-success' : 'text-danger'}>●</span>{' '}
              {state.data.message}
            </p>
            {state.data.methods.map((m) => (
              <p key={m.name} className="text-cocoa-400 text-xs">
                {m.name}
                {m.estimatedDays ? ` · ${m.estimatedDays}` : ''}
                {m.freeAbove !== null && ` · free on orders of ${formatPrice(m.freeAbove)} or more`}
                {m.fee !== null && ` · ${formatPrice(m.fee)} otherwise`}
              </p>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
