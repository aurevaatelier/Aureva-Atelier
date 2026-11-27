'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { ProductCard } from '@/components/ui/product-card';
import { ProductCardSkeleton, Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';

const SWATCHES = [
  { name: 'Ivory', token: 'ivory', hex: '#F8F1EB', className: 'bg-ivory' },
  { name: 'Ivory 50', token: 'ivory-50', hex: '#FDFBF8', className: 'bg-ivory-50' },
  { name: 'Champagne', token: 'champagne', hex: '#C9A96E', className: 'bg-champagne' },
  { name: 'Champagne 200', token: 'champagne-200', hex: '#E8D4A8', className: 'bg-champagne-200' },
  { name: 'Cocoa', token: 'cocoa', hex: '#684E38', className: 'bg-cocoa' },
  { name: 'Cocoa 800', token: 'cocoa-800', hex: '#2B2018', className: 'bg-cocoa-800' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-cocoa-100 border-t py-14">
      <h2 className="mb-8 text-3xl">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  return (
    <div className="container-luxe py-16">
      <p className="eyebrow">Aureva Atelier</p>
      <h1 className="mt-3 text-5xl">Design system</h1>
      <p className="text-cocoa-400 mt-4 max-w-xl">
        Ivory grounds, champagne gold accents and muted brown type. Components live in{' '}
        <code className="bg-ivory-300 px-1.5 py-0.5 text-sm">src/components/ui</code>.
      </p>

      <Section title="Colour">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {SWATCHES.map((s) => (
            <div key={s.token}>
              <div className={`${s.className} border-cocoa-100 h-24 border`} />
              <p className="mt-2 text-sm font-medium">{s.name}</p>
              <p className="text-cocoa-300 text-xs">{s.hex}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Typography">
        <div className="space-y-5">
          <p className="eyebrow">Eyebrow · Jost uppercase</p>
          <p className="font-display text-cocoa-600 text-6xl">Display — Cormorant</p>
          <h3 className="text-3xl">Heading three, hand-embroidered</h3>
          <p className="max-w-prose leading-relaxed">
            Body copy is set in Jost at a relaxed measure. Chikankari is a centuries-old Lucknowi
            craft, every petal stitched by hand over weeks.
          </p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-4">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="gold">Gold</Button>
          <Button variant="ghost">Ghost</Button>
          <Button disabled>Disabled</Button>
          <Button
            loading={loading}
            onClick={() => {
              setLoading(true);
              window.setTimeout(() => setLoading(false), 1800);
            }}
          >
            Loading
          </Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
        </div>
      </Section>

      <Section title="Inputs">
        <div className="grid max-w-3xl gap-6 sm:grid-cols-2">
          <Input label="Email" type="email" placeholder="you@example.com" />
          <Input label="Pincode" placeholder="226001" hint="6-digit Indian pincode" />
          <Input label="Phone" defaultValue="12345" error="Enter a valid Indian mobile number" />
          <Input label="Disabled" disabled defaultValue="Locked" />
        </div>
      </Section>

      <Section title="Product cards">
        <div className="grid grid-cols-2 gap-x-6 gap-y-12 lg:grid-cols-4">
          <ProductCard
            href="#"
            name="Azure Bloom Chikankari Kurta"
            imageUrl="/samples/kurti-blue.jpg"
            craft="Chikankari"
            price={349900}
            compareAtPrice={449900}
            badge="New"
          />
          <ProductCard
            href="#"
            name="Azure Bloom Chikankari Kurta"
            imageUrl="/samples/kurti-blue.jpg"
            craft="Hand embroidered"
            price={299900}
          />
          <ProductCardSkeleton />
          <ProductCardSkeleton />
        </div>
      </Section>

      <Section title="Loading skeletons">
        <div className="max-w-md space-y-3">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </Section>

      <Section title="Overlays & feedback">
        <div className="flex flex-wrap gap-4">
          <Button variant="secondary" onClick={() => setModal(true)}>
            Open modal
          </Button>
          <Button variant="secondary" onClick={() => setDrawer(true)}>
            Open drawer
          </Button>
          <Button
            variant="ghost"
            onClick={() => toast.success('Added to bag', 'Azure Bloom Kurta · M')}
          >
            Success toast
          </Button>
          <Button
            variant="ghost"
            onClick={() => toast.error('Payment failed', 'Please try another method')}
          >
            Error toast
          </Button>
          <Button variant="ghost" onClick={() => toast.info('Size guide updated')}>
            Info toast
          </Button>
        </div>
      </Section>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Confirm your order"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button onClick={() => setModal(false)}>Confirm</Button>
          </>
        }
      >
        Each piece is made to order and ships within 7–10 days.
      </Modal>

      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title="Your bag"
        footer={<Button className="w-full">Checkout</Button>}
      >
        <p className="text-cocoa-400 text-sm">Your bag is empty.</p>
      </Drawer>
    </div>
  );
}
