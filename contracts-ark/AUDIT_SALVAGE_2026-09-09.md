# Argus V4 pre-deploy audit: salvaged findings

Recovered from workflow wf_337ed6a0-8a7 after 17 of 24 agents died on a weekly account limit.

Seven agents completed. Areas surveyed: **curve, claim, deployscript**.
NOT surveyed: **pointer repair, shared types, union measurement**.
No finding here survived adversarial refutation: every verify agent died before reporting.
Treat all of it as one auditor unchecked.


---

## AREA: claim(address) — ArgusTaxProcessor.sol:396 and ArgusDividendTracker.sol:804 (handoff item 6.2), plus the keeper refusal that names it

**Blocking:** False

**Headline:** claim(address) exists only on the v3/tax line and cannot redirect anybody's funds — but the premise handed to me is false: no V4 contract on any branch has claim(address), so Portal #5 does NOT make the keeper's "nothing can ever claim it" sentence untrue.

### [high] verified=True

- **Claim:** The premise "this sentence becomes FALSE the day Portal #5 ships" is false. No V4 contract has claim(address) on any branch, so a fifth ArgusV4HookedPortal changes nothing about the IN_KIND stranding trap.
- **Evidence:** Ran `for r in $(git for-each-ref --format='%(refname)' refs/heads refs/remotes); do git grep -n "function claim(address" $r -- src/; done` — on EVERY ref the only three hits are src/ArgusDividendTracker.sol, src/ArgusTaxProcessor.sol, src/interfaces/IArgusDividendTracker.sol. Portal #5 is the fifth ArgusV4HookedPortal (DEPLOYED.md:207-213 tables #1-#4; :239 "Portal #5, when it happens, makes three"), and it clones splitterImpl/lockerImpl/tokenImpl from that same HEAD source (ArgusV4HookedPortal.sol:1106, :1112, :1118). HEAD's ArgusV4HookedSplitter has only `function claim() external` at :1955, paying `msg.sender.call{value:}` at :1966. Third leg: ArgusV4RewardTracker's complete outbound-call set at HEAD is a `decimals()` try-call (:354), a `totalSupply` staticcall (:444), `transferFrom` on `asset` (:494-495), `balanceOf` reads (:490, :499, :511) and a low-level `transfer` (:723) — every one aimed at a fixed `payoutAsset`/`token` with a fixed ERC-20 selector, so a Portal-#5 tracker still has no path to any claim().
- **Breaks:** Someone who believes the refusal expires at Portal #5 will hand-crank collect()/distribute() on a locker whose creator is an IN_KIND tracker. Each crank delivers the treasury share and permanently destroys the creator share (plan.mjs:267-268 says exactly that). The money is not recoverable afterwards — there is no owner, sweep or setter (ArgusV4FeeLocker `creator` written once at :388, no setter).

### [medium] verified=True

