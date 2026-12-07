import type { Metadata } from 'next';
import { OrderTrack } from '@/components/account/orders/order-track';

export const metadata: Metadata = { title: 'Track order', robots: { index: false, follow: false } };

export default async function Page(props: { params: Promise<{ orderId: string }> }) {
  const params = await props.params;
  return <OrderTrack orderId={params.orderId} />;
}
