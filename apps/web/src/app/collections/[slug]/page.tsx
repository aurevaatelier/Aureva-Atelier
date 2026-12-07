import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import {
  ListingPage,
  listingMetadata,
  type ListingConfig,
} from '@/components/catalog/listing-page';
import { ApiRequestError, getCollection } from '@/lib/api';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function load(slug: string) {
  try {
    return await getCollection(slug);
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) notFound();
    throw err;
  }
}

const configFor = (slug: string, name: string, description?: string | null): ListingConfig => ({
  basePath: `/collections/${slug}`,
  eyebrow: 'Collection',
  title: /collection$/i.test(name) ? name : `${name} Collection`,
  description: description ?? undefined,
  fixed: { collection: slug, defaultSort: 'featured' },
  hideHeader: true,
});

export async function generateMetadata(props: Props): Promise<Metadata> {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  const c = await load(params.slug);
  const base = listingMetadata(configFor(c.slug, c.name, c.description), searchParams);
  return {
    ...base,
    openGraph: {
      type: 'website',
      title: /collection$/i.test(c.name) ? c.name : `${c.name} Collection`,
      description: c.tagline ?? c.description ?? undefined,
      images: c.imageUrl ? [{ url: c.imageUrl, alt: `${c.name} collection` }] : [],
    },
  };
}

export default async function CollectionPage(props: Props) {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  const c = await load(params.slug);
  const cfg: ListingConfig = {
    ...configFor(c.slug, c.name, c.description),
    banner: (
      <section className="bg-cocoa-700 text-ivory-100 mb-10">
        <div className="container-luxe grid items-center gap-10 py-14 lg:grid-cols-2 lg:py-20">
          <div>
            <p className="eyebrow !text-champagne-300">Collection</p>
            <h1 className="!text-ivory-50 mt-3 break-words text-4xl tracking-[0.1em] sm:text-6xl lg:text-7xl lg:tracking-[0.12em]">
              {c.name}
            </h1>
            {c.tagline && (
              <p className="font-display text-champagne-200 mt-3 text-2xl italic">{c.tagline}</p>
            )}
            {c.description && (
              <p className="text-ivory-300/80 mt-5 max-w-md leading-relaxed">{c.description}</p>
            )}
          </div>
          {c.imageUrl && (
            <div className="relative aspect-[16/10] overflow-hidden">
              <Image
                src={c.imageUrl}
                alt={`${c.name} collection`}
                fill
                priority
                sizes="(min-width:1024px) 45vw, 100vw"
                className="object-cover"
              />
            </div>
          )}
        </div>
      </section>
    ),
  };
  return <ListingPage cfg={cfg} searchParams={searchParams} />;
}
