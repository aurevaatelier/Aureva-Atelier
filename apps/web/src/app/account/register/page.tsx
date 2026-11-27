import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RegisterForm } from '@/components/account/auth/auth-forms';

export const metadata: Metadata = {
  title: 'Create account',
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
