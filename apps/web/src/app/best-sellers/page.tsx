import type { Metadata } from 'next';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const cfg: ListingConfig = {
  basePath: '/best-sellers',
  eyebrow: 'Most loved',
  title: 'Best Sellers',
  description: 'The pieces our customers return to, ranked by real orders.',
  fixed: { defaultSort: 'best', bestSellersOnly: true },
};

export const generateMetadata = async (props: Props): Promise<Metadata> =>
  listingMetadata(cfg, await props.searchParams);

export default async function BestSellersPage(props: Props) {
  return <ListingPage cfg={cfg} searchParams={await props.searchParams} />;
}
