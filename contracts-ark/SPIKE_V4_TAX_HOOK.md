# SPIKE: does the Argus tax survive Uniswap v4?

**Status:** COMPLETE
**Branch:** `spike/v4-tax-hook`, based on **`e49d9c1`** (the completed position-custody spike)
**Chain:** Arc mainnet, chain id 5042
**Date started:** 2026-09-03

MEASUREMENT SPIKE. No production code, no deployable hook, nothing under `src/` modified. It
answers whether the Argus tax mechanism survives v4 at all and, if not, what shape replaces it.
The client has already decided the tax stays and becomes a hook; this determines what that costs.

Builds directly on `SPIKE_POSITION_CUSTODY.md`. Measurements established there are reused, not
re-derived — in particular `test/utils/ArcV4.sol` (interfaces verified against deployed bytecode
AND by execution) and the pool/swap fixture in `test/fork/SpikeV4Custody.t.sol`.

---

## 0. Environment & what was inherited

Branch `spike/v4-tax-hook`, based on **`e49d9c1`** exactly (not `origin/argus-rebrand`).

`lib/` survived the branch switch (it is gitignored, so it is working-tree state, not commit
state): `forge-std` + `openzeppelin-contracts v5.6.1`, `remappings.txt` regenerated. **No new
dependency was installed and no v4 library was added** — the same decision as the custody spike,
for the same reason: every v4 signature used here is one that spike already verified against the
deployed bytecode *and* proved by execution.

`forge 1.7.1`, solc 0.8.24, optimizer 200, `evm_version = "cancun"`, fuzz 512, `via_ir` OFF.
`ARC_RPC_URL=https://rpc.arc-scan.org`. Fork tests are run **single-threaded** throughout, per the
brief.

Inherited and reused unchanged: `test/utils/ArcV4.sol`, `test/fork/SpikeV4Custody.t.sol`,
`test/utils/ArcPoolFixture.sol`, `test/utils/Fixtures.sol`, `test/utils/Arc.sol`.

### 0.1 A DEFECT IN THE INHERITED DELIVERABLE, FOUND ON READING IT

**`SPIKE_POSITION_CUSTODY.md` §8 — the entire CONFIRMED / REFUTED / UNTESTED ledger — is
`PENDING` in the committed file.** The report is headed `Status: COMPLETE` and its own §11 refers
to §8's contents. Line 626 is the heading, line 628 is `PENDING`, and §9 starts at line 630.

Cause, from the commit itself: the section was written with a Python `str.replace` keyed on
`"## 8. Claims in the prompt: …"` while the skeleton heading read `"## 8. Claims in the
brief: …"`. **`str.replace` with no match returns the string unchanged and raises nothing**, so
the write "succeeded", the file got shorter than intended, and nothing failed. Every other section
in that run matched, which is exactly why it went unnoticed — a partial no-op in a batch of nine
looks like a batch that worked.

This matters beyond tidiness: the three refutations that spike produced — and which the brief for
*this* spike calls "the most useful thing it produced" — survive **only in the commit message**.

**Restored in §11.2 of this report**, re-verified against the chain in this session rather than
transcribed from the commit message. The general lesson is recorded in §8 as a confirmed finding
about method, not about Arc.

## 1. Q1 — The mechanism as it exists, quoted with line numbers

Source: `contracts-ark/src/ArgusTaxToken.sol`, 787 lines, read in full.

**The brief's paraphrase is CONFIRMED in every particular.** Quoting rather than trusting it:

### 1.1 The tax decision is made against ONE address

```solidity
 110      /// @notice The v3 pool this token taxes against. Registered by the Portal at
 111      ///         LAUNCH (the address is CREATE2-deterministic), long before
 112      ///         {graduate} flips trading on, so the pre-graduation block below has
 113      ///         something real to block.
 114      address public mainPool;
```

Set once, permanently, and only by the Portal (`:242`–`:258`), with the quote leg forced to be
Arc's USDC view:

```solidity
 242      function setMainPool(address pool) external {
 243          if (msg.sender != portal) revert ArgusErrors.OnlyPortal();
 244          if (mainPool != address(0)) revert ArgusErrors.PoolAlreadySet();
 ...
 252          bool zeroIsThis = t0 == address(this) && t1 == ArgusUnits.USDC;
 253          bool oneIsThis  = t1 == address(this) && t0 == ArgusUnits.USDC;
 254          if (!zeroIsThis && !oneIsThis) revert ArgusErrors.ZeroAddress();
```

`:237`–`:241` already concedes the limit of this: *"this blocks THE pool, not every conceivable
pool… a pool is just an address."* **Hold on to that sentence — under v4 it stops being a
concession and becomes the central problem (§2.5).**

### 1.2 BUY — skimmed out of the pool's OUTBOUND transfer

```solidity
 328      function _update(address from, address to, uint256 value) internal override {
 ...
 343              if (from == mainPool) {
 344                  // BUY. The pool transfers OUT, so skimming here never touches the
 345                  // pool's input-side balance check. Safe with SwapRouter,
 346                  // Universal Router, and every aggregator.
 347                  uint256 taxTokens = (value * buyTaxBps) / ArgusConstants.BPS;
 348                  if (taxTokens != 0) {
 349                      super._update(from, address(this), taxTokens);
 350                      super._update(from, to, value - taxTokens);
 351                  } else {
 352                      super._update(from, to, value);
 353                  }
```

The buyer receives `value − taxTokens`; the pool is debited the full `value`.

### 1.3 SELL — a surcharge on the seller's remaining balance, NOT a deduction

```solidity
 354              } else if (to == mainPool) {
 ...
 358                  // The pool MUST receive the full `value`: v3 verifies payment by
 359                  // re-reading its own balance inside the swap callback and reverts
 360                  // if it is short by a single wei. Skimming on the way in makes
 361                  // every sell revert - a literal honeypot. So the tax is a
 362                  // SURCHARGE taken from what the seller has left afterwards.
 ...
 377                  super._update(from, to, value);
 378
 379                  uint256 surchargeTokens = (value * sellTaxBps) / ArgusConstants.BPS;
 380                  uint256 remaining = balanceOf(from);
 381                  if (surchargeTokens > remaining) surchargeTokens = remaining;
 382                  if (surchargeTokens != 0) super._update(from, address(this), surchargeTokens);
```

**`:358`–`:360` is the v3-specific justification the brief points at, and it is stated as a fact
about v3's payment verification.** Whether that fact still holds under v4 is Q2, and it is the
whole spike.

Two consequences the file states itself and I am not re-deriving: a **max-sell pays zero sell
tax** (`:364`–`:372`, with the algebra given), and the same clamp fires for **any payer whose
balance equals the amount sold — notably a router that takes custody of the input before paying**
(`:374`–`:376`). Both carry into v4 unchanged if the mechanism carries into v4.

### 1.4 Everything else is untaxed, and swap-back is banned from this path

```solidity
 383              } else {
 384                  // Wallet to wallet: never taxed.
 385                  super._update(from, to, value);
 386              }
 ...
 395          // NO swap-back here. Ever. On v3 this code runs INSIDE `pool.swap()`
 396          // with the pool's own reentrancy lock held, so swapping through that pool
 397          // from here always reverts. Swap-back is its own transaction.
```

