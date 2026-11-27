import type { TestimonialSummary } from '@aureva/shared';
import { StarIcon } from '@/components/icons';
import { SectionHeading } from './section-heading';

export function Testimonials({ items }: { items: TestimonialSummary[] }) {
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="testimonials-title"
      className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 lg:py-24"
    >
      <SectionHeading
        eyebrow="Loved by our customers"
        title={<span id="testimonials-title">Kind words</span>}
      />
      <ul className="mt-14 grid gap-6 md:grid-cols-3 lg:gap-8">
        {items.slice(0, 3).map((t) => (
          <li key={t.id} className="border-cocoa-100 bg-ivory-50 relative flex flex-col border p-8">
            <span
              aria-hidden
              className="font-display text-champagne-300 absolute right-6 top-2 text-7xl leading-none"
            >
              “
            </span>
            <div
              role="img"
              aria-label={`${t.rating} out of 5 stars`}
              className="text-champagne-400 flex gap-1"
            >
              {Array.from({ length: t.rating }, (_, i) => (
                <StarIcon key={i} size={14} />
              ))}
            </div>
            {t.title && <h3 className="mt-5 text-2xl">{t.title}</h3>}
            <blockquote className="text-cocoa-400 mt-3 flex-1 text-sm leading-relaxed">
              {t.body}
            </blockquote>
            <footer className="border-cocoa-100 mt-7 border-t pt-5">
              <p className="tracking-luxe text-cocoa-600 text-[11px] font-medium uppercase">
                {t.name}
              </p>
              <p className="text-cocoa-300 mt-0.5 text-xs">Verified purchase</p>
            </footer>
          </li>
        ))}
      </ul>
    </section>
  );
}
