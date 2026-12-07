import type { Metadata } from 'next';
import { OrderDetail } from '@/components/account/orders/order-detail';

export const metadata: Metadata = {
  title: 'Order details',
  robots: { index: false, follow: false },
};

export default async function Page(props: { params: Promise<{ orderId: string }> }) {
  const params = await props.params;
  return <OrderDetail orderId={params.orderId} />;
}