Ceiling: `MAX_TAX_BPS = 1_000` (10%), `BPS = 10_000` (`src/types/ArgusTypes.sol:34,38`), and
`currentTaxes()` (`:776`–`:779`) returns `(0,0)` once `taxExpiry` passes.

## 2. Q2 — Does the buy-side skim survive v4 settlement?

# **YES — the buy skim survives, and so does the sell surcharge. But the mechanism as a whole does not, for a different reason.**

Test file: `test/fork/SpikeV4Tax.t.sol`. Fixture: `MinimalTaxToken`, which reproduces the *shape*
of `ArgusTaxToken._update` (§1) and is **not a port**. Pool: `(taxed token, 0x3600 USDC, fee
10000, tickSpacing 200, hooks = address(0))` — the dominant live shape — with a single-sided
position above spot opened through the custody spike's own `DirectCustody`, and swaps through its
`V4Swapper`. `mainPool` is set to the **PoolManager**, because under v4 that is the only address a
token can compare against.

Run: `ARC_RPC_URL=https://rpc.arc-scan.org forge test --match-path 'test/fork/SpikeV4Tax.t.sol' --threads 1 -vv`

### 2.1 BUY — `take` tolerates a short delivery. No revert.

```
[PASS] test_Q2_buySkimSurvivesV4Take()
  Q2 buy: delta owed to taker (amount0): 44053693071428186413124
  Q2 buy: token actually received      : 41851008417856777092468
  Q2 buy: token skimmed to the tax jar : 2202684653571409320656
  Q2 buy: THE SWAP DID NOT REVERT
```

`44053.69… = 41851.00… + 2202.68…` exactly, and the skim is exactly 500 bps. **v4's `take` does
not verify what the recipient received.** It debits the caller's delta by `amount`, calls
`transfer`, and does not re-read anything afterwards — so a token that delivers less simply
short-changes the taker, silently, with the delta still reading the full figure.

Asserted, not eyeballed: the BUY branch ran (`lastBranch == "BUY"`), `received + banked ==
owed0`, `banked == owed0 * 500 / 10000`, and `received < owed0`.

**The hypothesis in the brief — that v4's flash accounting might break the buy skim — is REFUTED.
The buy skim is, if anything, *safer* under v4 than under v3.**

### 2.2 SELL — the surcharge survives untouched

```
[PASS] test_Q2_sellSurchargeSurvivesV4Settle()
  Q2 sell: token the pool charged (amount0) : -50000000000000000000000
  Q2 sell: quote the seller received (amt1) : 6733966
  Q2 sell: total debited from the seller    : 52500000000000000000000
  Q2 sell: surcharge banked                 : 2500000000000000000000
```

The PoolManager was paid the full 50,000 tokens, the seller was debited 52,500, and 2,500 (500
bps) was banked. `settle()` saw the full amount, so the debt cleared and nothing reverted. The
surcharge fires *after* the delivering transfer and moves value from the seller to the token
contract — it never touches the PoolManager's balance, so it is invisible to `settle()`'s diff.

### 2.3 The v3 constraint at `:358`–`:360` STILL HOLDS under v4 — by a different mechanism

`ArgusTaxToken.sol:358-360` justifies the surcharge design with a v3 fact: *"v3 verifies payment
by re-reading its own balance inside the swap callback and reverts if it is short by a single
wei."* v4 does not do that — there is no pool contract and no callback balance check. So the
constraint could have evaporated. It does not:

```
[PASS] test_Q2_inboundSkimStillBreaksTheSellUnderV4()
  Q2 inbound-skim revert data: 0x5212cba1
```

`0x5212cba1` = **`CurrencyNotSettled()`** (confirmed by `cast sig`). v4 `settle()` credits
`balanceOf(PoolManager) − syncedReserve`, i.e. **what actually arrived**. A token that skims the
inbound leg credits less than the debt, the delta never reaches zero, and `unlock` reverts at the
end. Positive control in the same run: flipping the fixture back to the Argus shape and making the
identical call **succeeds** and reaches the SELL branch.

**So the conclusion of `:358`–`:362` carries over verbatim while its stated reason does not.**
Under v3 it is a balance re-read inside the callback; under v4 it is a synced-reserve diff at
unlock close. Different mechanism, same verdict: **an inbound skim is a honeypot on both.** The
comment should be re-worded, not re-decided.

### 2.4 A DEAD INSTRUMENT THAT PRODUCED TWO FALSE RESULTS BEFORE ITS OWN ASSERTION CAUGHT IT

The first version of §2.2 and §2.3 ran the sell **without first moving price into the range**. The
position is single-sided *entirely above spot*, so there is no liquidity below the starting tick
and a sell is a **silent no-op**: v4 emits a `Swap` event, returns a zero delta, moves nothing and
**returns success.**

That meant `test_Q2_inboundSkimStillBreaksTheSellUnderV4` "passed the swap" while testing nothing,
and on a weaker assertion would have been reported as **"v4 tolerates an inbound skim"** — the
exact opposite of the truth, and the single most damaging thing this spike could have concluded.
Only the `lastBranch` assertion caught it.

Kept as a test, because the behaviour is worth knowing on its own:

```
[PASS] test_Q2_control_unprimedSellIsASilentNoOp()
  Q2 no-op: amount0: 0
  Q2 no-op: amount1: 0
```

**A v4 swap with no liquidity in its direction succeeds and moves nothing.** Any test asserting
only "the swap did not revert" is not measuring a swap. Every swap assertion in this file now
carries a no-op guard requiring a non-zero delta in both legs.

A second, smaller instrument defect surfaced from the same trace: `lastBranch` read `"BUY"` on a
sell that had moved nothing. Cause: `_mint` has `from == address(0)`, and `mainPool` is *also*
`address(0)` at construction, so `from == mainPool` was TRUE and the mint took the BUY branch.
**`ArgusTaxToken.sol:219` sets `isExempt[address(0)] = true` immediately before its own `_mint` at
`:224` — that line is load-bearing and the production contract is NOT exposed.** My fixture simply
lacked it; it now mirrors it, with the reason written down.

### 2.5 THE ACTUAL FINDING: `mainPool` HAS NO REFERENT UNDER v4

Everything above says the arithmetic survives. It survives against **the PoolManager**, because
that is the only address available — and that substitution is where the mechanism dies.

Under v3, `mainPool` is one pool contract holding one pair's reserves.
`ArgusTaxToken.sol:237-241` already concedes *"this blocks THE pool, not every conceivable pool…
a pool is just an address."* Under v4 the same line stops being a concession and becomes fatal,
because there is **no per-pool contract at all**. `from == mainPool` can only mean `from ==
PoolManager`, and the PoolManager is the singleton custodian of **every pool on the chain plus all
flash accounting**. Consequences, all mechanical:

- **Every v4 pool of this token is taxed identically**, including ones an attacker creates at
  another fee tier or with a hook. The "canonical pool" idea has no expression.
