# SPEC/IMPLEMENTATION — PORTAL #6: QUOTE ADMISSION BY GOVERNED ALLOWLIST

> **2026-09-10: the two-class model is SUPERSEDED by §0.** §0b and §1-§9 record the
> two-class build as it landed (`e7ee538`) and are kept as history. Where they disagree
> with §0 or with the source, §0 and the source win.

Specification and landed implementation, in one document, because they were written
together and diverged from each other twice during the build - see §8 for both times.
Branch `feat/portal6-admission-impl`, off `origin/arc-chain` at `f020bfb` (worked in an
isolated `git worktree`, not the shared checkout - see §9). Nothing under `ark-web/`
touched; no deployed contract (`ArgusV4HookedPortal.sol` or anything it links) modified;
nothing deployed or broadcast.

**The repository wins over this document.** Every claim below was read from source after
this round's own edits, not carried over from an earlier round's report - §8 lists the
specific case where an earlier report's claims did not match this tree at all.

---

## 0. THE RULING: GOVERNANCE APPROVES QUOTE TOKENS, NOT LAUNCHERS

The owner ruled against the two-class model. Final:

1. **The admin (the 2-of-3 Safe) approves each quote TOKEN.** An unapproved token cannot
   launch, whoever calls. A quote that can pause or blacklist turns every sell into a revert
   (a dead market, `SPEC_PORTAL6.md` §2.4), it can gain that power in any later block, and no
   launch-time guard sees a later block. The only defence is refusing such tokens by name.
2. **Approving and revoking are both instant**, by the owner's revised ruling (the first
   version queued approvals behind `timelockDelay`). An approval therefore gives watchers
   no on-chain notice before a launch can use it.
3. **The default quote is approved at construction and cannot be revoked** (§0.3).

§6's limitation is unchanged: a quote that is not native-mirrored is not fund-safe through
the current `lockerImpl`/`splitterImpl`, so approve only native-mirrored quotes until the
ERC-20 splitter and token land.

### 0.1 Removed

`issuerAllowlist`, `addIssuer`, `removeIssuer`, `quoteClass`, `IssuerAllowlisted`,
`IssuerDelisted`; `GuardsLib.sol` (G2-G6, the market-reference battery); `Portal6Types.sol`
(`QuoteRef`, `QuoteClass`, `IArgusV4QuotePolicy`); `Pointer.POLICY` and the `policy` slot;
the `v3Factory` and `v3PositionManager` immutables; `Portal6Extras`, so the constructor is
back to Portal #5's eleven arguments; `isOwnLocker`, whose only reader was G5, so its SSTORE
leaves every launch; and `raiseTimelockDelay`. `V4HookedLaunchParams.quoteRef` is now
`address quoteAsset`.

### 0.2 Added

| function | gate | does |
|---|---|---|
| `approveQuote(quote)` | admin, instant | G1; `QuoteAlreadyApproved` if approved; `QuoteApproved` |
| `revokeQuote(quote)` | admin, instant | `DefaultQuoteNotRevocable`, `QuoteNotApproved`; `QuoteRevoked` |
| `quoteApproved(quote)` | view | public mapping |
| `launch` | anyone | `QuoteNotApproved` unless approved, then G1 |

