import type {Metadata} from "next";
import {Geist, Geist_Mono, Inter} from "next/font/google";
import "./globals.css";
import {Nav} from "@/components/Nav";
import {RiskGate} from "@/components/RiskGate";
import Script from "next/script";

import {Analytics} from "@/components/Analytics";
import {TELEGRAM, X_MARK} from "@/components/SocialLinks";
import {GA_ID} from "@/lib/gaId";
import {WalletProvider} from "@/lib/wallet";

/// THE DISPLAY FACE IS A SANS NOW. It was Playfair Display, a book serif, and
/// on a page whose headlines are dollar figures that read as a novel rather than
/// an instrument - "$507.9K" set in a Didone has serifs and a thin/thick stroke
/// contrast that fight a number a reader is trying to compare against the one
/// beside it.
///
/// Geist rather than more Inter: Inter still carries body text, and a display
/// face that IS the body face leaves the page with no typographic hierarchy at
/// all, only size. Geist is a technical grotesque with the numerals this site
/// actually needs - it ships true tabular figures, so a column of caps lines up
/// on the decimal instead of shimmering as digits change width under a refresh.
///
/// One line to reconsider. Everything downstream is `font-display`, 53 sites,
/// and the fallback stack in tailwind.config.ts moved with it - it used to end
/// in Georgia and serif, which would have thrown the whole site back into a book
/// for the seconds before a webfont loads, and on any device that blocks them.
const display = Geist({subsets: ["latin"], variable: "--font-display", display: "swap"});
const sans = Inter({subsets: ["latin"], variable: "--font-sans", display: "swap"});

/// THE THIRD FACE, AND IT IS FOR NUMBERS. Until now `font-mono` resolved to
/// stock Tailwind's stack, so the eight places this site sets a hex address or a
/// figure in mono rendered in Menlo, Consolas or Liberation Mono depending on
/// who was reading. The argument for which face and against JetBrains Mono is in
/// tailwind.config.ts beside the `mono` key; the short version is that Geist
/// Mono is Geist's own companion, so it matches the display face already loaded
/// two lines up, and its zero is slashed, which is what a 42-character address
/// about to be pasted into a wallet needs.
///
/// 🔴 `preload: false`, DELIBERATELY, AND IT IS A TRADE RATHER THAN A FREE WIN.
/// The other two faces are on the first screen of every route and preload
/// correctly. Preload is all-or-nothing from a root layout, so turning it on
/// here spends the latin subset - 23,108 bytes, measured - ahead of first paint
/// on EVERY route, including the board, which is the front door, has the highest
/// traffic and contains no mono at all.
///
/// What that buys is one route. Measured at 1440 and 375: /docs has five mono
/// sites and all five are below the fold, but the profile page has four ABOVE
/// it - "Cash", two holdings figures and a ticker, tops at 436 to 762. So this
/// line is not free, and the earlier version of this comment claiming nothing
/// was above the fold was simply wrong.
///
/// It is still the right way round, for two measured reasons. next/font's
/// adjusted fallback matches the real face on HEIGHT exactly - 0.00px delta at
/// 11, 13 and 16 - so the swap reflows no layout and costs no CLS; it is 18%
/// wider per glyph, so what a reader could see is text inside a fixed-width
/// block changing width, not the page moving under them. And the common path to
/// that page is the wallet menu's own "My profile" link, which sits directly
/// under the address this face renders - so by the time the profile page loads,
/// the font is usually already fetched.
///
/// Turn it on if the board's price column takes the mono. That IS above the fold
/// on the page that matters, and an 18% glyph shift across a live price column
/// is a different thing entirely from four labels on a profile.
///
/// No `weight`, so this is the variable font. It costs a few KB over shipping
/// static 400 and 500, and it buys every weight for the price - which matters
/// because the figures this face is for are the ones most likely to want a
/// medium somewhere later.
const mono = Geist_Mono({subsets: ["latin"], variable: "--font-mono", display: "swap", preload: false});

