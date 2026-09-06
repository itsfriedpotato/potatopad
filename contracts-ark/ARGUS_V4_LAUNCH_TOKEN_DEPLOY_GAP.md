# The v4 launch line has no deployment path. What that means, and what closing it costs.

## 🔴 THE ONE LINE

**The code is ready and the deployment is not written down.** There is no deploy script, no
preflight, no runbook and no rehearsal anywhere in this repository for **any** contract of the v4
line, and the launch-token implementation carries **four permanent, setter-less constructor
immutables**. **Three of the four are SILENT when miswired** — the launch succeeds, the token looks
correct on chain, and the damage is only visible later in the reward denominator or in a tracker
that does nothing. This document does not close that gap. It sizes it, so the 16 September gate can
be met deliberately — by code, by a runbook, or by moving the date — rather than by whoever runs the
first `forge create`.

**Scope.** Written 2026-09-06 as part of the correction pass on `close/v4-launch-token`. **No
deployment script was written, no contract was changed, and nothing was deployed.** Every figure
below is measured on this machine at the shipping commit; the transient probes behind the silence
matrix are described in §7 in enough detail to rebuild.

---

## 1. What is not deployed

`DEPLOYED.md` records the **v3 tax line only** — `ArgusPortal`, `ArgusTaxToken` impl,
`ArgusTaxProcessor` impl, `ArgusDividendTracker` impl, `ArgusFeeLocker` impl, all on Arc 5042, total
cost 0.4132 USDC at 40 gwei. **It records no v4 address at all.**

`script/` holds `DeployArgus.s.sol` and `DeployArgusInfra.s.sol`. Measured: `grep` for
`ArgusV4Portal`, `ArgusV4FeeLocker`, `ArgusV4LaunchToken`, `ArgusV4RewardTracker` or
`ArgusV4LaunchConfig` across both returns **zero hits**. A repo-wide search for the three new
contracts outside `src/`, `test/` and the markdown returns only the mutation and census harnesses.

So the undeployed set is **five contracts, not three**:

| contract | runtime size | status | deploy path |
|---|---|---|---|
| `ArgusV4Portal` | 13,120 B | merged, frozen, audited | **none** |
| `ArgusV4FeeLocker` | 5,184 B | merged, frozen, audited | **none** |
| `ArgusV4LaunchToken` | 5,242 B | **added by this branch** | **none** |
| `ArgusV4RewardTracker` | 8,700 B | **added by this branch** | **none** |
| `ArgusV4LaunchConfig` | 820 B | **added by this branch** | **none** |

**The comparison that makes this concrete.** The v3 line has `script/DeployArgus.s.sol` (530 lines)
and `script/DeployArgusInfra.s.sol` (350 lines), broadcast on Arc three times, **plus** an on-chain
`_preflight` that asserts the chain id, that the v3 factory / position manager / quote view all have
code at their pinned addresses, that the seed is representable, and that the deployer is funded —
**and** `tools/deploy-ark-token.mjs`, 1,470 lines, in front of it. The v4 line has none of it.

---

## 2. The four immutables, and what each must match

All four live on `ArgusV4LaunchToken` — the implementation the Portal is deployed with, and the one
address every clone reads. `ArgusV4RewardTracker` has no immutables (it is a clone target, and its
`constructor()` only locks the implementation) and `ArgusV4LaunchConfig` has no constructor
arguments, so this is the whole surface.

The constructor's only validation is a four-way zero-address check:

```solidity
if (trackerImpl_ == address(0) || poolManager_ == address(0) || quoteAsset_ == address(0)
        || address(launchConfig_) == address(0)) revert ArgusErrors.ZeroAddress();
```

