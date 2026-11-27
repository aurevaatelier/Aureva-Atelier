import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccountHome } from '@/components/account/account-home';

export const metadata: Metadata = { title: 'My Account', robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <AccountHome />
    </Suspense>
  );
}