G1 (`_assertQuoteShape`: code, `decimals() <= 18`, error `QuoteShape`) now lives in the
Portal and runs at approval, at every launch, and on the default in the constructor (Arc
mainnet's `0x3600` passes: 1,798 bytes of code, `decimals()` 6). The fee-on-transfer probe
in `ArgusV4DevBuyERC20` is unchanged.

The surface, from `forge inspect ArgusV4Portal6 methods` after the wiring (48 methods): the
quote functions are `approveQuote`, `revokeQuote`, `quoteApproved` and `defaultQuoteAsset`,
and the delay functions are `queueTimelockDelay`, `executeTimelockDelay`,
`cancelTimelockDelay`, `pendingTimelockDelay`, `timelockDelay` and `MAX_TIMELOCK_DELAY`.
Every other queue, execute, cancel or eta name belongs to pointers and hook code, and no name
contains issuer, policy or raise. This listing is what shows there is no quote queue. The
unit tests only check that the four removed queue selectors and the removed raise no longer
dispatch, and a queue under a new name would pass them.

### 0.3 The default quote cannot be revoked

`revokeQuote(defaultQuoteAsset)` reverts `DefaultQuoteNotRevocable`. `tokenImpl`,
`lockerImpl` and `splitterImpl` are built for it, so revoking it halts every launch the
deployment exists for. That is a pause, and the admin cannot pause. If the default ever
turns against the line, the remedy is a new Portal, as it is for `tokenImpl`. The
constructor emits `QuoteApproved(default)`, so the approved set can be rebuilt from logs.

### 0.4 The two Portal #5 carryovers (`REMEDIATE_PORTAL_SETTABLE_POINTERS.md`, PR #53)

- **The timelock raise is queued.** `raiseTimelockDelay` is deleted. In its place is
  `c8095fb`'s shape without `queuedCount`: `queueTimelockDelay(newDelay) → eta` (behind the
  CURRENT delay; one pending slot, a re-queue overwrites and restarts the clock),
  `executeTimelockDelay(expected)`, `cancelTimelockDelay()`, `pendingTimelockDelay()`.
- **The hook blob.** The post-deploy code check was already in `_deployHook` on this
  branch, inherited from `arc-chain`, but under `HookDeployFailed`. It now reverts
  `HookHasNoCode(hook)` as `90bba5a` has it, so "the CREATE2 failed" and "the blob is not
  a program" read differently. `queueHookCode` also refuses any blob whose first byte is
  STOP (`hex"00"` included), which always deploys empty. That is a typo screen; the
  post-deploy check stays the bound.

### 0.5 Size and tests

`forge build src/ArgusV4Portal6.sol --sizes`, forge 1.5.1-stable, `foundry.toml` unchanged:

| | runtime | margin |
|---|---|---|
| before (`e7ee538`, two-class) | 21,978 | 2,598 |
| two-class admission removed, nothing added | 20,298 | 4,278 |
| queued approval and both carryovers (`0e76ef2`) | 22,753 | 1,823 |
| instant approval and both carryovers (`6d7d44d`) | 22,000 | 2,576 |
| token wired (`ArgusV4LaunchToken6`, §0.7) | 22,023 | 2,553 |

Removing the two-class admission freed 1,680 bytes; the instant allowlist, inline G1 and the
two carryovers cost 1,702. Instant approval is 753 smaller than the queued version. The
before figure matches §9 exactly, on forge 1.5.1 where §9 ran 1.7.1. A whole-project
`forge build --sizes` (122 files) at `0e76ef2` compiles clean. At `88a809e`, after the token
merge, it reported every artifact current and printed the table: `ArgusV4LaunchToken6`
5,334, `ArgusV4RewardTracker6` 8,686. Both runs exit 1 only because `IdentityPortal`, a
Portal #5 test double, is 28,001 bytes (pre-existing; see
`REMEDIATE_PORTAL_SETTABLE_POINTERS.md` §5).

`test/unit/ArgusV4Portal6Admission.t.sol`: 23 tests, all green. `Portal6QuoteAllowlistTest`
(21) drives a real constructed Portal, including an approve-then-launch in one block with no
warp, a `tokenImpl` built for another default quote refused at construction, and a launch
built on a `RETURN(0,0)` blob that reverts `HookHasNoCode(<predicted hook>)`, controlled by
the audited blob's `HookDeployFailed`. `DevBuyERC20FeeOnTransferTest` (2) is unchanged.
`test/unit/ArgusV4LaunchToken6.t.sol` stays 19/19 after the wiring.

