"use client";

import Image from "next/image";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {ThemeToggle} from "@/components/ThemeToggle";
import {formatUsd} from "@/lib/arc";
import {ensureArc, walletClient} from "@/lib/swap";
import {useWallet} from "@/lib/wallet";
import {avatarSrc} from "@/lib/avatar/assign";
import {deriveUsername} from "@/lib/profile/name";
import {useEffect, useId, useRef, useState} from "react";

/// One row of the wallet menu. Layout and hover only, deliberately NO text
/// colour: Tailwind emits each utility once and the cascade decides which wins,
/// so appending `text-loss` to a string that already says `text-bone` is a coin
/// flip on stylesheet order rather than an override. Each item states its own.
const MENU_ITEM =
  "w-full rounded-[6px] px-2 py-2 text-left text-small transition-colors hover:bg-nav " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// The same slice app/token/[address]/CopyAddress.tsx uses. Deliberately
/// duplicated rather than imported: that component is a bordered pill sized for
/// a page header and dropping it into this row breaks the 44px control box the
/// theme toggle and the hamburger both hold. What is worth sharing is the
/// SHAPE of the address, which is four lines, not the styling.
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/// 20x20 in the same viewBox at the same 1.6 stroke as the theme toggle and the
/// hamburger, so all three are interchangeable inside a fixed 44px box.
/// A WALLET, not a card. The first version was a rounded rect with a full-width
/// rule across it and a dot below - which is a credit card, and reads as one at
/// every size. The difference is the compartment: a wallet is a body with a
/// card pocket set into one edge and a clasp on it, and that pocket is the whole
/// of what makes the silhouette legible at 20px.
///
/// Same 20x20 viewBox and 1.6 stroke as the theme toggle and the hamburger, so
/// all three are interchangeable inside a fixed 44px box.
const WALLET_ICON = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="2.4" y="4.9" width="15.2" height="11" rx="2.4" stroke="currentColor" strokeWidth="1.6" />
    {/* The card pocket, flush to the body's inner right edge. Drawn as a
        separate rounded rect rather than a notch cut out of the body, because a
        cut-out needs a mask and a mask needs an id - and two of these on one
        page would silently share geometry. */}
    <rect x="11.4" y="8.4" width="6.2" height="4" rx="1.4" stroke="currentColor" strokeWidth="1.6" />
    {/* The clasp. Filled rather than stroked: at this size a 0.9 radius ring is
        a smudge, and the dot is what tells the pocket from a stray rectangle. */}
    <circle cx="14.1" cy="10.4" r="0.95" fill="currentColor" />
  </svg>
);

/**
 * The nav's wallet control, and the reason the operator asked for any of this:
 * the authorisation lives in the extension and has always been global, so a
 * reader who connected in a trade panel should not meet a Connect button on the
 * next route. `useWallet` reads that one shared account.
 *
 * Disconnected it prompts. Connected it opens a menu, because "I cannot
 * disconnect or do anything" was the complaint and a chip that only copies is
 * still a dead end. The menu carries the full address, a copy, the explorer,
 * change wallet and disconnect.
 *
 * Hydration: `account`, `hasWallet` and the balance all start at the server's
 * values, so the first client frame renders the same Connect affordance the
 * server sent and everything else arrives afterwards from the effects in
 * lib/wallet.tsx.
 *
 * Width, which is the mobile constraint and the reason for three steps rather
 * than two. Below `sm` this is a 44px square and nothing else, the same trick
 * the Launch button beside it plays with its label: the row already spends its
 * width on the mark, the theme toggle, Launch and the hamburger, and the
 * hamburger is what falls off the end if anything here grows. At `sm` the
 * balance appears, which is the number the operator actually asked to see. Only
 * at `md`, where the row is wide enough to have its links back, does the
 * address join it.
 */
