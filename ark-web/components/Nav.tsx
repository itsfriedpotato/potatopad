import Image from "next/image";
import Link from "next/link";

/// Logo only, no wordmark: the mark carries it, as specified.
export function Nav() {
  return (
    <header className="bg-nav border-b border-line">
      <div className="mx-auto max-w-[1180px] px-10 h-[72px] flex items-center gap-10">
        <Link href="/" aria-label="The Ark" className="flex items-center shrink-0">
          <Image src="/brand/ark-logo.png" alt="The Ark" width={132} height={72}
                 priority className="h-[46px] w-auto object-contain" />
        </Link>

        <nav className="flex items-center gap-9 text-[15px] text-muted">
          <Link href="/" className="hover:text-bone transition-colors">Board</Link>
          <Link href="/launches" className="hover:text-bone transition-colors">Launches</Link>
          <Link href="/tokens" className="hover:text-bone transition-colors">Arc tokens</Link>
          <Link href="/docs" className="hover:text-bone transition-colors">Docs</Link>
        </nav>

        <div className="ml-auto">
          <Link href="/create"
                className="inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on hover:bg-gold-hi transition-colors">
            Launch a token
          </Link>
        </div>
      </div>
    </header>
  );
}
