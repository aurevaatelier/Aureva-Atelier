'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError } from '@/lib/api';
import { paiseToRupees, rupeesToPaise } from '@/lib/catalog';
import { formatPrice } from '@/lib/cn';

type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

interface ShippingMethod {
  id: string;
  code: string;
  name: string;
  fee: number | null;
  freeAboveAmount: number | null;
}
interface CouponRow {
  id: string;
  code: string;
  description: string | null;
  discountType: 'PERCENTAGE' | 'FIXED';
  discountValue: number;
  maxDiscount: number | null;
  minOrderAmount: number | null;
  usageLimit: number | null;
  usedCount: number;
  perUserLimit: number | null;
  expiresAt: string | null;
  isActive: boolean;
}

const msg = (e: unknown) => (e instanceof ApiRequestError ? e.message : 'Request failed');

/** Shipping rates and coupons. Nothing here is pre-filled: the business decides every value. */
export function CommercePanel({ call }: { call: Call }) {
  return (
    <div className="mt-16 space-y-12">
      <Shipping call={call} />
      <DeliveryRules call={call} />
      <Coupons call={call} />
    </div>
  );
}

function Shipping({ call }: { call: Call }) {
  const toast = useToast();
  const [methods, setMethods] = useState<ShippingMethod[]>([]);
  const load = useCallback(async () => {
    setMethods((await call<{ items: ShippingMethod[] }>('/admin/shipping-methods')).items);
  }, [call]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  return (
    <section className="border-cocoa-100 bg-ivory-50 border p-6 sm:p-8">
      <h2 className="text-3xl">Shipping rates</h2>
      <p className="text-cocoa-300 mt-1 text-xs">
        Until a fee is set, orders below the free-shipping amount cannot be placed.
      </p>
      {methods.map((m) => (
        <ShippingRow key={m.id} m={m} call={call} onSaved={load} toast={toast} />
      ))}
    </section>
  );
}

function ShippingRow({
  m,
  call,
  onSaved,
  toast,
}: {
  m: ShippingMethod;
  call: Call;
  onSaved: () => Promise<void>;
  toast: ReturnType<typeof useToast>;
}) {
  const [fee, setFee] = useState(paiseToRupees(m.fee));
  const [free, setFree] = useState(paiseToRupees(m.freeAboveAmount));
  const [error, setError] = useState<string>();
  async function save(e: FormEvent) {
    e.preventDefault();
    const f = rupeesToPaise(fee);
    const t = rupeesToPaise(free);
    if (f === 'invalid' || t === 'invalid') return setError('Enter amounts in rupees');
    setError(undefined);
    try {
      await call(`/admin/shipping-methods/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fee: f, freeAboveAmount: t }),
      });
      toast.success('Shipping saved', m.name);
      await onSaved();
    } catch (err) {
      setError(msg(err));
    }
  }
  return (
    <form
      onSubmit={save}
      className="mt-6 grid max-w-2xl items-start gap-4 sm:grid-cols-[1fr_1fr_auto]"
    >
      <Input
        label={`${m.name}: fee (₹)`}
        inputMode="decimal"
        value={fee}
        placeholder="Not set"
        onChange={(e) => setFee(e.target.value)}
      />
      <Input
        label="Free above (₹)"
        inputMode="decimal"
        value={free}
        placeholder="Never"
        error={error}
        onChange={(e) => setFree(e.target.value)}
      />
      <Button type="submit" className="mt-7 h-12">
        Save
      </Button>
    </form>
  );
}

interface DeliveryRulesValue {
  codEnabled: boolean;
  allowedPinPrefixes: string[];
  blockedPinPrefixes: string[];
}

const toList = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

function DeliveryRules({ call }: { call: Call }) {
  const toast = useToast();
  const [cod, setCod] = useState(true);
  const [allowed, setAllowed] = useState('');
  const [blocked, setBlocked] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    void call<DeliveryRulesValue>('/admin/delivery-settings')
      .then((v) => {
        setCod(v.codEnabled);
        setAllowed(v.allowedPinPrefixes.join(', '));
        setBlocked(v.blockedPinPrefixes.join(', '));
        setLoaded(true);
      })
      .catch((e) => setError(msg(e)));
  }, [call]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await call('/admin/delivery-settings', {
        method: 'PUT',
        body: JSON.stringify({
          codEnabled: cod,
          allowedPinPrefixes: toList(allowed),
          blockedPinPrefixes: toList(blocked),
        }),
      });
      toast.success('Delivery rules saved');
    } catch (err) {
      setError(msg(err));
    }
  }

  return (
    <section className="border-cocoa-100 bg-ivory-50 border p-6 sm:p-8">
      <h2 className="text-3xl">Delivery rules</h2>
      <p className="text-cocoa-300 mt-1 text-xs">
        Enter whole PIN codes or their first digits, separated by commas. Before dispatching any
        order, still confirm that your courier covers the address.
      </p>
      <form onSubmit={save} className="mt-6 max-w-2xl space-y-4">
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={cod}
            onChange={(e) => setCod(e.target.checked)}
            className="accent-cocoa-500 size-4"
          />
          Accept Cash on Delivery orders (switching this off pauses all new orders)
        </label>
        <Input
          label="Deliver only to (leave empty for all of India)"
          value={allowed}
          onChange={(e) => setAllowed(e.target.value)}
        />
        <Input
          label="Never deliver to"
          value={blocked}
          onChange={(e) => setBlocked(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!loaded}>
          Save delivery rules
        </Button>
      </form>
    </section>
  );
}

function Coupons({ call }: { call: Call }) {
  const toast = useToast();
  const [rows, setRows] = useState<CouponRow[]>([]);
  const [error, setError] = useState<string>();
  const [form, setForm] = useState({
    code: '',
    type: 'PERCENTAGE',
    value: '',
    max: '',
    min: '',
    limit: '',
    perUser: '',
    expires: '',
  });
  const load = useCallback(async () => {
    setRows((await call<{ items: CouponRow[] }>('/admin/coupons')).items);
  }, [call]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    const pct = form.type === 'PERCENTAGE';
    const value = pct ? Number(form.value) : rupeesToPaise(form.value);
    const max = rupeesToPaise(form.max);
    const min = rupeesToPaise(form.min);
    if (
      value === null ||
      value === 'invalid' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      max === 'invalid' ||
      min === 'invalid'
    ) {
      return setError('Check the amounts (rupees for fixed discounts, whole percent otherwise)');
    }
    setError(undefined);
    try {
      await call('/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: form.code,
          discountType: form.type,
          discountValue: value,
          maxDiscount: pct ? max : null,
          minOrderAmount: min,
          usageLimit: form.limit ? Number(form.limit) : null,
          perUserLimit: form.perUser ? Number(form.perUser) : null,
          expiresAt: form.expires ? new Date(form.expires).toISOString() : null,
        }),
      });
      toast.success('Coupon created', form.code.toUpperCase());
      setForm({
        ...form,
        code: '',
        value: '',
        max: '',
        min: '',
        limit: '',
        perUser: '',
        expires: '',
      });
      await load();
    } catch (err) {
      setError(msg(err));
    }
  }

  const f = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
  });

  return (
    <section className="border-cocoa-100 bg-ivory-50 border p-6 sm:p-8">
      <h2 className="text-3xl">Coupons</h2>
      <form onSubmit={create} className="mt-6 grid gap-4 sm:grid-cols-4">
        <Input label="Code" {...f('code')} />
        <label className="block">
          <span className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">
            Type
          </span>
          <select
            {...f('type')}
            className="border-cocoa-100 bg-ivory-50 h-12 w-full border px-3 text-sm"
          >
            <option value="PERCENTAGE">Percentage</option>
            <option value="FIXED">Fixed amount</option>
          </select>
        </label>
        <Input
          label={form.type === 'PERCENTAGE' ? 'Percent off' : 'Amount off (₹)'}
          inputMode="decimal"
          {...f('value')}
        />
        <Input label="Max discount (₹)" inputMode="decimal" placeholder="None" {...f('max')} />
        <Input label="Min order (₹)" inputMode="decimal" placeholder="None" {...f('min')} />
        <Input label="Total uses" inputMode="numeric" placeholder="Unlimited" {...f('limit')} />
        <Input
          label="Uses per customer"
          inputMode="numeric"
          placeholder="Unlimited"
          {...f('perUser')}
        />
        <Input label="Expires" type="date" {...f('expires')} />
        <div className="sm:col-span-4">
          {error && (
            <p role="alert" className="text-danger mb-3 text-sm">
              {error}
            </p>
          )}
          <Button type="submit">Create coupon</Button>
        </div>
      </form>

      <ul className="divide-cocoa-100 mt-8 divide-y text-sm">
        {rows.length === 0 && <li className="text-cocoa-300 py-3">No coupons yet.</li>}
        {rows.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <span className="text-cocoa-600 font-medium">{c.code}</span>{' '}
              <span className="text-cocoa-400">
                {c.discountType === 'PERCENTAGE'
                  ? `${c.discountValue}%`
                  : formatPrice(c.discountValue)}{' '}
                off
                {c.minOrderAmount !== null && ` · min ${formatPrice(c.minOrderAmount)}`}
                {c.usageLimit !== null && ` · ${c.usedCount}/${c.usageLimit} used`}
                {c.expiresAt && ` · expires ${new Date(c.expiresAt).toLocaleDateString('en-IN')}`}
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await call(`/admin/coupons/${c.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ isActive: !c.isActive }),
                  });
                  await load();
                } catch (err) {
                  toast.error('Could not update', msg(err));
                }
              }}
              className="text-xs underline underline-offset-4"
            >
              {c.isActive ? 'Deactivate' : 'Activate'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