| # | immutable | must equal | checked on chain? |
|---|---|---|---|
| 1 | `trackerImpl` | the deployed `ArgusV4RewardTracker` **implementation** — the exact address, since every launch clones it | **non-zero only** |
| 2 | `poolManager` | the **same** `IV4PoolManager` the deployed `ArgusV4Portal` was constructed with — the venue the Portal actually pools on | **non-zero only** |
| 3 | `quoteAsset` | the asset the frozen Portal pools against, which is hardcoded to `ArgusUnits.USDC` = `0x3600…0000` at five sites (`ArgusV4Portal.sol:651`, `:653`, `:712`, `:749`, `:986`) | **non-zero, plus `decimals()` must answer and be ≤ 18** |
| 4 | `launchConfig` | the deployed `ArgusV4LaunchConfig` registry that creators write their reward mode into **before** launching | **non-zero, plus it must have code** |

**Two of the four are the ones the verification named as unchecked against the deployment they must
match, and they are the two that matter most: `poolManager` and `quoteAsset`.** Nothing on chain
relates either to the Portal. The Portal, by contrast, **does** cross-check its own address set:
`if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();`
(`ArgusV4Portal.sol:511`), with the comment *"THE ADDRESS SET IS ONE DEPLOYMENT, NOT THREE PLAUSIBLE
ADDRESSES."* **The token's validation of the same class of parameter is strictly weaker than the
frozen Portal's, and nothing requires the two to name the same venue.**

---

## 3. 🔴 The silence matrix — measured, not argued

The question that decides how much a preflight is worth is not *can this be miswired* but **does a
miswiring announce itself**. Six transient probes, each with a control in the same run:

| immutable | wired to a WRONG but live address | wired to a CODELESS address |
|---|---|---|
| `trackerImpl` | not probed (needs a plausible impostor) | 🔴 **SILENT — launches, and installs a DEAD tracker** |
| `poolManager` | 🔴 **SILENT — excludes the wrong venue; the real PoolManager stays in the denominator** | 🔴 **SILENT — launches cleanly** |
| `quoteAsset` | 🔴 **SILENT — the foreign asset is adopted as the payout asset** | 🟢 LOUD — reverts |
| `launchConfig` | not probed | 🟢 LOUD — reverts |

**Three of the four are silent. Only `launchConfig` is loud in both of the shapes probed.**

### 3.1 `poolManager` — the one the verification measured, re-measured here

The tracker excludes **exactly one** venue: `_excluded[venue_] = true`, and `venue_` is the launch
token's own `poolManager` immutable, passed straight through `_wireRewards`. Measured:

```
launch token wired to 0x5C72fBE6…83fA8 (the second v4-shaped venue on Arc)
  isExcluded(0x5C72fBE6…)                 : true
  isExcluded(0x8366a39c… the canonical PM): false     <- the venue the Portal actually uses
  CONTROL, same run: wired to the canonical PM, isExcluded(canonical) == true
```

**Every pool holding on the venue the Portal actually pools against would then sit in the reward
denominator as an ordinary shareholder**, permanently, diluting every real holder, with no setter to
fix it. And this is not a hypothetical typo: re-read live on Arc 5042 by this pass,

```
0x8366a39cc670b4001a1121b8f6a443a643e40951   24,009 bytes   keccak 0xbd3881180b547f5f…
0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8   24,009 bytes   keccak 0x6af3562934e317d2…
0xd490ddc235d1b595a59d5987915f99486cb19452   17,110 bytes
0x465143146049aede3f120714e57c2a0c48967384   20,629 bytes
```

**`0x5c72fbe6…` carries exactly the canonical PoolManager's runtime size with a different bytecode,
and emits both v4 `Initialize` and ERC-6909 `Transfer`.** Four distinct v4 `Initialize` emitters
exist on this chain. Every 6909 census in this engagement filtered on one hardcoded address and so
could not have seen the others.

A `poolManager` with **no code at all** also launches cleanly — only `address(0)` is refused.

### 3.2 `trackerImpl` — the finding this document adds

**A codeless `trackerImpl` launches cleanly and installs a reward tracker that is dead.** Measured:

