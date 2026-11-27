import type { Metadata } from 'next';
import { SettingsPage } from '@/components/account/settings-page';

export const metadata: Metadata = {
  title: 'Account settings',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <SettingsPage />;
}
