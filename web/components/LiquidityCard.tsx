"use client";

// ADD LP card: mint your own full-range Uniswap V3 position into this token's
// pool (one tx: NPM multicall([mint, refundETH]), native ETH in), see your
// positions in THIS pool, and collect their fees. The position NFT is owned by
// the user — separate from the pad's locked liquidity. Modeled on pond_rh's
// /liquidity direct-NPM path, restyled to TradeWidget conventions.

import { Droplets } from "lucide-react";
import { useState } from "react";
import { encodeFunctionData, formatEther, parseEther, type Address } from "viem";
import {
  useAccount,
  useBalance,
  usePublicClient,
  useReadContract,
  useReadContracts,
  useSimulateContract,
} from "wagmi";
import { potatoPadAbi, potatoTokenAbi } from "@/lib/abi";
import { POOL_FEE_TIER, WETH_ADDRESSES, ZERO_ADDRESS } from "@/lib/config";
import type { Dex } from "@/lib/config";
import { usePad, useTx } from "@/lib/hooks";
import { FULL_RANGE, MAX_UINT128, NPM_ABI, positionAmounts, tokenForWeth } from "@/lib/lp";
import { tokenIsToken0, uniswapV3PoolAbi } from "@/lib/pool";
import { formatEth, formatTokens, tryParseEther, withSlippage } from "@/lib/format";
import { ConnectGate } from "@/components/ConnectGate";
import { TxStatus } from "@/components/TxStatus";

/** Keep a little ETH aside for gas when quick-filling "Max". */
const GAS_BUFFER = parseEther("0.01");
/**
 * Flat 5% floor on both mint amounts. The NPM only pulls what the pool ratio
 * needs and the rest is never taken (ETH dust is refunded via refundETH), so
 * this only guards against the price moving between quote and mining.
 */
const LP_SLIPPAGE_BPS = 500n;
const LP_DEADLINE_SECONDS = 1200n; // 20 minutes
/** Position/fee refresh cadence while the card is open. */
const POLL_MS = 15_000;

