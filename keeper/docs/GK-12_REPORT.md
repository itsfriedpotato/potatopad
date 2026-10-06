# GK-12 Portal 9 read side — 2026-10-06

Branch `codex/argus-gk12`, based on `gk/2-sender` at `6a579407`. Scope: keeper only. Local commit; no push, PR, Forge, external broadcast or keys. Node 24.21.0.

## Population and provenance

11 real production contract ABIs, 464 function/event pins. Read compiled artifacts under `argus-portal9-w3/contracts-portal9/out`; every first-party source in compiler metadata was checked by keccak256 against git commit `3dab81aca0862be8262bc2c61ba117fe8b81d718`. Vendored ABIs have per-file SHA-256 and all first-party source SHA-256 records in `abi/p9/SOURCES.json`. `vendor-p9.ts` reproduces this check, with no compiler invocation. The wider artifact directory contains 85 ArgusV6 artifacts including tests/libraries, which were not mistaken for deployment instances.

Portal 9 has no deployed address in the provided handoff; no live launch census was claimed or probed against an invented address. All read/event/gas tests are synthetic mechanism evidence. Actual production launch count, gas use and vault behaviour remain unverified.

## Delivered

- Separate Portal 9 `launches` decoder; bounded launchCount/tokenAt pages at one explicit block, no-code/error/regressed-count refusal, explicit not-configured status.
- Launched decoder + ranged event discovery, foreign/removed log rejection, launch poolId map and FeeBooked dirty-token attribution bound to both poolId and hook emitter.
- launchState/bucketState/bucketLevelsNow plus drawable lane budgets (BURN=1, LIQUIDITY=3, LOCK=4), minCrankRaw, at the same block. Generic typed read helper supplies remaining pinned ABI views for GK-13.
- 18 action kinds cover GK0 §2.1, including creator overloads, retryLock, sweepNativeDust and optional bond functions. Decoded proofs support alternative crank events, both required groups, creator activity exclusions, target identities and deferred outcomes. Silent no-event receipts never prove completion.
- Single-action GK-2 GasPlanner integration using ABI calldata; no invented production gas constants.

Source corrections to GK0 Appendix A: retryLock can emit LockDeferred (not only Locked); sweepNativeDust silently returns when dust is zero; otherwise emits NativeDustSwept with per-recipient payment booleans; basket distribute can emit BasketUnwrapped or BasketUnwrapFailed instead of Distributed for the basket itself. Pins include these real signatures.

## Requirement → evidence

| Requirement | Test in test/p9.test.ts |
|---|---|
| GK12 ABI provenance/drift | all ABI bytes and 464 selectors/topics remain source-pinned |
| R-REG-1 distinct discovery decoder and snapshot | discovery preserves Portal9 struct, pagination and one snapshot; failed reads never become zero |
| R-REG-1 Launched | literal ABI launch vector decodes signed ticks and rejects foreign/removed logs |
| GK0 §2.1 group events | crank proof requires both groups and exact token/emitter, accepts skips, malformed logs fail |
| R-CR-7 / R-SND-3b | retry deferred is distinct; creator keeper must never count as activity; silent no-op has no proof |
| R-SND-3 / GK12 per-action gas | all 18 real action kinds map to ABI events and per-action GK2 gas simulation; revert/ceilings refuse |
| GK0 §2.1 views | state only reads drawable lanes 1/3/4 at the pinned block |
| R-SND-3b target binding | proof cannot omit token identity to accept unrelated executor receipt |
| R-DET-1 / router outcomes | basket unwrap outcome is keyed to basket; FeeBooked requires matching hook and poolId |

Strict typecheck and 9/9 focused tests pass. Full keeper regression: 138/138 tests, 25 suites, 0 failures/skips (10.46 s); initial sandbox run could not bind loopback / inspect child processes, then the same suite passed with the authorized local-test sandbox escalation. Gas integration uses 18 simulated action vectors at 100,000 gas each: 120% gives 120,000, ceiling 119,999 refuses by 1 gas. This deliberately proves arithmetic/wiring only, not P9 contract execution or batching safety.

## Remaining integration / questions

1. GK-13: persist discovery and cursor/reorg state through GK-3 registry, enforce deployment identity, apply required per-leg receipt proofs and startup/daily creator/payee exclusion. Core sender currently accepts only topic-AND proofs; it must invoke the semantic P9 verifier before marking actions complete.
2. GK-15/R13: actual contract/vault simulation and per-action gas measurement; one action per transaction until then.
3. Operator supplies addresses/deployment block/RPC and confirmations. Existing HANDOFF blanks remain; P9-specific rows appended.
4. No contract gas/size gate changed or measured. Canonical Portal audit index/changelog reconciliation belongs to the parent integration commit; this scoped table is the keeper evidence map.


## Adversarial review correction GK12-R1-01 (Medium)

Parent review identified that `NativeDustSwept` is not proof of payment when either native recipient refuses the send. Source re-opened at `3dab81ac:contracts-portal9/src/ArgusV6FeeRouter.sol:146-153`: zero dust silently returns, non-zero dust logs both independent payment booleans. Added silent condition to action metadata; semantic verifier returns deferred when either boolean is false. Focused regression covers no event (zero dust), both paid, each single-recipient refusal, and both refused. Strict typecheck and 10/10 focused tests pass after fix (previous full regression 138/138 remains prior-fix evidence). Source/test formatting expanded for review. Native-dust receipt statuses now distinguish execution from completed payment; the next planner pass must read the remaining balance.
