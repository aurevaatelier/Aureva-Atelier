import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRightIcon } from '@/components/icons';
import { Reveal } from '@/components/ui/reveal';
import { getCollections, safe } from '@/lib/api';
import { SITE } from '@/lib/site';

/**
 * Rendered per request, never at build time: a build that runs while the API is unreachable must
 * not bake an empty or error page into the deployment. Collections are read live on each request,
 * so a newly published collection appears immediately; if the API is down, the page shows its
 * error state for that request only (nothing is cached).
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'About Us',
  description:
    'Discover Aureva Atelier, where contemporary Indian silhouettes meet the delicate beauty of Chikankari-inspired design.',
  alternates: { canonical: '/about-us' },
  openGraph: {
    type: 'website',
    title: 'About Aureva Atelier',
    description:
      'Contemporary Indian silhouettes and the delicate beauty of Chikankari-inspired design.',
    images: [
      {
        url: '/products/hero-main.jpg',
        width: 1000,
        height: 1333,
        alt: 'Aureva Atelier blue embroidered kurti',
      },
    ],
  },
};

const PHILOSOPHY = [
  {
    title: 'Timeless silhouettes',
    body: 'Thoughtfully designed clothing that balances comfort, elegance and contemporary style.',
  },
  {
    title: 'The beauty of detail',
    body: 'An appreciation for delicate embroidery, intricate patterns and refined finishing.',
  },
  {
    title: 'Modern femininity',
    body: 'Fashion that celebrates individuality through graceful silhouettes and understated elegance.',
  },
] as const;

const editorialImage = (src: string, alt: string, sizes: string) => (
  <Image src={src} alt={alt} fill sizes={sizes} className="object-cover" />
);

export default async function AboutUsPage() {
  const collections = await safe(getCollections());

  return (
    <main className="overflow-hidden">
      <section aria-labelledby="about-hero-title" className="bg-ivory-100">
        <div className="mx-auto grid max-w-[1600px] items-center gap-8 px-5 py-8 sm:px-8 sm:py-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16 lg:px-12 lg:py-16">
          <Reveal className="order-2 max-w-xl lg:order-1 lg:pl-4">
            <p className="eyebrow">Aureva Atelier</p>
            <h1
              id="about-hero-title"
              className="font-display text-cocoa-800 mt-5 text-[2.65rem] uppercase leading-[1.04] sm:text-6xl lg:text-[clamp(3.4rem,5.1vw,5.5rem)]"
            >
              Beyond fashion.{' '}
              <span className="text-champagne-600 italic">A world of elegance.</span>
            </h1>
            <p className="text-cocoa-400 mt-6 max-w-lg text-base leading-7 sm:text-lg">
              Discover Aureva Atelier, where contemporary Indian silhouettes meet the delicate
              beauty of Chikankari-inspired design.
            </p>
            <Link
              href="#our-story"
              className="tracking-luxe text-cocoa-700 border-cocoa-300 hover:border-champagne-500 group mt-8 inline-flex min-h-12 items-center gap-3 border-b text-[11px] font-medium uppercase transition-colors"
            >
              Discover our world
              <ArrowRightIcon
                size={14}
                className="transition-transform duration-300 group-hover:translate-x-1"
              />
            </Link>
          </Reveal>

          <Reveal delay={120} className="order-1 lg:order-2">
            <div className="bg-ivory-300 relative mx-auto aspect-[4/5] max-h-[760px] overflow-hidden lg:mx-0 lg:ml-auto">
              {editorialImage(
                '/products/hero-main.jpg',
                'Blue Aureva Atelier kurti with white floral embroidery',
                '(min-width:1024px) 54vw, 100vw',
              )}
            </div>
          </Reveal>
        </div>
      </section>

      <section
        id="our-story"
        aria-labelledby="story-title"
        className="container-luxe scroll-mt-24 py-20 sm:py-28 lg:py-32"
      >
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-20">
          <Reveal className="bg-ivory-300 relative mx-auto aspect-[4/5] w-full max-w-[560px] overflow-hidden">
            {editorialImage(
              '/products/nysa/coral-pink-front.jpg',
              'Nysa coral pink straight-fit kurta with Chikankari embroidery',
              '(min-width:1024px) 42vw, 90vw',
            )}
          </Reveal>
          <Reveal delay={120} className="mx-auto max-w-xl lg:mx-0">
            <p className="eyebrow">Our story</p>
            <h2
              id="story-title"
              className="font-display text-cocoa-800 mt-4 text-4xl uppercase leading-tight sm:text-5xl"
            >
              The story of Aureva
            </h2>
            <div className="text-cocoa-400 mt-7 space-y-5 text-[15px] leading-7 sm:text-base">
              <p>
                Aureva Atelier is a celebration of thoughtful design, feminine elegance and the
                timeless appeal of Indian fashion.
              </p>
              <p>
                Our collections bring together contemporary silhouettes and delicate
                Chikankari-inspired details, creating pieces that feel graceful, effortless and
                distinctive.
              </p>
              <p>
                We believe that true elegance lives in the details — in the way a fabric falls, the
                beauty of an embroidered motif and the confidence of wearing something thoughtfully
                designed.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <section aria-labelledby="philosophy-title" className="bg-[#EDE2D5] py-20 sm:py-24 lg:py-28">
        <div className="container-luxe">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">Our design philosophy</p>
            <h2
              id="philosophy-title"
              className="font-display text-cocoa-800 mt-4 text-4xl uppercase sm:text-5xl"
            >
              What defines Aureva
            </h2>
          </Reveal>
          <div className="border-cocoa-200/70 mt-12 grid border-y md:mt-16 md:grid-cols-3">
            {PHILOSOPHY.map((item, index) => (
              <Reveal
                as="section"
                key={item.title}
                delay={index * 100}
                className="border-cocoa-200/70 py-8 md:px-8 md:py-10 md:even:border-x lg:px-12"
              >
                <p className="text-champagne-600 font-display text-2xl italic">0{index + 1}</p>
                <h3 className="tracking-luxe text-cocoa-700 mt-4 text-xs font-medium uppercase">
                  {item.title}
                </h3>
                <p className="text-cocoa-500 mt-4 max-w-sm text-sm leading-7 md:text-[15px]">
                  {item.body}
                </p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="chikankari-title" className="bg-[#F6E9E5] py-20 sm:py-24 lg:py-28">
        <div className="container-luxe grid items-center gap-12 lg:grid-cols-[1.1fr_0.9fr] lg:gap-20">
          <Reveal className="grid grid-cols-[1.1fr_0.9fr] items-start gap-3 sm:gap-5">
            <div className="bg-ivory-300 relative aspect-[4/5] overflow-hidden">
              {editorialImage(
                '/products/craft-embroidery.jpg',
                'Blue fabric with close detail of floral Chikankari embroidery',
                '(min-width:1024px) 35vw, 55vw',
              )}
            </div>
            <div className="bg-ivory-300 relative mt-12 aspect-[4/5] overflow-hidden sm:mt-20">
              {editorialImage(
                '/products/craft-artisan.jpg',
                'Yellow fabric with delicate white Chikankari embroidery',
                '(min-width:1024px) 28vw, 45vw',
              )}
            </div>
          </Reveal>
          <Reveal delay={120} className="max-w-xl">
            <p className="eyebrow">The art of Chikankari</p>
            <h2
              id="chikankari-title"
              className="font-display text-cocoa-800 mt-4 text-4xl uppercase leading-tight sm:text-5xl"
            >
              The beauty is in the details
            </h2>
            <p className="text-cocoa-500 mt-6 text-[15px] leading-7 sm:text-base">
              Chikankari is admired for its delicate embroidery, intricate patterns and timeless
              visual appeal. Its influence is an important part of Aureva Atelier&apos;s design
              language.
            </p>
            <Link
              href="/chikankari-kurtis"
              className="tracking-luxe text-cocoa-700 border-cocoa-300 hover:border-champagne-500 group mt-8 inline-flex min-h-12 items-center gap-3 border-b text-[11px] font-medium uppercase transition-colors"
            >
              Explore the detail
              <ArrowRightIcon
                size={14}
                className="transition-transform duration-300 group-hover:translate-x-1"
              />
            </Link>
          </Reveal>
        </div>
      </section>

      <section
        aria-labelledby="collections-title"
        className="container-luxe py-20 sm:py-24 lg:py-28"
      >
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="eyebrow">The collections</p>
          <h2
            id="collections-title"
            className="font-display text-cocoa-800 mt-4 text-4xl uppercase sm:text-5xl"
          >
            Explore the Aureva world
          </h2>
        </Reveal>

        {!collections ? (
          <p className="text-cocoa-400 mt-12 text-center">
            Our collections are temporarily unavailable.
          </p>
        ) : collections.items.length === 0 ? (
          <p className="text-cocoa-400 mt-12 text-center">New collections are on their way.</p>
        ) : (
          <ul className="mt-12 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:mt-16 lg:gap-x-8 lg:gap-y-16">
            {collections.items.map((collection, index) => (
              <Reveal as="li" key={collection.id} delay={(index % 2) * 100}>
                <Link href={`/collections/${collection.slug}`} className="group block">
                  <div className="bg-ivory-300 relative aspect-[16/10] overflow-hidden">
                    {collection.imageUrl && (
                      <Image
                        src={collection.imageUrl}
                        alt={`${collection.name} collection`}
                        fill
                        sizes="(min-width:1024px) 46vw, (min-width:640px) 50vw, 100vw"
                        className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.035]"
                      />
                    )}
                  </div>
                  <div className="flex items-start justify-between gap-4 pt-5">
                    <div className="max-w-xl">
                      <h3 className="font-display text-cocoa-800 text-3xl uppercase tracking-wide sm:text-4xl">
                        {collection.name}
                      </h3>
                      {collection.tagline && (
                        <p className="font-display text-cocoa-400 mt-1 text-lg italic sm:text-xl">
                          {collection.tagline}
                        </p>
                      )}
                      {collection.description && (
                        <p className="text-cocoa-500 mt-3 max-w-lg text-sm leading-6">
                          {collection.description}
                        </p>
                      )}
                    </div>
                    <span
                      className="text-cocoa-500 group-hover:text-champagne-600 mt-1 shrink-0 transition-transform duration-300 group-hover:translate-x-1"
                      aria-hidden
                    >
                      <ArrowRightIcon size={18} />
                    </span>
                  </div>
                </Link>
              </Reveal>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="visual-title" className="bg-cocoa-800">
        <div className="relative aspect-[16/9] w-full overflow-hidden sm:aspect-[16/7]">
          <Image
            src="/products/ava/ava-banner.jpg"
            alt="Aureva Atelier tiered dresses in Pistachio Green, Powder Blue and Blush Pink"
            fill
            sizes="100vw"
            className="object-cover object-center transition-transform duration-1000 hover:scale-[1.015]"
          />
        </div>
        <Reveal className="mx-auto max-w-3xl px-5 py-14 text-center sm:py-20 lg:py-24">
          <p className="eyebrow !text-champagne-300">Aureva Atelier</p>
          <h2
            id="visual-title"
            className="font-display mt-5 text-4xl uppercase leading-tight text-white sm:text-5xl lg:text-6xl"
          >
            Effortlessly elegant. Distinctively Aureva.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-sm leading-7 text-white/85 sm:text-base">
            Designed to bring together thoughtful details, graceful silhouettes and a contemporary
            expression of Indian fashion.
          </p>
          <Link
            href="/collections"
            className="tracking-luxe hover:text-cocoa-800 mt-8 inline-flex min-h-12 items-center justify-center border border-white/70 px-7 text-[11px] font-medium uppercase text-white transition-colors duration-300 hover:border-white hover:bg-white"
          >
            Explore collections
          </Link>
        </Reveal>
      </section>

      <section
        aria-labelledby="instagram-title"
        className="container-luxe py-16 text-center sm:py-20"
      >
        <Reveal className="mx-auto max-w-xl">
          <p className="eyebrow">Instagram</p>
          <h2
            id="instagram-title"
            className="font-display text-cocoa-800 mt-4 text-3xl uppercase sm:text-4xl"
          >
            Follow the world of Aureva
          </h2>
          <p className="text-cocoa-400 mt-4 text-sm leading-6 sm:text-base">
            Explore our latest collections, new arrivals and fashion stories.
          </p>
          <a
            href={SITE.social[0]!.href}
            target="_blank"
            rel="noreferrer"
            className="tracking-luxe text-cocoa-700 hover:text-champagne-600 border-cocoa-300 mt-5 inline-flex min-h-11 items-center border-b pb-1 text-[11px] font-medium uppercase transition-colors"
          >
            @aureva__atelier
          </a>
        </Reveal>
      </section>

      <section
        aria-labelledby="closing-title"
        className="bg-[#EDE2D5] px-5 py-20 text-center sm:py-24 lg:py-28"
      >
        <Reveal className="mx-auto max-w-3xl">
          <p className="eyebrow">Aureva Atelier</p>
          <h2
            id="closing-title"
            className="font-display text-cocoa-800 mt-4 text-4xl uppercase leading-tight sm:text-5xl"
          >
            Your style. Your story. Your Aureva.
          </h2>
          <p className="text-cocoa-500 mx-auto mt-5 max-w-xl text-sm leading-7 sm:text-base">
            Discover pieces that celebrate elegance, individuality and timeless design.
          </p>
          <Link
            href="/shop"
            className="tracking-luxe bg-cocoa-500 text-ivory-50 hover:bg-cocoa-600 mt-8 inline-flex min-h-12 items-center px-8 text-[11px] font-medium uppercase transition-colors duration-300"
          >
            Shop now
          </Link>
        </Reveal>
      </section>
    </main>
  );
}