- **Adding liquidity is indistinguishable from a sell**, and now unavoidably so — the LP's token
  transfer goes to the same singleton. This spike had to exempt `DirectCustody` in `setUp` for the
  position open to be untaxed at all. v3 had the same ambiguity (`:355-356`) but at least scoped
  to one pool.
- **Any unrelated flash-accounting user** who moves this token through the PoolManager is taxed.
- And the decisive one, §2.6.

### 2.6 ERC-6909 CLAIM TOKENS BYPASS THE TAX COMPLETELY — AND IT IS A BYPASS, NOT A DEFERRAL

The PoolManager is itself an ERC-6909 multi-token. A swap credit can be redeemed as a **claim**
instead of as an ERC-20 `take`, and no ERC-20 transfer — therefore no `_update`, therefore no tax
— ever happens.

```
[PASS] test_Q2_erc6909ClaimTakeBypassesTheTaxEntirely()
  Q2 6909: token credited by the swap: 44053693071428186413124
  Q2 6909: ZERO tax charged, ZERO ERC-20 moved
```

Identical swap, identical credit (`44053693071428186413124`, the same figure as §2.1 to the wei),
**zero tax**. Asserted: the claimer's ERC-20 balance stayed 0, the PoolManager's ERC-20 balance did
not move, and the tax jar stayed empty — while the tick really did enter the range, so the swap
genuinely happened.

And the claim is not a dead end:

```
[PASS] test_Q2_claimsAreTransferableWithoutTouchingTheErc20()
  Q2 6909: claim transferred, untaxed: 44053693071428186413124
```

`PoolManager.transfer(address,uint256,uint256)` moves the whole claim to a third party with the
tax jar unchanged, the PoolManager's ERC-20 balance unchanged, and the recipient holding zero
ERC-20. **Two parties can therefore acquire, hold and trade the token's full economic exposure
indefinitely without the tax ever firing.** The tax is only paid by whoever eventually redeems to
ERC-20 — and nobody is obliged to.

**This is the load-bearing result of the spike.** A token-level `_update` tax cannot be made
whole under v4 by any amount of care in the token, because v4 offers a settlement path that never
calls the token. It is not a tuning problem; it is the wrong layer.

### 2.7 A METHOD FINDING: a selector ABSENT from bytecode does not prove the function is absent

The custody spike established the false-positive direction (`isValidSignature` present in POSM's
code, reverting when called). This spike hit the **converse**, and it nearly cost a wrong claim.

`balanceOf(address,uint256)` = `0x00fdd58e` appears **zero times** in the PoolManager's 24,009
bytes, byte-aligned or otherwise. It reads as ABSENT. **It dispatches and returns a value.**

```
[PASS] test_Q2_selectorAbsentFromBytecodeButFunctionDispatches()
  Q2: 0x00fdd58e is ABSENT from the bytecode and the function EXISTS
```

Cause, found by searching for the *encodings* rather than assumed: `0x00fdd58e` has a **leading
zero byte**, so solc emits the dispatcher comparison as `PUSH3 fdd58e` (`0x62 fdd58e`, one hit at
offset 26) rather than `PUSH4 00fdd58e` (`0x63 00fdd58e`, zero hits). Control:
`mint(address,uint256,uint256)` = `0x156e29f6`, no leading zero, emitted as `PUSH4 156e29f6` at
offset 81 — found.

The test carries the negative control that makes it mean anything: **the PoolManager has no
fallback** (`thisFunctionCannotExist(uint256)` reverts), so "the call succeeded" cannot be
explained away.

**A selector grep therefore has a systematic false-negative mode for roughly one function in
256 — any whose selector begins `0x00`.** Combined with the custody spike's false positives, the
rule is simply: *a grep is a hint in both directions; only a call is evidence.*

## 3. Which currency leg each Q2 result depends on

The brief is right that a blanket "shim-dependent" would throw away the strongest thing available
here, so this is decomposed and **measured** rather than reasoned from the call graph.

The taxed token is `currency0` and is an ordinary ERC-20 with ordinary storage. The shim only
stands in for Arc's native-USDC precompile, which is `currency1`. To establish that for *these*
tests rather than assume it, the precompile is re-etched with the real on-chain byte
(`vm.etch(0x1800…0000, hex"ef")`) and the exact `_update` paths a swap uses are exercised directly.

| Test | Un-shimmed | Depends on the shim? |
|---|---|---|
| `test_leg_buySkimArithmeticIsShimFree` — `PoolManager → taker`, the transfer a `take` performs | **PASSES**: taker 9,500e18, jar 500e18 | **No** |
| `test_leg_sellSurchargeArithmeticIsShimFree` — `seller → PoolManager`, the transfer `settle()` measures | **PASSES**: seller debited 52,500e18, jar 2,500e18 | **No** |
| `test_leg_negativeControl_quoteLegFailsUnshimmed` — a plain USDC transfer | **FAILS**, then succeeds once re-shimmed | — (proves the un-shim is live, not inert) |
| `test_leg_wholeSwapFailsUnshimmed` — the full buy swap | **FAILS** | **Yes** — its quote leg is USDC |

### 3.1 Per-result verdict

**REAL — the taxed token never touches the precompile, proven with the un-shim live:**

- The BUY skim's arithmetic and its 500 bps rate.
- The SELL surcharge's arithmetic, its rate, and the clamp behaviour.
- The branch selection itself (`from == mainPool` / `to == mainPool`).
- §2.6's ERC-6909 conclusion **in the part that matters**: that no ERC-20 `_update` runs. Whether
  an ERC-20 transfer happened is read off the taxed token's own storage, which is real.
- §2.7's selector finding, which is live-chain bytecode and live calls only.

**EMULATED — the quote leg's movement:**

- The USDC amounts: the `6733966` the seller received in §2.2, and the 5 USDC / 20 USDC inputs.
- The *price path* of every swap, since the quote side moving is what moves the tick.
- Consequently the exact token figures (`44053693071428186413124`, `50000e18` filled) are
  quote-leg-conditioned: a different quote movement would produce different token amounts.

**The distinction that matters:** the *ratios* and the *branch logic* — which is the entire
content of Q2 — are real. What the shim conditions is *how much* was traded, not *what the token
did with it*. The `CurrencyNotSettled()` revert in §2.3 is the one result sitting on the boundary:
the revert is produced by v4's real settlement accounting on the **currency0 (token) leg**, whose
`balanceOf` and `transfer` are the taxed token's own real storage — so the mechanism is real, even
though the swap that triggered it needed a shimmed quote leg to reach a fillable state.

## 4. Q3 — The two live hooks on Arc

### 4.1 The reference actually read

`v4-core/src/libraries/Hooks.sol`, fetched from `Uniswap/v4-core@main` during this spike (also
`src/interfaces/IHooks.sol` for the ten entry-point signatures, so none was invented). The layout,
verbatim from the source:

