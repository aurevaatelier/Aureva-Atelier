import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';
import { InfoPageView } from '@/components/info/info-page-view';
import { getCategories, safe } from '@/lib/api';
import { INFO_PAGES, isPublishable } from '@/lib/info-pages';

interface Props {
  params: Promise<{ section: string; rest?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function findCategory(slug: string) {
  const cats = await getCategories();
  return cats.items.find((c) => c.slug === slug) ?? null;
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

/** Own-property check: a path like /constructor must not reach Object.prototype. */
const infoPage = (slug: string) => (Object.hasOwn(INFO_PAGES, slug) ? INFO_PAGES[slug] : undefined);

/**
 * 1. A support or policy page (contact, shipping, privacy ...).
 * 2. A single segment that is a category slug renders that category's collection page.
 * 3. Anything else is a 404.
 */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  if (params.rest?.length) return {};
  const page = infoPage(params.section);
  if (page) {
    return {
      title: page.title,
      description: page.description,
      alternates: { canonical: `/${params.section}` },
      ...(isPublishable(page) ? {} : { robots: { index: false } }),
    };
  }
  if (params.section === 'chikankari') return listingMetadata(chikankariConfig, searchParams);
  const cat = await safe(findCategory(params.section));
  return cat ? listingMetadata(categoryConfig(cat), searchParams) : {};
}

export default async function SectionPage(props: Props) {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  if (params.rest?.length) notFound();
  const page = infoPage(params.section);
  if (page) return <InfoPageView page={page} />;
  if (params.section === 'chikankari') {
    return <ListingPage cfg={chikankariConfig} searchParams={searchParams} />;
  }
  // An unreachable API throws (error page with a retry) instead of claiming the page is missing.
  const cat = await findCategory(params.section);
  if (!cat) notFound();
  return <ListingPage cfg={categoryConfig(cat)} searchParams={searchParams} />;
}
