# IA-3 findings: system, admin powers, deploy path (window W3)

Pass IA-3, branch `portal9/ia-3` from `origin/portal9/ia-base` at `4f507edc` (verified after `git fetch`). Spec
`ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md`: 213,538 bytes, SHA-256
`791471c64d26f882c8e2400a30a28f07841ddae5662b11f4bfc4af28dda77882` (both measured, match). Severity per IA_SCOPE §9.1,
PoCs per §9.2. Ownership per IA_SCOPE §1 with M's change for this pass: `ArgusV6FeeMath`, `ArgusV6SwapCases`,
`ArgusV6SwapHandshake` → IA-1, `ArgusV6RewardAccounting` → IA-2 (read here for cross-cutting issues only; their table
rows are omitted below). No file under `src/`, `script/`, `tools/`, the workflow, the Makefile, `foundry.toml`, the
deploy files or any existing test or doc was changed. Added: `contracts-portal9/test/ia/IA3*`,
`contracts-portal9/test/ia/fork/IA3FindingsFork.t.sol`, this file.

## Summary

| ID | Severity | Title | Location | PoC |
|---|---|---|---|---|
| IA3-001 | **High** | Anyone can freeze a launch's LIQUIDITY crank (and `crank(token)`) by donating to its pool | `ArgusV6Locker.sol:131-132` (IA-1), `ArgusV6TaxHook.sol:71-73` (IA-1), `ArgusV6LaneExecutor.sol:197-202, 394-408` | `test/ia/IA3Findings.t.sol::test_IA3_001_donationFreezesLiquidityLane`; fork: `test/ia/fork/IA3FindingsFork.t.sol::test_IA3_001_fork_donationFreezesLiquidityLane` |
| IA3-005 | **Medium** | The deploy gate and the checker never verify the Safe (no modules, threshold, is a Safe); a failing `getOwners` is swallowed | `script/Portal9DeployBase.sol:122-136`, `script/CheckPortal9.s.sol:146-160` | `test/ia/IA3DeployChecks.t.sol::test_IA3_005_requireReadyAcceptsANonSafe`, `::test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne` |
| IA3-003 | Low | Bytecode and every CREATE2 prediction depend on auto-detected remappings; the committed rehearsal does not reproduce from `ia-base` | `contracts-portal9/foundry.toml:41-50`; `script/Portal9DeployBase.sol:176-178`; `script/HookSaltMiner.sol` | `test/ia/IA3_003_build_env.sh` |
| IA3-002 | Info | A donation below an add's principal is booked into the LIQUIDITY lane and `LiquidityAdded` under-reports | `ArgusV6LaneExecutor.sol:405-407, 426-429` | `test/ia/IA3Findings.t.sol::test_IA3_002_smallDonationMisreportedAndBookedToLiquidity` |
| IA3-004 | Info | The CI fork lane is skipped, not failed, when `ARC_RPC_URL` is unset; a skipped job satisfies a required check | `.github/workflows/portal9.yml:94-107` | none (Info) |
| IA3-006 | Info | The checker does not re-derive or read the Portal, and leaves several configured values unchecked | `script/CheckPortal9.s.sol:80-89, 163-241, 279` | none (Info) |
| IA3-007 | Info | Stale NatSpec: the crank constants still say PROVISIONAL; the interface names `bucketLevelNow` | `ArgusV6Fees.sol:19-34`, `ArgusV6LaneExecutor.sol:39`, `IArgusV6LaneExecutor.sol:21` | none (Info) |
| IA3-008 | Info | `_lock` measures the deposit by balance difference and panics if the vault's call raises the executor's balance | `ArgusV6LaneExecutor.sol:377-385` | none (Info) |

Counts: Critical 0 · High 1 · Medium 1 · Low 1 · Info 5. Every Medium-or-above entry has a PoC that passes on this
branch (§ "make ci" below).

---

## Findings

### IA3-001 — Anyone can freeze a launch's LIQUIDITY crank (and `crank(token)`) by donating to its pool
- Severity: **High** (rule: impact Major × likelihood Likely). Margin: graded Major because the freeze lasts only while
  every later LIQUIDITY add's principal (in the donated currency) stays below the donation. In the unit fixture that
  principal plateaued at 0.76 USDC across 41 control cranks (bucket-bound), and a 3.80-USDC donation froze 41 of 41
  cranks over 40 bucket windows (~48,000 blocks, ~6.8 h at 0.5 s blocks). If production depths show the same plateau
  (Unconfirmed U-1), the freeze is effectively permanent and cannot be repaired by any §7 power. That reads as Critical
  impact, so Critical × Likely = **Critical**. Question 1.
- Location: `contracts-portal9/src/ArgusV6Locker.sol:131-132` (SETTLE with `OPEN_DELTA`, owner **IA-1**);
  `contracts-portal9/src/ArgusV6TaxHook.sol:71-73` (`HOOK_FLAGS` has no before-donate bit, owner **IA-1**);
  `contracts-portal9/src/ArgusV6LaneExecutor.sol:197-202` (`crank` runs LIQUIDITY after BUY with no isolation) and
  `:394-408` (`_executeLiquidity` → `_addLiquidity` → `locker.increaseLiquidity`, IA-3). Filed here because the
  executor's liquidity group is the victim path (IA-3's crank economics); the lines to change are IA-1's.
- R-IDs / invariants: R-EX-0, R-EX-2 ("a no-op never reverts"), R-EX-4, R-LCK-1, I-12 ("quiet pools always crank");
  §15.21 accepts a lane freeze only from an issuer blocklisting the escrow (AR-5), not from an unprivileged account.