### 0.6 Where the earlier documents did not match the source

- PR #53 says `queueHookCode` accepts zero-length code. This branch already refused it; only
  `hex"00"` got through. #53 also says `_deployHook` has no code check; this branch had one.
  #53 describes the deployed Portal #5, not this source.
- §2.2 and the contract header said "twelve hours"; `INITIAL_TIMELOCK_DELAY` is 4 hours. The header now says four; §2.2 is kept as history.
- The contract's storage comment said `Launch` had ten fields and `LAUNCH_STRUCT_WORDS` was
  10. Both are 11; the comment is fixed.

### 0.7 The token is wired (`ArgusV4LaunchToken6`, merged from `80bf444`)

- `_deployParts` initializes the token through `IArgusV4LaunchToken6`, with the launch's
  quote as the ninth argument (selector `0x92e481f4`). The call lives in a private
  `_initToken` beside `_initSplitter`: inline, it put `_deployParts` over the legacy code
  generator's stack limit (`LValue.cpp:51`).
- The constructor's F-3 check reads `defaultQuoteAsset()` off `tokenImpl`. The token's
  `quoteAsset()` is now per-clone storage and reads zero on the implementation, so the old
  check would refuse every deploy.
- The token pays QUOTE-mode dividends in the launch's own quote, so a tracker whose
  `payoutAsset` is neither pool currency is unreachable again; the Portal's comment says so.
- Only `lockerImpl` and `splitterImpl` still assume a native-mirrored quote (§6). The
  Portal-level call carrying `b.quoteAsset` is compile-checked against the interface; no
  test here launches far enough to reach it.

---

## 0b. THE TWO-CLASS ROUND: WHAT IT WAS, AND WHAT IT WAS NOT (SUPERSEDED BY §0)

The client's ruling: Portal #6 admits a quote asset one of two ways.

* **Class A (`QuoteClass.ALLOWLISTED`)** — the *issuer* (the address calling `launch`) is
  on an owner-gated allowlist. Trusted by identity. No reference market is checked.
* **Class B (`QuoteClass.PERMISSIONLESS`)** — the default for every address not on that
  list. The quote must prove a live, locked reference market on a venue this Portal
  trusts, via the six guards G1–G6.

