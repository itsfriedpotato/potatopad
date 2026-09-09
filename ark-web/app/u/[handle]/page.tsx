import type {Metadata} from "next";
import Link from "next/link";

import {avatarSrc} from "@/lib/avatar/assign";
import {deriveUsername, firstFreeUsername, normalizeUsername} from "@/lib/profile/name";
import {suggestionCandidates, visibleTo, type ProfileRow} from "@/lib/profile/edit";
import {profileStore} from "@/lib/profile/store";
import {launchesBy, readAllLaunches, resolveLogo} from "@/lib/board";
import {balancesOf} from "@/lib/portfolio/balances";
import {foldPortfolio, sweepableTokens} from "@/lib/portfolio/holdings";
import {foldBasis, foldPnl, type Pnl} from "@/lib/portfolio/basis";
import {basisFillsFrom, fillStore, keeperHealth, type KeeperHealth} from "@/lib/portfolio/fills";
import {publicClient} from "@/lib/swap";
import {formatCompactUsd, formatUsd} from "@/lib/arc";
import {formatAge} from "@/lib/lastTrade";
import {TokenAvatar} from "@/components/TokenAvatar";
import {CopyAddress} from "@/app/token/[address]/CopyAddress";

import {isXStatus, xConfig, xStatusMessage, X_STATUS_PARAM} from "@/lib/profile/x";
import {EditProfile} from "./EditProfile";
import {XConnect, XGlyph} from "./XConnect";

/**
 * A PERSON'S PAGE.
 *
 * 🔴 THE NAME AND FACE ARE DERIVED UNTIL SOMEBODY CLAIMS THEM. `deriveUsername`
 * and `avatarSrc` are pure functions of the address, so every wallet has a
 * profile the moment anyone asks for one and no row has to exist first. A stored
 * `username` or `avatar_url` OVERRIDES them; nothing else about this page
 * changes shape when a row appears.
 *
 * THREE STATES AND NOT TWO, WHICH IS THE HABIT THIS CODEBASE KEEPS. A field that
 * was never set renders as "not set", a store that could not be read renders as
 * "could not read", and a hidden section renders as hidden. None of them renders
 * as empty, because an empty table is a claim and we have not always looked.
 *
 * WHAT IS HERE AND WHAT IS NOT. Holdings are a live read - `balanceOf` across
 * every launch, plus the wallet's own USDC - so they need no indexer and no
 * stored state. PnL does: a gain is a balance measured against what was PAID for
 * it, and nothing on this site records a fill yet. So the page shows what a
 * wallet HOLDS and says plainly that it is not showing what that cost. A "PnL"
 * column filled with a price change since launch would be a number, and it would
 * not be anybody's profit.
 */

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export async function generateMetadata({
  params,
}: {
  params: Promise<{handle: string}>;
}): Promise<Metadata> {
  const {handle} = await params;
  // The CLAIMED name when there is one, so the browser tab and the heading say
  // the same thing. Reading the derived name here while the page renders a
  // claimed one is not a small inconsistency: the tab is what a person scans a
  // row of windows for.
  let claimed: string | null = null;
  try {
    const store = profileStore();
    const row = IS_ADDRESS.test(handle)
      ? await store.readProfile(handle)
      : await store.readByUsername(normalizeUsername(handle));
    claimed = row?.username ?? null;
  } catch {
    // A title is not worth failing a page over. The derived name below is the
    // same answer the page falls back to.
  }
  const name = claimed ?? (IS_ADDRESS.test(handle) ? deriveUsername(handle) : handle);
  return {title: `${name} on Argus`};
}

/// A follower count, short. `Intl` rather than a hand rolled thousands rule,
/// because it already knows that 1,200 is 1.2K and 999,999 is not 1000K.
function followers(n: number): string {
  return `${new Intl.NumberFormat("en-US", {notation: "compact", maximumFractionDigits: 1}).format(n)} followers`;
}

function short(a: string): string {
  return `${a.slice(0, 6)}...${a.slice(-4)}`;
}

/// A gain or a loss, with its sign, and the class that colours it.
///
/// 🔴 ZERO IS NEITHER. Painted green a flat position reads as a small win, and
/// this returns the neutral colour for it rather than picking a side. The plus
/// sign is carried explicitly because `formatUsd` never emits one and "$412.03"
/// beside "$33.93" gives a reader no way to tell a profit from a cost.
function signedUsd(usdc6: bigint): {text: string; tone: string} {
  if (usdc6 === 0n) return {text: formatUsd(0n), tone: "text-muted"};
  const up = usdc6 > 0n;
  return {
    text: `${up ? "+" : "-"}${formatUsd(up ? usdc6 : -usdc6)}`,
    tone: up ? "text-gain" : "text-loss",
  };
}

