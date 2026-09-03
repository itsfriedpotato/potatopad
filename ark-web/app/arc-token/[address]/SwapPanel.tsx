"use client";

import {useCallback, useEffect, useMemo, useState} from "react";
import {formatUnits, parseUnits, type Address} from "viem";

import {ensureArc, 
  encodeExactInputSingle,
  erc20Abi,
  GAS_BUFFER_USDC6,
  impactBps,
  maxSpendable,
  poolAbi,
  publicClient,
  quoteExactInput,
  SWAP_ROUTER,
  USDC,
  walletClient,
} from "@/lib/swap";
import {useWallet} from "@/lib/wallet";

type Side = "buy" | "sell";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// Slippage floor on every swap.
///
/// Not optional and not a preference. The quote below is computed from pool
/// state assuming constant liquidity, so a trade crossing a tick boundary fills
/// WORSE than quoted, and anyone trading between the quote and the mined block
/// moves it further. amountOutMinimum is the only thing between a user and an
/// arbitrarily bad fill, and a swap sent with zero there is precisely the shape
/// a sandwich bot exists to find.
const SLIPPAGE_BPS = 100n; // 1%

type PoolState = {sqrtPriceX96: bigint; liquidity: bigint; usdcIsToken0: boolean};

export function SwapPanel({
  symbol,
  token,
  pool,
  fee,
  decimals,
}: {
  symbol: string;
  token: Address;
  pool: Address;
  fee: number;
  decimals: number;
}) {
  /// Shared with every other panel on the site rather than held here. See the
  /// note in app/token/[address]/TradePanel.tsx: the wallet's approval was
  /// always global, and only this component's knowledge of it was not.
  const {chosen, account, connect: connectWallet} = useWallet();

  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  const [state, setState] = useState<PoolState | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const buying = side === "buy";
  const inDecimals = buying ? 6 : decimals;

  /// Pool state drives the quote, so it is read live and re-read after a trade
  /// rather than taken from the index, which is a periodic scan and can be hours
  /// stale. A quote off a stale price is worse than no quote, because it looks
  /// exactly like a good one.
  const loadPool = useCallback(async () => {
    try {
      const pc = publicClient();
      const [slot0, liquidity, token0] = await Promise.all([
        pc.readContract({address: pool, abi: poolAbi, functionName: "slot0"}),
        pc.readContract({address: pool, abi: poolAbi, functionName: "liquidity"}),
        pc.readContract({address: pool, abi: poolAbi, functionName: "token0"}),
      ]);
      setState({
        sqrtPriceX96: slot0[0],
        liquidity,
        // Read, never assumed. 0x3600 sits about a fifth of the way up the
        // address space, so roughly one token in five sorts below it and the
        // direction of the swap flips.
        usdcIsToken0: String(token0).toLowerCase() === USDC.toLowerCase(),
      });
    } catch {
      setState(null);
    }
  }, [pool]);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const loadBalance = useCallback(
    async (who: Address) => {
      try {
        const bal = await publicClient().readContract({
          address: buying ? USDC : token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [who],
        });
        setBalance(bal);
      } catch {
        setBalance(null);
      }
    },
    [buying, token]
  );

  useEffect(() => {
    if (account) void loadBalance(account);
  }, [account, loadBalance]);

  const amountIn = useMemo(() => {
    try {
      return amount.trim() ? parseUnits(amount.trim(), inDecimals) : 0n;
    } catch {
      return 0n;
    }
  }, [amount, inDecimals]);

  const quote = useMemo(() => {
    if (!state || amountIn <= 0n) return null;
    // Direction in the pool's own terms: buying spends USDC, so USDC is the
    // input, and zeroForOne is true only when USDC happens to be token0 here.
    const zeroForOne = buying ? state.usdcIsToken0 : !state.usdcIsToken0;
    const {amountOut} = quoteExactInput(amountIn, zeroForOne, state.sqrtPriceX96, state.liquidity, fee);
    return {
      amountOut,
      impact: impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee),
      minOut: (amountOut * (10_000n - SLIPPAGE_BPS)) / 10_000n,
    };
  }, [state, amountIn, buying, fee]);

  /// Wrapped so the context's throw becomes this panel's error line. The
  /// context deliberately carries no copy of its own; "No wallet found. Install
  /// a browser wallet to trade." comes up from `walletClient()` and is exactly
  /// the sentence that belongs here.
  const connect = useCallback(async () => {
    setError(null);
    try {
      await connectWallet();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    }
  }, [connectWallet]);

  const trade = useCallback(async () => {
    if (!account || !quote || amountIn <= 0n) return;
    setError(null);
    setTxHash(null);
    try {
      // The CHOSEN provider, not window.ethereum. See TradePanel and
      // lib/providers.ts: one global shared by every extension means signing
      // through whichever one won the load race.
      const wc = walletClient(chosen?.provider);
      // Arc or nothing. Signing this on whatever chain the wallet
      // happens to be on sends it to a different contract at the same
      // address, or to nothing at all.
      await ensureArc(wc);
      const pc = publicClient();
      const tokenIn = buying ? USDC : token;

      const allowance = await pc.readContract({
        address: tokenIn,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, SWAP_ROUTER],
      });

      if (allowance < amountIn) {
        setBusy("Approving");
        // Exact amount, not the unlimited approval that is conventional here.
        // A router later found to be broken can then only ever move what this
        // one trade needed.
        const approveHash = await wc.writeContract({
          account,
          address: tokenIn,
          abi: erc20Abi,
          functionName: "approve",
          args: [SWAP_ROUTER, amountIn],
        });
        await pc.waitForTransactionReceipt({hash: approveHash});
      }

      setBusy("Swapping");
      const hash = await wc.sendTransaction({
        account,
        to: SWAP_ROUTER,
        data: encodeExactInputSingle({
          tokenIn,
          tokenOut: buying ? token : USDC,
          fee,
          recipient: account,
          amountIn,
          amountOutMinimum: quote.minOut,
        }),
        // ZERO, always. The router's WETH9() points at a 53-byte stub that
        // reverts on every call, so every value-bearing path on this chain is
        // dead. Same reason refundETH and unwrapWETH9 are never called even
        // though both are present in the deployed bytecode.
        value: 0n,
      });
      setTxHash(hash);
      await pc.waitForTransactionReceipt({hash});
      setAmount("");
      await Promise.all([loadPool(), loadBalance(account)]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      setError(msg.split("\n")[0].slice(0, 160));
    } finally {
      setBusy(null);
    }
  }, [account, quote, amountIn, buying, token, fee, loadPool, loadBalance]);

  const spendable = balance === null ? null : buying ? maxSpendable(balance) : balance;
  const overBalance = spendable !== null && amountIn > spendable;
  const outDecimals = buying ? decimals : 6;
  const outSymbol = buying ? symbol : "USDC";

  const show = (v: bigint, d: number) =>
    Number(formatUnits(v, d)).toLocaleString("en-US", {maximumFractionDigits: 6});

  return (
    <div className="rounded-card border border-line bg-card p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">Uniswap v3</span>
      </div>

      <div role="group" aria-label="Trade side" className="mt-5 grid grid-cols-2 gap-1 rounded-[6px] bg-nav p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setSide(s);
              setAmount("");
              setError(null);
            }}
            aria-pressed={side === s}
            className={`rounded-[4px] py-2 text-[13px] font-medium capitalize transition-colors ${FOCUS} ${
              side === s ? "bg-gold text-gold-on" : "text-muted hover:text-bone"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <label className="mt-5 block">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">You pay</span>
        <div className="mt-2 flex items-center gap-2 rounded-[6px] border border-line bg-nav px-3 py-2.5">
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            inputMode="decimal"
            placeholder="0.00"
            className={`min-w-0 flex-1 bg-transparent text-[18px] tabular-nums text-bone outline-none placeholder:text-muted/50 ${FOCUS}`}
          />
          <span className="shrink-0 text-[13px] text-muted">{buying ? "USDC" : symbol}</span>
        </div>
      </label>

      {spendable !== null && (
        <div className="mt-1.5 flex items-baseline justify-between text-[11px] text-muted">
          <span>
            Balance {show(spendable, inDecimals)} {buying ? "USDC" : symbol}
          </span>
          <button
            type="button"
            onClick={() => setAmount(formatUnits(spendable, inDecimals))}
            className={`text-gold-lo transition-colors hover:text-gold-hi ${FOCUS}`}
          >
            Max
          </button>
        </div>
      )}

      {buying && spendable !== null && (
        // Stated, because it is surprising and it is specific to this chain:
        // USDC is what gas is paid in, so "max" cannot mean the whole balance
        // or the swap cannot pay for itself.
        <p className="mt-1 text-[10px] leading-relaxed text-muted/60">
          Max leaves {formatUnits(GAS_BUFFER_USDC6, 6)} USDC for gas. On Arc, gas is paid in USDC.
        </p>
      )}

      <div className="mt-4 border-t border-line pt-4">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">You receive</span>
        <p className="mt-1.5 text-[20px] leading-none tabular-nums text-bone">
          {quote ? `${show(quote.amountOut, outDecimals)} ${outSymbol}` : "-"}
        </p>
        {quote ? (
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Price impact {(quote.impact / 100).toFixed(2)}%. Minimum received{" "}
            {show(quote.minOut, outDecimals)} {outSymbol} after {Number(SLIPPAGE_BPS) / 100}% slippage.
            <br />
            {/* The caveat sits next to the number rather than in a tooltip. Arc
                has no Quoter deployed, so this is computed from pool state
                assuming the trade stays inside the current tick range. */}
            Quoted from pool state, not a quoter. A large trade can fill below this.
          </p>
        ) : (
          <p className="mt-2 text-[11px] text-muted">
            {state ? "Enter an amount." : "Could not read the pool."}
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
          onClick={trade}
          disabled={!quote || busy !== null || overBalance}
          className={`mt-5 w-full rounded-[6px] bg-gold py-3 text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
        >
          {busy ?? (overBalance ? "Not enough balance" : `${buying ? "Buy" : "Sell"} ${symbol}`)}
        </button>
      ) : (
        <button
          type="button"
          onClick={connect}
          className={`mt-5 w-full rounded-[6px] border border-gold-lo py-3 text-[14px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi ${FOCUS}`}
        >
          Connect wallet
        </button>
      )}

      <p className="mt-3 text-[10px] leading-relaxed text-muted/60">
        Transactions are submitted through your wallet and may be irreversible. Argus did not
        launch this token and has not reviewed it.
      </p>
    </div>
  );
}