function eqAddr(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function LiquidityCard({
  token,
  symbol,
  pool,
  pad,
  chainId: viewChainId,
  dex = "univ3",
}: {
  token: Address;
  symbol: string;
  pool: Address;
  /** The pad that launched the token — the NPM address is read from it. */
  pad: Address;
  /**
   * The AMM the pool lives on. Everything below is written against Uniswap V3's
   * position manager, so a non-Uniswap venue renders the unsupported notice
   * rather than a form that cannot work. See the guard in the body.
   */
  dex?: Dex;
  /**
   * The token's own chain. Defaults to the wallet's. The token page passes its
   * `?chain=` value so addresses come from the coin's chain; the ConnectGate
   * then requires the wallet to be there before any write.
   */
  chainId?: number;
}) {
  const { address: user } = useAccount();
  const { chainId: walletChainId, weth: walletWeth } = usePad();
  // Add-LP is a potato.fm (Uniswap) feature BY DESIGN. higher.fm launches tokens
  // and nothing else, so this card is deliberately not ported to up. rather than
  // pending a port.
  //
  // It would also not fail gracefully if it were: Slipstream's `MintParams`
  // replaces `fee` with `tickSpacing` and appends `sqrtPriceX96`, its NPM is at a
  // different address, and full-range bounds must be multiples of 2000 rather
  // than 200. A Uniswap-shaped mint sent to up. would at best revert and at worst
  // land in the wrong fee tier.
  const unsupportedVenue = dex !== "univ3";
  const chainId = viewChainId ?? walletChainId;
  const weth = viewChainId ? (WETH_ADDRESSES[viewChainId] ?? walletWeth) : walletWeth;
  const approveTx = useTx();
  const addTx = useTx();
  const publicClient = usePublicClient();

  // The NonfungiblePositionManager, read from the pad that launched the token
  // (same pattern as useAccruedFees — works for curve and direct pads).
  const { data: npm } = useReadContract({
    address: pad,
    abi: potatoPadAbi,
    functionName: "positionManager",
    query: { enabled: pad !== ZERO_ADDRESS },
  });

  // Pool price: drives the pair quote and in-range badges. Kept fresh so the
  // quoted token amount doesn't drift enough to revert the mint.
  const { data: slot0 } = useReadContract({
    address: pool,
    abi: uniswapV3PoolAbi,
    functionName: "slot0",
    query: { enabled: pool !== ZERO_ADDRESS, staleTime: POLL_MS, refetchInterval: POLL_MS },
  });
  const sqrtPriceX96 = slot0?.[0] as bigint | undefined;
  const currentTick = slot0?.[1] as number | undefined;
  const wethIsToken0 = weth !== ZERO_ADDRESS && !tokenIsToken0(token, weth);

  // ---- add form state ----
  const [ethIn, setEthIn] = useState("");
  // "grow" adds to the wallet's existing full-range position; "new" mints a
  // fresh NFT. Defaults to growing (resolved to `willIncrease` once positions
  // load) so repeatedly adding LP compounds ONE position instead of spawning
  // more. Falls back to minting when the wallet has no position yet.
  const [mode, setMode] = useState<"grow" | "new">("grow");
  const ethWei = tryParseEther(ethIn);
  const hasAmount = ethWei !== undefined && ethWei > 0n;
  const tokenWei =
    hasAmount && sqrtPriceX96 ? tokenForWeth(ethWei, sqrtPriceX96, wethIsToken0) : 0n;

  const { data: ethBalance } = useBalance({ address: user, query: { enabled: !!user } });
  const { data: tokenBalance } = useReadContract({
    address: token,
    abi: potatoTokenAbi,
    functionName: "balanceOf",
    args: [user ?? ZERO_ADDRESS],
    query: { enabled: !!user },
  });
  const { data: allowance } = useReadContract({
    address: token,
    abi: potatoTokenAbi,
    functionName: "allowance",
    args: [user ?? ZERO_ADDRESS, (npm as Address | undefined) ?? ZERO_ADDRESS],
    query: { enabled: !!user && !!npm },
  });

  const exceedsEth = hasAmount && ethBalance !== undefined && ethWei > ethBalance.value;
  const exceedsToken = hasAmount && tokenBalance !== undefined && tokenWei > tokenBalance;
  const exceedsBalance = exceedsEth || exceedsToken;
  const approved = allowance !== undefined && tokenWei > 0n && allowance >= tokenWei;
  const needsApproval = hasAmount && !exceedsBalance && !approved;
  const canAdd =
    hasAmount && !exceedsBalance && approved && !!npm && !!sqrtPriceX96 && tokenWei > 0n;

  // ---- the wallet's positions in THIS pool (NPM enumeration, client-side) ----
  const { data: positionCount } = useReadContract({
    address: (npm as Address | undefined) ?? ZERO_ADDRESS,
    abi: NPM_ABI,
    functionName: "balanceOf",
    args: [user ?? ZERO_ADDRESS],
    query: { enabled: !!user && !!npm, staleTime: POLL_MS, refetchInterval: POLL_MS },
  });
  const count = Number(positionCount ?? 0n);
  const { data: idReads } = useReadContracts({
    allowFailure: true,
    contracts: Array.from({ length: count }, (_, i) => ({
      address: (npm as Address) ,
      abi: NPM_ABI,
      functionName: "tokenOfOwnerByIndex" as const,
      args: [user as Address, BigInt(i)] as const,
    })),
    query: { enabled: !!user && !!npm && count > 0, staleTime: POLL_MS, refetchInterval: POLL_MS },
  });
  const ids = (idReads ?? [])
    .map((r) => r?.result as bigint | undefined)
    .filter((x): x is bigint => x !== undefined);
  const { data: posReads } = useReadContracts({
    allowFailure: true,
    contracts: ids.map((id) => ({
      address: npm as Address,
      abi: NPM_ABI,
      functionName: "positions" as const,
      args: [id] as const,
    })),
    query: { enabled: !!npm && ids.length > 0, staleTime: POLL_MS, refetchInterval: POLL_MS },
  });
  // Only positions in THIS pool: this token/WETH pair at the pad's 1% tier,
  // with live liquidity or unclaimed fees still attached.
  const mine = ids
    .map((id, i) => ({ id, p: posReads?.[i]?.result as readonly unknown[] | undefined }))
    .filter(({ p }) => {
      if (!p || weth === ZERO_ADDRESS) return false;
      const t0 = p[2] as string;
      const t1 = p[3] as string;
      const fee = Number(p[4]);
      const liquidity = p[7] as bigint;
      const owed0 = p[10] as bigint;
      const owed1 = p[11] as bigint;
      const pairMatch =
        (eqAddr(t0, token) && eqAddr(t1, weth)) || (eqAddr(t0, weth) && eqAddr(t1, token));
      return pairMatch && fee === POOL_FEE_TIER && (liquidity > 0n || owed0 > 0n || owed1 > 0n);
    });

  // The wallet's existing FULL-RANGE position in this pool, if any. Adding more
  // should GROW this NFT (increaseLiquidity) rather than mint another one. When
  // the wallet already holds several (from earlier mint-only adds — the exact
  // "it creates new pools" symptom), grow the one with the most liquidity so the
  // deepest position keeps compounding.
  //
  // SAFETY: every id here comes from tokenOfOwnerByIndex(user, …) above, so it is
  // provably owned by the connected wallet. `increaseLiquidity` has NO on-chain
  // owner check, so adding to a stranger's id would silently donate liquidity —
  // we therefore never expose an arbitrary tokenId. The pad's locked position is
  // owned by the locker, so it can never appear in this list.
  const existingId = mine
    .filter(
      ({ p }) =>
        !!p && Number(p[5]) === FULL_RANGE.tickLower && Number(p[6]) === FULL_RANGE.tickUpper,
    )
    .sort((a, b) => {
      const la = (a.p?.[7] as bigint | undefined) ?? 0n;
      const lb = (b.p?.[7] as bigint | undefined) ?? 0n;
      return la > lb ? -1 : la < lb ? 1 : 0;
    })[0]?.id;
  // Resolve intent for THIS render; both the button label and the tx path read
  // this one value so they can never disagree.
  const willIncrease = existingId !== undefined && mode === "grow";

  if (pool === ZERO_ADDRESS || pad === ZERO_ADDRESS) return null;

  /** Deadline vs the CHAIN's clock (block.timestamp), not the browser's — same
   *  reasoning as TradeWidget's swapDeadline. Chain time read on demand. */
  async function lpDeadline(): Promise<bigint> {
    const wall = BigInt(Math.floor(Date.now() / 1000));
    try {
      const chain = (await publicClient?.getBlock())?.timestamp;
      return (chain !== undefined && chain > wall ? chain : wall) + LP_DEADLINE_SECONDS;
    } catch {
      return wall + LP_DEADLINE_SECONDS;
    }
  }

  function fillMax() {
    if (!ethBalance) return;
    const max = ethBalance.value > GAS_BUFFER ? ethBalance.value - GAS_BUFFER : 0n;
    setEthIn(formatEther(max));
  }

  function onApprove() {
    if (!npm || tokenWei === 0n) return;
    // One-time INFINITE approval to Uniswap's official position manager, so a
    // holder approves once and every later add is a single tx (no re-approve).
    // Safe: the NPM is the canonical, immutable position manager — this is the
    // same unlimited approval app.uniswap.org itself grants.
    approveTx.writeContract({
      address: token,
      abi: potatoTokenAbi,
      functionName: "approve",
      args: [npm, 2n ** 256n - 1n],
    });
  }

  async function onAdd() {
    if (!user || !npm || !sqrtPriceX96 || !canAdd || ethWei === undefined) return;
    const deadline = await lpDeadline();
    const minEth = withSlippage(ethWei, LP_SLIPPAGE_BPS);
    const minToken = withSlippage(tokenWei, LP_SLIPPAGE_BPS);

    // GROW the existing position. A full-range add needs BOTH sides in the pool's
    // current ratio (tokenWei is quoted from live slot0); sending one side or a
    // mismatched ratio is what reverts and makes wallets show a huge "network
    // fee". ETH is wrapped inside the NPM (multicall + refundETH), so only the
    // launched token needs an ERC20 approval — already gated above.
    if (willIncrease && existingId !== undefined) {
      const incParams = {
        tokenId: existingId,
        amount0Desired: wethIsToken0 ? ethWei : tokenWei,
        amount1Desired: wethIsToken0 ? tokenWei : ethWei,
        amount0Min: wethIsToken0 ? minEth : minToken,
        amount1Min: wethIsToken0 ? minToken : minEth,
        deadline,
      };
      const incData = encodeFunctionData({
        abi: NPM_ABI,
        functionName: "increaseLiquidity",
        args: [incParams],
      });
      const refundInc = encodeFunctionData({ abi: NPM_ABI, functionName: "refundETH" });
      addTx.writeContract({
        address: npm,
        abi: NPM_ABI,
        functionName: "multicall",
        args: [[incData, refundInc]],
        value: ethWei,
      });
      return;
    }

    const params = wethIsToken0
      ? {
          token0: weth,
          token1: token,
          amount0Desired: ethWei,
          amount1Desired: tokenWei,
          amount0Min: minEth,
          amount1Min: minToken,
        }
      : {
          token0: token,
          token1: weth,
          amount0Desired: tokenWei,
          amount1Desired: ethWei,
          amount0Min: minToken,
          amount1Min: minEth,
        };
    const mintData = encodeFunctionData({
      abi: NPM_ABI,
      functionName: "mint",
      args: [
        {
          ...params,
          fee: POOL_FEE_TIER,
          tickLower: FULL_RANGE.tickLower,
          tickUpper: FULL_RANGE.tickUpper,
          recipient: user,
          deadline,
        },
      ],
    });
    const refundData = encodeFunctionData({ abi: NPM_ABI, functionName: "refundETH" });
    addTx.writeContract({
      address: npm,
      abi: NPM_ABI,
      functionName: "multicall",
      args: [[mintData, refundData]],
      value: ethWei,
    });
  }

  // Rendered instead of the form on a venue this card cannot mint into. Placed
  // after every hook so the hook order stays stable across venues.
  if (unsupportedVenue) {
    return (
      <div className="card p-5">
        <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
          <Droplets className="h-4 w-4 text-[#EAB308]" />
          Add LP
        </h3>
        <p className="mt-2 text-xs text-[#D3C5AC]">
          Adding liquidity from here is a potato.fm feature. This coin&apos;s pool
          is live and trading normally, and you can add liquidity to it directly
          on the exchange it launched on.
        </p>
      </div>
    );
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
        <Droplets className="h-4 w-4 text-[#EAB308]" />
        Add LP
      </h3>

      <ConnectGate requireChainId={chainId}>
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor={`lp-${token}`}
              className="text-xs font-semibold uppercase tracking-wider text-[#D3C5AC]"
            >
              You add (ETH)
            </label>
            {ethBalance && (
              <span className="font-mono text-xs text-[#78716C]">
                Bal {formatEth(ethBalance.value)} ETH
              </span>
            )}
          </div>
          <div className="rounded-lg border border-white/[0.08] bg-[#100E0D] p-3 transition-colors focus-within:border-[#EAB308] focus-within:ring-1 focus-within:ring-[rgba(234,179,8,0.4)]">
            <input
              id={`lp-${token}`}
              className="w-full bg-transparent font-mono text-base text-[#E8E1DF] placeholder-[#78716C] outline-none"
              placeholder="0.0"
              inputMode="decimal"
              value={ethIn}
              onChange={(e) => setEthIn(e.target.value)}
            />
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {["0.1", "0.5", "1"].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setEthIn(v)}
                  className="rounded-md border border-white/[0.08] bg-[#221F1E] px-2.5 py-1 font-mono text-xs text-[#D3C5AC] transition-colors hover:border-[rgba(234,179,8,0.4)] hover:text-[#F7BE1D]"
                >
                  {v}
                </button>
              ))}
              <button
                type="button"
                onClick={fillMax}
                disabled={!ethBalance}
                className="rounded-md border border-white/[0.08] bg-[#221F1E] px-2.5 py-1 font-mono text-xs text-[#D3C5AC] transition-colors hover:border-[rgba(234,179,8,0.4)] hover:text-[#F7BE1D] disabled:opacity-50"
              >
                Max
              </button>
            </div>
          </div>

          {ethIn.trim() !== "" && ethWei === undefined && (
            <p className="mt-1.5 text-xs text-red-400">Enter a valid amount.</p>
          )}
          {exceedsEth && <p className="mt-1.5 text-xs text-red-400">Not enough ETH.</p>}
          {exceedsToken && (
            <p className="mt-1.5 text-xs text-red-400">Not enough ${symbol} for this pair.</p>
          )}
        </div>

        {/* pair quote */}
        <dl className="mt-4 space-y-1.5 rounded-lg border border-white/[0.05] bg-[#100E0D] p-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-[#78716C]">Pairing with ≈</dt>
            <dd className="font-mono text-[#E8E1DF]">
              {!hasAmount || exceedsBalance ? "-" : `${formatTokens(tokenWei)} ${symbol}`}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#78716C]">Your ${symbol} balance</dt>
            <dd className="font-mono text-[#D3C5AC]">
              {tokenBalance !== undefined ? formatTokens(tokenBalance) : "…"}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#78716C]">Range</dt>
            <dd className="font-mono text-[#D3C5AC]">Full range</dd>
          </div>
        </dl>

        {/* Destination: grow the existing position or mint a new one. Only shown
            once the wallet actually has a position to grow. */}
        {existingId !== undefined && (
          <div className="mt-4">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-[#D3C5AC]">
              Destination
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#100E0D] p-1">
              <button
                type="button"
                onClick={() => setMode("grow")}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                  mode === "grow"
                    ? "bg-[#2C2928] text-[#F7BE1D]"
                    : "text-[#78716C] hover:text-[#D3C5AC]"
                }`}
              >
                Add to #{existingId.toString()}
              </button>
              <button
                type="button"
                onClick={() => setMode("new")}
                className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                  mode === "new"
                    ? "bg-[#2C2928] text-[#F7BE1D]"
                    : "text-[#78716C] hover:text-[#D3C5AC]"
                }`}
              >
                New position
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-[#78716C]">
              {willIncrease
                ? "Grows your existing position, no new NFT."
                : "Mints a separate position NFT."}
            </p>
          </div>
        )}

        {/* CTA ladder */}
        {needsApproval ? (
          <button
            type="button"
            className="btn-primary mt-4 w-full"
            disabled={approveTx.busy || exceedsBalance}
            onClick={onApprove}
          >
            {approveTx.isPending
              ? "Confirm in wallet…"
              : approveTx.isConfirming
                ? "Approving…"
                : `1. Approve $${symbol}`}
          </button>
        ) : (
          <button
            type="button"
            className="btn mt-4 w-full border border-white/[0.08] bg-[#2C2928] text-[#E8E1DF] hover:border-[rgba(234,179,8,0.4)] hover:bg-[#373433]"
            disabled={!canAdd || addTx.busy}
            onClick={onAdd}
          >
            {addTx.isPending
              ? "Confirm in wallet…"
              : addTx.isConfirming
                ? "Adding liquidity…"
                : willIncrease && existingId !== undefined
                  ? `Add to position #${existingId.toString()}`
                  : "Add liquidity"}
          </button>
        )}

        <TxStatus tx={approveTx} chainId={chainId} successLabel="Approval confirmed, you can add now." />
        <TxStatus
          tx={addTx}
          chainId={chainId}
          successLabel={
            willIncrease
              ? "Liquidity added to your position!"
              : "Liquidity added — position NFT minted to your wallet!"
          }
        />

        {/* positions in this pool */}
        <div className="mt-5 border-t border-white/[0.08] pt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#D3C5AC]">
            Your LP positions{mine.length > 0 ? ` (${mine.length})` : ""}
          </h4>
          {mine.length === 0 ? (
            <p className="mt-2 text-xs text-[#78716C]">No positions in this pool yet.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {mine.map(({ id, p }) => (
                <PositionRow
                  key={id.toString()}
                  npm={npm as Address}
                  id={id}
                  p={p as readonly unknown[]}
                  symbol={symbol}
                  wethIsToken0={wethIsToken0}
                  sqrtPriceX96={sqrtPriceX96}
                  currentTick={currentTick}
                />
              ))}
            </div>
          )}
        </div>

        <p className="mt-3 text-[11px] text-[#78716C]">
          Fees accrue to your position NFT and collect in WETH. Slippage floor 5% —
          unused ETH is refunded in the same transaction.
        </p>
      </ConnectGate>
    </div>
  );
}

