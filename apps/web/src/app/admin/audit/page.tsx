import type { Metadata } from 'next';
import { AuditPage } from '@/components/admin/audit-page';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default function Page() {
  return <AuditPage />;
}
