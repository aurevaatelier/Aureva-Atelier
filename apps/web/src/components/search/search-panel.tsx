'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Suggestion } from '@aureva/shared';
import { SearchIcon } from '@/components/icons';
import { getSuggestions } from '@/lib/api';
import { NAV_LINKS } from '@/lib/site';

const DEBOUNCE_MS = 250;

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; items: Suggestion[] }
  | { status: 'error' };

const TYPE_LABEL: Record<Suggestion['type'], string> = {
  product: 'Piece',
  category: 'Category',
  collection: 'Collection',
};

/** Search overlay body: debounced live suggestions, falling back to the full results page. */
export function SearchPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [state, setState] = useState<State>({ status: 'idle' });
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'loading' });
    const ctrl = new AbortController();
    // Wait for the user to pause typing, and cancel any request that is now stale.
    const timer = window.setTimeout(async () => {
      try {
        setState({ status: 'done', items: await getSuggestions(term, ctrl.signal) });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setState({ status: 'error' });
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!term) return;
    onClose();
    router.push(`/search?q=${encodeURIComponent(term)}`);
  }

  return (
    <div className="bg-ivory-50 shadow-lift">
      <form onSubmit={submit} role="search" className="container-luxe flex items-center gap-4 py-8">
        <SearchIcon size={22} className="text-champagne-500 shrink-0" />
        <input
          type="search"
          autoFocus
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name, colour or description…"
          aria-label="Search"
          aria-controls="search-suggestions"
          className="font-display text-cocoa-600 placeholder:text-cocoa-200 w-full bg-transparent text-2xl focus:outline-none sm:text-3xl"
        />
        <button
          type="button"
          onClick={onClose}
          className="tracking-luxe text-cocoa-400 hover:text-cocoa-600 text-[11px] uppercase"
        >
          Close
        </button>
      </form>

      <div
        id="search-suggestions"
        aria-live="polite"
        className="container-luxe border-cocoa-100 border-t py-5 text-sm"
      >
        {state.status === 'idle' && (
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <span className="eyebrow">Popular</span>
            {NAV_LINKS.slice(0, 4).map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={onClose}
                className="text-cocoa-500 hover:text-champagne-600"
              >
                {l.label}
              </Link>
            ))}
          </div>
        )}

        {state.status === 'loading' && <p className="text-cocoa-300">Searching…</p>}
        {state.status === 'error' && (
          <p role="alert" className="text-danger">
            Suggestions are unavailable right now.{' '}
            <Link
              href={`/search?q=${encodeURIComponent(term)}`}
              onClick={onClose}
              className="underline"
            >
              Search for “{term}”
            </Link>
          </p>
        )}

        {state.status === 'done' && (
          <>
            {state.items.length === 0 ? (
              <p className="text-cocoa-400">
                No suggestions for “{term}”. Press Enter to search the full catalogue.
              </p>
            ) : (
              <ul className="divide-cocoa-100/70 divide-y">
                {state.items.map((s) => (
                  <li key={`${s.type}-${s.href}`}>
                    <Link
                      href={s.href}
                      onClick={onClose}
                      className="hover:bg-ivory-200 -mx-2 flex items-center gap-4 px-2 py-3 transition-colors"
                    >
                      <span className="bg-ivory-300 relative block h-14 w-11 shrink-0 overflow-hidden">
                        {s.imageUrl && (
                          <Image
                            src={s.imageUrl}
                            alt=""
                            fill
                            sizes="44px"
                            className="object-cover"
                          />
                        )}
                      </span>
                      <span className="flex-1">
                        <span className="font-display text-cocoa-600 block text-lg leading-tight">
                          {s.label}
                        </span>
                        {s.sublabel && <span className="text-cocoa-300 text-xs">{s.sublabel}</span>}
                      </span>
                      <span className="tracking-luxe text-cocoa-300 text-[10px] uppercase">
                        {TYPE_LABEL[s.type]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link
              href={`/search?q=${encodeURIComponent(term)}`}
              onClick={onClose}
              className="tracking-luxe text-cocoa-600 hover:text-champagne-600 mt-4 inline-block text-[11px] font-medium uppercase underline underline-offset-4"
            >
              See all results for “{term}”
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
