import type { Metadata } from 'next';
import { AdminOrderDetailPage } from '@/components/admin/orders/order-page';

export const metadata: Metadata = {
  title: 'Admin · Order',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: { orderId: string } }) {
  return <AdminOrderDetailPage orderId={params.orderId} />;
}