- Description: `PoolManager.donate` is permissionless and calls a hook only if the hook has `BEFORE_DONATE`; launch hooks
  are mined for `0x28CC`, which has none. A donation to a launch pool therefore accrues as fees to the only in-range
  position: the launch's locked position. The locker's `increaseLiquidity` runs `INCREASE_LIQUIDITY, SETTLE(c0,
  OPEN_DELTA, payerIsUser=false), SETTLE(c1, OPEN_DELTA, false), SWEEP, SWEEP`. On v4-periphery's PositionManager
  (pinned and on Arc), `INCREASE_LIQUIDITY` credits the position's accrued fees to the caller delta, and
  `SETTLE(OPEN_DELTA)` resolves the amount with `DeltaResolver._getFullDebt`, which reverts `DeltaNotNegative(currency)`
  when the delta is positive. So once the accrued fees in a currency exceed the principal the add needs in that
  currency, every `increaseLiquidity` reverts, and with it every executed `crankLiquidity` and every `crank(token)`
  (BUY's work is rolled back too). Nothing in the line collects those fees any other way: the locker has no collect or
  decrease path (R-LCK-1), and the only call that collects them is this one. The executor's DUST/RATE/ROOM/BUCKET
  evaluation passes, so the crank reverts after drawing, with no `CrankSkipped` event. The freeze leaves nothing on
  chain.
- Impact: any account, at will, for the cost of a donation slightly above one LIQUIDITY add's principal in that
  currency (the quote leg is the cheaper one early in a launch). It stops that launch's LIQUIDITY lane, whose budget
  keeps accruing from every taxed swap (PoC: 4.34 → 54.46 USDC frozen over 20 windows in the unit fixture; 6.85 USDC
  after 5 windows on the Arc fork, from a 1-USDC donation). It also stops `crank(token)`, the keeper's combined entry
  point. BUY still runs through `crankBuy`, and the PoC shows it executing throughout. The freeze lasts until a
  LIQUIDITY add's principal exceeds the donation; that add then collects the donation into the lane (IA3-002). The
  attacker gets nothing back. It is griefing that freezes a lane worth far more than it costs, repeatable on every
  launch and renewable by topping up.
  Multi-block. Triggered by any unprivileged account.
- PoC test: `test/ia/IA3Findings.t.sol::test_IA3_001_donationFreezesLiquidityLane` (unit full line, every contract real
  except `MockLockVault`, which no LIQUIDITY path touches). It measures the largest LIQUIDITY quote leg over 21
  undonated cranks, then donates 5× that and asserts all 21 of the same cranks revert with `DeltaNotNegative`, while
  `crank(token)` reverts and the LIQUIDITY budget grows. Fork:
  `test/ia/fork/IA3FindingsFork.t.sol::test_IA3_001_fork_donationFreezesLiquidityLane` (Arc's real PoolManager
  `0x8366…0951` and PositionManager `0x6049…f82b`, block 23,926,200, `ARC_RPC_URL` through `ArcForkRpc`). Control:
  LIQUIDITY executes without the donation. After 1 USDC is donated, `crank` reverts and 5 of 5 later LIQUIDITY cranks
  revert.
- Suggested fix (text only): one of the following, or more than one.
  (a) In the locker, do not resolve with `SETTLE(OPEN_DELTA)`. Close each currency so a positive delta is taken back
  and a negative one settled from the PositionManager's balance. For example, settle the exact principal returned by a
  prior `getPositionInfo`/fee read, or add a `TAKE(currency, locker, OPEN_DELTA)` path when the credit is positive.
  The swept fees then return to the executor and are refunded (see IA3-002 for their accounting).
  (b) Add `BEFORE_DONATE` to the hook and revert in it. This changes `HOOK_FLAGS` from `0x28CC` to `0x28EC`, every
  mined hook salt, `HookSaltMiner.FLAGS`, and the front end's miner.
  (c) In the executor, treat a failed add as an outcome, not a revert: wrap `increaseLiquidity` and on failure refund
  the unpaired quote and keep the tokens as residue (R-EX-4 already carries residue). This turns the freeze into a
  delay but leaves the fees stuck.
  (a) or (b) removes the cause. (c) alone does not.

### IA3-005 — The deploy gate and the checker never verify the Safe (no modules, threshold, is a Safe); a failing `getOwners` is swallowed
- Severity: **Medium** (rule: impact Critical × likelihood Unlikely).
- Location: `contracts-portal9/script/Portal9DeployBase.sol:122-136` (`_requireReady`: `_hasCode(c.safe)` and, only
  if `getOwners()` answers, "deployer not an owner"; the `catch {}` at `:135` swallows a non-Safe), and
  `contracts-portal9/script/CheckPortal9.s.sol:146-160` (`safe()` of each Safe-owned singleton equals the config, which
  is the same unchecked value).
- R-IDs / invariants: §7 ("a new Safe with no modules (or a module guard), without the hot deployer EOA as an owner,
  and with a stated threshold"), §10 step 1, GOV-04 (AUDIT_REGRESSION_MAP §3.6, the recommended P7 deploy check:
  `getModulesPaginated` empty, `getThreshold() ≥ 2`, owners exclude the deployer and the hot EOA).
- Description: `ArgusV6SafeOwned.safe` is an immutable constructor argument with no transfer (by design). Eight
  singletons (LineControl, QuoteRegistry, FeeRouter, IdentityClaims, CreatorRegistry, TakeoverDesk, BasketFactory, Zap)
  bind it at stage A, and every §7 power follows it. The scripts' fail-closed gate (v2.18 Q6) refuses a null Safe or one
  with no code. Beyond that it only checks the deployer is not an owner, and silently skips even that when
  `getOwners()` reverts. So `safe` can be any contract with code (a token, a mistyped existing contract, the old
  Portal 8 Safe with its attest module), or a Safe with modules enabled and threshold 1. Stage A, stage B, both
  bundles' generation and the checker all pass. GOV-04's recommended check was never implemented.
- Impact: if the config names the wrong Safe, every §7 power of the line is held by that contract forever (or by a
  module that bypasses the owners), and no §7 power can repair it. It is mainnet-irreversible (Critical impact). It
  needs a wrong but code-bearing address in an M-approved config, unnoticed through the checker (Unlikely). Not
  attacker-triggered.
- PoC test: `test/ia/IA3DeployChecks.t.sol::test_IA3_005_requireReadyAcceptsANonSafe` (a plain contract as `safe`:
  `_requireReady` passes) and `::test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne` (a Safe-shaped
  contract with one module and threshold 1 passes). Control: the same contract with the deployer as owner is refused.
  Calls the scripts' real `_requireReady` through a harness; offline.
- Suggested fix (text only): in `_requireReady` (and the checker), require `getOwners()` to succeed (no `try/catch`
  fallthrough), `getThreshold() ≥ 2` (or the config's stated threshold), an empty `getModulesPaginated(SENTINEL, …)`
  (or a stated module guard), owners excluding `deployer`, `pauser` and the hot EOA, and optionally `VERSION() ==
  "1.4.1"`. In the checker, also assert `pauser != safe` and that the pauser is not an owner.

### IA3-003 — Bytecode and every CREATE2 prediction depend on auto-detected remappings; the committed rehearsal does not reproduce from `ia-base`
- Severity: Low (rule: impact Minor × likelihood Possible).
- Location: `contracts-portal9/foundry.toml:41-50` (explicit remappings, `auto_detect_remappings` left at its default
  `true`); every `type(X).creationCode` the scripts hash (`script/Portal9DeployBase.sol:176-178`,
  `script/HookSaltMiner.sol` `hookInitCodeHash`); `docs/portal9/deploy/portal9-predicted-addresses.anvil.json` and the
  rehearsal bundles.
- R-IDs / invariants: §10 step 5 (DEC-6, reproducible build: "one pinned compiler version and settings for the whole
  line"), §9.3 (byte-match to the audited source), R-FAC-3 / B2 (off-chain miners).
- Description: the CBOR metadata embedded in every contract includes the full remapping list. `foundry.toml` declares
  9 remappings. The build in this checkout embeds 15 (measured from `out/ArgusV6LineControl.sol/…json`
  `rawMetadata`). The 6 extra are auto-detected from nested `lib/` contents, and 3 of them point at directories that
  do not exist here (`lib/v4-core/node_modules/@ensdomains`, `…/hardhat`, `lib/v4-core/lib/forge-std/lib/ds-test/src`).
  A machine with different nested-submodule state builds different bytecode from identical sources. Measured:
  LineControl with the anvil config's salt and args predicts `0x7862…05bf` here (15 remappings) and `0x923d…06c1`
  with auto-detection off (8). The committed R18/R17c/R17d rehearsal deployed it at `0xFC45…b77C` in all four logged
  runs. `git diff origin/portal9/deploy-scripts HEAD -- contracts-portal9/src foundry.toml lib` shows only the Portal's
  2-line comment, which LineControl does not import. All 16 stage-A predictions differ from the committed file.
- Impact: no funds at risk, and the scripts fail closed within one machine (stage A refuses a predicted file it cannot
  reproduce). But: (1) the committed rehearsal evidence cannot be reproduced from the audited branch. (2) The front
  end's `tools/mine-hook-salt` default mode mines against its own build's `ArgusV6TaxHook` creation code, so a front
  end built on a different checkout mines salts that fail `HookMismatch` (the sender's gas only). `runWithHash` with
  the Portal's on-chain `hookInitCodeHash` view is safe. (3) "Byte-match to the audited source" (§9.3) holds only
  against the deploying machine's metadata, not against an auditor's rebuild.
- PoC test: `contracts-portal9/test/ia/IA3_003_build_env.sh` (offline; builds LineControl twice into `$TMPDIR` and
  exits 0 while the two CREATE2 addresses differ; also prints the committed one).
- Suggested fix (text only): set `auto_detect_remappings = false` (and keep the explicit list complete), or pin and
  record the nested submodule state. Either changes every metadata hash, so it is a frozen-settings change for M
  (§10 step 5). Re-run the rehearsal on the audited commit (§8.3 already schedules the P7-prep re-run). Point the front
  end's miner at the Portal's `hookInitCodeHash` view.

### IA3-002 — A donation below an add's principal is booked into the LIQUIDITY lane and `LiquidityAdded` under-reports
- Severity: Info (rule: impact None (event values; the only funds involved are the donor's own) × likelihood Likely).
- Location: `contracts-portal9/src/ArgusV6LaneExecutor.sol:426-429` (`quoteAdded`/`tokensAdded` measured by what came
  back, which now includes the swept fees) and `:405-407` (`_refund(draw - spent - quoteAdded)` returns the donation to
  the escrow through `refundBudget`).
- R-IDs / invariants: R-EX-5 (indexer-complete events), R-ESC-7 / B8, R-ESC-1.
- Description: the IA3-001 mechanism below its threshold. The add succeeds, SWEEP returns the collected donation with
  the unused legs, and the executor counts it as "not added". The event reports the LP quote short by exactly the
  donation (±2 wei of fee-growth rounding). The refund decrements `drawn[LIQUIDITY]` by the donation too, so the
  donation becomes LIQUIDITY budget outside R-ESC-1's split. The treasury and the other lanes get no share; receipts
  and I-3 still hold, and the executor keeps nothing.
- Impact: indexers and the Buybacks tab misreport. A donor's gift goes 100% to that launch's LIQUIDITY lane. No one
  else loses.
- PoC test: `test/ia/IA3Findings.t.sol::test_IA3_002_smallDonationMisreportedAndBookedToLiquidity`.
- Suggested fix (text only): with IA3-001 (a), take the positive delta separately and report the fees apart from the
  principal (or measure `used0/used1` from the PositionManager's principal delta).

### IA3-004 — The CI fork lane is skipped, not failed, when `ARC_RPC_URL` is unset; a skipped job satisfies a required check
- Severity: Info (rule: impact None (CI gate / test coverage) × likelihood Possible).
- Location: `.github/workflows/portal9.yml:94-107` (`detect-rpc` → `fork: if: needs.detect-rpc.outputs.has_rpc ==
  'true'`).
- R-IDs / invariants: §9.2, v2.19 §0.11 Q10, v2.20 R15b Q8, v2.22 R16a Q7 (the fork lane becomes a required check).
- Description: with the secret empty (removed, rotated to empty, or on a PR from a fork) the `fork` job is skipped.
  GitHub treats a skipped job as passing a required status check. The fork lane is the only CI coverage of the 18 fork
  suites (counted with `forge test --list`): the deploy-script tests (`test/deploy/fork/*`), the R10 attack suite, the
  differential live tests, and the mutants R16a Q7 says only the fork kills. The gate job is unaffected, and its globs
  behave as intended. Measured locally: the gate selects 459 tests in 41 files (no fork file, no full-line invariant
  file); `make ci` selects 477 in 42; all suites total 598 in 60.
- Impact: once the fork check is required, a PR can go green with it silently not run. No contract effect.
- Suggested fix (text only): on PRs into `portal9/main` (or always), fail the `fork` job when the secret is empty
  instead of skipping it, or add a final `required` job that `needs: [gate, invariants, fork]` and fails unless each
  result is `success`.

### IA3-006 — The checker does not re-derive or read the Portal, and leaves several configured values unchecked
- Severity: Info (rule: impact None × likelihood Unlikely).
- Location: `contracts-portal9/script/CheckPortal9.s.sol:80-89` (the 16 line addresses are re-predicted from the
  config, which binds every line constructor argument; the Portal is not), `:279` (the Portal address is taken from
  the predicted file), `:163-241` (config checks).
- R-IDs / invariants: R17 step 3d ("every address has code and equals the prediction; every config value on chain
  equals the file").
- Description: what the checker does NOT check:
  - the Portal's address against a prediction, and its immutables: `poolManager`, `positionManager`,
    `universalRouter`, `lineControl`, `quoteRegistry`, `feeRouter`. Stage B asserts the prediction, but the checker
    trusts the file.
  - The Safe's properties (IA3-005).
  - IdentityClaims' signer set, threshold and `paused`. The signer set is empty at deploy, and nothing in the bundles
    or the checker asserts it was set before the final `unpause`.
  - TakeoverDesk parameters (constructor defaults; no bundle call).
  - Per price pool: `reader`, `kind`, `quoteIsToken0`, `usdDecimals`, `currentPriceOnly`. Only the window, the floor
    and the pool address or id are compared.
  - Each quote's symbol hash.
  - The absence of anything extra: other admitted quotes, venues, readers, DEX factories or Zap pools (mappings, not
    enumerable; the events are).
  - `LineControl.pauser` is compared with the config, but `pauser != safe` and "pauser is not an owner" are not
    checked.
- Impact: a mis-deployed Portal or a forgotten signer set passes the check. Each still needs a deployer or Safe
  mistake, so no attacker path.
- Suggested fix (text only): re-derive the Portal from the linked build in the checker (or read its immutables and
  `wired` wiring against the line), and add the items above, scanning the registry's and LineControl's events for
  unexpected entries.

### IA3-007 — Stale NatSpec: the crank constants still say PROVISIONAL; the interface names `bucketLevelNow`
- Severity: Info (NatSpec).
- Location: `contracts-portal9/src/libraries/ArgusV6Fees.sol:19-34`, `contracts-portal9/src/ArgusV6LaneExecutor.sol:39`
  ("EVERY PARAMETER IS PROVISIONAL until R10 proves it"), `contracts-portal9/src/interfaces/IArgusV6LaneExecutor.sol:21`
  (`bucketLevelNow`; the function is `bucketLevelsNow`).
- R-IDs / invariants: §6.14 (v2.17: every parameter DECIDED), v2.15 Q-C9, v2.17 R10c Q2.
- Description: the source comments contradict the spec the auditor is told to read.
- Impact: none. It misleads the external auditor.
- Suggested fix (text only): update the comments. Only the metadata hash changes, and the fix must land before the
  audit tag.

### IA3-008 — `_lock` measures the deposit by balance difference and panics if the vault's call raises the executor's balance
- Severity: Info (rule: impact Minor × likelihood Unlikely: it needs the immutable vault itself to misbehave; the vault
  is a later review, IA_SCOPE §8.2).
- Location: `contracts-portal9/src/ArgusV6LaneExecutor.sol:377-385` (`locked = before - t.balanceOf(address(this))`).
- R-IDs / invariants: R-LV-1 q1 ("it must never revert a crank for reasons outside the executor's control"), §8.2's
  ask to review "what a reverting or hostile vault can do to a crank".
- Description: the executor's side against the placeholder interface. A reverting vault defers (`LockDeferred`). A
  gas-burning vault is capped at `LOCK_VAULT_GAS` and defers. A re-entering vault hits `nonReentrant` and defers. A
  vault cannot pull more than the exact approval, which is reset to 0 afterwards. The one shape that reverts the crank:
  a vault whose `deposit` transfers launch tokens to the executor (net balance up), so the subtraction underflows. Then
  every BUY crank with a lock share and every `retryLock` reverts.
- Impact: BUY frozen for every launch while such a vault is in place. Needs a faulty or hostile vault. One vault for the
  line's life, R-LV-1.
- Suggested fix (text only): saturate (`locked = before > after ? before - after : 0`) and treat `locked == 0` as
  deferred. Carry the item into the G5 vault delta review.

---

## Unconfirmed

- **U-1: IA3-001 at Critical impact (permanent freeze at production depths).** Reasoning: a LIQUIDITY add's principal
  is bounded by the bucket (`bucketQ` at `cap_g`) and the position's quote share, not by the lane budget. The unit
  fixture shows it flat at 0.76 USDC over 41 cranks while the frozen budget grows to 104.6 USDC. A donation above that
  plateau would then never be outgrown. Not proven: depth and quote share move with trading, and a pump can lift a
  single crank's principal. What would prove it: a fork replay of a real Portal 8 launch history at production depth
  with a donation sized at 2–5× the measured plateau, over ≥ 1 day of income, showing zero executed LIQUIDITY cranks.
- **U-2 (owner IA-1, not IA-3): suppression of the bond latch by a gas-starved public swap.** Checked as far as IA-3
  reaches: the hook's read is gas-bounded and fails to "no price" (I-16); `_refresh` writes nothing on a failed read
  (`ArgusV6TaxHook.sol:387-389`), so it does not consume the refresh interval; executor swaps are FULL-class and never
  call `_bondCheck` (`:335`). An attacker can therefore only skip the latch on its own swaps; the next swap with enough
  gas latches. Nothing found; listed for IA-1 to confirm with I-15's "misses at most one refresh interval".

---

## Attack-list coverage

### LaneExecutor
- **Authentication against the Portal's records** (forged token, hook, escrow, position): checked, no issue. `_auth`
  requires the Portal's record. Token `hook/escrow/locker/vault` must equal it. The key comes from the
  PositionManager's `getPoolAndPositionInfo(positionId)` and must match `hooks`, the record's `poolId` and
  `hook.poolId()`. The currency pair must be {quote, token}. `ownerOf(positionId)` and `locker.positionId()` must be the
  locker. The escrow's `token/quote/laneExecutor` must be the launch and this executor. `test_R_EX_1_forgedTokenHookEscrowPositionRefused`
  and `test_e2e_escrowViewsAuthenticated` pass. `retryLock` is unauthenticated, but for a non-launch address its
  pending amount is 0 and it returns.
- **Per-group bucket (CAP, levels, BUCKET_WINDOW, cap_g), anchors and bounds, MIN_FILL, minCrankRaw, K**: checked, no
  issue in the bound.
  - `cap_g` is rounded down per group (Σ ≤ CAP). Levels refill retroactively at the current `cap_g` from the last
    executed crank's `bucketBlock`, so Σ refill over n blocks ≤ CAP·n/1,200, and each level is cut to its `cap_g`
    (never raised).
  - `crank(token)` fixes both caps at the call's start. Separate same-block txs read the stored, already-cut levels.
  - `charge(bucketQuote(a)) ≤ a` holds by construction: `r ≤ sqrtAtUnits(a)` because `ceil(Q96·q/Y) ≤ s − Q96` when
    `q = ⌊Y(s − Q96)/Q96⌋`, and the fractional part's ceil is ≤ the interpolated fraction. So `levelAfter` cannot
    underflow.
  - Anchor = `min_up(spot, sqrtAt(eff))`, stored by the first executed crank only. The bound is
    `min_up(anchor, spot)·1.0001^50`, applied as the swap limit, rounded against the crank.
  - DUST compares the group budget with the escrow's snapshotted `minCrankRaw` (not the registry's live value, so §7's
    `setMinCrankRaw` does not reach existing launches). RATE is K = 10 blocks.
- **Skips never revert except AR-5 (I-12)**: skips are pure and emit only. IA3-001 adds a non-AR-5 path where an
  **executed** LIQUIDITY crank, and `crank(token)`, reverts at will. No other revert was found in evaluation: the
  `laneBudget` subtraction cannot underflow (`laneAccrued` is monotone in receipts), and the tick range is bounded
  (level ≤ 1.0535e9 units < MAX_TICK).
- **Profit from sandwich, JIT, pump-and-hold, ratchet, multi-lane (I-18)**: no new profitable attack found; cheapest
  analysed below.
  - One block: total charges ≤ CAP = θ/2 < θ round-trip tax.
  - JIT: blocked by R-HOOK-12. Only the locker, or the PositionManager on behalf of the Portal or locker, may add.
  - The one unmetered lever is LIQUIDITY's LP add (R-EX-2 meters swapped quote only), which deepens exit liquidity
    for a holder. Per crank the LP quote is ≲ the swap share (≤ ~0.5% of own depth at 1%/1%), so a seller's slippage
    saving is ≈ ΔL/L × impact/2. Covering the 2% round-trip tax needs ~800% price impact: not profitable.
  - Pump-and-hold is §15.27. The fork suites re-run here pass: `test/p4b/fork/*`, 36/36 (ratchet one-block and
    multi-block at 1/1, 2/2, 1/10, 10/10; pump-and-hold; griefer; JIT gate) at block 23,926,200.
- **retryLock and lockPending; swap and liquidity-add correctness; residue carry**: checked; see IA3-008 for the vault
  edge.
  - The BUY split is exact: `quoteBurn + quoteLock = spent`, tokens are split pro rata, refunds are pro rata to the
    draws.
  - `lockPending` is excluded from the LP leg (`balanceOf − lockPending`).
  - The LP add uses the post-swap price with 1 wei of margin per leg. Residue tokens stay in the executor for the next
    add. Unpaired quote is refunded via `refundBudget`.
  - The swap is exact-input with `zeroForOne = q0` and a limit strictly beyond spot (ROOM). Spent and got come from
    the delta; settle is sync → transfer → settle; take goes to DEAD or the executor. The hook classes the executor
    FULL-exempt (`ArgusV6TaxHook.sol:548`), so `spent` is price-moving quote.
- **Keeper griefing**: covered by IA3-001 (a donation kills `crank(token)`), the 1-tick griefer (accepted, §6.14), and
  the gas guard on the vault call, which reverts on starvation rather than deferring. Anyone may crank; no amount
  argument.
- **The executor never holding funds**: quote, none. Every draw is spent, added or refunded in the same tx, and the
  PoCs assert a 0 balance after. Launch tokens: residue and `lockPending` by design (R-EX-4, R-LV-1). Quote or tokens
  sent to it directly are stranded (the sender's loss).

### §7 admin powers
- **Every Safe-only and role-gated function against §7**: 39 Safe-gated functions enumerated by script over `src/`
  (`onlySafe` or an explicit `msg.sender` check). Each maps to a §7 row (table below). `pause` is Safe-or-pauser. 6
  deployer one-shots: Portal, CreatorRegistry, TakeoverDesk and IdentityClaims `wire`; executor `setPortal`;
  `FactoryBase.setPortal` ×3. There are no other roles, no `Ownable`/`AccessControl`, no `delegatecall` in source
  (only the linked LaunchMath call), and no `selfdestruct`. Nothing ungranted found.
- **Pause scope (only launch, I-13)**: `launchesPaused` is read in exactly one place, `ArgusV6Portal._open` (`:294`).
  Executor, escrow, hook, desk and IdentityClaims never read it. Checked, no issue.
- **One-shot setters really one-shot; ownership transfer**:
  - Executor `setPortal` and `FactoryBase.setPortal` refuse a second call (`PortalAlreadySet`). The three `wire`s
    refuse when already set. `setBasketFactory` ×2 are one-shot (`test_fullLine_R_POR_11_wiredAgainstTheRealLine`).
  - `safe` is immutable with no transfer or renounce, by design (§7). The Safe's identity is never verified at deploy:
    IA3-005.
- **Pauser powers**: `pause()` only. The pauser cannot unpause or set anything. `setPauser(0)` is allowed (no pauser).
  Checked, no issue.
- **Residual deployer privileges after wiring**: none. Every deployer function is one-shot and locked after stage B.
  Stage B makes all 7 setters plus `portal.wire` in the deployer's own broadcast.
- **Constructor args**: every line constructor argument is bound by the CREATE2 address the checker re-predicts from
  the config. The Portal's are not (IA3-006). Zero checks exist in each constructor in scope: executor, FactoryBase,
  SafeOwned. LineControl allows `pauser = 0` by design.

### Cross-cutting
- **Every `unlockCallback` / v4 callback**: checked, no issue.
  - Executor, Escrow, IdentityClaims: `msg.sender == poolManager` plus a transient "expecting" flag set just before
    their own `unlock`.
  - Portal: `msg.sender == poolManager` and its reentrancy guard entered.
  - FeeRouter, Zap: `msg.sender == poolManager`. The PoolManager calls back only the contract that called `unlock`, so
    no third party can reach them.
  - Nested unlock: the executor draws before its own unlock (R-EX-3). Called from inside someone else's unlock, its
    own `unlock` reverts `AlreadyUnlocked`, so no crank can be sandwiched inside an attacker's unlock.
  - Settle/take: exactly `spent` is settled and `got` taken, with no 6909 in the executor.
- **Cross-contract reentrancy; delegatecall; ERC-777 hooks; 63/64 griefing**:
  - The executor's external calls during a crank are the escrow (draw, refund; its own guard), the PoolManager and the
    launch's hook, the locker, the PositionManager, the quote and launch token (Safe-admitted quotes; OZ ERC20 launch
    tokens without hooks), and the vault (try, gas-capped, under `nonReentrant`). No reentry path found.
  - ARGUS (the FoT exception) taxes only its own v3 pool (R-QR-6), which the executor never touches.
  - 63/64: the vault call is guarded (forwarded gas ≥ 300k at the threshold, ~7k margin, measured by reasoning). The
    hook's bond read is U-2.
- **Block number vs timestamp on Arc's ~0.5 s blocks**: the executor uses blocks only (RATE K = 10 ≈ 5 s, bucket
  1,200 ≈ 10 min, anchor per block; DEC-3, §15.29). `uint32` block fields last ~68 years at 0.5 s. Checked, no issue.

### Deploy path
- **CREATE2 predictions vs real init code; the two-build procedure; the library link**: checked.
  - Stage A predicts from the plain build. Stage B requires `address(ArgusV6LaunchMath) == line.LaunchMath` in its own
    build, which proves the `--libraries` link, and asserts the Portal prediction.
  - `tools/portal9-deploy predict` cross-checks the library address between forge and its own keccak.
  - The miner's escrow and locker salts and init code match `ArgusV6PartsFactory` exactly.
  - The predictions are machine-dependent: IA3-003.
- **Squatting or front-running a singleton or the stage A → B wiring**: checked, no issue.
  - A CREATE2 address commits to the init code (constructor args included), so a squatter can only deploy the
    identical contract. `_c2Deploy` then skips it, and no constructor reads `msg.sender` or mutable state.
  - Every setter between the stages is deployer-only.
  - Between stage B and bundle 1 the Portal is wired with `launchesPaused == false`, but no quote is admitted, so every
    launch reverts `QuoteNotAdmitted` (accepted, R17 Q1). Bundle 1 pauses first.
- **Bundles 1 and 2**: checked, no issue. All 11 committed anvil bundles were decoded by script: every value is `"0"`
  and every `meta.checksum` recomputes with the tool's function.
  - Bundle 1 (27 txs) orders `pause` first, then readers and venues, the gas cap, 5 `admitQuote`, 4 `setPricePools`,
    `launchFee`, `treasuryBps`, 3 DEX factories, 2 one-shot `setBasketFactory`, 2 Zap pools and `setWallets`. No
    unpause, no signer set.
  - Bundle 2 approves exactly each unit amount, and `BasketFactory._testTransfer` pulls exactly that and returns it,
    so no allowance is left.
  - The checksum is integrity against accidental edits only (anyone can recompute it).
- **What the checker does not check**: IA3-006 (and IA3-005).
- **Canary bundles and the funding bundle**: checked, no issue.
  - Each canary is one Safe tx: `approve(maxSeedQuote)` → `unpause` → `launch` → `pause` → `approve(0)`, or for a
    basket: constituents approved for exactly `amountsFor(maxSeedQuote)`, `mint`, then the same five.
  - Atomic under MultiSendCallOnly.
  - Nobody else can launch inside the window: `launch` and `launchWithPermit` share the Portal's `nonReentrant`.
  - The token, parts and hook salts fold in the Safe as creator, so they cannot be squatted.
  - Deadline: generation + 7 days. Seed tolerance: +5%, rounded up.
  - The funding bundle sends exactly `8 × $50` per launch at the live price + 5%, with baskets as constituents.
  - Note: the batch does not assert "paused before". Executed after the final unpause, it would pause the line again
    (operational; the summary says to execute only while paused).
- **Null-address refusals**: `_requireNonNull` covers all 12 deploy addresses. `_requireCanaryReady` covers the
  canary's trader and keeper. Constructors in scope refuse zero. The P7 config keeps `safe`, `pauser`, `deployer`,
  both wallets, `lockVault`, `canaryTrader` and `keeper` null (§0.10 Q6). Checked, no issue.
- **Tools that could broadcast to a remote RPC or read a key**:
  - `tools/portal9-deploy` refuses `--broadcast`, key and RPC flags in every forge command it builds. Its only RPC is
    the read-only `bundle --rpc-url` simulation.
  - `tools/portal9-rehearsal` broadcasts only to the hard-coded `http://127.0.0.1:8545`. Every writing step calls
    `guard` first (anvil client and chain 5042), and it uses `--unlocked` stand-ins.
  - `tools/mine-hook-salt` makes no RPC. No tool reads a key.
  - Checked, no issue.
- **`measure.py` read-only**: `rpc.py` refuses any method outside `eth_call`, `eth_getLogs`, `eth_getBlockByNumber`,
  `eth_getStorageAt`, `eth_chainId` and `eth_blockNumber` before sending. It writes only local files (`--write`: the
  config). Its floor rule matches §0.10 Q1: TWAP `min(25% × 7-day median L, harmonic L over the window)`, v4
  `min(25% × median, current L)`; `minCrankRaw = ceil($1 / price)`. Checked, no issue.
- **The hook-salt miner**: `FLAGS 0x28CC`, `MASK 0x3FFF` (14 bits = `Hooks.ALL_HOOK_MASK`). The preimage layout in
  scratch memory is correct (the salt write at `+0x15` does not clobber the init-code hash at `+0x35`). The loop is
  unbounded but offline. Local-build dependence: IA3-003.
- **P7 config vs §0.10 / §10 step 4**: checked, no issue.
  - Five admitted quotes (USDC, EURC, cirBTC, WETH, ARGUS); XAUM and GBPA `admitAtDeploy: false`.
  - Windows: WETH, EURC and cirBTC (both pools) 600 s, ARGUS 1,200 s, v4 cross-checks 0.
  - Line values: `launchFee` 0, `treasuryBps` 3,000, `buybackBps` 8,000.
  - The three DEX factories with kinds as in R-LC-3; providers x and github; ARGUS with `FLAG_FEE_ON_TRANSFER` as the
    by-name exception.

### CI
- **Can the workflow pass while a required check silently skips?** Yes: IA3-004. The gate's own excludes were measured
  and are correct. No test calls `vm.skip`. Fork tests fail loudly at `setUp` without `ARC_RPC_URL`.

---

## Portal 8 regression check (rows in IA-3 scope)

Each cited proving test was re-run on this branch. Non-fork ones ran in `make ci`; fork ones ran read-only with
`ARC_RPC_URL=https://5042.rpc.thirdweb.com` and HOME/the Foundry cache under `$TMPDIR`.

| Row | Disposition | Fix in code (confirmed) | Proving tests re-run | Holds? |
|---|---|---|---|---|
| EXEC-01 | redesigned | the reference moves ≤ MAX_STEP per block (hook, IA-1); executor anchor, bound and bucket as reviewed above | `test_R_HOOK_8_writeOrderAndClamp` PASS; `test/p4b/fork/*` 36/36 PASS | Yes |
| EXEC-02 | redesigned | sizing against the locker's stored range (`_auth` reads `sqrtPriceLower/UpperX96`); swap share at the planned price; residue carry | `test_R_EX_4_openingPricePairsAtPlannedPrice` PASS | Yes |
| EXEC-03 | fixed | `_auth`: Portal record + token/hook/key/pool id/currencies/owner/escrow cross-checks | `test_R_EX_1_forgedTokenHookEscrowPositionRefused`, `test_e2e_escrowViewsAuthenticated` PASS | Yes |
| EXEC-05 | redesigned | a 200-tick move is a ROOM skip, not a revert | `test_R_EX_2_skipOrderEachFreeAndEmitted`, `test_R_EX_2_zeroAllowanceSkipsBucketNeverReverts` PASS | Yes for its cause. **IA3-001 is a new revert path** (donation) |
| EXEC-06 | n/a (design) | crank constants immutable (`ArgusV6Fees`), no pause (§15.19) | — | n/a |
| EXEC-07 | n/a | no converter | — | n/a |
| ESCROW-04 | fixed | `Portal.wire` cross-checks `laneExecutor.portal()`, `lockVault()` and `PartsFactory.laneExecutor()`; the escrow's `drawBudget`/`refundBudget` accept only the snapshotted executor | `test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired`, `test_R_POR_11_realExecutorPassesTheCrossCheck` PASS | Yes |
| PORTAL-05 / GOV-08 | fixed | `ArgusV6FactoryBase.onlyPortal` + one-shot deployer `setPortal` | `test_R_FAC_1_factoriesPortalOnlyOneShot` PASS | Yes |
| PORTAL-11 | fixed | `ArgusV6FactoryBase._deploy` refuses a target with code (`TargetHasCode`) | `test_R_FAC_2_alreadyDeployedTargetRefused` PASS | Yes |
| PORTAL-12 | fixed | `make sizes` (< 24,000 bytes) | `test_R_POR_12_deployedSizesUnderGate` PASS; `make sizes` in `make ci` PASS | Yes |
| GOV-04 | off-chain (recommended deploy check, map §3.6) | **not implemented** in the scripts | — | **No: IA3-005** |
| GOV-09 | fixed (decimals) + ops | hot deployer: `_requireNonNull` refuses `deployer == safe`, `_requireReady` refuses the deployer as a Safe owner (when `getOwners` answers) | — | Partly; see IA3-005 |

---

## §7 admin powers (IA_SCOPE §6, filled)

"Reviewed" means the access gate and the §7 mapping were verified in code. The power's internals belong to the owning
pass where the contract is not IA-3's.

| §7 power | Contract | Function(s) | Holder | Reviewed (Y/N) | Finding IDs |
|---|---|---|---|---|---|
| Pause new launches | LineControl | `pause()` | Safe or pauser | Y | — |
| Unpause | LineControl | `unpause()` | Safe | Y | — |
| Set `treasuryBps` (0–7,000) | LineControl | `setTreasuryBps` | Safe | Y (bound 7,000; snapshotted per escrow; in `termsHash`) | — |
| Admit/size a quote, set its price pools (1–3), set `minCrankRaw`, revoke | QuoteRegistry | `admitQuote`, `setPricePools`, `setMinCrankRaw`, `setRevoked` | Safe | Y (`minCrankRaw` reaches no existing launch: the executor reads the escrow's snapshot) | — |
| Approve a price venue (factory + kind) or register a new pool reader | QuoteRegistry | `setPriceVenue`, `setPriceReader` | Safe | Y | — |
| Set the price-read gas cap (120,000–500,000) | QuoteRegistry | `setPriceReadGasCap` | Safe | Y (gate) | — |
| Recover a closed epoch's leg address | CreatorRegistry (→ Escrow) | `recoverClosedLeg` | Safe | Y (gate) | — |
| Approve a DEX factory (+ venue kind) for `markPool` | LineControl | `addDexFactory` | Safe | Y (add-only; zero refused) | — |
| Set the launch fee (0–50 USDC) | LineControl | `setLaunchFee` | Safe | Y (cap 50e6; in `termsHash`) | — |
| Set the pauser key | LineControl | `setPauser` | Safe | Y | — |
| Set the Zap's whitelisted pools | Zap | `setPoolWhitelisted` | Safe | Y (gate) | — |
| Wire the BasketFactory into the QuoteRegistry | QuoteRegistry | `setBasketFactory` | Safe, one-shot | Y (one-shot, test re-run) | — |
| Wire the BasketFactory into the FeeRouter | FeeRouter | `setBasketFactory` | Safe, one-shot | Y (one-shot, test re-run) | — |
| Set router wallets and ratio | FeeRouter | `setWallets`, `setBuybackBps` | Safe | Y (gate) | — |
| Recover one payout wallet (`recoverLeg`) | CreatorRegistry (→ Escrow) | `recoverLeg` | Safe | Y (gate) | — |
| Approve a creator's own payout-change request | CreatorRegistry | `approvePayoutRequest` | Safe | Y (gate) | — |
| Approve / reject a CTO | TakeoverDesk (→ CreatorRegistry) | `approve`, `reject`, `rejectAll` | Safe | Y (gate) | — |
| Set CTO parameters | TakeoverDesk | `setHoldBps`, `setBurnBps`, `setFee`, `setLapse`, `setMinAge`, `setInactivityWindow` | Safe | Y (gate) | — |
| Change the identity signer set or threshold, or pause signing | IdentityClaims | `setSignerSet`, `setPaused` | Safe | Y (gate) | IA3-006 (not checked at deploy) |
| Add a provider | IdentityClaims | `addProvider` | Safe | Y (gate) | — |
| Reassign an identity launch (never claimed) | IdentityClaims (→ CreatorRegistry, Escrow) | `reassign` | Safe | Y (gate) | — |
| Migrate an identity | IdentityClaims (→ CreatorRegistry, Escrow) | `migrateIdentity`, `migrateTokens` | Safe | Y (gate) | — |
| Emergency-sweep identity fees | IdentityClaims (→ Escrow) | `emergencySweep`, `emergencySweepIdentity` | Safe | Y (gate) | — |
| Lock vault powers | Lock vault (Redbullish) | none in `src/` | TBD | Y (placeholder only; §8.2) | IA3-008 |
| Create a basket and admit it as a quote | BasketFactory, QuoteRegistry | `ArgusV6BasketFactory.create` (→ `admitBasket`) | Safe | Y (gate; exact test transfer) | — |

Safe-only functions found in `src/` (script, `onlySafe` or explicit `msg.sender` check): **39**; not in the table:
**0**. The Safe's own identity at deploy: **IA3-005**.

---

## Function tables (IA_SCOPE §7.3, minus the four moved libraries)

#### `ArgusV6LaneExecutor` (`src/ArgusV6LaneExecutor.sol`, contract)

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `crank(address)` | anyone (keeper) | state-changing | — | Y | IA3-001 | `test_IA3_001_donationFreezesLiquidityLane`; fork `test_IA3_001_fork_donationFreezesLiquidityLane` |
| `crankBuy(address)` | anyone (keeper) | state-changing | R-EX-0 | Y | IA3-008 (lock leg) | — |
| `crankLiquidity(address)` | anyone (keeper) | state-changing | — | Y | IA3-001, IA3-002 | `test_IA3_001_…`; `test_IA3_002_smallDonationMisreportedAndBookedToLiquidity` |
| `retryLock(address)` | anyone | state-changing | — | Y | IA3-008 | — |
| `setPortal(address)` | deployer, one-shot | state-changing | — | Y | — | — |
| `unlockCallback(bytes)` | PoolManager (inside an unlock) | state-changing | — | Y | — | — |
| `BUCKET_UNIT()` *(getter)* | anyone | view | R-EX-2 | Y | — | — |
| `DEAD()` *(getter)* | anyone | view | — | Y | — | — |
| `LOCK_VAULT_GAS()` *(getter)* | anyone | view | R-LV-1 | Y | — | — |
| `bucketCharge(uint256,uint256)` | anyone | view | — | Y | — | — |
| `bucketLevelsNow(address)` | anyone | view | — | Y (unauthenticated view; trusts the token's `escrow()`; display only) | IA3-007 (name in NatSpec) | — |
| `bucketQuote(uint256,uint256)` | anyone | view | — | Y | — | — |
| `bucketState(address)` | anyone | view | — | Y | — | — |
| `deployer()` *(getter)* | anyone | view | — | Y | — | — |
| `launchState(address)` | anyone | view | — | Y | — | — |
| `lockVault()` *(getter)* | anyone | view | R-LV-1 | Y | — | — |
| `moveFactorX96()` *(getter)* | anyone | view | R-EX-2 | Y | — | — |
| `poolManager()` *(getter)* | anyone | view | — | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |
| `positionManager()` *(getter)* | anyone | view | — | Y | — | — |
| `theta(uint16,uint16)` | anyone | view | — | Y | — | — |

#### `ArgusV6LineControl` (`src/ArgusV6LineControl.sol`, contract)

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `addDexFactory(address,uint8)` | Safe | state-changing | — | Y | — | — |
| `pause()` | Safe or pauser | state-changing | R-LC-1 | Y | — | — |
| `setLaunchFee(uint256)` | Safe | state-changing | R-LC-5 | Y | — | — |
| `setPauser(address)` | Safe | state-changing | — | Y | — | — |
| `setTreasuryBps(uint16)` | Safe | state-changing | R-LC-2 | Y | — | — |
| `unpause()` | Safe | state-changing | — | Y | — | — |
| `MAX_LAUNCH_FEE()` *(getter)* | anyone | view | R-LC-5 | Y | — | — |
| `MAX_TREASURY_BPS()` *(getter)* | anyone | view | R-LC-2 | Y | — | — |
| `dexFactories(address)` | anyone | view | R-LC-3 | Y | — | — |
| `launchFee()` *(getter)* | anyone | view | — | Y | — | — |
| `launchesPaused()` *(getter)* | anyone | view | — | Y | — | — |
| `pauser()` *(getter)* | anyone | view | — | Y | — | — |
| `safe()` *(inherited)* | anyone | view | — | Y | IA3-005 (identity not verified at deploy) | — |
| `treasuryBps()` *(getter)* | anyone | view | — | Y | — | — |

#### `ArgusV6FactoryBase` (`src/base/ArgusV6FactoryBase.sol`, abstract contract)

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `setPortal(address)` | deployer, one-shot | state-changing | — | Y | — | — |
| `deployer()` *(getter)* | anyone | view | — | Y | — | — |
| `portal()` *(getter)* | anyone | view | — | Y | — | — |

Internal: `onlyPortal`, `_predict`, `_deploy` (PORTAL-11 `TargetHasCode`; CREATE2 failure bubbles) reviewed, no issue.

#### `ArgusV6SafeOwned` (`src/base/ArgusV6SafeOwned.sol`, abstract contract)

| Function | Access | Kind | R-IDs | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|---|---|
| `safe()` *(getter)* | anyone | view | — | Y | IA3-005 (deploy path) | `test_IA3_005_*` |

#### `ArgusV6Fees` (`src/libraries/ArgusV6Fees.sol`, library)

Constants only; no functions. Reviewed (Y/N): **Y** (`MAX_MOVE 100 ≤ CAP 100.5`, `K = 10`, values match §6.14 / v2.15
Q-C9). Finding IDs: **IA3-007**.

#### `ArgusV6PriceMath` (`src/libraries/ArgusV6PriceMath.sol`, library)

| Function | Visibility | Reviewed (Y/N) | Finding IDs | PoC test |
|---|---|---|---|---|
| `usdPerWholeToken(uint160 sqrtPriceX96, bool quoteIsToken0, uint8 quoteDecimals, uint8 usdDecimals)` | internal, view | Y (scaling `10^(qd+18−ud)` checked for both orderings; the `> 2^128` branch matches OracleLibrary; no overflow at MIN/MAX sqrt) | — | — |

#### `ArgusV6PriceVenueKinds` (`src/libraries/ArgusV6PriceVenueKinds.sol`, library)

Constants only; no functions. Reviewed (Y/N): **Y**. Finding IDs: —.

#### Not in IA_SCOPE §7.3, reviewed as owned

| File | Reviewed (Y/N) | Finding IDs | Note |
|---|---|---|---|
| `src/types/ArgusV6Types.sol` | Y | — | Enum orders match `Lane` / alloc indices used by the escrow and the executor; `VenueKind.ALGEBRA` exists beyond R-LC-3's three (question 7) |
| `src/interfaces/IArgusLockVault.sol` (executor side) | Y | IA3-008 | placeholder per §8.2; the executor uses option B (`approve` + `deposit`, gas-capped, approval reset) |
| `src/interfaces/IArgusV6LaneExecutor.sol` | Y | IA3-007 | events match R-EX-5 field lists |
| `src/interfaces/IArgusV6LineControl.sol` | Y | — | |

### Non-`src` files owned by IA-3

| Path | Reviewed (Y/N) | Finding IDs | Note |
|---|---|---|---|
| `contracts-portal9/script/CanaryPortal9.s.sol` | Y | — | atomic canary batches; salts bound to the Safe; tolerance, deadline, allowance resets as specified |
| `contracts-portal9/script/CheckPortal9.s.sol` | Y | IA3-005, IA3-006 | |
| `contracts-portal9/script/DeployPortal9Line.s.sol` | Y | IA3-003 | refuses a predicted file it cannot reproduce (fail closed) |
| `contracts-portal9/script/DeployPortal9Portal.s.sol` | Y | — | proves the link (`address(ArgusV6LaunchMath) == lib`) and the Portal prediction |
| `contracts-portal9/script/HookSaltMiner.sol` | Y | IA3-003 | init codes and salts match PartsFactory/HookFactory |
| `contracts-portal9/script/MineHookSalt.s.sol` | Y | IA3-003 | `runWithHash` (on-chain hash) is environment-safe |
| `contracts-portal9/script/Portal9DeployBase.sol` | Y | IA3-005, IA3-003 | |
| `contracts-portal9/script/Portal9PortalStage.sol` | Y | — | |
| `contracts-portal9/script/Portal9SafeBundle.s.sol` | Y | — | |
| `tools/portal9-deploy` | Y | — | no broadcast or key flags; checksum function matches committed bundles |
| `tools/portal9-rehearsal` | Y (RPC, guard, broadcast and canary-check paths; the per-step bookkeeping skimmed) | — | local anvil only |
| `tools/deploy-config/measure.py` | Y (read-only property, the §0.10 Q1 floor rule, the `minCrankRaw` rule; the TWAP cost model read, not re-derived) | — | |
| `tools/deploy-config/rpc.py` | Y | — | method allowlist enforced before any request |
| `tools/deploy-config/README.md` | Y | — | |
| `tools/mine-hook-salt` | Y | IA3-003 (default mode uses the local build) | no RPC, no key |
| `docs/portal9/deploy/portal9-deploy-config.json` (P7) | Y | — | matches §0.10 / §10 step 4 (measured) |
| `docs/portal9/deploy/portal9-deploy-config.anvil.json` | Y | — | stand-ins as documented |
| `docs/portal9/deploy/portal9-predicted-addresses.anvil.json` | Y | IA3-003 | not reproducible from `ia-base` |
| `docs/portal9/deploy/portal9-safe-bundle-*.anvil.{json,md}` (22 files) | Y (11 JSON decoded by script; sidecars spot-read) | IA3-003 (addresses are of the old build) | values 0, checksums valid, orders as specified |
| `docs/portal9/deploy/portal9-rehearsal-log.anvil.txt` | Y (headers, run boundaries, stage A/B, canary sections) | IA3-003 | 4 runs, all `0xFC45…` |
| `.github/workflows/portal9.yml` | Y | IA3-004 | |

---

## `make ci` with the PoCs included

`make ci` (from `contracts-portal9/`, `ARC_RPC_URL` unset, local default profile, this branch at the commit of this
file): **exit 0, 184 s wall clock.** `forge build -D warnings` clean; size gate OK (no `src/` contract ≥ 24,000 bytes);
**479 tests passed, 0 failed, 0 skipped, in 46 suites** (forge: 180.62 s, 1,167.30 CPU-s); `check-reqs` report only.
Before this pass the same selection held 475 tests. The +4 are the IA-3 PoCs, all PASS:
`test_IA3_001_donationFreezesLiquidityLane`, `test_IA3_002_smallDonationMisreportedAndBookedToLiquidity`,
`test_IA3_005_requireReadyAcceptsANonSafe`, `test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne`. The
fork PoC runs under `make ci-fork` (path `test/ia/fork/`, which matches `test/*/fork/*`). The IA3-003 script PoC is
run by hand (`bash test/ia/IA3_003_build_env.sh`, exit 0 while the finding exists).

Fork runs made in this pass (read-only, `ARC_RPC_URL=https://5042.rpc.thirdweb.com`, Foundry home and cache under
`$TMPDIR`; nothing broadcast; no anvil started):
- `test/p4b/fork/*`: 36 passed, 0 failed (ratchet 8 in 61.4 s; attacks 28 in 178.7 s).
- `test/ia/fork/IA3FindingsFork.t.sol`: 1 passed (IA3-001 on Arc's PoolManager and PositionManager).

---

## Questions

1. **IA3-001 grade and fix.** High as graded, or Critical (U-1: the per-crank principal plateaus, so a sized donation
   may never be outgrown)? Should U-1's production-depth fork replay be run before triage? And which fix:
   (a) locker resolves positive deltas (IA-1, smallest change, no salt impact);
   (b) a reverting `BEFORE_DONATE` (changes `HOOK_FLAGS` to `0x28EC` and every salt and miner); or
   (c) executor isolation as a backstop?
2. **IA3-003.** Set `auto_detect_remappings = false` in `foundry.toml`? That is a change to the frozen build settings:
   every metadata hash and every address moves. Or pin and record the nested submodule state instead? Either way,
   should the committed anvil rehearsal be regenerated on the audited commit now, or only at the P7-prep re-run
   (§8.3)?
3. **IA3-005.** Implement GOV-04's §3.6 check (no modules, threshold ≥ 2, owners, fail if `getOwners` reverts) in
   `_requireReady` and the checker as a remediation item, or keep it as a runbook step?
4. **IA3-004.** Should the `fork` job fail (not skip) on PRs into `portal9/main` when the secret is missing, or should
   an aggregate `required` job gate on all three?
5. **IA3-006.** Should the checker also assert the signer set (3 signers, threshold 2) and that it is in place before
   the final `unpause`? Today nothing in the scripts sequences "signers before unpause".
6. **IA3-008.** Carry "the vault must not raise the executor's balance", or a saturating measure, into the G5 vault
   delta review?
7. `VenueKind.ALGEBRA` exists in `types/` and `markPool`'s kinds, but R-LC-3 lists three kinds. Intended, as an
   allowed later Safe addition?
8. The ownership change moved four libraries' tables to IA-1/IA-2. IA_SCOPE §7.3 still lists them under IA-3 (not
   edited here). Please confirm IA-1 fills `FeeMath`, `SwapCases` and `SwapHandshake`, and IA-2 fills
   `RewardAccounting`.
