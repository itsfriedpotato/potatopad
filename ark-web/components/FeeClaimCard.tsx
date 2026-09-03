"use client";

import {useCallback, useEffect, useState} from "react";
import {formatUnits, parseAbi, type Address} from "viem";

import {
  anyParked,
  canClaim,
  feeButton,
  feeFigures,
  hasPending,
  isCreator as isCreatorOf,
  pct,
  pendingNote,
  yoursNote,
  type LockerView,
} from "@/lib/fees";
import {ensureArc, publicClient, walletClient} from "@/lib/swap";

// Re-exported so existing importers keep working. The definition moved to
// lib/arc.ts, beside the other permanent chain addresses, so a redeploy is one
// line in a constants file rather than an edit to a client component that half
// the app then has to pull in.
// Imported for local use AND re-exported for existing importers. A bare
// `export ... from` re-exports without binding the name in this module, which
// compiles as a module graph and then fails on every local reference.
import {ARK_PORTAL} from "@/lib/arc";
export {ARK_PORTAL};

const ZERO: Address = "0x0000000000000000000000000000000000000000";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// The Portal's `launches` mapping getter. Ten fields, in the struct's declared
/// order, and the order is read off `ArkPortal.sol` rather than guessed: the
/// first five are packed into one slot and a reordering here would silently hand
/// back `processor` where `locker` belongs. `locker` is index 8.
///
/// The names are documentation only. viem decodes a multi-output function to a
/// POSITIONAL array whether or not the outputs are named - verified, because if
/// it returned an object instead then `launch[0]` would be `undefined`, the
/// zero-creator test would pass, and an undefined locker address would be fed
/// into the next read.
const portalAbi = parseAbi([
  "function launches(address) view returns (address creator, int24 tickStart, int24 tickBond, bool tokenIsToken0, bool bonded, address pool, address processor, address tracker, address locker, uint256 positionId)",
]);

/// ArkFeeLocker's whole read surface plus its two writes. The contract's own
/// comment is worth repeating here: its codehash is NOT proof that a launch's LP
/// is locked, because anyone can clone and self-initialize the implementation.
/// `ArkPortal.launches(token).locker` is the only authoritative answer to which
/// locker belongs to which token, which is why this card resolves through the
/// Portal instead of taking a locker address from anywhere else.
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
  /// The address is unset or nothing is deployed at it. Today's state.
  | {kind: "unconfigured"}
  /// A Portal exists but has never launched this token.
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
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{children}</span>;
}

function Row({label, value}: {label: string; value: string}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="shrink-0 text-[14px] tabular-nums text-bone">{value}</span>
    </div>
  );
}

