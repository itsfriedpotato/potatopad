# The 10-08 implementation review vs session (ab)'s backlog (2026-10-12, session (ac))

Source: the original, `docs/portal9/audit/yoga-sources/PORTAL9_IMPL_REVIEW_DECISIONS_2026-10-08.md` ("the review"),
copied from the Yoga in `948e4efc`. Session (ab) built rows B1008-1 … B1008-11 from M's summary of it (items 1–11), the
original not being in the repo then. **The review has no numbered item list.** Its test / CI backlog is §5 (I12); the
mapping below is by content. Where the review and (ab) differ, the review wins.

## 1. (ab)'s items vs the review

| (ab) row | (ab) item (M's summary) | The review | Verdict | What this window did |
|---|---|---|---|---|
| B1008-1 | 1 `make ci` gates on `check-reqs --strict` | §5 "Requirement coverage": "CI runs it in `--report` mode, which can never fail. Wire `reqs-strict` into CI." | **same** | — |
| B1008-2 | 2 Zap actions in the full-line handler (I-14) | §5 "Weak tests": "I-14's Zap clause is vacuous … Add Zap handler actions." | **same** | — |
| B1008-3 | 3 fairness at BUY:LIQUIDITY 60:40, 70:30, 90:10 | §5: "Fairness is tested only at the default allocation, **and only as 'LIQUIDITY ran at least once'**. Reproduce M's 60:40, 70:30 and 90:10 grid" | **different**: the axis is the allocation (the review's "only at the default allocation"), so (ab)'s BUY:LIQUIDITY reading stands; but (ab) kept the assertion the review names as weak (`nq > 0`), and its tests did not tell the splits apart (crank counts 10 / 10 at 1%/1% for every split) | Every fairness run (12 default + 9 split) now checks Q-B2 (spec v2.30 §0.6): `cap_g = CAP × share_g` exactly at every crank call; each group's charges ≤ `cap_g,max · (1 + h / 1,200)`; the starting `cap_BUY / CAP` = the allocation's BUY share ±1 bp (6,000 / 7,000 / 9,000; 6,666 default). Measured charged split (1%/1%, quiet): 60.2 / 39.8, 70.2 / 29.8, 90.1 / 9.9. Mutant FS1 (shares ignored, CAP / 2 each) **passes (ab)'s 21 tests** and is killed by all 21 now; FS2 killed. (ab)'s tests are kept (same names), strengthened. "M's grid" itself (its parameters) is not in the review |
| B1008-3 | 4 the EXEC-01 PoC | same bullet: "and port the EXEC-01 proof of concept" | **same** | — |
| B1008-5 | 5 gate-off JIT assertions | §5: "The JIT gate-off runs assert nothing." | **same** | — |
| B1008-6 | 6 the replay's exit status | §5: "The Portal 8 replay exits 0 even on FAIL." | **same** | — |
| B1008-7 | 7 two cranks per block (I-12) | §5: "The I-12 fuzz rarely puts two cranks in one block." | **same** | — |
| B1008-8 | 8 the Permit2 nonce | §5: "The Permit2 nonce test is satisfied by `TokenSaltUsed` firing first (`ArgusV6PortalPermit.t.sol:200-203`)." | **different**: (ab) added a cancelled-nonce test and called the used nonce covered; an exact used-nonce test over new params did exist (`test_R_POR_13_permit2UsedNonceWrongSpenderWrongTypeExpired`, present at the reviewed head `0105ca95`), but the assertion the review names (lines 225–228 of `test_R_POR_13_permit2OneSignatureSingleAndBatch` at `dfbe2b19`, "the Permit2 nonce is spent") still passed on `TokenSaltUsed` | The assertion now reads Permit2's `nonceBitmap` (unused before, spent after); the replay is kept and labelled as the salt refusal it is |
| B1008-9 | 9 missing tests: I4 recovery, `heartbeatBySig`, v4 protocol fee, "I3 non-payee block", "reserved-address sweep" | §5 "Missing tests", nine bullets (below) | **partly different** (below) | I3 built |
| B1008-10 | 10 `make stdjson` | §5 "Reproducible build": "`make stdjson` only lists `out/build-info` … Publish the standard JSON for the audited commit." | **same** (generation at the audited commit stays with the regeneration window) | — |
| B1008-11 | 11 `pymutate` J8, J20, F1 re-anchored | not in the review | **not from the review** (M's summary only) | — |

## 2. The review's "Missing tests" (§5), one by one

| Bullet | Status |
|---|---|
| vaults with no code, a wrong ABI, or that return tokens | **moot**: those were the lane executor's lock-vault calls (`ArgusV6LaneExecutor.sol:380-389` at `0105ca95`), deleted with the lock lane (`077f682`). At this head no executor → vault call exists; the one vault call is `ArgusV6LaunchMath.devLock` → `vault.lock` (`src/libraries/ArgusV6LaunchMath.sol:466`), inside the launch, where a failure reverts the launch (R-VV-13), against the stage-A vault `CheckPortal9` pins (DEPLOY-16, E14) |
| F1 (`test_F1_bondWriteNeverRevertsAnyStipend`) | **different**: no test of that name. F1 was closed another way (Delta D1 I5: the on-chain `MIN_PRICE_READ_GAS_CAP` floor 150,000, `DELTA_D1.md` row 1, its tests in `p1a/ArgusV6QuoteRegistry.t.sol`) and the gas sweeps of I14 (`fullline/fork/BondLatchGasSweep.t.sol`) |
| a gas-limit sweep of a refresh-due swap | **covered** by I14's `test_fork_BondLatchGasSweep_urEurcBuy` / `_urEurcSell` (Delta D1) |
| v4 band denial | **closest existing**: `p1a/fork/ArgusV6PricingFork.t.sol::test_fork_R_QR_3_twoPoolsOutOfBandRefused`; the review gives no further definition. The denial itself is in §6 as an accepted risk to add to §15 |
| Arc's v4 protocol fee = 0 | **built by (ab)** (`test_fork_v4ProtocolFee`); the premise no longer holds: the fee is live on Arc (C9) |
| the permanent non-payee block (I3) | **built here**: `test/p2b/ArgusV6TakeoverDesk.t.sol::test_I3_nonPayeeCreatorOfRecordBlocksTakeover`. Defined by the review's D2: "A launcher who is no longer a payee can claim (even 0) every ~2.9 days and make every `desk.approve` revert `PayeeStillActive`, forever. No Safe action clears it (`recoverLeg` moves the payee, not the creator of record)." It is an **accepted** risk (DR-C-61, spec v2.29 §0.21 item 3), so the test documents it: seven windows blocked, `recoverLeg` leaves the creator of record, only the launcher stopping opens the window. No `src/` bug. Mutants I3A (creator-of-record claims stop counting) and I3B (a leg move always moves the creator of record) killed |
| end-to-end compromised-signer recovery (I4) | **built by (ab)** (`test_R_ID_3_compromisedServiceRecovery`) |
| cross-token and cross-chain `heartbeatBySig` | **built by (ab)** (`test_R_CR_7_heartbeatBySigCrossTokenAndCrossChain`) |
| the reserved-address sweep | **Built and closed (M, 2026-10-12: "BUILD it, tests only"; the B1008-9 sweep)**: `test/fullline/ArgusV6ReservedSweep.t.sol`, 3 tests on the full line (every contract real): the 29 classes of R-POR-8 / `isReserved` (21 line-wide: dEaD, the Portal, Permit2, the Universal Router, PoolManager, PositionManager, LineControl, QuoteRegistry, FeeRouter, the three factories, LaneExecutor, CreatorRegistry, TakeoverDesk, IdentityClaims, VestingVault, BasketFactory, the Zap, a registered price reader, a basket; another launch's token / hook / escrow / locker; this launch's four, predicted in flight) × every user-supplied address (WALLET payee, each SPLIT leg, the opening-buy recipient alone and as the dev-lock beneficiary, the snipe list; `requestPayoutChange` on the WALLET leg and each SPLIT leg, `recoverLeg`, `reassign` WALLET and each SPLIT leg; the TakeoverDesk applicant), each refused with its exact error, with a non-reserved control per entry point. Mutants RS1–RS7 (`tools/mutate/mutants/reserved-sweep-*.json`; D9 already covered the desk). ~~**still undefined**: the review lists the four words and nothing more; no other original or repo file defines it. Not built; **OPEN (M)**. Closest existing: `p1d/ArgusV6Portal.t.sol::test_R_POR_8_isReservedEveryClassAndInFlight` (every reserved class) and `test_R_ID_9_emergencySweep` |

## 3. The review's §5 items (ab)'s list does not carry

| Item | Status at this head |
|---|---|
| "No CI check has passed at any current head" (billing; OOM on 8 GB; the 16 GB runner variable); "Get one green hosted run per job before deploy" | Not buildable here (CI cannot run: billing, `AUDIT_CHANGELOG.md` B1008-1). Stays a pre-deploy gate |
| "The fork lane passes green with nothing run when `ARC_RPC_URL` is missing" | **Fixed before**: IA-R3 / IA3-004 (`.github/workflows/portal9.yml` header and the `fork` job's first step): it fails without the secret, except on a pull request from a fork (accepted, V-A-08) |
| "`check-reqs` counts any text mention, comments included" | **Closed (M, 2026-10-12: TIGHTEN)**: a requirement is cited only in a test function's name or the comment block immediately above it (no blank line between); `tools/check-reqs-tests/` (13 tests, in `make pytests`). `--strict` still PASS: 61 (R-ID, file) mentions stopped counting, none was a MUST row's only citation. ~~**Still true** (`tools/check-reqs` docstring), and since M's 2026-10-12 ruling the R-VV rows rely on comment-only citations (session log (aa)). Not changed; **OPEN (M)** whether to keep it |
| Uncited: R-ID-11, R-QR-4b, R-CTO-7, R-BSK-8, R-BSK-9 | R-BSK-9 is now cited; the other four are OFF-CHAIN MUSTs, excluded from `--strict` (v2.9 §12) (`tools/check-reqs --strict`, this window) |
| "`AUDIT_TEST_INDEX.md` cites only 5 of 115 R-IDs" | **Still true**: 5 distinct R-IDs in the index (`grep`, this window); coverage lives in the test names (`check-reqs`). Not changed |
| "The Portal's bytecode is a second build with the library linked" | Observation; B1008-10's `standard_json` writes the library entry (`test_item10_the_library_entry_takes_the_standard_json_form`) |
| "The size gate covers runtime only; PartsFactory has 1,008 bytes of margin" | Still runtime only (`tools/check-sizes`); PartsFactory 22,930, margin 1,070 under 24,000 (this window's sizes build) |

## 4. I8c

The review never writes "I8c". Its §3 table gives four rows sourced "I8": the vault rewrite (with I1: "Constructor check
`lockVault_.code.length != 0`. Low-level `call` (a missing contract is a deferral, not a revert). Saturating subtraction
for `locked`."), `wire` distinctness, the opening-buy cast, and `addDexFactory`. Delta D1 lettered three of them:
**I8a** = `wire` distinctness, **I8b** = the checked cast, **I8d** = the factory-kind correction (`DELTA_D1.md` rows
3–5). The only I8 content without a letter is the vault-rewrite guards, so **I8c is most likely those guards**: this
is a reading by elimination, not a definition.

Judged against the vault and E14: **moot if that reading holds.** The constructor has-code check was for the executor's
immutable `lockVault_`; that input is gone (E15: the vault is a stage-A CREATE2 singleton, its has-code checks removed;
E14: no on-chain identity check in `wire`, `CheckPortal9` pins its code hash, `sweeper` and limits, DEPLOY-16). The
low-level call and the saturating subtraction guarded the executor's lock path (`ArgusV6LaneExecutor.sol:380-389` at
`0105ca95`), deleted in `077f682`; `src/` at this head has no `lockVault`, `LOCK_VAULT_*`, `lockPending` or
`retryLock`. The one call into the vault, `ArgusV6LaunchMath.sol:466`, is inside the launch, and a failure reverts the
whole launch by design (R-VV-13), so nothing is deferred or stranded. ~~**Status: OPEN (M) only to confirm that I8c means
these guards**; on that confirmation it is moot.~~ **Status: MOOT (M confirmed the reading, 2026-10-12, final; DR-C-87).**

## 5. OPEN_GATES and the keeper findings

- `PORTAL9_OPEN_GATES_2026-10-09.md` was not found on the Mac Mini (`yoga-sources/README.md`). The G1–G11, P1, K2, S1
  texts stay as (ab) recorded them from M's summary, and S2–S4 and K3 stay "M to supply". Nothing corrected.
- One difference with the repo, from the review itself: (ab)'s G4 records "an I4 ruling of 2026-10-08 ('signers held
  separately, independent 2-of-3')". The review's D3 (I4) gives a **recommendation** ("Before launches unpause, Potato
  either splits the keys across independent services, or the monitor ships. Don't unpause with neither."), and its
  "M's call" column is empty. The review does not contain the ruling (G4's text came from M's summary; its source is the
  missing OPEN_GATES file or M). Recorded in `POTATO_HANDOFF.md` (0.5) row 6 and the register's DR-OPS-01 note.
- The keeper findings file is `yoga-sources/PORTAL9_AUDIT_FINDINGS.md` (the 2026-10-07 audit findings list: 6 High,
  23 Medium, ~39 Low; keeper #142 at `419eed02`; it defines KEEP-1…5, 30…37, 50…58, 70…77). The keeper window works
  its KEEP items; nothing here.