```
codeless trackerImpl -> launch succeeded, totalSupply 1e27
  rewardTracker()                       : 0xa38D17ef…  (non-zero, looks correct)
  tracker runtime bytes                 : 45           (a live EIP-1167 proxy)
  raw payoutAsset() call succeeded      : true
  ...returndata length                  : 0            <- nothing is there
  a transfer still succeeds with the dead tracker installed
  CONTROL, same run: a correctly wired impl produces a tracker that returns 32 bytes
```

**The mechanism, because it is the reason nothing catches it.** `Clones.clone` of a codeless address
produces a perfectly valid EIP-1167 proxy — the proxy has code. A `DELEGATECALL` to a codeless
target **succeeds**, returning empty data. `ArgusV4RewardTracker.initialize` returns no values, so
there is nothing to decode and nothing to fail on. The launch completes, the token records a
non-zero `rewardTracker` and a reward mode, and every later share sync is swallowed by the
`try`/`catch` that exists to stop a bad tracker bricking transfers. **The token would look correct
in a block explorer and pay nobody, forever.**

### 3.3 `quoteAsset` — silent for the case that matters

A `QUOTE`-mode launch wired to an arbitrary 18-decimal ERC-20 initializes cleanly, wires a tracker,
and reports that foreign address from `quoteAsset()` and `payoutAsset()`, while the Portal pools the
same token against `0x3600…0000`. Two refusals ARE loud and are worth keeping in view because they
bound what a preflight still has to do: **more than 18 decimals** reverts `PayoutAssetUnreadable`,
and an asset that **cannot answer `decimals()`** — including one with no code — reverts.

**Why this compounds.** The one payout-asset shape that defeats the tracker's park-never-revert
guarantee is an asset that **burns all the gas**: `_transfer` is a raw `call` with no gas cap (the
stipend was deleted as P-5), so the 63/64 rule leaves the caller a sixty-fourth and a batched
`distribute` dies rather than parking. That shape is unreachable when `quoteAsset = 0x3600…0000`,
which is a plain view onto the native balance. **It is reachable through exactly the one deploy-time
parameter nothing checks.** So `quoteAsset` is simultaneously unchecked and the parameter that turns
a parking payout path into a bricking one.

### 3.4 And there is no setter for any of them

Eight setter spellings — `setPoolManager`, `setQuoteAsset`, `setTrackerImpl`, `setLaunchConfig`,
`setVenue`, `setPayoutAsset`, `upgradeTo`, `setOwner` — probed against a live launched token:
**0 reachable**, with `poolManager()` answering in the same run as the control. **A wrong wiring is
not repairable. It is repairable only by deploying a new implementation and a new Portal, and
abandoning every token launched in between.**

---

## 4. What a preflight would have to assert

The v3 line's `_preflight` is the template and it is already in this repository. A v4 equivalent,
run **inside the deploying transaction** so that a wrong wiring cannot be broadcast, would have to
assert all of the following. The ordering matters: the Portal is constructed **from** the token
implementation, so the token has to be right first.

**A. Chain and stack** — the same shape as v3's, and cheap.
1. `block.chainid == 5042`.
2. `poolManager`, `positionManager`, `stateView` and `0x3600…0000` all have code at the pinned
   addresses. *(v3 asserts exactly this class; it is the check `poolManager` currently lacks.)*
3. `stateView.poolManager() == poolManager` — the Portal already does this; the deploy script should
   do it before deploying anything, so the failure is free rather than half-broadcast.

**B. The token's four immutables — this is the part that does not exist anywhere today.**
4. `token.poolManager() == portal.poolManager()`. **This is the single highest-value assertion in
   the list**, and it is one `eq`. It is not expressible on chain inside the token, because the token
   implementation must be deployed *before* the Portal that takes it as a constructor argument — so
   it belongs in the deploy script, asserted after both exist and before anything is launched.