- **Claim:** Nothing in production ever calls claim(address). The designated rescue path for the class of creator it exists to serve is driven by no automation at all.
- **Evidence:** `grep -rn "\.claim(" --include=*.sol src/ test/ script/` returns zero hits in src/ and script/ — every call site is a test (test/fork/ArgusLifecycle.t.sol:237, test/fork/ArgusPortalLifecycle.t.sol:686, test/fork/ArgusShadowCrank.t.sol:663/740/1009/1018/1233/1583, test/unit/*). `grep -rn "SEL.claim" tools/keeper/` returns only the READ selectors claimableNative18/claimableQuote6/claimableToken18 (lib/abi.mjs:241, :272, :273) and the `Claimed(address,address,uint256)` topic (:372) — no `claim` call selector exists in the keeper. KEEPER.md:151 names claim(address user) only inside the "what a thief cannot do" list. Meanwhile ArgusTaxProcessor parks the creator's whole slice by design on every dispatch (`claimable[creatorWallet] += creatorAmt`, :281) and ArgusPortal is live on Arc with 1 token (DEPLOYED.md:10, :29-30).
- **Breaks:** Creator fees on the live tax line accrue into claimable[] forever and are delivered only when a human remembers to call claim(). The value is safe, not lost — but from outside the pad looks like one that never pays its creators, which is the exact failure KEEPER.md:120 says the keeper exists to prevent, and no monitor fires on it.

### [low] verified=True

- **Claim:** The refusal message hardcodes an assertion about the deployed contract's ABI that the keeper never probes. It happens to be true on all three lines the keeper knows, today.
- **Evidence:** tools/keeper/lib/plan.mjs:264-265 emits the sentence unconditionally inside the `mode === 2` branch; nothing in inspectCreatorRoute (plan.mjs:152-300) reads the subject's function selectors. The keeper knows exactly three kinds — lines.mjs:375 `kind: "v3"`, :414 `kind: "v4"`, :444 `kind: "v4hooked"`, with KINDS frozen from that object at :611 — and each one's parked-share subject pays msg.sender: ArgusFeeLocker.sol:442-452 (v3, creatorSource "locker" at lines.mjs:406), ArgusV4FeeLocker.sol:648-657 (v4, :436), ArgusV4HookedSplitter.sol:1955-1976 (v4hooked, creatorSource "splitter" at :508, parkedSel claimableQuote6 at :513).
- **Breaks:** If a future line ever ships a splitter/locker with a permissionless claim(address), this message becomes both false AND the wrong action: the keeper would refuse to crank, withholding the treasury share as well, over creator funds that are in fact recoverable. Conditional today, not live.

### [info] verified=True

- **Claim:** Q1 — claim(address) is defined twice, both on the v3/tax line, and differs from claim() in two ways: the payee is the ARGUMENT rather than the caller, and it forwards ALL gas rather than a stipend.
- **Evidence:** src/ArgusTaxProcessor.sol:396 `function claim(address account) external nonReentrant returns (uint256 amountNative18)` — reads `claimable[account]` (:397), zeroes it (:400), sends `account.call{value: amountNative18}("")` (:402). src/ArgusDividendTracker.sol:804 `function claim(address user)` — `_settle(user)` (:807), `pending[user]` (:809), `user.call{value:}` (:816). Declared in src/interfaces/IArgusDividendTracker.sol:63; selector 0x1e83409a (AUDIT_STRANDED_SINCE_FIX.md:581). Contrast: every claim() in the system reads and pays msg.sender — ArgusFeeLocker.sol:442-447, ArgusV4FeeLocker.sol:648-653, ArgusV4HookedSplitter.sol:1955-1966, ArgusV4RewardTracker.sol:609. The push paths use ArgusConstants.PAYOUT_GAS_STIPEND (ArgusTaxProcessor.sol:333); claim(address) passes no gas option.
- **Breaks:** If claim(address) actually paid msg.sender, the whole class below is unpayable and the money is unreachable in a non-upgradeable clone with no owner and no sweep.

### [info] verified=True

- **Claim:** Q1b — the class of creator it exists to serve: an address whose receive() costs more than the 30k stipend, and which therefore cannot be paid by ANY caller including itself. The contract says so in its own docstring.
- **Evidence:** src/ArgusDividendTracker.sol:785-799: "a contract holder whose `receive()` costs more than 30k - a DAO treasury, a vault, a 4337 account, which are exactly the addresses holding the largest balances - could not be paid by ANY caller, including itself, because `withdrawDividends()` forwards the same 30k however much gas the transaction carries. With no owner, no sweep and no upgrade path on a clone, their dividends would be unreachable for good. So the cap stays exactly where it is and this is the fourth exit." On the processor the class is narrower and deliberate: the creator's slice is parked on the HAPPY path (:281, event CreatorFeeAccrued not PayoutParked, :286-287), with the design note at :277-278 "`claim` needs nothing added: it is already permissionless, forwards all gas, and can only ever pay `account` itself."
- **Breaks:** If the class were merely "an address that failed a push", claim(address) would be a rare failure path rather than the normal delivery mechanism, and its absence from all automation (finding 2) would not matter.

### [info] verified=True

- **Claim:** Q2 — the refusal message, quoted with path and line.
- **Evidence:** tools/keeper/lib/plan.mjs:264-265, inside inspectCreatorRoute's `mode === 2` branch: line 264 `` `every creator share of every harvest parks in ${parkedField} and NOTHING CAN EVER CLAIM IT - ` + `` ; line 265 `` `claim() pays msg.sender and the tracker cannot call it. Already parked: ` + `` . The prose restatement of the same fact is at tools/keeper/keeper.mjs:403-407 ("parks the creator's half of every harvest where nothing can ever claim it") and plan.mjs:363-366. A sample of the rendered line is in REMEDIATE_KEEPER_IN_KIND_REFUSAL.md:66.
- **Breaks:** Nothing — this is the located quote the area asked for. Note the parked figure is formatted from row.parkedNative18 (plan.mjs:266), i.e. the normalised 18dp value, not the raw 6dp claimableQuote6, per the 1e12 warning at plan.mjs:220-226.

### [info] verified=True

- **Claim:** Q3 — claim(address) CANNOT be used to redirect somebody else's funds. There is no caller check because there is nothing to check: the destination is the mapping key, and msg.sender appears nowhere in either body.
- **Evidence:** src/ArgusTaxProcessor.sol:396-407 is ten lines: `claimable[account]` read (:397), NothingToClaim on zero (:398), `claimable[account] = 0` (:400), `totalClaimable -= amountNative18` (:401), `account.call{value:}` (:402), revert PayoutFailed on !ok (:403), `emit ParkedClaimed(account, amountNative18)` (:405). The token `msg.sender` does not occur in the function. src/ArgusDividendTracker.sol:804-825 is the same shape, keyed on `user` throughout. Callers that reach it: NONE in src/ or script/ (grep, finding 2) — only tests, of which the fork ones drive it as a bare EOA call. The keeper cannot reach it at all (no call selector in tools/keeper). The caller IS recorded but only as evidence, not authority: ArgusDividendTracker.sol:824 `emit Claimed(user, msg.sender, amountNative18)`. Ran `forge test --match-path test/unit/ArgusTaxProcessor.t.sol --match-test Claim` (12 passed) and `--match-path test/unit/ArgusDividendTracker.t.sol --match-test Claim` (11 passed).
- **Breaks:** If this were wrong, a stranger could sweep a creator's entire parked fee stream on the live ArgusPortal line (DEPLOYED.md:10) with one permissionless call, and the same for any large contract holder's dividends.

### [low] verified=True

- **Claim:** Q3b — claim(address) does make ONE third-party state write: a stranger calling claim(victim) on the dividend tracker clears strandedSince[victim]. It is sound, and it cannot be used to grief.
- **Evidence:** src/ArgusDividendTracker.sol:822 `_clearStranded(user, CLEAR_PAID_OWN_ADDRESS)` runs AFTER the full-gas send at :816 which reverts PayoutFailed at :817 if the payout failed; _clearStranded at :616-620 only zeroes and emits. So the clear executes only when a full-gas payout to the holder's OWN address succeeded — the identical probe reclaimStranded clears on (STRANDED_SINCE_MEASUREMENT.md:89 documents them as the same probe at the same gas to the same address). Grief direction checked: to reset the STRANDED_GRACE timer a stranger must make the payout SUCCEED, and a holder that can be paid at full gas was never stranded; if the holder is still unpayable the call reverts and the marker is untouched (test_Claim_RevertsWhenTheHolderCannotBePaidAtAll, ArgusDividendTracker.t.sol, asserts the balance is still owed — PASS in the run above).
- **Breaks:** If the clear ran on the failure path, a stranger could hold a genuinely stranded holder in the dividend denominator indefinitely, diverting a fixed fraction of every future deposit into a hole (finding M-2's compounding half, per the contract's own note at :880-885).

### [info] verified=True

- **Claim:** Q4 — the question contains a false premise: there is NO authorisation check in either claim(address) to delete. The only guards are a zero-address reject (tracker only) and a zero-amount reject.
- **Evidence:** src/ArgusTaxProcessor.sol:396-407 has exactly one guard: `if (amountNative18 == 0) revert NothingToClaim();` (:398). src/ArgusDividendTracker.sol:804-825 adds `if (user == address(0)) revert ArgusErrors.ZeroAddress();` (:805). Each has a dedicated revert test that would fail if deleted: test_Claim_RevertsWhenNothingIsParked / test_Claim_RevertsWhenNothingIsOwed / test_Claim_RevertsOnTheZeroAddress — all PASS in the two runs above.
- **Breaks:** Reporting "the auth check is untested" would send a human looking for a check that does not exist; reporting "there is no auth check" without naming the design would read as a vulnerability. The authorisation here is structural — effects are keyed to the argument, not the caller.

### [info] verified=False

- **Claim:** Q4b — the meaningful mutant (swap the payee from the mapping key to msg.sender) WOULD be killed by existing tests. This is read from the assertions, not run: I am read-only and did not mutate the source.
- **Evidence:** test/unit/ArgusTaxProcessor.t.sol:902 test_ParkedCreator_ClaimIsPermissionlessButPaysOnlyTheOwner — `vm.prank(stranger)` then `processor.claim(creator)`, asserting `creator.balance == 475 ether` (:913, "the creator was not paid") AND `stranger.balance == strangerBefore` (:914, "the caller took the money"). test/unit/ArgusDividendTracker.t.sol:576 test_Claim_ReachesAHolderNoCappedPathCan — `vm.prank(bob)` (:584), `assertEq(tracker.claim(address(greedy)), 100 ether)` (:585), `assertEq(address(greedy).balance, 100 ether)` (:587), after asserting the premise that the capped path returns 0. Both files PASS as run above (12 and 11 tests).
- **Breaks:** If the assertion at ArgusTaxProcessor.t.sol:914 were ever weakened to only check the creator's balance, a payee-swap would still be caught by the greedy-holder test but a partial-diversion mutant would not. The kill is inferred from assertion text; only an edit-and-run proves it, which this brief forbids.

### [low] verified=True

- **Claim:** ArgusTaxProcessor.claim has no zero-address guard where ArgusDividendTracker.claim does. Inert today, because claimable[address(0)] can never be non-zero.
- **Evidence:** ArgusTaxProcessor.sol:396-398 has no ZeroAddress reject; ArgusDividendTracker.sol:805 does. The only two writers of `claimable[]` are :281 (`claimable[creatorWallet] += creatorAmt`) and :338 (inside _push, whose single call site is :324 with `treasury`). initialize rejects `treasury_ == address(0)` (:130-132) and rejects `cfg.creatorWallet == address(0)` whenever `cfg.creatorBps > 0` (:136-138). So claim(address(0)) reverts NothingToClaim rather than sending value to the zero address.
- **Breaks:** If a later change gave _push a caller-supplied destination, claim(address(0)) would zero the books and burn the value while returning success — the same shape as the claimTo(address(this)) footgun that ArgusTaxProcessor.sol:378 was added to close.

### Could not check

- Mutation testing: the brief is read-only, so I could not edit ArgusTaxProcessor.sol/ArgusDividendTracker.sol to swap the payee and observe the failure. Finding 10's kill is read from the assertion text at ArgusTaxProcessor.t.sol:914 and ArgusDividendTracker.t.sol:587, not executed.
- Fork tests: I ran only the two unit files (test/unit/ArgusTaxProcessor.t.sol, test/unit/ArgusDividendTracker.t.sol, --match-test Claim). The fork suites that also drive claim(address) — test/fork/ArgusShadowCrank.t.sol:663/740/1009/1018/1233/1583, ArgusPortalLifecycle.t.sol:686, ArgusLifecycle.t.sol:237 — need an Arc mainnet RPC and were not run. I did not run the full suite.
- Chain state: I made no RPC calls. I cannot say whether any live ArgusPortal token currently has a non-zero claimable[creatorWallet] waiting on a human, nor whether any live v3/v4/v4hooked locker actually has an IN_KIND reward tracker in its creator slot today — the refusal at plan.mjs:264 is a code path I read, not one I observed firing.
- Deployed bytecode: I did not check that the live ArgusTaxProcessor impl (DEPLOYED.md:12, 0x300469B1A69903239048880AEe87bB64d51317Bc) or tracker impl (:13) reproduce from this source. Given the standing 64-bytes-of-metadata caveat, the on-chain claim(address) is asserted from src, not from runtime code.
- The numbering "handoff item 6.2": HANDOFF.md in this repo has six sections and no sub-numbering (section 6 is at :116, "What must never reach the web host"), and no document in the repo contains the sentence "becomes FALSE the day Portal #5 ships" (grep across all .md, .mjs, .sol). I could not locate the prior note itself, so I answered the four questions as posed and tested the premise independently.

---

## AREA: The virtual bonding curve on the Argus V4 hooked line (src/libraries/ArgusV4Curve.sol), audited read-only at /tmp/arcmain/contracts-ark, branch arc-chain @ 8f90c1b

**Blocking:** False

**Headline:** The curve is present, linked and executed on every launch, but it is NOT a virtual bonding curve and never was one: it is single-sided concentrated-liquidity math, and this tree rebuilds the library byte-for-byte to the exact address the live Portal #4 links (0x307a733a...).

### [info] verified=True

- **Claim:** The curve library exists, is imported by exactly one production contract, and the launch path reaches it on every launch. src/ArgusV4HookedPortal.sol is the only production importer; ArgusV4HookedPortal.launch -> _openPool calls ArgusV4Curve.tickForFdv twice (start tick and bond tick) and _mintCurve calls ArgusV4Curve.liquidityForWholeSupply. It is not orphaned and it is not dead code.
- **Evidence:** Import at src/ArgusV4HookedPortal.sol:24. Call sites at src/ArgusV4HookedPortal.sol:1399 (tickStart), :1409 (tickBond), :1459 (liquidityForWholeSupply), :1916 (alignToSpacing forwarder). `grep -rn ArgusV4Curve --include=*.sol src/ test/ script/` returns exactly these plus the library itself, test/fork/ArgusV4HookedLine.t.sol:27 and test/utils/ArgusV4HookedPortalHarness.sol:5. No other src/ contract imports it.
- **Breaks:** If this were wrong the launch path would be running some other pricing code and the library would be a decoy; every conclusion below about what prices a launch would be about the wrong bytes.

### [info] verified=True

- **Claim:** The VIRTUAL RESERVE CONCEPT DOES NOT EXIST HERE AND NEVER DID. What the repo calls 'the curve' is a single-sided Uniswap v4 concentrated-liquidity position: the whole supply in ONE range, zero quote consumed. When the token is currency0 the range runs from tickStart up to MAX_USABLE_TICK; when it is currency1 it runs from MIN_USABLE_TICK down to tickStart. Price discovery is the pool walking that one range, not a reserve formula. In plain words: it is a one-sided wall of tokens starting at the launch price and running to the end of the tick space, and buying eats into it.
- **Evidence:** src/ArgusV4HookedPortal.sol:1454 comment on _mintCurve: 'The single-sided curve: the whole supply, one range, zero quote consumed, minted straight to the locker.' Range chosen at src/ArgusV4HookedPortal.sol:1440-1442: `(b.tickLower, b.tickUpper) = b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart)`. src/libraries/ArgusV4Curve.sol:147-172 liquidityForWholeSupply branches on orientation with 'Range entirely ABOVE spot, holding only currency0' / 'Range entirely BELOW spot, holding only currency1'. Mint is a real v4 ACTION_MINT_POSITION through positionManager (src/ArgusV4HookedPortal.sol:1476-1485).
- **Breaks:** If the owner believes a virtual-reserve curve is doing the pricing, they will reason about launch price impact, dev-buy slippage and the bond milestone with the wrong model. Every one of those is set by tick geometry here, not by a k=x*y invariant.

### [info] verified=True

- **Claim:** The four functions the owner named, in plain words: sqrtPriceX96FromFdv converts an FDV in USDC-6 against a supply into a v4 sqrt price (a ratio, Q128 sqrt shifted to Q96) and rejects anything outside v4's representable range; tickForFdv wraps it into TickMath.getTickAtSqrtRatio and snaps the result to the pool's tickSpacing; alignToSpacing is the snap itself (nearest multiple, with a separate branch for negatives because Solidity truncates toward zero); liquidityForWholeSupply solves for the uint128 liquidity of a single-sided range holding the entire supply. All four are pure tick/price arithmetic. None of them holds, tracks or updates a reserve.
- **Evidence:** src/libraries/ArgusV4Curve.sol:71-88 (sqrtPriceX96FromFdv), :115-123 (tickForFdv), :139-145 (alignToSpacing), :155-172 (liquidityForWholeSupply). Note :140-144 is the negative-half branch. The whole library touches no storage and declares no state variable - the file is 173 lines and contains only two errors, one constant Q96 (:52) and these four functions.
- **Breaks:** Mis-describing these as bonding-curve functions would hide that a launch's opening price is fully determined at mint time by supply and startFdvUsdc6, with no reserve to drift.

### [info] verified=True

- **Claim:** Git history shows the library was NEVER removed, renamed or gutted, and no virtual-reserve implementation was ever ripped out - it was born as concentrated-liquidity math extracted from the Portal. The pickaxe over ALL history for virtualReserve, virtualQuote, VIRTUAL_ and virtualToken across *.sol returns zero commits, and no *Bonding*/*BondingCurve* file was ever added or deleted.
- **Evidence:** `git log --all --oneline -S 'virtualReserve' -- '*.sol'` (and the same for virtualQuote, VIRTUAL_, virtualToken) all return empty. `git log --all --oneline --diff-filter=AD --name-only -- '*Bonding*' '*BondingCurve*'` returns empty. `git log --follow -- src/libraries/ArgusV4Curve.sol` returns exactly two commits: e5ab247 (A, added by extraction from the Portal) and 3807cd8 (M, grew when the bond milestone needed a second FDV-to-tick call site). `git log --diff-filter=D --all -- '*Curve*'` returns nothing.
- **Breaks:** If a virtual-reserve pad had once existed and been removed, the owner's worry would be justified and there would be a lost design to recover. There is not - the name 'curve' is the only inheritance from bonding-curve pads.

### [info] verified=True

- **Claim:** It is a PUBLIC (external) library: it is deployed separately and MUST be linked. The Portal's compiled runtime carries three 20-byte link placeholders for it, so the Portal reaches it by DELEGATECALL, not by inlining. An unlinked Portal cannot be deployed and a mis-linked one would revert on every launch.
- **Evidence:** All four functions are declared `public pure` (src/libraries/ArgusV4Curve.sol:72, :117, :139, :160) and the header at :30-35 states the choice explicitly. Hard proof from the artifact: `out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json` -> deployedBytecode.linkReferences contains `src/libraries/ArgusV4Curve.sol: {ArgusV4Curve: [{start:6892},{start:7116},{start:7745}]}` (3 x length 20), and bytecode.linkReferences the same at 9469/9693/10322. Cross-checks DEPLOYED.md:288-292, which records the live Portal 4 holding 3 occurrences of the library address in its on-chain runtime.
- **Breaks:** If it were internal/inlined, none of the deploy-time linking concerns below would exist. Because it is external, the library's address is welded into the Portal's runtime with no getter to read it back, exactly like ArgusV4DevBuy.

### [info] verified=True

- **Claim:** THIS TREE REPRODUCES THE LIVE CURVE LIBRARY EXACTLY. Compiling ArgusV4Curve on arc-chain @ 8f90c1b and computing its Foundry CREATE2 address gives 0x307a733ad8816827abd271ca5aa67c71e64d5c18 - the address DEPLOYED.md records live Portal #4 linking. ArgusV4DevBuy likewise reproduces to 0x45ac73afe111526dfe26a9378b26cbbd81918811. Since a CREATE2 address is a function of the init code, this is byte-for-byte init-code identity including the metadata trailer, not merely executable-byte identity.
- **Evidence:** Computed in-session: init code taken from out/ArgusV4Curve.sol/ArgusV4Curve.json bytecode.object (3,646 bytes), `cast keccak` -> 0xe8ad5ec0ae15bf99e43f8458c4cbe70363d345c8e1b18e35e21faf5f18adaf94, then keccak(0xff || 4e59b44847b379578588920ca78fbf26c0b4956c || bytes32(0) || that hash) -> last 20 bytes = 0x307a733ad8816827abd271ca5aa67c71e64d5c18. Target from DEPLOYED.md:288-290 and broadcast/DeployArgusV4Hooked.s.sol/5042/run-latest.json libraries entry. Same procedure on out/ArgusV4DevBuy.sol/ArgusV4DevBuy.json -> 0x45ac73afe111526dfe26a9378b26cbbd81918811, matching MEASURE_DEVBUY_LIBRARY_SHIPS.md:35.
- **Breaks:** If this were wrong, a Portal #5 deploy would silently land a NEW curve library at a new address and the hooked line would fork into two library versions. It does not - which is the strongest single piece of evidence that the curve has not been lost.

### [medium] verified=True

- **Claim:** A repo document states the opposite of the previous finding and is stale. MEASURE_DEVBUY_LIBRARY_SHIPS.md asserts that neither this branch nor origin/arc-chain reproduces the live library addresses, and specifically that origin/arc-chain builds ArgusV4Curve to 0xce4dc8e4...752d which holds zero bytes. That measurement was taken on commits 95f5602 / f8957e0; HEAD here is 8f90c1b, and on 8f90c1b both libraries reproduce exactly. Trust the computation, not the document: the computation is first-party and re-runnable from the command above, and the document self-labels as behind.
- **Evidence:** MEASURE_DEVBUY_LIBRARY_SHIPS.md:150-170, including 'Neither tree reproduces the live library address' and '(The sibling holds too: origin/arc-chain builds ArgusV4Curve to 0xce4dc8e4...752d, also empty, while Portal #4 links 0x307a733a...5c18.)'. The same file at line 30 says 'This branch is behind.' Local HEAD is 8f90c1b (git rev-parse HEAD); origin/arc-chain is 5e340aa - a different commit again.
- **Breaks:** An operator reading that document would conclude the curve library cannot be re-derived and would plan a Portal #5 deploy expecting to ship a fresh library. That plan is wrong and would produce a deploy run with a different transaction count than the one they rehearsed - see the nonce finding.

### [high] verified=True

- **Claim:** The number of transactions in a hooked deploy run is NOT constant, because Foundry skips a library whose CREATE2 address already holds code, and that shifts the Portal's nonce-derived CREATE address. Both libraries are now on chain at addresses this tree reproduces, so a Portal #5 run from this tree deploys ZERO library transactions where earlier runs deployed one. Scope: this breaks address PREDICTION and any PRE-MINED salt, not a live launch's hook salt, which is mined after the Portal exists.
- **Evidence:** broadcast/DeployArgusV4Hooked.s.sol/5042/: run-1788804973315.json has CREATE2 ArgusV4Curve at nonce 0x175 then Portal at 0x17b; run-1788806555761.json has NO library transaction (the same library was already on chain) and the Portal lands at 0x181 - one slot earlier in the run's sequence; run-1788814826910.json deploys a NEW curve address 0x307a733a at nonce 0x183 with the Portal at 0x189. In run-1788804973315.json the `libraries` array names ArgusV4DevBuy while `transactions` does not contain it, which is the skip behaviour visible directly.
- **Breaks:** If someone predicts the Portal #5 address by replaying a prior run's transaction count, they get the wrong address. Anything pinned to that predicted address - a pre-mined hook salt, a front-end config, a published address - is dead on arrival.

### [high] verified=True

- **Claim:** THE DEPLOY SCRIPT NEVER NAMES THE CURVE LIBRARY, AND THE RUNBOOK SAYS THERE IS ONLY ONE SUCH LIBRARY WHEN THERE ARE TWO. The script's preflight hashes the code at the linked ArgusV4DevBuy address against this tree's library and refuses a wrong one; there is no equivalent check for ArgusV4Curve, and the word ArgusV4Curve does not appear in script/ at all. The fix that gave DevBuy its guard landed BEFORE the curve library existed, so the curve never received it.
- **Evidence:** `grep -rn ArgusV4Curve script/` returns nothing (exit 1). The DevBuy guard is called at script/DeployArgusV4Hooked.s.sol:599 (`_assertDevBuyLibrary(address(ArgusV4DevBuy))`) with the body at :929-951, including the message 'the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy'. DEPLOY_V4.md:244-247: 'The hooked Portal has one permanent value that is not [a constructor argument]: ArgusV4DevBuy'. Ancestry confirmed topologically: `git merge-base --is-ancestor 9d7a746 e5ab247` returns 0, i.e. the guard commit 9d7a746 ('The deploy stops being blind to the library it delegatecalls') precedes e5ab247, which added ArgusV4Curve.
- **Breaks:** Under the documented procedure this is contained: DEPLOY_V4.md:250 says 'Do not pass --libraries at all', and with the flag absent Foundry links both correctly - which your reproduction result confirms. But an operator who passes --libraries anyway gets a loud preflight refusal for a wrong DevBuy and total silence for a wrong Curve, producing a Portal that reverts on every launch (or worse, delegatecalls a stranger's code) on its pricing path. The runbook's 'one permanent value' sentence is the line that would mislead them.

### [medium] verified=True

- **Claim:** EVERY TEST THAT EXERCISES THE CURVE IS A FORK TEST, AND NONE OF THEM RAN IN THIS ENVIRONMENT because ARC_RPC_URL is unset. No unit test calls the library. There is also no Curve analogue of the two DevBuy library tests, and because Foundry auto-links libraries in tests, nothing in the suite exercises a wrong or missing Curve link - the same blind spot the deploy script has.
- **Evidence:** Coverage is: HookedMathParityTest at test/fork/ArgusV4HookedSurface.t.sol:1370 - testFuzz_M1 asserts alignToSpacing parity against the frozen ArgusV4Portal's independently-compiled copy, testFuzz_M2 asserts liquidityForWholeSupply parity (the harness calls the library directly, test/utils/ArgusV4HookedPortalHarness.sol:118); test_B4 at test/fork/ArgusV4HookedLine.t.sol:2948 calls ArgusV4Curve.tickForFdv directly to search for a bond FDV that snaps onto the start tick and asserts TickRangeInvalid. All are under test/fork/. `echo $ARC_RPC_URL` -> unset. test/unit/DeployHookedDevBuyLibrary.t.sol and test/unit/ArgusV4DevBuyLibraryCost.t.sol exist; no ArgusV4Curve equivalent exists anywhere in test/unit/. I ran `forge test --no-match-path "test/fork/*"`: exit 0, all suites green, and no suite in the summary is named for the curve.
- **Breaks:** The curve's entire safety net depends on a mainnet fork being reachable. On a machine or CI runner without ARC_RPC_URL the suite goes green having tested none of the pricing math, and a mutation to alignToSpacing or liquidityForWholeSupply would ship unnoticed.

### [medium] verified=True

- **Claim:** sqrtPriceX96FromFdv - the function carrying the exact mulDiv overflow bound - is the least covered of the four. It has no direct parity test, because it is private in both Portals and takes a struct whose type differs between them. Its only coverage is end-to-end through two real launches, at a fuzz run count of TWELVE, which the test itself states is a real limit rather than a sweep.
- **Evidence:** test/fork/ArgusV4HookedSurface.t.sol:1464-1489: 'alignToSpacing and liquidityForWholeSupply are internal in both and are compared directly through two harnesses, and both are fuzzed (M1, M2). _sqrtPriceX96FromFdv is private in BOTH and takes a Built memory whose type differs between the two contracts, so it cannot be exposed without editing a frozen contract'; then 'THE RUN COUNT IS 12 AND THAT IS A REAL LIMIT, STATED RATHER THAN HIDDEN' with `forge-config: default.fuzz.runs = 12` on testFuzz_M4b_bothPortalsPriceEverySupplyAndFdvIdentically. The test the library's own NatSpec cites as its justification (test_U2_theMulDivPanicIsUnreachableFromLaunchsOwnBounds) lives at test/unit/ArgusV4Portal.t.sol:281 and drives the FROZEN Portal's private copy, not this library.
- **Breaks:** A divergence between the library's sqrtPriceX96FromFdv and the frozen Portal's copy that only shows up outside 12 sampled (supply, fdv) points would not be caught. The consequence of such a divergence is a launch opening at the wrong price.

### [info] verified=True

- **Claim:** THIS TREE IS NEWER THAN THE DEPLOYED LINE AND THE LIBRARY'S OWN EIP-170 RATIONALE IS NOW OUT OF DATE. ArgusV4HookedPortal compiles here to 17,594 bytes of runtime with 6,982 bytes of EIP-170 margin, whereas the live Portal #4 is 24,324 with 252. The difference is that the hook's creation code was extracted out of the Portal's runtime into a separate hookStore contract. The library's header still argues it exists because the Portal had 374 bytes of margin.
- **Evidence:** `forge build --sizes`: ArgusV4HookedPortal 17,594 runtime / 6,982 margin; ArgusV4Curve 3,593; ArgusV4DevBuy 4,604; ArgusV4TaxHook 5,175. Live figures from MEASURE_DEVBUY_LIBRARY_SHIPS.md:50 and DEPLOYED.md:524. The hookStore immutable is at src/ArgusV4HookedPortal.sol:393 with the constructor writing it at :870 and _hookInitCode reading it at :1822-1829; test/utils/ArgusV4HookedPortalHarness.sol records 'EXTRACTED 2026-09-08'. The library header's margin claims are at src/libraries/ArgusV4Curve.sol:12-21.
- **Breaks:** Nothing at runtime - the library is still linked and still called. But anyone deciding whether the curve could now be folded back into the Portal will read a stale justification. Separately, do not read the `forge build --sizes` exit code 1 as a production failure: I enumerated every artifact's deployedBytecode and the ONLY contracts over 24,576 bytes are test contracts (DeployV4HookedPostflightTest, HookedMathParityTest and similar). No production contract is over the limit.

### [low] verified=False

- **Claim:** The Portal's own _alignToSpacing wrapper has no caller inside the Portal, so it is optimised out of the deployed runtime; the launch path reaches alignToSpacing from INSIDE the library, via tickForFdv. This is why there are 3 link placeholders for 4 source call sites - the three that survive are the two tickForFdv calls and the one liquidityForWholeSupply call.
- **Evidence:** `grep -n _alignToSpacing src/ArgusV4HookedPortal.sol` returns only :185 (a comment) and :1915 (the definition) - no call site. tickForFdv calls alignToSpacing internally at src/libraries/ArgusV4Curve.sol:120. Corroborated by DEPLOYED.md:288-292 recording exactly 3 occurrences of the library address in live Portal #4's runtime. The placeholder-to-call-site attribution is inference from those two facts, not something I disassembled.
- **Breaks:** If wrong, the count of delegatecalls per launch is off by one - a gas-accounting detail, not a correctness one. Worth flagging because the library's NatSpec at :130-138 argues the parity fuzz and the launch path 'all reach the same bytes'; that holds for the library body, but the Portal's own wrapper is not on the launch path, so the parity test's value comes from driving the library, not from driving the Portal's copy.

### Could not check

- ARC_RPC_URL is unset in this environment, so I ran NOT ONE fork test - and every test that exercises the curve is a fork test (HookedMathParityTest M1/M2/M4/M4b in test/fork/ArgusV4HookedSurface.t.sol, test_B4 in test/fork/ArgusV4HookedLine.t.sol). I verified those tests exist and read what they assert; I did not observe them pass. The non-fork suite I did run (forge test --no-match-path "test/fork/*") is green but touches none of this math.
- I could not read chain state. The CREATE2 match at 0x307a733ad8816827abd271ca5aa67c71e64d5c18 proves this tree's init code is byte-identical to whatever produced that address; it does NOT prove that address currently holds that code on Arc mainnet. A `cast code 0x307a733a... --rpc-url arc` (expect 3,593 bytes) is the one command that closes this, and a human with an RPC should run it before a Portal #5 deploy.
- I could not verify the claim that live Portal #4 has launched 19 tokens, or that the live Portal runtime is 24,324 bytes. Both come from MEASURE_DEVBUY_LIBRARY_SHIPS.md:50, a repo document - and I found that same document to be stale on the neighbouring question of library reproduction, so treat its figures as unconfirmed.
- out-census-prove/ contains no ArgusV4Curve.sol while out-mutants/ does. I could not date the reproducibility census, so I cannot say whether the curve library was ever inside the scope of the byte-for-byte census the handoff refers to. If it was not, its reproduction result is new information rather than a re-confirmation.
- Local arc-chain is at 8f90c1b and origin/arc-chain is at 5e340aa - different commits. I audited the local checkout only and did not diff contracts-ark between the two, so I cannot say whether the curve library or the deploy script differ upstream.
- I did not disassemble the Portal's runtime to confirm which three call sites the surviving link placeholders correspond to; that attribution is inference from the absence of a _alignToSpacing caller plus DEPLOYED.md's on-chain occurrence count.
- READ-ONLY was respected throughout: no .sol, script or test was created, edited or deleted, nothing was broadcast or deployed, and no commit was made. The only writes were to the session scratchpad (working notes at $TMPDIR/curve_audit_notes.txt) and to out/ + cache/ as a side effect of forge build and forge test.

---

## AREA: script/DeployArgusV4Hooked.s.sol — the hooked-line deploy script (handoff item 6.5)

**Blocking:** True

**Headline:** The handoff is stale — the script exists, deploys the hooked line in forced order, and reads back all ten Portal immutables plus four source-pinned clone identities off the chain (74/74 fork tests green at HEAD) — but of the two permanent DELEGATECALL libraries the linker bakes into the Portal, only ArgusV4DevBuy is guarded: the string "Curve" appears zero times in the script, the 74-test rehearsal, the mutation table, the design doc and the operator runbook.

### [high] verified=True

- **Claim:** ArgusV4Curve is a second permanent DELEGATECALL library baked into the Portal's runtime at three call sites, and NOTHING in the deploy path names it. ArgusV4DevBuy gets a full identity guard (code presence + PUSH20-splice + extcodehash against locally compiled runtime) in the preflight; ArgusV4Curve gets nothing: not imported, not asserted, not printed, not tested, not mutated, not in the runbook.
- **Evidence:** Compiled artifact out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json deployedBytecode.linkReferences = {"src/libraries/ArgusV4Curve.sol":{"ArgusV4Curve":[3 x 20-byte sites]},"src/libraries/ArgusV4DevBuy.sol":{"ArgusV4DevBuy":[2 x 20-byte sites]}} (ran `forge build --skip test`, then read the JSON). All ArgusV4Curve functions are `public` (src/libraries/ArgusV4Curve.sol:71 sqrtPriceX96FromFdv, :115 tickForFdv, :139 alignToSpacing, :155 liquidityForWholeSupply), so it is a deployed library, not inlined. Guard for the other one: script/DeployArgusV4Hooked.s.sol:16 (import), :599 (_assertDevBuyLibrary(address(ArgusV4DevBuy)) as preflight P13), :929-961 (the guard body). `grep -c Curve` returns 0 for script/DeployArgusV4Hooked.s.sol, test/fork/DeployArgusV4HookedScript.t.sol, test/unit/DeployHookedDevBuyLibrary.t.sol, tools/v4-hooked-deploy/mutants.json, ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md and DEPLOY_V4.md.
- **Breaks:** A run carrying `--libraries src/libraries/ArgusV4Curve.sol:ArgusV4Curve:<any address>` deploys a Portal permanently wired to arbitrary code that computes every pool's opening price (tickForFdv) and the whole-supply LP range (liquidityForWholeSupply), executing with the Portal's storage and balance. The preflight says nothing, the postflight says nothing, and all 74 rehearsal tests stay green because none of them passes the flag. This is exactly the measured DeaDBeef scenario that motivated the DevBuy guard, on the other library. No setter, no owner, no upgrade path.

### [high] verified=True

- **Claim:** The guard covers one library because it was written when there was only one. `9d7a746` ("The deploy stops being blind to the library it delegatecalls") added _assertDevBuyLibrary; `e5ab247` created src/libraries/ArgusV4Curve.sol afterwards, in a commit that also edited the deploy script — and neither the guard, the report block, nor the runbook was extended. This is the brief's "clean merges are the dangerous ones" pattern, instantiated.
- **Evidence:** `git merge-base --is-ancestor 9d7a746 e5ab247` returns 0 (guard predates the library). `git show --stat e5ab247 | grep -i curve` shows `contracts-ark/src/libraries/ArgusV4Curve.sol | 111 ++++++` (file created). `git log --oneline -- script/DeployArgusV4Hooked.s.sol` lists both 9d7a746 and e5ab247. Both dated 2026-09-07.
- **Breaks:** If the pattern is not named, the next EIP-170 extraction adds a third linked library the same way and the guard silently covers a shrinking fraction of the Portal's permanent DELEGATECALL surface.

### [high] verified=True

- **Claim:** DEPLOY_V4.md §2.1.2 — the operator's instructions for the one build flag that can silently ruin the deploy — states there is exactly ONE such library. That is false at HEAD.
- **Evidence:** DEPLOY_V4.md:244-246: "Everything §6 tells you to read back is a **constructor argument**. The hooked Portal has one permanent value that is not: `ArgusV4DevBuy`". ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md:180 repeats it as "The eleventh permanent value", singular. DEPLOYED.md:284 contradicts both with a section titled "### The eighth: `ArgusV4Curve`" listing two live addresses.
- **Breaks:** An operator who decides to pin libraries (e.g. to reuse the two already on Arc and save a transaction, which the third deploy effectively did) writes the flag for DevBuy only, or writes both from a wrong source, and the instructions give no reason to check the second one.

### [high] verified=True

- **Claim:** Passing `--libraries` at all silently moves the hook's creation-code hash, and _assertHookProvenance structurally cannot detect it because both sides are compiled in the same process. Verified empirically on this tree, not taken from the runbook.
- **Evidence:** Baseline: `forge build`, keccak of out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json bytecode.object = 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae, 6,078 bytes. Rebuilt the same file with `--libraries src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy:0x...DeaDBeef` into a scratch --out: still 6,078 bytes, hash 0xbf6fef548310bb1d13ac532f4b64af5777946f5ba3c6d62f41b6e721a4649512, and metadata.settings.libraries went from {} to {"src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy":"0x...deadbeef"}. ArgusV4TaxHook neither imports nor uses that library. Script guard: script/DeployArgusV4Hooked.s.sol:1109-1147 rebuilds the hash from `type(ArgusV4TaxHook).creationCode` in the same compilation, so both sides move together.
- **Breaks:** A deploy carrying the flag prints a provenance block that is internally consistent and does not match the line's recorded hash. Byte length is identical (6,078 both ways), so the length figure beside the hash in DEPLOYED.md cannot discriminate. The only instrument is a human comparing the printed hash against the previous record.

### [medium] verified=True

- **Claim:** tools/v4-hooked-deploy/verify-hook-provenance.mjs — cited in the script as the thing that re-derives the printed provenance hash from the recorded settings and committed source — does not exist anywhere in the tree.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:1413 says "`tools/v4-hooked-deploy/verify-hook-provenance.mjs` re-derives the hash below from the recorded settings and the committed source". `ls tools/v4-hooked-deploy/` returns exactly mutants.json, prove-deploy-mutants.mjs, prove-restore-safety.sh. `find . -name 'verify-hook-provenance*' -not -path './lib/*'` returns nothing.
- **Breaks:** The provenance block is the whole record on a chain where source verification is impossible, and the only claimed independent re-derivation path for it is a missing file. A future verifier follows the citation and finds nothing.

### [medium] verified=True

- **Claim:** ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md is stale on a load-bearing reviewed number: it instructs the operator to confirm a dev-buy ceiling of 2000, and the script at HEAD ships 10000, which disables the supply cap entirely.
- **Evidence:** ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md:134 heading: "🔴 `INTENDED_DEV_BUY_MAX_BPS` is 2000 and nobody has reviewed that number", and :148 "Before the first broadcast, confirm 2000 or change it". script/DeployArgusV4Hooked.s.sol:414: `uint16 internal constant INTENDED_DEV_BUY_MAX_BPS = 10_000;`. The script's own reasoning (:391-437) says 10000 makes the guard `tokensOut > supply` unreachable, and _reportByHand item 7 (:1483-1494) prints this at run time.
- **Breaks:** A reviewer who reads the design doc as the specification concludes the deploy is capped at 20% of supply when the creator is in fact bounded only by DEV_BUY_MAX_TICK_MOVE (4.00x price travel). The script itself is correct and loud about it; the doc is what is wrong.

### [medium] verified=True

- **Claim:** The four ARGUS_V4_DEPLOY_SCRIPT_* documents do not describe this script. They cover the HOOKLESS script/DeployArgusV4.s.sol — five contracts, ARGUS_V4_LOCKER_TREASURY_BPS. The handoff's suggestion that they might make it stale is misplaced; the hooked script's own doc is ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md.
- **Evidence:** ARGUS_V4_DEPLOY_SCRIPT_REPORT.md:4-6: "`script/DeployArgusV4.s.sol` deploys the five v4 contracts". ARGUS_V4_DEPLOY_SCRIPT_VERIFICATION.md:5: "The intended `ARGUS_V4_LOCKER_TREASURY_BPS` is 1000" — a name the hooked script does not use (it reads ARGUS_V4_HOOKED_TREASURY_BPS, script:472-494). ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md:1: "# The v2 deploy script: `script/DeployArgusV4Hooked.s.sol`".
- **Breaks:** Reviewing the hooked deploy against the hookless line's report, remediation and verification passes a script those documents never examined, including the two arguments (splitterImpl, devBuyMaxBps) and the whole hook surface that do not exist on the hookless line.

### [medium] verified=True

- **Claim:** The script's header undercounts the deploy: it says six `new` expressions are six transactions. The real count is 6, 7 or 8 depending on whether the two CREATE2-deployed libraries already exist on chain — and the Portal's CREATE address, which every hook address is mined against, shifts with that count.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:144 "Six `new` expressions are six transactions" and :176 same claim. Broadcast records under broadcast/DeployArgusV4Hooked.s.sol/5042/dry-run/: run-1788804842555.json has 7 txs, tx 0 = CREATE2 ArgusV4Curve; run-1788806486389.json has 6 txs and NO library tx while still linking both (libraries field names 0x4eC616… and 0x45Ac73…); run-latest.json has 7 txs, tx 0 = CREATE2 ArgusV4Curve at a DIFFERENT address 0x307a733a…. DEPLOYED.md:602-605 confirms: "Six, not seven: the two delegatecall libraries were already on chain at the same CREATE2 addresses from the previous run".
- **Breaks:** An operator budgeting gas or reconciling the broadcast file against the runbook sees a transaction count that does not match, and the Portal lands at a different address than a nonce projection based on six would predict. Nothing is corrupted, but the deploy record and the instructions disagree about what happened.

### [medium] verified=True

- **Claim:** The report block prints six addresses and omits every permanent contract that is not one of the six: both linked libraries and the hook-code store the Portal's constructor CREATEs. On Arc, where source verification is impossible, that report is the deploy's only provenance and it is transcribed straight into DEPLOYED.md.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:1347 `console2.log("-- the six addresses --")`, followed by six addresses and six runtime extcodehashes (:1348-1362); no library address and no store address anywhere in _report (:1319-1496). The store: src/ArgusV4HookedPortal.sol:393 `address private immutable hookStore;` — private, no getter (grep for hookStore returns only :393, :870, :1829) — deployed by raw CREATE in _deployHookStore (:921-936). DEPLOYED.md:240 leads with the same finding: "## A LINE IS EIGHT CONTRACTS, AND THE DEPLOY SCRIPT PRINTS SIX", and :244-248 says every address table in that file inherits the omission.
- **Breaks:** The deploy record is incomplete at the moment it is written and has to be reconstructed by hand afterwards, which DEPLOYED.md has now done four times. The store's CONTENT is proven at deploy time (the Portal's constructor round-trips it and _assertHookProvenance reads through it), so this is a record gap rather than a correctness gap.

### [medium] verified=True

- **Claim:** The treasury address is the only one of the three human-chosen permanent values with no reviewed-constant double entry. treasuryBps and devBuyMaxBps each get an INTENDED_* constant checked in preflight and read back twice in postflight; treasury is compared against the env input only.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:732 `require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_HOOKED_TREASURY")` — c.treasury comes from vm.envAddress at :473. Contrast :376 INTENDED_TREASURY_BPS and :414 INTENDED_DEV_BUY_MAX_BPS, each checked at :557 and :568 (preflight) and again at :741 and :752 (postflight). The script concedes it at :1471-1473 (_reportByHand item 1: "nothing on chain checks it").
- **Breaks:** A mistyped ARGUS_V4_HOOKED_TREASURY deploys green. It takes 10% of both revenue streams forever with no setter. Disclosed in the run output, so it is a known residual rather than a hidden one — but a reader who takes the header's "every assertion reads back off the deployed contract" at face value will not notice that one of the three permanent choices is only echo-checked.

### [info] verified=True

- **Claim:** The postflight is genuinely chain-reading, not decoration, and it is source-pinning only as a PAIR. _assertPortalArguments proves the Portal points at the contracts this run created; _assertImplementations proves those contracts are this repository's compiled source. Neither alone pins source.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:701-757 reads all ten immutables off the deployed Portal (p.poolManager(), p.positionManager(), p.stateView(), p.tokenImpl(), p.lockerImpl(), p.splitterImpl(), p.quoteAsset(), p.treasury(), p.treasuryBps() twice, p.devBuyMaxBps() twice). :822-921 pins each clone target three ways, the load-bearing one being `d.lockerImpl.codehash == keccak256(type(ArgusV4HookedLocker).runtimeCode)` and the same for tracker, launchConfig and splitter. :762-798 cross-reads token vs Portal. :1109-1147 asks the deployed Portal for hookInitCodeHash and rebuilds it locally. :1150-1209 proves predictHook answers both ways live. Ran `forge test --match-path 'test/fork/DeployArgusV4HookedScript.t.sol'` against live Arc: 74 passed, 0 failed, including 26 negative controls test_C2..test_C9c each armed on the exact revert message of one assertion, and test_D1..D3 launching a token end to end through the Portal the script built.
- **Breaks:** Nothing — this is the answer to the area's headline question and it is yes. Recorded so the gaps above are read against what is actually present rather than against an assumed absence.

### [info] verified=True

- **Claim:** The tree at HEAD still reproduces the live Portal #4's hook creation code exactly, and the three recorded compiler settings are pinned to the artifact by a test that passes.
- **Evidence:** keccak256 of out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json bytecode.object (via `cast keccak`) = 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae, 6,078 bytes — byte-identical to the block recorded for the live Portal 0xa36c443A797771Df82533B8B4A86F0AFfd970862 at DEPLOYED.md:703-709. Ran `forge test --match-test 'test_F2|test_F3'`: both PASS; test_F2_theRecordedCompilerSettingsAreTheOnesTheArtifactWasBuiltWith reads out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json (test/fork/DeployArgusV4HookedScript.t.sol:2336-2337) and test_F3 logged the same hash from a third source.
- **Breaks:** Nothing. This is the positive control for the provenance machinery: SOLC_VERSION/EVM_VERSION/OPTIMIZER_RUNS at script:301-303 are hardcoded strings printed verbatim, and test_F2 is what stops them drifting from the build. It is a fork-suite test, so it only protects a run that executes it — `forge script` does not run tests.

### [medium] verified=True

- **Claim:** No git commit hash is a script output. The hook creation-code hash pins the hook's compilation unit only — not the Portal, not the two libraries, not the four clone implementations. The only commit record is forge's own broadcast artifact.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:1416-1447 (_reportHookProvenance) prints keccak of the hook creation code plus SOLC_VERSION, EVM_VERSION, OPTIMIZER_RUNS and the Portal address — no SHA, no source digest, no per-contract creation-code hash. _reportAddresses (:1345-1366) prints runtime extcodehashes for the six, which do not carry the creation-time metadata. The broadcast JSONs do carry it: run-latest.json has "commit": "1c18671"; earlier runs d3ece2a, 97aba10, e5ab247, 6cb6176.
- **Breaks:** "Which commit produced this Portal" survives only in broadcast/, a directory that is a build artifact rather than a deliverable. The script could read the truth instead of asserting it: foundry.toml already grants fs_permissions read on ./out, so the deploy could print the artifact's own metadata.settings rather than three constants a test has to police.

### [low] verified=True

- **Claim:** POOL_FEE and TICK_SPACING get no reviewed-constant double entry in the script, unlike the hook flag mask and the two bps values. They enter the provenance preimage read off the Portal itself, so that equality can never detect a wrong value.
- **Evidence:** src/ArgusV4HookedPortal.sol:252-253 `uint24 public constant POOL_FEE = 10_000; int24 public constant TICK_SPACING = 200;`. script/DeployArgusV4Hooked.s.sol:1123-1124 feeds `p.POOL_FEE()` and `p.TICK_SPACING()` into the locally rebuilt hash — both sides therefore come from the Portal. Contrast the reviewed-literal pattern at :247 HOOK_FLAGS_REQUIRED = 0x2044, asserted against the library at :580-583. Partial mitigation on chain: the Portal's constructor checks POOL_FEE against TOTAL_FEE_FLOOR_BPS and the dynamic-fee flag, and checks tick divisibility (src/ArgusV4HookedPortal.sol:810-818); TICK_SPACING is the weaker of the two, guarded only by that divisibility.
- **Breaks:** A changed TICK_SPACING would deploy green and open every pool on this line at a different granularity forever, with the PoolKey frozen. The Portal's own divisibility check is satisfied by many wrong values. Not reachable without a reviewed source edit, which is why this is low rather than high.

### [info] verified=True

- **Claim:** _assertOwnRegistry cannot fail on any run of this script and is not a defect — the guarantee is structural. Recorded so it is not mistaken for a live control.
- **Evidence:** script/DeployArgusV4Hooked.s.sol:1055-1066 samples msg.sender and c.treasury against a registry created five transactions earlier by `new ArgusV4LaunchConfig()` at :636, with no env surface and no reuse path in the file. The script says so itself at :1041-1053 ("population-zero is not verifiable on chain… this is what would notice if somebody added one"). The 8-salt refusal walk at :1194-1205 is separately fine: a false pass needs (1/16384)^8.
- **Breaks:** Nothing today. It becomes a real control the day someone adds an ARGUS_V4_HOOKED_LAUNCH_CONFIG env variable, which is what it is there for.

### Could not check

- Whether a Curve decoy is actually accepted end to end. I proved the absence of any Curve reference by grep (0 hits in the script, the 74-test rehearsal, the mutation table and both docs), which is conclusive that no assertion can mention it, but I did not run a --libraries Curve decoy through the deploy rehearsal to watch it pass green. That is the equivalent of the measured DeaDBeef experiment and it would settle severity definitively. It is a read-only experiment (forge test with a flag, no broadcast) and a human should run it before deploying Portal #5.
- Nothing was broadcast, simulated against live Arc, or read off a deployed Portal. Every mainnet address, extcodehash and library address I cite comes from DEPLOYED.md and from broadcast/DeployArgusV4Hooked.s.sol/5042/dry-run/, not from an RPC call I made.
- The Portal's deployed runtime was not disassembled to read the linker's PUSH20 bytes back out. The script's own header concedes it does not do this either (script:919-928); I confirmed the offsets exist in the artifact's linkReferences but did not compare them against on-chain code. So "the deployed Portal is linked to the library the script checked" remains a property of forge's linker on both our parts.
- The mutation harness (tools/v4-hooked-deploy/prove-deploy-mutants.mjs, 30k mutants.json) was not run. The claim that 34 assertions have been shown to fire, and that 7 of them are masked, is the design doc's measurement, not mine. I did verify the 26 negative controls in the fork suite pass.
- Whether the four already-deployed Portals on Arc are consistent with the current tree beyond the hook creation-code hash, which I did check and which matches Portal #4 exactly. Portal runtime cannot be hashed locally for comparison because it carries immutables, so `type(X).runtimeCode` is not available for it — the same reason the script cannot assert the Portal's own identity.
- DEPLOY_V4.md and the other ~40 markdown files were read only where they bear on this area (§2.1, §2.1.2, the provenance blocks, the library sections). I did not audit them as a whole.

### Verdict stands=False

- Their literal facts check out, but the finding does not survive its own failure scenario.

VERIFIED (I opened all of it):
- plan.mjs:264-265 does emit "claim() pays msg.sender and the tracker cannot call it" unconditionally inside the mode===2 branch (plan.mjs:255-270).
- inspectCreatorRoute (plan.mjs:152-300) sends only creator(), mode(), payoutAsset(), and L.parkedSel. SEL in tools/keeper/lib/abi.mjs:190-290 contains no claim() selector at all, so the keeper never sends claim() anywhere in the tree (grep of tools/keeper/ confirms).
- Three kinds only: lines.mjs:375, :414, :444, frozen at :611, and all three subjects pay msg.sender: ArgusFeeLocker.sol:442-451, ArgusV4FeeLocker.sol:648-657, ArgusV4HookedSplitter.sol:1955-1976. None of the three has a sweep, rescue, owner or claimTo (I listed every non-view external on each).

WHY IT STILL FAILS:

1. The consequence they name cannot occur. This repo already ships two permissionless claim(address): ArgusTaxProcessor.sol:396-407 and ArgusDividendTracker.sol:804-817. Both do `account.call{value:}("")` and then `revert PayoutFailed()` when it fails. The mode===2 branch fires only when the creator's receive() reverts on native (ArgusV4RewardTracker.sol:766-768, NativeNotThePayoutAsset). So a future line with a permissionless claim(address) would revert on exactly the creator this branch is about: the money stays unrecoverable, the message stays substantively true, and refusing stays the correct action. claimTo(destination) does not rescue it either, since it pays msg.sender's balance and the tracker cannot originate a call. The finding has no failure mode, so "conditional today, not live" overstates it: it is not conditional, it is unreachable.

2. The clause is not a decision predicate. strands:true is set by `mode === 2` at plan.mjs:255-260, which the keeper DOES probe. keeper.mjs:411 only pushes route.why into `problems`, and planCollect gates on ctx.creatorRoute.strands (plan.mjs:373). Nothing parses the sentence. "Becomes both false AND the wrong action" does not follow: a stale prose clause cannot change the action when the action is driven by a value that is probed.

I could not check the deployed bytecode of any live splitter or locker against these sources, so all three "pays msg.sender" readings are from repo source on arc-chain at 8f90c1b, not from chain.
- CORRECTION: Correct statement: the mode===2 message contains an unprobed source-derived clause, but it is inert (nothing branches on it) and its hypothesized failure shape cannot strand-then-recover. Not a finding as written.

What they should have checked instead, and what IS live. On the v4hooked line the creator share no longer goes through a push at all. ArgusV4HookedSplitter.sol:1611 calls _accrueQuote(creator, forNamed); _accrueQuote is defined at :1901-1905 and documented at :1845-1846 as "Credit a named recipient's quote share to claimableQuote6 and send nothing. claim is the only way out." _pushQuote has exactly one call site, the treasury, at :1134. The file records the change itself at :326-331 ("This said two (treasury, creator) and the creator half stopped being true when the creator moved to claim-only"). The commit is c107393, and it IS an ancestor of arc-chain HEAD (checked with git merge-base --is-ancestor).

Consequence for the message they audited: its MECHANISM is stale on the hooked line ("Its receive() REVERTS on native, the push never reverts, so every creator share parks") since the parking there has nothing to do with receive() or a push, but its CONCLUSION is still conservatively right, so the refusal is not broken.

Consequence for the OTHER branch, which is the real defect: plan.mjs:199-209 returns ok:true, strands:false for any contract creator that fails the two-sided tracker probe, and the comment at :247-252 justifies that with "the creator can call claim() themselves and be paid at full gas." Under claim-only the requirement on the hooked line rose from "can accept a transfer" to "can make a call". The splitter names this exact hazard at :1885-1892 ("a creator address that can RECEIVE but cannot ORIGINATE a call was paid automatically under the push and is now permanently unable to be paid at all"), and establishes reachability at :1888 ("The Portal does not require an EOA"). So a contract creator on the hooked line that can receive but not originate is permanently stranded and the keeper reports strands:false and cranks. That is a live false negative on the only line with a tax, which is strictly worse than the conditional false positive they reported.

Two further notes. plan.mjs:238-240's premise sentence for the whole section ("The hooked splitter pushes the creator share with to.call{value:} under a 100,000 gas stipend and parks to claimableQuote6 when that call fails") is stale for the same reason and should be corrected in the same edit. Separately, and outside this claim: _pushToken has exactly two occurrences in ArgusV4HookedSplitter.sol, its definition at :1908 and a comment at :330; I did not trace where the burn and dividend token legs actually go, so I state only the textual fact.

All of this is unaffected by the shared-type extraction re-mining the hook salt: the salt changes the Portal and hook addresses, not claim() or _accrueQuote semantics.

### Verdict stands=False

- Refuted on three independent grounds, two of them empirical.

1. A PRODUCTION CALL SITE EXISTS. Their grep never left contracts-ark/. The caller is the web app in the SAME repo (/tmp/arcmain, one git toplevel) on the SAME branch (arc-chain), tracked and clean:
- ark-web/components/FeeClaimCard.tsx:944 -> wc.writeContract({address: processor, abi: processorAbi, functionName: "claim", args: [creator]})
- ABI at :61 "function claim(address) returns (uint256)"
- handler claimTax at :913, mounted at :1130 <TaxClaim ... onClaim={claimTax} />, card rendered at ark-web/app/token/[address]/page.tsx:1585 (PanelSwitch.tsx:37 says it is always mounted)
- the "monitor" they say does not exist is at :587, functionName "claimable", args [creator], rendered as "Tax earned, ready to claim" (:212)
- processor = found.launch[6] (:499), the per-launch clone
They also missed tools/sweep.mjs (they grepped only tools/keeper/), which classifies claim-based launches at :1180-1192 and probes for the parking build at :1944-1956.

2. THE HARM IS EMPIRICALLY FALSE ON THE DEPLOYMENT THEY CITE. Parking landed in commit c29d309, 2026-09-04: `- _push(creatorWallet, creatorAmt);` became `+ claimable[creatorWallet] += creatorAmt;`. The live impl 0x300469B1A69903239048880AEe87bB64d51317Bc was deployed 2026-09-02 (DEPLOYED.md:5). Verified on chain against rpc.arc-scan.org: `cast code 0x300469B1...` contains ZERO occurrences of topic0("CreatorFeeAccrued(address,uint256,uint256)") = 0x45cb7ec72f7443eaebb3b3f746718ce89ef9c374320399f109e267630af8c228. The live processor is a PUSH build. `claimable(0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4)` on the ARGUS launch's live clone 0x863a810de5D1b9AB8E853DBB6218fabfA5Fc6d61 reads 0 at head. Nothing is accruing. FeeClaimCard.tsx:562-566 says the same thing and says it was "Verified against both live processors."

3. WRONG LINE. "ArgusPortal is live on Arc with 1 token" describes a superseded deploy. DEPLOYED.md:591 and :679: the current line is the BOND MILESTONE hooked Portal 0xa36c443A... with 21 tokens; the v3 Portal they cite holds 1. On the hooked line the creator's parked path is ArgusV4HookedSplitter.claim() with NO argument, paying msg.sender (src/ArgusV4HookedSplitter.sol:1955), so claim(address) is not that line's path at all. The site wires that separately at FeeClaimCard.tsx:882.

CONCEDED: their keeper grep is accurate. No off-chain automation calls claim(address). But that is documented design, not a gap: src/ArgusTaxProcessor.sol:252-278 and src/interfaces/IArgusTaxProcessor.sol:58-65 state the park is a permissionless, user-initiated product decision, explicitly not a safety measure and explicitly not something a keeper waits on.

VERIFIED vs INFERRED: verified in-repo (all file:line above, git log, git show, git ls-files, git status) and on chain (cast code, cast call against rpc.arc-scan.org, launches(token) word 6 = 0x863a810d... matching the clone I probed). INFERRED: that the bundle serving argus-production-f856.up.railway.app is at this commit. I checked the repo, not the deployed bundle. NOT CHECKED: forge build / forge test were not run; nothing in this claim turns on compilation. I edited nothing.
- CORRECTION: CORRECTED CLAIM: A production call site for claim(address) exists and is mounted, but it is gated behind a build probe that is false on every live launch, and the harm story is inverted: no live processor parks creator fees at all.

What is true: ark-web/components/FeeClaimCard.tsx:944 calls processor.claim(creator) permissionlessly, so any visitor can deliver a creator's parked tax, and :587 reads claimable(creator) and prints it as a dollar figure. No keeper calls it, by design (ArgusTaxProcessor.sol:252-278).

What is false: creator fees are not accruing anywhere. The parking build has never shipped. Live impl 0x300469B1 (deployed 2026-09-02) predates the parking commit c29d309 (2026-09-04) and carries no CreatorFeeAccrued topic; claimable(creator) on the live ARGUS clone 0x863a810d reads 0. And the current live line is the hooked BOND MILESTONE Portal (21 tokens), whose creator path is the splitter's no-argument claim(), not claim(address).

SEPARATE NEW FINDING, adjacent to the claim, not part of the verdict, and it is the real defect in this area. A HUMAN SHOULD REVIEW ark-web/components/FeeClaimCard.tsx:574-581.

FeeClaimCard.tsx:576 runs `pc.getBytecode({address: processor})` and tests the result for the CreatorFeeAccrued topic to decide whether a launch parks. `processor` is found.launch[6] (:499), which is the per-launch clone. Verified on chain: that clone is an EIP-1167 minimal proxy, 45 bytes, `0x363d3d373d3d3d363d73300469b1a69903239048880aee87bb64d51317bc5af43d82803e903d91602b57fd5bf3`. A 45-byte stub can never contain a 32-byte event topic, so `parks` is false for every launch, forever, including one running a genuine parking build. tools/sweep.mjs does resolve clones before probing (CLONE_RE at :640, and the note at :617 says "EIP-1167 clones - which is what the Portal deploys - hold 45 bytes"). ark-web has no clone resolution anywhere; grep for 363d3d37 and getBytecode across ark-web outside node_modules returns only that one line. So the comment at FeeClaimCard.tsx:569-572, "The keeper's sweep.mjs makes the same decision the same way", is false: sweep dereferences the proxy and the card does not.

WHAT BREAKS IF THIS IS WRONG, stated as what breaks if it is RIGHT: the day a Portal ships the parking build, parkedTaxCreatorNative18 stays null, TaxClaim returns null at :208, the "Tax earned, ready to claim" figure never renders and the Claim tax button never appears. The creator's parked money is then invisible and unreachable from the site, which is exactly the outcome the original auditor feared, arriving through the frontend probe rather than through a missing keeper. It is also why claimTax has never in fact fired in production: the caller is wired and gated to appear when the condition it serves becomes true, and the gate cannot open.

### Verdict stands=False

- The underlying observation is true but two of the claim's three load-bearing parts are false on its own evidence, and it is marked VERIFIED.

WHAT SURVIVES (verified, carry forward): `_assertDevBuyLibrary` (C:\Users\foxs3\AppData\Local\Temp\arcmain\contracts-ark\script\DeployArgusV4Hooked.s.sol:929-952, called once at :599) names only ArgusV4DevBuy. ArgusV4Curve IS a second linked library: every function is `public` (src\libraries\ArgusV4Curve.sol:72, :116, :139, :160), and the Portal DELEGATECALLs it at src\ArgusV4HookedPortal.sol:1399, :1409, :1459, :1916. broadcast\DeployArgusV4Hooked.s.sol\5042\dry-run\run-latest.json `libraries` holds exactly two entries, Curve and DevBuy. No whole-Portal runtime codehash assertion exists (only the four clone targets, :825/:835/:847/:857), so there is no transitive coverage of the spliced PUSH20. `_reportAddresses` (:1345-1361) still prints six and names neither library. So a wrong `--libraries` for Curve does run operator-chosen code against Portal storage with nothing in the script objecting. That gap is real and unfixed.

REFUTED 1, the mechanism. "This is the brief's 'clean merges are the dangerous ones' pattern, instantiated" is false. `git show --no-patch --format=%P` gives e5ab247 a single parent (19f8142) and 9d7a746 a single parent (8cf43c3); same author (Potatiano), same branch, 3h04m apart on 2026-09-07. There is no merge, no concurrent branch, no signature collision. Their own cited evidence (`--is-ancestor` returning 0) proves LINEAR ancestry, which is the opposite of the brief's concurrent-branch pattern. It is a sequential omission by one author, not a clean-merge hazard.

REFUTED 2, the break scenario. "If the pattern is not named" is false, and so is "silently". The pattern is named in four committed places at the tip: Makefile:142-171 carries a dedicated `--expect-libraries` pin whose comment records the measurement either side of the transition (19f8142 pin 7 exit 0 GREEN; e5ab247 pin 7 exit 2 RED) and states "The EIGHTH is `ArgusV4Curve`, added by e5ab247"; DEPLOYED.md:284 titles a section "### The eighth: `ArgusV4Curve`" and :520 names both as delegatecall libraries; AUDIT_HOOKED_PORTAL_UNLOCK_SURFACE.md:504 records the same; CENSUS_LIBRARY_BLINDSPOT.md is a whole document on it. I ran the census myself (`forge build --ast --force --skip 'test/**'` then tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-libraries 8 --expect-untested 41): exit 0, so the pin now reads 8 and a ninth library file goes red. A new library file does not arrive silently.

REFUTED 3, the negligence framing. "in a commit that also edited the deploy script" is literally true but misleading. Every hunk e5ab247 puts in the deploy script is mechanical propagation of the hook's one-arg to two-arg tax signature: :54 comment, :1097 and :1197 `hookInitCodeHash(..., taxBps)` becomes `(..., taxBps, taxBps)`, :1109 adds the ninth encodePacked arg, :1139 and :1151 `predictHook`. None is within 300 lines of the guard. It was not a pass over the script's library logic.

NOT CHECKED: whether any Portal on chain 5042 is linked against a Curve address other than the one forge's CREATE2 produces from this tree. That needs an RPC read of the deployed Portal's PUSH20 operands; I ran no cast call, per the read-only mandate.

One thing I checked and will not report as a finding: I first misread the guard as a postflight. script\DeployArgusV4Hooked.s.sol:592-599 reads "HERE RATHER THAN IN THE POSTFLIGHT ON PURPOSE", so it is in the preflight and ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md:200 ("in the preflight") agrees with the code.
- CORRECTION: Keep the finding, drop the story, and replace the break scenario with the one that actually goes silent.

Correct statement: the deploy script asserts the identity of ONE of the Portal's TWO permanent DELEGATECALL targets. ArgusV4Curve, reached at src\ArgusV4HookedPortal.sol:1399, :1409, :1459 and :1916, has no equivalent of `_assertDevBuyLibrary`, no entry in `_reportAddresses`, and no test beside test\unit\DeployHookedDevBuyLibrary.t.sol. Fix is mechanical: the guard body is library-agnostic except for the two `type(...)` expressions and the two require strings, so it parameterises into `_assertLinkedLibrary(address lib, bytes memory want, string memory name)` called twice from the preflight.

Correct cause: not "written when there was only one". The guard was written for the specific measured failure of an operator-supplied `--libraries` flag on DevBuy (the DeadBeef decoy that ran the 73-test rehearsal green while turning 27 of 30 dev-buy tests red, Makefile-adjacent narrative repeated at script\DeployArgusV4Hooked.s.sol:884-890). Its scope followed the demonstration, not the library count. And the gap survived at least one later editor who knew about Curve: 90c1273 (PR #33, degenanddreams, 2026-09-09, two days after Curve landed) edited the same deploy script and left the guard single-library. That is the stronger negligence datum and the claim does not mention it.

Correct break scenario, and it is stronger than theirs: the `--expect-libraries` pin counts `library` DECLARATIONS under src\, not LINKED libraries. It counts 8 today, of which only 2 are linked. ArgusUnits.sol:42/47/57/69, ArgusV4Liquidity.sol:45/51/79/102/132/143 and TickMath.sol:24/63 are all `internal`, so they are inlined and reach no DELEGATECALL. Change one `internal` to `public` in ArgusV4Liquidity and a THIRD permanent DELEGATECALL surface enters the Portal with the library count unchanged, `make census` still exit 0, `--expect-contracts` unmoved, and nothing anywhere red. THAT is the silent path. The claim's own scenario, a new EIP-170 extraction file, is the loud one: it adds a file, the pin trips, and the build stops naming the library.

And the claim's implied remedy is demonstrably insufficient. Naming the pattern is exactly what happened: the pin went red on 2026-09-07 for ArgusV4Curve, a human read it in forensic detail (Makefile:150-171), the pin was bumped 7 to 8, DEPLOYED.md gained "The eighth", and `_assertDevBuyLibrary` is still single-library at :929 today. What is missing is a check keyed on linkage, not another paragraph. The cheap version: assert in the preflight that the set of link references resolved for the Portal is exactly the set the script guards, so a library becoming `public` has to be named to pass.

### Verdict stands=False

- The load-bearing VERIFIED assertion ("NONE OF THEM RAN IN THIS ENVIRONMENT because ARC_RPC_URL is unset") is false, and I demonstrated it in both directions rather than inferring it.

RUN 1, from the project root with the shell variable explicitly removed: `cd /tmp/arcmain/contracts-ark && env -u ARC_RPC_URL forge test --match-contract HookedMathParityTest -vv` -> "5 passed; 0 failed", including testFuzz_M1_alignToSpacingAgreesWithTheFrozenPortal (512 runs) and testFuzz_M2_liquidityForWholeSupplyAgreesWithTheFrozenPortal (512 runs), plus test_M4 and testFuzz_M4b. setUp() calls _fork() at test/fork/ArgusV4HookedLine.t.sol:301, which is vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN), so passing setUp proves the variable resolved.

RUN 2, the same test from $HOME with `--root` so the project dir is not the cwd: `[FAIL: vm.envString: environment variable "ARC_RPC_URL" not found] setUp()`.

RUN 3, the other cited test: `env -u ARC_RPC_URL forge test --match-path "test/fork/ArgusV4HookedLine.t.sol" --match-test test_B4` -> "[PASS] test_B4_aBondFdvInsideOneSpacingIsRefusedAndOneOutsideIsAccepted() (gas: 14175924)".

RUN 4: `env | grep -c ARC_RPC_URL` -> 0, so nothing ambient supplied it.

Mechanism: /tmp/arcmain/contracts-ark/.env line 10 is `ARC_RPC_URL=<url>`, and forge loads dotenv from the CURRENT WORKING DIRECTORY. Their instrument, `echo $ARC_RPC_URL`, measured the shell, which forge does not depend on. Their second instrument, `forge test --no-match-path "test/fork/*"`, cannot support the claim either way because it excludes the fork tests by construction.

The stated failure mode is also backwards. There is no vm.skip and no vm.envOr on any RPC path (`grep -rn "envOr|vm.skip" test/` finds only ArcPool.t.sol:303 on transient storage), and 26 sites use vm.createSelectFork(vm.envString(...)). A genuinely absent RPC makes vm.envString REVERT in setUp, so the fork suites go RED and loud. "The suite goes green having tested none of the pricing math" is the opposite of what the code does.

I verified their three citations are accurate and am not attacking them: ArgusV4HookedSurface.t.sol:1370 is `contract HookedMathParityTest is HookedLineBase`, ArgusV4HookedLine.t.sol:2948 is `int24 tStart = ArgusV4Curve.tickForFdv(true, SUPPLY, FDV, 200);`, and ArgusV4HookedPortalHarness.sol:118 is `return ArgusV4Curve.liquidityForWholeSupply(tokenIs0, lo, hi, supply);`.

Their coverage inventory is also incomplete: test_M4 and testFuzz_M4b in the same contract launch end to end through both Portals and assert identical pricing, which drives tickForFdv and liquidityForWholeSupply on the real launch path through the Portal's delegatecall, not only through the harness.
- CORRECTION: WHAT SURVIVES (I checked each and did not refute them):
- Every test that exercises the curve math is under test/fork/. The only non-comment call sites of the four library functions in test/ are test/fork/ArgusV4HookedLine.t.sol:2948,2952 and test/utils/ArgusV4HookedPortalHarness.sol:118, and that harness's curve variant is imported only by test/fork/ArgusV4HookedSurface.t.sol:18.
- No unit test calls the library. test/unit/ArgusV4Portal.t.sol:379-421 calls h.alignToSpacing / h.liquidityForWholeSupply, but h is ArgusV4PortalHarness, which forwards to the FROZEN ArgusV4Portal's own duplicated internals (test/utils/ArgusV4PortalHarness.sol:58-67), not to ArgusV4Curve. test/unit/HookedPortalUnlockSurface.t.sol:506 does `new ArgusV4HookedPortal(...)`, so it needs the link, but its only launch call (line 555) reverts at InvalidConfig before any curve math runs.
- No Curve analogue of test/unit/DeployHookedDevBuyLibrary.t.sol or test/unit/ArgusV4DevBuyLibraryCost.t.sol exists; `grep -rni curve script/` finds only one unrelated comment in DeployArgusInfra.s.sol:45, so the deploy script has no _assertCurveLibrary counterpart to _assertDevBuyLibrary, and nothing exercises a wrong or missing Curve link.

WHAT IS FALSE: the VERIFIED environmental assertion, and the "what breaks" reasoning built on it.

THE CORRECTLY STATED VERSION OF THEIR WORRY, which survives and is the actionable item. The gap is not the RPC, it is the path filter and an untracked file:
- Makefile:27, the default `test` target is `forge test --no-match-path 'test/fork/*'`.
- Makefile:376, `verify: anchors census keeper test`.
So `make verify` never runs a curve test even with a working RPC. Combined with contracts-ark/.gitignore:53 hiding .env, a fresh clone or CI runner doing `make verify` is green with zero curve coverage. The fix is a target, or a non-fork unit test on the library, not an RPC.

ONE NOTE ON THE MUTATION HARNESS, cited only for what it shows. tools/hooked-line/mutants.json mutant MP13 edits src/libraries/ArgusV4Curve.sol (`<< 32` -> `<< 31` in sqrtPriceX96FromFdv) and requires testFuzz_M4b to fail, so the manifest was re-anchored into the library after the EIP-170 extraction. It targets sqrtPriceX96FromFdv, NOT alignToSpacing or liquidityForWholeSupply, so it does not by itself answer their mutation worry about those two. What answers it here is that testFuzz_M1 and testFuzz_M2 ran green in this environment.

READ-ONLY COMPLIANCE: I edited nothing. Every command was forge test, git log, grep, sed and a read-only python json load.
