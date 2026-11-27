import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';
import { Button } from '@/components/ui/button';
import { getCategories, safe } from '@/lib/api';
import { PLACEHOLDER_SECTIONS } from '@/lib/site';

interface Props {
  params: { section: string; rest?: string[] };
  searchParams: Record<string, string | string[] | undefined>;
}

async function findCategory(slug: string) {
  const cats = await safe(getCategories());
  return cats?.items.find((c) => c.slug === slug) ?? null;
}

const categoryConfig = (c: {
  slug: string;
  name: string;
  description: string | null;
}): ListingConfig => ({
  basePath: `/${c.slug}`,
  eyebrow: 'Category',
  title: c.name,
  description: c.description ?? undefined,
  fixed: { category: c.slug, defaultSort: 'featured' },
  hide: ['category'],
  emptyScope: {
    title: 'Coming soon',
    body: `We’re preparing the ${c.name} range. Explore everything available today in the meantime.`,
  },
});

const chikankariConfig: ListingConfig = {
  basePath: '/chikankari',
  eyebrow: 'The craft',
  title: 'Chikankari',
  description: 'Pieces finished with hand-worked Lucknowi chikankari embroidery.',
  fixed: { craft: 'Chikankari', defaultSort: 'featured' },
  emptyScope: {
    title: 'Coming soon',
    body: 'We’re preparing the Chikankari range. Explore everything available today in the meantime.',
  },
};

/**
 * 1. A single segment that is a category slug renders that category's collection page.
 * 2. Other known sections still show a "coming soon" page so every nav link resolves.
 * 3. Anything else is a 404.
 */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  if (!params.rest?.length && params.section === 'chikankari') {
    return listingMetadata(chikankariConfig, searchParams);
  }
  if (!params.rest?.length) {
    const cat = await findCategory(params.section);
    if (cat) return listingMetadata(categoryConfig(cat), searchParams);
  }
  const title = PLACEHOLDER_SECTIONS[params.section];
  return title ? { title, robots: { index: false } } : {};
}

export default async function SectionPage({ params, searchParams }: Props) {
  if (!params.rest?.length && params.section === 'chikankari') {
    return <ListingPage cfg={chikankariConfig} searchParams={searchParams} />;
  }
  if (!params.rest?.length) {
    const cat = await findCategory(params.section);
    if (cat) return <ListingPage cfg={categoryConfig(cat)} searchParams={searchParams} />;
  }

  const title = PLACEHOLDER_SECTIONS[params.section];
  if (!title) notFound();
  const sub = params.rest?.[0]?.replace(/-/g, ' ');

  return (
    <section className="container-luxe py-28 text-center">
      <p className="eyebrow">{sub ? title : 'Coming soon'}</p>
      <h1 className="mt-4 text-5xl capitalize sm:text-6xl">{sub ?? title}</h1>
      <div className="bg-champagne-400 mx-auto mt-6 h-px w-16" />
      <p className="text-cocoa-400 mx-auto mt-6 max-w-md">
        We’re putting the finishing touches on this page. In the meantime, explore what’s new.
      </p>
      <Link href="/shop" className="mt-10 inline-block">
        <Button variant="secondary">Browse all products</Button>
      </Link>
    </section>
  );
}
