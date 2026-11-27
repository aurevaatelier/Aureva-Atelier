import type { Metadata } from 'next';
import { OrderTrack } from '@/components/account/orders/order-track';

export const metadata: Metadata = { title: 'Track order', robots: { index: false, follow: false } };

export default function Page({ params }: { params: { orderId: string } }) {
  return <OrderTrack orderId={params.orderId} />;
}
