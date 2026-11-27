import type { Metadata } from 'next';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';

type Props = { searchParams: Record<string, string | string[] | undefined> };

const cfg: ListingConfig = {
  basePath: '/best-sellers',
  eyebrow: 'Most loved',
  title: 'Best Sellers',
  description: 'The pieces our customers return to, ranked by real orders.',
  fixed: { defaultSort: 'best', bestSellersOnly: true },
};

export const generateMetadata = ({ searchParams }: Props): Metadata =>
  listingMetadata(cfg, searchParams);

export default function BestSellersPage({ searchParams }: Props) {
  return <ListingPage cfg={cfg} searchParams={searchParams} />;
}
