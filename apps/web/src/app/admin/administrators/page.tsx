import type { Metadata } from 'next';
import { AdministratorsPage } from '@/components/admin/administrators-page';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default function Page() {
  return <AdministratorsPage />;
}
