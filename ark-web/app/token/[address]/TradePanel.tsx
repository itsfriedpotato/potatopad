"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {encodeFunctionData, formatUnits, parseAbi, parseUnits, type Address} from "viem";

import {
  afterBuyTax,
  afterHookTax,
  encodeExactInputSingle,
  encodeV4ExactInSwap,
  ensureArc,
  erc20Abi,
  gasParams,
  GAS_BUFFER_USDC6,
  impactBps,
  isGasToken,
  maxSpendable,
  minOut,
  permit2Abi,
  poolAbi,
  publicClient,
  quoteExactInput,
  sellSurcharge,
  SLIPPAGE_BPS,
  SWAP_ROUTER,
  USDC,
  waitForAllowance,
  waitForPermit2Allowance,
  walletClient,
  walletPublicClient,
  type SwapQuote,
} from "@/lib/swap";
import {ARC_V4, poolIdFor, v4StateCalls, V4_TICK_SPACING, type PoolKey} from "@/lib/v4";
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

/// `ArgusV4TaxHook.currentSnipeTaxBps`, whose NatSpec says it exists for the
/// front end. Declared here rather than in lib/v4.ts because it belongs to OUR
/// hook and that module is deliberately free of pad-specific knowledge.
const hookSnipeAbi = parseAbi(["function currentSnipeTaxBps() view returns (uint256)"]);

/// The chain's own clock, for the v4 router's deadline. Multicall3 is deployed
/// at the canonical address on Arc and the token page already reads the same
/// getter off it, so this asks the same contract the same question.
const multicall3Abi = parseAbi(["function getCurrentBlockTimestamp() view returns (uint256)"]);

type PoolState = {
  sqrtPriceX96: bigint;
  liquidity: bigint;
  /// 🔴 NAMED FOR THE QUOTE, NOT FOR USDC, BECAUSE IT IS NOT ALWAYS USDC.
  /// This was `usdcIsToken0`, and the field is the pivot the swap direction is
  /// derived from. Leaving a field named for one asset holding a fact about
  /// another is precisely how the pinned-USDC bug would be reintroduced by
  /// somebody reading the name and believing it.
  quoteIsToken0: boolean;
  /// The opening anti-snipe tax in bps, read from the launch's hook. Zero once
  /// the window has closed, and null on the v3 line, which has no such thing.
  snipeBps: number | null;
};

/// Everything a v4 trade needs that a v3 trade does not, resolved ONCE from the
/// launch's hook. The pool id and the swap key come out of a single
/// `poolIdFor`, so the pool this panel PRICES and the pool it TRADES THROUGH
/// cannot be two different pools.
type V4Venue = {id: `0x${string}`; key: PoolKey; tokenIsToken0: boolean};

