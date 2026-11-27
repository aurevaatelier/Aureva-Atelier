import type { Metadata } from 'next';
import { PreviewProduct } from '@/components/admin/preview-product';

export const metadata: Metadata = {
  title: 'Product preview',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: { id: string } }) {
  return <PreviewProduct id={params.id} />;
}
