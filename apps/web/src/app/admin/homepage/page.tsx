import type { Metadata } from 'next';
import { HomepageManagerPage } from '@/components/admin/homepage/homepage-manager';

export const metadata: Metadata = {
  title: 'Admin · Homepage',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <HomepageManagerPage />;
}
