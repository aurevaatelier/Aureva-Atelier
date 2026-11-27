import type { Metadata } from 'next';
import { AddressesPage } from '@/components/account/addresses/addresses-page';

export const metadata: Metadata = {
  title: 'My addresses',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AddressesPage />;
}
