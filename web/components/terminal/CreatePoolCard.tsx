"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { erc20Abi, getAddress, type Address } from "viem";
import { useAccount, useChainId, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { GECKOTERMINAL_NETWORKS, robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import {
  CREATE_POOL_ABI,
  FACTORY_ABI,
  FEE_TIERS,
  POOL_SLOT0_ABI,
  V3_FACTORY,
  NPM,
  ZERO,
  computeSqrtPriceX96,
  fmtNum,
  impliedPrices,
  isAddr,
  parsePriceToRatio,
  sameAddr,
  sortTokens,
} from "@/lib/terminal/createPool";

/**
 * Quick-create pool (money path — the USER signs, we never hold keys).
 *
 * Create + initialize a Uniswap v3 pool for a token pair in one transaction via
 * NPM.createAndInitializePoolIfNecessary, so the pool can then be LP'd. The user
 * picks two tokens (one side defaults to WETH), a fee tier, and a starting price;
 * we read each token's decimals/symbol, derive sqrtPriceX96 (bigint-exact), guard
 * against a pool that already exists, and echo the implied price both directions
 * for confirmation before the single write.
 *
 * Rendered in two places from ONE source of truth: the `CreatePoolModal` overlay
 * launched from the screener, and the standalone /terminal/create route (deep
 * links, the gate). `onClose` is the only difference — when present the header
 * offers a close button instead of a link back to the screener.
 */

const WETH = WETH_ADDRESSES[robinhoodChain.id];
const CHAIN_ID = robinhoodChain.id;

export default function CreatePoolCard({ onClose }: { onClose?: () => void }) {
  const { isConnected } = useAccount();
  const connectedChain = useChainId();
  const onWrongChain = isConnected && connectedChain !== CHAIN_ID;

  // ---- form state ----------------------------------------------------------
  const [tokenAInput, setTokenAInput] = useState("");
  const [pairWithWeth, setPairWithWeth] = useState(true);
  const [tokenBInput, setTokenBInput] = useState("");
  const [fee, setFee] = useState(10_000);
  const [priceStr, setPriceStr] = useState("");
  // Best-effort initial-price SUGGESTION from existing market data (GeckoTerminal's
  // free token-price API). If token A already trades, propose B-per-A from the two
  // USD prices; a brand-new token has no market, so say so. Display-only — never
  // wired into the write path.
  const [suggest, setSuggest] = useState<{ bPerA: number; aUsd: number } | null>(null);
  const [suggestState, setSuggestState] = useState<"idle" | "loading" | "none">("idle");

  const tokenA = tokenAInput.trim();
  const tokenB = pairWithWeth ? WETH : tokenBInput.trim();
  const aValid = isAddr(tokenA);
  const bValid = pairWithWeth ? true : isAddr(tokenB);
  const distinct = aValid && bValid && !sameAddr(tokenA, tokenB);
  // Only feed VALID addresses to viem; anything else disables the read. Lowercase
  // before getAddress so a mixed-case paste with a bad checksum normalizes instead
  // of throwing (isAddr already vouches for the hex shape).
  const aAddr = aValid ? getAddress(tokenA.toLowerCase()) : undefined;
  const bAddr = bValid ? getAddress(tokenB.toLowerCase()) : undefined;

  // Suggest an initial price from existing market prices (best-effort, client-side).
  useEffect(() => {
    const net = GECKOTERMINAL_NETWORKS[CHAIN_ID];
    if (!aAddr || !bAddr || !distinct || !net) {
      setSuggest(null);
      setSuggestState("idle");
      return;
    }
    let live = true;
    setSuggestState("loading");
    fetch(`https://api.geckoterminal.com/api/v2/simple/networks/${net}/token_price/${aAddr},${bAddr}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live) return;
        const prices = (j?.data?.attributes?.token_prices ?? {}) as Record<string, string>;
        const aUsd = Number(prices[aAddr.toLowerCase()]);
        const bUsd = Number(prices[bAddr.toLowerCase()]);
        if (aUsd > 0 && bUsd > 0) {
          setSuggest({ bPerA: aUsd / bUsd, aUsd });
          setSuggestState("idle");
        } else {
          setSuggest(null);
          setSuggestState("none");
        }
      })
      .catch(() => {
        if (live) {
          setSuggest(null);
          setSuggestState("none");
        }
      });
    return () => {
      live = false;
    };
  }, [aAddr, bAddr, distinct]);

  // ---- token metadata (decimals + symbol) ----------------------------------
  const { data: meta } = useReadContracts({
    contracts: [
      { chainId: CHAIN_ID, address: aAddr, abi: erc20Abi, functionName: "decimals" },
      { chainId: CHAIN_ID, address: aAddr, abi: erc20Abi, functionName: "symbol" },
      { chainId: CHAIN_ID, address: bAddr, abi: erc20Abi, functionName: "decimals" },
      { chainId: CHAIN_ID, address: bAddr, abi: erc20Abi, functionName: "symbol" },
    ],
    query: { enabled: distinct },
  });
  const decA = meta?.[0]?.result as number | undefined;
  const symAFromChain = meta?.[1]?.result as string | undefined;
  const decB = meta?.[2]?.result as number | undefined;
  const symBFromChain = meta?.[3]?.result as string | undefined;
  // decimals is the critical read; a token whose decimals won't read isn't a usable
  // ERC-20 here. symbol is display-only and may be bytes32 on old tokens, so it can
  // fail without blocking — fall back to a short address.
  const shortA = tokenA ? `${tokenA.slice(0, 6)}…${tokenA.slice(-4)}` : "token A";
  const shortB = tokenB ? `${tokenB.slice(0, 6)}…${tokenB.slice(-4)}` : "token B";
  const symA = symAFromChain || shortA;
  const symB = pairWithWeth ? "WETH" : symBFromChain || shortB;
  const decReadReady = distinct && !!meta;
  const decAOk = typeof decA === "number";
  const decBOk = typeof decB === "number";
  const decUnreadable = decReadReady && (!decAOk || !decBOk);

  // ---- fee-tier availability (factory feeAmountTickSpacing) -----------------
  const { data: tierReads, isPending: tiersPending } = useReadContracts({
    contracts: FEE_TIERS.map((t) => ({
      chainId: CHAIN_ID,
      address: V3_FACTORY,
      abi: FACTORY_ABI,
      functionName: "feeAmountTickSpacing" as const,
      args: [t.fee],
    })),
  });
  const tierEnabled = (f: number): boolean => {
    // PENDING: don't block the UI on a read that hasn't answered yet.
    if (tiersPending) return true;
    // SETTLED but no data = the whole batch errored. That is the persistent-failure
    // case: unknown, so treat the tier as unavailable rather than letting a
    // factory-disabled tier through into a reverting createAndInitializePool call.
    if (!tierReads) return false;
    const i = FEE_TIERS.findIndex((t) => t.fee === f);
    const entry = tierReads[i];
    if (!entry || entry.status !== "success") return false; // per-tier read failed -> unknown
    const sp = Number(entry.result);
    // 0 = explicitly not registered in the factory -> createPool would revert.
    return Number.isFinite(sp) && sp !== 0;
  };
  const feeOk = tierEnabled(fee);
  // Every tier unreadable means the factory read failed, not that v3 has no tiers.
  const tiersUnreadable = !tiersPending && FEE_TIERS.every((t) => !tierEnabled(t.fee));

  // ---- price -> sqrtPriceX96 -----------------------------------------------
  const priceRatio = useMemo(() => parsePriceToRatio(priceStr), [priceStr]);
  const sorted = useMemo(
    () => (aAddr && bAddr && distinct ? sortTokens(aAddr, bAddr) : null),
    [aAddr, bAddr, distinct],
  );
  const seed = useMemo(() => {
    if (!sorted || !priceRatio || !decAOk || !decBOk) return null;
    // dec0/dec1 follow the SORTED order.
    const dec0 = sorted.aIsToken0 ? (decA as number) : (decB as number);
    const dec1 = sorted.aIsToken0 ? (decB as number) : (decA as number);
    const res = computeSqrtPriceX96({ priceBperA: priceRatio, aIsToken0: sorted.aIsToken0, dec0, dec1 });
    const { bPerA, aPerB } = impliedPrices(res.sqrtPriceX96, sorted.aIsToken0, dec0, dec1);
    return { ...res, bPerA, aPerB };
  }, [sorted, priceRatio, decA, decB, decAOk, decBOk]);

  // ---- existing-pool guard --------------------------------------------------
  const { data: existingPoolRaw, refetch: refetchPool } = useReadContract({
    chainId: CHAIN_ID,
    address: V3_FACTORY,
    abi: FACTORY_ABI,
    functionName: "getPool",
    args: sorted ? [sorted.token0, sorted.token1, fee] : undefined,
    query: { enabled: !!sorted },
  });
  const existingPool =
    existingPoolRaw && !sameAddr(existingPoolRaw, ZERO) ? (existingPoolRaw as Address) : undefined;

  // A non-zero pool can still be uninitialized (created via factory.createPool but
  // never seeded): getPool returns non-zero, slot0.sqrtPriceX96 == 0. That's the
  // exact case the NPM helper fixes, so don't block it — let Create proceed.
  const { data: slot0 } = useReadContract({
    chainId: CHAIN_ID,
    address: existingPool,
    abi: POOL_SLOT0_ABI,
    functionName: "slot0",
    query: { enabled: !!existingPool },
  });
  const existingSqrt = slot0 ? (slot0 as readonly unknown[])[0] as bigint : undefined;
  const poolWaiting = !!existingPool && existingSqrt === undefined; // slot0 in flight
  const poolPriced = !!existingPool && existingSqrt !== undefined && existingSqrt !== 0n;
  const poolUninitialized = !!existingPool && existingSqrt === 0n;

  // ---- write ---------------------------------------------------------------
  const { writeContract, data: hash, isPending, error: writeError, reset } = useWriteContract();
  const { isLoading: confirming, isSuccess: confirmed, data: receipt } = useWaitForTransactionReceipt({ hash, chainId: CHAIN_ID });
  // `confirmed` only means the receipt LANDED — a mined-but-reverted tx (bad tier,
  // OOG, weird token) has status "reverted". Only a true "success" is a real pool.
  const succeeded = confirmed && receipt?.status === "success";
  const reverted = confirmed && receipt?.status === "reverted";
  const [createdPool, setCreatedPool] = useState<Address | null>(null);

  // On confirmation, resolve the freshly-created pool via getPool and surface the
  // success link. `createdPool` is checked BEFORE the already-exists branch so the
  // now-non-zero getPool doesn't flip success back to "already exists".
  useEffect(() => {
    if (!succeeded) return;
    let live = true;
    refetchPool().then((res) => {
      const p = res.data as Address | undefined;
      if (live && p && !sameAddr(p, ZERO)) setCreatedPool(p);
    });
    return () => {
      live = false;
    };
  }, [succeeded, refetchPool]);

  const busy = isPending || confirming;

  const onCreate = () => {
    if (!sorted || !seed) return;
    writeContract({
      chainId: CHAIN_ID,
      address: NPM,
      abi: CREATE_POOL_ABI,
      functionName: "createAndInitializePoolIfNecessary",
      args: [sorted.token0, sorted.token1, fee, seed.sqrtPriceX96],
    });
  };

  const resetForm = () => {
    setCreatedPool(null);
    reset();
    setPriceStr("");
  };

  // ---- render helpers -------------------------------------------------------
  const inputCls =
    "w-full rounded-lg border border-[#352a1f] bg-[#221F1E] px-3 py-2 font-mono text-sm text-[#E8E1DF] placeholder-[#57534E] outline-none focus:border-amber-500/60";
  // `existingPoolRaw` is undefined ONLY while getPool is in flight; it's the ZERO
  // address once the read lands with no pool. Gating on `!== undefined` closes the
  // window where switching fee tiers resets the query and briefly clears the guard,
  // which would let Create fire a no-op tx against an already-priced pool.
  const poolChecked = existingPoolRaw !== undefined;
  const canCreate =
    isConnected &&
    !onWrongChain &&
    distinct &&
    decReadReady &&
    decAOk &&
    decBOk &&
    feeOk &&
    !!seed &&
    poolChecked &&
    !poolPriced &&
    !poolWaiting &&
    !busy;

  // ---- success card ---------------------------------------------------------
  // Branch on `confirmed` (not just the async-resolved createdPool) so the moment
  // the receipt lands we leave the form — otherwise getPool refetching non-zero
  // would flash "Pool already exists" before the address resolves.
  if (succeeded || createdPool) {
    return (
      <Shell onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="text-3xl" aria-hidden>🥔✨</div>
          <div className="text-sm font-semibold text-emerald-400">Pool created</div>
          <p className="max-w-xs text-xs text-[#8A8079]">
            Your {symA}/{symB} pool is live and initialized. Add liquidity to start earning fees.
          </p>
          {createdPool ? (
            <Link
              href={`/terminal/${createdPool}`}
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400"
            >
              Add liquidity →
            </Link>
          ) : (
            <div className="rounded-lg border border-[#2a2119] px-4 py-2 text-xs text-[#78716C]">
              Resolving pool address…
            </div>
          )}
          <button onClick={resetForm} className="text-[11px] text-[#78716C] transition-colors hover:text-[#A8A29E]">
            Create another pool
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell onClose={onClose}>
      <div className="space-y-4">
        {/* token A */}
        <Field label="Token A">
          <input
            value={tokenAInput}
            onChange={(e) => setTokenAInput(e.target.value)}
            placeholder="0x… token address"
            spellCheck={false}
            className={inputCls}
          />
          {tokenAInput.trim() !== "" && !aValid && <Note tone="bad">Not a valid address.</Note>}
          {aValid && decReadReady && symAFromChain && (
            <Note>
              {symA}
              {decAOk ? ` · ${decA} decimals` : ""}
            </Note>
          )}
        </Field>

        {/* token B */}
        <Field
          label="Token B"
          hint={
            <label className="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-[10px] font-medium text-[#A8A29E] transition-colors hover:text-[#E8E1DF]">
              <input
                type="checkbox"
                checked={pairWithWeth}
                onChange={(e) => setPairWithWeth(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-amber-500"
              />
              Pair with WETH
            </label>
          }
        >
          {pairWithWeth ? (
            <div className="flex h-[38px] items-center justify-between gap-2 rounded-lg border border-[#352a1f] bg-[#1a140e] px-3">
              <span className="font-mono text-sm text-[#E8E1DF]">WETH</span>
              <span className="truncate font-mono text-[10px] text-[#57534E]">{`${WETH.slice(0, 6)}…${WETH.slice(-4)}`}</span>
            </div>
          ) : (
            <input
              value={tokenBInput}
              onChange={(e) => setTokenBInput(e.target.value)}
              placeholder="0x… token address"
              spellCheck={false}
              className={inputCls}
            />
          )}
          {!pairWithWeth && tokenBInput.trim() !== "" && !bValid && <Note tone="bad">Not a valid address.</Note>}
          {aValid && bValid && sameAddr(tokenA, tokenB) && (
            <Note tone="bad">Token A and Token B must differ.</Note>
          )}
        </Field>

        {/* fee tier */}
        <Field label="Fee tier">
          {/* 4-up grid, not flex-wrap: equal-width cells fill the row instead of
              orphaning one tier onto a second line at ~390px. */}
          <div className="grid grid-cols-4 gap-1.5">
            {FEE_TIERS.map((t) => {
              const enabled = tierEnabled(t.fee);
              const active = fee === t.fee;
              return (
                <button
                  key={t.fee}
                  onClick={() => enabled && setFee(t.fee)}
                  disabled={!enabled}
                  title={enabled ? undefined : "Not enabled on this factory"}
                  className={`rounded-md px-1 py-1.5 text-[11px] font-semibold tabular-nums transition-colors ${
                    active
                      ? "bg-amber-500 text-[#0C0A09]"
                      : enabled
                        ? "bg-[#241c14] text-[#A8A29E] hover:text-[#E8E1DF]"
                        : "cursor-not-allowed bg-[#1a140e] text-[#44403C] line-through"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
          {tiersUnreadable && (
            <Note>Couldn&apos;t read the factory&apos;s fee tiers. Reload and try again.</Note>
          )}
        </Field>

        {/* initial price */}
        <Field
          label="Initial price"
          hint={
            <span className="min-w-0 truncate font-mono text-[10px] text-[#57534E]">
              {symB} per {symA}
            </span>
          }
        >
          <input
            value={priceStr}
            onChange={(e) => setPriceStr(e.target.value)}
            placeholder="e.g. 0.0000000123"
            inputMode="decimal"
            spellCheck={false}
            className={inputCls}
          />
          {suggest ? (
            <button
              type="button"
              onClick={() => setPriceStr(suggest.bPerA < 1e-6 ? suggest.bPerA.toExponential(6) : String(Number(suggest.bPerA.toPrecision(8))))}
              className="mt-1.5 block text-left text-[11px] font-medium leading-snug text-amber-400/90 hover:text-amber-300"
            >
              Use market price: {fmtNum(suggest.bPerA)} {symB} per {symA}{" "}
              <span className="text-[#78716C]">(1 {symA} ≈ ${fmtNum(suggest.aUsd)})</span>
            </button>
          ) : suggestState === "none" ? (
            <p className="mt-1.5 text-[11px] leading-snug text-[#57534E]">
              No existing market for {symA} yet — set your launch price (target market cap ÷ total supply).
            </p>
          ) : suggestState === "loading" ? (
            <p className="mt-1.5 text-[11px] text-[#57534E]">checking for an existing market price…</p>
          ) : null}
          {priceStr.trim() !== "" && !priceRatio && (
            <Note tone="bad">Enter a positive number (plain decimals or 1e-9).</Note>
          )}
        </Field>

        {/* implied-price confirmation (both directions) */}
        {seed && (
          <div className="rounded-lg border border-[#2a2119] bg-[#1a140e] px-3 py-2.5">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#78716C]">
              Starting price
            </div>
            <div className="overflow-x-auto">
              <div className="whitespace-nowrap font-mono text-[11px] tabular-nums text-[#E8E1DF]">
                1 {symA} = <span className="text-teal-300">{fmtNum(seed.bPerA)}</span> {symB}
              </div>
              <div className="whitespace-nowrap font-mono text-[11px] tabular-nums text-[#A8A29E]">
                1 {symB} = <span className="text-teal-300">{fmtNum(seed.aPerB)}</span> {symA}
              </div>
            </div>
            {seed.clamped && (
              <p className="mt-1.5 text-[10px] leading-snug text-amber-400">
                Price clamped to the {seed.clamped === "low" ? "minimum" : "maximum"} the pool can hold.
              </p>
            )}
          </div>
        )}
      </div>

      {/* status / guards */}
      {reverted && (
        <p className="mt-4 text-[11px] leading-snug text-red-400">
          The transaction reverted on-chain — the pool was not created. Check the fee tier and token addresses, then try again.
        </p>
      )}
      {decUnreadable && (
        <p className="mt-4 text-[11px] leading-snug text-red-400">
          Couldn&apos;t read {`${!decAOk ? symA : symB}`} decimals — is it an ERC-20 on Robinhood?
        </p>
      )}
      {poolPriced && existingPool && (
        <div className="mt-4 rounded-lg border border-[#2a2119] bg-[#1a140e] px-3 py-2.5">
          <p className="text-[11px] leading-snug text-[#A8A29E]">
            A {symA}/{symB} pool at this fee tier already exists.
          </p>
          <Link
            href={`/terminal/${existingPool}`}
            className="mt-1 inline-block text-[11px] font-semibold text-amber-400 transition-colors hover:text-amber-300"
          >
            Open it and add liquidity →
          </Link>
        </div>
      )}
      {poolUninitialized && (
        <p className="mt-4 text-[11px] leading-snug text-[#A8A29E]">
          A pool exists but has no price yet — creating will set the starting price above.
        </p>
      )}
      {onWrongChain && (
        <p className="mt-4 text-[11px] text-amber-400">Switch your wallet to Robinhood Chain to create a pool.</p>
      )}
      {writeError && (
        <p className="mt-4 text-[11px] leading-snug text-red-400">
          {(writeError as { shortMessage?: string }).shortMessage ?? "Transaction failed."}
        </p>
      )}

      {/* action */}
      <div className="mt-5 border-t border-[#2a2119] pt-4">
        {!isConnected ? (
          <div className="rounded-lg border border-[#2a2119] py-2.5 text-center text-[11px] text-[#78716C]">
            Connect your wallet (top right) to create a pool
          </div>
        ) : (
          <button
            onClick={onCreate}
            disabled={!canCreate}
            className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-[#1e1810] disabled:text-[#57534E]"
          >
            {busy
              ? "Confirming…"
              : poolWaiting
                ? "Checking pool…"
                : poolPriced
                  ? "Pool already exists"
                  : !distinct
                    ? "Enter two token addresses"
                    : !feeOk
                      ? "Fee tier unavailable"
                      : !seed
                        ? "Enter a starting price"
                        : !poolChecked
                          ? "Checking pool…"
                          : "Create pool"}
          </button>
        )}
        <p className="mt-2 text-center text-[10px] leading-snug text-[#57534E]">
          One transaction creates and initializes the pool · you sign in your wallet
        </p>
      </div>
    </Shell>
  );
}

/**
 * Card chrome. Carries the title ONCE (the page and the modal both defer to it),
 * so there is no doubled heading in either surface. `onClose` swaps the "back to
 * screener" link for a close button when the card is inside the modal.
 */
function Shell({ onClose, children }: { onClose?: () => void; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md rounded-2xl border border-amber-500/20 bg-[#17130f] p-4 sm:p-5">
      <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#2a2119] pb-3">
        <div className="min-w-0">
          {/* h2, not h1: in the modal the screener's own h1 is still in the DOM
              behind the overlay, and two h1s on a page is a needless a11y smell. */}
          <h2 className="text-sm font-bold text-teal-300">Create a pool</h2>
          <p className="mt-0.5 text-[11px] leading-snug text-[#78716C]">
            Spin up a Uniswap v3 pool for any token pair, then add liquidity to earn fees.
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1.5 -mt-1 shrink-0 rounded-md px-1.5 py-1 text-sm text-[#78716C] transition-colors hover:text-[#E8E1DF]"
          >
            ✕
          </button>
        ) : (
          <Link
            href="/terminal"
            className="shrink-0 pt-0.5 text-[11px] text-[#78716C] transition-colors hover:text-[#E8E1DF]"
          >
            ← Screener
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

/** One labelled form row. `hint` sits on the label's baseline, right-aligned. */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-[#78716C]">
          {label}
        </label>
        {hint}
      </div>
      {children}
    </div>
  );
}

/** Sub-field helper line: neutral by default, red for a validation failure. */
function Note({ tone = "muted", children }: { tone?: "muted" | "bad"; children: React.ReactNode }) {
  return (
    <p className={`mt-1.5 text-[10px] leading-snug ${tone === "bad" ? "text-red-400" : "text-[#78716C]"}`}>
      {children}
    </p>
  );
}

/**
 * Create-pool overlay launched from the screener. Same pattern as ApeInModal:
 * portalled to document.body so no transformed ancestor can misplace the fixed
 * backdrop, click-outside and Escape to dismiss, body scroll locked while open,
 * and `overflow-y-auto` + `my-auto` so the tall form scrolls rather than clips
 * on a short viewport.
 */
export function CreatePoolModal({ onClose }: { onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // close on Escape + lock body scroll while open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create a pool"
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* max-w-md matches the card's own cap, so the fee-tier grid keeps its width */}
      <div className="my-auto w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <CreatePoolCard onClose={onClose} />
      </div>
    </div>,
    document.body
  );
}
