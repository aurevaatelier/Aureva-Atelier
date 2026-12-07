import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Footer } from '@/components/layout/footer';
import { Header } from '@/components/layout/header';
import { StorefrontOnly } from '@/components/layout/storefront-only';
import { CartDrawer } from '@/components/layout/cart-drawer';
import { AuthProvider } from '@/components/providers/auth-provider';
import { CartProvider } from '@/components/providers/cart-provider';
import { WishlistProvider } from '@/components/providers/wishlist-provider';
import { ToastProvider } from '@/components/ui/toast';
import { ApiStatusNotice } from '@/components/layout/api-status-notice';
import { getHomepage, safe } from '@/lib/api';
import { SITE } from '@/lib/site';
import './globals.css';

/*
 * Self-hosted fonts (src/fonts), so builds never download anything from Google Fonts.
 * Same font builds Google Fonts serves (Cormorant Garamond v4.001, Jost v3.710, SIL OFL - licences
 * alongside), as variable fonts subset to Google's "latin" range plus the currency block
 * U+20A0-20C4, which carries the rupee sign (U+20B9) that Cormorant draws. See README > Fonts.
 */
const display = localFont({
  src: [
    { path: '../fonts/CormorantGaramond-Variable.woff2', weight: '300 700', style: 'normal' },
    {
      path: '../fonts/CormorantGaramond-Italic-Variable.woff2',
      weight: '300 700',
      style: 'italic',
    },
  ],
  variable: '--font-display',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
});

const sans = localFont({
  src: [{ path: '../fonts/Jost-Variable.woff2', weight: '100 900', style: 'normal' }],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: 'Arial',
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: SITE.name, template: `%s | ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  icons: { icon: '/favicon.ico', apple: '/icon.png' },
  robots: SITE.indexingAllowed ? { index: true, follow: true } : { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#F8F1EB', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Published announcements (cached; revalidated when the admin publishes). If the API is
  // unreachable the bar is simply hidden - promotional copy is never hardcoded as a fallback.
  const announcements = (await safe(getHomepage()))?.announcements ?? [];
  return (
    <html lang="en-IN" className={`${display.variable} ${sans.variable}`}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="bg-cocoa-600 text-ivory-50 sr-only z-50 px-4 py-2 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to content
        </a>
        <ToastProvider>
          <AuthProvider>
            <WishlistProvider>
              <CartProvider>
                <StorefrontOnly>
                  <Header announcements={announcements} />
                </StorefrontOnly>
                <main id="main">{children}</main>
                <StorefrontOnly>
                  <Footer />
                </StorefrontOnly>
                <CartDrawer />
                <ApiStatusNotice />
              </CartProvider>
            </WishlistProvider>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