/// A raw base-unit balance as a readable quantity.
///
/// Integer arithmetic on the bigint, NOT `Number(raw) / 10 ** decimals`: an
/// 18-decimal balance of any size worth showing is past 2^53, so the float route
/// starts lying at exactly the point somebody cares. Four figures after the
/// point, trailing zeros trimmed, because the dollar value beside it is the
/// figure being compared and this one only has to say "how much of the thing".
function tokenAmount(raw: bigint, decimals: number): string {
  const unit = 10n ** BigInt(decimals);
  const whole = (raw / unit).toLocaleString("en-US");
  const frac = (raw % unit).toString().padStart(decimals, "0").slice(0, 4).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{handle: string}>;
  /// 🔴 THE RETURN TRIP LANDS HERE. `app/api/auth/x/callback` redirects to
  /// `/u/<address>?x=<status>`, so without reading this the whole round trip is
  /// silent: a user comes back from X and the page looks exactly as it did
  /// before they left, whether they connected, cancelled, or were refused
  /// because the handle is on somebody else's profile.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const {handle} = await params;

  // Narrowed by `isXStatus`, never trusted: it is a value off a URL that anyone
  // can type, so an unknown one renders nothing rather than being echoed back.
  const rawStatus = (await searchParams)[X_STATUS_PARAM];
  // Hoisted rather than narrowed inline: a type predicate narrows the VARIABLE
  // it is handed, so `isXStatus(cond ? raw : null)` checks the right value and
  // narrows nothing. A repeated `?x=a&x=b` arrives as an array and is dropped.
  const oneStatus = typeof rawStatus === "string" ? rawStatus : null;
  const xStatus = isXStatus(oneStatus) ? oneStatus : null;

  /* ------------------------- who this page is about ----------------------- */

  // A handle is EITHER an address or a claimed name. The name lookup is what
  // makes a saved username worth having: a name you can claim and cannot visit
  // is half a feature, and the "no profile has claimed this name" copy below is
  // false the moment somebody claims one.
  const store = profileStore();
  let row: ProfileRow | null = null;
  let storeRead = true;
  try {
    row = IS_ADDRESS.test(handle)
      ? await store.readProfile(handle)
      : await store.readByUsername(normalizeUsername(handle));
  } catch (e) {
    // 🔴 NOT `row = null`. "We could not read it" is a different fact from
    // "there is no profile", and collapsing them would show a stranger's page
    // as blank during an outage and invite its owner to claim a name they hold.
    console.error("profile read failed:", e);
    storeRead = false;
  }

  const who = IS_ADDRESS.test(handle) ? handle.toLowerCase() : (row?.address ?? null);

  if (who === null) {
    return (
      <main className="mx-auto max-w-[1180px] px-4 py-16 sm:px-10">
        <h1 className="font-display text-[26px] leading-none text-bone">
          {storeRead ? "No such profile." : "Profiles unread."}
        </h1>
        <p className="mt-3 text-[13px] text-muted">
          {storeRead
            ? "No Argus profile has claimed this name."
            : "The profile store could not be reached, so this name could not be looked up."}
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

  const view = visibleTo(row);
  const name = view.username ?? deriveUsername(who);
  const defaultFace = avatarSrc(who);
  const storedFace = resolveLogo(view.avatar_url);
  const face = storedFace ?? defaultFace;

  /* ------------------------- the name to offer ---------------------------- */

  // `firstFreeUsername` wants a synchronous predicate and a store lookup is not
  // one, so the candidates are fetched in a single call and handed over as a
  // set. A store that could not be read suggests the bare derived name: it may
  // turn out to be taken, and the save says so, which is better than blocking
  // the panel on a lookup that is already failing.
  const base = deriveUsername(who);
  let suggested = base;
  if (storeRead) {
    try {
      suggested = firstFreeUsername(base, await store.takenAmong(suggestionCandidates(base))) ?? base;
    } catch (e) {
      console.error("username suggestion failed:", e);
    }
  }

  /* ------------------------------ the launches ---------------------------- */

  // 🔴 `readAllLaunches`, NOT `readBoard`. The board caps at MAX_ROWS = 60
  // newest-first, which is right for a front page and wrong for both things
  // below it: a creator outside the newest 60 launches would show as having
  // launched nothing, and a portfolio would silently omit every holding in an
  // older token. Both failures render as a confident empty state.
  //
  // ONE READ FEEDS BOTH. `creator` is word 0 of the launch record so the
  // launches cost no extra RPC at all, and the same rows carry the prices and
  // decimals the holdings are valued with. It is cache()-wrapped, so this shares
  // one round of Portal reads with anything else rendering this request.
  //
  // Skipped entirely when the profile is private, so neither list is in the HTML
  // for somebody to read out of it.
  const wanted = view.showLaunches || view.showPositions;
  const board = wanted ? await readAllLaunches() : null;
  const mine = board ? launchesBy(board.entries, who) : [];

  // One multicall over every launch, plus one `eth_getBalance` for the wallet's
  // own USDC. Never throws: a chunk that fails becomes unreadable tokens and a
  // failed cash read becomes a null, both of which the card below prints.
  // 🔴 THE SWEEP IS KEPT, not just the fold of it. `foldPnl` needs the LIST of
  // tokens whose `balanceOf` was refused, and `Portfolio` carries only a count.
  // Without the list a refused read is indistinguishable from a position that
  // has drifted, and the row would blame the keeper for a chain hiccup that
  // fixes itself on the next render.
  const sweep =
    view.showPositions && board
      ? await balancesOf(publicClient(), who as `0x${string}`, sweepableTokens(board.entries))
      : null;
  const portfolio = sweep && board ? foldPortfolio(sweep, board.entries) : null;

  /* -------------------------------- the PnL ------------------------------- */

  // Cost basis comes from the fills index, which is a keeper's output rather
  // than a chain read: see tools/pnl-keeper. Everything here degrades to null,
  // and the card below prints WHICH of the three reasons applied rather than a
  // blank column. A store that cannot be reached is the same as one that has
  // never run, from the reader's point of view, and both say so.
  let pnl: Pnl | null = null;
  let health: KeeperHealth = {state: "never-ran", asOfBlock: null, behindBlocks: null, ageMs: null};
  if (portfolio && sweep && board) {
    try {
      const store = fillStore();
      const [rows, heartbeat, checkpoints] = await Promise.all([
        store.readFills(who),
        store.readHeartbeat(),
        store.readCheckpoints(),
      ]);
      health = keeperHealth(heartbeat, checkpoints, Date.now());
      if (health.state !== "never-ran") {
        const byToken = new Map<string, typeof rows>();
        for (const r of rows) {
          const key = r.token.toLowerCase();
          const list = byToken.get(key);
          if (list) list.push(r);
          else byToken.set(key, [r]);
        }
        const bases = new Map(
          [...byToken].map(([token, group]) => [token, foldBasis(basisFillsFrom(group))] as const)
        );
        pnl = foldPnl(portfolio, bases, board.entries, sweep.unreadable);
      }
    } catch (e) {
      // Never fatal. Holdings are a chain read and stand on their own; a fills
      // store that is down must not take the money off the page with it.
      console.error("pnl read failed:", e);
    }
  }

  // One shape for the list, whichever half produced it. A holding carries no
  // PnL fields, so they are filled with the nulls that mean "no figure" rather
  // than with zeros that would mean "broke even".
  const rows = pnl
    ? // 🔴 A CLOSED POSITION EARNS ITS ROW WITH A REALISED FIGURE, AND NOTHING
      // ELSE. `foldPnl` returns every token with fills, held or not, which is
      // right for the fold and wrong for a list: a row reading "0 JOAN / $0.00
      // / $0.00" says the wallet holds none and made nothing, which is not a
      // fact about anybody's money. Worse, that zero is usually a REFUSAL
      // rather than a measurement (a sell whose buys the index never saw), so
      // printing it states a break-even we did not observe. The count of those
      // still prints in the footnote as "incomplete", which is the honest place
      // for it.
      pnl.positions.filter(
        (p) => p.raw !== 0n || p.balanceUnreadable || (p.realisedUsdc6 ?? 0n) !== 0n
      )
    : (portfolio?.holdings ?? []).map((h) => ({
        entry: h.entry,
        raw: h.raw,
        // `marketValueUsdc6`, spelled as `Position` spells it, so the row below
        // reads one field name rather than branching on which half made it.
        marketValueUsdc6: h.valueUsdc6,
        balanceUnreadable: false,
        unrealisedUsdc6: null as bigint | null,
        realisedUsdc6: null as bigint | null,
      }));

  return (
    <main className="mx-auto max-w-[1180px] px-4 py-12 sm:px-10">
      <header className="flex flex-wrap items-start gap-x-5 gap-y-6">
        <div className="grid h-[88px] w-[88px] shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-card">
          {face ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={face} alt="" width={88} height={88} className="h-full w-full object-cover" />
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          {/* 🔴 NOTHING IS SAID WHEN NOTHING IS WRONG. A line reading "Public
              Argus profile" sat here on every public page and the owner cut it:
              public is the default, so the words told a reader what they were
              already looking at. Private is NOT the default and changes what the
              two sections below can be trusted to show, so it keeps a marker,
              and the marker is a pill beside the name rather than a sentence
              under it. Nobody reads a sentence that is absent most of the time.
              The pill carries no explanation because the sections it affects
              each say "Hidden by the owner." where the rows would have been. */}
          {/* THE NAME, ITS STATE AND ITS HANDLE ON ONE LINE. The owner asked for
              X to sit next to the username and that is also where it belongs: a
              claimed X handle is the same claim the name is, so the two read as
              one identity rather than as a field buried in a settings panel.
              ONE ROW, not a row inside a row: two edits landed on this block at
              once and left an identical flex wrapper nested in itself. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="break-words font-display text-[34px] leading-none text-bone">{name}</h1>
            {view.isPrivate ? (
              <span className="rounded-[4px] border border-line bg-nav px-2 py-1 text-[10px] uppercase tracking-[0.09em] text-muted">
                Private
              </span>
            ) : null}
            {view.x_handle ? (
              // 🔴 SERVER RENDERED, and `rel` is not decoration: `noopener`
              // stops x.com reaching back through window.opener, and a profile
              // page carries a handle the page's owner typed.
              <a
                href={`https://x.com/${view.x_handle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-nav px-2.5 py-1.5
                  text-[12px] text-bone transition-colors hover:border-gold-lo"
              >
                <XGlyph />
                <span>@{view.x_handle}</span>
                {/* The count is a FACT WITH A DATE, and the date is the link.
                    It was true when the handle was connected; X does not tell us
                    when it changes. Absent rather than zero when unknown. */}
                {view.x_followers !== null ? (
                  <span className="tabular-nums text-muted">{followers(view.x_followers)}</span>
                ) : null}
              </a>
            ) : (
              // The credentials live on the server and the decision does too.
              //
              // 🔴 `xConfig`, NOT A DIRECT ENV READ. The flow needs a client id
              // AND a key to sign its state cookie with, and the cookie key
              // falls back to the client secret when `X_STATE_SECRET` is unset.
              // That rule lives in one function; reading `TWITTER_CLIENT_ID`
              // here would enable the button on a deployment that has the id and
              // no signable cookie, and the failure would arrive at the far end
              // of an OAuth round trip instead of at this button.
              <XConnect address={who} ready={xConfig(process.env).ok} />
            )}
          </div>

          {/* WHAT CAME BACK FROM X, in the one line `xStatusMessage` owns.
              Three tones for three kinds of outcome, and they must not collapse:
              connected is good news, cancelled is a DECISION the user made and
              is not a failure, and everything else went wrong and should look
              like it. `denied` painted red would tell somebody who changed their
              mind that they broke something. */}
          {xStatus ? (
            <p
              className={`mt-2 text-[12px] ${
                xStatus === "linked"
                  ? "text-bone"
                  : xStatus === "denied"
                    ? "text-muted"
                    : "text-loss"
              }`}
            >
              {xStatusMessage(xStatus)}
            </p>
          ) : null}

          {/* THE ADDRESS AS A CONTROL, not as text. The owner asked for it to be
              copyable and this is the same button the token header uses, so the
              two cannot drift into different affordances for the same act. */}
          <div className="mt-2">
            <CopyAddress address={who} label="wallet address" />
          </div>
          {view.bio ? (
            <p className="mt-3 max-w-[640px] whitespace-pre-line text-[14px] leading-relaxed text-bone">
              {view.bio}
            </p>
          ) : null}
          {/* The one state that is neither public nor private: we did not reach
              the store, so the name and face above are the DERIVED ones and a
              claimed profile may exist that this page is not showing. */}
          {!storeRead ? (
            <p className="mt-2 text-[12px] text-loss">Profile could not be read.</p>
          ) : null}
        </div>

        {/* Rendered for everyone and drawn for nobody but the owner. The button
            is a DISPLAY decision: app/api/profile/route.ts authorises the write
            on its own and does not trust this. */}
        <EditProfile
          address={who}
          initial={row}
          suggested={suggested}
          storedAvatar={storedFace}
          defaultAvatar={defaultFace}
          driver={store.driver}
          note={store.note}
        />
      </header>

      {/* ------------------------------- HOLDINGS ------------------------------ */}
      <section className="mt-10 rounded-card border border-line bg-card">
        {/* THE TOTAL IS THE HEADLINE, which is the shape the sibling Argus
            portfolio got right: a label, one large figure, and the split under
            it. A row of names with a small number in the corner makes a reader
            add up their own money. */}
        <div className="border-b border-line px-6 py-5">
          <p className="text-[10px] uppercase tracking-[0.12em] text-gold">Total on Arc</p>
          {portfolio === null ? (
            <p className="mt-1.5 font-display text-[34px] leading-none text-muted">Hidden</p>
          ) : portfolio.totalUsdc6 !== null ? (
            <p className="mt-1.5 font-display text-[34px] leading-none tabular-nums text-bone sm:text-[44px]">
              {formatUsd(portfolio.totalUsdc6)}
            </p>
          ) : (
            // 🔴 NOT A FIGURE. The cash leg never arrived, so any number here
            // would be the token subtotal wearing the word "total".
            <p className="mt-1.5 font-display text-[34px] leading-none text-loss">Unread</p>
          )}
          {portfolio ? (
            <p className="mt-2 text-[12px] tabular-nums text-muted">
              {portfolio.cashUsdc6 === null ? "Cash unread" : `${formatUsd(portfolio.cashUsdc6)} cash`}
              {" and "}
              {formatUsd(portfolio.tokensUsdc6)} in tokens
            </p>
          ) : null}

          {/* THE PnL, and only once there is an index behind it. Unrealised is
              null the moment any one position cannot produce one, following the
              same rule the total above follows for its cash leg. Realised
              survives that, because an unindexed token contributes no sells. */}
          {/* 🔴 A ZERO IS NOT A RESULT HERE, IT IS AN ABSENCE. "$0.00 realised"
              on a wallet that has never sold anything reads as a measured
              break-even, and next to "Unrealised unavailable" it made a line
              that said nothing twice. Each half prints only when it has
              something to say, and the line disappears when neither does. The
              reason a figure is missing still prints, in the footnote, where it
              belongs. */}
          {pnl && (pnl.unrealisedUsdc6 !== null || pnl.realisedUsdc6 !== 0n) ? (
            <p className="mt-1.5 text-[12px] tabular-nums">
              {pnl.unrealisedUsdc6 !== null ? (
                <span className={signedUsd(pnl.unrealisedUsdc6).tone}>
                  {signedUsd(pnl.unrealisedUsdc6).text} unrealised
                </span>
              ) : null}
              {pnl.unrealisedUsdc6 !== null && pnl.realisedUsdc6 !== 0n ? (
                <span className="text-muted"> and </span>
              ) : null}
              {pnl.realisedUsdc6 !== 0n ? (
                <span className={signedUsd(pnl.realisedUsdc6).tone}>
                  {signedUsd(pnl.realisedUsdc6).text} realised
                </span>
              ) : null}
            </p>
          ) : null}
        </div>

        {!view.showPositions ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[13px] text-bone">Hidden by the owner.</p>
            <p className="mt-1.5 text-[12px] text-muted">Balances stay public on Arc.</p>
          </div>
        ) : portfolio === null ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[13px] text-loss">Holdings unread.</p>
          </div>
        ) : (
          <>
            {/* CASH FIRST, and always drawn. On Arc the gas token IS USDC, so
                this is the wallet's cash rather than a position, and a wallet
                with no launches in it still has an answer here. */}
            <div className="flex items-center gap-3 px-6 py-3.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[11px] font-medium text-muted">
                $
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-bone">USDC</span>
                <span className="block truncate font-mono text-[11px] text-muted">Cash</span>
              </span>
              <span className="shrink-0 text-[13px] tabular-nums text-bone">
                {portfolio.cashUsdc6 === null ? (
                  <span className="text-loss">Unread</span>
                ) : (
                  formatUsd(portfolio.cashUsdc6)
                )}
              </span>
            </div>

            {/* 🔴 THE PnL VIEW IS A SUPERSET, WHICH IS WHY IT REPLACES THE
                LIST RATHER THAN DECORATING IT. `foldPnl` returns the holdings
                AND the tokens this wallet has fully exited, and a closed
                position is exactly where a realised figure lives. Rendering
                holdings and hanging PnL off them would drop every trade a
                person actually finished. Same order either way: value first,
                closed last. */}
            {rows.length > 0 ? (
              <ul className="divide-y divide-line/60 border-t border-line/60">
                {rows.map((h) => (
                  <li key={h.entry.address}>
                    <Link
                      href={`/token/${h.entry.address}`}
                      className="flex items-center gap-3 px-6 py-3 transition-colors hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)]"
                    >
                      <TokenAvatar
                        src={h.entry.logo}
                        symbol={h.entry.symbol}
                        size={28}
                        address={h.entry.address}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-bone">{h.entry.name}</span>
                        <span className="block truncate font-mono text-[11px] text-muted">
                          {h.balanceUnreadable
                            ? "Balance unread"
                            : `${tokenAmount(h.raw, h.entry.decimals)} ${h.entry.symbol}`}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-[13px] tabular-nums text-bone">
                          {h.balanceUnreadable ? "" : formatUsd(h.marketValueUsdc6)}
                        </span>
                        {h.unrealisedUsdc6 !== null ? (
                          <span
                            className={`block text-[11px] tabular-nums ${signedUsd(h.unrealisedUsdc6).tone}`}
                          >
                            {signedUsd(h.unrealisedUsdc6).text}
                          </span>
                        ) : h.realisedUsdc6 !== null && h.raw === 0n ? (
                          // A closed position has no unrealised figure to give,
                          // and its realised one is the only reason it is here.
                          <span
                            className={`block text-[11px] tabular-nums ${signedUsd(h.realisedUsdc6).tone}`}
                          >
                            {signedUsd(h.realisedUsdc6).text} realised
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="border-t border-line/60 px-6 py-8 text-center">
                <p className="text-[13px] text-bone">No pad tokens held.</p>
              </div>
            )}

            {/* WHAT THE FIGURES ABOVE DO NOT COVER, in one line rather than a
                paragraph. The unreadable count is what makes the total a floor
                instead of a claim, and it prints only when it is not zero. */}
            {/* 🔴 WHY A FIGURE IS MISSING, NOT JUST THAT IT IS. Three causes
                and they send a reader to three different places: the keeper has
                not walked a token yet, the keeper's fills are demonstrably
                short for one, or a `balanceOf` was refused this render and
                fixes itself on the next. A page that said only "no PnL" would
                send somebody to look at an indexer that is working. */}
            <p className="border-t border-line/60 px-6 py-3 text-[11px] text-muted">
              {portfolio.checked} launch{portfolio.checked === 1 ? "" : "es"} checked
              {portfolio.unreadable > 0 ? `, ${portfolio.unreadable} unreadable` : ""}.{" "}
              {health.state === "never-ran"
                ? "Cost basis is not indexed yet, so no PnL."
                : // formatAge is (then, now) in SECONDS and carries its own
                  // "ago", so an age in milliseconds becomes the gap from zero.
                  // Reused rather than re-rounded here, because the board's
                  // "3m ago" and this one must not disagree about what 3m is.
                  `PnL as of ${formatAge(0, Math.floor(health.ageMs / 1000))}${
                    health.state === "stale" ? ", which is behind" : ""
                  }.`}
              {pnl && pnl.unindexed > 0 ? ` ${pnl.unindexed} not indexed.` : ""}
              {pnl && pnl.incomplete > 0 ? ` ${pnl.incomplete} incomplete.` : ""}
              {pnl && pnl.unreadableBalances > 0
                ? ` ${pnl.unreadableBalances} balance${pnl.unreadableBalances === 1 ? "" : "s"} unread.`
                : ""}
            </p>
          </>
        )}
      </section>

      <section className="mt-10 rounded-card border border-line bg-card">
        <div className="flex items-center justify-between border-b border-line px-6 py-5">
          <h2 className="font-display text-[17px] leading-none text-bone">Launches</h2>
          {view.showLaunches ? (
            <span className="text-[12px] tabular-nums text-muted">{mine.length}</span>
          ) : null}
        </div>

        {!view.showLaunches ? (
          <div className="px-6 py-10 text-center">
            {/* HIDDEN, NEVER "none". This wallet may have launched twenty
                tokens; the owner asked us not to list them. */}
            <p className="text-[13px] text-bone">Hidden by the owner.</p>
            <p className="mt-1.5 text-[12px] text-muted">Launches stay public on chain.</p>
          </div>
        ) : board === null ? (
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

      <p className="mt-6 text-[12px] text-muted">Activity arrives with the ledger index.</p>
    </main>
  );
}
