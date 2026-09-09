import type {Metadata} from "next";
import Link from "next/link";

import {avatarSrc} from "@/lib/avatar/assign";
import {deriveUsername} from "@/lib/profile/name";
import {readBoard} from "@/lib/board";
import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

/**
 * A PERSON'S PAGE.
 *
 * FIRST BUILD, and what is here is what can be read honestly today: the
 * identity, and the tokens this wallet launched. Positions, history and
 * activity need the ledger indexer and are not stubbed with empty tables,
 * because an empty table is a claim and we have not looked.
 *
 * 🔴 THE NAME AND FACE ARE DERIVED, NOT STORED, and that is the whole reason
 * this route works before any database exists. `deriveUsername` and
 * `avatarSrc` are pure functions of the address, so every wallet already has a
 * profile the moment someone asks for one. When the store lands, a CLAIMED name
 * and an UPLOADED picture override these; nothing here has to change shape.
 */

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export async function generateMetadata({
  params,
}: {
  params: Promise<{handle: string}>;
}): Promise<Metadata> {
  const {handle} = await params;
  const name = IS_ADDRESS.test(handle) ? deriveUsername(handle) : handle;
  return {title: `${name} on Argus`};
}

function short(a: string): string {
  return `${a.slice(0, 6)}...${a.slice(-4)}`;
}

export default async function ProfilePage({params}: {params: Promise<{handle: string}>}) {
  const {handle} = await params;

  // 🔴 NOT `notFound()` FOR AN ADDRESS WE CANNOT PARSE. The 404 page asserts
  // the page does not exist, which is a claim about the world; a malformed
  // handle is a claim about the input. The same distinction `app/token` makes.
  if (!IS_ADDRESS.test(handle)) {
    return (
      <main className="mx-auto max-w-[1180px] px-4 py-16 sm:px-10">
        <h1 className="font-display text-[26px] leading-none text-bone">No such profile.</h1>
        <p className="mt-3 text-[13px] text-muted">
          No Argus profile has claimed this name.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-[6px] bg-gold px-4 py-2 text-[13px] font-medium text-gold-on"
        >
          Back to the board
        </Link>
      </main>
    );
  }

  const who = handle.toLowerCase();
  const name = deriveUsername(who);
  const face = avatarSrc(who);

  // Launches cost NO extra RPC: `creator` is word 0 of the launch record and
  // `readBoardWith` already fetches it. `readBoard` is cache()-wrapped, so this
  // shares one round of Portal reads with anything else rendering this request.
  const board = await readBoard();
  const mine = (board?.entries ?? []).filter(
    (e) => e.creator && e.creator.toLowerCase() === who
  );

  return (
    <main className="mx-auto max-w-[1180px] px-4 py-12 sm:px-10">
      <header className="flex flex-wrap items-start gap-x-5 gap-y-6">
        <div className="grid h-[88px] w-[88px] shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-card">
          {face ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={face} alt="" width={88} height={88} className="h-full w-full object-cover" />
          ) : null}
        </div>

        <div className="min-w-0">
          <h1 className="break-words font-display text-[34px] leading-none text-bone">{name}</h1>
          <p className="mt-2 font-mono text-[12px] text-muted">{short(who)}</p>
          <p className="mt-1 text-[12px] text-muted">Public Argus profile</p>
        </div>
      </header>

      <section className="mt-10 rounded-card border border-line bg-card">
        <div className="flex items-center justify-between border-b border-line px-6 py-5">
          <h2 className="font-display text-[17px] leading-none text-bone">Launches</h2>
          <span className="text-[12px] tabular-nums text-muted">{mine.length}</span>
        </div>

        {board === null ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[13px] text-loss">Launches unread.</p>
          </div>
        ) : mine.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[13px] text-bone">No launches yet.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line/60">
            {mine.map((e) => (
              <li key={e.address}>
                <Link
                  href={`/token/${e.address}`}
                  className="flex items-center gap-3 px-6 py-3 transition-colors hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)]"
                >
                  <TokenAvatar src={e.logo} symbol={e.symbol} size={28} address={e.address} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-bone">{e.name}</span>
                    <span className="block truncate font-mono text-[11px] text-muted">
                      ${e.symbol}
                    </span>
                  </span>
                  <span className="shrink-0 text-[13px] tabular-nums text-bone">
                    {e.marketCapUsdc6 ? formatCompactUsd(BigInt(e.marketCapUsdc6)) : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-6 text-[12px] text-muted">
        Positions and activity arrive with the ledger index.
      </p>
    </main>
  );
}
