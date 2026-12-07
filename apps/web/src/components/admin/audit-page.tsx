'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { Button } from '@/components/ui/button';
import { adminFetch } from '@/lib/admin-session';

interface Row {
  id: string;
  action: string;
  result: string | null;
  createdAt: string;
  ip: string | null;
  requestId: string | null;
  admin: { name: string; email: string } | null;
  targetId: string | null;
}
interface Page {
  total: number;
  page: number;
  pageSize: number;
  items: Row[];
}

export function AuditPage() {
  return <AdminShell title="Security audit log" requires="audit.read">{() => <Log />}</AdminShell>;
}

function Log() {
  const [data, setData] = useState<Page>();
  const [page, setPage] = useState(1);
  const [result, setResult] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: '50', ...(result && { result }) });
    adminFetch<Page>(`/admin/audit-logs?${q}`).then(setData).catch(() => setError('Could not load the audit log.'));
  }, [page, result]);

  const pages = data ? Math.max(Math.ceil(data.total / data.pageSize), 1) : 1;
  return (
    <div>
      <label className="text-sm">
        <span className="text-cocoa-400 mr-2">Result</span>
        <select value={result} onChange={(e) => { setResult(e.target.value); setPage(1); }} className="border-cocoa-100 bg-ivory-50 h-9 border px-2">
          <option value="">All</option><option value="SUCCESS">Success</option><option value="FAILURE">Failure</option><option value="DENIED">Denied</option>
        </select>
      </label>
      {error && <p role="alert" className="text-danger mt-4 text-sm">{error}</p>}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="text-cocoa-300 border-b text-[11px] uppercase tracking-wide"><th className="py-2">When</th><th>Event</th><th>Result</th><th>Administrator</th><th>IP</th><th>Request</th></tr></thead>
          <tbody>
            {data?.items.map((r) => (
              <tr key={r.id} className="border-cocoa-100 border-b">
                <td className="py-2">{new Date(r.createdAt).toLocaleString()}</td><td>{r.action}</td><td>{r.result ?? '—'}</td>
                <td>{r.admin?.email ?? '—'}</td><td>{r.ip ?? '—'}</td><td className="font-mono text-xs">{r.requestId?.slice(0, 8) ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center gap-4 text-sm">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <span>Page {page} of {pages}</span>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}