```solidity
uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);
BEFORE_INITIALIZE_FLAG = 1 << 13;   AFTER_INITIALIZE_FLAG = 1 << 12;
BEFORE_ADD_LIQUIDITY_FLAG = 1 << 11;   AFTER_ADD_LIQUIDITY_FLAG = 1 << 10;
BEFORE_REMOVE_LIQUIDITY_FLAG = 1 << 9; AFTER_REMOVE_LIQUIDITY_FLAG = 1 << 8;
BEFORE_SWAP_FLAG = 1 << 7;   AFTER_SWAP_FLAG = 1 << 6;
BEFORE_DONATE_FLAG = 1 << 5; AFTER_DONATE_FLAG = 1 << 4;
BEFORE_SWAP_RETURNS_DELTA_FLAG = 1 << 3;   AFTER_SWAP_RETURNS_DELTA_FLAG = 1 << 2;
AFTER_ADD_LIQUIDITY_RETURNS_DELTA_FLAG = 1 << 1;
AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA_FLAG = 1 << 0;
```

Decoder: `tools/spike-hook-decode.mjs`. **It carries its own positive control:** Hooks.sol's doc
comment states that `0x…2400` "would cause the 'before initialize' and 'after add liquidity' hooks
to be used", and the decoder run on that address outputs exactly `beforeInitialize` +
`afterAddLiquidity`. So the transcription is validated against the library's own worked example
rather than against my reading of it.

**The `cc` ending is CONSISTENT WITH but does not prove the encoding — and the decode confirms it
is not a coincidence:** `0x0CC` = `beforeSwap | afterSwap | beforeSwapReturnDelta |
afterSwapReturnDelta`. Both live hooks are swap-fee hooks.

### 4.2 The decode

| | Hook A `0xf73a…cc` | Hook B `0x11e6…cc` |
|---|---|---|
| runtime code | 7,034 bytes | 7,345 bytes |
| low 14 bits | `0x20CC` | `0x28CC` |
| `beforeInitialize` | ✔ | ✔ |
| `beforeAddLiquidity` | — | ✔ |
| `beforeSwap` | ✔ | ✔ |
| `afterSwap` | ✔ | ✔ |
| `beforeSwapReturnDelta` | ✔ | ✔ |
| `afterSwapReturnDelta` | ✔ | ✔ |
| `isValidHookAddress` consistency | OK | OK |

Both carry **`beforeSwapReturnDelta` AND `afterSwapReturnDelta`** — the permission set that lets a
hook take a cut of a swap as a delta. Both sit on pools with **`lpFee = 0`**. That is a complete,
working template for a tax hook, already deployed twice on this chain.

### 4.3 Capabilities confirmed BY EXECUTION, not by grep

`test/fork/SpikeV4Hooks.t.sol`, forked at **18,985,000** — a different pin from the repo's 18,050,000,
because both hooks were deployed after it and do not exist at the repo pin. Every one of the ten
`IHooks` entry points is called **as the PoolManager** (`vm.prank`), with a nonsense selector as
the negative control in the same run.

**Hook A `0xf73a…cc` — address bits and behaviour agree exactly:**

```
  [control] thisIsNotAHook : NO SUCH FUNCTION (empty revert)   <- no fallback, so the rest means something
  beforeInitialize         : IMPLEMENTED (returned)
  beforeSwap               : IMPLEMENTED (returned)
  afterSwap                : IMPLEMENTED (returned)
  afterInitialize / before+afterAddLiquidity / before+afterRemoveLiquidity / before+afterDonate
                           : reverted 0x0a85dc29  = HookNotImplemented()
```

Perfect agreement with `0x20CC`. This is Uniswap's `BaseHook` pattern: the permitted three are
real, the other seven revert `HookNotImplemented()`.

**Hook B `0x11e6…cc` — implements MORE than its address permits:**

```
  [control] thisIsNotAHook : NO SUCH FUNCTION (empty revert)
  beforeInitialize         : reverted 0xc52a9bd3      (permitted by the address)
  beforeAddLiquidity       : IMPLEMENTED (returned)   (permitted)
  beforeSwap               : IMPLEMENTED (returned)   (permitted)
  afterSwap                : reverted 0x8ef0017c      (permitted)
  afterInitialize, afterAddLiquidity, beforeRemoveLiquidity,
  afterRemoveLiquidity, beforeDonate, afterDonate
                           : ALL IMPLEMENTED (returned)  -- NOT permitted by the address
```

**The disagreement, stated precisely.** Hook B's address permits 6 of the 14 flags, but the
contract answers **all ten** entry points — there is no `HookNotImplemented()` anywhere. Six
functions exist that the PoolManager will never call, because `Hooks.sol` dispatches purely on the
address bits. That is **benign but real**: it is dead code from a base class that supplies default
bodies, and it means *reading a hook's ABI tells you nothing about what it will be asked to do.*
**Only the address is authoritative.**

Two entry points that the address DOES permit reverted (`0xc52a9bd3` on `beforeInitialize`,
`0x8ef0017c` on `afterSwap`). **I am not reporting those as missing functions.** They are called
with synthetic arguments against an already-initialized pool, so a state or argument rejection is
the expected answer; the negative control shows what a genuinely absent function looks like here
(empty revert), and neither of these is that. I could not identify either 4-byte code against ~23
candidate error names and am reporting them as raw codes rather than guessing.

### 4.4 AN INSTRUMENT DEFECT THAT PRODUCED A FALSE, DRAMATIC FINDING

The first run of §4.3 passed **Hook A's pool key to both hooks**. Hook B's pools use entirely
different currencies and **`tickSpacing = 60`, not 200**, so every probe described a pool Hook B
has never seen. Its `beforeSwap`, `afterSwap` *and* `beforeAddLiquidity` all reverted, which read
as **"the address advertises three swap/liquidity hooks it does not implement"** — a far more
dramatic claim than the truth, and wrong. **A hook validating its arguments is not a hook lacking
a function.**

The fix, and the guard now in the file: each hook gets its own key, and the probe **asserts
`keccak256(abi.encode(key))` names an initialized pool** before probing. Both reconstructed ids
now match their `Initialize` log topics exactly —
`0x754296…78e1` and `0x0279d6…e5c6` — so the keys are proven, not assumed.

## 5. Q3b — Does the native-sentinel pool function?

# **YES. It is live, liquid, and I cleared a real swap through it.**

Uniswap's Arc guidance says a native `0x0` order creates a 1e12 decimal mismatch, because Arc's
gas token is USDC with an 18dp native view and a 6dp ERC-20 view. Somebody built one anyway and
put Hook A on it. Rather than reason about the decimals, `SpikeV4NativePoolTest` drives a swap.

```
[PASS] test_Q3b_nativeSentinelPoolIsLiveAndSwappable()
  Q3b sqrtPriceX96: 55938259021315829699902309337677
  Q3b tick        : 131199
  Q3b liquidity   : 1416350166062913884345327
  Q3b lpFee       : 0
  Q3b delta0 (native paid): -1000000000000000000
  Q3b delta1 (KLIK recvd) : 493264253416686403937496
  Q3b native actually spent: 1000000000000000000
  Q3b KLIK actually received: 493264253416686403937496
  Q3b hook native gained: 0
  Q3b hook KLIK gained  : 0
  Q3b hook 6909 claim, native: 0
  Q3b hook 6909 claim, KLIK  : 0
```