5. `token.quoteAsset() == ArgusUnits.USDC` (`0x3600…0000`), and `IERC20Metadata(quoteAsset).decimals()
   == 6`. The second is not redundant: it is the assumption every "on the intended deployment"
   statement in the audit, the remediation and the verification rests on, and none of them can read
   it from this repository because no deploy artifact exists.
6. `token.trackerImpl().code.length > 0` **and** a positive probe — clone it and call one view, or
   assert `extcodehash` equals the locally compiled `ArgusV4RewardTracker` runtime hash. A length
   check alone is weaker than it looks; the dead-proxy failure in §3.2 is a length-0 target, but an
   impostor with code passes a length check.
7. `token.launchConfig().code.length > 0` and `configFor(someAddress)` answers.
8. **A rehearsal launch on the deployed set, asserted, before the first real one:** launch a throwaway
   token through the real Portal and assert `tracker.isExcluded(portal.poolManager()) == true`,
   `tracker.payoutAsset() == 0x3600…0000` and `tracker.payoutDecimals() == 6`. **This one assertion
   catches every silent case in §3 at once**, because all three miswirings are visible in the wired
   tracker's own state. It is the cheapest complete check available and it needs no new contract.

**C. The record.**
9. Write the five addresses, the constructor arguments, the chain id, the block and the runtime
   `extcodehash` of each into `DEPLOYED.md` in the same shape the v3 entries use, and re-read them
   live afterwards rather than transcribing them from the broadcast log.

**What this does NOT need:** a contract change. Every assertion above is a script or a preflight.
Hardcoding `ArgusUnits.USDC` into the launch token was considered and is the wrong fix — it would
import the address binding the tracker's P-2 deliberately refuses and would cost the
decimals-agnosticism that is measured to hold at 0, 2, 6, 8 and 18 decimals.

---

## 5. What it costs

Estimates, and they are estimates — labelled as such because nobody has written a line of it.

| item | size | basis |
|---|---|---|
| `script/DeployArgusV4.s.sol` — the five deploys plus §4 A/B/C | **~250–400 lines** | `DeployArgusInfra.s.sol` is 350 lines for a smaller address set; the assertions are one-liners |
| `test/fork/DeployArgusV4Script.t.sol` — run the script on a fork at the pin, then a rehearsal launch | **~150–250 lines** | `test/fork/DeployArgusInfraScript.t.sol` already exists and is the pattern |
| **negative controls** — one test per silent case in §3, asserting the preflight REFUSES | **~120 lines** | six probes already written and measured; they need lifting out of the transient file into the suite |
| runbook in `DEPLOYED.md` | ~1 page | — |
| **gas** | **~33 KB of runtime across five contracts** | the v3 line's five contracts cost **0.4132 USDC at 40 gwei** total; the v4 set is comparable |

**Roughly one focused engineering day for the script and its fork test, plus a second for the
negative controls and the rehearsal.** The gas is a rounding error. **The expensive part is not the
script — it is that a wrong wiring is unrepairable, so the rehearsal has to happen on the real
deployed set before the first real launch, and that is a sequencing decision rather than a coding
one.**

**The cheap partial, if the date is the binding constraint:** §4 item 8 alone — a rehearsal launch
against the deployed set, asserting three fields on the resulting tracker — catches every silent
case in §3. It is perhaps twenty lines and can be a runbook step a human performs and pastes the
output of. **It is strictly weaker than a preflight** — it catches the mistake after the contracts
are on chain rather than before, which for immutables means "you deployed the wrong thing and now
know it" — but it converts three silent failures into three loud ones for an hour of work.

---

## 6. What this means for the 16 September gate

**If the gate is _deliver the audited, remediated, corrected code_: it is MET.** Nothing in this
document is a defect in the shipped contracts. Every silent case above is a *deployment* mistake
that a script or a rehearsal prevents, and the code behaves correctly on the intended wiring.

