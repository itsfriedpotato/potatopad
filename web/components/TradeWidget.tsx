"use client";

import { ArrowRightLeft, ExternalLink } from "lucide-react";
import { useState } from "react";
import { encodeFunctionData, formatEther, parseEther, parseAbi, type Address } from "viem";
import { useAccount, useBalance, usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { potatoPoorTokenAbi, potatoTokenAbi } from "@/lib/abi";
import {
  POOL_FEE_TIER,
  QUOTER_ADDRESSES,
  SWAP_ROUTER_ADDRESSES,
  WETH_ADDRESSES,
  ZERO_ADDRESS,
  allPadDeployments,
  uniswapSwapUrl,
  venueFor,
} from "@/lib/config";
import type { Dex } from "@/lib/config";
import {
  higherFeeRouterAbi,
  keepInRouterRecipient,
  slipstreamQuoterAbi,
  slipstreamSwapRouterAbi,
} from "@/lib/venue";
import {
  SELL_FEE_BPS,
  SELL_FEE_RECIPIENT,
  afterSellFee,
  quoterV2Abi,
  swapRouter02Abi,
} from "@/lib/pool";
import { SITE_NAME } from "@/lib/siteBrand";
import { usePad, useTokenPad, useTx } from "@/lib/hooks";
import { bpsToPercent, formatEth, formatTokens, tryParseEther, withSlippage } from "@/lib/format";
import { AddressChip } from "@/components/AddressChip";
import { ConnectGate } from "@/components/ConnectGate";
import { TxStatus } from "@/components/TxStatus";

/** Keep a little ETH aside for gas when quick-filling "Max" on buys. */
const GAS_BUFFER = parseEther("0.01");

/**
 * How long a signed swap stays valid, in seconds. Without a deadline a
 * signed-but-unmined swap lingers in the mempool indefinitely (bounded only by
 * slippage) and can be executed later, when it is sandwich-profitable.
 *
 * Both venues get the same guarantee by different routes. up.'s router carries
 * `deadline` inside the `exactInputSingle` struct, so a plain call is already
 * bounded. Uniswap's SwapRouter02 dropped the field, so that path wraps the call
 * in `multicall(deadline, [...])`, which reverts once the deadline passes.
 */
const SWAP_DEADLINE_SECONDS = 600n; // 10 minutes

/**
 * Deadline measured against the CHAIN's clock, not the browser's.
 *
 * The router compares against `block.timestamp`, so a browser clock that is
 * behind the chain produces a deadline already in the chain's past and every
 * swap reverts `Transaction too old`. That is easy to hit on a local or forked
 * node (Hardhat stamps each auto-mined block at least a second after the last,
 * so a burst of activity runs the chain clock ahead of real time), and it can
 * also bite a user whose system clock is simply wrong.
 *
 * Taking the max of the two is safe in both directions: the chain's own
 * timestamp when it is ahead, wall-clock when the latest block is stale.
 *
 * NOTE: this makes the window an UPPER bound, not an exact one. When the chain
 * clock lags wall-clock, the effective allowance measured against
 * `block.timestamp` is longer than SWAP_DEADLINE_SECONDS by however far it lags.
 * Immaterial on an L2 with real blocktimes, but do not later tighten this
 * constant on the assumption that it is exact.
 */
function swapDeadline(latestBlockTs?: bigint): bigint {
  const wall = BigInt(Math.floor(Date.now() / 1000));
  const base = latestBlockTs && latestBlockTs > wall ? latestBlockTs : wall;
  return base + SWAP_DEADLINE_SECONDS;
}

const SLIPPAGE_OPTIONS: Array<{ label: string; bps: bigint }> = [
  { label: "1%", bps: 100n },
  { label: "5%", bps: 500n },
  { label: "10%", bps: 1000n },
];

/** Minimal PoorRegistry surface for the tier chip. */
const poorRegistryAbi = parseAbi(["function tierOf(address) view returns (uint8)"]);

export function TradeWidget({
  token,
  symbol,
  pool,
  feeTier,
  dex = "univ3",
  isCurve = false,
  bonded = false,
  chainId: viewChainId,
}: {
  token: Address;
  symbol: string;
  pool: Address;
  /**
   * The pool's third identity field, when the caller knows better than the venue
   * default: a FEE TIER on Uniswap, a TICK SPACING on up. Ancient tokens pass
   * their own Uniswap tier. Omit to use the venue's own 1%-tier key, which is
   * 10000 on Uniswap and 2000 on up.
   */
  feeTier?: number;
  /**
   * Which AMM the pool lives on. Robinhood hosts both, so this cannot be derived
   * from the chain; the token page passes what the launching pad recorded.
   */
  dex?: Dex;
  /** True when the token launched on the bonding-curve pad. */
  isCurve?: boolean;
  /** True once a curve token has bonded (its position locked into the fee locker). */
  bonded?: boolean;
  /**
   * The token's own chain. Defaults to the wallet's. The token page passes its
   * `?chain=` value so router/quoter addresses and quotes come from the chain
   * the coin actually lives on; the ConnectGate below then requires the wallet
   * to be there before any write.
   */
  chainId?: number;
}) {
  const { address: user } = useAccount();
  const { chainId: walletChainId, weth: walletWeth } = usePad();
  const chainId = viewChainId ?? walletChainId;
  const weth = viewChainId ? (WETH_ADDRESSES[viewChainId] ?? walletWeth) : walletWeth;
  const buyTx = useTx();
  const approveTx = useTx();
  const sellTx = useTx();

  // The venue decides the router, the quoter, the pool key AND the call shapes.
  // Falling back to the chain-level Uniswap addresses for an up. token would
  // point the swap at a router that cannot see the pool, so an unknown venue
  // disables in-app trading instead.
  const venue = venueFor(chainId, dex);
  const router = venue?.swapRouter ?? (dex === "univ3" ? SWAP_ROUTER_ADDRESSES[chainId] : undefined);
  // Chain clock for the swap deadline, read ON DEMAND at submit rather than
  // polled. A poller would add a recurring hit to the rate-limited /api/rpc proxy
  // on every open token page, and the value is only ever needed at the moment a
  // swap is signed.
  const publicClient = usePublicClient();
  async function chainNow(): Promise<bigint | undefined> {
    try {
      return (await publicClient?.getBlock())?.timestamp;
    } catch {
      return undefined; // fall back to wall-clock inside swapDeadline()
    }
  }
  const quoter = venue?.quoter ?? (dex === "univ3" ? QUOTER_ADDRESSES[chainId] : undefined);
  const isSlipstream = dex === "slipstream";
  const venueLabel = venue?.label ?? "Uniswap V3";

  // OUR buy-side fee router, when this venue has one. The pool fee belongs to the
  // venue and can be retuned by its governance; this one cannot, because it is
  // skimmed from the input before the swap. Unset means buys go straight to the
  // venue router with no fee, which is the Uniswap path and must stay that way.
  const buyFeeRouter = dex === "slipstream" ? venue?.buyFeeRouter : undefined;
  const { data: buyFeeBps } = useReadContract({
    address: buyFeeRouter ?? ZERO_ADDRESS,
    abi: higherFeeRouterAbi,
    functionName: "buyFeeBps",
    chainId,
    query: { enabled: !!buyFeeRouter },
  });
  // Read on-chain rather than configured, because it is owner-settable and a
  // stale client-side copy would mis-quote every buy.
  const buyFee = buyFeeRouter && buyFeeBps !== undefined ? BigInt(buyFeeBps) : 0n;
  // The rate is read on-chain, so there is a window where the router is
  // configured but its fee has not arrived yet. During it the fee reads as 0, the
  // quote would be taken against the GROSS amount, and the resulting minimum could
  // not be met by a swap of the post-fee amount: the buy would revert. Quoting is
  // withheld until the real rate is known, which leaves the button disabled rather
  // than armed with a bad number.
  const buyFeeUnknown = !!buyFeeRouter && buyFeeBps === undefined;
  // The venue's own interface link. Uniswap keeps its chain-slug helper because
  // that map also covers chains with no venue table.
  const externalTradeUrl = venue?.tradeUrl
    ? venue.tradeUrl(token)
    : dex === "univ3"
      ? uniswapSwapUrl(token, chainId)
      : undefined;
  // 10000 (fee) on Uniswap, 2000 (tick spacing) on up. Both name the 1% tier.
  const poolKey = feeTier ?? venue?.poolKey ?? POOL_FEE_TIER;
  // Every token — curve (pre- and post-migration), direct, ancient — trades
  // through Uniswap: the single-sided-v3 curve is a live Uniswap pool from
  // block one. Curve buys just walk the price up the range.
  const onCurve = isCurve && !bonded; // pre-bond curve phase (copy only)
  const spender = router ?? ZERO_ADDRESS; // sells approve the router
  const inApp = !!router && weth !== ZERO_ADDRESS;

  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const buyFeeApplies = mode === "buy" && !!buyFeeRouter && buyFee > 0n;
  const [amountIn, setAmountIn] = useState("");
  const [slippageBps, setSlippageBps] = useState<bigint>(500n);
  const amount = tryParseEther(amountIn);
  const hasAmount = amount !== undefined && amount > 0n;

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
    args: [user ?? ZERO_ADDRESS, spender],
    query: { enabled: !!user && spender !== ZERO_ADDRESS },
  });

  // Give the Poor Mode: detect the token + the wallet's cap and tier. Plain
  // tokens fail these reads (allowFailure) and behave exactly as before.
  const { data: poorReads } = useReadContracts({
    allowFailure: true,
    contracts: [
      { address: token, abi: potatoPoorTokenAbi, functionName: "isPoorToken" },
      { address: token, abi: potatoPoorTokenAbi, functionName: "capFor", args: [user ?? ZERO_ADDRESS] },
      { address: token, abi: potatoPoorTokenAbi, functionName: "poorRegistry" },
    ],
    query: { enabled: inApp },
  });
  const isPoor = poorReads?.[0]?.status === "success" && poorReads[0].result === true;
  const capFor =
    isPoor && poorReads?.[1]?.status === "success" ? (poorReads[1].result as bigint) : undefined;
  const poorRegistry =
    isPoor && poorReads?.[2]?.status === "success" ? (poorReads[2].result as Address) : undefined;
  const { data: poorTier } = useReadContract({
    address: poorRegistry ?? ZERO_ADDRESS,
    abi: poorRegistryAbi,
    functionName: "tierOf",
    args: [user ?? ZERO_ADDRESS],
    query: { enabled: !!user && !!poorRegistry },
  });
  // Headroom under the wallet's cap; buys that would exceed it are blocked
  // client-side (the token still enforces on-chain, surfaced as a pool 'TF').
  const capLeft =
    isPoor && capFor !== undefined && tokenBalance !== undefined
      ? capFor > tokenBalance
        ? capFor - tokenBalance
        : 0n
      : undefined;

  const exceedsBalance =
    hasAmount &&
    (mode === "sell"
      ? tokenBalance !== undefined && amount > tokenBalance
      : ethBalance !== undefined && amount > ethBalance.value);

  // What the SWAP actually receives. The fee comes off the input before the pool
  // is touched, so quoting the gross amount would produce an `amountOutMinimum`
  // the swap cannot reach and every buy would revert. Mirrors
  // HigherFeeRouter.previewFee exactly.
  const quoteAmountIn =
    buyFeeApplies && amount !== undefined ? amount - (amount * buyFee) / 10_000n : amount;

  // Accurate quote from QuoterV2 (accounts for the pool's impact).
  //
  // On up. the quoter is not merely a convenience: its swap fee is DYNAMIC, read
  // per-swap from a replaceable module and bounded base <= live <= cap. There is
  // no constant rate to fall back to, so a quote is the only honest source for
  // the output figure and for `minOut`.
  const { data: quote, isFetching: quoting } = useReadContract({
    address: quoter ?? ZERO_ADDRESS,
    // Same field order on both venues; up. names the third field `tickSpacing`
    // where Uniswap names it `fee`, so the structs are not interchangeable.
    abi: (isSlipstream ? slipstreamQuoterAbi : quoterV2Abi) as typeof quoterV2Abi,
    functionName: "quoteExactInputSingle",
    args: [
      (isSlipstream
        ? {
            tokenIn: mode === "buy" ? weth : token,
            tokenOut: mode === "buy" ? token : weth,
            amountIn: quoteAmountIn ?? 0n,
            tickSpacing: poolKey,
            sqrtPriceLimitX96: 0n,
          }
        : {
            tokenIn: mode === "buy" ? weth : token,
            tokenOut: mode === "buy" ? token : weth,
            amountIn: quoteAmountIn ?? 0n,
            fee: poolKey,
            sqrtPriceLimitX96: 0n,
          }) as never,
    ],
    query: {
      enabled:
        inApp && !!quoter && hasAmount && !exceedsBalance && !(mode === "buy" && buyFeeUnknown),
    },
  });

  const amountOut = quote ? (quote[0] as bigint) : 0n;
  const minOut = amountOut > 0n ? withSlippage(amountOut, slippageBps) : 0n;
  const needsApproval =
    mode === "sell" &&
    hasAmount &&
    !exceedsBalance &&
    allowance !== undefined &&
    allowance < amount;
  // Give the Poor: a buy that would push the wallet over its tier cap is
  // blocked here (and enforced on-chain regardless).
  const capBlocked = mode === "buy" && isPoor && capLeft !== undefined && amountOut > capLeft;

  // ---- Terminal sell fee ---------------------------------------------------
  // Third-party pools (the ones the terminal surfaces) pay SELL_FEE_BPS on the
  // ETH side of a sell, skimmed by SwapRouter02 itself. PotatoPad's OWN launches
  // are exempt: their locked LP already pays the protocol half of the WETH-side
  // swap fees, so charging here would be a second cut on the same trade.
  //
  // Detection reuses the app's existing pad resolver — `curves()` on the curve
  // pads, `tokens()` on the direct/legacy ones, one multicall for the lot. It is
  // the right question to ask even from the terminal: our launches are ordinary
  // v3 pools and show up in the screener too, and the widget's `isCurve` prop is
  // only ever passed by the token page.
  const launch = useTokenPad(token, chainId);
  // FAIL OPEN. Only charge when we positively know the token is not ours: while
  // the pad reads are in flight, when they FAILED outright (rate-limited proxy,
  // dead RPC — `isError`, which `resolved: false` alone can't distinguish from
  // "no pad claims it"), or on a chain with no pads to ask, the answer is
  // "unknown" and the sell stays free. A failed read is not a licence to charge
  // a PotatoPad launch a second time.
  const launchUnknown = launch.isLoading || launch.isError || allPadDeployments(chainId).length === 0;
  const sellFeeApplies = mode === "sell" && !launch.resolved && !launchUnknown;
  // Payout net of the fee, for DISPLAY only — the amounts signed on-chain stay
  // gross (see afterSellFee).
  const netOut = sellFeeApplies ? afterSellFee(amountOut) : amountOut;
  const netMinOut = sellFeeApplies ? afterSellFee(minOut) : minOut;

  // ---- Fallback: no in-app router on this chain -> Uniswap link -------------
  if (!inApp) {
    return (
      <div className="card border-t-2 border-t-[#664C88] p-5">
        <h3 className="flex items-center gap-2 font-bold text-[#1B3158]">
          <ArrowRightLeft className="h-4 w-4 text-[#664C88]" />
          Trade
        </h3>
        {/* Gold is the 2px left rule, never the fill and never the words. Left
            aligned because a rule down the side of centred text reads as an
            accident. */}
        <div className="rule-attention mt-4 py-1">
          <p className="font-semibold text-[#1B3158]">Live on {venueLabel}</p>
          <p className="mt-1 text-xs text-[#41464C]">
            {externalTradeUrl
              ? `In-app trading isn't wired for this network. Trade directly on ${venueLabel}.`
              : `In-app trading isn't wired for this network yet, and this pool isn't listed on the ${venueLabel} interface. The pool is live on chain and can be traded through any router that speaks its AMM.`}
          </p>
          {/* Hidden rather than dead when the venue has no interface entry. Never
              falls back to the Uniswap link: an up. pool does not exist there, so
              the link would 404 on a token that trades perfectly well. */}
          {externalTradeUrl && (
            <a
              href={externalTradeUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-primary mt-4 w-full"
            >
              Trade on {venueLabel}
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          {pool !== ZERO_ADDRESS && (
            <div className="mt-3 flex items-center gap-2 text-xs text-[#41464C]">
              Pool <AddressChip address={pool} chainId={chainId} />
            </div>
          )}
        </div>
      </div>
    );
  }

  function fillBuyMax() {
    if (!ethBalance) return;
    const max = ethBalance.value > GAS_BUFFER ? ethBalance.value - GAS_BUFFER : 0n;
    setAmountIn(formatEther(max));
  }

  function fillSellFraction(bps: bigint) {
    if (tokenBalance === undefined) return;
    setAmountIn(formatEther((tokenBalance * bps) / 10000n));
  }

  async function onBuy() {
    if (amount === undefined || !user || minOut === 0n || !router || exceedsBalance) return;
    const deadline = swapDeadline(await chainNow());

    // up. ships the ORIGINAL SwapRouter, whose struct carries the deadline, so a
    // plain call is already protected against being held in the mempool and
    // mined late. Uniswap's SwapRouter02 dropped the field, which is why that
    // branch has to wrap the call in `multicall(deadline, [...])` to get the
    // same guarantee.
    // Through OUR router when this venue has one: it trims the fee in ETH and
    // forwards the rest into the SAME up. pool, so the market is unchanged and
    // only the input is smaller. `minOut` already reflects the post-fee quote.
    if (buyFeeRouter && isSlipstream) {
      buyTx.writeContract({
        address: buyFeeRouter,
        abi: higherFeeRouterAbi,
        functionName: "buy",
        args: [token, poolKey, minOut, deadline, user],
        value: amount,
      });
      return;
    }

    if (isSlipstream) {
      buyTx.writeContract({
        address: router,
        abi: slipstreamSwapRouterAbi,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn: weth,
            tokenOut: token,
            tickSpacing: poolKey,
            recipient: user,
            deadline,
            amountIn: amount,
            amountOutMinimum: minOut,
            sqrtPriceLimitX96: 0n,
          },
        ],
        value: amount,
      });
      return;
    }

    const swapData = encodeFunctionData({
      abi: swapRouter02Abi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: weth,
          tokenOut: token,
          fee: poolKey,
          recipient: user,
          amountIn: amount,
          amountOutMinimum: minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
    });
    // Wrap in the deadline-checked multicall so the tx can't be mined late.
    buyTx.writeContract({
      address: router,
      abi: swapRouter02Abi,
      functionName: "multicall",
      args: [deadline, [swapData]],
      value: amount,
    });
  }

  function onApprove() {
    // Sells approve the Uniswap router as spender.
    if (amount === undefined || spender === ZERO_ADDRESS) return;
    approveTx.writeContract({
      address: token,
      abi: potatoTokenAbi,
      functionName: "approve",
      args: [spender, amount],
    });
  }

  async function onSell() {
    if (amount === undefined || !user || minOut === 0n || !router || exceedsBalance) return;
    // Swap output stays IN the router (ADDRESS_THIS sentinel), then unwrapWETH9
    // in the same multicall pays the user native ETH instead of the WETH ERC-20
    // they'd otherwise have to unwrap by hand.
    const deadline = swapDeadline(await chainNow());

    // up.'s router keeps the ADDRESS_THIS sentinel and both unwrap tails, but its
    // `multicall` takes only `bytes[]` because the deadline already rides inside
    // the swap struct. The two-step swap-then-unwrap shape is otherwise identical.
    if (isSlipstream) {
      const swapCall = encodeFunctionData({
        abi: slipstreamSwapRouterAbi,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn: token,
            tokenOut: weth,
            tickSpacing: poolKey,
            // "Keep it in the router" — spelled address(0) here and address(2)
            // on SwapRouter02. See {keepInRouterRecipient}; the two are NOT
            // interchangeable and getting it wrong breaks every sell.
            recipient: keepInRouterRecipient("slipstream"),
            deadline,
            amountIn: amount,
            amountOutMinimum: minOut,
            sqrtPriceLimitX96: 0n,
          },
        ],
      });
      const unwrapCall = sellFeeApplies
        ? encodeFunctionData({
            abi: slipstreamSwapRouterAbi,
            functionName: "unwrapWETH9WithFee",
            args: [minOut, user, SELL_FEE_BPS, SELL_FEE_RECIPIENT],
          })
        : encodeFunctionData({
            abi: slipstreamSwapRouterAbi,
            functionName: "unwrapWETH9",
            args: [minOut, user],
          });
      sellTx.writeContract({
        address: router,
        abi: slipstreamSwapRouterAbi,
        functionName: "multicall",
        args: [[swapCall, unwrapCall]],
      });
      return;
    }

    const swapData = encodeFunctionData({
      abi: swapRouter02Abi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: token,
          tokenOut: weth,
          fee: poolKey,
          recipient: keepInRouterRecipient("univ3"),
          amountIn: amount,
          amountOutMinimum: minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
    });
    // The payout tail. `minOut` stays GROSS in both: the router checks its WETH
    // balance BEFORE skimming, so the net figure would only weaken the bound the
    // swap's own amountOutMinimum already enforces. A fee-exempt sell must take
    // the plain branch rather than pass feeBips 0 — the router reverts on zero.
    const unwrapData = sellFeeApplies
      ? encodeFunctionData({
          abi: swapRouter02Abi,
          functionName: "unwrapWETH9WithFee",
          args: [minOut, user, SELL_FEE_BPS, SELL_FEE_RECIPIENT],
        })
      : encodeFunctionData({
          abi: swapRouter02Abi,
          functionName: "unwrapWETH9",
          args: [minOut, user],
        });
    // Wrap in the deadline-checked multicall so the tx can't be mined late.
    sellTx.writeContract({
      address: router,
      abi: swapRouter02Abi,
      functionName: "multicall",
      args: [deadline, [swapData, unwrapData]],
    });
  }

  const noQuote = hasAmount && !quoting && amountOut === 0n && !exceedsBalance;

  return (
    <div className="card border-t-2 border-t-[#664C88] p-5">
      <h3 className="flex items-center gap-2 font-bold text-[#1B3158]">
        <ArrowRightLeft className="h-4 w-4 text-[#664C88]" />
        Trade
      </h3>

      <ConnectGate requireChainId={chainId}>
        {/* Buy / Sell segmented toggle */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] p-1">
          <button
            type="button"
            onClick={() => {
              setMode("buy");
              setAmountIn("");
            }}
            className={`rounded-md py-2 text-sm font-bold transition-colors ${
              mode === "buy"
                ? "bg-[#2F578C] text-[#FFFFFF]"
                : "text-[#41464C] hover:text-[#1B3158]"
            }`}
          >
            Buy
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("sell");
              setAmountIn("");
            }}
            className={`rounded-md py-2 text-sm font-bold transition-colors ${
              mode === "sell"
                ? "bg-[#702718] text-[#FFFFFF]"
                : "text-[#41464C] hover:text-[#1B3158]"
            }`}
          >
            Sell
          </button>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor={`trade-${token}`} className="label mb-0">
              {mode === "buy" ? "You pay (ETH)" : `You sell (${symbol})`}
            </label>
            {mode === "buy"
              ? ethBalance && (
                  <span className="text-xs tabular-nums text-[#41464C]">
                    Bal {formatEth(ethBalance.value)} ETH
                  </span>
                )
              : tokenBalance !== undefined && (
                  <span className="text-xs tabular-nums text-[#41464C]">
                    Bal {formatTokens(tokenBalance)}
                  </span>
                )}
          </div>
          <div className="rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] px-3.5 py-2.5 transition-colors focus-within:border-[#664C88] focus-within:ring-1 focus-within:ring-[#664C88]/40">
            <input
              id={`trade-${token}`}
              className="w-full bg-transparent text-lg tabular-nums text-[#1B3158] placeholder-[#41464C] outline-none"
              placeholder="0.0"
              inputMode="decimal"
              value={amountIn}
              onChange={(e) => setAmountIn(e.target.value)}
            />
          </div>

          {/* quick-fill chips */}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {mode === "buy" ? (
              <>
                {["0.1", "0.5", "1"].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmountIn(v)}
                    className="rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-2.5 py-1 text-xs tabular-nums text-[#41464C] transition-colors hover:border-[#664C88]/40 hover:text-[#4F3A6B]"
                  >
                    {v}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={fillBuyMax}
                  disabled={!ethBalance}
                  className="rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-2.5 py-1 text-xs tabular-nums text-[#41464C] transition-colors hover:border-[#664C88]/40 hover:text-[#4F3A6B] disabled:opacity-50"
                >
                  Max
                </button>
              </>
            ) : (
              <>
                {[
                  ["25%", 2500n],
                  ["50%", 5000n],
                  ["75%", 7500n],
                  ["Max", 10000n],
                ].map(([label, bps]) => (
                  <button
                    key={label as string}
                    type="button"
                    onClick={() => fillSellFraction(bps as bigint)}
                    disabled={tokenBalance === undefined}
                    className="rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-2.5 py-1 text-xs tabular-nums text-[#41464C] transition-colors hover:border-[#664C88]/40 hover:text-[#4F3A6B] disabled:opacity-50"
                  >
                    {label as string}
                  </button>
                ))}
              </>
            )}
          </div>

          {amountIn.trim() !== "" && amount === undefined && (
            <p className="mt-1.5 text-xs text-notable">Enter a valid amount.</p>
          )}
          {exceedsBalance && (
            <p className="mt-1.5 text-xs text-notable">Amount exceeds your balance.</p>
          )}
        </div>

        {/* quote */}
        <dl className="mt-4 space-y-1.5 rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] p-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-[#41464C]">You receive ≈</dt>
            <dd className="tabular-nums text-[#1B3158]">
              {!hasAmount || exceedsBalance
                ? "-"
                : quoting
                  ? "…"
                  : mode === "buy"
                    ? `${formatTokens(amountOut)} ${symbol}`
                    : `${formatEth(netOut)} ETH`}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-[#41464C]">Max slippage</dt>
            <dd className="flex gap-1">
              {SLIPPAGE_OPTIONS.map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => setSlippageBps(o.bps)}
                  className={`rounded border px-1.5 py-0.5 text-[11px] tabular-nums transition-colors ${
                    slippageBps === o.bps
                      ? "border-[#664C88]/30 bg-[#664C88]/10 text-[#4F3A6B]"
                      : "border-transparent text-[#41464C] hover:text-[#41464C]"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[#41464C]">Min received</dt>
            <dd className="tabular-nums text-[#41464C]">
              {!hasAmount || exceedsBalance || amountOut === 0n
                ? "-"
                : mode === "buy"
                  ? `${formatTokens(minOut)} ${symbol}`
                  : `${formatEth(netMinOut)} ETH`}
            </dd>
          </div>
        </dl>

        {sellFeeApplies && (
          <p className="mt-2 text-[11px] text-[#41464C]">
            Terminal fee: {bpsToPercent(SELL_FEE_BPS)} of the ETH you receive. {SITE_NAME}
            launches are exempt.
          </p>
        )}

        {buyFeeApplies && (
          <p className="mt-2 text-[11px] text-[#41464C]">
            {venueLabel} fee: {bpsToPercent(buyFee)} of the ETH you spend. The
            quote above is what the rest buys.
          </p>
        )}

        {noQuote && (
          <p className="mt-2 text-xs text-[#4F3A6B]/80">
            Couldn&apos;t fetch a live quote. Try a different amount or trade on {venueLabel}.
          </p>
        )}

        {isPoor && capLeft !== undefined && (
          <p className={`mt-2 text-xs ${capBlocked || capLeft === 0n ? "text-notable" : "text-[#41464C]"}`}>
            {capLeft === 0n
              ? `Wallet cap reached. ${poorTier === 1 ? "POOR tier holds up to 2.5% of supply" : "standard tier holds up to 1% of supply"}. Sell first to buy more.`
              : capBlocked
                ? `Over your wallet cap, ${formatTokens(capLeft)} $${symbol} of headroom left (${poorTier === 1 ? "2.5%" : "1%"} of supply).`
                : `Give to the Poor Mode: ${formatTokens(capLeft)} $${symbol} of headroom under your ${poorTier === 1 ? "2.5%" : "1%"} wallet cap.`}
          </p>
        )}

        {/* CTA */}
        {mode === "buy" ? (
          <button
            type="button"
            className="btn-primary mt-4 w-full font-bold"
            disabled={!hasAmount || quoting || minOut === 0n || exceedsBalance || capBlocked || buyTx.busy}
            onClick={onBuy}
          >
            {buyTx.isPending
              ? "Confirm in wallet…"
              : buyTx.isConfirming
                ? "Buying…"
                : `Buy $${symbol}`}
          </button>
        ) : needsApproval ? (
          <button
            type="button"
            className="btn-danger mt-4 w-full"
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
            className="btn-danger mt-4 w-full"
            disabled={!hasAmount || quoting || minOut === 0n || exceedsBalance || sellTx.busy}
            onClick={onSell}
          >
            {sellTx.isPending
              ? "Confirm in wallet…"
              : sellTx.isConfirming
                ? "Selling…"
                : `Sell $${symbol}`}
          </button>
        )}

        {mode === "buy" ? (
          <TxStatus tx={buyTx} chainId={chainId} successLabel="Buy confirmed!" />
        ) : (
          <>
            <TxStatus
              tx={approveTx}
              chainId={chainId}
              successLabel="Approval confirmed, you can sell now."
            />
            <TxStatus tx={sellTx} chainId={chainId} successLabel="Sell confirmed!" />
          </>
        )}

        {(isPoor || onCurve) && (
          <p className="mt-3 text-[11px] text-[#41464C]">
            {isPoor
              ? poorTier === 1
                ? "Give to the Poor Mode. You're POOR tier: 2.5% wallet cap + holder fees at 9x weight."
                : "Give to the Poor Mode. Standard tier: 1% wallet cap, holder fees at 1x weight (POOR wallets earn 9x)."
              : "Bonding curve. Every buy walks the price up until it fills, then migrates."}
          </p>
        )}
      </ConnectGate>
    </div>
  );
}
