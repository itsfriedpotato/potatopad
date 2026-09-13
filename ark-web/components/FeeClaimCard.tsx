"use client";

import {useCallback, useEffect, useState} from "react";
import {erc20Abi, formatUnits, parseAbi, toEventSelector, type Address} from "viem";

import {
  canClaim,
  feeButton,
  feeFigures,
  hasPaidHistory,
  hasPending,
  isCreator as isCreatorOf,
  claimParkedButton,
  creatorShareNote,
  creatorShareOfWaiting,
  dividendShareNote,
  dividendShareOfWaiting,
  quoteMoney,
  waitingNote,
  waitingPot,
  paidFigures,
  paidFromRead,
  paidLifetimeNote,
  paidNote,
  parkedNote,
  parkedRows,
  pendingNote,
  usdFromNative18,
  yoursNote,
  type CreatorPaidRead,
  type CreatorPayout,
  type LockerView,
  type ParkedClaim,
} from "@/lib/fees";
import {isUsdcQuote} from "@/lib/quoteListing";
import {USDC_QUOTE, readQuoteUsd} from "@/lib/quotePricing";
import {USDC_6} from "@/lib/v4";
import {ensureArc, publicClient, walletClient, walletPublicClient} from "@/lib/swap";
import {useWallet} from "@/lib/wallet";

// The Portal list lives in lib/arc.ts beside the other permanent chain
// addresses, and the question this card actually asks - WHICH Portal launched
// this token - lives in lib/portals.ts, shared with the token page's own read so
// the two cannot disagree about which fee locker holds a creator's money. The
// old single-address re-export from this file is gone rather than aliased: a
// caller that imported it would silently get single-Portal semantics back, which
// on this card means telling the creator of an earlier launch that their fees do
// not exist.
import {ARGUS_PORTALS, arc, portalIsClaimOnly, toUsdc6} from "@/lib/arc";
import {resolveLaunch} from "@/lib/portals";

const ZERO: Address = "0x0000000000000000000000000000000000000000";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// The Portal's `launches` getter is defined once in lib/portals.ts. What still
/// matters here is how its answer is read: viem decodes a multi-output function
/// to a POSITIONAL array whether or not the outputs are named - verified,
/// because if it returned an object instead then `launch[0]` would be
/// `undefined`, the zero-creator test would pass, and an undefined locker
/// address would be fed into the next read. `locker` is index 8.

/// The tax processor's two claim-side entry points.
///
/// `claim` takes the ACCOUNT as an argument and is permissionless: the money
/// goes to `account` whoever calls it. That is why this card can offer the
/// button to anybody looking at the page - a visitor pressing it does the
/// creator a favour and cannot redirect a wei of it.
const processorAbi = parseAbi([
  "function claimable(address) view returns (uint256)",
  "function claim(address) returns (uint256)",
]);

/// ArgusFeeLocker's whole read surface plus its two writes. The contract's own
/// comment is worth repeating here: its codehash is NOT proof that a launch's LP
/// is locked, because anyone can clone and self-initialize the implementation.
/// `ArgusPortal.launches(token).locker` is the only authoritative answer to which
/// locker belongs to which token, which is why this card resolves through the
/// Portal instead of taking a locker address from anywhere else.
///  + RED +  THE HOOKED LINE'S FEE VAULT IS THE SPLITTER, NOT THE LOCKER, and
/// the locker there cannot answer for it. `ArgusV4HookedLocker` exposes only
/// hook, poolId, portal, positionId, positionManager, quoteAsset, quoteIsToken0,
/// splitter and token - it has no `creator`, no `treasury`, no `treasuryBps` and
/// no `claim`. Asking it for them reverts, the Promise.all rejects, and this
/// card told a creator we could not reach the network to read fees that were
/// sitting there the whole time.
///
/// The waiting figure is `claimableQuote6` and it is SIX DECIMALS, where the v3
/// locker's `claimableNative18` is eighteen. On Arc the two are one balance
/// exactly 1e12 apart, so the conversion below is exact - but reading one as the
/// other is the 1e12 error this codebase names in three other places.
///
/// 🔴 THE MAPPING HAS TWO WRITERS AND THEY MEAN OPPOSITE THINGS.
/// On the deployed splitter the creator's share reaches it only through
/// `_pushQuote`'s FAILURE branch. On the claim-only build the call site is
/// `_accrueQuote`, which sends nothing and credits it on every crank, so a
/// balance is the ordinary state rather than a fault - and `_pushQuote(creator,
/// ...)` no longer exists, so a failure cannot produce one. NOTHING THIS CARD
/// READS distinguishes the two builds - every view above answers the same on
/// both - though the splitter's `Accrued` event would, from logs.
/// {LockerView.claimOnly} carries the answer instead, from the Portal.
const splitterFeeAbi = parseAbi([
  "function creator() view returns (address)",
  "function treasury() view returns (address)",
  "function treasuryBps() view returns (uint16)",
  "function claimableQuote6(address) view returns (uint256)",
  /// THE OTHER HALF OF THE SAME BALANCE, and it was not being read at all. A
  /// push of the LAUNCHED TOKEN can fail exactly the way a quote push can -
  /// `_pushToken` parks into this mapping and `claim()` pays both legs in one
  /// transaction - so a card reading only the quote side can tell a creator
  /// there is nothing waiting while tokens sit in the splitter with their name
  /// on them. 18dp of the token, NOT money: it never goes near a dollar
  /// formatter.
  ///
  /// 🔴 ZERO ON EVERY HOOKED LAUNCH, because nothing writes it.
  /// `_pushToken` is the only writer and it has NO CALL SITES on either build -
  /// the token pot's named slot is the BURN. Read anyway so a future build that
  /// pays a token leg is not silently dropped; not read as evidence of which
  /// build is running, because a non-zero value would be a failure on both.
  "function claimableToken18(address) view returns (uint256)",
  /// 🔴 THE THIRD POT, WHICH THIS CARD COULD NOT SEE AT ALL. `collect()` moves
  /// the position's fees into the SPLITTER, and they sit there undivided until
  /// somebody cranks. Between those two transactions the card showed "Earned,
  /// not yet paid out: $0.00" (true: that figure is what is still in the pool)
  /// over an unread "Held here for your wallet", and a creator read the pair as
  /// their fees having vanished. They had not; they were here.
  ///
  /// `balanceOf(quoteAsset) - accountedQuote6` is exactly what the next crank
  /// will divide: `accountedQuote6` is parked claims PLUS undelivered
  /// principal, which is the same subtraction {ArgusV4HookedSplitter6-distribute}
  /// makes to compute `c.quote6`. Reading the balance alone would count money
  /// already promised to a claimant a second time.
  "function accountedQuote6() view returns (uint256)",
  "function accountedToken18() view returns (uint256)",
  /// The creator's slice of what the allocation divides. With `treasuryBps` it
  /// is the whole of the estimate - see {creatorShareOfWaiting}, where the
  /// algebra and its check against HERA's crank are written out.
  "function creatorBps() view returns (uint16)",
  /// The HOLDERS' slice of the same allocation. Read beside `creatorBps`
  /// because a zero in that one is not "no revenue", it is "the revenue goes
  /// somewhere else", and until this was here the card could not say where.
  /// BABYARGUS is `creatorBps 0` with `dividendBps 10000`.
  "function dividendBps() view returns (uint16)",
  /// Whether `distribute()` does anything at all. It returns `(0,0)` untouched
  /// while this is false, so it is what makes "a crank splits it" true or a
  /// promise nobody can keep.
  "function rangeBound() view returns (bool)",
  /// Asked of the SPLITTER rather than taken from the Portal record. It is the
  /// contract whose balance is being read, so it is the authority on which
  /// asset that balance is denominated in, and a wrong answer here reads a
  /// stranger's token balance as the creator's money.
  "function quoteAsset() view returns (address)",
  /// TWO OUTPUTS, and no arguments at all. The v3 processor's is
  /// `claim(address)` - selector 0x1e83409a - which names its beneficiary and
  /// can therefore be pressed by anyone on the creator's behalf. This one is
  /// `claim()`, selector 0x4e71d92d, and it pays `msg.sender`. Confirmed on
  /// chain: `claim(address)` against a live splitter reverts as an unknown
  /// function, and `claim()` reverts `NothingToClaim()` from every caller.
  ///
  /// 🔴 AND THAT CONFIRMATION HAS AN EXPIRY DATE, WHICH IS THE DAY PORTAL #5
  /// SHIPS. The splitter build for Portal #5 does not ADD `claim(address)`
  /// beside this one, it REPLACES this one with it: permissionless, paying the
  /// named account rather than the caller. So on a Portal #5 launch the button
  /// below would send a selector that splitter does not declare, and every
  /// creator's claim would revert as an unknown function.
  ///
  /// Both are declared here and the handler picks by SIMULATING, because a
  /// splitter carries exactly one of them and which one is a property of the
  /// launch rather than of this file. The keeper reached the same conclusion
  /// from the other side; see `probeClaimRoute` in tools/keeper/lib/plan.mjs.
  "function claim() returns (uint256 amountUsdc6, uint256 amount18)",
  /// 🔴 PORTAL #7's `claim(address)` RETURNS THREE WORDS, NOT TWO, and this
  /// declaration is deliberately left at two. The selector is #6's - the third
  /// value is APPENDED - so the calldata is identical and a caller decoding two
  /// words reads the first two correctly. Nothing here reads the return at all:
  /// the handler simulates to find out WHICH claim a splitter has and then
  /// writes, so the only thing that matters is that the decode does not throw.
  "function claim(address account) returns (uint256 amountUsdc6, uint256 amount18)",
  /// 🔴 PORTAL #7's THIRD BUCKET, AND IT REVERTS ON EVERY EARLIER SPLITTER -
  /// which is why it is read only for a launch `resolveLaunch` marked as #7's,
  /// and why a failure becomes null rather than a zero. SIX decimals of USDC,
  /// not native eighteen: see {LockerView.parkedCreatorUsdc6}.
  ///
  /// On a #7 launch whose quote is not keep-listed the splitter SELLS that
  /// quote and credits the proceeds here, so this is where the creator's money
  /// is while `claimableQuote6` reads zero. `claim(account)` pays both legs.
  "function claimableUsdc6(address) view returns (uint256)",
]);

