'use client';

import { useEffect, useState } from 'react';
import type { ProductDetail } from '@aureva/shared';
import { ADMIN_TOKEN_KEY } from '@/components/admin/admin-app';
import { ProductView } from '@/components/product/product-view';
import { ApiRequestError, apiFetch } from '@/lib/api';

/** Shows a draft exactly as customers will see it once published. Admin-only. */
export function PreviewProduct({ id }: { id: string }) {
  const [product, setProduct] = useState<ProductDetail | null>(null);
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
    apiFetch<ProductDetail>(`/admin/products/${id}/preview`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(setProduct)
      .catch((e) =>
        setError(e instanceof ApiRequestError ? e.message : 'Could not load the preview'),
      );
  }, [id]);

  if (error) {
    return (
      <p role="alert" className="container-luxe text-danger py-24 text-center">
        {error}
      </p>
    );
  }
  if (!product)
    return <p className="container-luxe text-cocoa-300 py-24 text-center">Loading preview…</p>;
  return (
    <>
      <div
        role="status"
        className="bg-champagne-100 text-cocoa-700 tracking-luxe py-2 text-center text-[11px] uppercase"
      >
        Admin preview — this page is not visible to customers until the product is published
      </div>
      <ProductView product={product} />
    </>
  );
}
