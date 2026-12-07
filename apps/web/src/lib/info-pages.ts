import { SITE } from './site';

/**
 * Support and policy pages.
 *
 * A page is public only when `approved` is true AND it contains no "[CONFIRM: ...]" marker.
 * Otherwise production shows a short holding note, while `next dev` shows the full draft for review.
 * Set `approved: true` only after the business owner has approved that page's wording.
 */
export interface InfoSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface InfoPage {
  title: string;
  description: string;
  approved: boolean;
  sections: InfoSection[];
}

const EMAIL = SITE.contact.email;

export const INFO_PAGES: Record<string, InfoPage> = {
  contact: {
    title: 'Contact Us',
    description: 'How to reach Aureva Atelier about orders, sizing, exchanges and returns.',
    // Contains only details already published on the site.
    approved: true,
    sections: [
      {
        heading: 'Write to us',
        paragraphs: [
          `Email: ${EMAIL}`,
          'Please include your order number if your message is about an order.',
        ],
      },
      {
        heading: 'Follow us',
        paragraphs: ['Instagram: @aureva__atelier'],
      },
      { heading: 'Where we are', paragraphs: [SITE.contact.address] },
    ],
  },

  shipping: {
    title: 'Shipping & Delivery',
    description: 'Delivery areas, charges and timelines for Aureva Atelier orders.',
    approved: false,
    sections: [
      {
        heading: 'Where we deliver',
        paragraphs: [
          'We deliver within India only.',
          'Courier coverage differs by PIN code. We check it before dispatching your order. If we cannot deliver to your address, we will contact you and cancel the order at no charge.',
        ],
      },
      {
        heading: 'Delivery charges',
        paragraphs: [
          'Any delivery charge, and any free delivery offer that applies, is shown at checkout before you place your order.',
        ],
      },
      {
        heading: 'Dispatch and delivery time',
        paragraphs: [
          'Orders are usually dispatched within [CONFIRM: number] business days.',
          'Delivery usually takes [CONFIRM: number range] business days after dispatch. These are estimates, not guarantees.',
        ],
      },
      {
        heading: 'Cash on delivery',
        paragraphs: [
          'We currently accept Cash on Delivery only. Please keep the exact amount ready if you can.',
        ],
      },
      {
        heading: 'Questions about a delivery',
        paragraphs: [`Email ${EMAIL} with your order number.`],
      },
    ],
  },

  faq: {
    title: 'Frequently Asked Questions',
    description: 'Answers about ordering, payment, delivery, exchanges and accounts.',
    approved: false,
    sections: [
      {
        heading: 'How can I pay?',
        paragraphs: ['By Cash on Delivery. Online payment is not available at present.'],
      },
      {
        heading: 'Do I need an account to order?',
        paragraphs: [
          'No, you can check out as a guest. If you later create an account with the same email address and verify it, your earlier orders appear in that account.',
        ],
      },
      {
        heading: 'Can I cancel my order?',
        paragraphs: ['Yes, before it is packed. See our Cancellation Policy.'],
      },
      {
        heading: 'Can I exchange a size?',
        paragraphs: [
          'We offer one size exchange per order within 7 days of delivery, subject to conditions and stock. See the Exchange & Return Policy.',
        ],
      },
      {
        heading: 'My item arrived damaged or wrong. What do I do?',
        paragraphs: [
          `Email ${EMAIL} within 48 hours of delivery with your order number and clear photographs.`,
        ],
      },
      {
        heading: 'Why does my piece differ slightly from the photograph?',
        paragraphs: [
          'Handcrafted embroidery and delicate fabrics vary a little from piece to piece, and colours can look different from screen to screen.',
        ],
      },
    ],
  },

  'size-guide': {
    title: 'Size Guide',
    description: 'Aureva Atelier garment sizes.',
    approved: false,
    sections: [
      {
        heading: 'Sizes',
        bullets: ['S: size 38', 'M: size 40', 'L: size 42', 'XL: size 44'],
        paragraphs: ['Not every style is made in every size.'],
      },
      {
        heading: 'Garment measurements',
        paragraphs: [
          '[CONFIRM: bust, waist, hip and length measurements in inches for each size and style]',
        ],
      },
      {
        heading: 'Need help choosing?',
        paragraphs: [`Email ${EMAIL} with your measurements and the style you like.`],
      },
    ],
  },

  'care-guide': {
    title: 'Garment Care',
    description: 'How to look after hand-embroidered chikankari garments.',
    approved: false,
    sections: [
      {
        heading: 'Washing',
        bullets: [
          'Hand wash gently in cold water with a mild detergent, or dry clean.',
          'Wash separately, especially for the first few washes.',
          'Do not bleach, scrub the embroidery or wring the garment.',
        ],
      },
      {
        heading: 'Drying and ironing',
        bullets: [
          'Dry in shade.',
          'Iron on the reverse side at a low heat, with a cloth over the embroidery.',
        ],
      },
      {
        heading: 'Storing',
        bullets: ['Store folded in a cool, dry place, away from sharp accessories.'],
      },
    ],
  },

  'privacy-policy': {
    title: 'Privacy Policy',
    description: 'What personal information Aureva Atelier collects and how it is used.',
    approved: false,
    sections: [
      {
        heading: 'Who we are',
        paragraphs: [
          'Aureva Atelier sells women’s clothing online at aurevaatelier.in. The business responsible for your information is [CONFIRM: registered business or proprietor name and full postal address].',
        ],
      },
      {
        heading: 'What we collect',
        bullets: [
          'Your name, email address, phone number and delivery address.',
          'Your orders, exchange and return requests, and messages to us.',
          'If you create an account: your password (stored only in scrambled, hashed form) and your wishlist.',
          'If you write a review: your rating, text and any photographs you upload.',
          'Technical records such as IP address and browser type, kept for security and troubleshooting.',
        ],
      },
      {
        heading: 'What we do not collect',
        paragraphs: [
          'We accept Cash on Delivery only, so we do not collect card or bank details at checkout. We do not use advertising or analytics trackers.',
        ],
      },
      {
        heading: 'How we use it',
        bullets: [
          'To process, deliver and support your orders.',
          'To send order, account and password emails.',
          'To protect the website from fraud and misuse.',
          'To meet legal, tax and accounting duties.',
        ],
      },
      {
        heading: 'Who we share it with',
        paragraphs: [
          'We do not sell your information. We share only what is needed with delivery partners, and with the service providers that run the website: Netlify and Render (hosting), Neon (database), Cloudinary (images) and Resend (email). Some of them store data outside India. We may also disclose information when the law requires it.',
        ],
      },
      {
        heading: 'Browser storage',
        paragraphs: [
          'We store small items in your browser so that your bag, wishlist, sign-in and delivery PIN code work. You can clear them in your browser settings.',
        ],
      },
      {
        heading: 'How long we keep it',
        paragraphs: [
          'We keep order records for as long as tax and accounting law requires. Other account information is kept until you ask us to delete your account.',
        ],
      },
      {
        heading: 'Your choices',
        paragraphs: [
          `You may ask to see, correct or delete your personal information, or withdraw consent, by emailing ${EMAIL}.`,
        ],
      },
      {
        heading: 'Grievance officer',
        paragraphs: [
          '[CONFIRM: name and designation of the grievance officer]',
          `Email: ${EMAIL}. We will acknowledge a complaint within 48 hours and aim to resolve it within one month.`,
        ],
      },
    ],
  },

  terms: {
    title: 'Terms and Conditions',
    description: 'The terms that apply when you use aurevaatelier.in or order from Aureva Atelier.',
    approved: false,
    sections: [
      {
        heading: 'About these terms',
        paragraphs: [
          'These terms apply when you use aurevaatelier.in or place an order. The seller is [CONFIRM: registered business or proprietor name, full postal address and GSTIN if registered].',
        ],
      },
      {
        heading: 'Products and prices',
        paragraphs: [
          'Prices are in Indian rupees. [CONFIRM: whether prices include all taxes]. We try to show colours and details accurately, but handcrafted pieces and screens vary.',
          'If a price or description is clearly wrong, we may cancel the affected order and will tell you.',
        ],
      },
      {
        heading: 'Orders',
        paragraphs: [
          'An order is an offer to buy. It is accepted when we confirm and dispatch it. We may decline or cancel an order if the item is unavailable, we cannot deliver to your address, or we suspect misuse.',
        ],
      },
      {
        heading: 'Payment',
        paragraphs: ['Payment is by Cash on Delivery only.'],
      },
      {
        heading: 'Delivery, cancellation, exchanges and returns',
        paragraphs: [
          'Our Shipping & Delivery, Cancellation, Exchange & Return and Refund policies form part of these terms.',
        ],
      },
      {
        heading: 'Your account and content',
        paragraphs: [
          'Keep your password private. Reviews and photographs you submit must be your own, honest and lawful. By submitting them you allow us to show them on the website. We may remove content that breaks these terms.',
        ],
      },
      {
        heading: 'Our content',
        paragraphs: [
          'Photographs, designs, text and branding on this website belong to Aureva Atelier or are used with permission.',
        ],
      },
      {
        heading: 'Law and disputes',
        paragraphs: [
          'These terms are governed by the laws of India, and the courts at [CONFIRM: city] have jurisdiction. Nothing here limits your rights under consumer protection law.',
        ],
      },
    ],
  },

  'cancellation-policy': {
    title: 'Cancellation Policy',
    description: 'When and how an Aureva Atelier order can be cancelled.',
    approved: false,
    sections: [
      {
        heading: 'Cancelling your order',
        paragraphs: [
          'You can cancel an order until it is packed. Signed-in customers can do this from My Orders.',
          `You can also email ${EMAIL} with your order number.`,
        ],
      },
      {
        heading: 'After dispatch',
        paragraphs: [
          'An order that has been packed or shipped can no longer be cancelled online. Contact us and we will help where we can. Exchanges and returns then follow the Exchange & Return Policy.',
        ],
      },
      {
        heading: 'Cancellation by us',
        paragraphs: [
          'We may cancel an order if an item is unavailable, we cannot deliver to your address, or a price or description was clearly wrong. We will tell you.',
        ],
      },
      {
        heading: 'Charges',
        paragraphs: ['Cash on Delivery orders cancelled before dispatch cost you nothing.'],
      },
    ],
  },

  'refund-policy': {
    title: 'Refund Policy',
    description: 'When Aureva Atelier refunds an order and how the money is returned.',
    approved: false,
    sections: [
      {
        heading: 'When we refund',
        paragraphs: [
          'We refund items that are defective, damaged, incorrect or otherwise eligible for a refund under applicable law. Report damaged, defective or incorrect items within 48 hours of delivery with photographs.',
          'We do not refund correctly supplied items for a change of mind or size preference.',
        ],
      },
      {
        heading: 'How refunds are paid',
        paragraphs: [
          'Because orders are paid in cash, we refund by [CONFIRM: for example UPI or bank transfer] after you give us the details.',
          'Refunds are made within [CONFIRM: number] business days of approval.',
        ],
      },
      {
        heading: 'Cancelled orders',
        paragraphs: ['If you cancel before paying on delivery, there is nothing to refund.'],
      },
    ],
  },
};

export const needsConfirmation = (page: InfoPage) => JSON.stringify(page).includes('[CONFIRM');

/** Whether the page's full wording may be shown to the public. */
export const isPublishable = (page: InfoPage) => page.approved && !needsConfirmation(page);
