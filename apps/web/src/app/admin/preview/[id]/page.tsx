import type { Metadata } from 'next';
import { PreviewProduct } from '@/components/admin/preview-product';

export const metadata: Metadata = {
  title: 'Product preview',
  robots: { index: false, follow: false },
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <PreviewProduct id={params.id} />;
}
