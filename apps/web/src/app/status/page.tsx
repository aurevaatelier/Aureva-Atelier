import type { Metadata } from 'next';
import type { HealthResponse } from '@aureva/shared';
import { getHealth } from '@/lib/api';

export const metadata: Metadata = { title: 'System status' };
export const dynamic = 'force-dynamic';

export default async function StatusPage() {
  let health: HealthResponse | null = null;
  try {
    health = await getHealth();
  } catch {
    health = null;
  }
  const up = health?.status === 'ok';

  return (
    <section className="container-luxe max-w-2xl py-20">
      <p className="eyebrow">System</p>
      <h1 className="mt-3 text-4xl">API status</h1>
      <div className="border-cocoa-100 bg-ivory-50 shadow-soft mt-10 border p-8">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className={`size-2.5 rounded-full ${up ? 'bg-success' : 'bg-danger'}`}
          />
          <p className="font-display text-2xl">
            {up ? 'All systems operational' : 'API unreachable'}
          </p>
        </div>
        {health && (
          <dl className="mt-6 grid grid-cols-2 gap-y-3 text-sm">
            <dt className="text-cocoa-300">Database</dt>
            <dd>{health.database}</dd>
            <dt className="text-cocoa-300">Version</dt>
            <dd>{health.version}</dd>
            <dt className="text-cocoa-300">Uptime</dt>
            <dd>{health.uptime}s</dd>
          </dl>
        )}
      </div>
    </section>
  );
}
