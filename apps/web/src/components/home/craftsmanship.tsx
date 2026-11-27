import Image from 'next/image';
import { Reveal } from '@/components/ui/reveal';
import { SectionHeading } from './section-heading';

// Statements below are limited to what the catalogue itself states: the embroidery style, the
// fabrics named on product pages, and the silhouettes on offer.
const DETAILS = [
  {
    title: 'Embroidery',
    body: 'Chikankari worked tone-on-tone in floral and botanical motifs, so the detail shows in texture rather than contrast.',
  },
  {
    title: 'Fabric',
    body: 'Soft cotton and georgette bases, chosen to sit lightly and carry fine embroidery.',
  },
  {
    title: 'Silhouette',
    body: 'Straight kurtis, short kurtis and tiered dresses, cut to be relaxed and easy to wear.',
  },
] as const;

export function Craftsmanship() {
  return (
    <section aria-labelledby="craft-title" className="bg-[#E8CFC9]/20 py-16 lg:py-24">
      <div className="mx-auto grid w-full max-w-[1440px] items-center gap-10 px-5 sm:px-8 lg:grid-cols-[1fr_1fr] lg:gap-20 lg:px-12">
        <Reveal className="grid grid-cols-2 gap-3 sm:gap-4">
          <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
            <Image
              src="/products/craft-embroidery.jpg"
              alt="Close-up of Chikankari embroidery"
              fill
              sizes="(min-width:1024px) 22vw, 45vw"
              className="object-cover transition-transform duration-[1200ms] ease-out hover:scale-[1.04]"
            />
          </div>
          <div className="bg-ivory-300 relative mt-10 aspect-[3/4] overflow-hidden sm:mt-14">
            <Image
              src="/products/craft-fabric.jpg"
              alt="Close-up of the fabric and embroidery"
              fill
              sizes="(min-width:1024px) 22vw, 45vw"
              className="object-cover transition-transform duration-[1200ms] ease-out hover:scale-[1.04]"
            />
          </div>
        </Reveal>

        <Reveal delay={120}>
          <SectionHeading
            align="left"
            eyebrow="Craftsmanship"
            title={<span id="craft-title">Chikankari, up close</span>}
            description="Look closely: the intricate detail is the point."
          />
          <dl className="divide-cocoa-100 border-cocoa-100 mt-8 divide-y border-y">
            {DETAILS.map((d) => (
              <div key={d.title} className="grid gap-1 py-5 sm:grid-cols-[8rem_1fr] sm:gap-6">
                <dt className="tracking-luxe text-cocoa-600 text-[11px] font-medium uppercase">
                  {d.title}
                </dt>
                <dd className="text-cocoa-400 text-[15px] leading-relaxed">{d.body}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  );
}
