import Image from 'next/image';
import Link from 'next/link';
import { SOCIAL_ICONS } from '@/components/icons';
import { FOOTER_COLUMNS, NAV_LINKS, SITE } from '@/lib/site';

/** The configured phone is a placeholder until real digits are set in lib/site.ts: never show it. */
const hasRealPhone = !/(\d){4,}|0{5}/.test(SITE.contact.phone.replace(/\D/g, ''));

export function Footer() {
  return (
    <footer className="bg-cocoa-700 text-ivory-200 mt-0">
      <div className="container-luxe grid gap-12 py-16 md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_1.3fr] lg:py-20">
        <div>
          <Image
            src="/brand/aureva-logo-mark-light.png"
            alt="Aureva Atelier"
            width={666}
            height={753}
            className="h-28 w-auto"
          />
          <p className="tracking-luxe text-ivory-200 mt-4 text-[11px] font-medium uppercase">
            {SITE.tagline}
          </p>
          <p className="text-ivory-300/80 mt-6 max-w-xs text-sm leading-relaxed">
            Chikankari and contemporary Indian ethnic wear, designed with delicate detail and an
            understated eye.
          </p>
          <ul className="mt-7 flex gap-3">
            {SITE.social.map((s) => {
              const Icon = SOCIAL_ICONS[s.name as keyof typeof SOCIAL_ICONS];
              return (
                <li key={s.name}>
                  <a
                    href={s.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={s.name}
                    className="border-ivory-200/25 hover:border-champagne-400 hover:text-champagne-300 flex size-10 items-center justify-center border transition-colors"
                  >
                    <Icon size={18} />
                  </a>
                </li>
              );
            })}
          </ul>
        </div>

        <nav aria-label="Shop">
          <h2 className="eyebrow !text-champagne-300">Shop</h2>
          <ul className="mt-4 space-y-0.5">
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <FooterLink href={l.href}>{l.label}</FooterLink>
              </li>
            ))}
          </ul>
        </nav>

        {FOOTER_COLUMNS.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="eyebrow !text-champagne-300">{c.title}</h2>
            <ul className="mt-4 space-y-0.5">
              {c.links.map((l) => (
                <li key={l.href}>
                  <FooterLink href={l.href}>{l.label}</FooterLink>
                </li>
              ))}
            </ul>
          </nav>
        ))}

        <address className="not-italic">
          <h2 className="eyebrow !text-champagne-300">Contact</h2>
          <ul className="mt-4 space-y-0.5 text-sm">
            <li>
              <a href={`mailto:${SITE.contact.email}`} className="hover:text-champagne-300">
                {SITE.contact.email}
              </a>
            </li>
            {hasRealPhone && (
              <li>
                <a
                  href={`tel:${SITE.contact.phone.replace(/\s/g, '')}`}
                  className="hover:text-champagne-300"
                >
                  {SITE.contact.phone}
                </a>
              </li>
            )}
            <li className="text-ivory-300/70">{SITE.contact.address}</li>
          </ul>
        </address>
      </div>

      <div className="border-ivory-200/10 border-t">
        <div className="container-luxe text-ivory-300/60 flex flex-col items-center justify-between gap-2 py-6 text-xs sm:flex-row">
          <p>
            © {new Date().getFullYear()} {SITE.name}. All rights reserved.
          </p>
          <ul className="tracking-luxe flex flex-wrap justify-center gap-x-6 gap-y-1 text-[10px] uppercase">
            {[
              { href: '/privacy-policy', label: 'Privacy' },
              { href: '/terms', label: 'Terms' },
              { href: '/shipping', label: 'Shipping' },
              { href: '/returns', label: 'Returns' },
            ].map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="hover:text-champagne-300 inline-flex min-h-8 items-center transition-colors"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="text-ivory-200/85 hover:text-champagne-300 inline-flex min-h-8 items-center text-sm transition-colors"
    >
      {children}
    </Link>
  );
}
