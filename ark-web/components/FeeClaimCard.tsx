"use client";

import {useCallback, useEffect, useState} from "react";
import {formatUnits, parseAbi, type Address} from "viem";

import {formatUsd, toUsdc6} from "@/lib/arc";
import {publicClient, walletClient} from "@/lib/swap";

/// The ArkPortal, live on Arc mainnet since 2026-08-30, block 18,298,472.
///
/// Hardcoded now that it exists, the same way `lib/arc.ts` hardcodes the Uniswap
/// entries, because it is a permanent fact about this chain rather than a
/// deployment knob: the Portal has no owner, no upgrade path, and ten immutables
/// with no setters, so there is never a second one to point at without a
/// deliberate migration. The env var still overrides, which is what keeps a fork
/// or a testnet build possible.
///
/// It must keep the NEXT_PUBLIC_ prefix. Next inlines only those, and without it
/// the value reads as `undefined` in the browser and every token page silently
/// falls back to claiming the Portal is unconfigured.
export const ARK_PORTAL = (process.env.NEXT_PUBLIC_ARK_PORTAL ||
  "0x31198FF00ADE358Ce533e8eA728e25E4810d5756") as Address;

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

const BPS = 10_000n;

/**
 * Everything the card needs about one launch's locker.
 *
 * THE UNIT SUFFIXES ARE LOAD-BEARING. Two scales meet in this component and they
 * are 1e12 apart:
 *
 *   - `...Usdc6`     the 6dp ERC-20 view at 0x3600, which is what the pool pays
 *                    the position in and what {formatUsd} expects.
 *   - `...Native18`  Arc's native balance, which is the SAME money at 1e12 the
 *                    size. `ArkFeeLocker.claimableNative18` is native, and the
 *                    field says so in its own name.
 *
 * A native figure handed to {formatUsd} without {toUsdc6} renders a trillion
 * times too large. Nothing here mixes the two without a conversion on the line.
 */
type LockerView = {
  locker: Address;
  /// From the locker, not the Portal. They agree, but the locker is what pays.
  creator: Address;
  treasury: Address;
  treasuryBps: number;
  /// False when `positionId == 0`, i.e. the position was never bound and
  /// {collect} reverts. Distinct from "accrued nothing", and shown differently.
  positionBound: boolean;
  /// Whether the two pending figures below actually came back. THREE outcomes,
  /// not two: a bound position that accrued nothing, a position that was never
  /// bound, and a harvest simulation that did not complete. The last one must
  /// never render as zero - "no fees have accrued" on the strength of a call
  /// that failed is exactly the lie this card exists to not tell.
  pendingKnown: boolean;
  /// Quote leg accrued in the Uniswap position and NOT yet harvested. Nobody can
  /// claim this: it is still in the pool. USDC 6dp.
  pendingQuoteUsdc6: bigint;
  /// Launched-token leg accrued in the position. Burned by {collect}, never paid
  /// to anyone. Token 18dp.
  pendingTokenRaw18: bigint;
  /// Parked in the locker because a direct payment failed. Native 18dp.
  parkedCreatorNative18: bigint;
  parkedTreasuryNative18: bigint;
};

type Status =
  /// The address is unset or nothing is deployed at it. Today's state.
  | {kind: "unconfigured"}
  /// A Portal exists but has never launched this token.
  | {kind: "not-an-ark-launch"}
  /// The RPC failed. Deliberately NOT folded into "unconfigured": a network
  /// blip must not tell a creator their fees do not exist.
  | {kind: "unreadable"}
  | {kind: "ready"; view: LockerView};

/// Sub-cent amounts round to "$0.00" through {formatUsd}, which reads as "there
/// is nothing here" when there is. Name the smallness instead, the same way
/// {formatCompactUsd} names its own floor.
function usd(amountUsdc6: bigint): string {
  if (amountUsdc6 > 0n && amountUsdc6 < 10_000n) return "<$0.01";
  return formatUsd(amountUsdc6, 2);
}

function short(a: Address) {
  return `${a.slice(0, 6)}...${a.slice(-4)}`;
}

