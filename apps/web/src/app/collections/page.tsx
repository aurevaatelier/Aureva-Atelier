import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ErrorState } from '@/components/catalog/listing-parts';
import { getCollections, safe } from '@/lib/api';

/**
 * Rendered per request, never at build time: a build that runs while the API is unreachable must
 * not bake an empty or error page into the deployment. Collections are read live on each request,
 * so a newly published collection appears immediately; if the API is down, the page shows its
 * error state for that request only (nothing is cached).
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Collections',
  description: 'Explore the Aureva Atelier collections.',
  alternates: { canonical: '/collections' },
};

export default async function CollectionsPage() {
  const data = await safe(getCollections());
  return (
    <>
      <header className="container-luxe py-12 text-center lg:py-16">
        <p className="eyebrow">The Atelier</p>
        <h1 className="mt-3 text-5xl sm:text-6xl">Collections</h1>
      </header>
      <section className="container-luxe pb-24">
        {!data ? (
          <ErrorState retryHref="/collections" />
        ) : data.items.length === 0 ? (
          <p className="text-cocoa-400 text-center">New collections are on their way.</p>
        ) : (
          <ul className="grid gap-8 md:grid-cols-2">
            {data.items.map((c) => (
              <li key={c.id}>
                <Link href={`/collections/${c.slug}`} className="group block">
                  <div className="bg-ivory-300 relative aspect-[16/10] overflow-hidden">
                    {c.imageUrl && (
                      <Image
                        src={c.imageUrl}
                        alt={`${c.name} collection`}
                        fill
                        sizes="(min-width:768px) 45vw, 100vw"
                        className="object-cover transition-transform duration-[900ms] group-hover:scale-105"
                      />
                    )}
                  </div>
                  <div className="pt-5 text-center">
                    <h2 className="text-4xl tracking-[0.1em]">{c.name}</h2>
                    {c.tagline && (
                      <p className="font-display text-cocoa-400 mt-1 text-xl italic">{c.tagline}</p>
                    )}
                    <p className="tracking-luxe text-cocoa-300 mt-2 text-[11px] uppercase">
                      {c.productCount} {c.productCount === 1 ? 'design' : 'designs'}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
