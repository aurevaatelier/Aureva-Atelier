import type { Metadata } from 'next';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const cfg: ListingConfig = {
  basePath: '/new-arrivals',
  eyebrow: 'Just in',
  title: 'New Arrivals',
  description: 'The newest pieces from the atelier, freshest first.',
  fixed: { defaultSort: 'newest', newOnly: true },
};

export const generateMetadata = async (props: Props): Promise<Metadata> =>
  listingMetadata(cfg, await props.searchParams);

export default async function NewArrivalsPage(props: Props) {
  return <ListingPage cfg={cfg} searchParams={await props.searchParams} />;
}