function WalletControl() {
  const {chosen, account, hasWallet, onArc, busy, balanceUsdc6, connect, disconnect, changeWallet} =
    useWallet();
  // Naming the wallet is what makes "Change wallet" legible: a reader with two
  // extensions needs to know which one they are currently in.
  const chosenName = chosen?.name ?? null;
  const [note, setNote] = useState<"copied" | "nowallet" | null>(null);
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // A menu that only closes by clicking its own button is a menu that gets left
  // open behind whatever the reader does next. Escape and an outside pointer
  // are the two exits a disclosure like this is expected to have.
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [menu]);

  async function copy() {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account);
      setNote("copied");
      window.setTimeout(() => setNote(null), 1600);
    } catch {
      // Clipboard is permission-gated and blocked outright in some embeds. The
      // full address is on screen in the menu regardless, so there is nothing
      // to recover and nothing worth an error toast.
    }
  }

  /// Put the wallet on Arc, prompting to ADD the chain if it has never heard of
  /// it. `ensureArc` does the whole dance - switch, and on 4902 add with the
  /// RPC, the native currency and the explorer from lib/arc.ts, then switch -
  /// so this is only the button that reaches it.
  ///
  /// Nothing here is a guard and it must not be mistaken for one. The chain is
  /// re-asserted by `ensureArc` at the moment of signing on every write path,
  /// against the wallet rather than against a reading taken earlier, because
  /// this one is stale the instant it is taken. A collect() signed on HyperEVM
  /// is why that rule exists.
  async function toArc() {
    setSwitching(true);
    try {
      await ensureArc(walletClient(chosen?.provider));
    } catch {
      // Declining a wallet prompt is a decision, not an error, and refusing to
      // add a chain is the commonest thing to decline. The chip still says the
      // wallet is on another network, which is the whole of what there is to
      // report.
    } finally {
      setSwitching(false);
    }
  }

  async function begin() {
    try {
      await connect();
      // ON CONNECT, not only from the menu. Somebody connecting a wallet to a
      // launchpad intends to trade on it, and finding out two clicks later that
      // they are on the wrong chain is the worse order to learn it in. It
      // prompts rather than switching silently: a wallet cannot change network
      // without the owner agreeing, and this only asks.
      await ensureArc(walletClient(chosen?.provider));
    } catch {
      // No extension, or a provider that refused. There is no room on this row
      // for a sentence, so the button says it briefly and the panels - which
      // have an error line - say it properly.
      setNote("nowallet");
      window.setTimeout(() => setNote(null), 2400);
    }
  }

  // The chain is read for one purpose: telling somebody their wallet is pointed
  // somewhere else. It is not a guard - `ensureArc` in lib/swap.ts is, and it
  // runs against the wallet at the moment of signing rather than against this
  // reading, which is stale the instant it is taken.
  const wrongChain = account !== null && !onArc;
  const [switching, setSwitching] = useState(false);

  // Both "not read yet" and "the read failed" have no number to format, and they
  // are deliberately not the same glyph: one is a process, the other a failure.
  /// 🔴 THE CHIP SHOWED A NAME NOBODY CHOSE, AND "cannot disagree with the page
  /// it links to" WAS THE BUG RATHER THAN THE GUARANTEE.
  ///
  /// This was `deriveUsername(account)` alone, with a note saying the chip
  /// "needs no read and cannot disagree with the page it links to". Both halves
  /// were wrong once profiles became editable. `deriveUsername` is a
  /// deterministic function OF THE ADDRESS, so it answers the same thing
  /// forever: a user who set a username saw their old derived name in the nav
  /// and their new one on their profile, which is precisely the disagreement
  /// the note claimed was impossible. Reported as "updated username but the
  /// navbar still doesn't update? even after refresh" - and a refresh could
  /// never have helped, because nothing was being read.
  ///
  /// The derived name stays as the FALLBACK, which is what it is good at: a
  /// wallet with no profile still gets a stable, pronounceable name rather than
  /// a truncated hex address.
  ///
  /// `cache: "no-store"`, because the whole failure being fixed is a stale name.
  /// A 404 is the ordinary case for an address that has never saved a profile,
  /// so it falls back silently rather than logging.
  const derived = account ? deriveUsername(account) : "";
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!account) {
      setSaved(null);
      return;
    }
    let live = true;
    fetch(`/api/profile?address=${account}`, {cache: "no-store"})
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live) setSaved(typeof j?.username === "string" && j.username ? j.username : null);
      })
      .catch(() => {
        // A profile read that fails is a nav that shows the derived name, which
        // is what it showed before this existed. Never a reason to blank it.
        if (live) setSaved(null);
      });
    return () => {
      live = false;
    };
  }, [account]);

  const handle = saved ?? derived;
  const face = avatarSrc(account);

  const money =
    balanceUsdc6 === undefined ? "..." : balanceUsdc6 === null ? "--" : formatUsd(balanceUsdc6);

  if (!account) {
    return (
      <button
        type="button"
        onClick={() => void begin()}
        disabled={busy}
        title={hasWallet ? "Connect your wallet" : "No browser wallet detected"}
        aria-label="Connect wallet"
        // 44px square at every width for the touch target and so the row cannot
        // reflow, widening only from sm: where the label is shown.
        className="grid h-11 w-11 shrink-0 place-items-center rounded-[6px] text-small text-muted
          transition-colors hover:text-bone disabled:opacity-40 sm:w-auto sm:px-3
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
      >
        <span className="sm:hidden">{WALLET_ICON}</span>
        <span className="hidden sm:inline">
          {busy ? "Connecting" : note === "nowallet" ? "No wallet" : "Connect wallet"}
        </span>
      </button>
    );
  }

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenu((m) => !m)}
        aria-expanded={menu}
        aria-haspopup="menu"
        title={
          wrongChain
            ? `${account} - wallet is on another network. Argus is on Arc.`
            : `${account} - wallet menu`
        }
        aria-label={`Wallet ${account}. Open wallet menu.${
          wrongChain ? " Wallet is on another network." : ""
        }`}
        // w-11 below sm, not just the padding: the glyph plus px-2.5 plus the
        // border comes to 42, which is 2px under the theme toggle beside it and
        // reads as a slightly-wrong box rather than a deliberate one. Measured,
        // not guessed. From sm up the content sets the width.
        className="relative flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-[6px]
          border border-line text-small tabular-nums text-muted transition-colors
          hover:border-gold-lo hover:text-bone sm:w-auto sm:justify-start sm:px-2.5
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
      >
        {/* Below sm the glyph IS the control, so nothing gets a chance to widen
            the row and push the hamburger off a 390px screen. */}
        <span className="sm:hidden">{WALLET_ICON}</span>

        {/* The only marker left, and it appears ONLY when something is wrong.
            The old one was always on - gold when fine, red when not - which
            made it decoration that a reader learns to stop seeing, exactly
            before the moment it needed to be seen. Below sm the glyph is the
            whole control and "Wrong network" has nowhere to print, so this is
            what carries that state there. Above sm the words do it and this
            hides, rather than saying it twice. */}
        {wrongChain && (
          <span
            aria-hidden
            className="absolute right-[3px] top-[3px] h-[6px] w-[6px] rounded-full bg-loss sm:hidden"
          />
        )}

        {/* WHERE the money is, not just how much. "$38.63" alone does not say
            which chain, and a reader holding USDC somewhere else reads a
            correct "$0.00" as a bug. This was the word "ARC" until the mark was
            brought over from the sibling site, and the mark is better: it is
            Arc's own identity rather than our lettering of it, and it survives
            being 16px in a way three uppercase letters at 10px do not.

            next/image rather than a bare <img>: the file is 400x400 and renders
            at 16, so Next serves a resized copy instead of shipping 68KB for a
            glyph. Decorative, so the alt is empty - the figure beside it
            carries the meaning, and the menu spells out "on Arc" in words.

            The artwork has its own dark navy ground baked in, so it needs no
            theme treatment: it reads as a badge on both the near-black and the
            white chip, the same way a wallet's own icon does. */}
        {/* The profile face, where the Arc mark used to sit. The mark said
            which chain the balance was on; with the balance gone it was
            answering a question the chip no longer asks. The face says whose
            session this is, which is what a nav chip is for. It is the SAME
            image the profile page draws, so the two cannot disagree. */}
        {face ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={face}
            alt=""
            width={26}
            height={26}
            aria-hidden
            className="hidden shrink-0 rounded-full sm:inline"
          />
        ) : (
          <Image
            src="/arc-mark.png"
            alt=""
            width={16}
            height={16}
            aria-hidden
            className="hidden shrink-0 rounded-full sm:inline"
          />
        )}
        {/* THE WRONG-NETWORK STATE TAKES THE MONEY'S PLACE, in words.
            It used to be a 6px dot in the corner that turned from gold to red,
            which is a colour change of a mark most readers had not noticed was
            there - and on the one state where the chip has something urgent to
            say. A balance is also the wrong thing to print then: the figure is
            an Arc balance and the wallet is not on Arc, so it is answering a
            question nobody asked.

            `text-loss` rather than the muted default, because this is the only
            thing on the bar that is a problem rather than a fact. */}
        <span className={`hidden sm:inline ${wrongChain ? "text-loss" : ""}`}>
          {wrongChain ? "Wrong network" : handle}
        </span>

        {/* 🔴 THE HANDLE ALONE. The balance and the truncated address both used
            to print here and both are gone, at the owner's request and for the
            same reason: a hex string identifies a wallet to a machine and
            nothing to a person, and a figure belongs where there is room to say
            what it is a figure OF. Both are one tap away in the menu, which is
            where a reader goes for a number rather than to see whose session
            this is.

            Dropping the address is also what lets the face be a face: at 18px
            beside two more columns it was a speck, and the chip could not match
            the height of the Create button next to it without looking padded. */}

        {/* A WALLET GLYPH, where a 9px caret and a 6px corner dot used to be.
            Neither said what it was: the caret was too small to read as "this
            opens", and the dot was a coloured speck whose meaning - connected,
            and on the right chain - was already carried by the Arc mark and the
            balance sitting next to it. Two marks nobody could decode, spending
            the only space at that end of the chip.

            The same glyph the control collapses to below sm, so the mobile and
            desktop forms are one object at two sizes rather than two designs. */}
        <span aria-hidden className="hidden shrink-0 sm:inline">
          {WALLET_ICON}
        </span>
      </button>

      {menu && (
        // right-0, so it hangs off the RIGHT edge of the control rather than
        // the left: anchored left it would run past the viewport entirely.
        //
        // The width below sm is FLUID rather than a number, and the history is
        // the argument for that. This control is not at the right end of the row
        // - the theme toggle and the hamburger sit after it - so a right-anchored
        // panel starts at (this control's right edge) minus its own width, and
        // on a 390px screen a 260px panel started at -23. It hung off the LEFT
        // with the address clipped, and nothing caught it: overflowing left does
        // not widen scrollWidth, so every "does the document overflow" check
        // stayed green. That was fixed by measuring 390 and writing 220. Then
        // 320 was measured, the control's right edge there is 209, and 220 put
        // the panel back at -11. A width measured at one viewport is a fix that
        // holds at that viewport, which is how the same defect arrived twice.
        //
        // min() ties it to the viewport instead. 132 is the room this control
        // must leave to its right - the toggle and the hamburger at 44 each plus
        // their 8px gaps - plus a 12px gutter, so below 344px wide the panel
        // gives back exactly what the viewport lacks. 220 still wins from 344
        // up, which is every phone the 390 measurement was about. At 320 the
        // panel is 188 and starts at 21; at 360 and 390 it is 220 and starts at
        // 20 and 50. The address inside is `break-all`, so a narrower panel
        // costs it a line rather than legibility.
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-30 w-[min(220px,calc(100vw-132px))] rounded-card border border-line bg-card p-2 shadow-lg sm:w-[260px]"
        >
          {/* 🔴 COPY LIVES BESIDE THE ADDRESS, NOT IN THE LIST. It used to be a
              menu row, which put a verb about the address three rows below the
              address itself and spent one of five slots on it. Beside the thing
              it acts on it needs no label at all, and the list is left for
              places you can GO. */}
          <div className="flex items-start gap-1.5 px-2 pt-1">
            {/* 🔴 THE FIRST OF THE TWO MONO SITES, and the one the face was
                chosen for. This is 42 hex characters that a reader is about to
                compare against what their wallet shows, or paste somewhere it
                matters, and Geist Mono slashes its zero so 0 and O cannot be
                read for each other. It also breaks into even columns under
                `break-all`, which a proportional face does not.

                `leading-relaxed` and `tabular-nums` are both left exactly as
                they were. The leading WINS over the scale's 1.45 - Tailwind
                emits lineHeight after fontSize - and a break-all address across
                three lines wants that air. The tabular is now redundant, since
                a monospace has one advance width by definition, and it stays
                anyway: it costs nothing and removing it would be tidying a
                property this site is careful about everywhere else. */}
            <p className="min-w-0 flex-1 break-all font-mono text-caption leading-relaxed tabular-nums text-bone">
              {account}
            </p>
            <button
              type="button"
              onClick={() => void copy()}
              aria-label={note === "copied" ? "Address copied" : "Copy address"}
              className="shrink-0 rounded-[4px] p-1 text-muted transition-colors hover:bg-[var(--surface-2)] hover:text-bone"
            >
              {note === "copied" ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="2"/>
                  <path d="M5 15V5a2 2 0 0 1 2-2h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
              )}
            </button>
          </div>
          {/* 🔴 THE BALANCE MOVED HERE FROM THE CHIP, so it gets the room a
              figure needs. On the chip it was four characters with no label; a
              reader holding USDC on another chain read a correct "$0.00" as a
              bug. Here it can say what it is a balance of. The three states stay
              distinct: reading, unreadable, and a number. */}
          {/* 10px was the smallest type in the file and it was carrying an
              uppercase, letterspaced label - the one treatment that needs size
              back, because caps have no ascenders or descenders to read a word
              shape from. `text-caption` is 11 and `tracking-[0.09em]` still
              wins over the scale, so the spacing is untouched. */}
          <p className="px-2 pt-2 text-caption uppercase tracking-[0.09em] text-gold">Balance on Arc</p>
          {/* THE SECOND MONO SITE. A balance is a figure, which is what the
              face is for, and it is the one number in the chrome. `handle`
              above it deliberately stays in sans: it is a name, and a name in
              a monospace reads as a machine identifier rather than a person.

              `leading-none` and `tabular-nums` both kept as they were, for the
              reasons beside the address. */}
          <p className="px-2 pb-2 font-mono text-body leading-none tabular-nums text-bone">
            {balanceUsdc6 === undefined
              ? "Reading..."
              : balanceUsdc6 === null
                ? "Unavailable"
                : `${money} USDC`}
          </p>
          {/* 🔴 "on Arc, Rabby Wallet" USED TO PRINT HERE and the owner asked
              what it was for. Fair: it was one line carrying two unrelated
              facts, neither of them where it was useful. The chain qualifies the
              FIGURE, so it moved onto the figure's label. The wallet's name
              qualifies "Change wallet", so it moved onto that row - a name is
              worth printing next to the button that changes it and is noise
              anywhere else. Five extensions race for one window.ethereum on a
              dev machine, so which one answered is a real question; it is just
              not a question a balance is asking. */}
          {wrongChain && (
            <p className="px-2 pb-2 text-caption leading-relaxed text-loss">
              This wallet is on another network. Argus is on Arc, and a trade will ask you to
              switch.
            </p>
          )}

          {/* FIRST in the menu, and only when it applies. On the wrong
              network every other item here is beside the point: copying an
              address, opening an explorer or changing wallet all still work and
              none of them let the reader trade. `ensureArc` switches, and adds
              the chain with its RPC if the wallet has never seen Arc.

              It says "Add" as well as "Switch" because for most readers it will
              be an add: Arc is not a chain a wallet ships with, so the prompt
              they actually see asks permission to add a network, and a button
              promising only a switch would misdescribe it. */}
          {wrongChain && (
            <button
              type="button"
              role="menuitem"
              onClick={() => void toArc()}
              disabled={switching}
              className={`${MENU_ITEM} text-gold disabled:opacity-40`}
            >
              {switching ? "Check your wallet..." : "Switch to Arc, or add it"}
            </button>
          )}

          {/* 🔴 FIRST ITEM, because it is the only one that goes somewhere the
              reader cannot otherwise reach. The owner's report was blunt: "navbar
              doesn't have a way for me to go to my profile". Copy, Arcscan and
              Change wallet are all things they could do another way; this is not.
              It links by ADDRESS rather than by username so it resolves before
              any profile row exists, and /u/<address> redirects to the claimed
              name when there is one. */}
          <Link
            role="menuitem"
            href={`/u/${account.toLowerCase()}`}
            onClick={() => setMenu(false)}
            // 🔴 NOT A MENU_ITEM, DELIBERATELY. Four rows in the same weight
            // make the reader scan all four; the owner's note was "make sure my
            // profile is prominent". This is the only destination in the menu
            // that is a page rather than an action, so it carries the accent
            // fill the rest do not. `bg-gold text-gold-on` is the pair this
            // codebase uses for an active pill and measures 7.0:1 in light;
            // `bg-gold-lo text-gold-hi` is 1.9:1 and must not come back.
            className="mt-1 flex items-center justify-between rounded-[6px] bg-gold px-3 py-2 text-small font-medium text-gold-on transition-opacity hover:opacity-90"
          >
            My profile
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </Link>

          <div className="my-1.5 h-px bg-line" />

          {/* "Copy address" moved beside the address itself, and "View on
              Arcscan" is gone. Five near-equal rows made the one that matters
              hard to find; what is left is the two places you can GO and the one
              destructive action, which is a list a reader can take in at a
              glance. */}
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => {
              setMenu(false);
              void changeWallet();
            }}
            className={`${MENU_ITEM} flex items-center justify-between gap-2 text-bone disabled:opacity-40`}
          >
            Change wallet
            {chosenName ? (
              <span className="min-w-0 truncate text-caption text-muted">{chosenName}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              void disconnect();
            }}
            className={`${MENU_ITEM} text-loss`}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

