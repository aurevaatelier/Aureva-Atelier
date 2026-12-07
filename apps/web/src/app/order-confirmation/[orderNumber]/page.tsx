import type { Metadata } from 'next';
import { OrderConfirmation } from '@/components/checkout/order-confirmation';

export const metadata: Metadata = {
  title: 'Order confirmation',
  robots: { index: false, follow: false },
  // The URL carries a private token: never leak it through the Referer header.
  referrer: 'no-referrer',
};

export default async function Page(props: {
  params: Promise<{ orderNumber: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  return <OrderConfirmation orderNumber={params.orderNumber} token={searchParams.token} />;
}
