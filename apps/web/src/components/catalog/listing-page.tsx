import type { Metadata } from 'next';
import { Suspense } from 'react';
import type { ReactNode } from 'react';
import { getCatalog } from '@/lib/api';
import {
  hasActiveFilters,
  paramsFromSearchParams,
  toApiQuery,
  toSearchString,
  type FixedScope,
} from '@/lib/listing';
import { CatalogShell } from './catalog-shell';
import { CatalogSkeleton, EmptyState, ErrorState, ListingGrid, Pagination } from './listing-parts';

/** Pieces per page. Overridable per environment (e.g. a small value to exercise pagination). */
const PAGE_SIZE = Math.min(48, Math.max(1, Number(process.env.LISTING_PAGE_SIZE) || 12));

type SearchParams = Record<string, string | string[] | undefined>;

export interface ListingConfig {
  basePath: string;
  eyebrow: string;
  title: string;
  description?: string;
  fixed: FixedScope;
  hide?: 'category'[];
  searchMode?: boolean;
  /** Shown when the scope itself has no pieces (as opposed to filters excluding everything). */
  emptyScope?: { title: string; body: string };
  /** Extra content between the heading and the results (e.g. a collection banner). */
  banner?: ReactNode;
  /** Skip the standard heading when the banner already provides one. */
  hideHeader?: boolean;
}

/**
 * SEO: the clean URL is canonical and indexable; filtered / sorted / searched variants are
 * `noindex, follow` so they don't compete with it. Deep pagination stays indexable.
 */
export function listingMetadata(
  cfg: Pick<ListingConfig, 'basePath' | 'title' | 'description' | 'fixed'>,
  searchParams: SearchParams,
): Metadata {
  const params = paramsFromSearchParams(searchParams);
  const variant = hasActiveFilters(params) || !!params.q || !!params.sort;
  return {
    title: cfg.title,
    description: cfg.description,
    alternates: {
      canonical: `${cfg.basePath}${params.page > 1 && !variant ? `?page=${params.page}` : ''}`,
    },
    robots: variant ? { index: false, follow: true } : undefined,
  };
}

export function ListingPage({
  cfg,
  searchParams,
}: {
  cfg: ListingConfig;
  searchParams: SearchParams;
}) {
  const params = paramsFromSearchParams(searchParams);
  const title = cfg.searchMode && params.q ? `Results for “${params.q}”` : cfg.title;

  return (
    <>
      {!cfg.hideHeader && (
        <header className="container-luxe py-12 text-center lg:py-16">
          <p className="eyebrow">{cfg.eyebrow}</p>
          <h1 className="mt-3 text-5xl uppercase tracking-[0.08em] sm:text-6xl">{title}</h1>
          {cfg.description && !params.q && (
            <p className="text-cocoa-400 mx-auto mt-5 max-w-xl leading-relaxed">
              {cfg.description}
            </p>
          )}
        </header>
      )}
      {cfg.banner}
      {/* Keyed by the URL so every filter change shows the loading skeleton while the server refetches. */}
      <Suspense key={JSON.stringify(searchParams)} fallback={<CatalogSkeleton />}>
        <Results cfg={cfg} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Results({ cfg, searchParams }: { cfg: ListingConfig; searchParams: SearchParams }) {
  const params = paramsFromSearchParams(searchParams);
  const defaultSort = cfg.fixed.defaultSort;
  const retryHref = `${cfg.basePath}${toSearchString(params, defaultSort)}`;

  let data;
  try {
    data = await getCatalog(toApiQuery(params, cfg.fixed, PAGE_SIZE));
  } catch {
    return (
      <div className="container-luxe pb-24">
        <ErrorState retryHref={retryHref} />
      </div>
    );
  }

  const clearHref = `${cfg.basePath}${toSearchString(
    {
      ...params,
      category: [],
      color: [],
      size: [],
      fabric: [],
      inStock: false,
      min: '',
      max: '',
      page: 1,
    },
    defaultSort,
  )}`;

  let body: ReactNode;
  if (data.total === 0) {
    const filtered = hasActiveFilters(params);
    if (params.q) {
      body = (
        <EmptyState
          title={`No results for “${params.q}”`}
          body="Check the spelling or try something broader, such as a colour (pink, yellow), a fabric (georgette) or a craft (chikankari)."
          clearHref={filtered ? clearHref : undefined}
        />
      );
    } else if (filtered) {
      body = (
        <EmptyState
          title="Nothing matches these filters"
          body="Try removing a filter to see more pieces."
          clearHref={clearHref}
        />
      );
    } else if (cfg.fixed.bestSellersOnly) {
      body = (
        <EmptyState
          title="Best sellers are on their way"
          body="This page ranks pieces by real customer orders, so it fills in as orders come in."
        />
      );
    } else {
      body = (
        <EmptyState
          title={cfg.emptyScope?.title ?? 'Coming soon'}
          body={cfg.emptyScope?.body ?? 'New pieces will appear here soon.'}
        />
      );
    }
  } else {
    body = (
      <>
        <ListingGrid items={data.items} />
        <Pagination
          basePath={cfg.basePath}
          params={params}
          defaultSort={defaultSort}
          page={data.page}
          totalPages={data.totalPages}
        />
      </>
    );
  }

  return (
    <CatalogShell
      basePath={cfg.basePath}
      params={params}
      facets={data.facets}
      total={data.total}
      sort={data.sort}
      defaultSort={defaultSort}
      hide={cfg.hide}
      searchMode={cfg.searchMode}
    >
      {body}
    </CatalogShell>
  );
}
