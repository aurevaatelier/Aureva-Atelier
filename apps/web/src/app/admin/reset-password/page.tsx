import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPassword } from '@/components/admin/auth/forgot-reset';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <ResetPassword />
    </Suspense>
  );
}
