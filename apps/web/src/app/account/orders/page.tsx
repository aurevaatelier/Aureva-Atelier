import type { Metadata } from 'next';
import { OrdersList } from '@/components/account/orders/orders-list';

export const metadata: Metadata = { title: 'My orders', robots: { index: false, follow: false } };

export default function Page() {
  return <OrdersList />;
}