export const metadata: Metadata = {
  /// ONE RULE FOR EVERY TAB. The pages had drifted into three separators -
  /// "Docs | Argus", "Arc tokens - Argus", "... · Argus" - because each wrote
  /// its own full string. A template means a page states only its own name and
  /// cannot get the suffix wrong; `default` is what the root itself uses, since
  /// a template never applies to the segment that declares it.
  title: {default: "Argus", template: "%s - Argus"},
  description: "Every idea gets a seat.",
};

/// Runs during HTML parsing, before the browser has painted anything and long
/// before React exists on the page. That timing is the entire point: the server
/// has no way to know a visitor's stored theme, so its HTML is always the dark
/// default, and any correction made from a useEffect, or even a useLayoutEffect,
/// arrives after the wrong colours have already been on screen. A blocking
/// inline script is the only thing that runs early enough.
///
/// It only ever ADDS data-theme="light" or leaves the attribute off, because
/// dark is the absence of it. Dark is also the DEFAULT rather than a fallback:
/// the OS preference is not consulted at all, so a visitor who has never
/// touched the toggle gets dark on a light desktop, deliberately. The storage
/// key must match KEY in components/ThemeToggle.tsx, and every value that is
/// not exactly "light" — missing, "dark", garbage — means dark.
///
/// The whole body is inside the try because the storage read is the only thing
/// in it that can throw, and there is nothing left to do if it does.
const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("ark:theme")==="dark")` +
  `document.documentElement.setAttribute("data-theme","dark")}catch(e){}})()`;

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    // suppressHydrationWarning because the script above mutates this very
    // element's attributes before React hydrates. It is scoped to <html> itself,
    // not the tree under it, so a real mismatch anywhere in the page still warns.
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html: THEME_SCRIPT}} />
      </head>
      {/* `text-body` states the anchor of the scale rather than changing
          anything: the computed values here are 16px/1.5, which is exactly what
          <body> already inherited from preflight. It is on the element so the
          root of the page is a step of the scale rather than a browser default
          that happens to agree with it, and so moving `body` in
          tailwind.config.ts moves the page with it.

          🔴 It is only safe because that step's line-height is UNITLESS. A px
          line-height in the fontSize tuple inherits as an absolute, and one on
          this element would pin every descendant on the site to the same line
          box whatever its own size. The note beside the scale says so at
          length. */}
      <body className="font-sans bg-page text-body text-bone antialiased">
        {/* The one element whose only job is to carry `zoom`, so the page scales
            up on large monitors instead of stranding a 1180px column in the
            middle of a 2560px screen. Everything that renders is inside it and
            `body::before` is not, which is the whole reason it is a wrapper here
            rather than a class on <body>: the backdrop is a fixed full-viewport
            layer and has to keep measuring against the real viewport. The rule,
            the factors and the breakpoint invariant behind them are in
            app/globals.css. Plain and server-rendered on purpose - React never
            computes anything about it, so it cannot desync on hydration. */}
        <div className="app-scale">
          {/* Inside <body> rather than around it. WalletProvider is a client
              component, and wrapping the element itself would hand the server's
              <body> to the client tree for no gain - everything that needs the
              account is already in here.

              EVERYTHING is inside, including the footer and RiskGate, because
              the nav's wallet control and the trade, swap, fees and create
              panels have to read one account between them. That sharing is the
              entire feature: the authorisation was never per-panel, only the
              knowledge of it was.

              No suppressHydrationWarning, and that is a property of the provider
              rather than an omission. It initialises to disconnected, which is
              exactly what the server knows to be true, and the eth_accounts read
              lands in an effect afterwards. */}
          <WalletProvider>
            <Nav />
            {children}
            {/* `text-muted`, not `text-muted`. At 70% over the page ground
                this composites to about (113,113,111) and measures 3.80:1, under
                the 4.5:1 floor - and a footer is the one place on a site where
                the text is most often the thing somebody is squinting to read.
                The full token is 6.52:1 and the row still reads as secondary on
                size and position alone. */}
            {/* `text-small`, up from an arbitrary 12px. One step of the scale
                rather than a size nothing else on the page shares, and 13 is the
                right end of it for a row that is mostly links: the footer is the
                one place on a site where somebody is most often squinting, which
                the colour note above already says, and 12px was answering that
                complaint with the smallest size in the row. */}
            <footer className="mx-auto max-w-[1180px] px-4 sm:px-10 py-10 mt-16 border-t border-line
                               flex flex-wrap gap-x-8 gap-y-2 text-small text-muted">
              <span>Argus. Nothing here is financial advice.</span>
              {/* flex-wrap, because Terms and Privacy take this row to six links
                  and the unwrapped version overflowed a phone-width viewport.

                  "Launches" is gone with the route it pointed at - see
                  app/not-found.tsx for why that page was removed rather than
                  wired up. */}
              <span className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
                <a href="/" className="hover:text-bone">Explore</a>
                <a href="/tokens" className="hover:text-bone">Arc tokens</a>
                <a href="/stats" className="hover:text-bone">Stats</a>
                <a href="/docs" className="hover:text-bone">Docs</a>
                <a href="/terms" className="hover:text-bone">Terms</a>
                <a href="/privacy" className="hover:text-bone">Privacy</a>
                {/* Argus's OWN accounts, and they are separated from the nav
                    links by a rule rather than just sitting alongside them:
                    every link to their left goes to a page on this site, and
                    these two leave it. `rel="me"` is the one meaningful bit of
                    markup here - it is how a profile can verify back that this
                    site is the same identity, which is exactly the claim a
                    launchpad's social links are making. */}
                <span className="flex gap-x-6 border-l border-line pl-6">
                  {/* 🔴 THE MARKS CARRY AN ACCESSIBLE NAME, because replacing
                      the words with glyphs takes the link's name away with them.
                      An <svg> is not text: without `aria-label` a screen reader
                      announces these as "link" and "link", and a keyboard user
                      tabbing the footer gets two unlabelled stops. The paths are
                      imported rather than pasted - see the note on their export
                      in components/SocialLinks.tsx. */}
                  <a
                    href="https://x.com/arguspad"
                    target="_blank"
                    rel="me noopener noreferrer"
                    aria-label="Argus on X"
                    title="Argus on X"
                    className="inline-flex items-center transition-colors hover:text-bone"
                  >
                    <svg aria-hidden width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                      <path d={X_MARK} />
                    </svg>
                  </a>
                  <a
                    href="https://t.me/argus_arc"
                    target="_blank"
                    rel="me noopener noreferrer"
                    aria-label="Argus on Telegram"
                    title="Argus on Telegram"
                    className="inline-flex items-center transition-colors hover:text-bone"
                  >
                    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <path d={TELEGRAM} />
                    </svg>
                  </a>
                </span>
              </span>
            </footer>
            {/* Last in the body: it is a fixed overlay, and keeping it after the
                page means the tab order behind it is already settled when focus
                moves in. */}
            <RiskGate />
          </WalletProvider>
        </div>

        {/* Google Analytics, the same property the other Argus front end
            reports into.

            `afterInteractive` rather than `beforeInteractive`: nothing on the
            page waits on the tag, and loading it earlier would put a
            third-party request ahead of the first paint on a site whose first
            screen is a board of live prices.

            🔴 `send_page_view: false` IS LOAD-BEARING. <Analytics /> sends
            page_view itself on every route change, because this is an SPA and
            the tag's automatic event fires only on the first load. Leaving the
            automatic one on as well would double-count the landing page against
            every other page on the site. */}
        <Script
          src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
          strategy="afterInteractive"
        />
        <Script id="ga-init" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_ID}', {send_page_view: false});`}
        </Script>
        <Analytics />
      </body>
    </html>
  );
}
