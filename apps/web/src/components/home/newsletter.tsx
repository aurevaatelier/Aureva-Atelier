'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { emailSchema } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Reveal } from '@/components/ui/reveal';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError, subscribeToNewsletter } from '@/lib/api';

export function Newsletter() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const toast = useToast();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setError('Please enter a valid email address');
      return;
    }
    setError(undefined);
    setLoading(true);
    try {
      await subscribeToNewsletter(parsed.data);
      setDone(true);
      toast.success('Welcome to Aureva', 'You’re on the list.');
    } catch (err) {
      const message =
        err instanceof ApiRequestError && err.status === 429
          ? 'Too many attempts — please try again in a minute.'
          : 'Something went wrong. Please try again.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="newsletter-title"
      className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 lg:py-24"
    >
      <Reveal>
        <div className="bg-[#E8CFC9]/35 px-6 py-14 text-center sm:px-16 lg:py-16">
          <p className="eyebrow">The inner circle</p>
          <h2
            id="newsletter-title"
            className="mt-3 text-3xl uppercase tracking-[0.14em] sm:text-4xl"
          >
            A note from Aureva
          </h2>
          <span aria-hidden className="bg-champagne-400 mx-auto mt-5 block h-px w-12" />
          <p className="text-cocoa-400 mx-auto mt-5 max-w-md text-[15px] leading-relaxed">
            Be the first to discover new collections, exclusive releases and stories from our
            atelier.
          </p>

          {done ? (
            <p role="status" className="font-display text-cocoa-600 mt-9 text-2xl">
              Thank you — see you in your inbox.
            </p>
          ) : (
            <form
              onSubmit={onSubmit}
              noValidate
              className="mx-auto mt-9 flex max-w-md flex-col gap-3 sm:flex-row sm:items-start"
            >
              <div className="flex-1 text-left">
                <Input
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="Your email address"
                  aria-label="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={error}
                />
              </div>
              <Button type="submit" loading={loading} className="h-12 sm:px-8">
                Subscribe
              </Button>
            </form>
          )}
          <p className="text-cocoa-400/80 mt-5 text-xs">
            We respect your privacy. Unsubscribe at any time.
          </p>
        </div>
      </Reveal>
    </section>
  );
}
