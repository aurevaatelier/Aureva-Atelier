import type { Metadata } from 'next';
import { AdminOrderDetailPage } from '@/components/admin/orders/order-page';

export const metadata: Metadata = {
  title: 'Admin · Order',
  robots: { index: false, follow: false },
};

export default async function Page(props: { params: Promise<{ orderId: string }> }) {
  const params = await props.params;
  return <AdminOrderDetailPage orderId={params.orderId} />;
}
