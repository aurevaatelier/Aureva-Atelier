import type { Metadata } from 'next';
import { ListingPage, type ListingConfig } from '@/components/catalog/listing-page';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const cfg: ListingConfig = {
  basePath: '/search',
  eyebrow: 'Search',
  title: 'Search',
  fixed: { defaultSort: 'featured' },
  searchMode: true,
};

// Search results are never indexed.
export const metadata: Metadata = { title: 'Search', robots: { index: false, follow: true } };

export default async function SearchPage(props: Props) {
  return <ListingPage cfg={cfg} searchParams={await props.searchParams} />;
}
