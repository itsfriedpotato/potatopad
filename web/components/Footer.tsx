import Link from "next/link";
import { Send, ShieldCheck } from "lucide-react";
import { PROOF_OF_POTATO_URL } from "@/lib/config";

export function Footer() {
  return (
    <footer className="border-t border-[#352a1f] py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 text-xs text-[#78716C] sm:flex-row sm:px-6">
        <div className="flex flex-col items-center gap-1 sm:items-start">
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#F7BE1D]/70" />
            Potato Pad, open-source, launchpad where the community is welcome to contribute.
          </p>
          <p>
            Tokens listed here are created by third parties.{" "}
            <span className="text-[#A8A29E]">We do not endorse any token.</span>{" "}
            {/* Docs leads the row on purpose: it is the "how does any of this work"
                entry point, and the rest of these are secondary or legal. */}
            <Link
              href="/docs"
              className="underline decoration-neutral-700 underline-offset-2 transition-colors hover:text-[#E8E1DF]"
            >
              Docs
            </Link>
            {" · "}
            <Link
              href="/analytics"
              className="underline decoration-neutral-700 underline-offset-2 transition-colors hover:text-[#E8E1DF]"
            >
              Analytics
            </Link>
            {" · "}
            <Link
              href="/feedback"
              className="underline decoration-neutral-700 underline-offset-2 transition-colors hover:text-[#E8E1DF]"
            >
              Feedback
            </Link>
            {" · "}
            <Link
              href="/privacy"
              className="underline decoration-neutral-700 underline-offset-2 transition-colors hover:text-[#E8E1DF]"
            >
              Privacy
            </Link>
            {" · "}
            <Link
              href="/terms"
              className="underline decoration-neutral-700 underline-offset-2 transition-colors hover:text-[#E8E1DF]"
            >
              Terms &amp; Disclaimers
            </Link>
          </p>
        </div>
        <div className="flex flex-col items-center gap-1 sm:items-end">
          <a
            href="https://t.me/potatopad"
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 py-2 transition-colors hover:text-[#E8E1DF] sm:py-0"
          >
            <Send className="h-3.5 w-3.5 text-[#F7BE1D]/70" />
            Community Telegram
          </a>
          {/* Attribution required by the project license — keep this credit visible. */}
          <a
            href={PROOF_OF_POTATO_URL}
            target="_blank"
            rel="noreferrer"
            className="py-2 font-medium text-[#EAB308]/90 transition-colors hover:text-[#F7BE1D] sm:py-0"
          >
            Made by proofofpotato.com
          </a>
        </div>
      </div>
    </footer>
  );
}