/** One owned position: holdings, pending fees, and the collect action. */
function PositionRow({
  npm,
  id,
  p,
  symbol,
  wethIsToken0,
  sqrtPriceX96,
  currentTick,
}: {
  npm: Address;
  id: bigint;
  p: readonly unknown[];
  symbol: string;
  wethIsToken0: boolean;
  sqrtPriceX96: bigint | undefined;
  currentTick: number | undefined;
}) {
  const { address: user } = useAccount();
  const { chainId } = usePad();
  const collectTx = useTx();

  const tickLower = Number(p[5]);
  const tickUpper = Number(p[6]);
  const liquidity = p[7] as bigint;

  // Live pending fees: a STATIC collect call is the only correct source.
  const feeSim = useSimulateContract({
    address: npm,
    abi: NPM_ABI,
    functionName: "collect",
    args: [
      {
        tokenId: id,
        recipient: user ?? ZERO_ADDRESS,
        amount0Max: MAX_UINT128,
        amount1Max: MAX_UINT128,
      },
    ],
    account: user,
    query: { enabled: !!user, staleTime: POLL_MS, refetchInterval: POLL_MS },
  });
  const owed = (feeSim.data?.result ?? [0n, 0n]) as readonly [bigint, bigint];
  const feeWeth = wethIsToken0 ? owed[0] : owed[1];
  const feeToken = wethIsToken0 ? owed[1] : owed[0];
  const hasFees = feeWeth > 0n || feeToken > 0n;

  const held = sqrtPriceX96
    ? positionAmounts(liquidity, sqrtPriceX96, tickLower, tickUpper, wethIsToken0)
    : { weth: 0n, token: 0n };

  const fullRange = tickLower === FULL_RANGE.tickLower && tickUpper === FULL_RANGE.tickUpper;
  const inRange = currentTick !== undefined && currentTick >= tickLower && currentTick < tickUpper;

  function onCollect() {
    if (!user) return;
    collectTx.writeContract({
      address: npm,
      abi: NPM_ABI,
      functionName: "collect",
      args: [
        { tokenId: id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 },
      ],
    });
  }

  return (
    <div className="rounded-lg border border-white/[0.05] bg-[#100E0D] p-3">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-[#D3C5AC]">#{id.toString()}</span>
        <span
          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
            fullRange
              ? "bg-[#221F1E] text-[#D3C5AC]"
              : inRange
                ? "bg-[rgba(83,238,216,0.15)] text-[#53EED8]"
                : "bg-rose-500/15 text-rose-400"
          }`}
        >
          {fullRange ? "Full range" : inRange ? "In range" : "Out of range"}
        </span>
      </div>
      <dl className="mt-2 space-y-1 text-xs">
        <div className="flex justify-between gap-2">
          <dt className="shrink-0 text-[#78716C]">Holdings</dt>
          <dd className="min-w-0 truncate font-mono text-[#E8E1DF]">
            {formatEth(held.weth)} ETH · {formatTokens(held.token)} {symbol}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="shrink-0 text-[#78716C]">Fees to claim</dt>
          <dd className="min-w-0 truncate font-mono text-[#E8E1DF]">
            {hasFees
              ? `${formatEth(feeWeth)} WETH · ${formatTokens(feeToken)} ${symbol}`
              : "none yet"}
          </dd>
        </div>
      </dl>
      <button
        type="button"
        className="btn-secondary mt-3 w-full py-2 text-xs"
        disabled={!hasFees || collectTx.busy}
        onClick={onCollect}
      >
        {collectTx.isPending
          ? "Confirm in wallet…"
          : collectTx.isConfirming
            ? "Claiming…"
            : "Collect fees"}
      </button>
      <TxStatus tx={collectTx} chainId={chainId} successLabel="Fees collected!" />
    </div>
  );
}
