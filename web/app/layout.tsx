import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Caesar_Dressing, DM_Sans, Space_Grotesk, Space_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

/**
 * The wordmark only.
 *
 * Picked off a rendered comparison sheet rather than argued about. The first
 * attempt was Cinzel, cut from first-century Roman inscriptional capitals, which
 * is historically the right answer for a classical name and read as an ordinary
 * serif. That is a verdict about how a wordmark lands, not about what the letters
 * descend from. Caesar Dressing is carved instead of drawn: rough angular
 * strokes, condensed caps, cut rather than written.
 *
 * No faux-Greek letterforms, ever. No sigma standing in for an E. That trick
 * makes the one word on the site that must be read instantly harder to read, and
 * the mark beside it already says which myth this is.
 *
 * Scoped to the wordmark and nowhere else. Headlines stay on Arc's Space Grotesk,
 * because the point of using the chain's own type is that the pages look native
 * to it, and a carved display face across the interface would undo that.
 */
const wordmark = Caesar_Dressing({
  subsets: ["latin"],
  // The face ships one weight. The name takes its presence from size and from the
  // letterforms themselves rather than from a bold cut, which is why the header
  // sets it larger than the grotesk it replaced.
  weight: ["400"],
  variable: "--font-wordmark",
  display: "swap",
});

// Arc's own stack, so ARGUS reads as native to the chain it launches on rather
// than as a separate product bolted alongside it. Space Mono is loaded for one
// job only: addresses, block numbers and hashes.
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-space-mono",
  display: "swap",
});
import { Providers } from "./providers";
import { ChainSync } from "@/components/ChainSync";
import { DisclaimerGate } from "@/components/DisclaimerGate";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { SearchProvider } from "@/components/SearchContext";
import { SITE_URL } from "@/lib/config";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE } from "@/lib/siteBrand";



export const metadata: Metadata = {
  // Absolute base for OG/Twitter image URLs. The root social card lives at
  // /opengraph-image (app/opengraph-image.tsx) and per-token cards under
  // /token/[address]/opengraph-image. Override via NEXT_PUBLIC_SITE_URL.
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  // Next injects the file-based og/twitter images automatically; we only set
  // the copy here (same convention as the token route's generateMetadata).
  openGraph: {
    type: "website",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    siteName: SITE_NAME,
    url: SITE_URL,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export const viewport: Viewport = {
  // The page is white now. A dark theme-colour would paint a black bar above a
  // white page in mobile Chrome.
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // GA4 id is read from env (kept out of the public source) and inlined into the
  // client at build. Prod-only so localhost / dev traffic never hits analytics.
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${dmSans.variable} ${spaceMono.variable} ${wordmark.variable}`}
    >
      <body>
        {/* The dark build had an ambient top glow for terminal depth. Arc's
            aesthetic is spacious and flat: depth is a 1px rule and a panel tint,
            no shadow and no gradient, so the glow is gone rather than inverted. */}
        {process.env.NODE_ENV === "production" && gaId && (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
              strategy="afterInteractive"
            />
            <Script id="ga-init" strategy="afterInteractive">
              {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');`}
            </Script>
          </>
        )}
        {/* Self-heal: an older build registered a service worker; the current app
            does not. A stale SW keeps serving an outdated bundle even after deploys,
            which pins users to old code. Unregister any SW and drop its caches on
            load. Safe no-op when there's none. */}
        <Script id="sw-kill" strategy="beforeInteractive">
          {`if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister()})}).catch(function(){});if(self.caches){caches.keys().then(function(ks){ks.forEach(function(k){caches.delete(k)})}).catch(function(){})}}`}
        </Script>
        <Providers>
          <ChainSync />
          <DisclaimerGate />
          <SearchProvider>
            <div className="flex min-h-screen flex-col">
              <div className="sticky top-0 z-40">
                <Header />
              </div>
              <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
                {children}
              </main>
              <Footer />
            </div>
          </SearchProvider>
        </Providers>
      </body>
    </html>
  );
}
