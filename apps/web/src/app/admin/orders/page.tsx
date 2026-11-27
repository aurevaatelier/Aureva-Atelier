import type { Metadata } from 'next';
import { AdminOrdersPage } from '@/components/admin/orders/orders-page';

export const metadata: Metadata = {
  title: 'Admin · Orders',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminOrdersPage />;
}