This is a **different premise** from `SPEC_PORTAL6.md` (branch `spec/portal6-any-token`,
open as PR #56, not merged to `arc-chain`), which specifies a **single-class** model:
G1–G6 run for every launch, unconditionally, and the "policy adapter" it defines
(`IArgusV4QuotePolicy`) governs which quote assets and lockers are trusted, not which
*issuers* are. Neither `SPEC_PORTAL6_ADMISSION.md` nor a two-class branch existed
anywhere in this repository before this round — confirmed by `git log --all` and a
full-history grep for `quoteClass`, `QuoteRef`, "class A", "class B" and "two-class",
all before this round's commits. This document amends `SPEC_PORTAL6.md`'s guard table to
the two-class shape; it does not claim to have found that shape already written down.

**Scope, stated plainly, because the honest limitation is the load-bearing part of this
round:**

This round lands the **admission decision** — the two-class guard battery that decides
whether a launch's chosen quote asset is accepted — as real, compiled, tested Solidity in
`ArgusV4Portal6.sol`, a genuinely new contract, not a scratch project. It does **not**
land `SPEC_PORTAL6.md`'s §2.2/§2.3 rewrite of `SPLITTER_IMPL`/`lockerImpl` for a quote
asset that is not native-balance-mirrored. §6 states exactly what that costs and why it
was not attempted here.

---

## 1. THE REAL SOURCE, LOCATED AND MEASURED BEFORE ANYTHING WAS BUILT

**Portal #6 had no real (non-scratch) source anywhere in this repository before this
round.** `src/` at `f020bfb` contains `ArgusPortal.sol`, `ArgusV4Portal.sol`,
`ArgusV4HookedPortal.sol` (Portal #5, deployed, immutable-USDC-pinned) — nothing named
Portal 6. `MEASURE_PORTAL6_CORE_SIZE.md` (branch `measure/portal6-core-size`) measured a
**scratch copy** of `ArgusV4HookedPortal.sol` under `evidence/portal6-core-size/`, never
committed to `src/`, and that measurement's guard library (`GuardsLib.sol`, single-class,
G1–G6 only) is a different design from this round's — it has no `QuoteClass`, no
`issuerAllowlist`, and its G4/G5 are unfixed and un-widened. This round did not "resume"
that work; it built fresh, and where it used that scratch code as a reference it says so
in-line.

**The baseline it measured against:** `ArgusV4HookedPortal.sol` (Portal #5) runtime at
`f020bfb`, rebuilt with the repo's own `forge build --sizes` (solc 0.8.24, optimizer on,
200 runs, cancun) — **20,652 bytes**, matching `MEASURE_PORTAL6_CORE_SIZE.md`'s own
figure and `cast code` against the live deployment
(`0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E`). Confirmed before writing a line of new
code, in a clean git worktree isolated from a concurrently-active checkout of this same
repository (§9).

---

## 2. THE TWO-CLASS SPLIT

### 2.1 The guard table, reclassified

| # | check | runs for Class A | runs for Class B |
|---|---|---|---|
| G1 | quote has code, `decimals()` ≤ 18 | **yes** | yes |
| fee-on-transfer probe | pulled amount == declared amount | **yes** | yes |
| G2 | v3 ref pool contains the quote, resolves on the canonical factory | no | yes |
| G3 | v4 ref pool contains the quote, has been initialized | no | yes |
| G4 | reference market depth ≥ floor (v3: FIXED, §3; v4: unfixed, §3) | no | yes |
| G5 | the reference position is locked (FOUR states, §4) | no | yes |
| G6 | `policy.permitQuote(quote, ref)` | no | yes |

G1 and the fee-on-transfer probe are **mechanical correctness checks the Portal's own
accounting depends on regardless of who is launching** — not trust judgements — so they
run for both classes. G2–G6 are the market-reference battery; a Class-A launch never
reads `ref.v3Pool`/`ref.positionId`/the `ref.v4Key*` fields at all, because it is trusted
by identity instead.

### 2.2 `issuerAllowlist`, deliberately NOT behind the pointer timelock

`ArgusV4Portal6` already carries a governed settable-pointer system for
`lockerImpl`/`splitterImpl`/the hook blob (queue → 12h wait → execute, `admin`-gated).
This round adds a **fourth** pointer, `Pointer.POLICY`, reusing that exact machinery for
the Class-B policy adapter (§5) — the client's own plan for a fourth pointer
(`SPEC_PORTAL6.md` §3.4) is followed here.

`issuerAllowlist` is **not** a fifth pointer. `addIssuer`/`removeIssuer` are plain
`onlyAdmin` functions with no queue and no delay:

```solidity
function addIssuer(address issuer) external onlyAdmin { issuerAllowlist[issuer] = true; ... }
function removeIssuer(address issuer) external onlyAdmin { issuerAllowlist[issuer] = false; ... }
function quoteClass(address issuer) public view returns (QuoteClass) {
    return issuerAllowlist[issuer] ? QuoteClass.ALLOWLISTED : QuoteClass.PERMISSIONLESS;
}
```

**Why no timelock, stated as a decision rather than an omission:** a pointer swap
replaces *code every future launch is built from* and is reversible only by a second
swap, twelve hours later. Adding or removing an issuer is reversible in the *same block*
by `removeIssuer`/`addIssuer` again — the failure mode a timelock defends against
(a compromised admin doing something slow-moving and hard to undo) does not apply the
same way to a single boolean per address. Proven, not merely asserted:
`test_addIssuer_isNotBehindATimelock` in `test/unit/ArgusV4Portal6Admission.t.sol` calls
`addIssuer` and reads `issuerAllowlist` true in the same transaction, with no
`vm.warp`/`queuePointer`/`executePointer` anywhere in the test.

`QuoteClass.PERMISSIONLESS == 0`, so an issuer nobody has named defaults to the guard
battery, never to trust — `issuerAllowlist` is empty at deploy and this round proposes
and adds **no addresses**, exactly as instructed.

---

## 3. G4, FIXED FOR v3

**The defect this replaces:** `SPEC_PORTAL6.md`'s and the scratch measurement round's G4
compared `pool.liquidity()` (v3) or `StateView.getLiquidity(id)` (v4) against one
`depthFloor` number. `liquidity()` is the pool's internal virtual-reserve unit — not
comparable across pools of different tick spacing, and not comparable across quote assets
of different decimals. A single floor meant one thing on a 6-decimal quote and a
different, much smaller, thing on an 18-decimal one.

**The fix, in `GuardsLib._v3`:**

```solidity
uint8 dec = IERC20Metadata(q).decimals();          // <= 18, guaranteed by G1
uint256 bal = IERC20BalanceLike(q).balanceOf(pool);
uint256 normalized = dec == 18 ? bal : bal * (10 ** (18 - dec));
if (normalized < floorNormalized18 || bal == 0) revert RefDepth();
```

The quote asset's **own balance held by the pool**, scaled to a canonical 18 decimals,
replaces the venue's internal liquidity unit. This is directly comparable regardless of
what the quote is, and is a harder figure to game than an in-range-only virtual-liquidity
number, since it counts real tokens the pool actually holds rather than a function of the
current tick.

**Proven with a real decimals mismatch, not just asserted:** `test_G4_v3_normalizesAcrossDecimals`
mints `1_500_000` raw units (1.5 tokens) of a 6-decimal mock quote into a mock pool
against a `1e18` (1.0, normalized) floor — a comparison that would fail by twelve orders
of magnitude unnormalized and clears correctly once scaled.
`test_G4_v3_belowNormalizedFloorReverts` is the negative control at `0.5e18` normalized
against the same floor.

**G4-v4 is deliberately left unfixed**, per the original instruction to flag rather than
silently carry it forward. `GuardsLib._v4` still compares `StateView.getLiquidity(id)`
against a raw floor, and the code carries a loud, named, grep-able marker:

```solidity
// G4-v4: DELIBERATELY UNFIXED. TODO(GuardsLib-G4-v4): ...
```

v4 positions are read through `getPositionLiquidity`, a different shape than a pool-held
ERC-20 balance, and normalizing that correctly needs its own measured round rather than a
copy-paste of the v3 fix. It is not equivalent to the guard beside it and the comment says
so.

---

## 4. G5, WIDENED FROM ONE ADMITTED STATE TO FOUR

`SPEC_PORTAL6.md`'s original G5 admitted exactly one shape —
`policy.isLocker(owner) == true` — and named its own limitation: "locked" was an
allowlist membership, not a property of the position. This round adds three more states
and one rejection, checked in this order:

1. **BURNED** — `owner == 0x…dEaD`. Nothing to trust; the position can never move again.
2. **REJECTED (same controller)** — `owner == creator`, or `Ownable(owner).owner() ==
   creator`. A creator locking their own reference position to themselves and presenting
   it as proof is not a lock, it is a mirror — checked *before* either admitted state
   below, not after.
3. **ADAPTER-ALLOWLISTED** — `policy.isLocker(owner)`. The original admitted state,
   unchanged.
4. **OUR OWN LOCKER** — `owner` is registered in the Portal's own `isOwnLocker` mapping,
   written by `_deployParts` for every locker this Portal has ever cloned. Trustless in a
   way state 3 is not: it does not depend on the admin having remembered to allowlist
   anything, because the check is "did THIS Portal deploy it", not "did someone say so".
   `GuardsLib` reads it back through a `IOwnLockerRegistry(address(this)).isOwnLocker(...)`
   staticcall — under the DELEGATECALL the library already runs behind, `address(this)`
   is the Portal, so this is a real external read of the Portal's own storage, not a
   second copy of it.

Any owner matching none of the four states reverts `RefLock()`.

**A real, non-cosmetic defect this widening's own test suite found and closed:** the
same-controller check (state 2) originally wrapped `IOwnableLike(owner).owner()` in a
bare `try/catch` on the assumption that a codeless `owner` would be caught by the
`catch` clause. It is not. Solidity inserts an `extcodesize` check after a call that
expects return data; when the target has no code, that check reverts *"call to
non-contract address"* — a failure mode that propagates straight through `catch` rather
than being caught by it, because it happens in the ABI-decode step the try/catch wraps,
not in the callee's own execution. Measured directly: **every G5 test whose `owner` was a
bare address failed the whole `GuardsLib.check` call** before the fix, including the
positive cases (burned, adapter-allowlisted, our-own-locker) that have nothing to do with
the same-controller path at all, because `_checkLock` calls `_sameController` first, on
every owner, unconditionally. Fixed with one guard clause:

```solidity
function _sameController(address owner, address creator) private view returns (bool) {
    if (owner == creator) return true;
    if (owner.code.length == 0) return false;   // <- the fix
    try IOwnableLike(owner).owner() returns (address o) { return o == creator; }
    catch { return false; }
}
```

which is also the semantically correct answer independent of the crash: a codeless
address cannot *be* a controller, so there is nothing to check. Caught by this round's
own test suite before landing, not by a later audit — see §7.

---

## 5. FEE-ON-TRANSFER, CHECKED FOR BOTH CLASSES

`SPEC_PORTAL6.md` §1.4 named fee-on-transfer as "only measurable by a probe transfer,
which needs quote the Portal never holds" and accepted it unchecked. That reasoning does
not apply here: under the two-class model every dev buy is funded by
`ArgusV4DevBuyERC20.devBuy` pulling `p.devBuyQuote` via `safeTransferFrom` — for **every**
quote, including the default one (`launch` is not payable at all on this contract; see
§6) — which means the pull *is* the probe, for free:

```solidity
uint256 quoteBefore = IERC20(quote).balanceOf(address(this));
IERC20(quote).safeTransferFrom(msg.sender, address(this), offered);
uint256 received = IERC20(quote).balanceOf(address(this)) - quoteBefore;
if (received != offered) revert FeeOnTransferQuote();
```

Checked for both admission classes, deliberately — it is a correctness check on what
actually arrived, not a trust judgement about who is launching, and Class A trusting an
issuer's *identity* says nothing about whether that issuer's chosen *token* charges a
transfer fee.

**Proven with a real fee-charging token, and a positive control that reaches the full
round trip:** `DevBuyERC20FeeOnTransferTest.test_feeOnTransferQuote_reverts` mints a
mock ERC-20 that skims 10% on every transfer and asserts `FeeOnTransferQuote()`;
`test_control_ordinaryQuote_devBuyCompletes` drives an *ordinary* mock quote through the
identical path — pull, `unlock`, a mock PoolManager settling a lossless swap, refund —
and asserts the final balance, proving the probe does not fire on the common case before
being shown to fire on the fee-charging one.

**§7 of the original brief for this round asked for a count of Portal #5's live launch
population to confirm this probe against, citing a prior "confirm-step" finding
(`mine.mjs:136`, "drops the sell tax from the on-chain confirm step") and a committed
report to source it from rather than re-deriving.** Neither exists in this repository:
`git log --all` and a full-tree grep for `mine.mjs`, "confirm step" and the quoted phrase
return nothing, and there is no salt-miner file at that path. **This probe is new code on
an unreleased line (`ArgusV4Portal6`, never deployed) — it does not touch Portal #5's
salt miner, its dev-buy pull, or anything with a live launch population to count.**
Stated here rather than fabricated, per the standing rule that a document from an earlier
round is a hypothesis about this tree, not a fact about it, until re-read here.

---

## 6. THE LOUD LIMITATION: WHAT "ADMITTED" DOES NOT YET MEAN FOR FUND SAFETY

`ArgusV4Portal6` and `ArgusV4DevBuyERC20` correctly pull, swap and refund an **arbitrary**
admitted quote asset — that machinery is genuinely general and is exercised by the tests
above. `lockerImpl` and `splitterImpl` are **not** rewritten by this round, and their
*delivery* halves (the LP-fee harvest, the tax payout) still assume the quote behaves
like Arc's `0x3600` — a balance whose native-18dp view and ERC-20-6dp view are the *same
underlying balance* (`ArgusUnits`'s own header), so a `call{value:}` send safely proxies
whatever ERC-20 amount the Portal collected.

For `defaultQuoteAsset` (Arc's canonical one) this is correct: a quote pulled via
`safeTransferFrom` increases the *same* balance a native `call{value}` would move, so
every downstream payout is exactly as fund-safe as Portal #5's.

For a **genuinely disjoint** quote asset admitted via Class A or Class B, it is **not**:
the splitter's `_pushQuote`/`claim` still convert the accounted figure to native wei and
send native value, which has no relationship to an arbitrary ERC-20's balance. A launch
under such a quote opens its pool and settles its dev buy correctly; its **ongoing LP-fee
and tax payouts to creator and treasury are not fund-safe** until `SPEC_PORTAL6.md`
§2.2/§2.3's `SPLITTER_IMPL`/`lockerImpl` rewrite ships — explicitly out of this round's
scope, for the reasons in §0.

**The operational consequence:** deploy-time policy (who is on `issuerAllowlist`, what
`policy.permitQuote`/`depthFloor` accept) is expected to keep the admitted population to
native-mirrored quotes until that pair ships. Nothing in this contract enforces that
mechanically — it is a deploy-time and governance discipline, named here so it is a
decision rather than a gap nobody wrote down.

---

## 7. WHAT WAS TESTED, AND AT WHAT LEVEL

Full `launch()` integration testing needs the v4 pool/position-manager mock stack
Portal #5's fork suites already carry; this round did not reproduce that. Instead,
`test/unit/ArgusV4Portal6Admission.t.sol` (21 tests, 3 contracts, all green) tests each
surface at the level it actually lives at:

* **`GuardsLibTwoClassTest` (12 tests)** — `GuardsLib.check` called directly, no Portal
  instance needed. Covers: G1 for both classes; the two-class split itself (a garbage v3
  pool reference admitted for Class A, refused for Class B, from the *same* `QuoteRef`);
  a genuinely valid v3 reference for Class B; G4's decimals normalization (positive and
  negative); all four G5 states plus the no-match refusal; G6's policy consultation.
* **`Portal6AdmissionSurfaceTest` (7 tests)** — a real, constructed `ArgusV4Portal6`
  (stub `tokenImpl`/`lockerImpl`/`splitterImpl`/`v3Factory`/`v3PositionManager`/`policy`,
  the same class of code-bearing double `HookedPortalUnlockSurface.t.sol` already uses
  for Portal #5). Covers `quoteClass`'s default, `addIssuer`/`removeIssuer` moving it,
  the `onlyAdmin` gate on both, the zero-address guard, and the no-timelock claim (§2.2).
* **`DevBuyERC20FeeOnTransferTest` (2 tests)** — `ArgusV4DevBuyERC20.devBuy` called
  directly. The fee-on-transfer revert, and a positive control that reaches a full
  `unlock`/settle round trip with an ordinary token.

**One instrument defect surfaced and fixed by this same suite, not by a later pass:** the
`_sameController` try/catch bug in §4, caught because the FIRST version of these tests
used bare mock addresses as position owners and every G5 test failed — including the ones
with nothing to do with the same-controller path — until the code, not the test, was
fixed.

---

## 8. WHERE THIS DOCUMENT DIVERGED FROM ITS OWN FIRST DRAFT

Two corrections, both from measuring rather than assuming, kept here rather than quietly
edited away:

1. **The Portal contract's constructor is why the build failed for over an hour, not the
   admission logic.** The first working draft added `QuoteRef`, `GuardsLib` and
   `ArgusV4DevBuyERC20` calls into `launch`, and the build failed with solc's
   `AsmCodeGen.cpp` "stack too deep" inside the constructor's inline-assembly hook-store
   round trip. The natural hypothesis — a nested `V4PoolKey` inside `QuoteRef` inside
   `launch`'s calldata was too much for legacy codegen — was tested by **removing every
   line touching admission** (the `QuoteRef` field, the `GuardsLib` call, the
   `ArgusV4DevBuyERC20` calls) and the failure **persisted unchanged**. The actual cause
   was the constructor growing from eleven parameters to fourteen; reducing it back to
   eleven (three hardcoded) made the failure disappear with none of the admission code
   touched. The real fix is `Portal6Extras`, a bundled struct for the three new
   constructor arguments (§2.2 of the contract's own header) — restoring the admission
   code afterward compiled clean on the first try. Several intermediate "fixes" made
   along the way while chasing the wrong hypothesis (splitting `_hookInitCode`'s
   `abi.encode`, un-nesting `_deployHook`'s call site, flattening `V4PoolKey` out of
   `QuoteRef`) are kept in the shipped code because they are harmless simplifications,
   not because they were the fix — their comments say so.
2. **§5's "confirm against Portal #5's live launch population" instruction cited a
   committed report and a salt-miner finding that do not exist in this repository.**
   Reported as absent rather than invented — see §5's closing paragraph.

---

## 9. PROVENANCE

* Branch `feat/portal6-admission-impl`, off `origin/arc-chain` at `f020bfb`.
* **Built in an isolated `git worktree`**
  (`potatopad-tools.wt-portal6-admission`), not the shared working checkout. Mid-session,
  the shared checkout's branch and HEAD moved out from under an earlier read (`git
  reflog` showed a concurrent `checkout`/`commit`/`reset` sequence this session did not
  perform), and a `grep` for the settable-pointer machinery this spec depends on came
  back empty as a result — a false negative from reading a stale/wrong branch, not a fact
  about `arc-chain`. Re-verified from the isolated worktree at the same commit before any
  code was written; every citation in this document was re-read there.
* New files: `src/ArgusV4Portal6.sol` (copied from `src/ArgusV4HookedPortal.sol` at
  `f020bfb` and modified in place — everything not touched by this document is that
  file, byte-for-byte, in prose and in logic), `src/libraries/GuardsLib.sol`,
  `src/libraries/ArgusV4DevBuyERC20.sol`, `src/types/Portal6Types.sol`,
  `test/unit/ArgusV4Portal6Admission.t.sol`. No existing file modified.
* Measured: `forge build --sizes` (forge 1.7.1, solc 0.8.24, optimizer 200 runs, cancun —
  the repository's own `foundry.toml`, unmodified) — `ArgusV4Portal6` runtime
  **21,978 bytes**, margin **2,598** against the 24,576-byte EIP-170 ceiling.
  `forge build` (whole project, `src/` + `test/` + `script/`) exits 0. `forge test
  --match-path test/unit/ArgusV4Portal6Admission.t.sol` — 21/21 passing.
* Working tree: only the five files above are new; `git status --porcelain` before this
  round began was clean at `f020bfb`; nothing under `ark-web/` or any deployed contract
  source was touched.