const lockerAbi = parseAbi([
  "function collect() returns (uint256 amount0, uint256 amount1)",
  "function claim() returns (uint256 amountNative18)",
  "function claimableNative18(address) view returns (uint256)",
  "function creator() view returns (address)",
  "function treasury() view returns (address)",
  "function treasuryBps() view returns (uint16)",
  "function positionId() view returns (uint256)",
  "function quoteIsToken0() view returns (bool)",
]);

/// `LockerView` - everything the card needs about one launch's locker - lives in
/// `lib/fees.ts` along with every decision made from it: the treasury/creator
/// split, the 1e12 native/6dp boundary, the button state machine and the three
/// pending-note states. They are pure functions with a test file, because each
/// of them is a statement about somebody's money that was previously only
/// checkable by connecting a wallet and looking. This component reads the chain
/// and renders; it does not decide.
type Status =
  /// No Portal is configured at all. lib/arc.ts now refuses to load with an
  /// empty list, so this is a belt-and-braces guard rather than a state the app
  /// can reach; it is kept because the alternative to a guard here is a card
  /// that reads a creator's fees off `undefined`. An address that HOLDS NO CODE
  /// does not land here: through the multicall a codeless address is
  /// indistinguishable from a Portal that refused to answer, and of the two
  /// mistakes, telling a creator their fees do not exist is the one this card
  /// must never make. So a Portal that is not deployed reads as `unreadable`.
  | {kind: "unconfigured"}
  /// Every Portal answered and none of them launched this token.
  | {kind: "not-an-ark-launch"}
  /// The RPC failed. Deliberately NOT folded into "unconfigured": a network
  /// blip must not tell a creator their fees do not exist.
  | {kind: "unreadable"}
  | {kind: "ready"; view: LockerView};

function short(a: Address) {
  return `${a.slice(0, 6)}...${a.slice(-4)}`;
}

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold">{children}</span>;
}

function Row({label, value}: {label: string; value: string}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="shrink-0 text-[14px] tabular-nums text-bone">{value}</span>
    </div>
  );
}

