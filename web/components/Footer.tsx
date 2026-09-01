import Link from "next/link";
import { Send, ShieldCheck } from "lucide-react";
import { PROOF_OF_POTATO_URL } from "@/lib/config";
import { SITE_NAME } from "@/lib/siteBrand";

/** Footer links: validator-blue, underlined, so they read as links on white. The
 *  old rule-coloured underline is 1.34:1 and effectively invisible here. */
const footerLink =
  "text-[#2F578C] underline underline-offset-2 transition-colors hover:text-[#1B3158]";

export function Footer() {
  return (
    <footer className="border-t border-[#D5E0E7] py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 text-xs text-[#41464C] sm:flex-row sm:px-6">
        <div className="flex flex-col items-center gap-1 sm:items-start">
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#664C88]" />
            {SITE_NAME}, an open-source launchpad where the community is welcome to contribute.
          </p>
          <p>
            Tokens listed here are created by third parties.{" "}
            <span className="text-[#41464C]">We do not endorse any token.</span>{" "}
            {/* Docs leads the row on purpose: it is the "how does any of this work"
                entry point, and the rest of these are secondary or legal. */}
            <Link href="/docs" className={footerLink}>
              Docs
            </Link>
            {" · "}
            <Link href="/analytics" className={footerLink}>
              Analytics
            </Link>
            {" · "}
            <Link href="/feedback" className={footerLink}>
              Feedback
            </Link>
            {" · "}
            <Link href="/privacy" className={footerLink}>
              Privacy
            </Link>
            {" · "}
            <Link href="/terms" className={footerLink}>
              Terms &amp; Disclaimers
            </Link>
          </p>
        </div>
        <div className="flex flex-col items-center gap-1 sm:items-end">
          <a
            href="https://t.me/potatopad"
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 py-2 transition-colors hover:text-[#1B3158] sm:py-0"
          >
            <Send className="h-3.5 w-3.5 text-[#664C88]" />
            Community Telegram
          </a>
          {/* Attribution required by the project license. Keep this credit visible. */}
          <a
            href={PROOF_OF_POTATO_URL}
            target="_blank"
            rel="noreferrer"
            className="py-2 font-medium text-[#664C88] transition-colors hover:text-[#412C5C] sm:py-0"
          >
            Made by proofofpotato.com
          </a>
        </div>
      </div>
    </footer>
  );
}
