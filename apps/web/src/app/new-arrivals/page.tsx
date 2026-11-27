import type { Metadata } from 'next';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';

type Props = { searchParams: Record<string, string | string[] | undefined> };

const cfg: ListingConfig = {
  basePath: '/new-arrivals',
  eyebrow: 'Just in',
  title: 'New Arrivals',
  description: 'The newest pieces from the atelier, freshest first.',
  fixed: { defaultSort: 'newest', newOnly: true },
};

export const generateMetadata = ({ searchParams }: Props): Metadata =>
  listingMetadata(cfg, searchParams);

export default function NewArrivalsPage({ searchParams }: Props) {
  return <ListingPage cfg={cfg} searchParams={searchParams} />;
}