/// Logo only, no wordmark: the mark carries it, as specified.
/// Launches is deliberately absent. It is a second view of what the Board
/// already shows, and two nav entries onto the same data make a reader stop and
/// work out the difference. The route still exists and the footer still links
/// it, so nothing is orphaned; it just stops competing for the top level.
const LINKS = [
  {href: "/", label: "Explore"},
  {href: "/tokens", label: "Arc tokens"},
  {href: "/docs", label: "Docs"},
];

export function Nav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();

  // Close on navigation. Without this the panel stays open over the page you
  // just moved to, because the route changes without the component unmounting.
  useEffect(() => setOpen(false), [pathname]);

  // Escape closes it, which is the one keyboard affordance a disclosure like
  // this is expected to have and the only way out for someone who opened it
  // without a pointer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="bg-nav border-b border-line">
      {/* The gutter steps: 40px is right beside a 1180px column and wrong on a
          390px phone, where it spends a fifth of the screen on nothing. */}
      {/* 76/92, up from 64/72. The mark went to 48/60 and left 6px of clearance
          in the old bar, which does not read as centred - it reads as clipped,
          because a circle touching a horizontal rule looks like it is being cut
          by it even when it is not. Growing the BAR rather than shrinking the
          mark keeps the logo the size it was asked to be. */}
      <div className="mx-auto flex h-[76px] max-w-[1180px] items-center gap-5 px-4 sm:h-[92px] sm:gap-10 sm:px-10">
        <Link href="/" aria-label="Argus" className="flex shrink-0 items-center">
          {/* The mark is SQUARE now, so the intrinsic size has to be too: these
              two numbers are next/image's aspect ratio, not a display size, and
              the old 132x72 reserves a letterbox a square mark cannot fill. */}
          {/* A positioned box, because the lid is absolutely placed inside it.
              Square and clipped to a circle: the mark IS a sphere, and the lid
              is a rectangle that would otherwise show its corners. */}
          {/* 48 / 60 in a 64 / 72 bar. The mark is a circle with no wordmark
              beside it, so it carries the brand alone and can afford the room;
              60 still leaves 6px above and below, which is what stops it reading
              as jammed against the rule. */}
          <span className="relative block h-[48px] w-[48px] shrink-0 overflow-hidden rounded-full sm:h-[60px] sm:w-[60px]">
            <Image
              src="/brand/ark-logo.png"
              alt="Argus"
              width={512}
              height={512}
              priority
              className="h-full w-full rounded-full object-contain"
            />
            <span
              aria-hidden
              className="argus-lid pointer-events-none absolute left-[20%] top-[26%] h-[38%] w-[60%] rounded-b-[50%]"
            />
          </span>
        </Link>

        {/* The four links plus the button need about 560px. Below that they wrap
            or overflow the header, so they move into a disclosure instead.

            🔴 RE-MEASURED AFTER THE LINKS WENT 15px TO 16px, because raising a
            size on the one row that cannot wrap is exactly where a scale change
            breaks something. It does not: at the `md` boundary itself, with a
            CONNECTED wallet chip (154px, 38 wider than the 116px "Connect
            wallet" a disconnected visitor sees), the row overflows by 0 and all
            three links stay visible with 40px between the mark and the first
            link. Measured at 768, 800, 900 and 1024 rather than reasoned about,
            because the disconnected state is the narrow one and it is the state
            a screenshot happens to be in. */}
        {/* `text-body`, the anchor of the scale, up from an arbitrary 15. The
            bar now speaks exactly two sizes - body for the links and the
            action, small for the chips - which is what a nav that reads as
            designed rather than accumulated has. The row is `items-center`
            inside a fixed h-[76px]/h-[92px], so the step brings no layout with
            it: only the glyphs grow. */}
        <nav className="hidden items-center gap-9 text-body text-muted md:flex">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="transition-colors hover:text-bone">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* FIRST of the three, which is a reversal: the row used to read
              toggle, wallet, Launch. Ordered by how much any of them matters to
              a visitor. Launch is the site's one action and now leads the
              cluster; the theme is a set-once preference and has been pushed to
              the far edge, where a control nobody touches twice belongs.

              Kept at every width, because burying the thing the product exists
              to do inside a hamburger is how a launchpad gets no launches. It
              used to shorten to "Launch" below sm and no longer needs to: one
              word fits every width. */}
          <Link
            href="/create"
            // px-3 below sm, MEASURED rather than tightened by feel. The
            // right-hand row is 229px and cannot shrink - "Create" plus three
            // 44px controls plus three 8px gaps - and at a 320px viewport its
            // right edge lands at 313, which is inside the window but 9px INTO
            // the 16px page padding. The row starts overflowing the viewport
            // outright below 314px.
            //
            // Real phones do not break today: their scrollbars are overlays, so
            // a 320pt device reports a 320px client width and the row clears it
            // by 7px. What is 7px from breaking is not fixed, though, and this
            // buys 8 of them back, which is enough to put the padding back at
            // 320 instead of eating into it.
            // 🔴 h-11 RATHER THAN VERTICAL PADDING, because padding made this
            // the one control on the row that was not 44px tall. The size here
            // was then an arbitrary `text-[14px]`, which sets a font size and NO
            // line-height; the inherited 21px plus py-[11px] twice came to 43
            // against the
            // 44px wallet chip, toggle and hamburger beside it. Measured at
            // 47.27 against 48.39 under the 1745px page zoom, which is the 1px
            // the owner was seeing. Below sm it was worse - py-2.5 over a 20px
            // line is 40 - and a height squares both at once.
            // 🔴 THE RESPONSIVE STEP IS NOW small -> body, AND IT SURVIVED THE
            // SCALE FOR THE REASON THE PARAGRAPH ABOVE GIVES. The instinct with
            // a scale is to settle a control on ONE step, and here that is
            // wrong in both directions: `body` at every width adds about 7px to
            // this button, and the note above measures the mobile row at 7px of
            // clearance on a 320px viewport, so it would spend exactly the
            // margin that keeps the row inside the screen. `small` at every
            // width leaves the site's one primary action smaller than the nav
            // links beside it, which is the "everything is a caption" problem
            // in miniature.
            //
            // So the step stays, and it is now two steps of a scale rather than
            // 13 and 14 - a one-pixel difference nobody could see, which is the
            // clearest example on the page of what "twelve sizes with no ratio"
            // was actually costing.
            //
            // `text-small` and `text-body` DO carry a line-height, where the
            // arbitrary values did not. It changes nothing here: h-11 plus
            // `items-center` sets this box, which is the whole point of the note
            // above, and the line box is free to be whatever it is inside it.
            className="inline-flex h-11 items-center rounded-[6px] bg-gold px-3 text-small font-medium text-gold-on transition-colors hover:bg-gold-hi
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
              sm:px-[22px] sm:text-body"
          >
            {/* "Create", not "Launch a token". The page it opens is a form you
                fill in and can leave; launching is the last thing it does, after
                a review step, and naming the button after the irreversible end
                of the flow made the first click feel heavier than it is. The
                destination is unchanged - /create, which is also what the route
                has always been called. */}
            Create
          </Link>

          {/* Outside the disclosure, in the one row that survives the md:
              breakpoint intact - the links are `hidden md:flex` and the
              hamburger is `md:hidden`, so anything folded into either is
              missing at half the widths. A wallet buried in the hamburger is a
              wallet the reader is asked to connect again on the next card. */}
          <WalletControl />

          {/* Last of the three, and outside the disclosure for the same reason
              as the wallet: a visitor on a phone should not have to open a menu
              to fix a page they cannot comfortably read. */}
          <ThemeToggle />

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? "Close menu" : "Open menu"}
            // 44px square: the minimum comfortable touch target, and the reason
            // this is not sized to the 20px glyph inside it.
            className="grid h-11 w-11 shrink-0 place-items-center rounded-[6px] text-muted transition-colors hover:text-bone
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi md:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              {open ? (
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              ) : (
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Rendered only when open rather than hidden with a class, so its links
          are not tab stops sitting invisibly in front of the page on desktop. */}
      {open && (
        <nav id={menuId} className="border-t border-line md:hidden">
          <ul className="mx-auto max-w-[1180px] px-4 py-2">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={pathname === l.href ? "page" : undefined}
                  // The same `text-body` the desktop links take, so the two
                  // forms of the same nav are one size rather than two.
                  //
                  // 🔴 THIS ROW HAS NO FIXED HEIGHT, unlike everything else on
                  // the bar, so it is the one place where the scale's
                  // line-height reaches the layout: py-3 plus the line box IS
                  // the touch target. 15px inheriting 1.5 gave 22.5 + 24 = 46.5;
                  // `text-body` gives 24 + 24 = 48. It grew, which is the safe
                  // direction past the 44px minimum this file guards in three
                  // other places, and it was measured in the browser rather
                  // than computed here.
                  className={`block rounded-[6px] px-2 py-3 text-body transition-colors
                    focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                    ${pathname === l.href ? "text-gold" : "text-muted hover:text-bone"}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
