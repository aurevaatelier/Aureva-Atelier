'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { AddressView } from '@aureva/shared';
import {
  AddressForm,
  EMPTY_ADDRESS,
  validateAddress,
  type AddressErrors,
  type AddressFields,
} from '@/components/checkout/address-form';
import { PageShell, RequireSignIn } from '@/components/account/orders/order-ui';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { clientFetch, errorMessage } from '@/lib/client-api';

const TYPE_LABEL = { HOME: 'Home', WORK: 'Work', OTHER: 'Other' } as const;

export function AddressesPage() {
  return (
    <RequireSignIn>
      <Addresses />
    </RequireSignIn>
  );
}

function toFields(a: AddressView): AddressFields {
  return {
    fullName: a.fullName,
    phone: a.phone,
    email: a.email ?? '',
    houseNumber: a.houseNumber,
    street: a.street,
    landmark: a.landmark ?? '',
    city: a.city,
    state: a.state,
    pincode: a.pincode,
    country: 'IN',
    addressType: a.addressType ?? 'HOME',
    isDefault: a.isDefault,
  };
}

function Addresses() {
  const toast = useToast();
  const [items, setItems] = useState<AddressView[] | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<AddressFields>(EMPTY_ADDRESS);
  const [errors, setErrors] = useState<AddressErrors>({});
  const [formError, setFormError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<AddressView | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const load = useCallback(async () => {
    try {
      setLoadError(undefined);
      setItems((await clientFetch<{ items: AddressView[] }>('/addresses')).items);
    } catch (e) {
      setLoadError(errorMessage(e, 'We could not load your addresses.'));
      setItems((cur) => cur ?? []);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  function startEdit(a: AddressView | null) {
    setErrors({});
    setFormError(undefined);
    setEditing(a ? a.id : 'new');
    // The first address a customer saves is always their default.
    setForm(a ? toFields(a) : { ...EMPTY_ADDRESS, isDefault: (items?.length ?? 0) === 0 });
    requestAnimationFrame(() =>
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError(undefined);
    const errs = validateAddress(form);
    if (Object.keys(errs).length) return setErrors(errs);
    setErrors({});
    setSaving(true);
    try {
      const { email, ...rest } = form;
      await clientFetch(editing === 'new' ? '/addresses' : `/addresses/${editing}`, {
        method: editing === 'new' ? 'POST' : 'PATCH',
        body: JSON.stringify({ ...rest, ...(email ? { email } : {}) }),
      });
      toast.success(editing === 'new' ? 'Address saved' : 'Address updated');
      setEditing(null);
      await load();
    } catch (err) {
      // Never fake success: show exactly what the server said and keep the form open.
      setFormError(errorMessage(err, 'We could not save this address. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function makeDefault(a: AddressView) {
    setBusyId(a.id);
    try {
      await clientFetch(`/addresses/${a.id}/default`, { method: 'POST' });
      toast.success('Default address updated');
      await load();
    } catch (err) {
      toast.error('Could not update default', errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await clientFetch(`/addresses/${toDelete.id}`, { method: 'DELETE' });
      toast.success('Address deleted');
      setToDelete(null);
      await load();
    } catch (err) {
      toast.error('Could not delete address', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageShell eyebrow="My account" title="My addresses">
      <div className="-mt-4 mb-8 flex flex-wrap items-center justify-between gap-4">
        <p className="text-cocoa-400 max-w-md text-sm">
          Saved addresses are used at checkout. Orders you have already placed keep their original
          delivery address, whatever you change here.
        </p>
        {editing === null && (
          <Button variant="secondary" size="sm" onClick={() => startEdit(null)}>
            Add new address
          </Button>
        )}
      </div>

      {editing !== null && (
        <form
          ref={formRef}
          onSubmit={save}
          noValidate
          aria-label={editing === 'new' ? 'Add a new address' : 'Edit address'}
          className="border-cocoa-100 bg-ivory-50 mb-10 border p-5 sm:p-8"
        >
          <h2 className="mb-6 text-2xl">{editing === 'new' ? 'New address' : 'Edit address'}</h2>
          <AddressForm value={form} errors={errors} onChange={setForm} showDefault />
          {formError && (
            <p
              role="alert"
              className="border-danger/30 bg-danger/5 text-danger mt-6 border px-4 py-3 text-sm"
            >
              {formError}
            </p>
          )}
          <div className="mt-8 flex flex-col-reverse justify-end gap-3 sm:flex-row">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(null)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save address
            </Button>
          </div>
        </form>
      )}

      {loadError && (
        <div className="mb-6 space-y-3">
          <p role="alert" className="text-danger text-sm">
            {loadError}
          </p>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}

      {items === null && (
        <div className="grid gap-4 sm:grid-cols-2" role="status" aria-label="Loading addresses">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      )}

      {items && items.length === 0 && editing === null && !loadError && (
        <div className="border-cocoa-100 border px-6 py-14 text-center">
          <p className="font-display text-2xl">No saved addresses yet</p>
          <p className="text-cocoa-400 mt-2 text-sm">Add one to make checkout quicker.</p>
          <Button className="mt-6" onClick={() => startEdit(null)}>
            Add your first address
          </Button>
        </div>
      )}

      <ul className="grid gap-4 sm:grid-cols-2">
        {items?.map((a) => (
          <li
            key={a.id}
            data-address={a.id}
            className={cn(
              'relative flex flex-col border p-5 text-sm',
              a.isDefault
                ? 'border-champagne-500 bg-champagne-50/60'
                : 'border-cocoa-100 bg-ivory-50',
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="tracking-luxe bg-ivory-300 text-cocoa-500 px-2 py-0.5 text-[10px] font-medium uppercase">
                {TYPE_LABEL[a.addressType ?? 'HOME']}
              </span>
              {a.isDefault && (
                <span className="tracking-luxe bg-champagne-400 text-cocoa-800 px-2 py-0.5 text-[10px] font-medium uppercase">
                  Default
                </span>
              )}
            </div>
            <p className="text-cocoa-600 mt-3 font-medium">{a.fullName}</p>
            <p className="text-cocoa-400 mt-1.5 flex-1 leading-relaxed">
              {a.houseNumber}, {a.street}
              {a.landmark && <> ({a.landmark})</>}
              <br />
              {a.city}, {a.state} {a.pincode}
              <br />
              India
            </p>
            <p className="text-cocoa-500 mt-2">Mobile: {a.phone}</p>
            <div className="border-cocoa-100 mt-4 flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-xs">
              <button
                type="button"
                onClick={() => startEdit(a)}
                className="min-h-8 underline underline-offset-4"
              >
                Edit
              </button>
              {!a.isDefault && (
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => void makeDefault(a)}
                  className="min-h-8 underline underline-offset-4 disabled:opacity-50"
                >
                  Set as default
                </button>
              )}
              <button
                type="button"
                onClick={() => setToDelete(a)}
                className="text-danger min-h-8 underline underline-offset-4"
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>

      <Modal
        open={toDelete !== null}
        onClose={() => (deleting ? undefined : setToDelete(null))}
        title="Delete this address?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setToDelete(null)} disabled={deleting}>
              Keep it
            </Button>
            <Button onClick={() => void confirmDelete()} loading={deleting}>
              Delete address
            </Button>
          </>
        }
      >
        {toDelete && (
          <p className="text-cocoa-400">
            {toDelete.fullName}, {toDelete.houseNumber}, {toDelete.street}, {toDelete.city}{' '}
            {toDelete.pincode}.<br />
            Orders already placed are not affected.
          </p>
        )}
      </Modal>
    </PageShell>
  );
}
