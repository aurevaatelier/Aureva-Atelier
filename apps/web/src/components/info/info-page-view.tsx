import { isPublishable, type InfoPage } from '@/lib/info-pages';
import { SITE } from '@/lib/site';

/** Same visual language as the Exchange & Return Policy page. */
export function InfoPageView({ page }: { page: InfoPage }) {
  const publishable = isPublishable(page);
  const showDraft = !publishable && process.env.NODE_ENV !== 'production';

  return (
    <div className="container-luxe max-w-4xl py-14 sm:py-20">
      <header className="border-cocoa-100 border-b pb-8 text-center sm:pb-10">
        <p className="eyebrow">Aureva Atelier</p>
        <h1 className="font-display text-cocoa-800 mt-3 text-4xl sm:text-5xl">{page.title}</h1>
      </header>

      {showDraft && (
        <p role="status" className="bg-ivory-100 text-cocoa-700 mt-8 px-6 py-4 text-sm">
          Draft for review. This wording is not shown on the live website until it is approved.
        </p>
      )}

      {publishable || showDraft ? (
        page.sections.map((s) => (
          <section key={s.heading} className="border-cocoa-100 border-b py-8 last:border-b-0">
            <h2 className="font-display text-cocoa-800 text-2xl">{s.heading}</h2>
            {s.bullets && (
              <ul className="text-cocoa-500 mt-4 list-disc space-y-2 pl-6 leading-7">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            {s.paragraphs?.map((p) => (
              <p key={p} className="text-cocoa-500 mt-4 leading-7">
                {p}
              </p>
            ))}
          </section>
        ))
      ) : (
        <p className="text-cocoa-500 mt-8 text-center leading-7">
          We are finalising this page. For any question, email{' '}
          <a className="text-cocoa-700 underline underline-offset-4" href={`mailto:${SITE.contact.email}`}>
            {SITE.contact.email}
          </a>
          .
        </p>
      )}
    </div>
  );
}
