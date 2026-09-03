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

/* ------------------------------------------------------------------------- *
 * A real swap against an Argus launch's own pool.
 *
 * This replaced a panel that multiplied the amount by a hardcoded price and
 * printed the result as "You receive (est.)". Everything below is quoted from
 * live pool state, the same way app/arc-token/[address]/SwapPanel.tsx does it.
 *
 * WHAT IS NOT COPIED FROM THAT PANEL, and must not be: an Ark token taxes its
 * own transfers, and the tax lands in a DIFFERENT PLACE on each side. Rendering
 * the pool's raw quote on both sides, or subtracting the tax from the input on
 * both sides the way the old panel did, is wrong in opposite directions. See
 * the two blocks below; each cites the contract.
 * ------------------------------------------------------------------------- */

type Side = "buy" | "sell";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

const BPS = 10_000n;

/// Slippage floor on every swap. Not optional and not a preference: the quote is
/// computed from pool state assuming constant liquidity, so a trade crossing a
/// tick boundary fills WORSE than quoted, and anyone trading between the quote
/// and the mined block moves it further. A swap sent with a zero floor is
/// exactly the shape a sandwich bot looks for.
const SLIPPAGE_BPS = 100n; // 1%

type PoolState = {sqrtPriceX96: bigint; liquidity: bigint; usdcIsToken0: boolean};

