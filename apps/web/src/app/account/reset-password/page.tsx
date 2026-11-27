import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from '@/components/account/auth/auth-forms';

export const metadata: Metadata = {
  title: 'New password',
  robots: { index: false, follow: false },
  // The URL carries a secret token: never leak it through the Referer header.
  referrer: 'no-referrer',
};

export default function Page() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
