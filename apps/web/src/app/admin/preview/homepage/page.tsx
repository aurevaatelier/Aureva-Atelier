import type { Metadata } from 'next';
import { HomepagePreview } from '@/components/admin/homepage/homepage-preview';

export const metadata: Metadata = {
  title: 'Homepage preview',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <HomepagePreview />;
}
