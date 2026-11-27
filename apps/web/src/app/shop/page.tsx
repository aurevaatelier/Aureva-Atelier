import type { Metadata } from 'next';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';

type Props = { searchParams: Record<string, string | string[] | undefined> };

const cfg: ListingConfig = {
  basePath: '/shop',
  eyebrow: 'The Atelier',
  title: 'All Products',
  description:
    'Every piece in the Aureva Atelier collection, hand-embroidered and made to be treasured.',
  fixed: { defaultSort: 'featured' },
};

export const generateMetadata = ({ searchParams }: Props): Metadata =>
  listingMetadata(cfg, searchParams);

export default function ShopPage({ searchParams }: Props) {
  return <ListingPage cfg={cfg} searchParams={searchParams} />;
}