/// The eyebrow is a CLAIM, not a decoration, so it is a prop with a default
/// rather than a constant: "LP locked forever" is a statement about an Ark
/// vault, and there is one state below where this card is looking at a token
/// that has no Ark vault at all. Pass null there.
function Shell({eyebrow = "LP locked forever", children}: {eyebrow?: string | null; children: React.ReactNode}) {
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

/// The sentence this card exists to make. The locker has no `withdraw`, no
/// `rescue`, no `sweep` and no owner, and a creator looking for their fees is
/// exactly the person who wants to be told that here.
///
/// It is a claim about an ARK LOCKER, so it only goes out where one is known to
/// exist or is the thing being described. Never on a token the Ark did not
/// launch: there it would assert that a stranger's liquidity can never be pulled,
/// which is not something this app knows or has any business saying.
function LockNote() {
  return (
    <p className="mt-5 text-[10px] leading-relaxed text-muted/60">
      The liquidity itself never comes out. It sits in a vault with no withdraw
      function and no owner, so neither the creator nor Argus can take it. Only
      the swap fees it earns can leave.
    </p>
  );
}

/* --------------------------------- card ---------------------------------- */

export function FeeClaimCard({token, symbol}: {token: Address; symbol: string}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  /// The connected wallet's OWN parked balance. Read separately from the view
  /// because it changes with the account, not with the token. Native 18dp.
  const [yoursNative18, setYoursNative18] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  /* ------------------------------- reads -------------------------------- */

  const load = useCallback(async () => {
    if (ARK_PORTAL === ZERO) {
      setStatus({kind: "unconfigured"});
      return;
    }
    try {
      const pc = publicClient();

      // An address with no code answers every `view` call with empty data, which
      // viem surfaces as a decode error rather than a zero. Check for the code
      // first so a missing deployment lands in the deliberate empty state
      // instead of the error state.
      const code = await pc.getCode({address: ARK_PORTAL});
      if (!code || code === "0x") {
        setStatus({kind: "unconfigured"});
        return;
      }

      const launch = await pc.readContract({
        address: ARK_PORTAL,
        abi: portalAbi,
        functionName: "launches",
        args: [token],
      });
      // creator is the struct's existence flag: an unlaunched token reads back
      // as an all-zero struct, and the Portal's own views use the same test.
      const launchCreator = launch[0];
      const locker = launch[8];
      if (launchCreator === ZERO || locker === ZERO) {
        setStatus({kind: "not-an-ark-launch"});
        return;
      }

      const [creator, treasury, treasuryBps, positionId] = await Promise.all([
        pc.readContract({address: locker, abi: lockerAbi, functionName: "creator"}),
        pc.readContract({address: locker, abi: lockerAbi, functionName: "treasury"}),
        pc.readContract({address: locker, abi: lockerAbi, functionName: "treasuryBps"}),
        pc.readContract({address: locker, abi: lockerAbi, functionName: "positionId"}),
      ]);

      const [parkedCreatorNative18, parkedTreasuryNative18] = await Promise.all([
        pc.readContract({
          address: locker,
          abi: lockerAbi,
          functionName: "claimableNative18",
          args: [creator],
        }),
        pc.readContract({
          address: locker,
          abi: lockerAbi,
          functionName: "claimableNative18",
          args: [treasury],
        }),
      ]);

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
      let pendingQuoteUsdc6 = 0n;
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
          // The two legs also carry DIFFERENT SCALES - the quote leg is 6dp
          // because it is a raw 0x3600 amount, the token leg 18dp - so picking
          // the wrong one is a 1e12 error, not a cosmetic one.
          const [amount0, amount1] = sim.result;
          pendingQuoteUsdc6 = quoteIsToken0 ? amount0 : amount1;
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
          positionBound,
          pendingKnown,
          pendingQuoteUsdc6,
          pendingTokenRaw18,
          parkedCreatorNative18,
          parkedTreasuryNative18,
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
        setYoursNative18(null);
        return 0n;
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
      const [addr] = await walletClient().requestAddresses();
      setAccount(addr);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    }
  }, []);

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
      const wc = walletClient();
      // Arc or nothing. Signing this on whatever chain the wallet
      // happens to be on sends it to a different contract at the same
      // address, or to nothing at all.
      await ensureArc(wc);
      const pc = publicClient();

      if (pending) {
        setBusy("Collecting");
        const hash = await wc.writeContract({
          account,
          address: view.locker,
          abi: lockerAbi,
          functionName: "collect",
        });
        setTxHash(hash);
        await pc.waitForTransactionReceipt({hash});

        // Re-read BEFORE deciding to claim, and gate on the fresh number.
        //
        // On the normal path `collect()` PUSHES: it pays the treasury and the
        // creator directly inside that transaction, and `claimableNative18` only
        // accrues when a push fails. So for most creators the refreshed figure
        // is zero, their money is already in their wallet, and firing `claim()`
        // anyway would revert with NothingToClaim and cost them a failed
        // transaction to learn it.
        const refreshedNative18 = await loadYours(account, view.locker);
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
      await pc.waitForTransactionReceipt({hash});
      await Promise.all([load(), loadYours(account, view.locker)]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      setError(msg.split("\n")[0].slice(0, 160));
    } finally {
      setBusy(null);
    }
  }, [account, view, pending, load, loadYours]);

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
  // two-step explanation, the lock note - describes an ARK LOCKER, and here one
  // is simply not deployed yet. Every word of it is still true of the launches
  // this Portal will make, so it all stays.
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
            <li>
              <span className="text-bone">Collect.</span> Anyone can run it. It harvests the pool
              fees the locked position has earned, pays the treasury its share and sends the creator
              theirs.
            </li>
            <li>
              <span className="text-bone">Claim.</span> A backstop. If a payment cannot land, it
              parks in the vault and the wallet it belongs to withdraws it here.
            </li>
          </ol>
        </div>
        <LockNote />
      </Shell>
    );
  }

  // One sentence, and then the card stops talking.
  //
  // This is somebody else's token. The eyebrow, the two-step explanation and the
  // lock note are all claims about an Ark locker, and this token has none - so
  // rendering them here would tell a visitor, on the same card that just said
  // the Ark did not launch this token, that its liquidity can never be pulled
  // and that anyone can crank its fees. Argus does not know either of those
  // things and neither is likely to be true. Do not re-merge this branch with
  // the one above to save the duplication; the duplication IS the fix.
  if (status.kind === "not-an-ark-launch") {
    return (
      <Shell eyebrow={null}>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          Argus did not launch this token, so it has no Ark fee vault. Whatever fees its pool earns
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

  // Five separate figures and NO TOTAL. `feeFigures` is the only thing that
  // converts anything to dollars here, so the 1e12 native/6dp boundary is
  // crossed in one tested place instead of at four call sites, and the two piles
  // of money cannot be added together on the way to the screen.
  const figures = feeFigures(v, yoursNative18);
  const btn = feeButton({view: v, account, yoursNative18, busy});

  return (
    <Shell>
      <div className="mt-5">
        <Eyebrow>Earned, still in the pool</Eyebrow>
        {v.pendingKnown && (
          <div className="mt-3 space-y-2">
            {/* Deliberately NOT summed with anything below. This money has not
                moved yet and nobody can claim it until someone runs collect. */}
            <Row label="Creator's share" value={figures.earnedCreator} />
            <Row label={`Treasury (${pct(v.treasuryBps)})`} value={figures.earnedTreasury} />
          </div>
        )}
        <p className="mt-2.5 text-[10px] leading-relaxed text-muted/60">{pendingNote(v)}</p>
        {v.pendingKnown && v.pendingTokenRaw18 > 0n && (
          <p className="mt-2 text-[10px] leading-relaxed text-muted/60">
            The fees also include{" "}
            {Number(formatUnits(v.pendingTokenRaw18, 18)).toLocaleString("en-US", {
              maximumFractionDigits: 2,
            })}{" "}
            {symbol}. Nobody is paid that side. Collect burns it, so it accrues to every holder
            instead of to two addresses.
          </p>
        )}
      </div>

      {anyParked(v) && (
        <div className="mt-5 border-t border-line pt-5">
          <Eyebrow>Parked in the vault</Eyebrow>
          <div className="mt-3 space-y-2">
            {/* Native 18dp on the way in. `feeFigures` did the 1e12 conversion. */}
            <Row label="Creator" value={figures.parkedCreator} />
            <Row label="Treasury" value={figures.parkedTreasury} />
          </div>
          <p className="mt-2.5 text-[10px] leading-relaxed text-muted/60">
            A collect could not pay these directly, so they wait here. Only the wallet they belong
            to can withdraw them.
          </p>
        </div>
      )}

      <div className="mt-5 border-t border-line pt-5">
        <Eyebrow>Yours</Eyebrow>
        {account ? (
          <>
            {/* The connected wallet's own parked balance and NOTHING else. The
                money above is still in the pool: adding it here would tell a
                creator they can withdraw what nobody has harvested yet, which is
                what the sibling HarvestCard does. */}
            <p className="mt-2 text-[20px] leading-none tabular-nums text-bone">{figures.yours}</p>
            {/* Four states, not three. `yoursNative18` is null when the balance
                read has not landed or failed, and the ternary that used to be
                here fell through in that case to the sentence for an empty
                wallet - a claim about somebody's money made from no reading of
                it, under a headline already honestly showing "-". */}
            <p className="mt-2 text-[10px] leading-relaxed text-muted/60">
              {yoursNote({yoursNative18, isCreator, who: short(account)})}
            </p>
          </>
        ) : (
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Connect to see whether this vault is holding anything for your wallet.
          </p>
        )}
      </div>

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
          className={`mt-4 block text-[12px] text-gold-lo transition-colors hover:text-gold-hi ${FOCUS}`}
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
        <p className="mt-3 text-[10px] leading-relaxed text-muted/60">
          Anyone can run this. It pays the creator and the treasury, not you, and you cover the gas.
        </p>
      )}

      <LockNote />
    </Shell>
  );
}
