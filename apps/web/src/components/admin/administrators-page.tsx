'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AdminShell, roleLabel } from '@/components/admin/admin-shell';
import { useReauth } from '@/components/admin/auth/use-reauth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { adminFetch } from '@/lib/admin-session';
import { ApiRequestError } from '@/lib/api';

interface Admin {
  id: string;
  name: string;
  email: string;
  role: string;
  status: 'ACTIVE' | 'DISABLED' | 'SETUP_PENDING';
  twoFactor: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}
interface Invitation {
  id: string;
  name: string;
  email: string;
  role: string;
  status: 'PENDING' | 'EXPIRED' | 'CANCELLED';
  expiresAt: string;
  invitedBy: string | null;
}
interface ActivityRow {
  id: string;
  action: string;
  result: string | null;
  createdAt: string;
  ip: string | null;
}

const ROLES = ['SUPER_ADMIN', 'FULL_ADMIN', 'PRODUCT_ADMIN', 'ORDER_ADMIN', 'CONTENT_ADMIN'] as const;
const PERMISSION_SUMMARY: Record<string, string> = {
  SUPER_ADMIN: 'Everything, including administrators, roles and audit logs',
  FULL_ADMIN: 'Operations: products, orders, reviews, homepage, settings (no admin management)',
  PRODUCT_ADMIN: 'Products, variants, pricing, inventory, collections, product media',
  ORDER_ADMIN: 'Orders, COD, shipping and tracking, cancellations, returns, refunds',
  CONTENT_ADMIN: 'Homepage CMS, banners, announcements, hero media',
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');
const message = (e: unknown) => (e instanceof ApiRequestError ? e.message : e instanceof Error ? e.message : 'Something went wrong');
const STATUS_LABEL = { ACTIVE: 'Active', DISABLED: 'Disabled', SETUP_PENDING: '2FA setup pending' } as const;

export function AdministratorsPage() {
  return (
    <AdminShell title="Administrators" requires="administrators.manage">
      {(me) => <Manager meId={me.id} />}
    </AdminShell>
  );
}

function Manager({ meId }: { meId: string }) {
  const toast = useToast();
  const { guard, dialog } = useReauth();
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviting, setInviting] = useState(false);
  const [activity, setActivity] = useState<{ admin: Admin; rows: ActivityRow[] }>();
  const [confirm, setConfirm] = useState<{ text: string; run: () => Promise<void> }>();

  const load = useCallback(async () => {
    const res = await adminFetch<{ admins: Admin[]; invitations: Invitation[] }>('/admin/administrators');
    setAdmins(res.admins);
    setInvitations(res.invitations);
  }, []);
  useEffect(() => {
    load().catch((e) => toast.error('Could not load administrators', message(e)));
  }, [load, toast]);

  /** Runs a sensitive change, asking for password + code first when the session is not fresh. */
  const act = (label: string, fn: () => Promise<unknown>) => async () => {
    try {
      await guard(fn);
      toast.success(label);
      await load();
    } catch (e) {
      if (e instanceof Error && e.message === 'Cancelled') return;
      toast.error('Could not complete that', message(e));
    }
  };
  const patch = (id: string, body: object) => adminFetch(`/admin/administrators/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  const post = (path: string) => adminFetch(path, { method: 'POST' });

  return (
    <div className="space-y-12">
      {dialog}
      <div className="flex justify-end">
        <Button onClick={() => setInviting(true)}>Invite administrator</Button>
      </div>

      <section aria-labelledby="admins-h">
        <h2 id="admins-h" className="text-2xl">Administrators</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="text-cocoa-300 border-b text-[11px] uppercase tracking-wide">
                <th className="py-2">Name</th><th>Email</th><th>Role</th><th>Status</th><th>2FA</th><th>Created</th><th>Last sign-in</th><th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {admins.map((a) => (
                <tr key={a.id} className="border-cocoa-100 border-b align-top" data-admin={a.email}>
                  <td className="py-3">{a.name}{a.id === meId && <span className="text-cocoa-300 ml-1 text-xs">(you)</span>}</td>
                  <td>{a.email}</td>
                  <td>
                    <RoleSelect admin={a} disabled={a.id === meId} onChange={(role) => void act('Role updated', () => patch(a.id, { role }))()} />
                  </td>
                  <td>{STATUS_LABEL[a.status]}</td>
                  <td>{a.twoFactor ? 'On' : 'Not set up'}</td>
                  <td>{when(a.createdAt)}</td>
                  <td>{when(a.lastLoginAt)}</td>
                  <td className="space-x-3 whitespace-nowrap text-xs">
                    {a.id !== meId && (
                      <>
                        {a.status === 'DISABLED' ? (
                          <button className="underline" onClick={act('Account activated', () => patch(a.id, { isActive: true }))}>Activate</button>
                        ) : (
                          <button className="underline" onClick={() => setConfirm({ text: `Disable ${a.email}? They are signed out immediately.`, run: act('Account disabled', () => patch(a.id, { isActive: false })) })}>Disable</button>
                        )}
                        <button className="underline" onClick={() => setConfirm({ text: `Sign ${a.email} out of every session?`, run: act('Sessions revoked', () => post(`/admin/administrators/${a.id}/revoke-sessions`)) })}>Revoke sessions</button>
                        {a.role !== 'SUPER_ADMIN' && (
                          <button className="underline" onClick={() => setConfirm({ text: `Start recovery for ${a.email}? Their password and authenticator stop working, and they get an e-mailed link to set both up again.`, run: act('Recovery e-mail sent', () => post(`/admin/administrators/${a.id}/recovery`)) })}>Recover</button>
                        )}
                      </>
                    )}
                    <button className="underline" onClick={async () => setActivity({ admin: a, rows: await adminFetch<ActivityRow[]>(`/admin/administrators/${a.id}/activity`).catch(() => []) })}>Activity</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="inv-h">
        <h2 id="inv-h" className="text-2xl">Invitations</h2>
        {invitations.length === 0 ? (
          <p className="text-cocoa-300 mt-3 text-sm">No pending invitations.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="text-cocoa-300 border-b text-[11px] uppercase tracking-wide"><th className="py-2">Name</th><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th /></tr>
              </thead>
              <tbody>
                {invitations.map((i) => (
                  <tr key={i.id} className="border-cocoa-100 border-b" data-invitation={i.email}>
                    <td className="py-3">{i.name}</td><td>{i.email}</td><td>{roleLabel(i.role)}</td>
                    <td>{i.status === 'PENDING' ? 'Pending' : i.status === 'EXPIRED' ? 'Expired' : 'Cancelled'}</td>
                    <td>{when(i.expiresAt)}</td>
                    <td className="space-x-3 text-xs">
                      {i.status !== 'CANCELLED' && <button className="underline" onClick={act('Invitation re-sent', () => post(`/admin/administrators/invitations/${i.id}/resend`))}>Resend</button>}
                      {i.status === 'PENDING' && <button className="underline" onClick={act('Invitation cancelled', () => adminFetch(`/admin/administrators/invitations/${i.id}`, { method: 'DELETE' }))}>Cancel</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="roles-h">
        <h2 id="roles-h" className="text-2xl">What each role can do</h2>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          {ROLES.map((r) => (
            <div key={r} className="border-cocoa-100 border p-4"><dt className="font-medium">{roleLabel(r)}</dt><dd className="text-cocoa-400 mt-1">{PERMISSION_SUMMARY[r]}</dd></div>
          ))}
        </dl>
      </section>

      <InviteModal open={inviting} onClose={() => setInviting(false)} onInvite={(b) => act('Invitation sent', async () => { await adminFetch('/admin/administrators/invitations', { method: 'POST', body: JSON.stringify(b) }); setInviting(false); })()} />

      <Modal open={!!activity} onClose={() => setActivity(undefined)} title={activity ? `Activity: ${activity.admin.name}` : 'Activity'}>
        {activity?.rows.length ? (
          <ul className="max-h-80 space-y-2 overflow-y-auto text-xs">
            {activity.rows.map((r) => (<li key={r.id} className="border-cocoa-100 border-b pb-2"><strong>{r.action}</strong> · {r.result ?? '—'}<br /><span className="text-cocoa-300">{when(r.createdAt)} · {r.ip ?? 'no IP'}</span></li>))}
          </ul>
        ) : (<p className="text-cocoa-300">No recorded activity.</p>)}
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(undefined)} title="Are you sure?" footer={<><Button variant="ghost" onClick={() => setConfirm(undefined)}>Cancel</Button><Button onClick={() => { const c = confirm; setConfirm(undefined); void c?.run(); }}>Confirm</Button></>}>
        <p>{confirm?.text}</p>
      </Modal>
    </div>
  );
}

function RoleSelect({ admin, disabled, onChange }: { admin: Admin; disabled: boolean; onChange: (role: string) => void }) {
  const legacy = !ROLES.includes(admin.role as (typeof ROLES)[number]);
  return (
    <select aria-label={`Role for ${admin.email}`} value={admin.role} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="border-cocoa-100 bg-ivory-50 h-9 border px-2 text-sm">
      {legacy && <option value={admin.role} disabled>{roleLabel(admin.role)} (legacy)</option>}
      {ROLES.map((r) => (<option key={r} value={r}>{roleLabel(r)}</option>))}
    </select>
  );
}

function InviteModal({ open, onClose, onInvite }: { open: boolean; onClose: () => void; onInvite: (b: { name: string; email: string; role: string }) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>('ORDER_ADMIN');
  function submit(e: FormEvent) {
    e.preventDefault();
    onInvite({ name: name.trim(), email: email.trim(), role });
  }
  return (
    <Modal open={open} onClose={onClose} title="Invite administrator">
      <form onSubmit={submit} className="space-y-4">
        <Input label="Name" name="invite-name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label="Email" name="invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label className="block">
          <span className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">Role</span>
          <select name="invite-role" value={role} onChange={(e) => setRole(e.target.value)} className="border-cocoa-100 bg-ivory-50 h-12 w-full border px-3 text-sm">
            {ROLES.map((r) => (<option key={r} value={r}>{roleLabel(r)}</option>))}
          </select>
          <span className="text-cocoa-300 mt-1.5 block text-xs">{PERMISSION_SUMMARY[role]}</span>
        </label>
        <p className="text-cocoa-300 text-xs">They receive a single-use link, valid for 24 hours, to choose a password and set up two-factor authentication.</p>
        <Button type="submit" className="w-full">Send invitation</Button>
      </form>
    </Modal>
  );
}
