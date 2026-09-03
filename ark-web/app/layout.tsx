import type {Metadata} from "next";
import {Inter, Playfair_Display} from "next/font/google";
import "./globals.css";
import {Nav} from "@/components/Nav";
import {RiskGate} from "@/components/RiskGate";

const display = Playfair_Display({subsets: ["latin"], variable: "--font-display", display: "swap"});
const sans = Inter({subsets: ["latin"], variable: "--font-sans", display: "swap"});

export const metadata: Metadata = {
  title: "Argus",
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
/// dark is the absence of it. The storage key must match KEY in
/// components/ThemeToggle.tsx, and missing or unrecognised values mean "follow
/// the OS", which is why the toggle stores "system" by deleting the key.
///
/// The try/catch is around the storage read alone: it throws outright in some
/// privacy modes, and swallowing that must not also skip the OS query below it.
const THEME_SCRIPT = `(function(){var p=null;try{p=localStorage.getItem("ark:theme")}catch(e){}` +
  `if(p==="light"||(p!=="dark"&&window.matchMedia("(prefers-color-scheme: light)").matches))` +
  `document.documentElement.setAttribute("data-theme","light")})()`;

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    // suppressHydrationWarning because the script above mutates this very
    // element's attributes before React hydrates. It is scoped to <html> itself,
    // not the tree under it, so a real mismatch anywhere in the page still warns.
    <html lang="en" className={`${display.variable} ${sans.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html: THEME_SCRIPT}} />
      </head>
      <body className="font-sans bg-page text-bone antialiased">
        <Nav />
        {children}
        <footer className="mx-auto max-w-[1180px] px-4 sm:px-10 py-10 mt-16 border-t border-line
                           flex flex-wrap gap-x-8 gap-y-2 text-[12px] text-muted/70">
          <span>Argus. Nothing here is financial advice.</span>
          {/* flex-wrap, because Terms and Privacy take this row to six links and
              the unwrapped version overflowed a phone-width viewport. */}
          <span className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
            <a href="/" className="hover:text-bone">Board</a>
            <a href="/launches" className="hover:text-bone">Launches</a>
            <a href="/tokens" className="hover:text-bone">Arc tokens</a>
            <a href="/docs" className="hover:text-bone">Docs</a>
            <a href="/terms" className="hover:text-bone">Terms</a>
            <a href="/privacy" className="hover:text-bone">Privacy</a>
          </span>
        </footer>
        {/* Last in the body: it is a fixed overlay, and keeping it after the
            page means the tab order behind it is already settled when focus
            moves in. */}
        <RiskGate />
      </body>
    </html>
  );
}
