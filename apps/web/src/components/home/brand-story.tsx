import Image from 'next/image';
import Link from 'next/link';
import { ArrowRightIcon } from '@/components/icons';
import { Reveal } from '@/components/ui/reveal';
import { SectionHeading } from './section-heading';

/**
 * Editorial brand introduction. The copy is the brand's own line plus statements that are true of
 * the catalogue; it makes no claims about artisans, sourcing or production.
 */
export function BrandStory() {
  return (
    <section
      aria-labelledby="story-title"
      className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 lg:py-24"
    >
      <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-20">
        <Reveal className="mx-auto w-full max-w-md lg:max-w-none">
          <div className="bg-ivory-300 relative aspect-[4/5] overflow-hidden lg:mx-auto lg:max-w-[520px]">
            <Image
              src="/products/story.jpg"
              alt="Lilac Chikankari kurti with fine floral embroidery"
              fill
              sizes="(min-width:1024px) 520px, 90vw"
              className="object-cover"
            />
          </div>
        </Reveal>

        <Reveal delay={120}>
          <SectionHeading
            align="left"
            eyebrow="Our story"
            title={<span id="story-title">The art of timeless craft</span>}
          />
          <p className="text-cocoa-400 mt-7 max-w-lg text-[15px] leading-relaxed">
            A celebration of delicate craftsmanship, thoughtful design and the timeless beauty of
            Indian fashion.
          </p>
          <p className="text-cocoa-400 mt-4 max-w-lg text-[15px] leading-relaxed">
            Aureva Atelier brings Chikankari — the shadow-work embroidery of Lucknow — into
            silhouettes made for today’s wardrobe: easy kurtis and tiered dresses with the
            embroidery kept tone-on-tone and refined.
          </p>
          <Link
            href="/about-us"
            className="tracking-luxe text-cocoa-500 hover:text-champagne-600 border-cocoa-200 hover:border-champagne-400 group mt-7 inline-flex min-h-11 items-center gap-3 border-b pb-1 text-[11px] font-medium uppercase transition-colors"
          >
            Discover our story
            <ArrowRightIcon size={14} className="transition-transform group-hover:translate-x-1" />
          </Link>
        </Reveal>
      </div>
    </section>
  );
}