/// Basis points as a percentage, with a decimal ONLY where the value needs one.
///
/// `lockerTreasuryBps` is set per deployment anywhere in 0..10000 and nothing
/// rounds it to a whole percent - `DeployArkInfra` only bounds it by
/// `ArkConstants.BPS` - so a fixed zero-decimal render prints 250 bps as "3%"
/// beside the exact dollar figure that 2.5% produced, and the two disagree on a
/// card whose whole argument is that its numbers are the real ones.
function pct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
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
      function and no owner, so neither the creator nor The Ark can take it. Only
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

  // `collect()` succeeds on an empty position by design - keepers call it
  // speculatively and a revert would turn "nothing to do" into a failed
  // transaction. That makes the UI the only thing standing between a visitor and
  // a transaction that costs gas and moves nothing, so the button is disabled
  // rather than optimistic. Both legs count: a zero quote side with a non-zero
  // token side still has a burn to perform.
  const hasPending =
    !!view &&
    view.positionBound &&
    view.pendingKnown &&
    (view.pendingQuoteUsdc6 > 0n || view.pendingTokenRaw18 > 0n);
  const yours = yoursNative18 ?? 0n;
  const canClaim = yours > 0n;
  const isCreator =
    !!account && !!view && account.toLowerCase() === view.creator.toLowerCase();

  const run = useCallback(async () => {
    if (!account || !view) return;
    setError(null);
    setTxHash(null);
    try {
      const wc = walletClient();
      const pc = publicClient();

      if (hasPending) {
        setBusy("Collecting");
        const hash = await wc.writeContract({
          account,
          chain: null,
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
        chain: null,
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
  }, [account, view, hasPending, load, loadYours]);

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
          Fee reads go live with the Ark Portal. Nothing is deployed at its address yet, so there is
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
  // and that anyone can crank its fees. The Ark does not know either of those
  // things and neither is likely to be true. Do not re-merge this branch with
  // the one above to save the duplication; the duplication IS the fix.
  if (status.kind === "not-an-ark-launch") {
    return (
      <Shell eyebrow={null}>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          The Ark did not launch this token, so it has no Ark fee vault. Whatever fees its pool earns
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

  // The split, computed exactly as `_splitQuote` computes it: in 6dp FIRST, then
  // the remainder to the creator. Multiplying twice, or scaling to native before
  // splitting, produces figures the contract will not actually pay.
  const pendingTreasuryUsdc6 = (v.pendingQuoteUsdc6 * BigInt(v.treasuryBps)) / BPS;
  const pendingCreatorUsdc6 = v.pendingQuoteUsdc6 - pendingTreasuryUsdc6;
  const anyParked = v.parkedCreatorNative18 > 0n || v.parkedTreasuryNative18 > 0n;

  // `hasPending` folds "nothing accrued" together with "the harvest read did not
  // complete", because both must disable the crank. The LABEL must not fold
  // them: "No fees to collect" is a positive claim about the fees, and making it
  // on the strength of a call that failed is the one thing this card exists not
  // to do. The prose above already withholds the figures; the button agrees with
  // it here rather than contradicting it.
  const pendingUnreadable = v.positionBound && !v.pendingKnown;

  let label: string;
  if (busy) label = busy + "...";
  else if (!hasPending && !canClaim)
    label = pendingUnreadable ? "Cannot read fees" : "No fees to collect";
  else if (!hasPending) label = "Claim your fees";
  else if (isCreator || canClaim) label = "Collect & claim";
  else label = "Collect fees";

  return (
    <Shell>
      <div className="mt-5">
        <Eyebrow>Earned, still in the pool</Eyebrow>
        {v.pendingKnown && (
          <div className="mt-3 space-y-2">
            {/* Deliberately NOT summed with anything below. This money has not
                moved yet and nobody can claim it until someone runs collect. */}
            <Row label="Creator's share" value={usd(pendingCreatorUsdc6)} />
            <Row label={`Treasury (${pct(v.treasuryBps)})`} value={usd(pendingTreasuryUsdc6)} />
          </div>
        )}
        <p className="mt-2.5 text-[10px] leading-relaxed text-muted/60">
          {!v.positionBound
            ? "No position is bound to this vault yet, so there is nothing to harvest."
            : !v.pendingKnown
              ? "Could not read what the position has earned. The figures are withheld rather than shown as zero, and collecting is disabled until the read succeeds."
              : "Not claimable yet. Collect moves it out of the pool and pays both sides in the same transaction."}
        </p>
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

      {anyParked && (
        <div className="mt-5 border-t border-line pt-5">
          <Eyebrow>Parked in the vault</Eyebrow>
          <div className="mt-3 space-y-2">
            {/* Native 18dp on the way in, so toUsdc6 before formatUsd. */}
            <Row label="Creator" value={usd(toUsdc6(v.parkedCreatorNative18))} />
            <Row label="Treasury" value={usd(toUsdc6(v.parkedTreasuryNative18))} />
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
            <p className="mt-2 text-[20px] leading-none tabular-nums text-bone">
              {yoursNative18 === null ? "-" : usd(toUsdc6(yoursNative18))}
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-muted/60">
              {canClaim
                ? `Waiting for ${short(account)} to withdraw.`
                : isCreator
                  ? "Nothing parked, which is the normal state. Collect pays your share straight to your wallet."
                  : "Nothing parked for this wallet."}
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

      {account ? (
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy !== null || (!hasPending && !canClaim)}
          className={`mt-5 w-full rounded-[6px] bg-gold py-3 text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
        >
          {label}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void connect()}
          className={`mt-5 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi ${FOCUS}`}
        >
          Connect wallet
        </button>
      )}

      {account && hasPending && !isCreator && !canClaim && (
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
