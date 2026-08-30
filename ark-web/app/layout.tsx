import type {Metadata} from "next";
import {Inter, Playfair_Display} from "next/font/google";
import "./globals.css";
import {Nav} from "@/components/Nav";
import {RiskGate} from "@/components/RiskGate";

const display = Playfair_Display({subsets: ["latin"], variable: "--font-display", display: "swap"});
const sans = Inter({subsets: ["latin"], variable: "--font-sans", display: "swap"});

export const metadata: Metadata = {
  title: "The Ark",
  description: "Every idea gets a seat.",
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable}`}>
      <body className="font-sans bg-page text-bone antialiased">
        <Nav />
        {children}
        <footer className="mx-auto max-w-[1180px] px-4 sm:px-10 py-10 mt-16 border-t border-line
                           flex flex-wrap gap-x-8 gap-y-2 text-[12px] text-muted/70">
          <span>The Ark. Nothing here is financial advice.</span>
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
