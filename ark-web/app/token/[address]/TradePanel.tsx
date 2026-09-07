"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {encodeFunctionData, formatUnits, parseUnits, type Address} from "viem";

import {
  afterBuyTax,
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
  sellSurcharge,
  SLIPPAGE_BPS,
  SWAP_ROUTER,
  USDC,
  waitForAllowance,
  walletClient,
  walletPublicClient,
} from "@/lib/swap";
import {readableError, showAdaptive, showHeld} from "@/lib/swapText";
import {useWallet} from "@/lib/wallet";
import {track, usdBucket} from "@/components/Analytics";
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
 * A real swap against an Argus launch's own pool.
 *
 * THE LAYOUT IS THE POINT, and it is what changed here. This was a form: two
 * labelled fields stacked with a paragraph under each, which is what a settings
 * screen looks like. A trade is ONE NUMBER, and on a phone it should be the
 * only thing on the screen. So the amount is set in 44-56px display type at the
 * centre, the sizes a person actually means are one tap away, and every
 * sentence that is not load-bearing has moved behind a disclosure.
 *
 * TWO THINGS DELIBERATELY NOT TAKEN from the panel this was modelled on:
 *
 *   - **Green.** This palette contains none, and in this system colour marks an
 *     exception. Buy and sell are told apart by position, label and the sliding
 *     indicator, never by hue.
 *   - **Confidence.** This sits on a LAUNCHPAD, so the risk runs the other way
 *     from a risk report: the panel must not imply the token is safe because we
 *     launched it. The footer says exactly that and stays.
 *
 * WHAT IS NOT COPIED FROM app/arc-token/[address]/SwapPanel.tsx, and must not
 * be: an Argus token taxes its own transfers, and the tax lands in a DIFFERENT
 * PLACE on each side. Rendering the pool's raw quote on both sides, or
 * subtracting the tax from the input on both sides, is wrong in opposite
 * directions. Both branches cite the contract, in lib/swap.ts.
 *
 * Sound and haptics are NOT here. lib/feedback does not exist in this app, and
 * audio on a launchpad swap is a product decision nobody has made.
 * ------------------------------------------------------------------------- */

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
  /// Both taxes as of the server read. Re-reading after a trade would be nicer;
  /// they can only ever go DOWN (reduceTaxes is down-only and taxExpiry can
  /// never be re-armed), so a stale value can only overstate what is charged.
  buyTaxBps: number;
  sellTaxBps: number;
  /// False before ArgusPortal calls graduate(), during which every transfer
  /// touching the pool reverts. Quoting a trade that cannot be mined is worse
  /// than showing nothing.
  graduated: boolean;
}) {
  /// The account is not this panel's to own. It comes from the shared context
  /// mounted in app/layout.tsx, which asked `eth_accounts` once on load, so a
  /// visitor who authorised this origin on any other route arrives here already
  /// connected instead of being asked a second time for permission the
  /// extension has already granted.
  const {chosen, account, busy: walletBusy, connect: connectWallet, changeWallet} = useWallet();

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
  /// The completed trade, held so the panel can SAY it worked. Before this the
  /// only evidence of success was the amount field clearing and a link
  /// appearing, which is indistinguishable from the form resetting itself. This
  /// is the one control on the page that moves money, and it has to end with an
  /// unambiguous statement that it happened.
  const [done, setDone] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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

  /// Re-read this token's figures when the CHAIN changes. Accounts are the
  /// wallet context's job - it owns the connection and every consumer follows
  /// it - but a network switch invalidates the pool state and the balance, and
  /// both of those belong to this panel.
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

    // The pool's output, before the token has had its say. THIS is what goes in
    // the router calldata: SwapRouter02 checks amountOutMinimum against what the
    // POOL reported sending, and the token's skim happens inside that same
    // transfer, after the pool has counted it.
    const grossMinOut = minOut(amountOut);
    const impact = impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee);

    if (buying) {
      // BUY. The pool transfers out and ArgusTaxToken._update skims buyTaxBps on
      // the way (`from == mainPool`), so the wallet receives less than the pool
      // sent. Showing the pool's figure here overstates the fill by the tax.
      return {
        received: afterBuyTax(amountOut, buyTaxBps),
        minReceived: afterBuyTax(grossMinOut, buyTaxBps),
        grossMinOut,
        impact,
      };
    }

    // SELL. The opposite shape, and the reason these are not one branch: the
    // pool MUST receive the full amount or v3's own balance check reverts the
    // swap, so the token takes the sell tax as a SURCHARGE out of whatever the
    // seller still holds afterwards. The USDC coming back is NOT reduced.
    return {received: amountOut, minReceived: grossMinOut, grossMinOut, impact};
  }, [state, amountIn, buying, fee, buyTaxBps]);

  /// Tokens the surcharge will take on top of the sale, clamped by the contract
  /// to what is left. A sale of the entire balance therefore pays none. See
  /// lib/swap.ts, which quotes the clamp.
  const surcharge = useMemo(
    () => (buying || balance === null ? null : sellSurcharge(amountIn, balance, sellTaxBps)),
    [buying, amountIn, balance, sellTaxBps]
  );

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
      // 100% is the WHOLE spendable balance, not a value scaled and re-divided,
      // so a max sell lands exactly on the balance. On the sell side that is
      // the case the contract clamps the surcharge to zero for, and it must
      // stay reachable.
      const v = p === 100 ? spendable : (spendable * BigInt(p)) / 100n;
      setAmountFresh(formatUnits(v, inDecimals));
    },
    [spendable, inDecimals, setAmountFresh]
  );

  /// A thin wrapper rather than handing `connectWallet` straight to onClick:
  /// the context throws and owns no message, and this panel's errors belong on
  /// this panel's error line, which is also where "No wallet found" has to land
  /// for a visitor with no extension at all.
  const connect = useCallback(async () => {
    setError(null);
    try {
      await connectWallet();
    } catch (e) {
      setError(readableError(e));
    }
  }, [connectWallet]);

  const trade = useCallback(async () => {
    if (!account || !quote || amountIn <= 0n || !graduated) return;
    setError(null);
    setTxHash(null);
    setDone(null);
    try {
      // The CHOSEN provider, not window.ethereum. With two extensions installed
      // that global is whichever won the load race, so signing through it can
      // open a wallet the user never picked. See lib/providers.ts.
      const wc = walletClient(chosen?.provider);
      // Arc or nothing, FIRST, before any read and long before anything is
      // signed. A wallet on the wrong network answers contract calls against
      // addresses that hold no code, and an eth_call to an empty address
      // returns "0x" - which is exactly the `allowance returned no data ("0x")`
      // failure. The same mistake one step later broadcasts a swap to whatever
      // chain happened to be selected.
      await ensureArc(wc);
      const pc = publicClient();
      /*
       * WHO WE ASK ABOUT THE USER'S OWN TRANSACTION.
       *
       * Not `pc`. This panel used to wait on our proxy, with no timeout at all,
       * and that is the defect: a single upstream that lags, rate limits, or
       * answers `null` once for a receipt that exists leaves the wait polling
       * forever, because nothing ever told it to stop. The panel then sits on
       * "Approving" while the wallet has long since shown Approved, AND THE
       * SWAP THAT FOLLOWS NEVER FIRES.
       *
       * The wallet is the party that BROADCAST the transaction, so it is the
       * one witness guaranteed to have it. The proxy keeps the job it is good
       * at: quoting a pool for a visitor with no wallet at all.
       */
      const receiptOn = walletPublicClient(chosen?.provider) ?? pc;
      const tokenIn = buying ? USDC : token;
      const receivedText = `${showAdaptive(quote.received, outDecimals)} ${outSymbol}`;

      /*
       * Balance first, against a FRESH read, before a prompt the user cannot
       * possibly satisfy.
       *
       * The button is disabled on `overBalance`, which is computed from state
       * that is `null` whenever the balance read failed or had not finished.
       * Null is not "enough", but that is how it behaved. Repeated here, where
       * it is unambiguous.
       *
       * FAILS OPEN. A read that throws is an endpoint problem, not an answer,
       * and on Arc `eth_call` is metered separately from everything else and
       * has been observed refused chain-wide (see lib/rpc.ts). Blocking a
       * legitimate trade on that would be a worse bug than the one this fixes.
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
        // Exact amount, not the unlimited approval that is conventional here. A
        // router later found to be broken can then only ever move what this one
        // trade needed.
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
          waitForAllowance(receiptOn, tokenIn, account, amountIn, {
            timeoutMs: 60_000,
            signal: race.signal,
          }),
          waitForAllowance(pc, tokenIn, account, amountIn, {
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
        // The GROSS floor, deliberately. The router compares this against what
        // the pool reported sending, which on a buy is before the token's skim.
        // Passing the net figure here would loosen the floor by the tax and let
        // a sandwich take that much extra.
        amountOutMinimum: quote.grossMinOut,
      });
      const swapGas = await gasParams(pc, {account, to: SWAP_ROUTER, data: swapData});
      const hash = await wc.sendTransaction({
        account,
        ...swapGas,
        to: SWAP_ROUTER,
        data: swapData,
        // ZERO, always. SwapRouter02's WETH9() points at a stub that reverts on
        // every call, so every value-bearing path on this chain is dead.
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
          "The swap reverted on chain and nothing moved. The price most likely crossed your floor."
        );
        return;
      }

      setAmount("");
      // Which tokens get traded, which way, and roughly how big. Token address
      // is public and names an asset, not a person. The size is BUCKETED: an
      // exact figure beside a timestamp narrows a trade to one wallet on a
      // public chain, and the distribution is the useful part anyway.
      // `confirmed` separates a trade we saw land from one we merely sent.
      track("trade", {
        token,
        side,
        amount_bucket: usdBucket(Number(amount) || 0),
        confirmed: Boolean(receipt),
      });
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
    graduated,
    inDecimals,
    outDecimals,
    outSymbol,
    loadPool,
    loadBalance,
  ]);

  const taxPct = (bps: number) => (bps / 100).toFixed(bps % 100 === 0 ? 0 : 2);

  return (
    <div className="overflow-hidden rounded-card border border-line bg-card">
      <div className="flex items-baseline justify-between gap-3 px-6 pt-6">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">
          {(fee / 10_000).toFixed(2)}% pool fee
        </span>
      </div>

      {!graduated && (
        <p className="mx-6 mt-4 rounded-[6px] border border-line bg-nav px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          Trading is not open yet. The token reverts every transfer touching its pool until the
          Portal graduates it, so a swap sent now would fail.
        </p>
      )}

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

        {/* The other side of the trade, directly under the number it follows
            from. A fixed min-height so the panel does not jump between
            "Enter an amount" and a quote. */}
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

      {/* One tap to a sensible size. Dollars when buying, fractions of the
          balance when selling - and also when buying, once a balance is known,
          because "half my USDC" is a thing people mean. */}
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

      {/* `pb-6` sits on the block that ALWAYS renders, so the card has a floor
          in every state rather than borrowing one from a summary that only
          appears once an amount is typed. */}
      <div className="mt-4 px-6 pb-6">
        {/* WHICH account this is, always, once connected. The panel showed a
            balance and never said whose, and with several accounts in a wallet
            that is the difference between "this is broken" and "that is my
            other account". */}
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

        {/* Zero is a measurement and it deserves the next step rather than
            silence. Distinct from `balance === null`, which renders no line at
            all because the read failed and we know nothing. */}
        {account && spendable !== null && spendable === 0n && (
          <p className="mt-3 text-center text-[12px] leading-relaxed text-muted">
            This account holds no {buying ? "USDC" : symbol} on Arc. If your funds are on another
            chain, they need bridging to Arc first.
          </p>
        )}

        {/* The sell surcharge, visible rather than behind the disclosure: it is
            a SECOND debit, in tokens, that a reader assuming the usual shape
            would be surprised by only after the fact. */}
        {!buying && sellTaxBps > 0 && quote && (
          <p className="mt-3 text-center text-[12px] leading-relaxed text-muted">
            {surcharge === 0n ? (
              // A ZERO here is the max-sell case and it needs its reason beside
              // it, or it reads as the panel failing to compute something. The
              // contract clamps the surcharge to what the seller has left after
              // the pool has been paid, and a sale of everything leaves nothing.
              <>
                No sell tax on this one. The {taxPct(sellTaxBps)}% is charged out of what you have
                left after the sale, and this leaves nothing over.
              </>
            ) : (
              <>
                Plus a {taxPct(sellTaxBps)}% sell tax of{" "}
                {surcharge === null
                  ? "extra tokens"
                  : `${showHeld(surcharge, decimals)} ${symbol}`}
                , taken from what you keep. Not from this USDC.
              </>
            )}
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 text-center text-[12px] leading-relaxed text-loss">
            {error}
          </p>
        )}

        {/* `role="status"` rather than `alert`: an alert interrupts, and success
            is not an interruption. The tick is decorative - the sentence
            carries the meaning. */}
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
            disabled={!quote || busy !== null || overBalance || !graduated}
            className={`mt-3 w-full rounded-[6px] bg-gold py-3.5 text-[15px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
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

        {/* THE DISCLAIMER UNDER THE BUTTON IS GONE, and it is a duplicate
            rather than a removal. Every reader of this panel has already passed
            the risk gate, which says both halves of it in its own words: "You
            trade from your own wallet, and it stays yours - Argus never holds
            your funds", and "a transaction cannot be undone once your wallet
            signs it". Repeating that beneath the button spent four lines under
            the one control on the card to tell a reader something they had
            already been made to acknowledge.

            The point it was making is still worth making - a trade box under our
            own launch must not read as our endorsement of it - and it is made
            where a reader meets it first, once, instead of on every panel. If
            the gate ever stops saying it, this comes back. */}
      </div>

      {/* The two numbers that actually change a decision - how far the size
          moves the price, and the floor the swap reverts at - stay out in the
          open. Everything that only explains them is behind the disclosure
          below, which is what stops a swap box reading like a document. */}
      {quote && (
        <div className="border-t border-line px-6 py-3">
          <p className="text-[11px] leading-relaxed tabular-nums text-muted">
            Price impact {(quote.impact / 100).toFixed(2)}% &middot; at least{" "}
            {showAdaptive(quote.minReceived, outDecimals)} {outSymbol} or it reverts
            {buying && buyTaxBps > 0 ? ` · both figures are after the ${taxPct(buyTaxBps)}% buy tax` : ""}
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
          {buyTaxBps > 0 && (
            <p>
              The {taxPct(buyTaxBps)}% buy tax is taken by the token out of what the pool sends
              you, so the amount above is what actually reaches your wallet.
            </p>
          )}
          {sellTaxBps > 0 && (
            // Spelled out because it is genuinely unusual and a reader who
            // assumes the usual shape will be surprised twice: the USDC is not
            // reduced, and the charge arrives as a second debit in tokens.
            <p>
              The {taxPct(sellTaxBps)}% sell tax does not come out of your USDC. The pool has to
              receive the full amount or the swap reverts, so the tax is charged as extra tokens
              taken from what you have left afterwards, capped at that remainder. Selling your
              whole balance leaves no remainder and so pays none.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
