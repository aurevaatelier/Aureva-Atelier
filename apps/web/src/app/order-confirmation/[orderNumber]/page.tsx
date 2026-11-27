import type { Metadata } from 'next';
import { OrderConfirmation } from '@/components/checkout/order-confirmation';

export const metadata: Metadata = {
  title: 'Order confirmation',
  robots: { index: false, follow: false },
  // The URL carries a private token: never leak it through the Referer header.
  referrer: 'no-referrer',
};

export default function Page({
  params,
  searchParams,
}: {
  params: { orderNumber: string };
  searchParams: { token?: string };
}) {
  return <OrderConfirmation orderNumber={params.orderNumber} token={searchParams.token} />;
}
