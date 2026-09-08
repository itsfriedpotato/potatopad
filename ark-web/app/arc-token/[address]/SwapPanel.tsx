"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {encodeFunctionData, formatUnits, parseUnits, type Address} from "viem";

import {
  encodeExactInputSingle,
  ensureArc,
  erc20Abi,
  gasParams,
  GAS_BUFFER_USDC6,
  impactBps,
  maxSpendable,
  minOut,
  poolAbi,
  publicClient,
  quoteExactInput,
  SLIPPAGE_BPS,
  SWAP_ROUTER,
  USDC,
  waitForAllowance,
  walletClient,
  walletPublicClient,
} from "@/lib/swap";
import {readableError, showAdaptive, showHeld} from "@/lib/swapText";
import {useWallet} from "@/lib/wallet";
import {
  AmountField,
  Chip,
  FOCUS,
  PCT_PRESETS,
  SideToggle,
  USD_PRESETS,
  type Side,
} from "@/components/SwapControls";

/* ------------------------------------------------------------------------- *
 * A swap against any Arc token's USDC pool.
 *
 * Same shape as app/token/[address]/TradePanel.tsx and deliberately NOT the
 * same component. The two make opposing claims - that page's token was launched
 * by this Portal and this one's was not - and the tax handling differs in kind
 * rather than in degree: an Argus launch declares its taxes, and a token found by
 * the chain index declares nothing. Only the controls are shared, and they
 * carry no claims at all. See components/SwapControls.tsx.
 *
 * WHAT THIS PANEL DOES NOT KNOW, and says so: whether this token taxes its own
 * transfers. Most Arc tokens do not, some do, and nothing here has checked. An
 * unknown tax is stated as unknown and never rendered as 0%.
 * ------------------------------------------------------------------------- */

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
  /// Shared with every other panel on the site rather than held here. The
  /// wallet's approval was always global; only this component's knowledge of it
  /// was not.
  const {chosen, account, busy: walletBusy, connect: connectWallet, changeWallet} = useWallet();

  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  /// Three states, not two. `undefined` is "not read yet" - what the server
  /// render and the first client frame are actually in - and `null` is "the
  /// read failed". Collapsing them makes the panel announce a failure in the
  /// server HTML of every working page, before it has tried.
  const [state, setState] = useState<PoolState | null | undefined>(undefined);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  /// The completed trade, said in words. Without it the only evidence of
  /// success was the amount field emptying, which is indistinguishable from the
  /// form resetting itself.
  const [done, setDone] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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

  /// A network switch invalidates the pool state and the balance, both of which
  /// belong to this panel. Accounts are the wallet context's job.
  useEffect(() => {
    const eth = chosen?.provider;
    if (!eth?.on) return;
    const onChain = () => {
      setBalance(null);
      void loadPool();
      if (account) void loadBalance(account);
    };
    eth.on("chainChanged", onChain);
    return () => (eth.removeListener ?? eth.off)?.call(eth, "chainChanged", onChain);
  }, [chosen, account, loadPool, loadBalance]);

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
    // The POOL's own figures, on both sides, because no tax is known here. If
    // this token taxes its transfers the buyer receives less than `amountOut`
    // and the seller pays a surcharge on top - which the panel says in words
    // rather than guessing at a number.
    return {
      received: amountOut,
      minReceived: minOut(amountOut),
      grossMinOut: minOut(amountOut),
      impact: impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee),
    };
  }, [state, amountIn, buying, fee]);

  const spendable = balance === null ? null : buying ? maxSpendable(balance) : balance;
  const overBalance = spendable !== null && amountIn > spendable;
  const outDecimals = buying ? decimals : 6;
  const outSymbol = buying ? symbol : "USDC";

  /// Every route that changes the amount goes through here, so the previous
  /// trade's confirmation can never survive into the next one.
  const setAmountFresh = useCallback((next: string) => {
    setAmount(next);
    setError(null);
    setDone(null);
  }, []);

  const applyPct = useCallback(
    (p: number) => {
      if (spendable === null) return;
      const v = p === 100 ? spendable : (spendable * BigInt(p)) / 100n;
      setAmountFresh(formatUnits(v, inDecimals));
    },
    [spendable, inDecimals, setAmountFresh]
  );

  /// Wrapped so the context's throw becomes this panel's error line. The
  /// context deliberately carries no copy of its own; "No wallet found. Install
  /// a browser wallet to trade." comes up from `walletClient()` and is exactly
  /// the sentence that belongs here.
  const connect = useCallback(async () => {
    setError(null);
    try {
      await connectWallet();
    } catch (e) {
      setError(readableError(e));
    }
  }, [connectWallet]);

  const trade = useCallback(async () => {
    if (!account || !quote || amountIn <= 0n) return;
    setError(null);
    setTxHash(null);
    setDone(null);
    try {
      // The CHOSEN provider, not window.ethereum. See lib/providers.ts: one
      // global shared by every extension means signing through whichever one
      // won the load race.
      const wc = walletClient(chosen?.provider);
      // Arc or nothing, FIRST, before any read and long before anything is
      // signed. A wallet on another network answers contract calls against
      // addresses that hold no code - an eth_call to an empty address returns
      // "0x" - and the same mistake one step later broadcasts the swap there.
      await ensureArc(wc);
      const pc = publicClient();
      /*
       * WHO WE ASK ABOUT THE USER'S OWN TRANSACTION.
       *
       * Not `pc`. This panel used to wait on our proxy with no timeout at all,
       * so a single upstream that lagged or answered `null` once for a receipt
       * that existed left the wait polling forever. The panel sat on
       * "Approving" while the wallet had long since shown Approved, AND THE
       * SWAP THAT FOLLOWS NEVER FIRED. The wallet broadcast the transaction, so
       * it is the one witness guaranteed to have it.
       */
      const receiptOn = walletPublicClient(chosen?.provider) ?? pc;
      const tokenIn = buying ? USDC : token;
      const receivedText = `${showAdaptive(quote.received, outDecimals)} ${outSymbol}`;

      /*
       * Balance against a FRESH read, before a prompt the user cannot possibly
       * satisfy. The button is disabled on `overBalance`, which is computed
       * from state that is `null` whenever the balance read failed or had not
       * finished - null is not "enough", but that is how it behaved.
       *
       * FAILS OPEN. A read that throws is an endpoint problem, not an answer,
       * and on Arc `eth_call` is metered separately and has been observed
       * refused chain-wide (see lib/rpc.ts). Blocking a legitimate trade on
       * that would be a worse bug than the one this fixes.
       */
      try {
        const held = await pc.readContract({
          address: tokenIn,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [account],
        });
        setBalance(held);
        const needed = buying ? amountIn + GAS_BUFFER_USDC6 : amountIn;
        if (held < needed) {
          const sym = buying ? "USDC" : symbol;
          setError(
            held === 0n
              ? `This account holds no ${sym} on Arc. If your funds are on another chain they need bridging to Arc first.`
              : `This account holds ${showHeld(held, inDecimals)} ${sym} on Arc, and this trade needs ${showAdaptive(needed, inDecimals)}${buying ? " including the gas held back" : ""}.`
          );
          return;
        }
      } catch {
        // Unknown, not "enough" and not "empty". Carry on and let the chain be
        // the judge.
      }

      const allowance = await pc.readContract({
        address: tokenIn,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, SWAP_ROUTER],
      });

      if (allowance < amountIn) {
        setBusy("Approve in wallet");
        // Computed through OUR client so the wallet has one less question to
        // fail on; see gasParams. Gas LIMIT only, never a fee field.
        const approveData = encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [SWAP_ROUTER, amountIn],
        });
        const approveGas = await gasParams(pc, {account, to: tokenIn, data: approveData});
        // Exact amount, not the unlimited approval that is conventional here.
        // A router later found to be broken can then only ever move what this
        // one trade needed.
        const approveHash = await wc.writeContract({
          account,
          ...approveGas,
          address: tokenIn,
          abi: erc20Abi,
          functionName: "approve",
          args: [SWAP_ROUTER, amountIn],
        });
        setTxHash(approveHash);

        setBusy("Confirming approval");
        /*
         * The ALLOWANCE, not the receipt. The allowance IS the condition the
         * next step needs, so asking for it directly cannot report success
         * before the approval is usable and cannot report failure once it is.
         *
         * Two witnesses asked the same question, whichever answers first: the
         * wallet, which broadcast it, and our proxy, which is pinned to Arc by
         * construction. Each returns false only at its deadline, so the race
         * can only ever be won by a `true`.
         */
        const race = new AbortController();
        const confirmed = await Promise.race([
          // The spender is now stated rather than assumed inside the helper.
          // This route is Uniswap v3 only - it prices an arbitrary Arc token
          // through its v3 pool - so it is always SwapRouter02 here.
          waitForAllowance(receiptOn, tokenIn, account, SWAP_ROUTER, amountIn, {
            timeoutMs: 60_000,
            signal: race.signal,
          }),
          waitForAllowance(pc, tokenIn, account, SWAP_ROUTER, amountIn, {
            timeoutMs: 60_000,
            signal: race.signal,
          }),
        ]);
        // The loser stops at its next tick instead of polling out its own
        // deadline against a metered method.
        race.abort();
        if (!confirmed) {
          setError(
            "The approval has not landed yet. Press trade again in a moment - if it did land, your wallet will not ask a second time."
          );
          return;
        }
      }

      setBusy("Confirm in wallet");
      const swapData = encodeExactInputSingle({
        tokenIn,
        tokenOut: buying ? token : USDC,
        fee,
        recipient: account,
        amountIn,
        amountOutMinimum: quote.grossMinOut,
      });
      const swapGas = await gasParams(pc, {account, to: SWAP_ROUTER, data: swapData});
      const hash = await wc.sendTransaction({
        account,
        ...swapGas,
        to: SWAP_ROUTER,
        data: swapData,
        // ZERO, always. The router's WETH9() points at a 53-byte stub that
        // reverts on every call, so every value-bearing path on this chain is
        // dead. Same reason refundETH and unwrapWETH9 are never called even
        // though both are present in the deployed bytecode.
        value: 0n,
      });
      setTxHash(hash);
      setBusy("Confirming");

      // Timed, and on the wallet. A wait with no timeout is the bug above.
      const receipt = await receiptOn
        .waitForTransactionReceipt({hash, timeout: 90_000})
        .catch(() => null);

      if (receipt && receipt.status === "reverted") {
        setError(
          "The swap reverted on chain and nothing moved. The price most likely crossed your floor, or this token taxes its own transfers."
        );
        return;
      }

      setAmount("");
      setDone(
        receipt
          ? `Traded. You received about ${receivedText}.`
          : "Sent. We could not confirm it from here, so check the transaction below."
      );
      await Promise.all([loadPool(), loadBalance(account)]);
    } catch (e) {
      // A cancelled prompt returns null and leaves nothing behind. Declining to
      // trade is a decision, not a fault.
      const msg = readableError(e);
      if (msg) setError(msg);
    } finally {
      setBusy(null);
    }
  }, [
    account,
    chosen,
    quote,
    amountIn,
    buying,
    token,
    symbol,
    fee,
    inDecimals,
    outDecimals,
    outSymbol,
    loadPool,
    loadBalance,
  ]);

  return (
    <div className="overflow-hidden rounded-card border border-line bg-card">
      <div className="flex items-baseline justify-between gap-3 px-6 pt-6">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">
          {(fee / 10_000).toFixed(2)}% pool fee
        </span>
      </div>

      <div className="mt-4 px-6">
        <SideToggle
          side={side}
          onChange={(s) => {
            if (s === side) return;
            setSide(s);
            setAmountFresh("");
            inputRef.current?.focus();
          }}
        />
      </div>

      <div className="px-6 pb-1 pt-7 text-center sm:pt-8">
        <AmountField
          amount={amount}
          onChange={setAmountFresh}
          side={side}
          symbol={symbol}
          inputRef={inputRef}
        />

        <div className="mt-3 flex min-h-[22px] items-center justify-center">
          {quote ? (
            <p className="text-[14px] tabular-nums text-muted">
              &asymp; {showAdaptive(quote.received, outDecimals)}{" "}
              <span className="text-bone">{outSymbol}</span>
            </p>
          ) : (
            <p className="text-[13px] text-muted">
              {state === undefined
                ? "Reading the pool..."
                : state === null
                  ? "Could not read the pool"
                  : "Enter an amount"}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 px-6">
        {buying
          ? USD_PRESETS.map((v) => (
              <Chip key={v} onClick={() => setAmountFresh(String(v))} label={`$${v}`} />
            ))
          : PCT_PRESETS.map((p) => (
              <Chip
                key={p}
                onClick={() => applyPct(p)}
                disabled={spendable === null}
                label={p === 100 ? "All" : `${p}%`}
              />
            ))}
      </div>

      {buying && spendable !== null && (
        <div className="mt-2 grid grid-cols-3 gap-2 px-6">
          {PCT_PRESETS.map((p) => (
            <Chip key={p} onClick={() => applyPct(p)} label={p === 100 ? "Max" : `${p}%`} subtle />
          ))}
        </div>
      )}

      <div className="mt-4 px-6 pb-6">
        {account && (
          <p className="mb-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-muted">
            {chosen ? <span>{chosen.name}</span> : null}
            {chosen ? <span aria-hidden>&middot;</span> : null}
            <span className="tabular-nums">
              {account.slice(0, 6)}...{account.slice(-4)}
            </span>
            <span aria-hidden>&middot;</span>
            <button
              type="button"
              onClick={() => void changeWallet()}
              className={`text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
            >
              Change
            </button>
          </p>
        )}

        {spendable !== null && (
          <p className="text-center text-[11px] tabular-nums text-muted">
            {/* `showHeld`, not `showAdaptive`: this line states somebody's money
                and must only ever understate it. See lib/swapText.ts. */}
            Balance {showHeld(spendable, inDecimals)} {buying ? "USDC" : symbol}
            {/* "on Arc", always. A wallet holding USDC on four other chains
                reads this line as a contradiction otherwise. */}
            <span className="text-muted"> on Arc</span>
            {buying && spendable > 0n ? (
              // Stated because it is surprising and specific to this chain:
              // USDC is what gas is paid in, so "max" cannot mean the whole
              // balance or the swap cannot pay for itself.
              <span className="text-muted">
                {" "}
                &middot; {formatUnits(GAS_BUFFER_USDC6, 6)} held for gas
              </span>
            ) : null}
          </p>
        )}

        {account && spendable !== null && spendable === 0n && (
          <p className="mt-3 text-center text-[12px] leading-relaxed text-muted">
            This account holds no {buying ? "USDC" : symbol} on Arc. If your funds are on another
            chain, they need bridging to Arc first.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 text-center text-[12px] leading-relaxed text-loss">
            {error}
          </p>
        )}

        {done && (
          <p
            role="status"
            className="mt-3 flex items-center justify-center gap-2 text-center text-[13px] leading-relaxed text-bone"
          >
            <span aria-hidden className="text-[14px] leading-none text-gold">
              &#10003;
            </span>
            {done}
          </p>
        )}

        {account ? (
          <button
            type="button"
            onClick={trade}
            disabled={!quote || busy !== null || overBalance}
            className={`mt-3 w-full rounded-[6px] bg-gold py-3.5 text-[15px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
          >
            {busy ?? (overBalance ? "Not enough balance" : `${buying ? "Buy" : "Sell"} ${symbol}`)}
          </button>
        ) : (
          <button
            type="button"
            onClick={connect}
            disabled={walletBusy}
            className={`mt-3 w-full rounded-[6px] border border-gold-lo py-3.5 text-[15px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
          >
            Connect wallet to trade
          </button>
        )}

        {txHash && (
          <a
            href={`https://arc-scan.org/tx/${txHash}`}
            target="_blank"
            rel="noreferrer noopener"
            className={`mt-3 block text-center text-[12px] text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
          >
            View transaction
          </a>
        )}

        {/* ALWAYS VISIBLE, never behind the disclosure. This site has no
            standing footer disclaimer to fall back on, and on a page about a
            token nobody here has checked, the sentence saying so is the most
            load-bearing one on the panel. */}
        <p className="mt-4 text-center text-[10px] leading-relaxed text-muted">
          Transactions are submitted through your wallet and may be irreversible. Argus did not
          launch this token and has not reviewed it.
        </p>
      </div>

      {quote && (
        <div className="border-t border-line px-6 py-3">
          <p className="text-[11px] leading-relaxed tabular-nums text-muted">
            Price impact {(quote.impact / 100).toFixed(2)}% &middot; at least{" "}
            {showAdaptive(quote.minReceived, outDecimals)} {outSymbol} or it reverts
            {/* The one caveat a reader cannot infer from the figures and would
                be surprised by only after the fact. Nothing here has checked
                whether this token taxes its transfers, and an unknown tax must
                never be rendered as 0%. */}
            {" · any transfer tax this token charges is not included"}
          </p>
        </div>
      )}

      <details className="group border-t border-line px-6 py-3">
        <summary
          className={`cursor-pointer list-none text-[11px] uppercase tracking-[0.09em] text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
        >
          How this trade is priced
          <span aria-hidden className="ml-1 inline-block group-open:hidden">
            +
          </span>
          <span aria-hidden className="ml-1 hidden group-open:inline-block">
            &minus;
          </span>
        </summary>
        <div className="mt-3 space-y-2 text-[11px] leading-relaxed text-muted">
          <p>
            {/* Arc has no Quoter deployed, so this is computed from pool state
                assuming the trade stays inside the current tick range. */}
            Quoted from pool state, not a quoter, and the floor allows{" "}
            {Number(SLIPPAGE_BPS) / 100}% of slippage. A trade large enough to cross a tick
            boundary fills below the figure above.
          </p>
          <p>
            If this token taxes its own transfers, a buy delivers less than the figure above and a
            sell charges extra tokens on top of the sale. Argus has not checked, and quotes the
            pool rather than guessing.
          </p>
        </div>
      </details>
    </div>
  );
}