**If the gate includes _deploy_: it is NOT met, and the gap is not in the code.** Five contracts,
no script, no preflight, no rehearsal, four permanent immutables, three of them silent when wrong.

**The decision this document exists to force:** *is the September gate met by code — a deploy script
with the §4 assertions and a fork test — or by a runbook a human executes?* Both are defensible.
**What is not defensible is deploying without either, because three of the four ways to get it wrong
do not announce themselves, and none of the four is repairable.**

---

## 7. Method, and what stayed unmeasured

**The probes.** Six tests in one transient file, `test/unit/ZzDeployGapProbe.t.sol`, written, run and
**deleted in the same session** — not shipped, deliberately, because adding them would move the suite
count that the correction pass's before/after identity depends on. Each carries a control in the
same run. They should be lifted into the suite as the negative controls costed in §5; that is a
separate change and is named as one.

```
D-1  wrong venue leaves the real PoolManager in the denominator   PASS (control fires)
D-2  a codeless poolManager launches cleanly                      PASS (control: address(0) refused)
D-3  a foreign quoteAsset launches cleanly                        PASS (control: codeless refused)
D-4  no setter exists for any immutable, 8 spellings              PASS (0 reachable, control answers)
D-5  a codeless launchConfig is LOUD                              PASS (control: good launch succeeds)
D-6  a codeless trackerImpl installs a DEAD tracker               PASS (control: real tracker answers)
```

**An instrument defect of mine, reported rather than buried.** `D-3`'s first draft armed
`vm.expectRevert` on a helper whose first statement is `new ArgusV4LaunchToken(...)`. The cheatcode
caught the **contract creation** and reported *"next call did not revert as expected"* about a
constructor that was never meant to. The code was right and the harness was wrong; the construction
and the clone were hoisted out of the armed call. **This is the third recorded instance of that exact
trap in this engagement** — `V4_LAUNCH_TOKEN_REPORT.md` §12 records it, the independent close pass
records it, and now this pass. It is a standing hazard of this codebase's test style, not a one-off.

**Two predictions of mine that the measurement refuted, and both were wrong in the interesting
direction.** I expected a codeless `launchConfig` to be caught by the `try`/`catch` in
`_wireRewards` and silently produce a token with no rewards; it **reverts**, because Solidity's
`extcodesize` check for a high-level call with return data sits *outside* the `try`. And I expected a
codeless `trackerImpl` to revert; it **launches and installs a dead proxy**, which is the worst
outcome of the six and was not on anyone's list, including the verification's.

**Named as unmeasured:**

1. **The client's intended `quoteAsset` is not readable from this repository**, because no deploy
   artifact for this line exists. Every statement in the audit, the remediation and the verification
   about "the intended deployment" assumes `0x3600…0000`. **That assumption is load-bearing for the
   gas-burning payout hazard's severity and it is not verifiable from this branch.** It is the first
   question to put to the client.
2. **`trackerImpl` and `launchConfig` were only probed CODELESS, not with a plausible impostor.** A
   contract with a matching `initialize` selector and different behaviour would pass everything
   measured here.
3. **`0xd490ddc2…`, `0x5c72fbe6…` and `0x46514314…` were characterised only by code size and bytecode
   hash.** I did not read their source or verify them against Uniswap's canonical v4 bytecode. *"There
   is a second contract with a PoolManager-sized runtime emitting the same two events"* is the whole
   of the claim, and it is enough to make the single-venue exclusion worth a deploy-time check.
4. **No deployment was rehearsed, on any network.** Everything here is a fork at block 19,370,000 and
   a set of local deploys. **"It launches" remains a statement about one pinned block.**
5. **`ArgusV4Portal` and `ArgusV4FeeLocker` were not re-audited by this pass.** They are frozen,
   byte-identical across every commit in this PR, and previously audited; they are listed in §1
   because they share the gap, not because anything new is claimed about them.
