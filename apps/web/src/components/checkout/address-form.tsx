'use client';

import { useEffect, useRef } from 'react';
import { ADDRESS_TYPES, INDIAN_STATES, addressSchema } from '@aureva/shared';
import type { AddressType } from '@aureva/shared';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

export interface AddressFields {
  fullName: string;
  phone: string;
  email: string;
  houseNumber: string;
  street: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  country: 'IN';
  addressType: AddressType;
  /** Only used by the saved-address form. */
  isDefault?: boolean;
}

export const EMPTY_ADDRESS: AddressFields = {
  fullName: '',
  phone: '',
  email: '',
  houseNumber: '',
  street: '',
  landmark: '',
  city: '',
  state: '',
  pincode: '',
  country: 'IN',
  addressType: 'HOME',
};

export type AddressErrors = Partial<Record<keyof AddressFields, string>>;

/** Validate with the same Zod schema the server uses; returns per-field messages. */
export function validateAddress(a: AddressFields): AddressErrors {
  const res = addressSchema.safeParse(a);
  if (res.success) return {};
  const errors: AddressErrors = {};
  for (const issue of res.error.issues) {
    const key = issue.path[0] as keyof AddressFields;
    errors[key] ??= issue.message;
  }
  return errors;
}

const TYPE_LABEL: Record<AddressType, string> = { HOME: 'Home', WORK: 'Work', OTHER: 'Other' };

export function AddressForm({
  value,
  errors,
  onChange,
  showEmail = false,
  showType = true,
  showDefault = false,
}: {
  value: AddressFields;
  errors: AddressErrors;
  onChange: (next: AddressFields) => void;
  /** Delivery addresses do not need an e-mail; kept only for callers that still collect one. */
  showEmail?: boolean;
  showType?: boolean;
  /** Offer "set as my default address" (saved-address form). */
  showDefault?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const set = <K extends keyof AddressFields>(k: K, v: AddressFields[K]) =>
    onChange({ ...value, [k]: v });

  // When validation fails, bring the first problem into view and focus it, so a failed submit is
  // never silent (the Save button is usually far below the offending field).
  const errorKey = Object.keys(errors).join('|');
  useEffect(() => {
    if (!errorKey) return;
    const el = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.focus({ preventScroll: true });
  }, [errorKey]);

  const count = Object.keys(errors).length;

  return (
    <div ref={root}>
      {count > 0 && (
        <p
          role="alert"
          className="border-danger/30 bg-danger/5 text-danger mb-5 border px-4 py-3 text-sm"
        >
          Please correct {count === 1 ? 'the highlighted field' : `${count} highlighted fields`} to
          continue.
        </p>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <Input
          label="Full name"
          name="fullName"
          autoComplete="name"
          value={value.fullName}
          error={errors.fullName}
          onChange={(e) => set('fullName', e.target.value)}
        />
        <Input
          label="Mobile number"
          name="phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={10}
          value={value.phone}
          error={errors.phone}
          hint="10-digit Indian mobile number"
          onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))}
        />
        {showEmail && (
          <div className="sm:col-span-2">
            <Input
              label="Email (optional)"
              name="email"
              type="email"
              autoComplete="email"
              value={value.email}
              error={errors.email}
              onChange={(e) => set('email', e.target.value)}
            />
          </div>
        )}
        <Input
          label="House / flat / building"
          name="houseNumber"
          autoComplete="address-line1"
          value={value.houseNumber}
          error={errors.houseNumber}
          onChange={(e) => set('houseNumber', e.target.value)}
        />
        <Input
          label="Street / area / locality"
          name="street"
          autoComplete="address-line2"
          value={value.street}
          error={errors.street}
          onChange={(e) => set('street', e.target.value)}
        />
        <div className="sm:col-span-2">
          <Input
            label="Landmark (optional)"
            name="landmark"
            value={value.landmark}
            error={errors.landmark}
            hint="e.g. near the temple, opposite the park"
            onChange={(e) => set('landmark', e.target.value)}
          />
        </div>
        <Input
          label="City"
          name="city"
          autoComplete="address-level2"
          value={value.city}
          error={errors.city}
          onChange={(e) => set('city', e.target.value)}
        />
        <div>
          <label
            htmlFor="state"
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            State
          </label>
          <select
            id="state"
            name="state"
            autoComplete="address-level1"
            value={value.state}
            aria-invalid={!!errors.state}
            onChange={(e) => set('state', e.target.value)}
            className={cn(
              'border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 h-12 w-full border px-3 text-sm focus:outline-none',
              errors.state && 'border-danger',
            )}
          >
            <option value="">Select state</option>
            {INDIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {errors.state && (
            <p role="alert" className="text-danger mt-1.5 text-xs">
              {errors.state}
            </p>
          )}
        </div>
        <Input
          label="PIN code"
          name="pincode"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={6}
          value={value.pincode}
          error={errors.pincode}
          onChange={(e) => set('pincode', e.target.value.replace(/\D/g, ''))}
        />
        <Input
          label="Country"
          name="country"
          value="India"
          readOnly
          disabled
          hint="We currently ship within India"
        />

        {showType && (
          <fieldset className="sm:col-span-2">
            <legend className="tracking-luxe text-cocoa-400 mb-2 text-[11px] font-medium uppercase">
              Address type
            </legend>
            <div className="flex gap-2">
              {ADDRESS_TYPES.map((t) => (
                <label
                  key={t}
                  className={cn(
                    'tracking-luxe cursor-pointer border px-5 py-2.5 text-[11px] font-medium uppercase transition-colors',
                    value.addressType === t
                      ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                      : 'border-cocoa-100 text-cocoa-500 hover:border-champagne-400',
                  )}
                >
                  <input
                    type="radio"
                    name="addressType"
                    value={t}
                    checked={value.addressType === t}
                    onChange={() => set('addressType', t)}
                    className="sr-only"
                  />
                  {TYPE_LABEL[t]}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {showDefault && (
          <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={!!value.isDefault}
              onChange={(e) => set('isDefault', e.target.checked)}
              className="accent-cocoa-500 size-4"
            />
            Set as my default address
          </label>
        )}
      </div>
    </div>
  );
}
