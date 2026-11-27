'use client';

import { useEffect, useState } from 'react';
import type { PublicHomepage } from '@aureva/shared';
import { ADMIN_TOKEN_KEY } from '@/components/admin/admin-app';
import { HomepageView, type HomepageData } from '@/components/home/homepage-view';
import { setAnnouncementPreview } from '@/components/layout/announcement-bar';
import {
  ApiRequestError,
  apiFetch,
  getCategories,
  getCollection,
  getFeaturedCollection,
  getProducts,
  getTestimonials,
  safe,
} from '@/lib/api';

/**
 * The DRAFT homepage, rendered by the same component as the live page. Admin-only: the draft is
 * fetched with the admin's token, and the API refuses anyone else. Nothing here is cached or
 * visible to customers.
 */
export function HomepagePreview() {
  const [home, setHome] = useState<PublicHomepage | null>(null);
  const [data, setData] = useState<HomepageData | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let token: string | null = null;
    try {
      token = window.sessionStorage.getItem(ADMIN_TOKEN_KEY);
    } catch {
      /* ignore */
    }
    if (!token)
      return setError('Sign in to the admin dashboard first, then open the preview again.');
    (async () => {
      const draft = await apiFetch<PublicHomepage>('/admin/homepage/preview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const { featuredSlug, spotlightSlug } = draft.collections;
      const [products, categories, testimonials, featured, spotlight] = await Promise.all([
        safe(getProducts({ sort: 'newest', limit: 8 })),
        safe(getCategories()),
        safe(getTestimonials()),
        safe(featuredSlug ? getCollection(featuredSlug) : getFeaturedCollection()),
        spotlightSlug ? safe(getCollection(spotlightSlug)) : null,
      ]);
      setAnnouncementPreview(draft.announcements);
      setData({
        products: products?.items ?? [],
        categories: categories?.items ?? [],
        testimonials: testimonials?.items ?? [],
        featured,
        spotlight,
      });
      setHome(draft);
    })().catch((e) =>
      setError(e instanceof ApiRequestError ? e.message : 'Could not load the preview'),
    );
    return () => setAnnouncementPreview(null);
  }, []);

  if (error) {
    return (
      <p role="alert" className="container-luxe text-danger py-24 text-center">
        {error}
      </p>
    );
  }
  if (!home || !data)
    return <p className="container-luxe text-cocoa-300 py-24 text-center">Loading preview…</p>;
  return (
    <>
      <div
        role="status"
        className="bg-champagne-100 text-cocoa-700 tracking-luxe py-2 text-center text-[11px] uppercase"
        data-testid="draft-banner"
      >
        Draft preview — customers see the published homepage until you publish
      </div>
      <HomepageView home={home} data={data} />
    </>
  );
}
