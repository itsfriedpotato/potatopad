import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Manrope } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});
import { Providers } from "./providers";
import { ChainSync } from "@/components/ChainSync";
import { DisclaimerGate } from "@/components/DisclaimerGate";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { SearchProvider } from "@/components/SearchContext";
import { SITE_URL } from "@/lib/config";

const SITE_TITLE = "PotatoPad: plant a coin, live on Uniswap V3";
const SITE_DESCRIPTION =
  "Launch a coin and it goes straight into a permanently locked Uniswap V3 position, live and tradable from the first block. Reward holders in ETH or give to the poor.";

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
    siteName: "PotatoPad",
    url: SITE_URL,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // GA4 id is read from env (kept out of the public source) and inlined into the
  // client at build. Prod-only so localhost / dev traffic never hits analytics.
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        {/* Ambient screen-glow: a single faint, neutral top light for terminal
            depth. No warm tint — brand color is reserved for accents. */}
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_70%_45%_at_50%_-8%,rgba(255,255,255,0.03),transparent_70%)]"
        />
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
