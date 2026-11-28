import type { Metadata } from 'next';
import { MyReviewsPage } from '@/components/account/reviews-page';

export const metadata: Metadata = { title: 'My reviews', robots: { index: false, follow: false } };

export default function Page() {
  return <MyReviewsPage />;
}
