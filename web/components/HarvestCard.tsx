"use client";

import { Coins, Leaf } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { potatoFeeLockerAbi, potatoPadAbi } from "@/lib/abi";
import { WETH_ADDRESSES, ZERO_ADDRESS } from "@/lib/config";
import { usePad, useTx } from "@/lib/hooks";
import { formatEth } from "@/lib/format";
import { useAccruedFees } from "@/lib/pool";
import { TxStatus } from "@/components/TxStatus";

type ClaimAsset = "weth" | "token";

/** Immutable binding for a collect→claim orchestration — rejects stale continuations. */
type FlowCtx = {
  user: string;
  chainId: number;
  locker: string;
  token: string;
  creator: string;
  lpTokenId: string;
};

type FeeFlow =
  | { kind: "idle" }
  | {
      kind: "await_claimables";
      collectHash: string;
      minUpdatedAt: number;
      ctx: FlowCtx;
    }
  | {
      kind: "claiming";
      queue: ClaimAsset[];
      active: ClaimAsset;
      collectHash?: string;
      advanced: ReadonlySet<string>;
      ctx: FlowCtx;
    };

function sameCtx(a: FlowCtx, b: FlowCtx): boolean {
  return (
    a.user === b.user &&
    a.chainId === b.chainId &&
    a.locker === b.locker &&
    a.token === b.token &&
    a.creator === b.creator &&
    a.lpTokenId === b.lpTokenId
  );
}

/**
 * v2 fee card: the launch LP is locked forever in the {PotatoFeeLocker}. Its
 * Uniswap V3 swap fees flow out in two on-chain steps:
 *   1. {collect} (permissionless) harvests accrued pool fees INTO the locker,
 *      auto-pays the treasury its 50%, and sets aside the creator's 50%.
 *   2. {claim} (creator-only) withdraws that set-aside share to the wallet —
 *      once per asset (WETH and the launched token).
 *
 * The UI folds both into ONE button. For the creator, "Collect & claim" fires
 * {collect} and then — once claimables refresh — automatically fires {claim}
 * for WETH then the token. Non-creators get a plain "Collect fees" crank.
 */