export function TradePanel({
  symbol,
  token,
  pool,
  fee,
  decimals,
  buyTaxBps,
  sellTaxBps,
  graduated,
}: {
  symbol: string;
  token: Address;
  pool: Address;
  /// The pool's own fee tier, read from fee() on the server. Feeds both the
  /// quote and the router calldata, so a wrong value here is a failed swap
  /// rather than a bad number.
  fee: number;
  decimals: number;
  /// Both taxes as of the server read. Re-read after a trade would be nicer;
  /// they can only ever go DOWN (reduceTaxes is down-only and taxExpiry can
  /// never be re-armed), so a stale value can only overstate what is charged.
  buyTaxBps: number;
  sellTaxBps: number;
  /// False before ArkPortal calls graduate(), during which every transfer
  /// touching the pool reverts. Quoting a trade that cannot be mined is worse
  /// than showing nothing.
  graduated: boolean;
}) {
  /// The account is not this panel's to own. It comes from the shared context
  /// mounted in app/layout.tsx, which asked `eth_accounts` once on load, so a
  /// visitor who authorised this origin on any other route arrives here already
  /// connected instead of being asked a second time for permission the
  /// extension has already granted. The button below still exists and still
  /// prompts; it just writes into state every other panel is reading.
  const {chosen, account, connect: connectWallet} = useWallet();

  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  /// Three states, not two. `undefined` is "not read yet", which is what the
  /// server render and the first client frame are actually in; `null` is "the
  /// read failed". Collapsing them makes the panel announce "could not read the
  /// pool" in the server HTML of every working page, before it has tried.
  const [state, setState] = useState<PoolState | null | undefined>(undefined);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const buying = side === "buy";
  const inDecimals = buying ? 6 : decimals;

  /// Read live and re-read after a trade, never taken from the server render:
  /// a quote off a stale price is worse than no quote, because it looks exactly
  /// like a good one.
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
        // address space, so roughly one launch in five sorts below it and the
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

    // The pool's output, before the token has had its say. THIS is what goes in
    // the router calldata: SwapRouter02 checks amountOutMinimum against what the
    // POOL reported sending, and the token's skim happens inside that same
    // transfer, after the pool has counted it.
    const grossMinOut = (amountOut * (BPS - SLIPPAGE_BPS)) / BPS;

    if (buying) {
      // BUY. The pool transfers out and ArkTaxToken._update skims buyTaxBps on
      // the way (`from == mainPool`), so the wallet receives less than the pool
      // sent. Showing the pool's figure here would overstate the fill by the
      // whole buy tax.
      const tax = BigInt(buyTaxBps);
      const net = (amountOut * (BPS - tax)) / BPS;
      return {
        received: net,
        minReceived: (grossMinOut * (BPS - tax)) / BPS,
        grossMinOut,
        impact: impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee),
      };
    }

    // SELL. The opposite shape, and the reason these are not one branch: the
    // pool MUST receive the full amount or v3's own balance check reverts the
    // swap, so ArkTaxToken takes the sell tax as a SURCHARGE out of whatever the
    // seller still holds afterwards, clamped to that remainder. The USDC coming
    // back is therefore NOT reduced, and multiplying it by (1 - sellTax) - which
    // is what the panel this replaced did - understates the fill.
    return {
      received: amountOut,
      minReceived: grossMinOut,
      grossMinOut,
      impact: impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee),
    };
  }, [state, amountIn, buying, fee, buyTaxBps]);

  /// Tokens the surcharge will take on top of the sale, as the contract
  /// computes it: `value * sellTaxBps / BPS`, clamped to the balance left after
  /// the pool has been paid. A sale of the entire balance therefore pays none,
  /// which is a property of the contract and not a rounding artefact.
  const sellSurcharge = useMemo(() => {
    if (buying || amountIn <= 0n || balance === null) return null;
    const wanted = (amountIn * BigInt(sellTaxBps)) / BPS;
    const remaining = balance > amountIn ? balance - amountIn : 0n;
    return wanted > remaining ? remaining : wanted;
  }, [buying, amountIn, balance, sellTaxBps]);

  /// A thin wrapper rather than handing `connectWallet` straight to onClick:
  /// the context throws and owns no message, and this panel's errors belong on
  /// this panel's error line, which is also where "No wallet found" has to land
  /// for a visitor with no extension at all.
  const connect = useCallback(async () => {
    setError(null);
    try {
      await connectWallet();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    }
  }, [connectWallet]);

  const trade = useCallback(async () => {
    if (!account || !quote || amountIn <= 0n || !graduated) return;
    setError(null);
    setTxHash(null);
    try {
      // The CHOSEN provider, not window.ethereum. With two extensions
      // installed that global is whichever won the load race, so signing
      // through it can open a wallet the user never picked. See lib/providers.ts.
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
        // Exact amount, not the unlimited approval that is conventional here. A
        // router later found to be broken can then only ever move what this one
        // trade needed.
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
          // The GROSS floor, deliberately. The router compares this against what
          // the pool reported sending, which on a buy is before the token's
          // skim. Passing the net figure here would loosen the floor by the tax
          // and let a sandwich take that much extra.
          amountOutMinimum: quote.grossMinOut,
        }),
        // ZERO, always. SwapRouter02's WETH9() points at a stub that reverts on
        // every call, so every value-bearing path on this chain is dead.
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
  }, [account, quote, amountIn, buying, token, fee, graduated, loadPool, loadBalance]);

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

      {!graduated && (
        <p className="mt-4 rounded-[6px] border border-line bg-nav px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          Trading is not open yet. The token reverts every transfer touching its pool until the
          Portal graduates it, so a swap sent now would fail.
        </p>
      )}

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
            // Filtered rather than type="number": a number input lets a scroll
            // wheel silently change an amount, which is unforgivable here.
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"))}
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
        // Stated because it is surprising and specific to this chain: USDC is
        // what gas is paid in, so "max" cannot mean the whole balance or the
        // swap cannot pay for itself.
        <p className="mt-1 text-[10px] leading-relaxed text-muted/60">
          Max leaves {formatUnits(GAS_BUFFER_USDC6, 6)} USDC for gas. On Arc, gas is paid in USDC.
        </p>
      )}

      <div className="mt-4 border-t border-line pt-4">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">You receive</span>
        <p className="mt-1.5 text-[20px] leading-none tabular-nums text-bone">
          {quote ? `${show(quote.received, outDecimals)} ${outSymbol}` : "-"}
        </p>
        {quote ? (
          <div className="mt-2 space-y-2 text-[11px] leading-relaxed text-muted">
            <p>
              Price impact {(quote.impact / 100).toFixed(2)}%. Minimum received{" "}
              {show(quote.minReceived, outDecimals)} {outSymbol} after{" "}
              {Number(SLIPPAGE_BPS) / 100}% slippage.
              <br />
              {/* The caveat sits beside the number rather than in a tooltip. Arc
                  has no Quoter deployed, so this is computed from pool state
                  assuming the trade stays inside the current tick range. */}
              Quoted from pool state, not a quoter. A large trade can fill below this.
            </p>

            {buying && buyTaxBps > 0 && (
              <p>
                Both figures are after the {(buyTaxBps / 100).toFixed(buyTaxBps % 100 === 0 ? 0 : 2)}%
                buy tax, which the token takes out of what the pool sends you.
              </p>
            )}

            {!buying && sellTaxBps > 0 && (
              // Spelled out because it is genuinely unusual and a reader who
              // assumes the usual shape will be surprised twice: the USDC is not
              // reduced, and the charge arrives as a second debit in tokens.
              <p>
                The {(sellTaxBps / 100).toFixed(sellTaxBps % 100 === 0 ? 0 : 2)}% sell tax does not
                come out of this USDC. The pool has to receive the full amount, so the tax is
                charged as {sellSurcharge === null ? "extra tokens" : `${show(sellSurcharge, decimals)} ${symbol}`}{" "}
                taken from what you have left afterwards, capped at that remainder. Selling your
                whole balance leaves no remainder and so pays none.
              </p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-muted">
            {state === undefined
              ? "Reading the pool..."
              : state === null
                ? "Could not read the pool."
                : "Enter an amount."}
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
          disabled={!quote || busy !== null || overBalance || !graduated}
          className={`mt-5 w-full rounded-[6px] bg-gold py-3 text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
        >
          {busy ??
            (!graduated
              ? "Trading not open"
              : overBalance
                ? "Not enough balance"
                : `${buying ? "Buy" : "Sell"} ${symbol}`)}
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

      {/* NOT the sibling panel's footer. That one ends "Argus did not launch
          this token and has not reviewed it", which is false on this page: the
          Portal did launch it. What stays true is that the trade is the
          reader's own and cannot be undone. */}
      <p className="mt-3 text-[10px] leading-relaxed text-muted/60">
        Transactions are submitted through your wallet and may be irreversible. Argus launched
        this token but does not control it and cannot reverse a trade.
      </p>
    </div>
  );
}
