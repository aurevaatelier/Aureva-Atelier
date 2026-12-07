import type { Metadata } from 'next';
import { SecurityPage } from '@/components/admin/security-page';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default function Page() {
  return <SecurityPage />;
}
