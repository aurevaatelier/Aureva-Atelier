import type { Metadata } from 'next';
import { ReviewsAdminPage } from '@/components/admin/reviews/reviews-admin';

export const metadata: Metadata = { title: 'Admin · Reviews', robots: { index: false, follow: false } };

export default function Page() {
  return <ReviewsAdminPage />;
}