Pool: `(0x0 NATIVE, KLIK, fee 0, tickSpacing 200, hooks 0xf73a…cc)`. Token `KLIK`, 18 decimals,
1e27 supply. Reconstructed pool id matches the `Initialize` log. Controls: an uninitialized pool id
reads `sqrtPriceX96 == 0` (so "live" discriminates), and the same key **without** the hook is a
different, uninitialized pool that v4 refuses (so the swap demonstrably went through the *hooked*
pool). Both no-op guards from §2.4 are in place.

**On the 1e12 mismatch — it is real but it is a UNIT-INTERPRETATION problem, not a breakage.**
1e18 native wei (which is 1 USDC at Arc's 1e12 scale) bought 493,264 KLIK, ~0.9% below the spot
implied by tick 131,199 — ordinary price impact. That prices KLIK's 1e9 supply at roughly
**2,000 USDC**, which is a sane memecoin valuation rather than a number off by a trillion. The pool
is internally consistent; the hazard is entirely on any reader who assumes "native amount" means
6dp USDC. **Nothing is broken on chain.**

**Hook A took ZERO fee on this swap** — not as a balance, and not as an ERC-6909 claim (both
checked, because §2.7's lesson is that a fee need not land where you first look; a
`beforeSwapReturnDelta` hook can take its cut as a PoolManager credit). So the capability is
present and permitted, and on this particular 1-USDC buy it charged nothing. Why — a zero rate, a
threshold, a direction or a whitelist — **is not established and is listed as unknown.**

### 5.1 THE MOST USEFUL SIDE-EFFECT: a native pool needs no USDC shim at all

`SpikeV4NativePoolTest` does **not** call `ArcPrecompiles.install()`. A native `0x0` pool settles
through `settle{value:}` and a raw value send — plain EVM — so it never touches Arc's USDC
precompile. **This is the only v4 result across both spikes that is end-to-end real including its
quote leg**, with nothing emulated anywhere. That is a genuine testability argument for the native
denomination and it feeds directly into §9.

## 6. Q4 — The measured cost of mining a hook address

# **Effectively free: ~13,000 keccak256 attempts, ~8 milliseconds.**

`test/unit/SpikeV4SaltMining.t.sol`. A unit test, not a fork test — salt mining is pure keccak256
and touches no chain state.

**First, the fact that determines the shape of the answer.** `Hooks.validateHookPermissions`
compares the declared `Permissions` struct against **all fourteen** flags with `!=` on every one.
So a hook address is not "must contain these bits" — it is an **exact 14-bit target**: permitted
bits set *and* unpermitted bits clear. Therefore **the cost does not depend on which permissions
you want.** Every permission set is 1 in 2^14 = 16,384. A buy/sell tax hook is no more expensive to
mine than the simplest hook imaginable.

Permission set for a buy/sell tax: `beforeSwap | afterSwap | beforeSwapReturnDelta |
afterSwapReturnDelta` = **`0x00CC`**.

```
[PASS] test_Q4_mineTaxHookSalt()
  Q4 target low-14 bits (0x00CC): 204
  Q4 tries                      : 5825
  Q4 wall-clock ms              : 4
  Q4 mined hook address         : 0x57Af1Dc66459e3f84124b3f1390e0941CD1fc0Cc
  Q4 salt                       : 0x...16c1

[PASS] test_Q4_meanTriesOverTwentyRuns()
  Q4 runs                 : 20
  Q4 mean tries           : 13206
  Q4 worst-case tries     : 57198      <- SAMPLE MAX OF 20 DRAWS, NOT A BOUND. See the correction below.
  Q4 total wall-clock ms  : 167
  Q4 ms per run (mean)    : 8
  Q4 theoretical mean     : 16384

[PASS] test_Q4_costIsIndependentOfThePermissionSet()
  Q4 tries for 0x00CC (tax set)   : 5825
  Q4 tries for 0x20CC (hook A set): 17289
```

**A single sample of a geometric variable is not a cost estimate**, which is why the headline is
the 20-run mean (13,206, against a theoretical 16,384) rather than the lucky 5,825 of the first
draw. Worst case across 20 runs was 57,198 tries — still milliseconds.

> ### 🔴 CORRECTION (remediation round, F-9): **57,198 IS NOT A CEILING, AND A FRONT END MUST NOT USE IT AS ONE.**
>
> The line above says "worst case across 20 runs was 57,198". That is true and it is a **sample
> maximum of twenty draws**, not a bound — and the paragraph it sits in makes exactly the right
> argument about the *mean* and then leaves the *maximum* to be misread. It has been.
>
> **The independent audit of `ArgusV4HookedPortal` drew 48 samples and measured 114,482 — twice
> this number.** A sample maximum grows with the sample size; it does not converge to anything.
> The arithmetic says the same thing more sharply: for a geometric variable with `p = 2**-14`, the
> **expected** maximum of 20 draws is `(ln 20 + γ)/-ln(1-p) ≈ 58,537`. So **57,198 is not an
> unlucky outlier at all — it is almost exactly the typical maximum of twenty draws.** Reading it
> as a worst case reads a mid-point as an upper bound.
>
> **What it costs to believe it:** `P(X > 57,198) = (1-2**-14)**57198 = 3.05%`. A front end that
> gives up after 57,198 tries **abandons about one launch in every thirty-three** — and the
> creator sees a launch button that silently does nothing.
>
> **THE CEILING A FRONT END SHOULD USE IS ABOUT 151,000 TRIES.** Derived, not sampled:
> `n = ln(miss rate) / ln(1 - 2**-14)`.
>
> | miss rate | ceiling (tries) |
> |---|---|
> | 1 in 10 | 37,724 |
> | 1 in 100 | 75,449 |
> | 1 in 1,000 | 113,173 |
> | **1 in 10,000** | **150,898** |
> | 1 in 100,000 | 188,622 |
> | 1 in 1,000,000 | 226,346 |
>
> **150,898 rounds to 151,000 and is still milliseconds** — the search is keccak in a loop, and
> §6's own measurement is ~8 ms for a mean-length run, so a ceiling nine times the mean is tens of
> milliseconds. There is no reason to pick a tight one.
>
> **Two things this correction does NOT change.** (1) The distribution is unaffected by *which*
> permissions are wanted — `validateHookPermissions` compares all fourteen flags with `!=`, so
> every permission set is 1 in 2^14, and §6 proves that separately. The numbers above therefore
> apply to the shipped hook's `0x2044` even though this section was measured against `0x00CC`.
> (2) The failure mode at the ceiling is honest whatever the ceiling is: there is no fallback
> anywhere, a front end that gives up simply does not submit a transaction, and a wrong salt that
> IS submitted reverts. No path produces a pool with no tax.

Controls: the miner must find a `0x0000` target (it does, 3,260 tries) and a mined address must
**not** match a different target — otherwise the match test is vacuous and every number above is
meaningless.

**Independent cross-check, different implementation:** `cast create2 -e 00cc` (which pins 16 bits,
i.e. 4× *stricter* than the real 14-bit requirement, so an upper bound) returned in `0.02s`,
`0.00s`, `0.00s` across three runs.

**Conclusion: salt mining is not a cost, a risk, or a schedule item.** It is a build step measured
in milliseconds. Deployment cost is dominated by the hook's own bytecode and by the fact that the
address is fixed by the init code — so **any change to the hook's constructor arguments or
bytecode changes the address and requires re-mining**, which is a *process* consideration (the
address cannot be reserved before the code is frozen), not a compute one.

### 6.1 One instrument defect, fixed rather than worked around

`test_Q4_meanTriesOverTwentyRuns` first died with `MemoryOOG`. Cause: Solidity never frees memory,
and `abi.encodePacked` allocates 85 fresh bytes per attempt, so ~264,000 attempts across 20 runs
exhausted the arena. The fix was **not** to lower the run count — that would have quietly traded
away the statistic that makes the number trustworthy. The miner is now `external` and called as
`this.mine(...)`, so each run gets a fresh memory space. The single-run figure is identical before
and after (5,825), which is the check that the change measured nothing new.

## 7. Bonus — does a real USDC credit invoke `receive()`?

# **NO. Answered, on mainnet state. The custody spike's stated unknown is now a measurement.**

The custody spike left this open: under the shim it certainly does not (`vm.deal` writes the
balance directly), and on real Arc the precompile moves the balance below the EVM so it *probably*
does not either — but that was a guess, and if it DOES it is a re-entrancy surface.

It cannot be settled in a fork, because revm cannot execute the `0xef` precompile. It can be
settled from chain history, and the argument needs only two measurements:

**1. The v4 PoolManager has no `receive()` and no `fallback()`.** A bare value transfer with empty
calldata reverts:

```
  0x8366a3… (PoolManager) -> execution reverted
  0xF33341… (StateView)   -> execution reverted
  POSITIVE CONTROL, an EOA -> succeeds (0xe3b0c442…, the empty-return hash)
```

The EOA control fires with the identical call shape and the identical `--from`, so the revert is
about the callee, not about the caller's balance or the call form.

**2. Real USDC `Transfer` logs land on it, in successful transactions.**

| window (10,001 blocks each) | `Transfer` logs with `to == PoolManager` |
|---|---|
| 18,988,678 – 18,998,678 | **14** |
| 18,978,677 – 18,988,677 | **10** |
| 18,968,676 – 18,978,676 | **15** |

Controls in the same run: **2,193** USDC `Transfer` logs in the first window with no `to` filter
(positive — the measurement can detect a presence), and **0** with `to == 0xdead…dead` (negative —
the `to` filter discriminates). Two of the transactions were checked by receipt: both
`status = 0x1`.

**The inference is tight.** Logs are only emitted by successful transactions. If a `0x3600` USDC
credit invoked the recipient's `receive()`, every one of those 39 transfers into a contract that
has no `receive()` and no `fallback()` would have reverted and emitted nothing. They did not.
Independently, the PoolManager currently **holds 22,730 USDC** (`22730095284523861542128` native
wei ÷ 1e12), which it could not have accumulated if crediting it reverted.

**So: a USDC credit through the `0x3600` ERC-20 view does NOT invoke the recipient's `receive()`.**

### 7.1 The half that is different, and it matters for a hook

The above is about the **`0x3600` ERC-20 path**. The **native `0x0` path is not the same
mechanism**, and there the answer is the opposite by construction: `PoolManager.take(address(0),
to, amount)` is a raw `.call{value:}`, which is plain EVM and *does* enter the recipient. My own
`NativeV4Swapper` relies on exactly that — it has a `receive()` and its balance rose by the delta
in §5.

**Consequence for a v4 tax hook, and it splits on the §9 native-vs-ERC20 fork:**

- Quote the pool in the **`0x3600` ERC-20 view** → the hook's fee arrives with no callback into the
  recipient. No re-entrancy surface on the payout, and a fee recipient needs no `receive()`.
- Quote the pool in **native `0x0`** → the fee arrives as a value send that *does* execute the
  recipient's code, so a hostile or merely expensive fee recipient is on the hook's gas and inside
  its call frame. That is the `PUSH_GAS_STIPEND` / park-don't-revert problem `ArgusFeeLocker`
  already solves for the v3 path, and it would need solving again.

## 8. Claims in the brief: CONFIRMED, REFUTED, UNTESTED

### 8.1 CONFIRMED

| Claim | Measurement |
|---|---|
| `_update` makes the tax decision by comparing against a SINGLE address `mainPool` | `src/ArgusTaxToken.sol:114`, `:343`, `:354` |
| `from == mainPool` is a buy, skimmed out of the pool's OUTBOUND transfer | `:343`–`:353`, quoted in §1.2 |
| `to == mainPool` is a sell, charged as a surcharge on the seller's remaining balance | `:354`, `:377`–`:382`, quoted in §1.3 |
| the sell comment justifies that with a v3-specific fact about re-reading the pool's balance | `:358`–`:360`, quoted verbatim |
| Foundry: solc 0.8.24, optimizer 200, cancun, fuzz 512, no paris pin, no Hardhat | `foundry.toml` |
| `FORK_BLOCK = 18_050_000` works and the whole v4 stack predates it | reused from the custody spike; both v4 contracts have code there |
| `eth_getLogs` bounds the DIFFERENCE at 10,000, so a 10,001-block inclusive range is accepted | used throughout §7; the three 10,001-block windows all returned |
| the `0xef` marker covers the whole `0x1800…` page | inherited; re-exercised by the un-shim tests in §3 |
| `urllib` gets 403 from this endpoint; node fetch and curl do not | hit again in this session — a `urllib` probe returned 403 while `cast` and node `fetch` on the identical request succeeded |
| six of eleven live pools are `(0x3600, token, fee 10000, spacing 200, hooks 0)` | inherited; this spike's fixture uses that shape |
| one pool uses `currency0 = 0x0000…0000`, v4 NATIVE | inherited; and §5 swaps through it |
| fork tests must run single-threaded | followed; the full fork suite is green single-threaded (§11.1) |
| both hook addresses end in `cc`, "consistent with but not proof of" permission encoding | §4.2 — the decode confirms `0x0CC` is exactly the four swap-fee flags, so it is not coincidence |

### 8.2 REFUTED

**1. The framing of Q2 — "does the buy-side skim survive v4 settlement?" — presupposes that
settlement is the threat. It is not.** The brief's own ground rule 6 flags its v4 settlement
statements as hypotheses, correctly. Measured: v4's `take` performs **no** verification of what the
recipient received (§2.1), so the buy skim survives *more* comfortably than it does on v3. The
mechanism does die under v4, but from `mainPool` having no referent (§2.5) and from ERC-6909
(§2.6) — **not from flash accounting.** Had the spike answered only the question as posed, it
would have returned "yes, it survives" and been badly misleading.

**2. "v4 settles through flash accounting … not by a pool contract re-reading its own token
balance", offered as the reason an inbound skim might now be tolerated.** The premise is true and
the implication is false. v4's `settle()` credits `balanceOf(PoolManager) − syncedReserve` —
**what actually arrived** — so an inbound skim under-credits the debt and `unlock` reverts with
`CurrencyNotSettled()` (`0x5212cba1`, measured in §2.3, with a passing positive control on the
Argus shape in the same run). **The v3 conclusion at `:358`–`:362` holds verbatim under v4; only
its stated reason changes.**

**3. A selector absent from bytecode does not prove the function is absent** (§2.7). The brief's
ground rule 3 gives the false-positive direction from the custody spike. This spike measured the
**converse**: `balanceOf(address,uint256)` = `0x00fdd58e` appears zero times in the PoolManager's
24,009 bytes and **dispatches fine**, because the leading zero byte makes solc emit `PUSH3 fdd58e`
rather than `PUSH4 00fdd58e`. Control: `mint(address,uint256,uint256)` = `0x156e29f6`, no leading
zero, IS emitted as `PUSH4`. Ground rule 3 should be widened: **a grep is a hint in both
directions; only a call is evidence.**

**4. `SPIKE_POSITION_CUSTODY.md` is not complete.** Its §8 is `PENDING` (§0.1). Restored in §11.2.

### 8.3 UNTESTED — stated as untested rather than assumed

- **Uniswap's Arc guidance on the 1e12 native mismatch.** I did not read that guidance; the brief
  paraphrases it. I measured the *pool*, not the document, and found it functions (§5). If the
  guidance says something narrower than "a native pool is broken", I have not refuted it — I have
  only shown one native pool trading correctly.
- **What Hook A and Hook B actually are** (which product, whose). Out of scope and not attempted.
- **Why Hook A charged zero** on the §5 swap. Measured that it did; did not establish why.
- **The two unidentified revert codes** `0xc52a9bd3` and `0x8ef0017c` (§4.3). ~23 candidate error
  names tried, none matched. Reported as raw codes.
- **Whether `beforeSwapReturnDelta` can express the Argus split** (creator / burn / dividend) in
  one hook call. This spike established that the permission exists and is deployed twice on Arc;
  it did **not** build a hook that takes a fee. That is the next spike, not this one.

## 9. RECOMMENDATION — my opinion, separated from the measurements

> Everything above this line is measured. Everything below it is judgement, and the decision is
> not mine. If you read only two things, read §2.6 and §6.

### 9.1 The token-level tax must be DELETED, not ported

Not "supplemented by a hook" — **deleted from the v4 path**. §2.6 is the reason: a trader can take
swap proceeds as an ERC-6909 claim, hold it, and transfer it to anyone, and the taxed ERC-20's
`_update` never runs. Measured, both halves, with the tax jar empty throughout. No amount of care
inside the token can close that, because v4 offers a settlement path that never calls the token.

Keeping a `mainPool`-comparison tax alongside a hook would be **worse than deleting it**, because
it would still be wrong in the three ways §2.5 lists — taxing every v4 pool of the token, taxing
LP adds, taxing unrelated flash accounting — while collecting nothing from anyone who routes
through claims. It would be a tax on the unsophisticated only. That is the outcome to avoid.

### 9.2 What replaces it, and what that costs the token

**A `beforeSwap`/`afterSwap` hook with both return-delta flags — permission set `0x00CC`.** This is
not a design I am proposing on paper: **two hooks with exactly these flags are already live on Arc,
both on `lpFee = 0` pools** (§4.2), and one of them cleared a real swap under test (§5). Mining the
address is ~13,000 tries and ~8 ms (§6) and is not a consideration.

**What this does to fee-on-transfer behaviour for NON-POOL transfers — the part the brief asks
about explicitly, and the part I think is the real win:**

Today the token is fee-on-transfer *in principle* but untaxed wallet-to-wallet (`:383`–`:386`). Its
`_update` still branches on every single transfer, and that branch is what creates the whole class
of problems: the max-sell zero-tax clamp (`:364`–`:372`), the router-custody clamp (`:374`–`:376`),
LP adds being indistinguishable from sells (`:355`–`:356`), and the need for an exemption list at
all.

Under a hook, **the token becomes a plain, untaxed ERC-20 with no `_update` override.** Every one
of those problems disappears rather than being managed:

- No max-sell clamp, because the fee is taken from the swap delta, not from a balance that might
  be too small. **The "a max-sell pays ZERO sell tax" concession at `:364`–`:372` — which is
  currently unavoidable — simply ceases to exist.**
- No router-custody clamp, for the same reason.
- LP adds are not taxed, because `beforeSwap` does not fire on `modifyLiquidity`.
- **No exemption list**, and no `isExempt[address(0)]` subtlety (§2.4).
- The token stops being fee-on-transfer entirely, which makes it compatible with aggregators,
  bridges and vaults that currently have to special-case it.

The cost is honest and should be stated plainly: **the tax then applies only to swaps through pools
that use the hook.** A v3 pool, a v4 pool without the hook, or an OTC transfer pays nothing. That
is strictly *narrower* than today's design intends — but §2.6 shows today's design does not
actually achieve the wider scope under v4 either, so the choice is between a narrow tax that works
and a wide tax that is trivially avoidable. **I would take the narrow one.**

### 9.3 The native-vs-ERC20 quote fork: I recommend the `0x3600` ERC-20 view

Both denominations exist on Arc and both work (§5 proves the native one trades). This is genuinely
close, and the two measured considerations point in opposite directions:

**For native `0x0`:** it is the only v4 configuration in either spike that is **end-to-end real
under test with nothing emulated** (§5.1) — no USDC shim anywhere. That is a real and permanent
improvement to how confidently this stack can be tested, and it should not be dismissed.

**For the `0x3600` ERC-20 view, which is what I recommend:**

1. **§7.1 is the deciding measurement.** A USDC credit through `0x3600` does **not** invoke the
   recipient's `receive()`. A native `take` **does** — it is a raw `.call{value:}`. So the native
   denomination puts arbitrary recipient code inside the hook's call frame on every fee payout,
   which is the gas-stipend / park-don't-revert problem `ArgusFeeLocker` already had to solve once
   for v3. The ERC-20 view removes that surface rather than re-solving it.
2. It is what the existing stack already assumes end to end — `ArgusUnits`, `setMainPool`'s quote
   check (`:249`–`:254`), the locker's 6dp/18dp discipline. Switching to native is a scale change
   through all of it, and §5's KLIK pool shows exactly the trap: correct on chain, off by 1e12 to
   any reader who assumes 6dp.
3. Six of the eleven live pools use it; one uses native. The liquidity conventions and whatever
   routing exists are on the ERC-20 side.

**So: `0x3600`, and pay for it by keeping the shim in the test path.** If the testability argument
is judged to outweigh the re-entrancy surface, native is defensible — but then the payout path
needs a stipend and a park-don't-revert fallback designed in from the start, and that should be a
deliberate decision recorded at the time, not discovered later.

### 9.4 What I would NOT do

- **Do not put swap-back inside the hook.** `:395`–`:397` bans it from `_update` because the v3
  pool lock is held. Under v4 the equivalent is the `unlock` lock, and a hook runs inside it. The
  ban carries over; the reason needs rewording, exactly as `:358`–`:360` does.
- **Do not use `mainPool` for anything under v4.** It has no referent (§2.5). If a v4 pool identity
  is needed, it is a `PoolId`, and it is the hook that knows it — not the token.
- **Do not try to tax ERC-6909 claim transfers.** They are PoolManager state; the token cannot see
  them and a hook is not called on them.

### 9.5 The scope boundary I did not cross

`ArgusTaxToken._update` calls `_syncShares` on every transfer (`:398`, `:404`–`:408`), which is how
the dividend tracker learns balances. **Deleting the `_update` override deletes that too**, and
what replaces it depends on the `eligibleSupply` decision, which the brief puts explicitly out of
scope and says is still open with the client. **I stopped here rather than designing around it, as
instructed.** Flagging it because it is a real consequence of §9.1 and whoever takes the
`eligibleSupply` decision needs to know that this spike's recommendation lands on it.

## 10. Still unknown — stated as unknown, not assumed

1. **Why Hook A took zero fee** on the §5 swap, despite holding both return-delta permissions.
   Measured that it did (balance *and* ERC-6909 claim both unchanged); did not establish whether
   that is a zero rate, a threshold, a direction, or a whitelist.
2. **The two unidentified revert codes**, `0xc52a9bd3` (Hook B `beforeInitialize`) and `0x8ef0017c`
   (Hook B `afterSwap`). Not in ~23 candidate error names.
3. **Whether a single `beforeSwap`/`afterSwap` hook can express the Argus split** (creator / burn /
   dividend) without a second transaction. This spike proved the *permission* exists and is
   deployed; it never built a fee-taking hook. **That is the next spike and it is the one that
   would de-risk the actual build.**
4. **Gas cost of a taxed swap under a hook.** Not measured — there was no hook to measure. Every
   gas figure in this spike is for the token-level mechanism that §9 recommends deleting.
5. **Whether Arc's node-level blocklist on native transfers interacts with a hook payout.** Not
   emulable, per `ArcPoolFixture`, and untouched here. It bears on §9.3.
6. **What the two live hooks are** — which product, whose, and whether either is a launchpad's.
   Out of scope; `0x44b1…` was likewise not re-identified, per the brief.
7. **Whether the 39 USDC transfers in §7 are representative.** They are three 10,001-block windows
   near head. The inference does not need volume — one successful transfer into a
   `receive()`-less contract is sufficient — but I did not check that the PoolManager's *entire*
   balance history is free of some other crediting mechanism.
8. **Everything about routers.** Real traders reach v4 through the UniversalRouter or an
   aggregator, and this spike drove the PoolManager directly. §2.6's bypass is a *capability*
   available to anyone who writes their own callback; whether any deployed router exposes it to an
   ordinary user is **not** established, and that materially affects how urgent §2.6 is.

## 11. What was written, and what was not

**Added (all new files):**

| File | Purpose |
|---|---|
| `contracts-ark/SPIKE_V4_TAX_HOOK.md` | this report |
| `contracts-ark/test/fork/SpikeV4Tax.t.sol` | Q2: the taxed-token fixture, the claim-path swapper, and the currency-leg decomposition (11 tests) |
| `contracts-ark/test/fork/SpikeV4Hooks.t.sol` | Q3/Q3b: hook capability probes and the native-pool swap (4 tests) |
| `contracts-ark/test/unit/SpikeV4SaltMining.t.sol` | Q4: salt mining (4 tests) |
| `contracts-ark/tools/spike-hook-decode.mjs` | hook permission-bit decoder, with its own positive control |

**Modified:** `contracts-ark/SPIKE_POSITION_CUSTODY.md` — §8 restored (§0.1). That is the only
pre-existing file touched, and it is a report, not code.

**NOT modified:** anything under `src/` (not one line), `foundry.toml`, `Makefile`, `Arc.sol`,
`ArcV4.sol`, `Fixtures.sol`, `ArcPoolFixture.sol`, `SpikeV4Custody.t.sol`, or any other existing
test. `remappings.txt` is generated and gitignored. **No new dependency was installed** — `make
setup` remains sufficient to reproduce everything.

`SpikeV4Tax.t.sol` **imports** `DirectCustody` and `V4Swapper` from `SpikeV4Custody.t.sol` rather
than reimplementing them, so the LP-open and swap paths are the exact ones the custody spike
already proved.

### 11.1 Verification

- `forge test --no-match-path 'test/fork/*'` → **308 passed, 0 failed** (was 304 before this spike;
  +4 salt-mining tests).
- `forge test --match-path 'test/fork/*' --threads 1` → **137 passed, 0 failed**, exit 0 (was 122;
  +15 tax and hook tests).
- No 429s were seen in the single-threaded run, so no failure needed the custody spike's
  re-run-with-files-removed procedure this time.

### 11.2 Fork blocks used, and why there are two

| Pin | Used by | Why |
|---|---|---|
| **18,050,000** | `SpikeV4Tax.t.sol` | the repo's existing `ArcPoolFixture.FORK_BLOCK`; results cache alongside every other fork test |
| **18,985,000** | `SpikeV4Hooks.t.sol` | both live hooks were deployed *after* the repo pin — their pools were initialized at 18,854,497 / 18,909,031 / 18,919,310 — so at 18,050,000 they do not exist |

Nothing else in the repo is affected by the second pin, and every result from it says so.

### 11.3 How to reproduce everything

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org

# Q2 - the load-bearing question
forge test --match-path 'test/fork/SpikeV4Tax.t.sol' --threads 1 -vv

# Q3 / Q3b - the two live hooks and the native pool
forge test --match-path 'test/fork/SpikeV4Hooks.t.sol' --threads 1 -vv
node tools/spike-hook-decode.mjs \
  0xf73a3f56c533f7f1146fbc97806f07efa66ce0cc \
  0x11e652f7538f25228644c89ceff69c34dfb6e8cc \
  0x0000000000000000000000000000000000002400   # the Hooks.sol worked example, as a control

# Q4 - salt mining
forge test --match-contract SpikeV4SaltMiningTest -vv
```

### 11.4 Instrument defects found in this spike's own work

Recorded together because there were four, all caught by controls rather than by review, and the
pattern is the point.

| # | Defect | What it would have produced | Caught by |
|---|---|---|---|
| 1 | sells run without priming price into the range | **"v4 tolerates an inbound skim"** — the exact opposite of the truth | the `lastBranch` assertion (§2.4) |
| 2 | fixture minted before setting `isExempt[address(0)]`, so `_mint` took the BUY branch | a spurious `"BUY"` on a sell, and a false claim about `_update`'s branch order | the same assertion; led to finding `ArgusTaxToken.sol:219` is load-bearing |
| 3 | Hook A's pool key passed to Hook B | **"Hook B advertises three hooks it does not implement"** — dramatic and wrong (§4.4) | added a `poolId`-is-initialized assertion |
| 4 | 20-run salt mining hit `MemoryOOG` | either a crash, or a quiet reduction to fewer runs — discarding the statistic that makes the number trustworthy | the failure itself; fixed by routing each run through an external call (§6.1) |

Defect 1 is the serious one: it was a **passing test measuring nothing**, and a weaker assertion
would have shipped its inverted conclusion as this spike's headline.