export function TradePanel({
  symbol,
  token,
  pool,
  hook,
  fee,
  decimals,
  quote,
  buyTaxBps,
  sellTaxBps,
  graduated,
}: {
  symbol: string;
  token: Address;
  pool: Address;
  /// 🔴 NON-NULL IS THE v4 LINE, AND IT CHANGES WHERE EVERY NUMBER ON
  /// THIS PANEL COMES FROM. `pool` is then the singleton PoolManager, which has
  /// no `slot0()`, no `liquidity()` and no `token0()` - so a panel that treats
  /// it as a pool contract reads nothing and says "Could not read the pool",
  /// which is exactly what every v4 token page did until this prop existed.
  ///
  /// The hook rather than the pool id because a trade needs the whole `PoolKey`
  /// and the hook is one of its five fields; the id is derivable from the hook
  /// and the hook is not derivable from the id.
  hook: Address | null;
  /// The pool's own fee tier, read from fee() on the server. Feeds both the
  /// quote and the router calldata, so a wrong value here is a failed swap
  /// rather than a bad number.
  fee: number;
  decimals: number;
  /// 🔴 WHAT THIS LAUNCH TRADES AGAINST, FROM ITS OWN RECORD, AND IT IS ONE
  /// OF THE FIVE FIELDS OF THE POOL KEY.
  ///
  /// The panel used to pin Arc USDC here, in three places at once: the pool key
  /// it priced, the currency it named in the router calldata, and the 6 it
  /// parsed amounts at. Portal #6 records a quote PER LAUNCH, and two launches
  /// use it - BABYARGUS and GIANT both trade against ARGUS, an 18-decimal
  /// ERC-20, on DIFFERENT hooks - so all three were wrong for both, and the
  /// hook being different between them is why none of this can be hard-coded
  /// around. The first is the dangerous one: a key built with
  /// the wrong currency hashes to a pool nobody opened, every read against it
  /// answers zero rather than failing, and a send would put real money into a
  /// swap against an asset the pool does not hold.
  ///
  /// Verified on Arc rather than reasoned about. The PoolManager's own
  /// `Initialize` log for the id this panel now builds (block 20,258,488) names
  /// currency0 BABYARGUS, currency1 ARGUS, fee 10000, tickSpacing 200 and the
  /// launch's hook - the five fields, emitted by the chain beside the id. The
  /// USDC-pinned id reads `sqrtPriceX96 = 0` and `liquidity = 0`, which is what
  /// "names a pool that does not exist" looks like from here.
  ///
  /// `decimals` is the asset's own, read on the server, and `symbol` is already
  /// resolved to something printable. See {SwapQuote}.
  quote: SwapQuote;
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
  /// THE SPEND LEG'S OWN DECIMALS. A buy spends the quote, which is 6dp for the
  /// gas token and 18dp for ARGUS, so this was a literal 6 and is now read from
  /// the asset. Everything sized in input units follows it: what the field
  /// parses to, what the approval grants, what the balance prints as.
  const inDecimals = buying ? quote.decimals : decimals;
  /// Whether the asset being spent on a buy is the one gas is paid in. It
  /// decides ONLY the gas buffer and the line that explains it - see
  /// {isGasToken} - and nothing about pricing or routing.
  const quoteIsGasToken = isGasToken(quote.address);

  /// The v4 pool, resolved from the hook AND THE LAUNCH'S OWN QUOTE.
  ///
  /// 🔴 `quote` IS PASSED, NOT LEFT TO `poolIdFor`'s DEFAULT. That default is
  /// Arc USDC, which is right for every launch on the pad but the ARGUS-quoted
  /// ones and silently catastrophic for those: the key hashes to a pool nobody
  /// opened, so the price reads zero and the router is handed a currency the
  /// pool does not hold. `poolIdFor` sorts the two currencies as v4 requires and hands
  /// back the id, the key and which side the token landed on together, so
  /// nothing here has to compare addresses and get it a second, different way.
  const venue = useMemo<V4Venue | null>(
    () =>
      hook
        ? poolIdFor(token, {
            fee,
            tickSpacing: V4_TICK_SPACING,
            hooks: hook,
            quote: quote.address,
          })
        : null,
    [hook, token, fee, quote.address]
  );

  /// 🔴 A REFUSAL, AND IT IS THE ONE STATE THIS PANEL CANNOT PRICE.
  ///
  /// The v3 line has no per-launch quote: every Portal before #6 pins Arc USDC
  /// in its constructor and `setMainPool` checks the pool is the token against
  /// USDC, so "no hook, quoted in something else" is not a pair that exists. If
  /// it ever reads that way the record disagrees with the pool, and the two
  /// available moves are to route a swap through SwapRouter02 for a pool that
  /// is not the one named - real money into the wrong pair - or to say so and
  /// stop. A refusal is a state a user can act on; a wrong pool is a silent
  /// loss. So this stops, and it is deliberately NOT a refusal of alt quotes in
  /// general: the v4 branch above prices and routes them from the launch's own
  /// key.
  const unroutable = hook === null && !quoteIsGasToken;

  /// Read live and re-read after a trade, never taken from the server render:
  /// a quote off a stale price is worse than no quote, because it looks exactly
  /// like a good one.
  const loadPool = useCallback(async () => {
    try {
      const pc = publicClient();

      /* 🔴 THE v4 BRANCH, AND IT IS THE WHOLE BUG.
       *
       * This function used to call `slot0()`, `liquidity()` and `token0()` on
       * `pool`. On the hooked line `pool` is the SINGLETON PoolManager, which
       * holds every pool on the chain and answers none of those three - all
       * three revert, the catch below set the state to null, and the panel
       * printed "Could not read the pool" over a pool the same page was
       * pricing correctly two cards away. Nobody could trade from the site.
       *
       * A v4 pool is a `bytes32` row read through StateView, and the reads come
       * from lib/v4.ts so that this panel and the server render cannot disagree
       * about what reading a v4 pool means.
       */
      if (venue) {
        /*
         * `allowFailure: true`, AND THE SNIPE READ IS THE REASON.
         *
         * The two StateView reads are the pool and are required. The third is
         * a getter only OUR hook has, and a getter one Portal's hook might not
         * - the two hooked Portals on chain today both answer it, but the
         * anti-snipe tax was added to that hook after the first of them
         * shipped, so "every hook answers this" is a fact about today rather
         * than a property. Under `allowFailure: false` a hook that did not
         * would take the WHOLE batch down, the catch below would null the
         * state, and the panel would print "Could not read the pool" over a
         * perfectly readable pool. That is precisely the bug this branch
         * exists to fix, re-entering through a different door.
         */
        const [slotR, liqR, snipeR] = await pc.multicall({
          allowFailure: true,
          contracts: [
            ...v4StateCalls(venue.id),
            // The OPENING TAX, which decays to zero over the anti-snipe window.
            // The hook exposes it for exactly this reason - so a front end can
            // say what a trade costs rather than let somebody buy into 99% and
            // find out afterwards - and a quote that leaves it out is wrong by
            // up to that much for the first minutes of every launch.
            {address: hook as Address, abi: hookSnipeAbi, functionName: "currentSnipeTaxBps"},
          ],
        });
        if (slotR.status !== "success" || liqR.status !== "success") {
          setState(null);
          return;
        }
        setState({
          sqrtPriceX96: slotR.result[0],
          liquidity: liqR.result,
          // From the KEY, not from a fresh comparison: it is the same ordering
          // the pool id was hashed from - and the same quote - so the direction
          // and the pool can never be worked out inconsistently.
          quoteIsToken0: !venue.tokenIsToken0,
          // ZERO when it could not be read, and zero is the honest floor: the
          // window is shut for all but the first minutes of a launch's life,
          // and the failure this covers is a hook with no opening tax to
          // report. It must NOT become null - see `hookRateBps`, where null
          // would mean "not a v4 pool" and quietly swap the whole tax model.
          snipeBps: snipeR.status === "success" ? Number(snipeR.result) : 0,
        });
        return;
      }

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
        //
        // USDC by name, and correctly so: this is the v3 branch, and every
        // Portal that opened a v3 pool pinned Arc USDC as the quote. A launch
        // that somehow reads otherwise never reaches here - see `unroutable`.
        quoteIsToken0: String(token0).toLowerCase() === USDC.toLowerCase(),
        snipeBps: null,
      });
    } catch {
      setState(null);
    }
  }, [pool, hook, venue]);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const loadBalance = useCallback(
    async (who: Address) => {
      try {
        const bal = await publicClient().readContract({
          // The QUOTE on a buy. Its ERC-20 view answers `balanceOf` whether it
          // is the gas token's 6dp view or a plain 18dp ERC-20; what differs is
          // the scale, which `inDecimals` carries.
          address: buying ? quote.address : token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [who],
        });
        setBalance(bal);
      } catch {
        setBalance(null);
      }
    },
    [buying, token, quote.address]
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

  /// The v4 rate for THIS side: the creator's leg plus whatever is left of the
  /// opening anti-snipe tax. Null on the v3 line, which charges neither this way.
  ///
  /// 🔴 KEYED ON `venue`, THE SAME THING THE COPY BELOW IS KEYED ON, and
  /// that is not tidiness. This was keyed on the snipe read instead, so a hook
  /// that could not answer `currentSnipeTaxBps()` would fall through to the v3
  /// tax model on a v4 pool: the buy would be taxed the v3 way, the SELL would
  /// be taxed not at all - overstating the dollars coming back by the whole
  /// sell tax - and the paragraph underneath would still say the hook takes its
  /// cut out of the output. Two discriminators for one question is how a panel
  /// ends up contradicting itself in a confident number, which is worse than
  /// the error message this whole change removes.
  const hookRateBps =
    venue === null ? null : (buying ? buyTaxBps : sellTaxBps) + (state?.snipeBps ?? 0);

  const fill = useMemo(() => {
    if (!state || amountIn <= 0n) return null;
    // Direction in the pool's own terms: buying spends the QUOTE, so the quote
    // is the input, and zeroForOne is true only when the quote happens to be
    // token0 here.
    const zeroForOne = buying ? state.quoteIsToken0 : !state.quoteIsToken0;
    const {amountOut} = quoteExactInput(amountIn, zeroForOne, state.sqrtPriceX96, state.liquidity, fee);
    const impact = impactBps(amountIn, amountOut, state.sqrtPriceX96, zeroForOne, fee);

    /* 🔴 THE v4 LINE TAXES THE OUTPUT ON BOTH SIDES, and the two lines
     * therefore need opposite floors.
     *
     * `ArgusV4TaxHook.afterSwap` charges `|unspecified| * rate / BPS`, and on
     * an exact-input swap the unspecified leg is the OUTPUT whichever way the
     * trade runs. `Hooks.afterSwap` then subtracts that from the router's
     * credit, so `TAKE_ALL` sees the NET - which means the floor sent to the
     * router must be the net figure too, or every swap reverts with
     * `V4TooLittleReceived`. Verified read-only against the live LOCK pool: a
     * $25 buy is credited 2,208,109.754 where the pool sent 2,276,401.808.
     *
     * A v4 SELL therefore returns less USDC, and takes no token surcharge at
     * all - the opposite of the v3 branch below in both respects.
     */
    if (hookRateBps !== null) {
      const received = afterHookTax(amountOut, hookRateBps);
      return {received, minReceived: minOut(received), routerMinOut: minOut(received), impact};
    }

    // The pool's output, before the token has had its say. THIS is what goes in
    // the router calldata: SwapRouter02 checks amountOutMinimum against what the
    // POOL reported sending, and the token's skim happens inside that same
    // transfer, after the pool has counted it.
    const grossMinOut = minOut(amountOut);

    if (buying) {
      // BUY. The pool transfers out and ArgusTaxToken._update skims buyTaxBps on
      // the way (`from == mainPool`), so the wallet receives less than the pool
      // sent. Showing the pool's figure here overstates the fill by the tax.
      return {
        received: afterBuyTax(amountOut, buyTaxBps),
        minReceived: afterBuyTax(grossMinOut, buyTaxBps),
        routerMinOut: grossMinOut,
        impact,
      };
    }

    // SELL. The opposite shape, and the reason these are not one branch: the
    // pool MUST receive the full amount or v3's own balance check reverts the
    // swap, so the token takes the sell tax as a SURCHARGE out of whatever the
    // seller still holds afterwards. The USDC coming back is NOT reduced.
    return {received: amountOut, minReceived: grossMinOut, routerMinOut: grossMinOut, impact};
  }, [state, amountIn, buying, fee, buyTaxBps, hookRateBps]);

  /// Tokens the surcharge will take on top of the sale, clamped by the contract
  /// to what is left. A sale of the entire balance therefore pays none. See
  /// lib/swap.ts, which quotes the clamp.
  ///
  /// NULL ON THE v4 LINE, and that is a statement about the contract rather
  /// than a missing read: the hook takes its cut out of the USDC coming back,
  /// so there is no second debit in tokens to warn anybody about.
  const surcharge = useMemo(
    () =>
      buying || balance === null || venue !== null
        ? null
        : sellSurcharge(amountIn, balance, sellTaxBps),
    [buying, amountIn, balance, sellTaxBps, venue]
  );

  /// 🔴 GATED ON THE GAS TOKEN, NOT ON "IS THIS A BUY". The buffer exists
  /// because on Arc the asset being spent on a buy is ALSO what gas is paid in,
  /// so a max buy that spends everything cannot pay for its own transaction.
  /// That is a fact about Arc USDC and about nothing else: a buy that spends
  /// ARGUS draws gas from a separate USDC balance, so withholding a quarter of
  /// an ARGUS would forbid the max buy the user meant, for a reason that does
  /// not apply. See {GAS_BUFFER_USDC6}.
  const spendable =
    balance === null ? null : buying && quoteIsGasToken ? maxSpendable(balance) : balance;
  const overBalance = spendable !== null && amountIn > spendable;
  const outDecimals = buying ? decimals : quote.decimals;
  const outSymbol = buying ? symbol : quote.symbol;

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
    // `unroutable` is repeated here rather than left to the disabled button:
    // this is the function that signs, and the one guard that must not be
    // reachable by any path is the one that would name the wrong pool.
    if (!account || !fill || amountIn <= 0n || !graduated || unroutable) return;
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
      // THE QUOTE, not a pinned USDC. This address is the one the balance is
      // read from, the one approved to Permit2 or to SwapRouter02, and the
      // `currencyIn` in the router calldata - so pinning it here put all four
      // on the wrong asset for an ARGUS-quoted launch, in the same stroke.
      const tokenIn = buying ? quote.address : token;
      const tokenOut = buying ? token : quote.address;
      const receivedText = `${showAdaptive(fill.received, outDecimals)} ${outSymbol}`;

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
        // 🔴 THE BUFFER RIDES ON THE GAS TOKEN, NOT ON THE SIDE OF THE TRADE.
        // `GAS_BUFFER_USDC6` is 250,000 units of USDC's SIX-decimal view. Added
        // to an 18dp ARGUS amount it is dust, so it would not have blocked a
        // real trade - it would have printed a "this trade needs" figure that
        // was out by 1e12 and a clause about gas held back out of an asset gas
        // is not paid in. Decimals mixing has cost this repository more than
        // once; it is gated rather than harmless-by-luck.
        const buffered = buying && quoteIsGasToken;
        const needed = buffered ? amountIn + GAS_BUFFER_USDC6 : amountIn;
        if (held < needed) {
          const sym = buying ? quote.symbol : symbol;
          setError(
            held === 0n
              ? `This account holds no ${sym} on Arc. If your funds are on another chain they need bridging to Arc first.`
              : `This account holds ${showHeld(held, inDecimals)} ${sym} on Arc, and this trade needs ${showAdaptive(needed, inDecimals)}${buffered ? " including the gas held back" : ""}.`
          );
          return;
        }
      } catch {
        // Unknown, not "enough" and not "empty". Carry on and let the chain be
        // the judge.
      }

      /*
       * WHO IS BEING APPROVED, AND IT IS NOT THE SAME CONTRACT ON THE TWO
       * LINES.
       *
       * v3 spends through SwapRouter02, which calls `transferFrom` itself. The
       * v4 UniversalRouter never does: it asks PERMIT2 to move the funds, so
       * the token is approved to Permit2 and Permit2 is then told which spender
       * may draw on it. Approving the router directly on the v4 line grants an
       * allowance nothing will ever use, and the swap still fails.
       */
      const spender = venue ? ARC_V4.permit2 : SWAP_ROUTER;

      const allowance = await pc.readContract({
        address: tokenIn,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, spender],
      });

      if (allowance < amountIn) {
        setBusy("Approve in wallet");
        // Computed through OUR client so the wallet has one less question to
        // fail on; see gasParams. Gas LIMIT only, never a fee field.
        const approveData = encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [spender, amountIn],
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
          args: [spender, amountIn],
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
          waitForAllowance(receiptOn, tokenIn, account, spender, amountIn, {
            timeoutMs: 60_000,
            signal: race.signal,
          }),
          waitForAllowance(pc, tokenIn, account, spender, amountIn, {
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

      /*
       * THE DEADLINE, AND THE CHAIN'S CLOCK RATHER THAN THE BROWSER'S.
       *
       * The UniversalRouter reverts with `TransactionDeadlinePassed()` past it,
       * and a laptop whose clock is a few minutes slow would otherwise sign a
       * transaction that can never be mined - a failure that looks like the
       * pool rejecting the trade. Read from Multicall3, alongside the same
       * proxy every other read on this panel goes through, and only on the v4
       * line: SwapRouter02 has no deadline field at all.
       */
      let deadline = 0n;
      if (venue) {
        try {
          deadline =
            (await pc.readContract({
              address: pc.chain.contracts.multicall3.address,
              abi: multicall3Abi,
              functionName: "getCurrentBlockTimestamp",
            })) + 1_800n;
        } catch {
          setError(
            "Could not read the chain's clock, and a v4 swap has to carry a deadline it agrees with. Try again in a moment."
          );
          return;
        }
      }

      setBusy("Confirm in wallet");

      /*
       * PERMIT2's OWN ALLOWANCE, the second of two on the v4 line.
       *
       * The ERC-20 approval above lets Permit2 move the token; this one says
       * WHO may ask it to, and for how long. It carries a 30-minute expiry
       * rather than the conventional maximum: this panel already approves the
       * exact amount rather than the unlimited allowance that is usual here,
       * and an approval that both expires and is exactly sized is one a router
       * later found to be broken cannot use twice.
       */
      if (venue) {
        const [permitted, expiry] = await pc.readContract({
          address: ARC_V4.permit2,
          abi: permit2Abi,
          functionName: "allowance",
          args: [account, tokenIn, ARC_V4.universalRouter],
        });
        const nowSeconds = Number(deadline - 1_800n);
        if (permitted < amountIn || expiry <= nowSeconds) {
          setBusy("Approve the router in wallet");
          const permitData = encodeFunctionData({
            abi: permit2Abi,
            functionName: "approve",
            args: [tokenIn, ARC_V4.universalRouter, amountIn, Number(deadline)],
          });
          const permitGas = await gasParams(pc, {
            account,
            to: ARC_V4.permit2,
            data: permitData,
          });
          const permitHash = await wc.sendTransaction({
            account,
            ...permitGas,
            to: ARC_V4.permit2,
            data: permitData,
            value: 0n,
          });
          setTxHash(permitHash);

          setBusy("Confirming approval");
          // Same two-witness race and the same reasoning as the ERC-20 leg
          // above: the condition itself, asked of both the wallet that
          // broadcast it and the proxy that is pinned to Arc.
          const race = new AbortController();
          const ok = await Promise.race([
            waitForPermit2Allowance(
              receiptOn,
              tokenIn,
              account,
              ARC_V4.universalRouter,
              amountIn,
              nowSeconds,
              {timeoutMs: 60_000, signal: race.signal}
            ),
            waitForPermit2Allowance(
              pc,
              tokenIn,
              account,
              ARC_V4.universalRouter,
              amountIn,
              nowSeconds,
              {timeoutMs: 60_000, signal: race.signal}
            ),
          ]);
          race.abort();
          if (!ok) {
            setError(
              "The approval has not landed yet. Press trade again in a moment - if it did land, your wallet will not ask a second time."
            );
            return;
          }
          setBusy("Confirm in wallet");
        }
      }

      /*
       * 🔴 WHICH ROUTER, AND THE v3 ONE CANNOT CARRY A v4 TRADE.
       *
       * Not a preference: Uniswap v3's factory answers the ZERO ADDRESS for
       * (USDC, a hooked launch, 10000), so there is no pool at SwapRouter02 for
       * these tokens to trade through. A swap built there does not fill badly,
       * it reverts - which is the second half of the same defect that stopped
       * the quote rendering.
       */
      const router = venue ? ARC_V4.universalRouter : SWAP_ROUTER;
      const swapData = venue
        ? encodeV4ExactInSwap({
            // Built from the launch's OWN quote - see the `quote` prop and the
            // `venue` memo. The key here and the key the price was read from
            // are one object, so the pool this swap names cannot be a different
            // pool from the one it was quoted against.
            key: venue.key,
            // The INPUT's side of the pool. Buying spends the quote, so this is
            // true exactly when the quote is currency0 - taken from the KEY this
            // swap is being sent against rather than from the pool state, so the
            // direction cannot disagree with the pool it names.
            zeroForOne: buying ? !venue.tokenIsToken0 : venue.tokenIsToken0,
            amountIn,
            // The NET floor here, and only here. See lib/swap.ts {minOut}. It is
            // in the OUTPUT's units, which on a sell is the quote's decimals -
            // 18 for ARGUS, 6 for USDC - and `fill` computed it from amounts
            // parsed at those same decimals.
            amountOutMinimum: fill.routerMinOut,
            currencyIn: tokenIn,
            currencyOut: tokenOut,
            deadline,
          })
        : encodeExactInputSingle({
            tokenIn,
            tokenOut,
            fee,
            recipient: account,
            amountIn,
            // The GROSS floor, deliberately. The router compares this against
            // what the pool reported sending, which on a buy is before the
            // token's skim. Passing the net figure here would loosen the floor
            // by the tax and let a sandwich take that much extra.
            amountOutMinimum: fill.routerMinOut,
          });
      const swapGas = await gasParams(pc, {account, to: router, data: swapData});
      const hash = await wc.sendTransaction({
        account,
        ...swapGas,
        to: router,
        data: swapData,
        // ZERO, always. SwapRouter02's WETH9() points at a stub that reverts on
        // every call, so every value-bearing path on this chain is dead. The v4
        // pool quotes the 6dp ERC-20 view of USDC rather than the native form,
        // so the same holds there for a different reason - and an alt quote is
        // a plain ERC-20 with no native form at all, so it holds a third time.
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
    fill,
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
    venue,
    side,
    amount,
    // The quote's three fields, spread rather than the object: the page rebuilds
    // it on every render, so depending on the object alone would re-make this
    // callback every time for no change in what it does.
    quote.address,
    quote.symbol,
    quoteIsGasToken,
    unroutable,
  ]);

  const taxPct = (bps: number) => (bps / 100).toFixed(bps % 100 === 0 ? 0 : 2);

  // THE REFUSAL, AND IT IS THE WHOLE CARD. Nothing below it is drawn: no
  // amount field a user could type into, no quote, no button. A panel that
  // showed a figure and disabled its button would still be claiming to have
  // priced something. See `unroutable` for what this state is.
  if (unroutable) {
    return (
      <div className="rounded-card border border-line bg-card p-6">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          {symbol} trades against {quote.symbol}, and its record names no hook. We will not route a
          swap we cannot price.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-card border border-line bg-card">
      <div className="flex items-baseline justify-between gap-3 px-6 pt-6">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">
          {(fee / 10_000).toFixed(2)}% pool fee
        </span>
      </div>

      {/* WHAT THIS PAIR TRADES AGAINST, and only where it is not the dollar
          everything else on the site is priced in. Without it the amount field
          reads as an unlabelled number and the balance line as a second token
          nobody asked about. Omitted on USDC, where the `$` already says it. */}
      {!quoteIsGasToken && (
        <p className="mx-6 mt-4 rounded-[6px] border border-line bg-nav px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          Paired against {quote.symbol}. Buy and sell in {quote.symbol}, gas in USDC.
        </p>
      )}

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
          // NULL ON USDC, which keeps the `$` this field has always drawn. A
          // ticker only where the buy leg is not dollars - see {AmountField}.
          spendSymbol={quoteIsGasToken ? null : quote.symbol}
          inputRef={inputRef}
        />

        {/* The other side of the trade, directly under the number it follows
            from. A fixed min-height so the panel does not jump between
            "Enter an amount" and a quote. */}
        <div className="mt-3 flex min-h-[22px] items-center justify-center">
          {fill ? (
            <p className="text-[14px] tabular-nums text-muted">
              &asymp; {showAdaptive(fill.received, outDecimals)}{" "}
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
          because "half my USDC" is a thing people mean.

          🔴 NO DOLLAR CHIPS ON A NON-USDC BUY, AND NOT BECAUSE THEY ARE HARD.
          `$25` in ARGUS is about 11,880 ARGUS at today's price, and the moment
          that chip fills a field with a number derived from a spot rate, the
          label and the amount start drifting apart - on the one card in the app
          that moves money. Fractions of the balance say exactly what they mean
          in any denomination and cannot go stale, so a non-USDC buy gets those
          instead. They are disabled until a balance has been read, which is the
          same treatment the sell side has always had. */}
      <div className="mt-4 grid grid-cols-3 gap-2 px-6">
        {buying && quoteIsGasToken
          ? USD_PRESETS.map((v) => (
              <Chip key={v} onClick={() => setAmountFresh(String(v))} label={`$${v}`} />
            ))
          : PCT_PRESETS.map((p) => (
              <Chip
                key={p}
                onClick={() => applyPct(p)}
                disabled={spendable === null}
                label={p === 100 ? (buying ? "Max" : "All") : `${p}%`}
              />
            ))}
      </div>

      {/* The second row exists to put fractions UNDER the dollar chips. Where
          the first row already is fractions there is nothing to add, and two
          identical rows would read as a rendering fault. */}
      {buying && quoteIsGasToken && spendable !== null && (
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
            Balance {showHeld(spendable, inDecimals)} {buying ? quote.symbol : symbol}
            {/* "on Arc", always. A wallet holding USDC on four other chains
                reads this line as a contradiction otherwise. */}
            <span className="text-muted"> on Arc</span>
            {buying && quoteIsGasToken && spendable > 0n ? (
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
            This account holds no {buying ? quote.symbol : symbol} on Arc. If your funds are on another
            chain, they need bridging to Arc first.
          </p>
        )}

        {/* The sell surcharge, visible rather than behind the disclosure: it is
            a SECOND debit, in tokens, that a reader assuming the usual shape
            would be surprised by only after the fact.

            🔴 v3 ONLY, hence the `venue === null`. On the v4 line the
            hook takes its cut out of the USDC coming back, which is the shape
            a reader already expects and which the figure above already has
            subtracted - so this paragraph there would announce a second charge
            that is not made. */}
        {!buying && sellTaxBps > 0 && fill && venue === null && (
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
            disabled={!fill || busy !== null || overBalance || !graduated}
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
      {fill && (
        <div className="border-t border-line px-6 py-3">
          <p className="text-[11px] leading-relaxed tabular-nums text-muted">
            Price impact {(fill.impact / 100).toFixed(2)}% &middot; at least{" "}
            {showAdaptive(fill.minReceived, outDecimals)} {outSymbol} or it reverts
            {/* WHICH tax the figures are after, and on the v4 line that is
                EITHER side - the hook charges out of the output whichever way
                the trade runs, so a sell quote there is already net too. The
                rate named is the one actually applied, opening tax included:
                naming only the creator's leg during the anti-snipe window would
                understate what a buyer is charged by up to that window's own
                rate. */}
            {hookRateBps !== null
              ? hookRateBps > 0
                ? ` · both figures are after the ${taxPct(hookRateBps)}% ${buying ? "buy" : "sell"} tax`
                : ""
              : buying && buyTaxBps > 0
                ? ` · both figures are after the ${taxPct(buyTaxBps)}% buy tax`
                : ""}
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
          {/* 🔴 THE TWO LINES CHARGE IN DIFFERENT PLACES AND THIS SECTION
              says which. On the v3 line the TOKEN skims a buy and surcharges a
              sell in tokens; on the v4 line the HOOK takes its cut out of the
              output, so a sell gives back less USDC and there is no second
              debit at all. Carrying the v3 wording onto v4 would tell a seller
              to expect a charge in tokens that is never made, and to expect
              their USDC not to be reduced when it already has been. */}
          {venue !== null ? (
            <>
              <p>
                The {taxPct(buying ? buyTaxBps : sellTaxBps)}% {buying ? "buy" : "sell"} tax is
                taken by this launch&apos;s hook out of what the swap pays out, so the amount
                above is what actually reaches you. On a sale that means{" "}
                {/* "dollars" only where the sale really does return dollars.
                    A sale against ARGUS returns ARGUS, and calling that a
                    dollar figure is the same error the whole quote-aware pass
                    exists to remove. USDC keeps the word it had. */}
                {quoteIsGasToken ? "fewer dollars" : `fewer ${quote.symbol}`} back, not a separate
                charge in {symbol}.
              </p>
              {hookRateBps !== null && hookRateBps > (buying ? buyTaxBps : sellTaxBps) && (
                // The opening anti-snipe tax, and it is worth its own sentence
                // because it is temporary and steep. A reader who checks the
                // rate now and trades in ten minutes would otherwise think the
                // panel had changed its mind.
                <p>
                  A further {taxPct(hookRateBps - (buying ? buyTaxBps : sellTaxBps))}% opening tax
                  applies right now and falls to nothing over the launch window, so the same trade
                  costs less later. It is included in the figures above.
                </p>
              )}
            </>
          ) : (
            <>
              {buyTaxBps > 0 && (
                <p>
                  The {taxPct(buyTaxBps)}% buy tax is taken by the token out of what the pool sends
                  you, so the amount above is what actually reaches your wallet.
                </p>
              )}
              {sellTaxBps > 0 && (
                // Spelled out because it is genuinely unusual and a reader who
                // assumes the usual shape will be surprised twice: the USDC is
                // not reduced, and the charge arrives as a second debit in
                // tokens.
                <p>
                  The {taxPct(sellTaxBps)}% sell tax does not come out of your USDC. The pool has to
                  receive the full amount or the swap reverts, so the tax is charged as extra tokens
                  taken from what you have left afterwards, capped at that remainder. Selling your
                  whole balance leaves no remainder and so pays none.
                </p>
              )}
            </>
          )}
        </div>
      </details>
    </div>
  );
}
