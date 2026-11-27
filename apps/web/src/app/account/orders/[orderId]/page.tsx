import type { Metadata } from 'next';
import { OrderDetail } from '@/components/account/orders/order-detail';

export const metadata: Metadata = {
  title: 'Order details',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: { orderId: string } }) {
  return <OrderDetail orderId={params.orderId} />;
}
