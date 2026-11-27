import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/account/auth/auth-forms';

export const metadata: Metadata = {
  title: 'Reset password',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ForgotPasswordForm />;
}