export function HarvestCard({
  creator,
  lpTokenId,
  pool,
  token,
  symbol,
  pad,
  chainId: viewChainId,
}: {
  creator: Address;
  lpTokenId: bigint;
  pool: Address;
  /** Launched token address — fees also accrue on this side of the pool. */
  token: Address;
  symbol: string;
  /** The pad that launched this token (curve, primary, or legacy) — its locker holds the fees. */
  pad: Address;
  /** The token's own chain. Defaults to the wallet's; the token page passes its ?chain=. */
  chainId?: number;
}) {
  // Lock-at-launch: the single-sided position is minted straight into the locker,
  // so its swap fees are collectable/claimable from block one — even pre-bond.
  const { address: user } = useAccount();
  const { chainId: walletChainId, weth: walletWeth } = usePad();
  const chainId = viewChainId ?? walletChainId;
  const weth = viewChainId ? (WETH_ADDRESSES[viewChainId] ?? walletWeth) : walletWeth;
  const collectTx = useTx();
  const claimWethTx = useTx();
  const claimTokenTx = useTx();
  const accrued = useAccruedFees(lpTokenId, pool, pad);

  const { data: locker } = useReadContract({
    address: pad,
    abi: potatoPadAbi,
    functionName: "locker",
    query: { enabled: pad !== ZERO_ADDRESS },
  });

  const lockerAddr = (locker as Address | undefined) ?? ZERO_ADDRESS;
  const lockerReady = lockerAddr !== ZERO_ADDRESS;
  const tokenReady = token !== ZERO_ADDRESS;

  // Fee recipient = the wallet that receives this position's creator-fee stream.
  // Defaults to the launch creator, but redirectFees points it elsewhere, so read
  // it on-chain rather than assuming the creator (else a redirected token shows
  // the wrong wallet's fees and nobody can claim).
  const { data: feeRecipientData } = useReadContract({
    address: lockerAddr,
    abi: potatoFeeLockerAbi,
    functionName: "feeRecipient",
    args: [lpTokenId],
    query: { enabled: lockerReady },
  });
  const fr = feeRecipientData as Address | undefined;
  const recipient = (fr && fr !== ZERO_ADDRESS ? fr : creator).toLowerCase() as Address;
  const isRecipient = !!user && user.toLowerCase() === recipient;

  // The CONNECTED wallet's own claimable — what THEY can withdraw. claim() pays
  // the caller, so this is correct for the current recipient (fresh fees) AND for
  // a past creator holding fees that crystallized before a redirect.
  const {
    data: creatorClaimableWeth,
    dataUpdatedAt: wethUpdatedAt,
    isFetching: wethFetching,
  } = useReadContract({
    address: lockerAddr,
    abi: potatoFeeLockerAbi,
    functionName: "claimable",
    args: [weth, user ?? ZERO_ADDRESS],
    query: { enabled: lockerReady && !!user && weth !== ZERO_ADDRESS },
  });

  const {
    data: creatorClaimableToken,
    dataUpdatedAt: tokenUpdatedAt,
    isFetching: tokenFetching,
  } = useReadContract({
    address: lockerAddr,
    abi: potatoFeeLockerAbi,
    functionName: "claimable",
    args: [token, user ?? ZERO_ADDRESS],
    query: { enabled: lockerReady && tokenReady && !!user },
  });

  // The recipient's WETH claimable — the headline fee value shown to any visitor
  // (even one who isn't the recipient), so the card still reflects the token's fees.
  const { data: recipientClaimableWethData } = useReadContract({
    address: lockerAddr,
    abi: potatoFeeLockerAbi,
    functionName: "claimable",
    args: [weth, recipient],
    query: { enabled: lockerReady && weth !== ZERO_ADDRESS },
  });

  const { data: rewardTermsData } = useReadContract({
    address: pad,
    abi: potatoPadAbi,
    functionName: "rewardTerms",
    args: [token],
    query: { enabled: pad !== ZERO_ADDRESS },
  });
  const rt = rewardTermsData as readonly [boolean, number] | undefined;
  // Cashback launch (reward token, 0% creator): the creator collects nothing, so
  // this "Creator fees" card is misleading — the HolderRewardsCard covers holders.
  const isCashbackLaunch = rt?.[0] === true && Number(rt?.[1] ?? 0) === 0;

  const claimableWeth = (creatorClaimableWeth as bigint | undefined) ?? 0n; // connected user's own
  const claimableToken = (creatorClaimableToken as bigint | undefined) ?? 0n; // connected user's own
  const recipientWeth = (recipientClaimableWethData as bigint | undefined) ?? 0n;
  const claimablesKnown =
    creatorClaimableWeth !== undefined && creatorClaimableToken !== undefined;
  const userHasClaimable = claimableWeth > 0n || claimableToken > 0n;
  const hasUncollected =
    (accrued.wethAmount ?? 0n) > 0n || (accrued.tokenAmount ?? 0n) > 0n;
  // Redirected when the on-chain recipient differs from the launch creator.
  const isRedirected = recipient !== creator.toLowerCase();

  // Live claimable snapshot for timeout callbacks (avoid stale closures).
  const claimableRef = useRef({ weth: claimableWeth, token: claimableToken, known: claimablesKnown });
  claimableRef.current = { weth: claimableWeth, token: claimableToken, known: claimablesKnown };

  const ctx: FlowCtx = useMemo(
    () => ({
      user: (user ?? "").toLowerCase(),
      chainId,
      locker: lockerAddr.toLowerCase(),
      token: token.toLowerCase(),
      creator: creator.toLowerCase(),
      lpTokenId: lpTokenId.toString(),
    }),
    [user, chainId, lockerAddr, token, creator, lpTokenId],
  );
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const [flow, setFlow] = useState<FeeFlow>({ kind: "idle" });
  const flowRef = useRef(flow);
  flowRef.current = flow;

  const collectTxRef = useRef(collectTx);
  const claimWethTxRef = useRef(claimWethTx);
  const claimTokenTxRef = useRef(claimTokenTx);
  collectTxRef.current = collectTx;
  claimWethTxRef.current = claimWethTx;
  claimTokenTxRef.current = claimTokenTx;

  // Bump epoch on context change; all in-flight continuations check this.
  const epochRef = useRef(0);
  useEffect(() => {
    epochRef.current += 1;
    setFlow({ kind: "idle" });
    collectTxRef.current.reset();
    claimWethTxRef.current.reset();
    claimTokenTxRef.current.reset();
  }, [ctx.user, ctx.chainId, ctx.locker, ctx.token, ctx.creator, ctx.lpTokenId]);

  const busy =
    collectTx.busy ||
    claimWethTx.busy ||
    claimTokenTx.busy ||
    flow.kind === "await_claimables" ||
    flow.kind === "claiming";

  const nothingToDo = !hasUncollected && !userHasClaimable;
  const disabled = !lockerReady || busy || nothingToDo;

  const writeClaim = useCallback(
    (asset: ClaimAsset, expectedCtx: FlowCtx, epoch: number) => {
      // Refuse to submit if the account/chain/token context drifted.
      if (epoch !== epochRef.current) return;
      if (!sameCtx(expectedCtx, ctxRef.current)) return;
      if (asset === "weth") {
        claimWethTxRef.current.writeContract({
          address: lockerAddr,
          abi: potatoFeeLockerAbi,
          functionName: "claim",
          args: [weth],
        });
      } else {
        claimTokenTxRef.current.writeContract({
          address: lockerAddr,
          abi: potatoFeeLockerAbi,
          functionName: "claim",
          args: [token],
        });
      }
    },
    [lockerAddr, weth, token],
  );

  function buildQueue(wethAmt: bigint, tokenAmt: bigint): ClaimAsset[] {
    const q: ClaimAsset[] = [];
    if (wethAmt > 0n) q.push("weth");
    if (tokenAmt > 0n) q.push("token");
    return q;
  }

  function startQueue(queue: ClaimAsset[], collectHash: string | undefined, expectedCtx: FlowCtx) {
    const epoch = epochRef.current;
    if (!sameCtx(expectedCtx, ctxRef.current)) return;

    claimWethTxRef.current.reset();
    claimTokenTxRef.current.reset();

    if (queue.length === 0) {
      setFlow({ kind: "idle" });
      return;
    }
    const [active, ...rest] = queue;
    setFlow({
      kind: "claiming",
      queue: rest,
      active,
      collectHash,
      advanced: new Set(),
      ctx: expectedCtx,
    });
    writeClaim(active, expectedCtx, epoch);
  }

  function collect() {
    setFlow({ kind: "idle" });
    collectTx.writeContract({
      address: lockerAddr,
      abi: potatoFeeLockerAbi,
      functionName: "collect",
      args: [lpTokenId],
    });
  }

  function claimStanding() {
    if (!claimablesKnown) return;
    startQueue(buildQueue(claimableWeth, claimableToken), undefined, ctx);
  }

  function handleClick() {
    // Claim your own balance, unless you're the recipient with uncollected pool
    // fees — then collect-then-claim sweeps both in one flow.
    if (userHasClaimable && !(isRecipient && hasUncollected)) {
      claimStanding();
      return;
    }
    collect();
  }

  // Collect confirmed → wait for a fresh post-collect claimable snapshot.
  // Only the creator who owns the current context may auto-claim.
  useEffect(() => {
    if (!collectTx.confirmed || !collectTx.hash || !isRecipient) return;
    const f = flowRef.current;
    if (
      (f.kind === "await_claimables" && f.collectHash === collectTx.hash) ||
      (f.kind === "claiming" && f.collectHash === collectTx.hash)
    ) {
      return;
    }
    if (f.kind === "claiming" && !f.collectHash) return;

    // Snapshot the context at collect-handling time; later transitions must match.
    const bound = ctxRef.current;
    setFlow({
      kind: "await_claimables",
      collectHash: collectTx.hash,
      minUpdatedAt: Date.now(),
      ctx: bound,
    });
  }, [collectTx.confirmed, collectTx.hash, isRecipient]);

  // Fresh claimables ready → freeze WETH-then-token queue.
  useEffect(() => {
    if (flow.kind !== "await_claimables") return;
    if (!sameCtx(flow.ctx, ctx)) return; // context drifted — identity effect will idle
    if (!claimablesKnown) return;
    if (wethFetching || tokenFetching) return;
    if (wethUpdatedAt < flow.minUpdatedAt || tokenUpdatedAt < flow.minUpdatedAt) return;

    startQueue(buildQueue(claimableWeth, claimableToken), flow.collectHash, flow.ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    flow,
    ctx,
    claimablesKnown,
    claimableWeth,
    claimableToken,
    wethFetching,
    tokenFetching,
    wethUpdatedAt,
    tokenUpdatedAt,
  ]);

  // Fallback: read latest claimables from refs so a partial refresh still
  // includes newly collected WETH even if one query stalled.
  useEffect(() => {
    if (flow.kind !== "await_claimables") return;
    const collectHash = flow.collectHash;
    const bound = flow.ctx;
    const t = setTimeout(() => {
      if (flowRef.current.kind !== "await_claimables") return;
      if (flowRef.current.collectHash !== collectHash) return;
      if (!sameCtx(bound, ctxRef.current)) return;
      const snap = claimableRef.current;
      startQueue(buildQueue(snap.weth, snap.token), collectHash, bound);
    }, 8_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.kind === "await_claimables" ? flow.collectHash : null]);

  // Advance queue on active claim confirmation (each receipt once).
  useEffect(() => {
    if (flow.kind !== "claiming") return;
    if (!sameCtx(flow.ctx, ctx)) return;
    const activeTx = flow.active === "weth" ? claimWethTx : claimTokenTx;
    if (!activeTx.confirmed || !activeTx.hash) return;
    if (flow.advanced.has(activeTx.hash)) return;

    const epoch = epochRef.current;
    const advanced = new Set(flow.advanced);
    advanced.add(activeTx.hash);

    const remaining = flow.queue;
    if (remaining.length === 0) {
      setFlow({ kind: "idle" });
      return;
    }
    const [next, ...rest] = remaining;
    setFlow({
      kind: "claiming",
      queue: rest,
      active: next,
      collectHash: flow.collectHash,
      advanced,
      ctx: flow.ctx,
    });
    writeClaim(next, flow.ctx, epoch);
  }, [
    flow,
    ctx,
    claimWethTx.confirmed,
    claimWethTx.hash,
    claimTokenTx.confirmed,
    claimTokenTx.hash,
    writeClaim,
  ]);

  useEffect(() => {
    if (flow.kind !== "claiming") return;
    const activeTx = flow.active === "weth" ? claimWethTx : claimTokenTx;
    if (activeTx.reverted || activeTx.error) {
      setFlow({ kind: "idle" });
    }
  }, [flow, claimWethTx.reverted, claimWethTx.error, claimTokenTx.reverted, claimTokenTx.error]);

  let label: string;
  if (collectTx.busy) label = "Collecting…";
  else if (flow.kind === "await_claimables") label = "Preparing claim…";
  else if (claimWethTx.busy || claimTokenTx.busy || flow.kind === "claiming") label = "Claiming…";
  else if (nothingToDo) label = "No fees yet";
  else if (userHasClaimable && !(isRecipient && hasUncollected))
    label = claimableWeth > 0n && claimableToken > 0n ? "Claim fees" : claimableToken > 0n ? `Claim ${symbol}` : "Claim WETH";
  else if (isRecipient && hasUncollected) label = "Collect & claim";
  else label = "Collect fees";

  // Headline figure: the connected wallet's OWN realizable when it has fees (its
  // claimable + its 50% of uncollected if it's the recipient), else the current
  // recipient's realizable so a visitor still sees the token's fee value. One
  // figure so it never reads "0 WETH" while fees sit uncollected in the position.
  const headlineWeth = userHasClaimable
    ? claimableWeth + (isRecipient ? (accrued.wethAmount ?? 0n) / 2n : 0n)
    : recipientWeth + (accrued.wethAmount ?? 0n) / 2n;
  const headlineKnown = userHasClaimable ? claimablesKnown : recipientClaimableWethData !== undefined;
  // Creators realize WETH only — the launched-token side is burned on the current
  // pad. (Legacy-pad tokens still deliver their token share on claim, just not
  // shown; the card presents the WETH-only burn model everywhere.)
  //
  // Cashback launches pay the creator nothing (creatorFeeBps=0), so this card —
  // which frames fees as the creator's "50%" — is misleading. Hide it; holders'
  // fees are shown by the HolderRewardsCard instead.
  if (isCashbackLaunch) return null;
  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
        <Leaf className="h-4 w-4 text-[#EAB308]" />
        Creator fees
      </h3>
      <p className="mt-1 text-xs text-[#78716C]">
        Your 50% of WETH swap fees. Principal is locked forever and unruggable.
      </p>
      {isRedirected && (
        <p className="mt-1 text-[11px] text-amber-400/80">
          Fees redirected to {recipient.slice(0, 6)}…{recipient.slice(-4)} — that wallet claims here.
        </p>
      )}

      <div className="mt-4 rounded-lg border border-white/[0.08] bg-[#100E0D] p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#78716C]">Claimable</p>
            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#E8E1DF]">
              {headlineKnown ? `${formatEth(headlineWeth)} WETH` : "…"}
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
            disabled={disabled}
            onClick={handleClick}
          >
            <Coins className="h-3.5 w-3.5" />
            {label}
          </button>
        </div>

        <TxStatus tx={collectTx} chainId={chainId} successLabel="Collected fees into the locker." />
        <TxStatus tx={claimWethTx} chainId={chainId} successLabel="Claimed your WETH fees!" />
        <TxStatus tx={claimTokenTx} chainId={chainId} successLabel={`Claimed your ${symbol} fees!`} />
      </div>
    </div>
  );
}