/// The creator's swept tax, and the button that moves it.
///
/// THREE STATES, and the difference between two of them is the whole reason
/// this is a component rather than a Row.
///
///  - a figure, with a claim button. Money is waiting.
///  - "nothing waiting right now". The processor answered zero.
///  - NOTHING AT ALL. `parkedTaxCreatorNative18` is null, meaning this launch
///    PUSHES the creator's tax straight to their wallet, or the probe could not
///    be read. Both behaviours exist on chain forever because processors are
///    immutable clones, and a push-based launch is not one that earned nothing -
///    it is one already being paid. Printing "$0.00 to claim" there would tell a
///    creator receiving every cent that they have no tax income, which is the
///    exact confusion this card was added to end.
///
///    Reached by a CODE probe, not by a failed read - see the note at the call
///    site. `claimable()` answers 0 on the push builds too, so the obvious
///    catch-to-null never fires and this branch would be dead.
///
/// The button is offered to any connected wallet, not just the creator's.
/// `claim(account)` names its beneficiary in the argument and is permissionless,
/// so a stranger pressing it pays the creator and can take nothing.
function TaxClaim({
  view,
  account,
  busy,
  onClaim,
}: {
  view: LockerView;
  account: Address | null;
  busy: string | null;
  onClaim: () => void;
}) {
  const parked = view.parkedTaxCreatorNative18;
  if (parked === null) return null;

  return (
    <div className="mt-5 border-b border-line pb-5">
      <Eyebrow>Tax earned, ready to claim</Eyebrow>
      <p className="mt-3 text-[26px] leading-none tabular-nums text-cream">
        {usdFromNative18(parked)}
      </p>
      {parked > 0n ? (
        <>
          <p className="mt-2.5 text-[10px] leading-relaxed text-muted">
            Swept from buy and sell tax and already converted to USDC. It is held for the
            creator&apos;s wallet and moves only there.
          </p>
          <button
            type="button"
            onClick={onClaim}
            disabled={!account || busy !== null}
            className={`mt-4 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
          >
            {busy === "Claiming" ? "Claiming..." : account ? "Claim tax" : "Connect wallet to claim"}
          </button>
        </>
      ) : (
        <p className="mt-2.5 text-[10px] leading-relaxed text-muted">
          Nothing waiting right now. Tax is swept and converted automatically; whatever it
          collects appears here to claim.
        </p>
      )}
    </div>
  );
}

/// The eyebrow is a CLAIM, not a decoration, and the default is now null
/// because of which way round that cuts.
///
/// "LP locked forever" is a statement about a specific Argus vault, and it is
/// only true once this card has RESOLVED one - `launches(token)` answered by a
/// Portal in the published list, naming a locker. Three states below reached
/// this shell without that having happened: still reading, nothing deployed at
/// the Portal address, and could not reach the network. Each printed the badge
/// over a paragraph saying the opposite, and the middle two say it in so many
/// words - "Nothing is deployed at its address yet" under "LP locked forever".
///
/// Defaulting to null is the difference between a card that has to REMEMBER to
/// stay quiet and one that has to EARN the claim. The states that have resolved
/// a locker pass it explicitly; a state added later and not thought about says
/// nothing, which is the safe direction for a sentence about somebody being
/// unable to pull liquidity.
const LOCKED = "LP locked forever";

function Shell({eyebrow = null, children}: {eyebrow?: string | null; children: React.ReactNode}) {
  return (
    <section className="rounded-card border border-line bg-card p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[19px] leading-none text-bone">Fees</h2>
        {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      </div>
      {children}
    </section>
  );
}

/* --------------------------------- card ---------------------------------- */

/// The launch's lifetime tax payout, and the two figures either side of it.
///
/// 🔴 THE HEADLINE IS "PAID TO THE CREATOR", NOT "PAID TO YOU". Anybody
/// can open this page, and for everybody but one wallet "you" is false. This
/// card already carries a scar from a figure a reader took to be theirs - see
/// the note on the two pots below - and the honest heading costs nothing,
/// because the creator's address is a pill at the top of the same page.
///
/// THE PAIR IS THE POINT. A creator pressed "Claim tax", nothing moved, and
/// they reported the site as broken; their tax had already been pushed to their
/// wallet, so zero was the correct claimable figure and it was also unreadable
/// as good news. The lifetime total beside it is what turns "$0.00 waiting" from
/// an alarm into a receipt. {paidNote} chooses which of those two zeros is being
/// looked at.
/// One tile: a figure, and under it the sentence that says what the figure is.
///
/// The sub-line is not decoration. A number alone cannot distinguish "$0.00
/// because you were already paid" from "$0.00 because nothing has accrued" from
/// "$0.00 because this launch pays its creator nothing" - and all three are
/// live states on this pad. Words under the figure settle it for every reader,
/// where a tooltip settles it only for the ones who hover.
function Tile({label, value, note}: {label: string; value: string; note: string}) {
  return (
    <div className="min-w-0">
      <Eyebrow>{label}</Eyebrow>
      {/* break-words, because these are dollars and a launch can earn five
          figures. tabular-nums so the two tiles' digits line up with each
          other rather than drifting apart. */}
      <p className="mt-2 break-words text-[22px] leading-none tabular-nums text-cream">{value}</p>
      {note && <p className="mt-2 text-[10px] leading-relaxed text-muted">{note}</p>}
    </div>
  );
}

/// The launch's lifetime tax payout beside what is still owed, as two tiles.
///
/// 🔴 THE HEADLINE IS "PAID TO THE CREATOR", NOT "PAID TO YOU".
/// Anybody can open this page, and for everybody but one wallet "you" is false.
/// This card already carries a scar from a figure a reader took to be theirs -
/// see the note on the two pots below - and the honest heading costs nothing,
/// because the footer names the wallet and the creator's address is a pill at
/// the top of the same page.
///
/// THE PAIR IS THE POINT, AND THE SHAPE IS BORROWED. A creator pressed "Claim
/// tax", nothing moved, and they reported the site as broken; their tax had
/// already been pushed to their wallet, so zero was the correct claimable figure
/// and it was also unreadable as good news. Lifetime on the left turns "$0.00
/// waiting" from an alarm into a receipt. Two tiles, number then explanation,
/// is the reference layout the owner asked for.
///
/// NO CALL TO ACTION IN THE FOOTER, deliberately. The reference says "connect
/// that wallet to claim"; on the hooked line nothing on this card can move a
/// parked balance - the claim button targets the LOCKER, and
/// `ArgusV4HookedLocker` has no `claim()` - so inviting the reader to claim
/// would be the same false promise the whole thread started from.
function PaidHistory({
  payout,
  creator,
  symbol,
  quote,
  claim,
  onClaim,
}: {
  payout: CreatorPayout;
  creator: Address;
  symbol: string;
  /// What the launch's quote leg is counted in, for the BALANCE tile only. The
  /// lifetime tile beside it is a history and is never composed into dollars -
  /// see {paidFigures}.
  quote: Pick<LockerView, "quoteAsset" | "quote" | "quotePriceUsdc6X18">;
  /// Whether to offer the withdrawal, decided by {claimParkedButton}. The
  /// component does not work it out: which wallet may press this is a statement
  /// about somebody's money and it belongs where a test can reach it.
  claim: ParkedClaim;
  onClaim: () => void;
}) {
  if (!hasPaidHistory(payout)) return null;
  const lifetime = paidFigures(payout, quote);
  const paidToken18 = payout.paidToken18 ?? 0n;
  const parkedToken18 = payout.parkedToken18 ?? 0n;
  const tokens = (raw: bigint) =>
    `${Number(formatUnits(raw, 18)).toLocaleString("en-US", {maximumFractionDigits: 2})} ${symbol}`;

  return (
    <div className="mt-5 border-b border-line pb-5">
      {/* Two across at every width. The card is a half-column on a desktop and
          full width on a phone, so the tiles are narrower on the large screen -
          which is why the figures are 22px rather than the 26px the pool figure
          below uses, and why both tiles allow their text to wrap. */}
      <div className="grid grid-cols-2 gap-x-4">
        <Tile
          label="Paid to the creator"
          value={lifetime.paid}
          note={paidLifetimeNote(payout)}
        />
        <Tile label="Still to be claimed" value={lifetime.parked} note={paidNote(payout)} />
      </div>

      {/* The other legs, under both tiles rather than inside either, because
          a 22px quantity of a second currency beside a dollar figure reads as
          a second price. The quote's leg is here only when the headline is
          dollars; `paidFigures` heads with it when it is all there is. */}
      {(lifetime.alsoPaidInQuote ||
        lifetime.parkedUsd ||
        lifetime.parkedUsdc ||
        paidToken18 > 0n ||
        parkedToken18 > 0n) && (
        <p className="mt-3 text-[10px] leading-relaxed text-muted">
          {lifetime.alsoPaidInQuote && <>Plus {lifetime.alsoPaidInQuote} paid in the quote. </>}
          {/* WHAT THE WAITING BALANCE IS WORTH, and only the balance. It is
              empty on every USDC launch, where the tile already reads in
              dollars, and on a launch whose quote could not be priced. The
              lifetime tile gets no such line: a payment made three weeks ago
              was not made at today's rate. */}
          {lifetime.parkedUsd && <>Worth {lifetime.parkedUsd} at today&apos;s rate. </>}
          {/* PORTAL #7's USDC, BESIDE THE TILE RATHER THAN INSIDE IT. The tile
              above counts the quote leg, and on a converted launch that reads
              zero while this is the whole of what is waiting. Both are paid by
              one `claim`, so the button above covers this line too. */}
          {lifetime.parkedUsdc && <>{lifetime.parkedUsdc} in USDC is waiting. </>}
          {paidToken18 > 0n && <>Plus {tokens(paidToken18)} paid in the token itself. </>}
          {parkedToken18 > 0n && <>{tokens(parkedToken18)} of the token is also waiting.</>}
        </p>
      )}

      {/* 🔴 THE CONTROL EXISTS ONLY WHERE PRESSING IT WORKS, which is
          why this is a bare conditional and not a disabled button with an
          explanation. `claim()` pays `msg.sender`, so for anybody but the
          creator it is a transaction that costs gas and moves nothing - and a
          button that cannot pay the person looking at it is precisely the
          complaint this card was rewritten to answer. On a healthy launch
          nothing is parked and nothing renders here at all. */}
      {claim.show && (
        <button
          type="button"
          onClick={onClaim}
          disabled={claim.disabled}
          className={`mt-4 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
        >
          {claim.label}
        </button>
      )}

      {/* WHO IT BELONGS TO, from the vault rather than from the Portal - the
          splitter is what actually pays, and the log sum above is filtered by
          this same address, so the figure and the name beside it come from one
          source. */}
      <p className="mt-3 text-[10px] leading-relaxed text-muted">
        Payable to {short(creator)} only.
      </p>
    </div>
  );
}

export function FeeClaimCard({
  token,
  symbol,
  /// Lifetime tax paid to this launch's creator, summed on the SERVER from the
  /// splitter's `Paid` and `Claimed` logs - see lib/payouts.ts. It arrives as a
  /// prop rather than being read here because it is an eighteen-page
  /// `eth_getLogs` walk today and one page more every twelve hours, which is not
  /// something to run in every visitor's browser through our own rate-limited
  /// proxy. It is also not a per-viewer figure: it is a fact about the launch,
  /// the same for everyone looking.
  ///
  /// Decimal strings, because bigints do not cross the server/client boundary.
  /// Null - or absent - means the walk did not cover the launch's whole history,
  /// and the block simply does not render. Never zero. A partial sum is a
  /// smaller, plausible, wrong number and this card must not print one.
  creatorPaid = null,
  /// The launch's creator share of the tax, in basis points, from the same
  /// allocation the Taxes card draws its donut from. Null on the v3 line and
  /// wherever it was not read.
  ///
  /// It is here because ZERO CHANGES WHAT THE $0.00 MEANS. Six live launches
  /// send their creator nothing - $ARK gives its whole tax to buybacks and
  /// dividends - and without this the block told those creators their fees were
  /// on the way. See {paidNote}.
  creatorTaxBps = null,
}: {
  token: Address;
  symbol: string;
  creatorPaid?: CreatorPaidRead | null;
  creatorTaxBps?: number | null;
}) {
  /// Read from the shared context in lib/wallet.tsx, not held here. This card
  /// was the worst case of the old per-panel state: a creator who had just
  /// connected in the trade panel one section above was told "Connect to see
  /// whether this vault is holding anything for your wallet" by a card sitting
  /// on the same page as their connected address.
  const {chosen, account, connect: connectWallet} = useWallet();

  const [status, setStatus] = useState<Status | null>(null);
  /// The connected wallet's OWN parked balance. Read separately from the view
  /// because it changes with the account, not with the token. Native 18dp.
  const [yoursNative18, setYoursNative18] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  /* ------------------------------- reads -------------------------------- */

  const load = useCallback(async () => {
    if (ARGUS_PORTALS.length === 0) {
      setStatus({kind: "unconfigured"});
      return;
    }
    try {
      const pc = publicClient();

      // Which Portal launched this token, asked of all of them at once. The
      // getCode probe this replaced was a second `eth_call` that only ever
      // guarded ONE address, and it does not generalise: with a list, "nothing
      // deployed there" would cost a call per Portal to establish and would
      // still be the wrong verdict to render, because the honest reading of a
      // Portal that will not answer is that we could not look.
      const found = await resolveLaunch(pc, token);
      if (found.kind === "unreadable") {
        setStatus({kind: "unreadable"});
        return;
      }
      if (found.kind === "none") {
        setStatus({kind: "not-an-ark-launch"});
        return;
      }
      // A launch with no locker is a launch this card has nothing to say about,
      // which is the same empty state as a token no Portal launched.
      const locker = found.launch[8];
      if (locker === ZERO) {
        setStatus({kind: "not-an-ark-launch"});
        return;
      }

      // Which contract answers depends on the line. The positionId is the
      // locker's on both.
      const vault = found.hooked ? found.hooked.splitter : locker;
      const vaultAbi = found.hooked ? splitterFeeAbi : lockerAbi;
      const [creator, treasury, treasuryBps, positionId] = await Promise.all([
        pc.readContract({address: vault, abi: vaultAbi, functionName: "creator"}),
        pc.readContract({address: vault, abi: vaultAbi, functionName: "treasury"}),
        pc.readContract({address: vault, abi: vaultAbi, functionName: "treasuryBps"}),
        pc.readContract({address: locker, abi: lockerAbi, functionName: "positionId"}),
      ]);

      // Index 6 is the processor; 8 is the locker. Read from the same launch
      // tuple the locker came from, so the two pots on this card can never be
      // resolved from different sources and disagree about which launch they
      // belong to.
      const processor = found.launch[6] === ZERO ? null : found.launch[6];

      // SCALED TO NATIVE 18dp SO ONE VIEW SERVES BOTH LINES. `lib/fees.ts` does
      // every split, threshold and button decision in native units; handing it a
      // 6-decimal figure would understate a creator's parked fees by 1e12 and
      // the card would say they have nothing.
      //
      // The third entry is the creator's TOKEN leg, and it exists only on the
      // hooked line. `null` on the v3 locker is a statement about the contract,
      // not about the balance: `ArgusFeeLocker` parks one currency and has no
      // `claimableToken18` to ask.
      /// PORTAL #7's USDC BUCKET, READ ONLY WHERE IT EXISTS. `registry` is
      /// non-null exactly on a #7 launch - see {HookedExtras.registry} - and on
      /// every earlier splitter `claimableUsdc6` is not a function at all, so
      /// asking would cost two reverting reads per card. Null is "this line has
      /// no such mapping", which every consumer already treats as absent.
      const usdcBucket = async (who: Address): Promise<bigint | null> =>
        found.hooked?.registry
          ? await pc
              .readContract({
                address: found.hooked.splitter,
                abi: splitterFeeAbi,
                functionName: "claimableUsdc6",
                args: [who],
              })
              .then((v) => v as bigint)
              // NULL, NOT 0n, on the same rule as the token leg below: a read
              // that failed must never render as "nothing is waiting for you".
              .catch(() => null)
          : null;

      /*
       * 🔴 THE `* 1e12` LIFT IS GONE FROM BOTH LEGS, AND ITS ABSENCE IS THE
       * WHOLE OF THE 1e12 FIX.
       *
       * `claimableQuote6` is named for USDC's six decimals and holds RAW UNITS
       * OF WHATEVER THE LAUNCH IS QUOTED IN - the name was never rescaled when
       * Portal #6 started recording a quote per launch. Multiplying by 1e12
       * turned a 6dp dollar figure into the native 18dp the v3 locker reports,
       * which was correct for as long as every quote was USDC and is a
       * million-million-fold overstatement on BABYARGUS, whose quote is 18dp
       * ARGUS.
       *
       * Nothing replaces it: the raw figure travels to {quoteMoney}, which is
       * the one place a quote amount becomes a string and the one place the
       * decimals are consulted. For a USDC launch the two paths produce the
       * same characters - `usd(raw6)` either way - which is why this is not a
       * change to any live launch but one.
       */
      const [parkedCreatorQuoteRaw, parkedTreasuryQuoteRaw, parkedCreatorToken18] = found.hooked
        ? await Promise.all([
            pc.readContract({
              address: found.hooked.splitter,
              abi: splitterFeeAbi,
              functionName: "claimableQuote6",
              args: [creator],
            }),
            pc.readContract({
              address: found.hooked.splitter,
              abi: splitterFeeAbi,
              functionName: "claimableQuote6",
              args: [treasury],
            }),
            pc
              .readContract({
                address: found.hooked.splitter,
                abi: splitterFeeAbi,
                functionName: "claimableToken18",
                args: [creator],
              })
              // NULL, NOT 0n. A failed read here must not become "no tokens are
              // waiting for you" - it is the same rule the parked quote leg and
              // `loadYours` follow, and the reason this whole card exists.
              .catch(() => null),
          ])
        : await Promise.all([
            // 🔴 AND THE v3 LINE CONVERTS THE OTHER WAY, WHICH IS NEW AND IS
            // NOT A NO-OP. `ArgusFeeLocker.claimableNative18` really is the
            // native 18dp balance, and the view's field is now raw units of the
            // quote - which on this line is USDC's 6dp view by construction, so
            // the figure has to come DOWN by 1e12 rather than stay put.
            //
            // EXACT, NOT LOSSY, and {ArgusFeeLocker-_splitQuote} is why: it
            // divides in 6dp and scales up, so every parked balance is a whole
            // multiple of 1e12 and {toUsdc6} loses nothing. lib/fees.test.ts
            // asserts that property against the contract's own source.
            pc
              .readContract({
                address: locker,
                abi: lockerAbi,
                functionName: "claimableNative18",
                args: [creator],
              })
              .then(toUsdc6),
            pc
              .readContract({
                address: locker,
                abi: lockerAbi,
                functionName: "claimableNative18",
                args: [treasury],
              })
              .then(toUsdc6),
            Promise.resolve(null),
          ]);

      // THE THIRD POT: collected out of the pool, sitting in the splitter, and
      // not yet split. The pot the card had no state for, which is what let it
      // read as "you have nothing" in the six thousand blocks between HERA's
      // collect and its crank.
      //
      // 🔴 ONE MULTICALL, BECAUSE SEPARATE eth_calls GO NEGATIVE. The figure is
      // `balanceOf - accounted`, and Arc produces a block every ~0.5s. Two
      // separate reads straddling a crank return a balance from block N against
      // an `accounted` from N+1, the bigint subtraction underflows, and the card
      // prints a minus sign over somebody's money. A multicall is ONE `eth_call`
      // at ONE block, so the two figures cannot cross. The guard below is kept
      // anyway: cheap, and the failure it catches is silent.
      let waitingQuoteRaw: bigint | null = null;
      let waitingTokenRaw18: bigint | null = null;
      let splitCreatorBps: number | null = null;
      let splitDividendBps: number | null = null;
      let rangeBound: boolean | null = null;
      // TRUE IS THE SAFE DEFAULT: it withholds. Set false only on positive
      // evidence that this splitter has no such pot. See below.
      let waitingSupported = true;

      /* -------------------------- what the quote IS -------------------------- */

      /// 🔴 ARC USDC UNTIL A READ SAYS OTHERWISE, AND THAT DEFAULT IS THE WHOLE
      /// "NOTHING CHANGES FOR A USDC LAUNCH" ARGUMENT. The v3 line pins USDC by
      /// construction and so does every hooked Portal before #6, so on a launch
      /// quoted in USDC these three locals keep their values and NO EXTRA CALL
      /// IS MADE AT ALL - not a decimals read, not a symbol read, not a price
      /// lookup. A launch cannot be affected by reads that never happen.
      const quoteAsset: Address = found.hooked ? found.hooked.quoteAsset : USDC_6;
      const quoteIsUsdc = quoteAsset.toLowerCase() === USDC_6.toLowerCase();
      let quote: {symbol: string; decimals: number} | null = quoteIsUsdc
        ? {symbol: USDC_QUOTE.symbol ?? "USDC", decimals: USDC_QUOTE.decimals}
        : null;
      let quotePriceUsdc6X18: bigint | null = quoteIsUsdc ? USDC_QUOTE.priceUsdc6X18 : null;

      if (found.hooked) {
        const splitter = found.hooked.splitter;
        try {
          const r = await pc.multicall({
            allowFailure: true,
            contracts: [
              {address: splitter, abi: splitterFeeAbi, functionName: "quoteAsset"},
              {address: splitter, abi: splitterFeeAbi, functionName: "accountedQuote6"},
              {address: splitter, abi: splitterFeeAbi, functionName: "accountedToken18"},
              {address: splitter, abi: splitterFeeAbi, functionName: "creatorBps"},
              {address: splitter, abi: splitterFeeAbi, functionName: "rangeBound"},
              {address: quoteAsset, abi: erc20Abi, functionName: "balanceOf", args: [splitter]},
              {address: token, abi: erc20Abi, functionName: "balanceOf", args: [splitter]},
              /// WHO THE ALLOCATION ACTUALLY PAYS, WHICH THE CARD COULD NOT SAY.
              /// `creatorBps` alone answers "how much of it is the creator's"
              /// and nothing at all when that is zero - which is BABYARGUS, and
              /// five other live launches on the tax stream. See
              /// {LockerView.splitDividendBps}.
              {address: splitter, abi: splitterFeeAbi, functionName: "dividendBps"},
              /// 🔴 READ, NEVER ASSUMED, AND THIS PAIR IS THE 1e12 BUG. ARGUS is
              /// an 18dp ERC-20 and USDC's Arc view is 6dp, so a quote-leg
              /// balance formatted at the wrong one is out by a million million.
              /// They ride in THIS multicall rather than a second round trip
              /// because it is already being made for the waiting pot, and
              /// because a unit read at a different block than the balance it
              /// measures is a pairing nobody checked.
              {address: quoteAsset, abi: erc20Abi, functionName: "decimals"},
              {address: quoteAsset, abi: erc20Abi, functionName: "symbol"},
            ],
          });
          const got = (i: number) => (r[i]?.status === "success" ? r[i].result : undefined);

          const div = got(7);
          if (div !== undefined) splitDividendBps = Number(div);

          // ONLY WHERE IT IS NOT ALREADY KNOWN. A USDC launch keeps the
          // constant above even if these two answered, so the one launch that
          // reads them is the one that needs them and a wobbly `symbol()` on
          // 0x3600 can never move a dollar figure.
          if (!quoteIsUsdc) {
            const dec = got(8);
            const sym = got(9);
            // BOTH OR NEITHER. A symbol with no decimals cannot be printed and
            // decimals with no symbol would print a bare number with no unit on
            // it, which on this card is the same as printing dollars. Null
            // withholds; see {LockerView.quote}.
            if (typeof dec === "number" && Number.isInteger(dec) && dec >= 0 && dec <= 36) {
              quote = {symbol: typeof sym === "string" && sym ? sym : "", decimals: dec};
              if (!quote.symbol) quote = null;
            }
          }

          // 🔴 A BUILD WITHOUT THIS POT IS NOT AN OUTAGE, AND BOTH ARRIVE AS
          // NULL BALANCES. Portals #3 and #4 are clones of a splitter impl this
          // repo may no longer hold; one without `accountedQuote6` reverts every
          // read behind the figure. Keyed on the balances alone the card would
          // print "-" under "Could not read what the vault is holding" forever,
          // on all 23 of those launches.
          //
          // The multicall's SHAPE tells the two apart where its values cannot.
          // Reaching this line means the multicall returned, so the node was
          // fine; if every splitter getter inside it still reverted, the
          // contract does not implement them. A transient throws instead, and is
          // caught below with `waitingSupported` left true so the pot is
          // withheld rather than denied.
          waitingSupported = [0, 1, 2, 3, 4].some((i) => r[i]?.status === "success");

          const bound = got(4);
          if (typeof bound === "boolean") rangeBound = bound;
          const bps = got(3);
          if (bps !== undefined) splitCreatorBps = Number(bps);

          // 🔴 THE SPLITTER'S OWN ANSWER MUST AGREE WITH THE PORTAL'S BEFORE A
          // BALANCE COUNTS. We read `balanceOf` on the asset the Portal record
          // names; the splitter is the contract actually holding it. If the two
          // disagree we have measured a stranger's token balance and would be
          // calling it the creator's money, so the figure is withheld instead.
          const asset = got(0);
          const agrees =
            typeof asset === "string" && asset.toLowerCase() === quoteAsset.toLowerCase();

          const quoteBal = got(5);
          const accQuote = got(1);
          if (agrees && typeof quoteBal === "bigint" && typeof accQuote === "bigint") {
            const d = quoteBal - accQuote;
            // NULL, NOT A NEGATIVE AND NOT A CLAMP TO ZERO. A clamp would print
            // "nothing is waiting" out of a reading that cannot be right.
            waitingQuoteRaw = d >= 0n ? d : null;
          }

          const tokenBal = got(6);
          const accToken = got(2);
          if (typeof tokenBal === "bigint" && typeof accToken === "bigint") {
            const d = tokenBal - accToken;
            waitingTokenRaw18 = d >= 0n ? d : null;
          }
        } catch {
          // Every field stays null, which is "not read". `waitingPot` withholds
          // on either leg being null rather than reporting the half it has.
        }

        /*
         * WHAT THE QUOTE IS WORTH, THROUGH THE SITE'S OWN PRICE PATH.
         *
         * {readQuoteUsd} is what the board prices every alt-quote row with, and
         * reusing it rather than reading a pool here is the point: a second
         * price source on this card is a second answer to "what is ARGUS worth"
         * and the one that drifts still looks like a dollar figure.
         *
         * IT COSTS NOTHING ON A USDC LAUNCH. Arc USDC short-circuits inside
         * {readQuoteUsd} to a constant with no call at all, so this whole block
         * is skipped by the guard above for every launch but one.
         *
         * NULL IS SURVIVABLE HERE, unlike the unit read. Without a price the
         * card still prints "2,637.46 ARGUS", which is true and is what the
         * vault will actually move; only the dollar line beside it is withheld.
         * So a rate-limited lookup degrades the card rather than emptying it.
         */
        if (!quoteIsUsdc && quote !== null) {
          quotePriceUsdc6X18 =
            (await readQuoteUsd(pc, [quoteAsset]).catch(() => null))?.get(quoteAsset.toLowerCase())
              ?.priceUsdc6X18 ?? null;
        }
      }
      const [parkedCreatorUsdc6, parkedTreasuryUsdc6] = await Promise.all([
        usdcBucket(creator),
        usdcBucket(treasury),
      ]);

      // The creator's swept tax, waiting to be claimed - on the builds that
      // park it.
      //
      // PROBED FROM THE CODE, and a `claimable()` read is NOT the probe. That
      // was the first attempt and it is wrong in the quiet direction: the older
      // push-based processors also expose `claimable`, as the landing place for
      // a push that FAILED, so the call succeeds and answers 0. It never throws,
      // so a catch-to-null never fires, and the card would tell ARCASH's and
      // ARGUS's creators "Tax earned, ready to claim: $0.00" while their tax was
      // being paid to them automatically the whole time. Verified against both
      // live processors before this was written.
      //
      // `CreatorFeeAccrued` exists only on the parking build, so its topic in
      // the runtime code is a positive tell that does not depend on any money
      // having moved yet - which matters most for a launch that has just opened
      // and has nothing accrued either way. The keeper's sweep.mjs makes the
      // same decision the same way; if one of them ever changes, the other is
      // the place to look.
      let parkedTaxCreatorNative18: bigint | null = null;
      if (processor) {
        const code = await pc.getBytecode({address: processor}).catch(() => null);
        const parks =
          code != null &&
          code.toLowerCase().includes(
            toEventSelector("CreatorFeeAccrued(address,uint256,uint256)").slice(2).toLowerCase()
          );
        if (parks) {
          parkedTaxCreatorNative18 = await pc
            .readContract({
              address: processor,
              abi: processorAbi,
              functionName: "claimable",
              args: [creator],
            })
            .catch(() => null);
        }
      }

      // What the position has accrued and not yet paid out.
      //
      // There is no view for this. The position manager's `tokensOwed` fields
      // only move when the position is poked, so they read stale-to-zero on a
      // pool that has been trading since launch. `collect()` is permissionless,
      // so simulating it is exact: the eth_call returns the amounts the real
      // crank would harvest, in POOL order.
      //
      // NO `account` ON PURPOSE, and it was checked rather than assumed against
      // rpc.arc-scan.org: viem does not throw on a missing account, it calls
      // with `msg.sender = address(0)` and the node executes it. Nothing in
      // `collect()` reads `msg.sender` except the event it emits, so the zero
      // address is a legitimate caller here and the returned amounts are the
      // ones any real caller would get. (The same probe against `approve` on
      // 0x3600 reverted with "approve from the zero address", which is what
      // proves the call reached the contract instead of failing in the client.)
      let pendingQuoteRaw = 0n;
      let pendingTokenRaw18 = 0n;
      const positionBound = positionId !== 0n;
      let pendingKnown = positionBound;
      if (positionBound) {
        try {
          const [quoteIsToken0, sim] = await Promise.all([
            pc.readContract({address: locker, abi: lockerAbi, functionName: "quoteIsToken0"}),
            pc.simulateContract({address: locker, abi: lockerAbi, functionName: "collect"}),
          ]);
          // Pool order, not (quote, token): 0x3600 sits about a fifth of the way
          // up the address space, so roughly one launched token in five sorts
          // below it and the legs swap. The locker caches which, so read it.
          // The two legs also carry DIFFERENT SCALES - the quote leg is in the
          // QUOTE's decimals, the token leg 18dp - so picking the wrong one is
          // a 1e12 error on a USDC launch, and on an alt-quote launch it is a
          // figure in the wrong currency at the right scale, which is worse:
          // nothing about it looks wrong.
          const [amount0, amount1] = sim.result;
          pendingQuoteRaw = quoteIsToken0 ? amount0 : amount1;
          pendingTokenRaw18 = quoteIsToken0 ? amount1 : amount0;
        } catch {
          // The position id is set but the harvest simulation did not complete.
          // Say the figures are unknown rather than printing the zeros the
          // locals still hold, and disable the crank: a collect fired off a read
          // that failed is a coin flip on whether it does anything.
          pendingKnown = false;
        }
      }

      setStatus({
        kind: "ready",
        view: {
          locker,
          creator,
          treasury,
          treasuryBps: Number(treasuryBps),
          // WHAT EVERY QUOTE FIGURE BELOW IS COUNTED IN. The address is always
          // known; the unit and the price are reads that may not have landed,
          // and each null withholds a different amount of the rendering. See
          // {LockerView.quote}.
          quoteAsset,
          quote,
          quotePriceUsdc6X18,
          positionBound,
          pendingKnown,
          pendingQuoteRaw,
          pendingTokenRaw18,
          parkedCreatorQuoteRaw,
          parkedTreasuryQuoteRaw,
          parkedCreatorToken18,
          waitingQuoteRaw,
          waitingTokenRaw18,
          splitCreatorBps,
          splitDividendBps,
          rangeBound,
          waitingSupported,
          parkedCreatorUsdc6,
          parkedTreasuryUsdc6,
          // The vault that holds a parked payout, and the only contract with a
          // `claim()` that can move it. Null on the v3 line.
          splitter: found.hooked ? found.hooked.splitter : null,
          // 🔴 FROM THE PORTAL THAT ANSWERED, WHICH IS THE ONLY
          // PLACE THIS IS KNOWABLE. The two splitter builds have identical
          // ABIs, so no read of `found.hooked.splitter` can tell them apart -
          // see {LockerView.claimOnly}. A v3 launch has no splitter at all and
          // its locker parks only on failure, so it takes the same `false` for
          // a second, independent reason.
          claimOnly: found.hooked !== null && portalIsClaimOnly(found.portal),
          processor,
          parkedTaxCreatorNative18,
        },
      });
    } catch {
      setStatus({kind: "unreadable"});
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadYours = useCallback(
    async (who: Address, locker: Address) => {
      try {
        const v = await publicClient().readContract({
          address: locker,
          abi: lockerAbi,
          functionName: "claimableNative18",
          args: [who],
        });
        setYoursNative18(v);
        return v;
      } catch {
        // NULL, not 0n. The state already made this distinction - `null` is
        // "the read failed" and the card withholds the figure rather than
        // printing $0.00 - and the RETURN threw it away, handing 0n to the one
        // caller that decides whether to claim from it. A failed read is not a
        // statement that nothing is parked.
        setYoursNative18(null);
        return null;
      }
    },
    []
  );

  const locker = status?.kind === "ready" ? status.view.locker : null;

  useEffect(() => {
    if (account && locker) void loadYours(account, locker);
  }, [account, locker, loadYours]);

  /* ------------------------------- writes ------------------------------- */

  const connect = useCallback(async () => {
    setError(null);
    try {
      await connectWallet();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    }
  }, [connectWallet]);

  const view = status?.kind === "ready" ? status.view : null;

  // All three from lib/fees, which is where the reasoning behind each of them
  // now lives beside a test that can fail.
  const pending = hasPending(view);
  const claimable = canClaim(yoursNative18);
  const isCreator = isCreatorOf(view, account);

  const run = useCallback(async () => {
    if (!account || !view) return;
    setError(null);
    setTxHash(null);
    try {
      // The CHOSEN provider, not window.ethereum. See lib/providers.ts.
      const wc = walletClient(chosen?.provider);
      // Arc or nothing. Signing this on whatever chain the wallet
      // happens to be on sends it to a different contract at the same
      // address, or to nothing at all.
      await ensureArc(wc);
      const pc = publicClient();
      /*
       * WHO WE ASK ABOUT THE USER'S OWN TRANSACTION.
       *
       * Not `pc`, and not without a timeout, which is what this card did. Our
       * proxy is one upstream behind /api/rpc; a single `null` for a receipt
       * that exists - from a lagging or rate-limited node - left the wait
       * polling forever, because nothing ever told it to stop.
       *
       * That is worse here than it was in the trade panels. There a hang only
       * stalled the UI. Here the claim DECISION is made from a read taken after
       * this wait, so a hang does not stall the flow, it skips the decision
       * entirely and the creator's money stays parked with no sign of why.
       *
       * NO POLLABLE CONDITION, and it is worth saying why rather than leaving
       * the asymmetry with the swap panels unexplained. There `waitForAllowance`
       * works because the allowance IS the thing the next step needs. Nothing
       * equivalent exists for `collect()`: on the normal path it PUSHES, so
       * `claimableNative18` is unchanged at zero afterwards and a landed collect
       * is indistinguishable from one that never arrived. So a timed receipt
       * wait is the honest instrument, asked of the wallet, which broadcast the
       * transaction and is therefore the one witness guaranteed to have it, with
       * the proxy as the fallback rather than the only asker.
       */
      const receiptOn = walletPublicClient(chosen?.provider) ?? pc;

      /*
       * 🔴 AND NOT WHEN THE CONNECTED WALLET IS THE CREATOR, WHICH IS THE HALF
       * OF THE DEV-SELL FIX THAT `feeButton` ALONE DID NOT COVER.
       *
       * `feeButton` stopped offering a creator the combined collect-then-claim
       * button and returns `claim` instead, but this branch decided on
       * `pending` rather than on the
       * action that button asked for. So a creator holding BOTH accrued fees and
       * a credited share pressed a button reading "Claim your fees" and this
       * still sent `collect()` from their wallet first. The label and the
       * behaviour had come apart.
       *
       * `collect()` is not the sell - it harvests the locked position's fees and
       * swaps nothing, so no bot labels it - but the operator's instruction was
       * that neither `collect()` nor `distribute()` is reachable from a
       * creator's own wallet, and this was the last path that reached one.
       *
       * Nothing is stranded by refusing it: the keeper runs collect() on every
       * launch as the first half of its two-stage pass, and on the line where
       * collect() itself pays rather than parking, the keeper's call pays the
       * creator exactly as their own would have. What they lose is the ability
       * to pay the gas for it themselves.
       */
      if (pending && !isCreator) {
        setBusy("Collecting");
        const hash = await wc.writeContract({
          account,
          address: view.locker,
          abi: lockerAbi,
          functionName: "collect",
        });
        setTxHash(hash);
        const collected = await receiptOn
          .waitForTransactionReceipt({hash, timeout: 90_000})
          .catch(() => null);

        // An UNCONFIRMED collect stops the flow, unlike an unconfirmed claim
        // below. Everything after this reads the chain and decides from what it
        // finds, and a read that may predate the collect is not evidence about
        // it. Refusing to continue is the only honest move; the transaction link
        // is already on screen.
        if (!collected) {
          setError(
            "The collect was sent but we could not confirm it from here, so nothing else was done. Check the transaction below, then reload this page."
          );
          return;
        }
        if (collected.status === "reverted") {
          setError("The collect reverted on chain and nothing moved.");
          return;
        }

        // Re-read BEFORE deciding to claim, and gate on the fresh number.
        //
        // On the normal path `collect()` PUSHES: it pays the treasury and the
        // creator directly inside that transaction, and `claimableNative18` only
        // accrues when a push fails. So for most creators the refreshed figure
        // is zero, their money is already in their wallet, and firing `claim()`
        // anyway would revert with NothingToClaim and cost them a failed
        // transaction to learn it.
        const refreshedNative18 = await loadYours(account, view.locker);
        // NULL IS NOT ZERO, and conflating them was the second half of the same
        // defect: `loadYours` used to answer a FAILED READ with 0n, which this
        // line then read as "nothing is parked, we are done" and returned on. A
        // creator whose push had failed would have been told nothing at all.
        if (refreshedNative18 === null) {
          setError(
            "The collect landed, but your parked balance could not be read afterwards, so nothing was claimed. Reload this page and claim if a balance is showing."
          );
          return;
        }
        if (refreshedNative18 === 0n) {
          await load();
          return;
        }
      }

      setBusy("Claiming");
      const hash = await wc.writeContract({
        account,
        address: view.locker,
        abi: lockerAbi,
        functionName: "claim",
      });
      setTxHash(hash);
      const claimed = await receiptOn
        .waitForTransactionReceipt({hash, timeout: 90_000})
        .catch(() => null);
      if (claimed && claimed.status === "reverted") {
        setError("The claim reverted on chain and nothing moved.");
        return;
      }
      // An unconfirmed claim needs no message, and that is not an oversight: the
      // refresh below IS the answer either way. If it landed the parked figure
      // reads zero, and if it did not the balance is still sitting there. A red
      // sentence would only add doubt to a card that is about to state the fact.
      await Promise.all([load(), loadYours(account, view.locker)]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      setError(msg.split("\n")[0].slice(0, 160));
    } finally {
      setBusy(null);
    }
    // `chosen` was missing, which is a stale closure over the WALLET: change
    // wallet after this callback is created and it would keep signing through
    // the old provider. Cheap to fix while the witness is being changed here
    // anyway, and the same list is what picks the receipt client now.
  }, [account, chosen, view, pending, load, loadYours]);

  /// Withdraw a payout that a push could not deliver, from the SPLITTER.
  ///
  /// 🔴 THE SPLITTER, NOT THE LOCKER, AND THAT DISTINCTION IS THE BUG THIS
  /// FIXES. `run()` below claims against `view.locker`, which is right on the
  /// v3 line and impossible on the hooked one: `ArgusV4HookedLocker` has no
  /// `claim()` at all. Confirmed by `eth_call` against $LOCK's live pair -
  /// `claim()` on the locker reverts as an unknown function, `claim()` on the
  /// splitter reverts `NothingToClaim()`, which is the function running and
  /// finding the balance empty. So a hooked creator whose payout had parked had
  /// no working control on this page; the money was readable and unreachable.
  ///
  /// NO ARGUMENT AND NO BENEFICIARY. `claim()` pays `msg.sender` out of
  /// `msg.sender`'s own two mappings, so unlike `claimTax` below this cannot be
  /// run on somebody's behalf and the control is gated on the connected wallet
  /// BEING the creator - see {claimParkedButton}. There is nothing here to
  /// redirect and nothing a stranger could take.
  const claimParked = useCallback(async () => {
    if (!account || !view) return;
    // Captured BEFORE the first await, the same rule `claimTax` follows: `view`
    // is state, so a re-render between the network prompt and the signature
    // could otherwise send this at a different launch's vault than the one the
    // reader was looking at.
    const splitter = view.splitter;
    if (!splitter) return;

    setError(null);
    setTxHash(null);
    try {
      await ensureArc(walletClient(chosen?.provider));
      const wc = walletClient(chosen?.provider);
      setBusy("Claiming");

      // 🔴 ASK WHICH CLAIM THIS SPLITTER HAS, DO NOT ASSUME. Two generations are
      // live at once from Portal #5 onward and they do not share a selector, so
      // a hardcoded choice is wrong for half the pad. Simulation is free, needs
      // no signature, and answers definitively: the wrong selector reverts here
      // rather than after the reader has approved a transaction in their wallet.
      //
      // `claim(address)` is tried FIRST and named with the creator's own
      // address. It is the newer shape, it is permissionless, and naming the
      // creator is what makes it correct for a creator who cannot call at all.
      const sim = publicClient();
      const claimFor = await sim
        .simulateContract({
          account,
          address: splitter,
          abi: splitterFeeAbi,
          functionName: "claim",
          args: [view.creator],
          chain: arc,
        })
        .then(() => true)
        .catch(() => false);

      const hash = await wc.writeContract({
        account,
        address: splitter,
        abi: splitterFeeAbi,
        functionName: "claim",
        ...(claimFor ? {args: [view.creator] as const} : {}),
        chain: arc,
      });
      setTxHash(hash);
      // The wallet is asked for the receipt first, our own node second - the
      // same witness order and the same timeout the other two handlers use,
      // because the wallet broadcast this and is the one party guaranteed to
      // have heard of it.
      const receiptOn = walletPublicClient(chosen?.provider) ?? publicClient();
      const receipt = await receiptOn
        .waitForTransactionReceipt({hash, timeout: 90_000})
        .catch(() => null);
      if (receipt && receipt.status === "reverted") {
        setError("The claim reverted on chain and nothing moved.");
        return;
      }
      // BOTH LEGS MOVE IN ONE TRANSACTION - `claim()` zeroes the quote mapping
      // and the token mapping together - so one reload settles both figures,
      // and an unconfirmed claim needs no sentence: the refreshed reads are the
      // answer either way.
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      setError(msg.split(/\r?\n/)[0].slice(0, 160));
    } finally {
      setBusy(null);
    }
  }, [account, chosen, view, load]);

  /// Withdraw the creator's swept TAX from the processor.
  ///
  /// A separate handler from `run` rather than another branch inside it, because
  /// it is a different contract, a different pot, and a different failure story.
  /// Folding it in would mean one button whose meaning depends on which pile
  /// happens to be non-empty, and this card's whole job is keeping those two
  /// piles apart in a reader's head.
  ///
  /// `claim(creator)` takes the account as an argument and is permissionless, so
  /// this works for ANY connected wallet - a visitor pressing it delivers the
  /// creator's money to the creator and cannot take a wei of it. That is why
  /// there is no isCreator gate here, unlike the locker's claim.
  const claimTax = useCallback(async () => {
    if (!account || !view) return;
    // Captured into locals BEFORE the first await. `view` is state, so narrowing
    // it does not survive the awaits below - and the wrong half of that is not
    // the type error, it is that a re-render between the ensureArc prompt and
    // the signature could otherwise send this claim at a DIFFERENT launch's
    // processor than the one the reader was looking at.
    const processor = view.processor;
    const creator = view.creator;
    if (!processor) return;

    setError(null);
    setTxHash(null);
    try {
      await ensureArc(walletClient(chosen?.provider));
      const wc = walletClient(chosen?.provider);
      setBusy("Claiming");
      const hash = await wc.writeContract({
        account,
        address: processor,
        abi: processorAbi,
        functionName: "claim",
        args: [creator],
        chain: arc,
      });
      setTxHash(hash);
      // The WALLET is asked for the receipt, falling back to our own node - the
      // same witness order `run` uses, and for the same reason: the wallet
      // broadcast this transaction, so it is the one party guaranteed to have
      // heard of it. A timeout rather than an open-ended wait, because a hang
      // here would leave the creator's money claimed on chain with the card
      // still saying it is waiting.
      const receiptOn = walletPublicClient(chosen?.provider) ?? publicClient();
      const receipt = await receiptOn
        .waitForTransactionReceipt({hash, timeout: 90_000})
        .catch(() => null);
      if (receipt && receipt.status === "reverted") {
        setError("The claim reverted on chain and nothing moved.");
        return;
      }
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      // A regex rather than a string literal, so the first line survives a
      // wallet that reports CRLF and there is no escaped newline in the source
      // for a codemod to break in half.
      setError(msg.split(/\r?\n/)[0].slice(0, 160));
    } finally {
      setBusy(null);
    }
  }, [account, chosen, view, load]);

  /* ------------------------------- states ------------------------------- */

  if (status === null) {
    return (
      <Shell>
        <p className="mt-5 text-[13px] leading-relaxed text-muted">Reading the vault...</p>
      </Shell>
    );
  }

  // NOT folded together with the state below, although both are "no vault to
  // read". Everything else on this card - the "LP locked forever" eyebrow, the
  // two-step explanation - describes an ARK LOCKER, and here one is simply not
  // deployed yet. Every word of it is still true of the launches this Portal
  // will make, so it all stays.
  //
  // No figures at all, though, and not zeros: a row of "$0.00" would say this
  // token earns nothing, which is a different and false claim.
  if (status.kind === "unconfigured") {
    return (
      <Shell>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          Fee reads go live with the Argus Portal. Nothing is deployed at its address yet, so there is
          no vault to read and this card shows no figures rather than zeros.
        </p>
        <div className="mt-5 border-t border-line pt-5">
          <Eyebrow>How it will work</Eyebrow>
          <ol className="mt-3 space-y-2.5 text-[12px] leading-relaxed text-muted">
            {/* THREE STEPS, NOT TWO, AND CLAIM IS NO LONGER "A BACKSTOP". On
                the claim-only line a credited share waiting to be withdrawn is
                the ordinary path rather than a failed delivery, and the keeper
                does not claim on a creator's behalf. Calling it a backstop told
                creators that the normal state of their money was an exception,
                which is the same error {paidNote} was already fixed for. */}
            <li>
              <span className="text-bone">Collect.</span> Anyone can run it. It harvests the pool
              fees the locked position has earned and hands them to the vault.
            </li>
            {/* 🔴 "ANYONE CAN RUN THIS TOO" WAS TRUE AND WAS READ AS AN
                INSTRUCTION. ARGOS's creator cranked thirteen times in 28 hours
                beside the keeper's thirteen, and trading bots reported every one
                of theirs as a DEV SELL: a bot labels whoever submitted the
                transaction, not whose tokens moved. The tokens leave the split
                contract and never touch the creator's balance, but their
                holders saw a founder dumping. So this step now says who runs it
                - the keeper - and what happens to a creator who does it anyway. */}
            <li>
              <span className="text-bone">Crank.</span> The keeper runs this automatically. It
              splits what the vault is holding: the dividend, the buyback and burn, and the
              liquidity add all happen inside it, and the creator&apos;s share is credited.
              {isCreator ? (
                <>
                  {" "}
                  <span className="text-bone">You do not need to run it</span>, and it is better if
                  you do not: the swap would be sent from your wallet, and trading bots label that a
                  dev sell even though the tokens come from the vault and not from you.
                </>
              ) : null}
            </li>
            <li>
              <span className="text-bone">Claim.</span> The creator&apos;s own step. A credited share
              waits until they withdraw it here. Nobody delivers it for them.
            </li>
          </ol>
        </div>
      </Shell>
    );
  }

  // One sentence, and then the card stops talking.
  //
  // This is somebody else's token. The eyebrow and the two-step explanation are
  // both claims about an Argus locker, and this token has none - so rendering them
  // here would tell a visitor, on the same card that just said the Argus did not
  // launch this token, that its liquidity can never be pulled and that anyone
  // can crank its fees. Argus does not know either of those things and neither
  // is likely to be true. Do not re-merge this branch with the one above to save
  // the duplication; the duplication IS the fix.
  if (status.kind === "not-an-ark-launch") {
    return (
      <Shell eyebrow={null}>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          Argus did not launch this token, so it has no Argus fee vault. Whatever fees its pool earns
          are the business of whoever holds its liquidity, on terms this page cannot see.
        </p>
      </Shell>
    );
  }

  if (status.kind === "unreadable") {
    return (
      <Shell>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          Could not reach the network to read this token&apos;s fee vault. This is a connection
          problem, not a statement about the fees.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className={`mt-5 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi ${FOCUS}`}
        >
          Try again
        </button>
      </Shell>
    );
  }

  const v = status.view;

  // `feeFigures` is still the only thing that converts anything to dollars here,
  // so the 1e12 native/6dp boundary is crossed in one tested place, and the two
  // piles of money still cannot be added together on the way to the screen.
  const figures = feeFigures(v, yoursNative18);

  // The headline for the pool pile, and it is the PRE-SPLIT quote leg rather
  // than the creator and treasury figures added back together.
  //
  // `splitQuote` is exhaustive by construction - the treasury side is the
  // multiplication and the creator side is the remainder - so in raw quote
  // units this number IS their sum, to the unit.
  //
  // In PRINTED cents it would not be, which is why the sum is not the route
  // even now that the two halves are off the card. The dollar formatter
  // truncates, so each half drops its sub-cent residue and adding the two
  // rendered halves lands a cent under the real figure (measured on this token:
  // $3.22 + $0.35 against $3.58). That cent belongs on the headline, because the
  // headline is the number somebody reads as their money.
  //
  // Summing the two sides is only honest because they are one pile with one
  // owner-agnostic quantity behind them. Nothing similar is done for the parked
  // block below: that one is two different addresses' entitlements, and their
  // sum is a figure no single party can withdraw.
  //
  // 🔴 {quoteMoney} AND NOT {usd}, WHICH IS THE DEFECT THAT HAD THIS WHOLE CARD
  // WITHHELD ON ONE LAUNCH. `pendingQuoteRaw` is raw units of the launch's
  // quote, and `usd()` reads any figure it is handed as 6dp dollars: on
  // BABYARGUS that turns 6,895 ARGUS into $6,895,075,641,746,288.00. The site's
  // answer was to hide the card; the answer now is to read the decimals.
  const earnedTotal = quoteMoney(v.pendingQuoteRaw, v);

  // The third pot and the two shares of it. All decided in lib/fees, where the
  // algebra behind a share - and the reason it is a percentage whenever a token
  // leg is waiting - sits beside a test that can fail.
  //
  // 🔴 THE HOLDERS' SHARE IS SHOWN BESIDE THE CREATOR'S BECAUSE ON SOME
  // LAUNCHES IT IS ALL THERE IS. BABYARGUS credits its creator nothing and
  // pays holders everything the allocation divides, so the creator row hides
  // and, without this one, the pot sat under a promise that a crank would
  // split it and no statement anywhere of who to.
  const waiting = waitingPot(v);
  const share = creatorShareOfWaiting(v);
  const dividends = dividendShareOfWaiting(v);
  const btn = feeButton({view: v, account, yoursNative18, busy});

  /* 🔴 THE LEADING IS GATED ON THE QUOTE, AND THAT IS NOT FUSSINESS. A dollar
     figure is short and never wraps, so `leading-none` has been right for
     every launch on this pad since the card was written. A quote figure
     carries a ticker after it - "412,894.26 BABYARGUS" - and at 400px that
     wraps, where `leading-none` puts two 26px lines hard against each other.
     `break-words` is inert on a string that fits, but the line height is NOT,
     so it is applied only where wrapping is reachable. A USDC launch renders
     the exact classes it rendered before.

     The four figures this governs are the two 26px headlines and the two 16px
     share rows, which are the only places a quote amount is the whole of the
     text. */
  const figureLeading = isUsdcQuote(v.quoteAsset) ? "leading-none" : "leading-tight";
  const HEADLINE = `mt-3 break-words text-[26px] ${figureLeading} tabular-nums text-cream`;
  const SHARE = `mt-2 break-words text-[16px] ${figureLeading} tabular-nums text-bone`;

  // The server's log walk and the card's own live reads, joined into the one
  // shape lib/fees.ts decides from. The strings are parsed by `paidFromRead`
  // so every figure that file reasons about is a bigint with its scale in its
  // name: `paidUsdc6` is SIX decimals off `Paid`, `paidQuoteRaw` is the
  // quote's own raw units with the unit beside it, `parkedQuoteRaw` is
  // `claimableQuote6` untouched, and mixing them is the 1e12 error.
  const payout: CreatorPayout = {
    ...paidFromRead(creatorPaid),
    parkedQuoteRaw: v.parkedCreatorQuoteRaw,
    // 🔴 0n ON THE v3 LINE, NOT NULL, AND THE TWO NULLS ARE DIFFERENT FACTS.
    // `LockerView.parkedCreatorToken18` uses null for BOTH "this line has no
    // such mapping" and "the read failed". `paidNote` has to withhold on the
    // second, and collapsing the first into it would print "Could not be read"
    // over every healthy v3 launch. On the v3 line the locker parks ONE
    // currency, so zero is the TRUE answer to how much of the token is waiting
    // rather than an absence of one. Null reaching CreatorPayout now means "not
    // read" and nothing else.
    parkedToken18: v.splitter ? v.parkedCreatorToken18 : 0n,
    // Portal #7's USDC leg of the same balance, 6dp and counted apart from the
    // quote one - `claim(account)` pays both, and only one of them is dollars
    // on a launch quoted in something else.
    parkedUsdc6: v.parkedCreatorUsdc6,
    creatorBps: creatorTaxBps,
    // What the two figures above MEAN. Without it `paidNote` reports every
    // unclaimed balance as a failed delivery, which on a claim-only launch is
    // the ordinary state of every creator who has not withdrawn yet.
    claimOnly: v.claimOnly,
  };
  // Whether the block above has already spoken for the creator's parked
  // balance. If it has, the section below must not print the same number again
  // under a second heading.
  const parked = parkedRows(v, hasPaidHistory(payout));
  // Whether this reader may withdraw a parked payout. Decided in lib/fees, so
  // the "only the creator may press this" rule is a tested statement rather
  // than a condition in JSX.
  const parkedClaim = claimParkedButton({
    splitter: v.splitter,
    creator: v.creator,
    account,
    parkedQuoteRaw: v.parkedCreatorQuoteRaw,
    parkedToken18: v.parkedCreatorToken18,
    parkedUsdc6: v.parkedCreatorUsdc6,
    busy,
  });

  return (
    // THE ONE STATE THAT HAS EARNED IT. Reaching here means `resolveLaunch`
    // got an answer from a Portal in the published list and that answer named
    // a locker, which is what the badge is a claim about. It is passed rather
    // than defaulted so that the claim and the evidence for it are the same
    // edit.
    <Shell eyebrow={LOCKED}>
      {/* THE TAX, FIRST, because on this pad it is the bigger stream by two
          orders of magnitude - measured on a live launch, ~$3,780 of tax against
          ~$32 of pool fees. The card showed only the pool fees until now, so a
          creator could sit on this page looking at $23 while thousands of
          dollars of their own money went unmentioned. That is the confusion this
          section exists to end. */}
      <TaxClaim view={v} account={account} busy={busy} onClaim={claimTax} />

      {/* WHAT HAS ACTUALLY BEEN PAID, above the pool figure, because it is the
          question the owner asked and the one the card could not answer: it
          showed what is waiting and what is still in the pool, and nothing at
          all about the money that had already moved. */}
      <PaidHistory
        payout={payout}
        creator={v.creator}
        symbol={symbol}
        quote={v}
        claim={parkedClaim}
        onClaim={() => void claimParked()}
      />

      <div className="mt-5">
        {/* "Earned, still in the pool", DELIBERATELY NOT "still to be claimed".
            This figure is uncollected Uniswap fees sitting in the locked
            position: nobody claims it, `collect()` harvests it and the splitter
            routes it onward in the same transaction. Renaming it to match the
            claim vocabulary above would make the label state something false
            about where the money is and who can move it. The claim question is
            answered by the block above instead, which is a different pot. */}
        <Eyebrow>Earned, not yet paid out</Eyebrow>
        {v.pendingKnown && (
          // ONE figure, deliberately larger than every other number on the card.
          // Two matched figures read as a pair to be reconciled, and these two
          // piles are not comparable - see the section below. Still NOT summed
          // with anything under it: this money has not moved and nobody can
          // claim it until someone runs collect.
          <p className={HEADLINE}>
            {earnedTotal.value}
          </p>
        )}
        {/* THE DOLLAR LINE, AND ONLY WHERE THE HEADLINE IS NOT ALREADY ONE.
            {quoteMoney} returns an empty string for a USDC quote, so this
            renders nothing at all on a USDC launch. "at today's rate" is not
            hedging: this composes a balance through a SPOT price, and a reader
            is owed the word that says so. */}
        {v.pendingKnown && earnedTotal.usd && (
          <p className="mt-2 text-[10px] leading-relaxed text-muted">
            {earnedTotal.usd} at today&apos;s rate.
          </p>
        )}
        {/* Only when it says something. pendingNote is empty in the healthy
            state now, and an empty <p> still occupies its own margin. */}
        {pendingNote(v) && (
          <p className="mt-2.5 text-[10px] leading-relaxed text-muted">{pendingNote(v)}</p>
        )}
        {v.pendingKnown && v.pendingTokenRaw18 > 0n && (
          // The token leg, in one line. "Burned" carries what the paragraph here
          // used to spell out - a burn pays nobody, and the supply it removes is
          // worth the same to every holder - and "rather than paid out" keeps
          // the part a reader cannot infer from the verb.
          <p className="mt-2 text-[10px] leading-relaxed text-muted">
            Plus{" "}
            {Number(formatUnits(v.pendingTokenRaw18, 18)).toLocaleString("en-US", {
              maximumFractionDigits: 2,
            })}{" "}
            {symbol}, burned on collect rather than paid out.
          </p>
        )}
        {/* "Where it goes" stood here, first as two rows and then folded into a
            disclosure, and it is now gone outright at the operator's word. The
            split still happens on chain in the same transaction; the card is
            simply not the place it gets explained. The question this card is
            asked is "how much is there", and answering "who gets which slice"
            beside it was answering a question nobody had. The percentages are
            in the docs and the terms, which is where a reader goes when they do
            have it. */}
      </div>

      {/* 🔴 THE POT THIS CARD COULD NOT SEE, AND THE DEFECT IT IS HERE TO FIX.
          HERA's keeper collected 19.759799 USDC at block 20,374,017 and the
          locker forwarded it to the splitter, which held it until the crank at
          20,380,660. For those six thousand blocks the card showed "Earned, not
          yet paid out: $0.00" - true, because that figure is what is still in
          the POOL and it had just been emptied - over an unread "Held here for
          your wallet". Two honest figures that together said "you have
          nothing", while the money sat one contract away.

          It sits BETWEEN the other two because that is the order the money
          moves: pool, then vault, then credited to a wallet. Three headings,
          never summed - they have different owners and different next steps. */}
      {waiting.kind !== "none" && (
        <div className="mt-5 border-t border-line pt-5">
          <Eyebrow>Collected, waiting to be split</Eyebrow>
          {/* "-" AND NOT "$0.00" when the read did not land. The file's own
              rule, applied to the new figure: withhold and say so underneath. */}
          <p className={HEADLINE}>
            {waiting.kind === "unknown" ? "-" : quoteMoney(waiting.quoteRaw, v).value}
          </p>
          {/* The same spot-priced line the pool figure carries, and empty for
              the same launches. */}
          {waiting.kind === "some" && quoteMoney(waiting.quoteRaw, v).usd && (
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              {quoteMoney(waiting.quoteRaw, v).usd} at today&apos;s rate.
            </p>
          )}
          {waiting.kind === "some" && waiting.tokenRaw18 > 0n && (
            // The token leg, named in the token. It is not money and never
            // reaches a dollar formatter, the same rule the pool figure follows.
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              Plus{" "}
              {Number(formatUnits(waiting.tokenRaw18, 18)).toLocaleString("en-US", {
                maximumFractionDigits: 2,
              })}{" "}
              {symbol}, waiting with it.
            </p>
          )}
          {waitingNote(v) && (
            <p className="mt-2.5 text-[10px] leading-relaxed text-muted">{waitingNote(v)}</p>
          )}

          {/* THE CREATOR'S SHARE OF IT, and a SMALLER figure than the one above
              on purpose: it is an estimate of a slice, not a second balance to
              be reconciled with the headline. Absent entirely where it cannot be
              derived honestly. */}
          {share.kind !== "hidden" && (
            <div className="mt-3 border-t border-line pt-3">
              <Eyebrow>The creator&apos;s share of it</Eyebrow>
              <p className={SHARE}>
                {share.kind === "unknown" ? "-" : share.value}
              </p>
              {creatorShareNote(share) && (
                <p className="mt-2 text-[10px] leading-relaxed text-muted">
                  {creatorShareNote(share)}
                </p>
              )}
            </div>
          )}

          {/* 🔴 THE HOLDERS' SHARE, WHICH ON SOME LAUNCHES IS THE ONLY ONE.
              BABYARGUS reads `creatorBps 0` and `dividendBps 10000`: the block
              above hides and this one carries the whole answer to "where does
              this go". Same arithmetic, same shape, different ending - the
              creator's slice is credited and waits to be claimed, and this one
              is PAID by the crank itself, which is what the note says. */}
          {dividends.kind !== "hidden" && (
            <div className="mt-3 border-t border-line pt-3">
              <Eyebrow>Dividends to holders</Eyebrow>
              <p className={SHARE}>
                {dividends.kind === "unknown" ? "-" : dividends.value}
              </p>
              {dividendShareNote(dividends) && (
                <p className="mt-2 text-[10px] leading-relaxed text-muted">
                  {dividendShareNote(dividends)}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {parked.show && (
        <div className="mt-5 border-t border-line pt-5">
          {/* "Waiting in", not "Parked in". The heading sits over rows that can
              be a failed delivery OR a normal accrual, and "parked" reads as
              stuck for both. Waiting is true of either, so the heading stops
              making a claim the sentence below is the right place to make. */}
          <Eyebrow>Waiting in the vault</Eyebrow>
          <div className="mt-3 space-y-2">
            {/* Native 18dp on the way in. `feeFigures` did the 1e12 conversion.
                The creator's row is dropped when the block above is already
                showing that balance as "Still to be claimed" - see
                {parkedRows}. */}
            {parked.creator && <Row label="Creator" value={figures.parkedCreator} />}
            {parked.treasury && <Row label="Treasury" value={figures.parkedTreasury} />}
            {/* PORTAL #7's USDC, ON ITS OWN ROW AND IN DOLLARS. It is a second
                mapping in a second currency, not more of the row above: on a
                converted launch the rows above read zero and this is where the
                money is. 6dp through `usd`, never the native-18 formatter. */}
            {parked.creatorUsdc && <Row label="Creator, USDC" value={figures.parkedCreatorUsdc} />}
            {parked.treasuryUsdc && <Row label="Treasury, USDC" value={figures.parkedTreasuryUsdc} />}
          </div>
          {/* WHICH ROWS ARE SHOWING DECIDES THE SENTENCE, so it is computed in
              lib/fees where a test can reach it rather than written inline. One
              sentence covered both rows here and said both had failed, which on
              a claim-only launch is false for the creator's and true for the
              treasury's at the same time. */}
          <p className="mt-2.5 text-[10px] leading-relaxed text-muted">
            {parkedNote({
              creator: parked.creator || parked.creatorUsdc,
              treasury: parked.treasury || parked.treasuryUsdc,
              claimOnly: v.claimOnly,
            })}
          </p>
        </div>
      )}

      {/* THE TWO POTS.

          A creator reading a large figure above a "Yours $0.00" concludes their
          money is missing, and that has now happened to a real one. The two
          numbers are not the same money at two stages: the pool figure is paid
          out by collect, straight to the wallets it belongs to, and never passes
          through here at all. This section is the exception path, and on a
          healthy launch it reads zero forever.

          Three things say so, and the ordering of them is the fix:

          1. The heading is no longer the word "Yours", which invites exactly the
             reading "my share of the number above".
          2. The relationship is stated BEFORE the figure rather than under it,
             so the reader has the frame at the moment they first see $0.00
             instead of after they have drawn a conclusion from it.
          3. The figure is smaller than the headline above. Equal weight would
             ask to be reconciled with it. */}
      {/* THE WHOLE SECTION IS CONDITIONAL NOW, and this is what "do we need
          it?" comes down to: almost never. It exists for the recovery case -
          an amount lands here only when a payout could not reach the wallet it
          was addressed to - and on a healthy vault that is a heading, an
          explainer, "$0.00" and a sentence saying nothing is parked, four
          elements to report an absence.

          So it appears when there IS something parked, or when the read did not
          land (yoursNative18 null, where the figure is withheld rather than shown
          as zero and the reader needs to know which). A connected wallet with a
          known zero sees nothing, which is the truthful rendering of nothing.

          A wallet that is NOT connected also sees nothing now. It used to be
          invited to connect to find out - but the overwhelmingly likely answer
          is zero, and the fee button above is already the reason to connect. */}
      {/* AN UNREAD FIGURE IS ONLY WORTH REPORTING WHERE THERE COULD BE ONE.
          `splitCreatorBps === 0` is a launch that credits its creator nothing,
          so the claim machinery this section reports on is inert for it, and a
          withheld "-" over "has not been read" is a paragraph about the reading
          of a number that would be zero. A balance that DID read above zero
          still shows on any launch: real parked money is never hidden, whatever
          the allocation says now, because an allocation can have changed since
          it was parked. */}
      {account &&
        (yoursNative18 === null ? v.splitCreatorBps !== 0 : yoursNative18 > 0n) && (
      <div className="mt-5 border-t border-line pt-5">
        <Eyebrow>Held here for your wallet</Eyebrow>
        {/* The connected wallet's own parked balance and NOTHING else. The
            money above is still in the pool: adding it here would tell a
            creator they can withdraw what nobody has harvested yet, which is
            what the sibling HarvestCard does.

            No not-connected branch any more - the gate above requires an
            account, so it was unreachable. */}
        <p className="mt-3 text-[16px] leading-none tabular-nums text-bone">{figures.yours}</p>
        {/* `yoursNative18` null is "no number came back", which is why the
            figure above reads "-" and why this section is showing at all in
            that case. The healthy zero says nothing, because it no longer
            renders. */}
        {yoursNote({yoursNative18, isCreator, who: short(account)}) && (
          <p className="mt-2 text-[10px] leading-relaxed text-muted">
            {yoursNote({yoursNative18, isCreator, who: short(account)})}
          </p>
        )}
      </div>
      )}

      {error && (
        <p role="alert" className="mt-4 text-[12px] leading-relaxed text-loss">
          {error}
        </p>
      )}

      {txHash && (
        <a
          href={`https://arc-scan.org/tx/${txHash}`}
          target="_blank"
          rel="noreferrer noopener"
          className={`mt-4 block text-[12px] text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
        >
          View transaction
        </a>
      )}

      {btn.action !== "connect" ? (
        <button
          type="button"
          onClick={() => void run()}
          disabled={btn.disabled}
          className={`mt-5 w-full rounded-[6px] bg-gold py-3 text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
        >
          {btn.label}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void connect()}
          className={`mt-5 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi ${FOCUS}`}
        >
          {btn.label}
        </button>
      )}

      {account && pending && !isCreator && !claimable && (
        // The permissionless crank, labelled so a visitor understands what they
        // are doing. Nothing here pays them; they are pushing somebody else's
        // fees out of the pool and paying the gas to do it.
        <p className="mt-3 text-[10px] leading-relaxed text-muted">
          Anyone can run this. It moves the creator&apos;s and the treasury&apos;s fees along, not
          yours, and you cover the gas.
        </p>
      )}
    </Shell>
  );
}
