import type { Metadata } from 'next';

const EMAIL = 'aurevaatelier2401@gmail.com';

export const metadata: Metadata = {
  title: 'Exchange & Return Policy',
  description: 'Aureva Atelier size exchange, return and refund policy.',
  alternates: { canonical: '/returns' },
};

const sectionClass = 'border-cocoa-100 border-b py-8 last:border-b-0';
const paragraphClass = 'text-cocoa-500 mt-4 leading-7';
const listClass = 'text-cocoa-500 mt-4 list-disc space-y-2 pl-6 leading-7';

export default function ReturnsPage() {
  return (
    <main className="container-luxe max-w-4xl py-14 sm:py-20">
      <header className="border-cocoa-100 border-b pb-8 text-center sm:pb-10">
        <p className="eyebrow">Aureva Atelier</p>
        <h1 className="font-display text-cocoa-800 mt-3 text-4xl sm:text-5xl">
          Aureva Atelier — Exchange &amp; Return Policy
        </h1>
      </header>

      <div className="text-cocoa-500 mt-8 leading-7">
        <p>At Aureva Atelier, every piece is thoughtfully crafted with care. We want you to love your purchase and feel confident shopping with us.</p>
        <p className="mt-4">If something isn’t quite right, we’re here to help.</p>
      </div>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">1. Size exchanges</h2>
        <p className={paragraphClass}>We offer one size exchange per order within 7 days of delivery.</p>
        <p className={paragraphClass}>To qualify for an exchange:</p>
        <ul className={listClass}>
          <li>The garment must be unworn, unwashed and unused.</li>
          <li>All original tags, labels and packaging must be intact.</li>
          <li>The garment must be free from stains, perfume, makeup, damage or signs of wear.</li>
          <li>The exchange request must be made within 7 days of delivery.</li>
        </ul>
        <p className={paragraphClass}>Size exchanges are subject to stock availability. If your preferred size is unavailable, we will help you explore an alternative.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">2. How to request an exchange</h2>
        <p className={paragraphClass}>
          Please contact us within 7 days of receiving your order at{' '}
          <a className="text-cocoa-700 underline underline-offset-4" href={`mailto:${EMAIL}`}>
            {EMAIL}
          </a>.
        </p>
        <p className={paragraphClass}>Include your order number, the item you wish to exchange and the reason for your request.</p>
        <p className={paragraphClass}>Our team will guide you through the exchange process and provide the necessary return instructions.</p>
        <p className={paragraphClass}>Please wait for our confirmation before sending your garment back.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">3. Shipping charges</h2>
        <p className={paragraphClass}>For size exchanges due to a change in size preference, the customer is responsible for the applicable return and replacement shipping charges.</p>
        <p className={paragraphClass}>If you receive a defective, damaged or incorrect item, Aureva Atelier will arrange the return shipping at no additional cost to you.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">4. Damaged, defective or incorrect items</h2>
        <p className={paragraphClass}>We take great care to ensure that every order reaches you in excellent condition.</p>
        <p className={paragraphClass}>If you receive a damaged, defective or incorrect item, please contact us within 48 hours of delivery with your order number and clear photographs of the issue.</p>
        <p className={paragraphClass}>We will review your request and arrange an appropriate resolution, which may include a replacement, exchange or refund, as applicable.</p>
        <p className={paragraphClass}>You will not be charged return shipping for an eligible defective, damaged or incorrect item.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">5. Refunds</h2>
        <p className={paragraphClass}>We do not offer refunds for a change of mind or a change in size preference on correctly supplied items.</p>
        <p className={paragraphClass}>However, if an item is defective, damaged, incorrect or otherwise eligible for a refund under applicable law, we will arrange a refund to the original payment method or another legally permitted method.</p>
        <p className={paragraphClass}>Refunds will be processed within a reasonable period after approval, in accordance with applicable requirements.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">6. Non-exchangeable items</h2>
        <p className={paragraphClass}>For hygiene and product-care reasons, we do not accept routine size exchanges or change-of-mind returns for:</p>
        <ul className={listClass}>
          <li>Custom-made or personalised garments.</li>
          <li>Garments altered or tailored at the customer’s request.</li>
          <li>Items marked as final sale, where clearly disclosed before purchase.</li>
        </ul>
        <p className={paragraphClass}>These exclusions do not affect your rights if an item is defective, incorrect or otherwise eligible for a remedy under applicable law.</p>
      </section>

      <section className={sectionClass}>
        <h2 className="font-display text-cocoa-800 text-2xl">7. Important information</h2>
        <p className={paragraphClass}>Please check the size chart and product measurements carefully before placing your order.</p>
        <p className={paragraphClass}>As our garments feature handcrafted embroidery and delicate fabrics, slight variations in embroidery, texture or finish may occur. These natural variations are part of the character of handcrafted clothing and are not, by themselves, considered defects.</p>
        <p className={paragraphClass}>Our policy does not limit any rights you may have under applicable consumer protection laws.</p>
      </section>

      <footer className="bg-ivory-100 mt-8 px-6 py-6 sm:px-8">
        <h2 className="font-display text-cocoa-800 text-xl">For exchange and return assistance</h2>
        <p className={paragraphClass}>
          Email:{' '}
          <a className="text-cocoa-700 underline underline-offset-4" href={`mailto:${EMAIL}`}>
            {EMAIL}
          </a>
        </p>
        <p className="text-cocoa-500 mt-2">Brand: Aureva Atelier</p>
      </footer>
    </main>
  );
}
