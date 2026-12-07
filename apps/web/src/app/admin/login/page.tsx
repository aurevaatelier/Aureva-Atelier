import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminLogin } from '@/components/admin/auth/admin-login';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <AdminLogin />
    </Suspense>
  );
}
