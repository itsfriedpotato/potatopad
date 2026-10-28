# Portal 9 audit change log

**Purpose.** What changed in Portal 9 because of each audit, and where the proof is, for whoever audits Portal 9 next
(Potato, then the external auditor). One master table of every finding from the Portal 8 external audit and the Portal 9
internal audit (IA-1, IA-2, IA-3), then one dated entry per run, newest first. The tests behind each row are in
[`AUDIT_TEST_INDEX.md`](AUDIT_TEST_INDEX.md), checked against git by `tools/audit-log/check.py`.

**Sources.** Every status, number and commit below comes from a report, a findings file or git, and each row or entry
names it. Report names are short: `IA_R1` = `IA_R1_REPORT.md`, `IA_R2` = `IA_R2_REPORT.md`, `IA_R3` = `IA_R3_REPORT.md`
(written on `portal9/ia-fix-1`, `-2`, `-3`; all three on `portal9/ia-fixed` since IA-M), `MAP` = `AUDIT_REGRESSION_MAP.md`,
`§0.16` = spec v2.24 §0.16 (the triage; copy on `ia-fix-3`). Where nothing states a fact, the cell says **unverified**.

## Severity (IA_SCOPE §9.1, approved as written in §0.16)

Grade **impact** and **likelihood**, then take the cell.

- **Impact.** *Critical:* loss or theft of user, creator, holder, treasury or Safe funds, or a permanent freeze of them,
  or mainnet-irreversible breakage of a launch (the launch tx, its pool, its lanes) that no §7 power can repair.
  *Major:* a bounded or temporary loss or freeze; a §9.1 invariant (I-1…I-18) or a §6 MUST broken with economic effect;
  a privileged role able to do something §7 does not grant. *Minor:* a §6 MUST or SHOULD not met with no economic effect,
  griefing that costs the attacker as much as the victim, gas or liveness degradation within the §9.2 budgets.
  *None:* code quality, NatSpec, events, test gaps.
- **Likelihood.** *Likely:* any unprivileged account can trigger it at will, or it happens in normal use. *Possible:* a
  specific but reachable state (a market condition, a timing window, a token with an allowed behaviour, a blocklisting)
  or a single compromised non-Safe key (pauser, signer, keeper, payee). *Unlikely:* the Safe itself misusing a §7
  power, several conditions at once, or more than ~1e9 operations.

| Impact \ Likelihood | Likely | Possible | Unlikely |
|---|---|---|---|
| Critical | **Critical** | **High** | **Medium** |
| Major | **High** | **Medium** | **Low** |
| Minor | **Medium** | **Low** | **Low** |
| None | Info | Info | Info |

Spec gate (§9.3): no mainnet deploy with an open Critical or High; every Medium fixed or accepted in writing by M.
Gate G-IA (§0.16): holds until every Critical, High and Medium is fixed **and verified (IA-V)**. Portal 8 severities are
the Portal 8 audit's own, as the map gives them; they were not re-graded under §9.1.

## Status values

| Status | Meaning |
|---|---|
| **Open** | no fix, no acceptance |
| **Fixed** | fixed, and a review or regression map has verified it on the line (for Portal 8 rows: `MAP` verdict PROVEN) |
| **Fixed-pending-verify** | a fix is committed on a remediation branch; IA-V has not reviewed it |
| **Accepted (§15 ref)** | accepted in writing by M; the §15 entry is named (AR-n, or §15.n = its position in the v2.23 list, IA_SCOPE §8.1) |
| **Accepted (M ruling, no §15 entry)** | accepted in writing by M in a dated entry below; not a §15 item (used for post-G-IA deploy-tooling findings) |
| **Carried (to a named review)** | moved, with M's ruling, to a later named review |
| Not applicable / Off-chain | **Portal 8 rows only**, the map's own dispositions: the contract or path is gone in V6 (n/a), or the fix is docs, UI or ops, so no contract test exists (off-chain) |

## How to append

1. One dated entry per run, **at the top** of "Entries" (newest first): what ran; branch and head commit; findings
   opened and closed; the checks and their results, with numbers exactly as the run's report states them; open
   questions, with M's answers where given (never guessed; a run not yet reported is "pending").
2. In the **same commit**, update the master table (status, fix commits, test count) and
   [`AUDIT_TEST_INDEX.md`](AUDIT_TEST_INDEX.md) (one row per new test, with its home commit), and run
   `python3 tools/audit-log/check.py`. Details: [`tools/audit-log/README.md`](../../../tools/audit-log/README.md).
3. Keep source IDs. A duplicate is one row naming both IDs. A finding with no test says "no test" and gets a question.

## Master findings table

**Counts.** Portal 8: **55** rows (`MAP` §1: 52 open + 3 accepted whole; High 2, Medium 9, Low 31, Info 13; IDs the audit
folded into another are named in the absorbing row's title, `MAP` §4). Internal: **20** rows for **21** findings
(IA1-001 = IA3-001; IA-1 4, IA-2 9, IA-3 8; §0.16). Internal status today: **19 Fixed, 1 Fixed-pending-verify (IA3-008,
closed by the lane removal, 2026-10-10: `_lock` no longer exists; was Carried), 0 Open**
(Fixed = verified by [IA-V-C2](IA_V_C2_REPORT.md), recorded in the IA-V-C3 entry, 2026-10-06). IA-V (IA-V-A, IA-V-B,
2026-10-05) found two of them not fixed as claimed (IA2-003 through V-A-01, IA3-005 through V-A-02), fixed again in the
IA-F round. **IA-V and IA-F: 19 rows** (V-A-01 … V-A-10, N1 … N8, IA-F3-Q1): 1 High, 2 Medium, 1 Low, 15 Info; 15 Fixed
(N6 by the v2.25 spec text), 4 not fixed in code (below; V-A-05, V-A-08, N7 now have v2.25 §15 lines; N4 is a measurement). **Pre-handoff review (2026-10-06 (h)): 8 rows**, all Medium, all Fixed ([below](#pre-handoff)); no High.
**Measurement finding F1 (basket cap measurement, 2026-10-07): 1 row, Low** ([below](#f1)): it was open from
2026-10-07 (spec v2.28 §0.20 item 4, Q-28-1) but had no row here, so the "0 Open" above never counted it; graded and
added by Delta D1, now **Fixed-pending-verify** (I5). **Delta D1 (2026-10-09): 7 owner rulings** implemented
([below](#delta-d1)), all Fixed-pending-verify. **Tooling D1 (2026-10-10): 12 owner-ruled deploy-tooling items**
([below](#tooling-d1)), all Fixed-pending-verify; the treasury add-on check (part of DEPLOY-5..8) is Open. **Lane removal
(2026-10-10): 1 owner ruling** implemented ([below](#lane-removal)), Fixed-pending-verify; it closes IA3-008. **Vesting vault V0–V5 (2026-10-11 … 2026-10-12): 7 rows** (VV-0 … VV-5, VV-H), owner-ruled, all Fixed-pending-verify ([below](#vesting-vault)); with them DEPLOY-16, pending in Tooling D1, is built. **The 10-08 review's test / CI backlog (2026-10-12): 10 rows** (B1008-1 … B1008-11; items 3 and 4 share B1008-3), all Fixed-pending-verify, plus one part of B1008-9 Open for its definition (the reserved-address sweep; I3 built in (ac)) ([below](#backlog-1008)); reconciled with the original review in (ac) ([`RECONCILE_1008.md`](RECONCILE_1008.md)).

### Internal audit (IA-1, IA-2, IA-3 of `portal9/ia-base` `4f507edc`, 2026-10-04)

| ID | Source audit | Severity (§0.16) | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| IA1-001 = IA3-001 | IA-1 + IA-3 (found independently) | **Critical** (filed High by both; raised in §0.16) | Anyone can freeze a launch's LIQUIDITY lane and `crank(token)` by donating to its pool (`DeltaNotNegative`) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1) | `3ab152fe` hook refuses donations (0x28CC → 0x28EC); `85d7b452` locker resolves both signs; `77a1551f` invariant donate action; NatSpec `6b9b8c4c`; `portal9/ia-fix-1` | [12 tests](AUDIT_TEST_INDEX.md#ia1-001) | §0.16; R-LCK-1, R-EX-0, R-EX-2, R-EX-4, R-HOOK-12, I-12 |
| IA2-003 | IA-2 | **High** | A trader keeps most of its own fee's dividend slice by flash-borrowing launch tokens from the PoolManager during its swap (66% measured) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2; IA-R2b extends the rule to marked pools; IA-V-A: **not fixed**, bypass [V-A-01](#ia-v-and-ia-f), fixed again by IA-F2) | `a694a89a`; IA-R2b `e6de5c63` `portal9/ia-fix-2` | [12 tests](AUDIT_TEST_INDEX.md#ia2-003) | §0.16; R-HOOK-6, R-TOK-3, R-ESC-6, §4.2 |
| IA2-004 | IA-2 | **High** (rule as written; tiny per sell) | The Zap is an eligible dividend holder: a zap sell books the seller's dividend share to the Zap (I-14) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2) | `06641a48` `portal9/ia-fix-2` | [1 test](AUDIT_TEST_INDEX.md#ia2-004) | §0.16; I-14, R-BSK-5, R-TOK-4 |
| IA2-001 | IA-2 | **Medium** | `approvePayoutRequest` does not name the address it approves; the leg's key can swap the request under the Safe's signed transaction | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2) | `2888f347` `portal9/ia-fix-2` | [2 tests](AUDIT_TEST_INDEX.md#ia2-001) | §0.16; R-CR-3b, §7, I-6, §15.10 |
| IA2-002 | IA-2 | **Medium** | A one-shot `FeeRouter.setBasketFactory` value that does not answer `isBasket` freezes every `distribute`, permanently | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2 setter; IA_R3 checker) | setter `fd5113af` `portal9/ia-fix-2`; checker `2ef04d74` `portal9/ia-fix-3` | [2 tests](AUDIT_TEST_INDEX.md#ia2-002) | §0.16; R-FR-2, R-BSK-6, I-5, §7 |
| IA3-005 | IA-3 | **Medium** | The deploy gate and the checker never verify the Safe; a failing `getOwners` is swallowed (GOV-04's check, never built) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R3, IA-R3b, IA-R3c, IA-R3d; IA-V-A: **not fixed as "is a Safe"**, [V-A-02](#ia-v-and-ia-f), fixed again by IA-F3 and IA-F3b) | `67d260e3`; IA-R3b `167a1533`, `2f08c40d`, `7020861c`, runbook `dc629dd4`; IA-R3c `baf09b80`, runbook `90715851`; IA-R3d `c7989935`, `93a5301a`; `portal9/ia-fix-3` | [45 tests](AUDIT_TEST_INDEX.md#ia3-005) | §0.16; §7; MAP §3.6 (GOV-04) |
| IA1-002 | IA-1 | Low | A 3-pool route with two current-price pools prices launches at an in-transaction-movable price | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1) | `51222c8d` `portal9/ia-fix-1` | [1 test](AUDIT_TEST_INDEX.md#ia1-002) | §0.16; R-QR-3, R-QR-4, R-MCAP-2, I-15 |
| IA3-003 | IA-3 | Low | Bytecode and every CREATE2 address depend on remappings auto-detected from nested submodules | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R3; M signed off the `foundry.toml` change, §0.16) | `54a6a050` `portal9/ia-fix-3` | [1 script](AUDIT_TEST_INDEX.md#ia3-003) | §0.16; §10 step 5 (DEC-6) |
| IA3-002 | IA-3 | Info | A donation below an add's principal is booked into the LIQUIDITY lane and `LiquidityAdded` under-reports | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1) | `57854bbf` `portal9/ia-fix-1` | [3 tests](AUDIT_TEST_INDEX.md#ia3-002) | §0.16; R-EX-5, R-ESC-7, R-ESC-1 |
| IA1-003 | IA-1 | Info | `isReserved(token, address(0))` is true for any address that is not a launch | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1) | `4a20f80b` `portal9/ia-fix-1` | [2 tests](AUDIT_TEST_INDEX.md#ia1-003) | §0.16; R-POR-8 |
| IA1-004 | IA-1 | Info | TWAP readers round the USD price up (< 1 tick) when the quote is token1 | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1; NatSpec, as §0.16 decided) | `0ca05796`, `6b9b8c4c` (PriceMath) `portal9/ia-fix-1` | no test (NatSpec; question 3) | §0.16; R-QR-3 |
| IA3-007 | IA-3 | Info | Stale NatSpec: the crank constants say PROVISIONAL; the interface names `bucketLevelNow` | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R1, IA-R1b) | `277a66e0`, `6b9b8c4c` (Fees.sol) `portal9/ia-fix-1` | no test (comments; question 3) | §0.16; §6.14 |
| IA2-005 | IA-2 | Info | Per-leg flooring dust of every closed epoch is stranded in the escrow | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2; documented, as §0.16 decided) | `41fdb4ee` `portal9/ia-fix-2` | no test (NatSpec; question 3) | §0.16; R-ESC-4, R-ESC-5, I-3 |
| IA2-006 | IA-2 | Info | `heartbeatBySig` uses one nonce per payee across every token and leg | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2; documented, as §0.16 decided) | `41fdb4ee` `portal9/ia-fix-2` | no test (NatSpec; question 3) | §0.16; R-CR-7 |
| IA2-007 | IA-2 | Info | `CreatorClaimed.selfCalled` is true for a closed-epoch self-claim that is not activity | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2; field renamed `selfActive` in IA-R2b) | `41fdb4ee`; IA-R2b `a2e2d828` `portal9/ia-fix-2` | [2 tests](AUDIT_TEST_INDEX.md#ia2-007) | §0.16; R-CR-7, R-ESC-5 |
| IA2-008 | IA-2 | Info | No event on a no-op `distribute` / `withdraw` or on `markActive` | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2) | `41fdb4ee` `portal9/ia-fix-2` | [2 tests](AUDIT_TEST_INDEX.md#ia2-008) | §0.16; R-FR-4, R-CR-6 |
| IA2-009 | IA-2 | Info | `migrateIdentity` does not check the old identity | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R2) | `41fdb4ee` `portal9/ia-fix-2` | [1 test](AUDIT_TEST_INDEX.md#ia2-009) | §0.16; R-ID-8, §15.5 |
| IA3-004 | IA-3 | Info | The `fork` CI job is skipped, not failed, without `ARC_RPC_URL`, and a skipped job satisfies a required check | **Fixed** (1 of 3 paths hosted) ([IA-V-C2](IA_V_C2_REPORT.md): the three branch conditions verified locally; first GitHub run [37443409889](https://github.com/iRedFox/ArgusPad/actions/runs/37443409889) job `112202355894`, a same-repository PR with the secret empty, failed in 4 s with the IA3-004 error, as designed; the secret-set and fork-PR paths have not run on GitHub; was Fixed-pending-verify (IA_R3)) | `a7eebf74` `portal9/ia-fix-3` | no test (workflow; question 4) | §0.16; §9.2 |
| IA3-006 | IA-3 | Info | The checker does not re-derive the Portal or read its immutables, nor check the signer set, desk settings and some price-pool fields | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA_R3) | `2ef04d74` `portal9/ia-fix-3` | [2 tests](AUDIT_TEST_INDEX.md#ia3-006) | §0.16; R17 step 3d |
| IA3-008 | IA-3 | Info | `_lock` measures the deposit by balance difference and reverts if the vault's call raises the executor's balance | **Fixed-pending-verify** (closed by removal: the lock lane and `_lock` are deleted, [lane removal](#lane-removal); was ~~Carried (to the lock-vault review, G5; §0.16)~~) | lane removal, `portal9/lane-removal` | no test (the code path is gone; `test_LaneRemoval_noFunctionRoutesQuoteIntoALock` shows no lock surface remains) | §0.16; §0.21 item 10; R-LV-1, IA_SCOPE §8.2 |

### <a id="ia-v-and-ia-f"></a>IA-V verification (IA-V-A, IA-V-B, 2026-10-05) and the IA-F fix round

IA-V-A (`outputs/portal9-audit-log/IA_V_A.md`) verified W2 and W3, IA-V-B (`IA_V_B.md`) W1 and the cross-branch
interactions. Their new issues, graded under §9.1 by the verifier, plus IA-F3's question 1 (graded by M). Fixes on
`portal9/iaf-1` (IA-F1), `portal9/iaf-2` (IA-F2), `portal9/iaf-3` (IA-F3, IA-F3b), merged into `portal9/ia-fixed` by
IA-M2. **Not fixed in code (4):** V-A-05 (a §15 line for the post-verify bump), V-A-08 and N7 (recorded; no acceptance
with a §15 ref found), N4 (a measurement, not a defect). N6 is carried to the post-verify spec bump. V-A-06 is closed by
construction (deny-by-default), not by a change of its own. *(IA-V-C3, 2026-10-06: v2.25, `44069382`, wrote the §15
lines for V-A-03, V-A-05, V-A-08 and N7 and the R-LCK-1 text that closes N6; statuses below updated from IA-V-C2.)*

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| V-A-01 | IA-V-A | **High** (Major × Likely) | IA2-003's capture survives through the PositionManager: `take` to it, then a lone `SWEEP` to the trader (flag-1 sender, no inflow) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F2: deny-by-default, every excluded sender is an inflow source) | `668f2c5c`; tests `a9c2005b`, `a316f50c`; `portal9/iaf-2` | [5 tests + 1 renamed + the A3 fuzz](AUDIT_TEST_INDEX.md#va-01) | IA_V_A §2; §0.16 (deny-by-default: a §15 line, IA-F2) |
| V-A-02 | IA-V-A | **Medium** (Critical × Unlikely) | The deploy gate accepts a contract that is not a Safe (a listed singleton in slot 0 is enough) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F3: check 14 (the code's `ok[13]`), the Safe's own code is its version's SafeProxy runtime) | `d3bf50de` (red first `7d270cda`); runbook `1deb3c45`; `portal9/iaf-3` | [7 tests](AUDIT_TEST_INDEX.md#va-02) | IA_V_A §2; §7 |
| IA-F3-Q1 | IA-F3 question 1 (W3) | **Medium** (M's grade: V-A-02's cell) | A real SafeProxy can hide a module or owner through `setup`'s `(to, data)` delegatecall; no on-chain view shows it | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F3b: `safe_creation.py` verifies the creation transaction off chain; check 15 (the code's `ok[14]`), the nonce; IA-M2 Part A: the gate refuses a null `safeCreationTx`) | `418119e6`, `334352d8`, `f5022c21`, runbook `3932bce6`; IA-M2 `2ca3f6e6`; `portal9/iaf-3` | [9 tests](AUDIT_TEST_INDEX.md#iaf3-q1) + [36 Python](AUDIT_TEST_INDEX.md#ia-f3-q1-py) | IA_R3 IA-F3 Q1, IA-F3b; runbook §5.3 step 4 |
| V-A-03 | IA-V-A | Low (Minor × Possible) | The inflow re-checkpoint list is unbounded per transaction and anyone in the transaction can grow it | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F2: deduped per account per transaction; not capped, per M; the cost is a §15 line) | `668f2c5c` `portal9/iaf-2` | [2 tests](AUDIT_TEST_INDEX.md#va-03) | IA_V_A §2 |
| V-A-04 | IA-V-A | Info | The invariant runner's same-transaction model is unproven (no `inflowTotal() == 0` at each handler call) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1: A5 in the `action` modifier and both probes) | `1fcb66df` `portal9/iaf-1` | [1 invariant suite](AUDIT_TEST_INDEX.md#va-04) | IA_V_A §2 |
| V-A-05 | IA-V-A | Info | Unmarked pools and non-markable lenders lend without inflow | Not fixed in code (accepted behaviour): v2.25 §15 carries the "V-A-05" line (`44069382`); M's sign-off of the v2.25 §15 lines is not recorded in this log | none | no test | IA_V_A §2; IA_R2 IA-F2 "§15 lines" 1 |
| V-A-06 | IA-V-A | Info | The lock vault is an unreviewed potential hop | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: closed by construction under deny-by-default, IA-F2; G5 becomes informational) | `668f2c5c` `portal9/iaf-2` | no test (by construction) | IA_V_A §2; IA_R2 IA-F2 "§15 lines" 3 |
| V-A-07 | IA-V-A | Info | IA3-003's remapping guarantee can be undone by the environment | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F3: `tools/portal9-deploy` refuses any other resolved remapping set) | `6feb646c` `portal9/iaf-3` | [1 script](AUDIT_TEST_INDEX.md#va-07) | IA_V_A §2 |
| V-A-08 | IA-V-A | Info | IA3-004's fork-PR path is a green check with nothing run | Not fixed in code (accepted behaviour): workflow header (IA-F3) and v2.25 §15 "V-A-08" (`44069382`); M's sign-off of the v2.25 §15 lines is not recorded in this log | `a75643c9` `portal9/iaf-3` | no test (workflow comment) | IA_V_A §2; IA_R3 IA-F3 V-A-08 |
| V-A-09 | IA-V-A | Info | IA2-001's Safe procedure exists only in NatSpec | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F3: runbook §5.4) | `1deb3c45` `portal9/iaf-3` | no test (runbook) | IA_V_A §2 |
| V-A-10 | IA-V-A | Info | Index and change-log drift | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-M2: this entry, the index rows; `make ci` runs `audit-index --strict`) | IA-M2 `portal9/ia-fixed` | `make audit-index` | IA_V_A §2 |
| N1 | IA-V-B | Info | `DonationProbe` counts every non-`Donated()` revert as a refusal, so I-12's `accepted() == 0` could be vacuous | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1) | `1fcb66df` `portal9/iaf-1` | [1 invariant](AUDIT_TEST_INDEX.md#n1) | IA_V_B New issues |
| N2 | IA-V-B | Info | Layer 2 (credits) has no fuzz or invariant coverage, `q0 = false` untested, R-ESC-1 not asserted across a credit | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1: CreditProbe, three IAVB tests) | `1fcb66df` `portal9/iaf-1` | [4 tests](AUDIT_TEST_INDEX.md#n2) | IA_V_B New issues |
| N3 | IA-V-B | Info | W1's suites never ran with W2's transient ledger, none isolated; the crank gas is a warm one-transaction figure | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1: `IAR1Gas` isolated; M: the isolated column is the record) | `0f213a61` `portal9/iaf-1` | [1 test](AUDIT_TEST_INDEX.md#n3) | IA_V_B New issues |
| N4 | IA-V-B | Info (pending measurement) | Estimated merged typical launch gas ≈ 11.92M against the 12M budget | Measured: IA-M, IA-F1, IA-F2, IA-M2 (see the IA-M2 entry; M's ruling: 12M target, 12.5M / 15M hard) | none (measurement) | the gas tests (IA-M2 entry) | IA_V_B New issues |
| N5 | IA-V-B | Info | Stale text (`IArgusV6TaxHook.sol:93` PROVISIONAL; `MockPositionManager` comment, `_settle`, `_decrease`) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1; p4a / p4c 45 / 45) | `1fcb66df` `portal9/iaf-1` | no test (NatSpec, test mock) | IA_V_B New issues |
| N6 | IA-V-B | Info | Spec R-LCK-1's body says no decrease of liquidity; the bytecode now carries `DECREASE_LIQUIDITY(0)` + `TAKE_PAIR` | **Fixed** (documentation: v2.25 R-LCK-1 and §15 "N6", `44069382`; [IA-V-C2](IA_V_C2_REPORT.md); was Carried to the post-verify spec bump, IA-R1 Q4) | none | no test (spec text) | IA_V_B New issues |
| N7 | IA-V-B | Info | `address(0)` is accepted on a snipe list after IA1-003 (inert: never `tx.origin`) | Not fixed in code (accepted behaviour): v2.25 §15 "N7" (`44069382`); M's sign-off of the v2.25 §15 lines is not recorded in this log | none | no test | IA_V_B New issues; IA_R1 IA-F1 item 8 |
| N8 | IA-V-B | Info | No mutant changes the poke's literal `uint256(0)` (the add-only property) | **Fixed** ([IA-V-C2](IA_V_C2_REPORT.md); was Fixed-pending-verify: IA-F1: mutant K9, killed by unit tests) | `1fcb66df` `portal9/iaf-1` | [K9's killers](AUDIT_TEST_INDEX.md#n8) | IA_V_B New issues |

### <a id="pre-handoff"></a>Pre-handoff review of the deploy and verification tooling (2026-10-06 (h))

Fresh adversarial reviewers, three rounds, over everything Potato runs against Arc mainnet
([`PRE_HANDOFF_DELTA_2026-10-06.md`](PRE_HANDOFF_DELTA_2026-10-06.md)). Severity by the reviewers, in mainnet terms. **No
High.** 8 Medium, all fixed in `428a9dfb`; the Lows fixed or logged are listed in that report §3. No contract change.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| PH-1 | Pre-handoff review | **Medium** | `tools/portal9-deploy` gated remappings only: a `FOUNDRY_*` compiler override (via-IR, runs, EVM version, CBOR hash, solc, out dir) or a global foundry.toml changes the deployed build while predict, stage A, check and `etherscan --verify` all agree | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §10 step 5, R-POR-12, DEC-6 |
| PH-2 | Pre-handoff review | **Medium** | The runbook's `git diff --quiet "$AUDIT" -- foundry.toml` is cwd-relative and exits 0 from the repo root; nothing bound the tool to `$AUDIT` | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §10 step 5; scripts report §5.3 |
| PH-3 | Pre-handoff review | **Medium** | `Portal9DeployBase._addr` decodes a malformed config address (41 / 39 hex digits, a string, a number) to a wrong non-null address; no gate catches it for the no-code addresses (pauser, team / buyback wallets, universalRouter, usdc, keeper, canaryTrader) | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §10 steps 1–2, R-FR-3 |
| PH-4 | Pre-handoff review | **Medium** | `preflight.py` passes (exit 0) when an input key is deleted rather than nulled; every live Safe check and the creation check are skipped | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | runbook §1–§2 |
| PH-5 | Pre-handoff review | **Medium** | `measure.py --no-head --write` (the runbook's re-measure) writes `headCheck: null`, which the preflight refuses | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | runbook §1 row 15 |
| PH-6 | Pre-handoff review | **Medium** | The hot ARGUS dev wallet (`buybackWallet`) is never refused as a Safe owner (preflight, gate, checker), though runbook §1 row 2 said it was | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §7, R-FR-3 |
| PH-7 | Pre-handoff review | **Medium** | The canonical Safe factories, singletons, handlers and proxy code hashes are taken from the config being checked: a hand-added factory admits a non-canonical Safe through preflight, safe-creation and the gate | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §10 step 1, IA-F3 |
| N1 (PH round 2) | Pre-handoff review | **Medium** | git config (`diff.ignoreSubmodules`, `submodule.<p>.ignore`, `GIT_CONFIG_*`) or `GIT_DIR` silences PH-2's binding for an edited `lib/` source; round 3: assume-unchanged / skip-worktree bits and nested submodules too | **Fixed** | 428a9dfb; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#ph) | §10 step 5 |

### <a id="pre-handoff-i"></a>Pre-handoff Lows and the (i) review (2026-10-06 (i))

The cheap Lows of [`PRE_HANDOFF_DELTA_2026-10-06.md`](PRE_HANDOFF_DELTA_2026-10-06.md) §3 that touch a mainnet path,
fixed in tools only (no `src/`, `script/`, `foundry.toml` or `lib/` change), then three rounds of fresh review of those
fixes (2, 2, 1 reviewers). Severity by the reviewers. **No High on a mainnet path**; the one High was the CI guard.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| PH-L11 / L13 | Pre-handoff Lows | Low | Infrastructure addresses not pinned to Arc's known values; no EIP-55 check | **Fixed** | e2bd300d; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#phi) | header "Chain", §3, §10 |
| PH-L8, L12, L14 (part), L15 (part), L17, L20 | Pre-handoff Lows | Low | RPC cache key, tool RPC gate, keeper/canaryTrader = deployer, headCheck / head, asserts, loopback short forms | **Fixed** | e2bd300d; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#phi) | runbook §1 |
| I-R1-H | (i) review round 1 | High (CI only) | `make ci`'s session-log guard walked `--first-parent`: on GitHub's PR merge ref it never visited the PR's own commits | **Fixed** (content pin) | 6b67010f | scratch-clone proof, 9 cases (session log) | — |
| I-R1-M1 | (i) review round 1 | **Medium** | A v4 cross-check pool's `v4Key` (what forge builds the pool from) was not pinned, only `poolId` | **Fixed** | 6b67010f | [tests](AUDIT_TEST_INDEX.md#phi) | R-QR-3 |
| I-R1-M2 | (i) review round 1 | **Medium** | `zapPoolWhitelist`, basket constituent addresses and DEX `kindId` (all sent on chain by the Safe bundles) not pinned | **Fixed** | 6b67010f | [tests](AUDIT_TEST_INDEX.md#phi) | R-BSK-5, §10 |
| I-R2-M1 | (i) review round 2 | **Medium** | `bundle` took every `to` (and the BasketFactory the Safe approves) from the predicted file, re-derived only by the checker after bundle 1 | **Fixed** (bundle re-derives the predictions; forge-proven) | 0978d753 | [tests](AUDIT_TEST_INDEX.md#phi) | §10 steps 5-6 |
| I-R2-M2 | (i) review round 2 | **Medium** (process) | The session-log guard told a branch with its own root-log entries to restore the file, which deletes history | **Fixed** (move, then restore, then commit) | 0978d753 | — | — |

### <a id="j"></a>M's (j) rulings and the (j) review (2026-10-06 (j))

M's rulings 1–4 on the (i) questions, implemented in `script/` and the tools (no `src/`, `foundry.toml` or `lib/`
change), then two rounds of fresh review of the script change (2, 2 reviewers) and two targeted verifications.
Severity by the reviewers. **No High.**

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| J-R1 | M's ruling 1 | (ruling) | The forge gate read the Arc infrastructure from the config and compared it to nothing (pre-handoff Low 11, forge half) | **Fixed**: `Portal9ArcConstants.sol` generated from `arc_constants.py`; `_requireArcPins` | 50f0ccbe; `codex/argus-portal9-integration` | [tests](AUDIT_TEST_INDEX.md#j) | header "Chain", §3, §10 |
| J-R2 / R3 / R4 | M's rulings 2–4 | (ruling) | teamWallet may be the Safe; `measuredAtBlock` ≤ 170,000 blocks old live; the cold identity signer is no role key, hot key or Safe owner | **Done** | 50f0ccbe | [tests](AUDIT_TEST_INDEX.md#j) | runbook §1 rows 7, 9, 15 |
| J-R1-M1 | (j) review round 1 | **Medium** | Both predictions and `Portal9SafeBundle` ran only `_requireNonNull`, not the pins | **Fixed** | 77e8f3b3 | [tests](AUDIT_TEST_INDEX.md#j) | §10 |
| J-R1-M2 | (j) review round 1 | **Medium** | `quotes.USDC.address` (admitted by the bundle) not pinned in forge | **Fixed** | 77e8f3b3 | [tests](AUDIT_TEST_INDEX.md#j) | §3 |
| J-R2-M | (j) review round 2 | **Medium** | The bundle sent measured values (quotes, pools, v4 keys, venues, DEX factories, baskets, Zap whitelist) only Python checked; a direct `forge script` run or a config edited after the check reached the chain | **Fixed**: `_requireMeasuredPins` (generated tables) | f39d6f95 | [tests](AUDIT_TEST_INDEX.md#j) | R-QR-3/4, R-LC-3, R-BSK-5 |
| J-R2-M-a | (j) review round 2 | **Medium** (test) | Two IA3 tests set `PORTAL9_CONFIG` (process-wide) in parallel: flaky, and could fake mutant kills | **Fixed** (one function) | f39d6f95 | — | — |
| J-R2V-M | round-2 verification | **Medium** | `setWallets` took the wallets from the config with the predicted line unchecked in forge | **Fixed**: `_requireLineIsPredicted` | dd6e3509 | [tests](AUDIT_TEST_INDEX.md#j) | R-FR-3 |
| J-R2-SC | (j) review round 2 | **Medium** (pre-existing) | Forge requires `safeCreationTx` non-zero but never verifies it; only `safe_creation.py` does | **Accepted (M ruling, no §15 entry)** (M, 2026-10-07): logged, not fixed; covered by the tool-first rule, `DEPLOY_RUNBOOK.md` top and §3; entry (k) | — | — | §10 step 1 |

### <a id="f1"></a>Measurement finding F1 (basket cap measurement, 2026-10-07)

Found by `reports/BASKET_CAP_MEASUREMENT_2026-10-07.md` ("Found along the way", F1; spec v2.28 §0.20 item 4, Q-28-1;
runbook interim rule "the Safe keeps `priceReadGasCap` ≥ 150,000", register DR-C-53). **Graded in Delta D1 (§9.1):**
impact *Minor* (a bond-path call reverts out of gas and loses that call's refresh progress, a liveness degradation;
I-16 holds, the swap never reverts; no funds), likelihood *Unlikely* (the Safe must have set the cap to the old
120,000 floor, and the route must be griefed) → **Low**. M has not confirmed the grade.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| F1 | Basket cap measurement 2026-10-07 | **Low** (graded in Delta D1) | At `priceReadGasCap` = 120,000 (the Safe-settable floor) a griefed read leaves too little gas for `_refreshBond`'s write: `bondPriceUsd` reverts and loses the call's progress (bands up to 315,000 stipend at N = 3; none at 150,000 or 500,000) | **Fixed-pending-verify** (Delta D1 I5: the floor is now 150,000, where the measurement found no revert; the report's alternative, reserving the write in the `_read` guard, was not done) | `b35efce1` `portal9/delta-decided` | [1 test](AUDIT_TEST_INDEX.md#delta-d1) | R-QR-3, R-QR-7, v2.28 §0.20 item 4, Q-28-1 |

### <a id="delta-d1"></a>Delta D1 (2026-10-09): seven owner-ruled contract changes

M's rulings of 2026-10-08 and the 2026-10-09 follow-ups (I8d option E; I11 by the current payout mode; I8b test
note), on `portal9/delta-decided` from `0105ca95`. One commit per item. Detail, the I14 measurement and the
follow-ups: [`DELTA_D1.md`](../DELTA_D1.md). Paths relative to `contracts-portal9/`, lines at `f5a8913a`.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| I5 | M's ruling 2026-10-08 | (ruling) | `MIN_PRICE_READ_GAS_CAP` 120,000 → 150,000; the setter refuses below it (`src/ArgusV6QuoteRegistry.sol:37-40`, `:375-378`) | **Fixed-pending-verify** | `b35efce1` `portal9/delta-decided` | [3 tests](AUDIT_TEST_INDEX.md#delta-d1) | R-QR-3; F1 |
| I14 | M's ruling 2026-10-08 | (ruling) | `BOND_READ_RESERVE` 60,000 → 186,000: measured tail after a real bond read 154,884 (EURC sell through the Universal Router, Arc fork) + 20% (`src/ArgusV6TaxHook.sol:97-101`) | **Fixed-pending-verify** | `7c1b5a3c` | [4 fork tests](AUDIT_TEST_INDEX.md#delta-d1) | I-16, R-MCAP-7, R-HOOK-7 |
| C10 | M's ruling 2026-10-12 (re-measure and bump) | (ruling) | `BOND_READ_RESERVE` 186,000 → **187,000**: the tail moves with the deployed addresses (since `37fa8810`'s metadata change 155,214, so 186,000 was 19.83% above it); re-measured over 24 CREATE2 layouts × both token orderings: 154,884 as currency0, 155,214 as currency1, identical in every layout; 155,214 × 1.2 = 186,257 → 187,000. Runtime sizes unchanged; artifacts changed: TaxHook, HookFactory. Latch threshold ~525,000 (buy and sell); site headroom 787,000. **Value superseded by R2-C-2 (204,000, 2026-10-13)**; the layout measurement re-run there, unchanged | **Fixed-pending-verify** | `3339d39f` (src), `7cfea54b`, `29514cd0` (tests) | [12 fork tests](AUDIT_TEST_INDEX.md#c10); `tailCost` passes again | R-MCAP-7, I-16 |
| I8a | M's ruling 2026-10-08 | (ruling) | `Portal.wire`'s ten addresses must be pairwise distinct: `DuplicateWiredAddress(addr)` (`src/ArgusV6Portal.sol:222-242`) | **Fixed-pending-verify** | `a4348c84` | [1 test](AUDIT_TEST_INDEX.md#delta-d1) | R-POR-11 |
| I8b | M's ruling 2026-10-08 | (ruling) | The opening buy's `-int256(amountIn)` → `-SafeCast.toInt256(amountIn)`; before D1, `openingBuyQuote = 2^256 − 10^21` on plain `launch` became an exact-output buy with a false `OpeningBuy.quoteIn` (`src/ArgusV6Portal.sol:648-651`) | **Fixed-pending-verify** | `c47c17b7` | [2 tests](AUDIT_TEST_INDEX.md#delta-d1) | R-POR-5 |
| I8d | M's rulings 2026-10-08 / -09 (option E) | (ruling) | `LineControl.correctDexFactoryKind`: Safe-only, an added factory, a different kind, once per factory; `DexFactoryKindCorrected(factory, old, new)` (`src/ArgusV6LineControl.sol:85-99`) | **Fixed-pending-verify** | `e0bfeecb` | [2 tests](AUDIT_TEST_INDEX.md#delta-d1) | R-LC-3, R-TOK-5 |
| I9 | M's ruling 2026-10-08 (contract half) | (ruling) | `LineControl` starts with launches paused (`LaunchesPausedSet(false, true, deployer)` in the constructor, `src/ArgusV6LineControl.sol:31-39`); deploy scripts untouched (follow-ups in `DELTA_D1.md`) | **Fixed-pending-verify** | `2903b1d8` | [2 tests](AUDIT_TEST_INDEX.md#delta-d1) | R-LC-1, I-13 |
| I11 | M's rulings 2026-10-08 / -09 | (ruling) | `applyForTakeover` reverts `IdentityLaunchNotTakeoverEligible` when the launch's current payout mode is IDENTITY (`src/ArgusV6TakeoverDesk.sol:160-166`) | **Fixed-pending-verify** | `f5a8913a` | [1 test](AUDIT_TEST_INDEX.md#delta-d1) | R-CTO-3, R-CR-5 |

**Not in this delta (blocked on the lock vault):** I1 vault guards, I8c, lock terms.

### <a id="tooling-d1"></a>Tooling D1 (2026-10-10): owner-ruled deploy-tooling changes

M's rulings of 2026-10-07/08 and the 2026-10-10 answers, on `portal9/deploy-tooling-d1` from `6d54308`. Deploy scripts
and tools only: no `src/` change, nothing on the lock vault, no prediction or rehearsal fixture regenerated. One commit
per item. Detail, bundle changes, open items and test runs: [`TOOLING_D1.md`](../TOOLING_D1.md).

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| PRICE-1 | M's ruling 2026-10-08 | (ruling) | EURC and ARGUS TWAP-only (band 0) (**run A12, 2026-10-25: EURC on two TWAP pools, band 25, DR-C-108; ARGUS TWAP-only**); v4 spot pools removed from ROUTES, configs and ArcK (`pricePools` 9 → 7); runbook: never a v4 route next to two TWAPs | **Fixed-pending-verify** | `adcd894` `portal9/deploy-tooling-d1` | `test_arc_constants.py` `test_price1_*` | R-QR-3 / R-QR-4 |
| I9 (tooling) | M's ruling 2026-10-08 | (ruling) | Bundle `pause()` kept (idempotent); stage-B message; eventscan classifies `DexFactoryKindCorrected`, constructor `launchesPaused` = true (`--dry-run` passes again) | **Fixed-pending-verify** | `5546429` | `test_eventscan.py` | R-LC-1 |
| I2 | M's ruling 2026-10-07 | (ruling) | All seven quotes admitted at deploy (XAUM, GBPA) (**run A12, 2026-10-25: six; WETH admitted later, DR-C-107**); checker expects 7 (**the config's count since run A12**); the $10k / trade-count admission gate removed | **Fixed-pending-verify** | `434e12d` | `test_i2_*`; `ArgusV6DeployConfig.t.sol` `test_deployConfig_allSevenAdmitted` | R-QR-1 |
| I5 / DEPLOY-17 | M's ruling 2026-10-08 | (ruling) | Preflight and `_requireMeasuredPins` refuse `priceReadGasCap` < 150,000 and any pool not a TWAP with window ≥ 600 s | **Fixed-pending-verify** | `0304971` | `test_i5_*`; `ToolingD1GateFork` `test_I5_*` | R-QR-3 |
| I9a | M's ruling 2026-10-08 | (ruling) | Official RPCs only (ARC_RPC_URL, `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`); 429 retries the same endpoint | **Fixed-pending-verify** | `e265e02` | `test_rpc.py` `OfficialOnly`; preflight / driver / eventscan I9a tests | — |
| I9c | M's ruling 2026-10-08 | (ruling) | Stage B re-runnable: each one-shot skipped when it holds this config's value, refused otherwise | **Fixed-pending-verify** | `a029de8` | `ToolingD1GateFork` `test_I9c_*`; `test_I9c_portal_storage_layout` | R-POR-11 |
| DEPLOY-1..4 | M's rulings 2026-10-08/10 | (ruling) | `verify_batch.py`: decodes every argument, refuses calls to the Safe, gas fields ≠ 0, anchor mismatch, owners/threshold ≠ config (null: refuse); anchor sheet out of band | **Fixed-pending-verify** | `029fcd6` | `test_verify_batch.py` (11) | §10 step 4 |
| I9b | M's ruling 2026-10-08 | (ruling) | `_requireReady` refuses `block.number − measuredAtBlock` > 170,000 | **Fixed-pending-verify** | `d602772` | `ToolingD1GateFork` `test_I9b_*` | (j) ruling 3 |
| I6 | M's rulings 2026-10-08/10 | (ruling) | The forge gate verifies the Safe's creation (receipt + logs): canonical factory, `ProxyCreation(safe)`, setup.to zero or the canonical SafeToL2Setup | **Fixed-pending-verify** | `d418484` | `ToolingD1GateFork` `test_I6_*` (3) | IA-F3b |
| DEPLOY-5..8 | M's rulings 2026-10-08/10 | (ruling) | Treasury Safe `0x1D79…767f` refused as team or buyback (preflight + gate); add-on field null (check pending Potato); runbook rules | **Fixed-pending-verify** (add-on: **Open**) | `f489e1a` | `TreasuryD58`; `test_DEPLOY5_8_*` | R-FR-3 |
| DEPLOY-9 | M's ruling 2026-10-08 | (ruling) | No keyed RPC URL committed (search: none in scope); scan logs and report print hosts only; guard test | **Fixed-pending-verify** | `af82179` | `test_rpc.py` `NoKeysCommitted` | — |
| DEPLOY-10..15 | M's rulings 2026-10-08 | (ruling) | Explicit gas limits; canary min-out (quote − 1%); no CANARY_* / `_standIns` in production; `tools/portal9-broadcast` (HW wallet / keystore only, keeper stopped in 12.7); approved config hash | **Fixed-pending-verify** | `fb2f551` | `ToolingD1GateFork` `test_DEPLOY10/11/12/15_*`; `test_portal9_broadcast.py` (7) | §10 |

**Pending:** ~~DEPLOY-16 and the other vault-dependent pins~~ (built in V5: [vesting vault](#vesting-vault), row VV-5), prediction / rehearsal-fixture / anchor-sheet regeneration,
~~`ArgusV6DeployScripts.t.sol` and `IA3DeployChecks.t.sol` on a larger machine (both updated, not run)~~ (run in V5: 8 / 8 and 59 / 59, `V5.md` §7).

### <a id="lane-removal"></a>Lane removal (2026-10-10)

M's ruling of 2026-10-10: **no buyback-and-lock in Portal 9**; burn, LP (LIQUIDITY) and holder / creator distributions
stay. Built on `portal9/lane-removal` from `8002ff1` to the design's §A / §F.1 (lane part only). Detail, bytes, tests
and what is pending: [`LANE_REMOVAL.md`](../LANE_REMOVAL.md). The vesting vault is the next window.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| LR-1 | M's ruling 2026-10-10 | (ruling) | `Lane.LOCK` deleted (last member: no index shift); `alloc` `uint16[4]`; the executor's BUY group burn-only (every token bought straight to `0x…dEaD`); `_lock`, `retryLock`, `lockPending`, `LOCK_VAULT_GAS` / `_RESERVE`, `InsufficientGasForVault`, `Locked`, `LockDeferred`, the executor's `lockVault` and the Portal's executor-vault wiring check deleted; `bucketState` a 4-tuple; the Portal's tenth slot and the token's `vault` kept for the vesting vault | **Fixed-pending-verify** | `077f682` (contracts), `db8905e` (scripts, tools) `portal9/lane-removal`; `6163ef3` (tests) | [4 tests](AUDIT_TEST_INDEX.md#lane-removal) | §0.21 item 10; R-EX-0, R-EX-5, R-POR-2, R-ESC-1; IA3-008 |

### <a id="vesting-vault"></a>Vesting vault V0–V5 (2026-10-11 … 2026-10-12)

M's rulings on the vault (spec v2.30 §0.22: the 2026-10-10 design decisions, G1, E1–E20 with E10 overridden and E12 amended), built on `portal9/vesting-vault` from `57a308e`. Detail: `docs/portal9/SESSION_LOG.md` (x), (y), (z) and [`V5.md`](../V5.md); tests: [`AUDIT_TEST_INDEX.md` §15](AUDIT_TEST_INDEX.md#vesting-vault). Not pushed; the regeneration window (predictions, `.anvil` bundles, anchor sheet, rehearsal) has not run.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| VV-0 | M's ruling E1 ((x), 2026-10-11) | (ruling) | Portal size pass, zero behavior change: `checkWiring`, `validatePayout`, `emitLaunched` into `ArgusV6LaunchMath` (DELEGATECALL); Portal 22,646 → 20,592; launch gas +6,104 typical, +30,256 / +30,264 worst | **Fixed-pending-verify** | `4181b9fc` `portal9/vesting-vault` | the p1d, integration and full-line groups ((x)); no new test | R-POR-12, R-POR-11 |
| VV-1 | M's rulings (2026-10-10 design decisions; E2–E9, E11, E13, E20 in (x)) | (ruling) | `ArgusV6VestingVault` + `IArgusV6VestingVault`: per-lock vesting (types (a) / (b)), measured delta, fixed beneficiary, permissionless release, `releaseMany`, Safe-only surplus sweep with the re-read, `nonReentrant`; 5,460 bytes | **Fixed-pending-verify** | `6d553f48` | [38 tests](AUDIT_TEST_INDEX.md#vv-1) (unit 32, fuzz 4, invariants V-1…V-4 2) | §6.13 R-VV-1…R-VV-11 |
| VV-2 | M's rulings E10 (overridden: partial), E12 (amended), E18 ((x)) | (ruling) | The partial dev lock: `DevLock`, `BadDevLock`, `DevLockWithoutBuy`, `ArgusV6LaunchMath.devLock` (locked = floor(out × lockBps / 10,000), the rest liquid), `OpeningBuy` unchanged; `lockVault` → `vestingVault`; selectors `launch` 0x5c093a86, `launchWithPermit` 0x4ec8cc7f; Portal 21,234 | **Fixed-pending-verify** | `81ff8416` | [8 tests](AUDIT_TEST_INDEX.md#vv-2) (p1d 7 incl. R-POR-13, fork 1) | §5 steps 3, 12; R-VV-13; R-POR-2, R-POR-13 |
| VV-3 | (x) | (test / record) | The real vault in the integration and full-line fixtures; a V3 dev-lock invariant file (folded into the full line in (y)); two test pins after the size pass | **Fixed-pending-verify** | `3757dcb3`, `62700e58` | the integration and full-line groups ((x)); the VV invariants: row VV-H | R-VV-12 |
| VV-H | (y) test hardening | (test / record) | The fee-constant guard proven by six plants (no change); the full-line fixture split (handler 55,121 bytes; test 313,194, was 357,122); the dev lock in the full campaign (L0 50%, L4 100%) with the three VV invariants | **Fixed-pending-verify** | `05299dc1` | [3 invariants + 2 handler actions](AUDIT_TEST_INDEX.md#vv-h) | §9.1 VV, R-VV-12 |
| VV-4 | (y) V4 mutants | (test / record) | Mutant lists `vault.json` (58: 57 killed, 1 equivalent, VV6) and `devlock.json` (16: 16 killed; "17" until audit round 2's stale-doc fix, (ag): the file has 16, as (ad) ran); 8 survivors of the first vault pass killed by new or stronger tests; X35 / X36 (lane removal) killed | **Fixed-pending-verify** | `e7427079` | [3 tests](AUDIT_TEST_INDEX.md#vv-4); `mutation/vesting-vault/RESULTS.md` | §9.2 |
| VV-5 | M's ruling E15 (final; recorded in (aa)), E14 ((x)); Tooling D1 DEPLOY-16 | (ruling) | The vault in stage A by CREATE2 with the Safe, `N_LINE` 17, wiring slot 7, the `lockVault` input removed (stale key refused), `CheckPortal9._checkVault` (DEPLOY-16), eventscan's vault events, the EURC dev-lock canary, the stale I2 canary literals; IA3DeployChecks' 16 failures fixed (setUp); mutant lists into `tools/mutate`; the I-13 exact-reason probes and the CI scope | **Fixed-pending-verify** | `a08bab1e`, `1a066244`, `650198fd`, `b10654bc`, `163fabf4`, `51f1b445`, `7845fc74` | [DEPLOY-16 1, VV-5 16, I-13 probes 4](AUDIT_TEST_INDEX.md#vv-5) | §10 steps 3, 6; R-POR-11; §9.1 I-13 |

### <a id="backlog-1008"></a>The 10-08 implementation review's test / CI backlog (2026-10-12)

The test and CI items of the 10-08 implementation review, worked on `portal9/vesting-vault` from `76d0ef5d`. **The
review itself is not in the repo** (M's Yoga originals did not reach `docs/portal9/inbox/`): the item list is M's
summary in the 2026-10-12 prompt. Detail: `docs/portal9/SESSION_LOG.md` entry (ab); tests:
[`AUDIT_TEST_INDEX.md` §16](AUDIT_TEST_INDEX.md#backlog-1008). Tests and tooling only: no `src/` change. Not pushed.

| ID | Source audit | Severity | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| B1008-1 | 10-08 review item 1 | (test / CI) | `make ci` gates on `check-reqs --strict` (was `--report`); the workflow's gate step runs it | **Fixed-pending-verify** (CI cannot run: billing) | `c2add53a` `portal9/vesting-vault` | `make reqs-strict` PASS locally (119 / 119) | §12 |
| B1008-2 | item 2 | (test) | Zap actions in the full-line campaign (`zapBuy`, `zapSell` on the basket launch L2 through a Safe-whitelisted fixed-rate v3-style pool), so I-14's "the zap holds nothing" is exercised; a dust sell's R-HOOK-11 `InvalidAmount` is the one accepted refusal (exact data) | **Fixed-pending-verify** | `10bd48ee` | [2 handler actions + I-14](AUDIT_TEST_INDEX.md#b1008-2); mutant ZF1 killed | §9.1 I-14, R-BSK-5 |
| B1008-3 | items 3, 4 | (test) | Fairness (Q-B2) and the EXEC-01 pump-and-hold PoC at BUY:LIQUIDITY 60:40, 70:30, 90:10 (1%/1%). **(ac), from the original review** ("only as 'LIQUIDITY ran at least once'"): every fairness run (21) now checks `cap_g = CAP × share_g` per crank, the per-group charge bound and the starting split; (ab)'s version passed mutant FS1 (shares ignored) | **Fixed-pending-verify** | `10bd48ee`, `e2e957f6` | [24 fork tests](AUDIT_TEST_INDEX.md#b1008-3); mutants FS1, FS2 killed | R-EX-2, §6.14 |
| B1008-5 | item 5 | (test) | The gate-off JIT runs assert the recorded shape (cranks ran; a profit within 3,000 blocks; first profit after 1,200 blocks except at 1%/10%) | **Fixed-pending-verify** | `10bd48ee` | [4 fork tests](AUDIT_TEST_INDEX.md#b1008-5) | R-HOOK-12 |
| B1008-6 | item 6 | (tooling) | The Portal 8 crank replay exits 1 when the `--sim` skip ceiling FAILs (was always 0); its tests join `make pytests` | **Fixed-pending-verify** | `c2add53a` | [6 python tests](AUDIT_TEST_INDEX.md#b1008-6); py-mutant RX1 killed | §6.14 (Q-B3, Q-C3) |
| B1008-7 | item 7 | (test) | I-12 with two cranks in every block (fuzz) | **Fixed-pending-verify** | `7a89ecc2` | [1 fuzz](AUDIT_TEST_INDEX.md#b1008-7); mutant X37 killed | §9.1 I-12, R-EX-2 |
| B1008-8 | item 8 | (test) | A Permit2 nonce the signer cancelled is refused (`InvalidNonce`); the used-nonce case over new params was already covered. **(ac), from the original review:** the assertion it names ("the nonce is spent", satisfied by `TokenSaltUsed` first) now reads Permit2's `nonceBitmap` | **Fixed-pending-verify** | `7a89ecc2`, `e2e957f6` | [2 tests](AUDIT_TEST_INDEX.md#b1008-8) | R-POR-13 |
| B1008-9 | item 9 | (test) | The I4 compromised-signer recovery (option A: two keys in one service), cross-token / cross-chain `heartbeatBySig`, and the v4 protocol fee on a Portal 9 pool (0 at the pinned block; measured with a fee set). **(ac):** "I3 non-payee block" built from the original review's D2 (an accepted risk, DR-C-61; the test documents it). **Not built:** "reserved-address sweep" (the original lists it without a definition) | **Fixed-pending-verify** (built parts); **Open** (reserved-address sweep: definition, M) | `7a89ecc2`, `db5d7f09`, `e2e957f6` | [4 tests](AUDIT_TEST_INDEX.md#b1008-9); mutants IC1, IC2, CR1, I3A, I3B killed | R-ID-3, R-CR-7, §15 "Uniswap v4 protocol fee" |
| B1008-10 | item 10 | (tooling) | `make stdjson` runs `tools/portal9-deploy etherscan --verify` (was an `ls` of build-info); `standard_json` / `cmd_etherscan` unit-tested; the final inputs are NOT generated (audited commit, regeneration window) | **Fixed-pending-verify** | `c2add53a` | [6 python tests](AUDIT_TEST_INDEX.md#b1008-10); py-mutants ST1, ST2 killed | DEC-6, §10 step 5 |
| B1008-11 | item 11 | (tooling) | `pymutate` J8 (now `arc_constants.py`), J20, F1 re-anchored: `--check` valid (4 lists, 130 mutants); each KILLED alone. `pymutate` itself still cannot run (its deploy-config baseline is red: the 3 stale verify_batch tests) | **Fixed-pending-verify** | `c2add53a` | the deploy-config suite | §9.2 |
| B1008-9 sweep | item 9 ("reserved-address sweep"); M's ruling 2026-10-12: build it, tests only | (test) | The reserved-address sweep: R-POR-8's 29 classes × every entry point taking a user-supplied address (launch payee, SPLIT legs, opening-buy recipient / dev-lock beneficiary, snipe list; registry request / recover / reassign targets; the TakeoverDesk applicant), each refused with its exact error | **Closed** (tests only) | `5643d847` | [3 tests](AUDIT_TEST_INDEX.md); mutants RS1–RS7 killed | R-POR-8, R-CR-3, R-CR-3b, R-ID-7, R-CTO-3 |
| B1008-CR | review: "`check-reqs` counts any text mention"; M's ruling 2026-10-12: tighten | (tooling) | A requirement is cited only in a test function's name or the comment block directly above it; 61 stray (R-ID, file) mentions stopped counting, none a MUST row's only one; `--strict` PASS | **Closed** | `5643d847` | [13 python tests](AUDIT_TEST_INDEX.md) | §12 |
| RG-1 | the V5 local rehearsal (2026-10-12) | (tooling) | The forge gate's Safe-creation receipt decode assumed `blockHash` is the first sorted key; anvil 1.7.1 (Prague) adds `blobGasPrice`, so stage A refused in the rehearsal. It now skips up to two leading EIP-4844 keys, still failing closed (`script/Portal9DeployBase.sol` `_receiptHead`) | **Fixed-pending-verify** | `e53a1f68` | [1 test](AUDIT_TEST_INDEX.md); the rehearsal | Tooling D1 I6 |
| RG-2 | `ToolingD1GateFork` I6 flake ((x)–(ac)) | (tooling) | `rpc.mainnet.arc.io` sometimes answers an existing receipt with HTTP 200 and `"result": null`; the gate read it once and refused ("could not be read"). Bounded re-read (5) while the answer is not a receipt; the first receipt is decoded as before; an unknown transaction still refuses | **Fixed-pending-verify** | `906d0f8b` | 10 consecutive green runs of the file | Tooling D1 I6 |
| R2-T-1 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | **Medium** | Anyone could fail the go-live event scan with a 1-wei lock in the permissionless vault | **Fixed-pending-verify** | `d1722963` | [5 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13); R2E1 | §10 step 6; R-VV-2 |
| R2-T-2 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | **Medium** | Anyone holding 1 raw unit of the EURC canary token could make `CanaryPortal9Status` revert forever | **Fixed-pending-verify** | `3bd6362a` | [9 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13); CD1–CD12 | §10 step 6; R-VV-2 |
| R2-T-3 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | Stage B wired slot 7 and the one-shots from a predicted file nothing re-derived | **Fixed-pending-verify** | `45b8eae6` (`prewire`, CheckPortal9PreWire, stage B's vault guard, broadcast gating) | [4 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13); the (ag) rehearsal | §10 steps 2–3; DEPLOY-16 |
| R2-T-4 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | `rpc.is_loopback` let `127.*` DNS names through the official-endpoint allowlist | **Fixed-pending-verify** | `15297222` | [1 test](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | Tooling D1 I9a |
| R2-T-5 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | A failed forge step printed the keyed `ARC_RPC_URL` | **Fixed-pending-verify** | `45b8eae6` | [3 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | DEPLOY-9 |
| R2-T-6 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | The DEPLOY-15 approval is an unauthenticated hash file; the broadcaster was outside `AUDITED_PATHS` | **Fixed-pending-verify** (the binding); **Accepted (M ruling, no §15 entry)** (the approval stays procedural: M, 2026-10-13, decision 1; DR-D-34) | `45b8eae6` | [2 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | DEPLOY-15; PH-2 |
| R2-T-7 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | `verify_batch` bound no target or value, passed offline, and its MultiSend override was unpinned | **Fixed-pending-verify** | `15297222` | [5 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | DEPLOY-1..4 |
| R2-T-8 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | `_standIns` plus an RPC that says `anvil/` skipped DEPLOY-15 | **Fixed-pending-verify** | `45b8eae6` | [6 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13); the (ag) rehearsal | DEPLOY-12, DEPLOY-15 |
| R2-T-9 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | The scan trusted a lagging or short endpoint and never checked the canary lock's `firstUnlock` | **Fixed-pending-verify** | `d1722963` | [8 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13); R2E2–R2E8, R2E10 | §10 step 6 |
| R2-T-10 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Info | Tooling notes and stale docs | **Fixed-pending-verify** (the scan's non-list answer, the stale docs); **Accepted (M ruling, no §15 entry)** (the other notes; DR-D-37) | `d1722963`; docs (ag) | [1 test](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | — |
| R2-C-1 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | `releaseMany` is all-or-nothing against planted locks | **Accepted (M ruling, no §15 entry)** (M, 2026-10-13, decision 3; DR-C-91; spec R-VV-6 note) | — (no `src/` change) | [1 invariant](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) (the accepted behaviour) | R-VV-2, R-VV-6 |
| R2-C-2 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | The I-16 reserve (187,000) was measured for single-hop routes only | **Fixed-pending-verify** (M, 2026-10-13, option A: `BOND_READ_RESERVE` 204,000; I-16 covers single- and two-hop routes, 3+ hops accepted, spec §15; DR-C-94). Was: Open, STOPPED in (ag) (two-hop worst 169,752 covered by 10.2%) | `b41aa913` (src), `7aad7604` (tests), `47d9c98a` (mutants), `7735dfd6` (local artifacts), `80ea5128` (rehearsal) | [5 tests](AUDIT_TEST_INDEX.md#20-r2-c-2-the-bond-read-reserve-204000-over-two-hop-routes-2026-10-13) | I-16; R-MCAP-7 |
| R2-C-3 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Low | `releasedTotal` never asserted after a partial release; the invariant suite ran plain tokens only | **Fixed-pending-verify** | `1b8ae73f` | [2 tests](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) | R-VV-6, R-VV-11 |
| R2-C-4 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Info | Locks naming a creator can be forged; the per-beneficiary index can be spammed | **Accepted (M ruling, no §15 entry)** (DR-C-92) | — | — | R-VV-9; E13 |
| R2-C-5 | audit round 2 [round2](round2/CONTRACTS_TOOLING_FINDINGS.md) | Info | `correctDexFactoryKind`'s premise holds for single-shape factories only | **Accepted (M ruling, no §15 entry)** (DR-C-93; the NatSpec is `src/`, unchanged) | — | — | I8d |
| RA-C-1 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | **Medium** | The Zap's sell has a tail after the bond read longer than the 204,000 reserve | **Accepted (M ruling, §15 entry)** (M, 2026-10-13, final: option D; DR-C-95): 204,000 stays; UR one and two hops guaranteed by ≥ 20%; three or more hops and every Zap sell accepted (§15 "The Zap's swaps"); the site sends every Zap call with ≥ 2,300,000 gas, UR routes ≤ 2 hops; Zap buys (198,995) covered without the 20% margin (2026-10-14). Was: Open, STOPPED in (ai) (ruling 1 computed 1,010,000 > 350,000) | `8de7c67a` (the measurement, a patch) | measure-only patch `round2/RA-C-1_first_party_tail_measurement.patch` (not in the tree) | I-16; §15 |
| RA-T-1 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Low | A relaying loopback proxy passes the rehearsal guard's block-hash tie | **Accepted (M ruling, no §15 entry)** (ruling 2; DR-D-38): the NatSpec, the refusal and the docs say the tie proves the same chain only | `618640bb` (docs, NatSpec) | [1 test](AUDIT_TEST_INDEX.md#19-audit-round-2-contracts-and-tooling-findings-2026-10-13) (the rule's message, RehearsalGuard) | DEPLOY-12, DEPLOY-15 |
| RA-T-2 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Low | `verify_batch` bound targets and values, not arguments | **Fixed-pending-verify** (DR-D-39) | `618640bb` | [7 tests](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); RA1–RA12, RC1–RC20, RF1–RF4; the (ai) rehearsal | DEPLOY-1..4 |
| RA-T-3 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Low | Loopback endpoints accepted on production paths | **Fixed-pending-verify** (DR-D-40) | `618640bb` | [7 tests](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); RL1–RL6, RE1 | Tooling D1 I9a |
| RA-T-4 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Low | The two-hop regression's margin had 248 gas of slack at one layout | **Closed (M, 2026-10-14; DR-C-95)** by RA-C-1's measurement: the two-hop route needs 160,038 by the direct method, 27% margin at 204,000. Was: Open with RA-C-1 | `8de7c67a` (the measurement) | measure-only patch `round2/RA-C-1_first_party_tail_measurement.patch` | I-16 |
| RA-T-5 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Low | Guard parts with no test and no mutant | **Fixed-pending-verify** (DR-D-40) | `618640bb` | [11 tests](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); SB1, WM1, PR1–PR3, RF1–RF4, DL1–DL3, OL1, RM1, FZ1, RT1–RT3, RE2, RG1, RG2 | — |
| RA-T-6 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | `scrub` missed bracketed IPv6 URLs | **Fixed-pending-verify** (DR-D-40) | `618640bb` | [1 test](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); RU1 | DEPLOY-9 |
| RA-T-7 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | `_otherLocksOf` walks every lock of the Safe | **Accepted (M ruling, no §15 entry)** (ruling 3; DR-D-41) | — | — | — |
| RA-T-8 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | The eventscan cross-check's coverage can shrink under rate limits | **Accepted (M ruling, no §15 entry)** (ruling 3; DR-D-41; runbook step 10 reads `crossChecked` / `chunks`) | docs | — | §10 step 6 |
| RA-T-9 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | The eventscan was outside `AUDITED_PATHS` | **Fixed-pending-verify** (DR-D-40) | `618640bb` | [2 tests](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); RP1 | PH-2 |
| RA-T-10 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | The broadcaster's output decode could close the pipe on a running forge | **Fixed-pending-verify** (DR-D-40) | `618640bb` | [1 test](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); RD1 | DEPLOY-10..15 |
| RA-T-11 | re-audit [re-audit](round2/REAUDIT_CONTRACTS_TOOLING.md) | Info | The pre-wire check pinned Safe nonce 0 | **Fixed-pending-verify** (DR-D-40; stage B itself still expects 0, IA-F3b) | `618640bb` | [3 tests](AUDIT_TEST_INDEX.md#21-re-audit-of-round-2s-fixes-contracts-and-tooling-2026-10-13); PR4, RN1–RN4 | IA-F3b |

### Portal 8 external audit (2026-09-27), as dispositioned on V6

Status and verdict from `MAP` §2 (R15a, updated R15b, R16a, R16b). "Fix commit": V6 was written to its requirements, so
the map records no fix commit for most rows (question 6); the commits given are the ones the reports name.

| ID | Source audit | Severity (Portal 8) | Title | Status | Fix commit(s) + branch | Regression tests | Spec ref |
|---|---|---|---|---|---|---|---|
| HOOK-01 | Portal 8 ext. 2026-09-27 | High | 1% base fee stacks on every leg (2–11%) | Fixed. Map verdict: PROVEN [MAP §2.1] | — (V6 built to the requirement; the map records no fix commit) | [5 tests](AUDIT_TEST_INDEX.md#hook-01) | R-HOOK-2, R-HOOK-2b |
| GOV-02 | Portal 8 ext. 2026-09-27 | High | One hot key attests identities (absorbs CREATOR-04, NEW-V3-01) | Accepted (§15.6, unbounded identity risk). Map verdict: PROVEN (single-key property) [MAP §2.1] | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#gov-02) | R-ID-3, §15, O1 |
| HOOK-02 | Portal 8 ext. 2026-09-27 | Medium | Fee take spends the PoolManager float (absorbs the PORTAL-03 revert) | Fixed. Map verdict: PROVEN (explicit test added R15b) [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit); tests added `c49889c3` portal9/p5-fixes (R15B commit 3) | [5 tests](AUDIT_TEST_INDEX.md#hook-02) | R-HOOK-3, R-POR-6 |
| PORTAL-01 | Portal 8 ext. 2026-09-27 | Medium | Fee-free opening buy | Fixed. Map verdict: PROVEN [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [3 tests](AUDIT_TEST_INDEX.md#portal-01) | R-HOOK-4, R-POR-7 |
| PORTAL-03 | Portal 8 ext. 2026-09-27 | Medium | Mandatory opening buy (`minSeedPpm` floor) | Fixed. Map verdict: PROVEN [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#portal-03) | R-POR-6 |
| ESCROW-01 | Portal 8 ext. 2026-09-27 | Medium | Reclassified dividend strands coverage (absorbs live-state 2.1) | Fixed. Map verdict: PROVEN (mock hook [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [5 tests](AUDIT_TEST_INDEX.md#escrow-01) | R-ESC-1, R-TOK-3 |
| ESCROW-02 | Portal 8 ext. 2026-09-27 | Medium | Payout ≠ quote never works (absorbs EXEC-04) | Not applicable (P8-only value). Map verdict: n/a (supporting test) [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#escrow-02) | §4.1; R-POR-2, R-ESC-8 |
| EXEC-01 | Portal 8 ext. 2026-09-27 | Medium | Executor reference is the inherited price | Fixed (redesigned). Map verdict: PROVEN (full line, R16a) [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [21 tests](AUDIT_TEST_INDEX.md#exec-01) | R-EX-0…5, R-HOOK-8, R-HOOK-12, R-LCK-2 |
| CREATOR-01 | Portal 8 ext. 2026-09-27 | Medium | Takeover not as designed (absorbs GOV-03); Safe authority accepted in part as AR-4 | Fixed (redesigned); accepted in part (AR-4). Map verdict: PROVEN [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [8 tests](AUDIT_TEST_INDEX.md#creator-01) | §6.9, §6.11; R-CTO-*, R-CR-4 |
| HOOK-03 | Portal 8 ext. 2026-09-27 | Medium | Blocklisted escrow/treasury bricks trading | Accepted (AR-5) for payouts; trading brick Fixed. Map verdict: PROVEN [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#hook-03) | R-HOOK-3, R-ESC-4, R-FR-2 |
| PORTAL-13 | Portal 8 ext. 2026-09-27 | Medium | Opening buy size uncapped | Accepted (AR-3). Map verdict: PROVEN (accepted behaviour pinned) [MAP §2.2] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#portal-13) | R-POR-5 |
| HOOK-04 | Portal 8 ext. 2026-09-27 | Low | Snipe-listed origin buys surcharge-free | Accepted (AR-2). Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#hook-04) | R-HOOK-4 |
| HOOK-05 | Portal 8 ext. 2026-09-27 | Low | Listed contract wallets never match | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | no test (off-chain) | §8 |
| HOOK-06 | Portal 8 ext. 2026-09-27 | Low | Bond latch on a price touch | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#hook-06) | R-HOOK-7, R-POR-5 |
| HOOK-07 | Portal 8 ext. 2026-09-27 | Low | Fee event overstates escrow income | Fixed. Map verdict: PROVEN (R15b, §3.1) [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit); tests added `c49889c3` portal9/p5-fixes (R15B commit 3) | [3 tests](AUDIT_TEST_INDEX.md#hook-07) | R-HOOK-9 (`FeeBooked`) |
| HOOK-08 | Portal 8 ext. 2026-09-27 | Low | No surcharge view | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#hook-08) | R-HOOK-10 |
| HOOK-09 | Portal 8 ext. 2026-09-27 | Low | Integrator traps (price limit, dust sell, exact-out in window) | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#hook-09) | R-HOOK-11, §8 |
| HOOK-13 | Portal 8 ext. 2026-09-27 | Low | Hookless side pools trade untaxed | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#hook-13) | §8.1, R-TOK-5 |
| PORTAL-02 | Portal 8 ext. 2026-09-27 | Low | KOTH latch below start (absorbs HOOK-10) | Not applicable (P8-only value). Map verdict: n/a [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-02) | R-HOOK-7 |
| PORTAL-04 | Portal 8 ext. 2026-09-27 | Low | Payout to a line contract accepted | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-04) | R-POR-8 |
| PORTAL-05 | Portal 8 ext. 2026-09-27 | Low | Factories permissionless (look-alike parts) | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#portal-05) | §6.6, R-FAC-1 |
| PORTAL-06 | Portal 8 ext. 2026-09-27 | Low | Events missing fields | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-06) | R-POR-9 |
| PORTAL-10 | Portal 8 ext. 2026-09-27 | Low | Name and symbol unchecked | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-10) | R-POR-3 |
| ESCROW-03 | Portal 8 ext. 2026-09-27 | Low | Plain-transfer income; tokens at the token address earn unclaimable dividends | Fixed. Map verdict: PROVEN (R15b) [MAP §2.3] | `bdceca1e` portal9/p5-fixes (fix; R15B commit 2) | [5 tests](AUDIT_TEST_INDEX.md#escrow-03) | R-ESC-9, R-TOK-1, R-TOK-4, R-TOK-5 |
| ESCROW-06 | Portal 8 ext. 2026-09-27 | Low | Conversion spends flooring slack | Not applicable (P8-only value). Map verdict: n/a [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | no test (n/a) | §4.1 |
| EXEC-02 | Portal 8 ext. 2026-09-27 | Low | Full-range sizing leaves residue | Fixed (redesigned). Map verdict: PROVEN (full line, R16a) [MAP §2.3]. Touched by IA-1: the position can be stopped from growing, IA1-001 (IA1_FINDINGS regression check) | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#exec-02) | R-LCK-2, R-EX-4 |
| EXEC-05 | Portal 8 ext. 2026-09-27 | Low | A 200-tick move reverts the crank | Fixed (redesigned). Map verdict: PROVEN (full line, R16a) [MAP §2.3]. Touched by IA-3: IA3-001 is a new revert path (IA3_FINDINGS regression check) | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#exec-05) | R-EX-2 |
| CREATOR-02 | Portal 8 ext. 2026-09-27 | Low | Narrow proof of life | Fixed (redesigned). Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#creator-02) | R-CR-1b, R-CR-7, R-CTO-4, R-CTO-7 |
| CREATOR-03 | Portal 8 ext. 2026-09-27 | Low | Identity holder cannot rotate or split | Fixed (redesigned). Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#creator-03) | R-CR-1 |
| CREATOR-05 | Portal 8 ext. 2026-09-27 | Low | Stale attestation replay | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#creator-05) | R-ID-3 |
| CREATOR-06 | Portal 8 ext. 2026-09-27 | Low | No accept step; narrow reserved check | Fixed (redesigned). Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#creator-06) | §6.11; R-CTO-3, R-CR-4 |
| CREATOR-07 | Portal 8 ext. 2026-09-27 | Low | Cancel event names the escrow | Fixed. Map verdict: PROVEN [MAP §2.3]. Touched by IA-2: `markActive` has no event, IA2-008 (IA2_FINDINGS §5) | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#creator-07) | R-CR-6 |
| CREATOR-08 | Portal 8 ext. 2026-09-27 | Low | Split recipients barely checked | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [3 tests](AUDIT_TEST_INDEX.md#creator-08) | R-CR-1 |
| CREATOR-09 | Portal 8 ext. 2026-09-27 | Low | Initiated takeover never expires | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#creator-09) | R-CTO-2, -4, -5 |
| CREATOR-10 | Portal 8 ext. 2026-09-27 | Low | Stale proposal survives | Fixed (redesigned). Map verdict: PROVEN [MAP §2.3]. Touched by IA-2: see IA2-001 (IA2_FINDINGS §5) | — (V6 built to the requirement; the map records no fix commit) | [3 tests](AUDIT_TEST_INDEX.md#creator-10) | R-CR-3b |
| CREATOR-11 | Portal 8 ext. 2026-09-27 | Low | Variant provider spelling binds a different vault | Fixed. Map verdict: PROVEN (optional: add a literal `"Github"` case) [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#creator-11) | R-ID-1 |
| GOV-01 | Portal 8 ext. 2026-09-27 | Low | Registry write re-prices an in-flight launch | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [4 tests](AUDIT_TEST_INDEX.md#gov-01) | R-POR-4, R-POR-5 |
| GOV-04 | Portal 8 ext. 2026-09-27 | Low | Admission module reach / Safe modules | **Fixed-pending-verify** with IA3-005 (M, AL-1 Q7, recorded IA-M); was Off-chain (P8-only value). Map verdict: off-chain (recommended deploy check §3.6) [MAP §2.3]. Touched by IA-3: not implemented, IA3-005 (IA3_FINDINGS regression check) | IA3-005's gate: `67d260e3`, `167a1533`, `2f08c40d`, `7020861c`, `baf09b80`, `c7989935` portal9/ia-fix-3 (IA_R3_REPORT) | no V6 contract test (off-chain); IA3-005 gate tests: [index](AUDIT_TEST_INDEX.md#ia3-005) | §7, §10 step 1 |
| GOV-05 | Portal 8 ext. 2026-09-27 | Low | Converter accepts a non-canonical oracle pool | Not applicable (P8-only value). Map verdict: n/a [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | no test (n/a) | §4.1 |
| GOV-06 | Portal 8 ext. 2026-09-27 | Low | Dead registry config (keep, tier, keeper) | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#gov-06) | R-QR-5 |
| GOV-07 | Portal 8 ext. 2026-09-27 | Low | Docs | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | no test (off-chain) | R-QR-5, §11 |
| GOV-08 | Portal 8 ext. 2026-09-27 | Low | Open factories (look-alikes from genuine factories) | Fixed. Map verdict: PROVEN [MAP §2.3] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#gov-08) | §6.6, R-FAC-1 |
| HOOK-11 | Portal 8 ext. 2026-09-27 | Info | Underflow and lifetime cap reachable under adjustable fees | Fixed; clamp edge Accepted (§15.22). Map verdict: PROVEN (R15b, §3.3) [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit); tests `c49889c3` (R15B) and clamp bound `0b5302e5` portal9/p5-diff (R16B) | [4 tests](AUDIT_TEST_INDEX.md#hook-11) | R-HOOK-3, R-HOOK-6 |
| HOOK-12 | Portal 8 ext. 2026-09-27 | Info | Block-opening tick NatSpec | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | no test (off-chain) | §8 |
| PORTAL-07 | Portal 8 ext. 2026-09-27 | Info | Template length differs from NatSpec | Off-chain (P8-only value). Map verdict: off-chain [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | no test (off-chain) | §8 |
| PORTAL-08 | Portal 8 ext. 2026-09-27 | Info | `alloc[2] = 1` reverts late (`SharesNotWired`) | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#portal-08) | R-POR-3 |
| PORTAL-09 | Portal 8 ext. 2026-09-27 | Info | Bad tax surfaces as `HookMismatch` | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-09) | R-POR-3 |
| PORTAL-11 | Portal 8 ext. 2026-09-27 | Info | Salt reuse burns all gas | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#portal-11) | R-POR-3, R-FAC-2 |
| PORTAL-12 | Portal 8 ext. 2026-09-27 | Info | Bytecode margins | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#portal-12) | R-POR-12 |
| ESCROW-04 | Portal 8 ext. 2026-09-27 | Info | Executor never cross-checked | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#escrow-04) | R-POR-11 |
| ESCROW-05 | Portal 8 ext. 2026-09-27 | Info | Lifetime dividend cap reverts | Fixed. Map verdict: PROVEN [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#escrow-05) | R-HOOK-6 |
| EXEC-03 | Portal 8 ext. 2026-09-27 | Info | Executors trust any escrow | Fixed. Map verdict: PROVEN (full line, R16a) [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | [2 tests](AUDIT_TEST_INDEX.md#exec-03) | R-EX-1 |
| EXEC-06 | Portal 8 ext. 2026-09-27 | Info | Executor parameters fixed at deploy | Not applicable (P8-only value). Map verdict: n/a [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | no test (n/a) | E1d |
| EXEC-07 | Portal 8 ext. 2026-09-27 | Info | Converter | Not applicable (P8-only value). Map verdict: n/a [MAP §2.4] | — (V6 built to the requirement; the map records no fix commit) | no test (n/a) | §4.1 |
| GOV-09 | Portal 8 ext. 2026-09-27 | Info | Decimals guard; hot deployer | Fixed. Map verdict: PROVEN [MAP §2.4]. Touched by IA-3: hot-deployer check holds only partly, IA3-005 (IA3_FINDINGS regression check) | — (V6 built to the requirement; the map records no fix commit) | [1 test](AUDIT_TEST_INDEX.md#gov-09) | §5 step 1, §7 |

## Entries

### 2026-10-28 (am-16) — the P9 audit final changes, run A20: Archery v3 declined, `0x7F83` into LineControl's DEX factories after the unpause (AF-330…AF-337)

Source: M's run-A20 brief and decisions (2026-10-28); rows AF-330…AF-337 (§4.23) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md).
Branch `portal9/audit-final-1`, from `8ffe5bf9` (run A19); not pushed. **No audited path changed** (`git diff 11030c23
HEAD` over `contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`, `tools/portal9-deploy`,
`tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan` is empty): `$AUDIT` stays `11030c23`, no tag
made or moved. No RPC; no broadcast. Commits: `579600d7` (1), `db97392c` (2), and this records commit (3).
- **Archery v3 declined (AF-330; DR-C-111):** M's reasons (EOA owner and fee roles, no source or audit, a 659 s oracle
  under the $10,000 target, unknown LPs) and the four conditions to revisit; runbook §6.7; AF-322, AF-324 CLOSED.
- **`0x7F83` into `dexFactories` (AF-331, AF-332; DR-C-112):** `addDexFactory` is Safe-only and add-only (one kind
  correction); `CL_TICKSPACING` is 2; `markPool` is permissionless with no time bound, so the minutes after the unpause
  do not block marking. Runbook step 12.11a (by hand in the Safe UI, nonce 13, `nonce()` 14), its six-point signer
  checklist, the keeper's entry; report §5.3 step 11a; AF-305, AF-326 DONE.
- **Found (AF-333…AF-335):** the event scan reads 12.11a as `EXTRA dexFactories`; `claimDividendsFor` can push an
  unmarked pool's dividends into the pool; the keeper's production `dexFactories` are written nowhere.

### 2026-10-28 (am-15) — the P9 audit final changes, run A19: keeper run B15 recorded, M's concentration rule, Archery v3 read-only, the DEX-factory question (AF-299…AF-329)

Source: M's run-A19 brief (2026-10-27); rows AF-299…AF-328 (§4.22) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md).
Branch `portal9/audit-final-1`, from `11030c23` (run A18, the tag `portal9-audit-2026-10-28`); not pushed. **No audited
path changed** (`git diff 11030c23 HEAD` over `contracts-portal9/foundry.toml`, `src`, `script`, `lib`, `remappings.txt`,
`tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan` is empty): `$AUDIT`
stays `11030c23`, no tag made or moved. RPC: the official host through `rpc.py`'s serial client, read-only; no broadcast.
Commits: `b8a043b8` (1), `c9163583` (2), `443a480a` (3), `1445ec0c` (4), and this records commit (5).
- **Keeper run B15 (`ec677d77`; AF-299…AF-313):** `0x7F83` in the monitor (never a candidate before §6.7's approval),
  `p9:deeper-pool-unapproved`, a drained primary critical and `p9:bond-refresh-failed`, the guard's keep floor; AF-253,
  AF-273, AF-290 DONE, AF-274 CLOSED, AF-264 updated; nine found-not-fixed rows; runbook §6.4, §6.5, §6.7.
- **M's concentration rule (AF-314, AF-315; DR-C-110):** (a) 7 days, (b) harmonic minimum >= 0.25x the floor, (c) no
  position above 80%, for every post-deploy route change; the columns stay advisory, no tool change; the tool's
  thresholds and README follow at the next audited change.
- **Archery v3 (AF-316…AF-325):** a Velodrome Slipstream v1 fork owned by one EOA, no published source or audit; read
  exactly by the deployed Aero Lite reader (the Uniswap v3 reader reverts), so approvable as `AERO_LITE_TWAP` with no
  `src/` change; its WETH and cirBTC pools pass M's rule, its EURC pool fails; a candidate second pool for WETH behind
  Aero's `0xad5e…`; adding it is a later audited run and M's decision.
- **B15's DEX-factory question (AF-326):** `LineControl.dexFactories` feeds only `markPool`; listing `0x7F83` is
  recommended (at deploy by an audited run, or after by a new verified batch kind).

### 2026-10-28 (am-14) — the P9 audit final changes, run A18: keeper run B14, Aero's full-launch CL factory as a post-deploy price venue, the official host's limits, the hand-off tag `portal9-audit-2026-10-28` (AF-269…AF-298)

Source: M's run-A18 brief (2026-10-27); rows AF-269…AF-298 (§4.21) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md).
Branch `portal9/audit-final-1`, from `f74f4dea` (run A17); not pushed; **the hand-off tag `portal9-audit-2026-10-28` made on its tip
(annotated, local, not pushed)**; no earlier tag moved. **The deploy did not change:** `git diff f74f4dea HEAD --
docs/portal9/deploy` is empty but the runbook (both configs, the predicted file, bundles 1–2, the canary batches, the
manifest, both anchor sheets), `-- contracts-portal9/src` empty; both rehearsals at the pin gave run A17's figures (the
canary launches' clock-dependent gas aside). **Audited paths changed** (`script/` (`postDeployVenues()` only),
`tools/deploy-config`, tests): the new tag is the new `$AUDIT`. RPC: the official host, every RPC user serial, the forks
at 25 CU/s; no broadcast. Commits: `10e4e628` (1), `93db7ba0` (2), `6da78ca7` (3), `5b63564d` (4), `78e31916` (5),
`481d4925` (6), `8483451b` (7), `2c75dd44` (8), and this records commit (9).
- **Keeper run B14 (AF-269…AF-283):** the guard's automatic venue, the census-only P8 holder mode, AF-238 decided (H23
  required before `KEEPER_SEND=1`); AF-264 against the keeper's real rule (EURC and ARGUS v4-only choices, XAUM none).
- **`0x7F83` as a POST-DEPLOY venue (AF-284…AF-290):** pinned per kind in `KNOWN_VENUES`, refused at deploy everywhere,
  enumerated and marked by `measure.py`; `venues.py` and `verify_batch.py`'s venue kinds (24 mutants killed); runbook
  §6.7; the fork test at 28,173,121 (4 / 4); the bytecode check (every executable byte of `CLPool`, its library and the
  factory equal to the published source); runbook §6.5's four planned changes; the keeper's monitor-file entry.
- **The concentration rule (AF-286):** built and shown; at the pin EURC's and XAUM's deploy routes fail rule (b) at M's
  literal threshold, so it does not gate `eligible` until M rules on the defaults.
- **The official host's limits (AF-291):** `rpc.py` serial by default; a head re-measure on the official host took
  18,002 requests in 5 h 2 min with no retry.
- **Checks (AF-293):** build 345 ok, `make test` 694 / 694, `make test-fork` 208 / 208, pytests 402 / 64 / 6 / 18 / 12,
  audit-index 0 misses, mutate-check 461, pymutate 296, `make ci` passes.

### 2026-10-27 (am-13) — the P9 audit final changes, run A17: GBPA out and EURC on its v3 pool after Aero's full launch, the rehearsals, the hand-off tag `portal9-audit-2026-10-27` (AF-249…AF-268)

Source: M's run-A17 brief and rulings (2026-10-27) with read-only runs A16 and A16b (head 28,070,266, 2026-10-27 03:18
UTC); rows AF-249…AF-268 (§4.20) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch
`portal9/audit-final-1`, from `ba11555e` (run A15); not pushed; **the hand-off tag `portal9-audit-2026-10-27` made on
its tip (annotated, local, not pushed)**; `portal9-audit-2026-10-26` not moved. **Audited paths changed**
(`contracts-portal9/script`, `tools/deploy-config`, `tools/portal9-broadcast`, `tools/portal9-eventscan`'s tests): the
new tag is the new `$AUDIT`; **`contracts-portal9/src` unchanged** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src`
empty), the 18 predicted addresses byte-identical. RPC: `ARC_RPC_URL` the official host (from `rpc.py`'s
`OFFICIAL_ENDPOINTS`, exported), every RPC user serial, the forks at 25 CU/s; no broadcast. The keeper read with `git -C`
at `1a29cae1`; the rehearsals used a clean temporary worktree of it, removed after. Commits: `35a1f0c3` (1), `77b08823`
(2), `5cf05676` (3), `60f108e0` (4), and this records commit (5).
- **GBPA out at deploy (AF-249)** and **EURC on its Uniswap v3 fee-500 pool alone, band 0 (AF-250)**: register DR-C-109;
  five quotes at deploy (USDC, EURC, cirBTC, XAUM, ARGUS), two baskets, seven canaries at Safe tx nonces 3–9, the fund
  10, the claims 11, the unpause 12, `nonce()` 13; bundle 1 27 calls. EURC re-measured at the pin: price 1.1258002,
  `minCrankRaw` 888,258, window 960 s, floor 517,077,775,894; bUSDC-EURC's EURC unit 444,129; the Zap whitelist's EURC
  pool the v3 pool.
- **The runbook after the move (AF-251…AF-254):** §6.4 for every quote not admitted at deploy (both wait for run A18's
  venue path; GBPA also for 7 days of history not dominated by one position); §6.5's primary-pool rule (the bond
  refresh reads `pricePools[0]` only); the deploy-day `--accept` list at A16b's head (ARGUS's `minCrankRaw`,
  bUSDC-ARGUS's unit, ARGUS's window, EURC's v3 floor) and a fresh check within a day of the deploy; the keeper at
  `1a29cae1` rates a drained primary `warn` while another pool prices (AF-253, OPEN).
- **Runs A16 / A16b (AF-255…AF-261)**, AF-204's correction (AF-262), the tags on `origin` (AF-263), EURC's TWAP-guard
  candidate under the keeper's default bar (AF-264, OPEN).
- **Rehearsals and checks (AF-265…AF-267):** plain and Arc Foundry, each in one attempt, keeper `1a29cae1` 62 sends
  proved; build ok, `make test` 693 / 693, `make ci` passes, `make test-fork` 204 / 204, pytests 368 / 64 / 6 / 18 / 12,
  audit-index 880 / 0 (§38), mutate-check 461, pymutate 272.
- **The tag (AF-268):** `portal9-audit-2026-10-27`; not-final rows 50 (M 32, Potato 15, Andrew 3); 247 rows: DONE 187,
  CLOSED 10, DONE in part 5, INPUT 2, WAITING 2, OPEN 41.

### 2026-10-26 (am-12) — the P9 audit final changes, run A15: Andrew's round 6, keeper run B13, Circle's Arc Foundry, the two-pool EURC basket's gas (AF-209…AF-248)

Source: M's run-A15 brief (2026-10-26) with Andrew's round-6 report (2026-10-24 to 26) as he wrote it, and the keeper's
`HANDOFF.md` "Run B13 (2026-10-26)" at `bbade053`; rows AF-209…AF-248 (§4.19) of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, from `cc6a2b41` (run A14,
`portal9-audit-2026-10-26`); not pushed; **no audited path changed, so the tag stays and `$AUDIT` is `cc6a2b41`**; no tag
made or moved (`git ls-remote` on 2026-10-26: `-10-25` and `-10-26` are on `origin`). RPC: `ARC_RPC_URL` the official host
(from `rpc.py`'s `OFFICIAL_ENDPOINTS`, never typed), on each anvil's argv and through `--rpc-url arc`; no broadcast. The
keeper (`bbade053`) and site (`f7618e8d`) worktrees read with `git -C` only; the rehearsals and the keeper checks used a
clean temporary worktree of `bbade053`, removed after. Commits: `75a2b635` (1), `e57a166e` (2), `b5f7d3fe` (3), `c6dde1ff`
(4), `f6955738` (5), and this records commit (6).
- **Round 6 (AF-209…AF-230):** no contract defect at any severity; the freeze holds. Its heads (`3fe7f7b7`, keeper
  `e84f5648`, site `b3fdee41`), results and what it does not cover (it predates runs A7–A14, B8–B13 and C7) recorded; none
  of his evidence is committed (AF-47); it does not mention the fork-backed mutation run (AF-123); his Docker hour was at
  `e84f5648`, before the compose change, and B13 had no Docker (AF-130). O1 fixed in the keeper (B13) with M's decision
  that the old keeper keeps Portal 8's dividend pushes until the holder census is proved; O2 a §3.1 rule (`verify_batch.py`
  prints the desk's `approve` as `approve(spender, value)`: reported, audited path); O3 / R1 the ≤ 350,000 cap rule with a
  three-constituent basket (today met); O4 `DISCLOSURES.md` D-2; O5 / O6 runbook §6.6; EIP-7702 live (CLOSED); S1–S4 and
  C1 Potato's (Q-22…Q-26); R2–R5 and R9 placed (Q-27, Q-28, D-1, §6.6; the spec at the next bump); R6 every current line
  says "plain Foundry" and the mock's blocklist header is rewritten from an Arc Foundry trace and docs.arc.io; R7 the
  owners' 5 USDC; R8 `deal6` sets (2 tests); the faucet request OPEN (M).
- **Keeper run B13 (AF-231…AF-244):** eleven items with their commits (the set-based P8 preflight, reopen on a new launch,
  the P8 holder census, the `KEEPER_MAX_GAS` bound at 16,777,216, AR-5 decoding, the duplicate-crank wait, the health
  endpoints, the lease release, skip runs, the alert watchdog, the docs that close AF-206); its 13 found-not-fixed items as
  rows (nine OPEN for M, one for Potato with M, one DONE here, two CLOSED); the Portal 8 dividend-push notes dated in
  DR-OPS-20, the Top-10 row 9, `POTATO_HANDOFF.md`, the changelog, the tree and runbook §10.
- **Arc Foundry (AF-245, AF-246):** v0.8.0-2 installed beside the pinned toolchain; on an `arc-anvil` fork the precompile
  runs; `tools/portal9-rehearsal` `REHEARSAL_USDC=native` ran the whole rehearsal with no stand-in, `canary-trade-usdc`'s
  dry run and 24 buys included, the keeper 71 proved, `nonce()` 14; `canary-trade-usdc` needed no change; the `arc-fork`
  CI job (informational); the fork suites on `arc-forge` 28 suites, 204 / 204.
- **The two-pool EURC basket (AF-247):** bond refresh one read 110,717 gas; a sparsely traded launch latches at the
  committed cap with about 455,000 gas on the swap (about 341,000 above its lowest passing limit); the worst launch shape
  13.27 M: under 15 M and 16,777,216 at every cap; 150,000 is enough; no config change.
- **Checks (AF-248):** §6 "Run A15's checks" (build 344 files ok, 1,458.8 s solc, `make test` 693 / 693, `make ci` passes, test-fork 28
  suites 204 / 204, pytests 367 / 64 / 6 / 18 / 12, audit-index 879 / 0, mutate-check 461, pymutate 272, the keeper
  798 / 797 / 1 skipped, the site selectors 79 / 0; `git diff cc6a2b41 HEAD --` over the nine audited paths empty).
- **Counts:** 227 rows: DONE 175, CLOSED 8, DONE in part 5, INPUT 2, WAITING 2, OPEN 35; 44 rows not final (M 26,
  Potato 15, Andrew 3).

### 2026-10-26 (am-11) — the P9 audit final changes, run A14: the preflight after bundle 1, the stale hand-off lines, the hand-off tag `portal9-audit-2026-10-26` (AF-202…AF-208)

Source: M's run-A14 brief (2026-10-26; a hand-off review's findings); rows AF-202…AF-208 (§4.18) of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, from `95c04a77` (run A13,
`portal9-audit-2026-10-25`); not pushed; **the hand-off tag `portal9-audit-2026-10-26` made on its tip (annotated, local,
not pushed)**; no earlier tag moved. **`contracts-portal9/src` and `script/` unchanged** (`git diff 3fe7f7b7 HEAD --
contracts-portal9/src` empty; the 18 predicted addresses byte-identical); **`tools/deploy-config` changed** (the preflight,
item 1) and `tools/portal9-broadcast` in text only (item 2d), so the tag's audit scope is its tree. RPC: `ARC_RPC_URL` the
official host (from `rpc.py`'s `OFFICIAL_ENDPOINTS`, never typed) on anvil's argv and through `--rpc-url arc`. The keeper
(`14a9c77d`) and site (`f7618e8d`) worktrees read with `git -C` only; the rehearsal and the keeper checks used a clean
temporary worktree of the keeper, removed after. Commits: `327dd934` (1), `0174e008` (2), `8fb56356` (3), and this
records commit (4, with the tag after it).
- **The preflight after bundle 1 (AF-202; the defect):** runbook §3.2's extension (`extend`, `approve --extension`, the
  preflight) could never pass: `preflight.py` refused any `nonce()` but 0 with no extension exemption, and the AF-110
  tests checked only the freshness refusal. `--safe-nonce N` (default 0; the meaning of `portal9-deploy check
  --safe-nonce`): above 0 accepted only when the approval beside the config is an extension approval
  (`expected_safe_nonce`), the live `nonce()` then equal to N exactly; a normal approval, no approval, a rehearsal
  config, an unreadable approval or a negative N keeps expecting 0 and is refused by name; every other check unchanged.
  5 tests (`A14PreflightSafeNonce`), 7 mutants (`deploytools-a14.json`) plus F17 re-pointed, 8 / 8 KILLED; runbook §2,
  §3.2, the deploy-scripts report, the tooling README. Rehearsed end to end on the fork at `nonce()` 14 (runbook §9 (A14)).
- **The stale lines (AF-203):** the runbook header and row 16 (the new tag; the hash by `git rev-parse <tag>^{}`), the
  line cites (`tools/portal9-deploy:330-331`, `:307-309`), §6.4 / §6.5's alert lines (B11 `3eb75d53` / `9aeb6415`, B12
  `0ec0f851`), the 12.5 gate list and the broadcast's usage text (the manifest's `fund.nonceAfter`, 12), step 6's gas
  (2,338,555 for 29 calls), §5 item 4 (`claims.nonceAfter` from the manifest), row 17 (~$3,360 for eight), the
  deploy-scripts report §5.3's step bodies (eight canaries, manifest-driven nonces), and the sweep's six current lines;
  the rest of the sweep's hits are dated records.
- **The band-0 quotes (AF-204; OPEN, M):** XAUM, ARGUS and GBPA (WETH once admitted) each price from one pool with
  `maxDeviationBps` 0; EURC has two pools since run A12. No repo file names a `twapGuard` venue for XAUM, GBPA or WETH;
  the committed files hold no second TWAP pool for them and 16 / 3 / 20 hookless v4 QUOTE/USDC candidates without
  committed depth. M decides; none added. AF-194, §4.8 row 8, Q-17 corrected.
- **The v4 backfill's timing (AF-205):** it cannot run in the `SEND=0` shadow before deploy day (the monitor runs it;
  monitors need `p9.yaml` not `OFF`; `handoff-check --pre-deploy` refuses that); it starts at the `MONITOR` step after
  stage B: ~324 passes / ~2.7 h at a 10,000-block range before 12.7, ~3,230 / ~27 h at the default with the route
  alerts incomplete until `caughtUp`; `KEEPER_RPC_CAPS` can only lower the range. Five places corrected; AF-197 carries it.
- **C3 (AF-206; OPEN, keeper):** no contracts-branch line still calls the shadow length open (DR-OPS-20 item 1 has M's
  72 h ruling); keeper `HANDOFF.md` §D row C3 and `docs/CUTOVER_RUNBOOK.md` §A.1 still do, report-only for a keeper run.
- **Checks and the rehearsal (AF-207):** §6 "Run A14's checks" (build ok, `make test` 693 / 693, `make ci` passes,
  test-fork 199 / 199, pytests 367 / 64 / 6 / 18 / 12, audit-index 874 / 0, mutate-check 461, pymutate 272, the keeper
  776 / 775 / 1 skipped, the site selectors 79 / 0); the rehearsal's third attempt passed every step (the first two hit
  the official host's `-32603` at the fork's first account fetch); only the log committed.
- **The tag (AF-208):** `portal9-audit-2026-10-26` on this branch's tip after this records commit, local, not pushed;
  the hand-off documents name it. `portal9-audit-2026-10-25` is not moved.

### 2026-10-25 (am-10) — the P9 audit final changes, run A13: keeper runs B11 and B12 reconciled, the manifest's chain and Safe, the hand-off tag `portal9-audit-2026-10-25` (AF-184…AF-201)

Source: M's run-A13 brief (2026-10-25); keeper `HANDOFF.md` "Run B11 (2026-10-25)" and "Run B12 (2026-10-25)" at
`14a9c77d`; rows AF-184…AF-201 (§4.17) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch
`portal9/audit-final-1`, from `6660bfaf` (run A12); not pushed; **the hand-off tag `portal9-audit-2026-10-25` made on
its tip (annotated, local, not pushed)**; no earlier tag moved. **`contracts-portal9/src` unchanged** (`git diff 3fe7f7b7
HEAD -- contracts-portal9/src` empty; the 18 predicted addresses byte-identical); **`tools/portal9-deploy` changed** (item
1), so the tag's audit scope is its tree: `src/` = `3fe7f7b7`'s, `script/` and `tools/deploy-config` as changed by runs
A12 and A13. RPC: `ARC_RPC_URL` (the official host) on anvil's argv and through `--rpc-url arc`. The keeper and site
worktrees read with `git -C` only; the rehearsal used a clean temporary worktree of the keeper at `14a9c77d`, removed
after. Commits: `141ac79f` (1), `a4464b38` (2), `94894fd8` (3), `31e0c4fd` (4), and this records commit (6; item 5 is the
checks, item 7 the tag).
- **The manifest names its chain and Safe (AF-198; keeper run B12 found #7):** `canary_manifest` writes `chainId` and
  `safe` from the config (never typed or defaulted: a null, zero or malformed value refuses); `bundle --rpc-url` checks
  them against the RPC's `eth_chainId` and every canary batch's `chainId` / `createdFromSafeAddress` before writing;
  `load_manifest(path, cfg)` requires both and refuses another chain or Safe (so an A12 manifest is refused by name);
  `canary-manifest --drop` keeps them. The keeper's driver (`manifestPopulation`) already checked both when present; its
  test file passes 12 / 12 at `14a9c77d`, and the rehearsal's report is its acceptance of the regenerated `.anvil`
  manifest. 4 tests (`CanaryManifest` `test_A13_*`) plus one on the committed manifest; 8 mutants (`deploytools-a13.json`).
- **Runbook lines that predated keeper run B12 (AF-199; B12 found #8):** §6.3's "Before 12.7, tell the keeper's operator"
  lines and the 12.7 row now say the keeper's `rehearse-p9` takes its expected launches from the manifest (`dc11cd59`)
  and refuses a manifest of another chain, Safe or config; the old text struck through; (am-9)'s AF-183 paragraph annotated.
- **Keeper runs B11 and B12 reconciled (AF-184…AF-192; §4.17):** B11 `3eb75d53` `p9:price-liquidity-warn` (`warnRatio`),
  `c06397f7` candidates on every venue with the v4 `Initialize` stream (`monitor-route.ts`), `9aeb6415` pools compared in
  dollars and `p9:route-thin` (`routeThinUsd`), `b004d36e` every admitted quote's route checked at `routeCheckBlocks`,
  `030c283f` the monitor-file keys, the production `priceFactories` and §6's alert table (record `382950ed`); B12
  `be0953e0` `v4FromBlock` 1,948,056 and the bounded backfill with `/status` `v4Pools[]`, `0ec0f851` the floor alert
  critical when no other pool prices the quote, `f4f57519` six quotes and eight canaries in the keeper (AF-183's keeper
  side), `dc11cd59` the rehearsal driver reads the canary manifest (records `432ded6b`, `14a9c77d`). All twelve commits
  confirmed on the keeper tip. **Found and not fixed, as rows for M (AF-193…AF-197, OPEN):** the v4 in-range notional's
  ±2 % span, the band fallback at `maxDeviationBps` 0, no native-currency v4 candidates, an unlaunched quote's TWAP guard
  at the route cadence, and the backfill (an estimated pass count; the route alerts do not say it is incomplete).
  **The keeper's first v4 backfill: about 3,230 passes (about 27 h) at the default 1,000-block chunk, about 324 at a
  10,000-block range; to run during the keeper's `SEND=0` shadow period, before deploy day** (the hand-off documents).
  The site tip is still `f7618e8d`; a grep of `docs/portal9/site/*.md` finds none of the changed counts (AF-183's site part
  stays OPEN, Potato).
- **Rehearsal with the final keeper (AF-200; runbook §9 (A13)):** two attempts on fresh anvil 1.7.1 forks of Arc at
  23,926,200 (the first stopped at step `usdc` on the official host's `-32603 internal error` at the fork's first account
  fetch); the second, with the keeper worktree at `14a9c77d` (Node 24.21.0), 3 min 53 s, every step passed: stage A
  17 tx 38,232,544 gas, stage B 9 tx 5,386,836 gas, `CheckPortal9` 256 / 0, the manifest 8 canaries (0 skipped) with
  `chainId` 5042 and `safe` `0xa9bf…95c5`, eight canary Safe transactions at nonces 3–10, the fund at 11, 240 trades,
  converged 8/8 after 100 blocks, **the keeper's driver `expectedLaunchesFrom` `manifest`, 8 of 8, 30 passes, 71 sends
  all proved**, the claims at 12, the unpause at 13 (`nonce()` 14). Committed: the manifest, the keeper report, the log.
  Not committed: the canary and fund batches, which differed from A12's only in fork-time values (deadline, the
  price-dependent amounts, the terms hash, hence the checksums), so A12's batches, both anchor sheets and
  `test_runbook.py`'s pin stand.
- **Checks (AF-200, §6):** `forge build --force -D warnings` 342 files ok, 1,441.7 s solc (1,444 s wall), max resident 9.91 GB, peak footprint 4.11 GB; `make test` 71 suites, 693 / 693 (241 s); `make ci` (`ARC_RPC_URL` set) passes, 392 s (6 min 32 s; sizes unchanged: Portal 21,254, PartsFactory 22,930, LaunchMath 13,070); `make test-fork` 26 suites, 199 / 199 in the first pass (48 s); `make pytests` deploy-config 362, eventscan 64, crank replay 6, check-reqs 18, mutate 12; `tools/check-reqs --strict` PASS (119 / 119; 32 / 32); `make audit-index` 0 misses (869 rows, §35's 5); `make mutate-check` 40 lists, 461 mutants; `pymutate --check` 11 lists, 265 mutants, all valid; `make session-log` ok; the keeper read-only in the `14a9c77d` worktree (Node 24.21.0): typecheck clean, `npm test` 776 / 775 / 1 skipped; the site selector check 79 / 0; `git diff 3fe7f7b7 HEAD -- contracts-portal9/src` empty, the 18 predicted addresses byte-identical.
- **The hand-off tag (AF-201):** `portal9-audit-2026-10-25`, annotated, local, not pushed, on this branch's tip after this
  records commit: contracts head = that commit, keeper `14a9c77d`, site `f7618e8d`, spec v2.32, this entry; `src/`
  identical to `3fe7f7b7`'s, `script/` and `tools/deploy-config` changed (runs A12, A13); supersedes
  `portal9-audit-2026-10-21` (on `origin`, not moved). The hand-off documents name the new heads and the tag.
- **Not final after run A13:** 27 rows (§4.17: M 15, Potato 9, Andrew 3). **Findings' statuses are unchanged.** No
  master-table row moves.

### 2026-10-25 (am-9) — the P9 audit final changes, run A12: Portal 9's price routes after run A11 (AF-176…AF-183)

Source: M's run-A12 brief and rulings (2026-10-25), on run A11's read-only findings (head 27,832,504); rows AF-176…AF-183
(§4.16) of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, from `ce96e4b9`
(run A10); not pushed; no tag made, moved or deleted. **`contracts-portal9/src` unchanged** (`git diff 3fe7f7b7 HEAD --
contracts-portal9/src` empty; the 18 predicted addresses stand); **`contracts-portal9/script`, `tools/deploy-config`,
`tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/portal9-eventscan` changed**, so the next hand-off tag's audit
scope includes them (`67caa621`, the tag `portal9-audit-2026-10-21`, is no longer this branch's tip). RPC: `ARC_RPC_URL`
(the official host, 10,000-block log ranges, bursts rate-limited) through `--rpc-url arc`; anvil on its own argv.
Commits: `5fe844f6` (1), `243ecc15` (2), `1f477c6c` and `7af169ad` (3; the second regenerates the IA3 fixtures), `09ce25ec`
(4), `817341cb` (5), `b0907906` (6), `71afa269` (7), and this records commit (9; item 8 is report only).
- **WETH out at deploy (AF-176; register DR-C-107):** M reversed Tooling D1 I2 for WETH only. `measure.py`
  `NOT_AT_DEPLOY["WETH"]` with run A11's reason; the config keeps WETH as a known, not-admitted quote; six quotes at
  deploy, eight canaries; `CheckPortal9` counts the config's admitted quotes (no constant); every count pin updated
  (scripts, tests, runbook, the deploy-scripts report, the spec, the hand-off documents). No basket uses WETH.
- **The WETH admission procedure (AF-177; runbook §6.4):** a read-only re-measure on a temp config (the admission
  table's WETH row eligible with headroom ≥ 1.5), M's decision, ONE Safe batch `admitQuote` + `setPricePools` built by
  `tools/deploy-config/price_pools.py bundle --quote WETH --admit`, verified by `verify_batch.py` (the new "price pools"
  kind re-derives both calls from the temp config and checks the registry's rules), the post-execution check.
- **EURC's second pool (AF-178; register DR-C-108):** the Uniswap v3 fee-500 EURC/USDC pool
  `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1` (code and cardinality 1,000 at the pin, ceiling 999 s), beside the Aero
  pool (primary), band 25 (PRICE-1 reversed for EURC only). Both configs re-measured at the pin with the fixed head
  24,004,120: the diff is EURC (the pool: window 960 s, floor 517,077,775,894; price 1.125575 → 1.125688, minCrankRaw
  888435 → 888346), WETH's admission fields, the EURC-derived bUSDC-EURC unit (444217 → 444173) and the flags; every
  other quote's values unchanged. `script/Portal9ArcConstants.sol` regenerated (8 `pricePools()` rows).
- **`measure.py` enumeration (AF-179):** every QUOTE/USDC pool of the three venues (v3 fee tiers, Aero tick spacings,
  the hookless v4 pools from the PoolManager's `Initialize` logs with a cursor: 261 pools of the 241,180 initialised on
  Arc; 280 pools scored at the pin), the cardinality guard (run A11's crash), the per-quote admission table (every
  winner is the committed route), `LOG_CHUNK` 10,000, `remeasure.py routes` (warnings only).
- **The canary fallback and manifest (AF-180):** an unpriced quote refuses the build, naming it, unless
  `--skip-unpriced <QUOTE>`; `portal9-canary-manifest.json` records the set built and the nonce plan; every later step
  reads it (the forge canary scripts, the broadcaster, the rehearsal, `verify_batch.py`, the eventscan); the
  drained-quote path (`canary-manifest --drop`: the nonces shift, the claims batch is rebuilt, no config value moves).
- **Adding or replacing a price pool (AF-181; runbook §6.5):** alert → re-measure with the enumeration on a temp config
  → M decides → `price_pools.py bundle` + `verify_batch.py` (1–3 pools, the primary a TWAP, at most one v4, never a v4
  beside two TWAPs) → the post-execution check and a keeper pass → the follow-up PR. No tool submits a transaction.
- **Rehearsal and checks (AF-182):** `tools/portal9-rehearsal --fresh all` on a fresh anvil 1.7.1 fork of Arc at 23,926,200 with a clean worktree of the keeper at `0220297c` (Node 24.21.0; `git worktree add`, removed after), 3 min 57 s, every step passed in one attempt: bundle 1 29 calls (2,338,555 gas), stage A 17 tx 38,232,544 gas and stage B 9 tx 5,386,836 gas (unchanged), `CheckPortal9` 256 / 0, the manifest 8 canaries (6 quotes + 2 baskets, 0 skipped), eight canary Safe transactions at nonces 3–10 (11.21–11.84M gas), the fund at 11 (6 transfers), `PORTAL9_CANARY_CONVERGED 8/8` after 100 blocks, the keeper's `rehearse-p9` `expectedLaunches` 8 (from the config's admitted quotes and baskets) = 8 discovered = the manifest's count, 30 passes, 0 refusals, 71 sends all proved, the claims at 12, the unpause at 13 (`nonce()` 14); the `.anvil` set regenerated (the WETH canary files removed, the manifest added, both anchor sheets regenerated against the fork), the predicted file byte-identical (runbook §9 (A12)). The checks: §6.
- **Report only (AF-183, OPEN):** the keeper's (`0220297c`) and the site's (`f7618e8d`) lines that still say seven
  quotes, nine canaries, WETH at deploy or EURC on one pool, with file:line (§4.16). The keeper's `rehearse-p9` takes its
  expected launch count from the config's admitted quotes and baskets, so it agrees with the manifest unless a quote is
  skipped or dropped. Its `p9:price-liquidity-warn` and `p9:route-thin` alerts do not exist at `0220297c`. (**Run A13,
  2026-10-25:** keeper run B12 `dc11cd59` makes the driver read the manifest, and B11 `3eb75d53` / `9aeb6415` add the two
  alerts; the keeper's stale count lines were fixed by B12 `f4f57519`: §4.17, AF-184, AF-186, AF-191, AF-192. The site's
  lines stay.)
- **Not final after run A12:** 22 rows (§4.16). **Findings' statuses are unchanged.** No master-table row moves; the I2
  and PRICE-1 rows above carry a dated note.

### 2026-10-21 (am-8) — the P9 audit final changes, run A10: the last stale lines before the hand-off (AF-173…AF-175)

Source: M's run-A10 brief (2026-10-21); rows AF-173…AF-175 (§4.15) of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, from `67caa621` (run A9, the
commit of `portal9-audit-2026-10-21`); not pushed. **Docs only:** `git diff 67caa621 HEAD` is empty for each
`AUDITED_PATHS` entry (`tools/portal9-deploy:282-284`). No tag made, moved or deleted. No RPC used. Commits: `35112cf7`
(1), `9ae665ef` (2), `472d5a89` (3), and this records commit.
- **The tag status (AF-173):** `portal9-audit-2026-10-21` is on `origin` (tag object `3253f21f` → `67caa621`), not
  "annotated, local, not pushed"; corrected in `POTATO_HANDOFF.md`, `PORTAL9_SCOPE_AND_HANDOFF.md` and
  P9_AUDIT_FINAL_CHANGES §1. This file's (am-6) "(annotated, local)" and (am-7) entries record what those runs saw and
  are kept as written.
- **The external audit's scope (AF-174):** the tree at `portal9-audit-2026-10-21` (`67caa621`), not
  `portal9-audit-2026-10-19`: `$AUDIT` binds `AUDITED_PATHS`, and three of its four tools paths changed after `3fe7f7b7`
  (run A8). `contracts-portal9/src` and `script` are byte-identical to `3fe7f7b7`'s. In `POTATO_HANDOFF.md` (0.5) row
  5, AF-48 and `DECISIONS_TREE.md` §6; `DECISIONS_REGISTER.md` names no scope. M's ruling (the audit follows the code,
  M manages it) unchanged.
- **`$AUDIT`'s form (AF-175):** the full 40-hex hash (`tools/portal9-deploy:305-306` refuses a tag name, a branch or a
  short hash); today `67caa621fed53c2586a66d9d6df3e415ba30d76e`, subject to the external audit. Runbook §1 row 16, the
  deploy-scripts report §5.3 step 1.
- **Not final after run A10:** 21 rows, unchanged (§4.14).
- **Findings' statuses are unchanged.** No master-table row moves.
- **Checks:** §6, run A10's checks.
- **New index rows:** none.

### 2026-10-21 (am-7) — the P9 audit final changes, run A9: keeper run B9 reconciled, the hand-off tag re-made (AF-160, AF-162, AF-164, AF-169…AF-172)

Source: M's run-A9 brief (2026-10-21); rows AF-160, AF-162, AF-164 (§4.13) and AF-169…AF-172 (§4.14) of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, from `f3a4db60` (run A8); not
pushed. **No `src/` or `script/` change** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script`
empty), so no address moves. Run A8's local tag `portal9-audit-2026-10-21` (on `f3a4db60`; confirmed absent from
`origin` first) is deleted and made again, annotated, on this branch's tip after this commit; `portal9-audit-2026-10-19`
and `portal9-audit-2026-10-14` are not moved. No RPC used. Commits: `1e3636ff` (1), `13563feb` (2), `5f1eef01` (3), and
this records commit.
- **The reconcile:** keeper run B9 read at `379218e2` (4 commits after `09850bac`, each an ancestor); site still at
  `f7618e8d`. AF-160 DONE (`1943a957`: every `handoff-check` refusal named, `<Name>: <reason>`), AF-162 DONE
  (`125b7153`: the identity rollback recomputes a claim's severity and re-keys a holding burst), AF-164 DONE
  (`aa623940`: `docs/RAILWAY.md` names `argus-keeper@ledger`). B9's found-not-fixed items: AF-169 (old records keep
  the bare `Error` line) CLOSED, kept as a record; AF-170 (a burst keeps its old key when another alert holds the new
  one) OPEN, accepted (M); AF-171 (no new webhook message when an alert drops from critical; the lower severity shows
  in `/status`) OPEN, accepted by design (M); AF-172 (`KeeperConfigError` prints a YAML error's position, not its
  content) CLOSED, as intended.
- **The tag status:** `portal9-audit-2026-10-19` is on `origin` (tag object `15dc369a` → `3fe7f7b7`, pushed
  2026-10-20), not "local, not pushed" as runs A6b and A7 recorded (run A8's found #1); corrected with dated notes
  (P9_AUDIT_FINAL_CHANGES §1, §4.11, §8; `POTATO_HANDOFF.md`; `PORTAL9_SCOPE_AND_HANDOFF.md`; this file's (am-3) and
  (am-4); the session log (am-4)).
- **The hand-off documents** name keeper `379218e2`, site `f7618e8d` and the re-made tag.
- **Not final after run A9:** 21 rows (M 10, Potato 8, Andrew 3), listed in §4.14.
- **Findings' statuses are unchanged.** No master-table row moves.
- **Checks:** §6, run A9's checks.
- **New index rows:** none.

### 2026-10-21 (am-6) — the P9 audit final changes, run A8: keeper run B8 and site run C7 reconciled, run A7's leftovers, the hand-off tag (AF-145…AF-168)

Source: M's run-A8 brief (2026-10-21); rows AF-145…AF-168 of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md)
§4.13, and AF-118, AF-129, AF-130, AF-142, AF-144. Branch `portal9/audit-final-1`, from `d7ccc1ed` (run A7); not
pushed. **No `src/` or `script/` change** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script`
empty), so no address moves. The hand-off tag **`portal9-audit-2026-10-21`** (annotated, local) is made on this
branch's tip after this commit; `portal9-audit-2026-10-19` and `portal9-audit-2026-10-14` are not moved. No RPC used.
Commits: `af02f958` (2a), `71b22b5d` (2b), `d6b6a83e` (2c), `36aca614` (2e), `887e11f2` (1), `156d6b68` (3),
`a4945a79` (2d), and this records commit.
- **The reconcile (AF-145…AF-164):** keeper run B8 read at `09850bac` (11 commits after `e84f5648`) and site run C7
  at `f7618e8d` (7 after `8d47e8f3`), every commit confirmed an ancestor. AF-129 DONE (B8 `ba59bd2c`: every URL in a
  log line reduced to scheme and host); §4.8 row 6 and AF-142 done by B8 `cccbc33e`; AF-130 adds B8's compose change,
  untested under Docker; AF-118 / DR-S-02 (am-6): the second endpoint is `rpc.mainnet.arc.io` while the paid node is
  the index primary (C7 `a55e0c02`). B8's found-not-fixed items are AF-160…AF-164.
- **Run A7's leftovers (AF-165…AF-168, AF-144):** `make pytests` runs `tools/mutate`; no URL on argv in any help text;
  `deploy.requiredAddresses` and the preflight share one 7-address list (AF-144 aligned; predictions and bundles
  unchanged byte for byte); `DECISIONS_TREE.md` re-checked row by row (17 corrected, 35 added, 256); bundle 1's gas
  2,524,016 measured for 31 calls (run A6's rehearsal record).
- **Not final after run A8:** 22 rows (M 11, Potato 8, Andrew 3), listed in §4.13.
- **Findings' statuses are unchanged.** No master-table row moves.
- **Checks:** §6, run A8's checks.
- **New index rows:** `AUDIT_TEST_INDEX.md` §33 (1).

### 2026-10-21 (am-5) — the P9 audit final changes, run A7: stale hand-off lines, the mutation runner's fork skip (AF-138…AF-144)

Source: M's run-A7 brief (2026-10-21); rows AF-138…AF-144 of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md)
§4.12, and AF-123 (§4.11). Branch `portal9/audit-final-1`, from `3fe7f7b7` (run A6b's hand-off); not pushed. **No
`src/` or `script/` change** (`git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` empty), so no
address moves; the tag `portal9-audit-2026-10-19` is neither moved nor re-made. No RPC used. Commits: `6fb86a54`
(AF-138), `0050ed12` (AF-139), `1defac3c` (AF-140), `6eeb3124` (AF-141), `953fe225` (AF-142), `cca71b78` (AF-143),
`9ab6d528` (AF-144), and this records commit.
- **Documents (AF-138…AF-142):** the runbook (the branch, spec v2.32 and the tag; the measured deploy-key gas
  43,619,380 and ~50M with a margin; the paid node's host from Potato, filled by M in both files; the nine canaries'
  funding ~$3,780; bundle 2's amounts after the re-measure; the preflight's 15 offline problems, re-run; the final
  gas at steps 4–5; the price-read cap at `:327`; AF-110's fork test 2 / 2; 18 contracts and 36 / 36 parts; no
  Sourcify; §6.3 dry-run in `R3`'s B2 pass); the deploy-scripts report (bundle 1 is 31 calls; the gas; hot keys a
  Potato input); the hand-off (the runner self-hosted or ≥ 64 GB, and the workflow comment; freshness in the forge
  gate too; every (0.5) status, K2 decided) and `DECISIONS_TREE.md` §6; spec v2.32 (the keeper is not stopped at
  12.7; ID1 restated; a §0.24 note); §4.8 rows 4–6 and DR-OPS-40 (the holder keystores pending keeper run B8).
- **The mutation runner (AF-143, AF-123):** `mutate.py --no-fork` runs a list's non-fork suites only, without
  `ARC_RPC_URL`, names the skipped suites in the log, `results.json`, the summary and the final lines, and calls a
  mutant that only the skipped suites could kill UNDECIDED, never SURVIVED. Proof: portal P21f and P21g **KILLED**
  with no `ARC_RPC_URL` (7 and 2 failing tests). AF-123 DONE in part; the full portal list with `ARC_RPC_URL` stays
  Andrew's round 4.
- **`deploy.requiredAddresses` (AF-144):** 5 in the config, 7 in the preflight; nothing reads the config's list, but
  the re-measure rewrites it, so it is documented in runbook §2, not aligned.
- **Left alone (brief item 8):** the `treasuryAddOn` check (Q-15) and the config's `.spec` / `.status` fields (SH §8).
- **Findings' statuses are unchanged.** No master-table row moves.
- **Checks:** `make pytests` deploy-config 323, eventscan 62, crank replay 6, check-reqs 18; `tools/mutate/test_mutate.py` 12 / 12 (not in `make pytests`); `tools/check-reqs --strict` PASS (119 / 119; amended since v2.29 32 / 32); `make audit-index` 0 misses (850 rows with §32); `make mutate-check` 40 lists, 461 mutants, all valid; `pymutate --check` 9 lists, 229, all valid; `make session-log` ok (the frozen blob); `git diff 3fe7f7b7 HEAD -- contracts-portal9/src contracts-portal9/script` empty. No forge build (the mutation runs compiled incrementally in their scratch clones); no `make test` / `make ci` (no `src/`, `script/` or `test/` change).
- **New index rows:** `AUDIT_TEST_INDEX.md` §32 (12).

### 2026-10-19 (am-4) — the P9 audit final changes, run A6b: the rehearsal's block-hash probe (AF-136), the tag re-made

Source: M's run-A6b brief (2026-10-19); row AF-136 of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.11.
Branch `portal9/audit-final-1`, after `fe49483b` (run A6); not pushed. **No `src/` change** (`git diff 45f3f996 HEAD --
contracts-portal9/src` empty: the predicted addresses of the deploy-scripts report §12 stand). The local tag
**`portal9-audit-2026-10-19`** (never pushed; confirmed absent from `origin` first; **corrected 2026-10-21 (run A9):** pushed
to `origin` 2026-10-20, tag object `15dc369a` → `3fe7f7b7`, not moved) is deleted and made again, annotated,
on this branch's tip after this run's last commit; `portal9-audit-2026-10-14` (`e1fac943`) is not moved. Commits:
`9e28c23e` (the fix, its tests and mutants), this records commit, and the hand-off commit.
- **The fix (AF-136, `9e28c23e`):** `Portal9DeployBase._blockhashProbe` returned the 32-byte `blockhash(n)` as init
  code's returned code, which EIP-3541 refuses when it starts with `0xEF`, so about 1 gated rehearsal call in 256
  failed. It now returns `0x00 ‖ hash` (`PUSH32 n BLOCKHASH PUSH1 1 MSTORE PUSH1 33 PUSH0 RETURN`), and
  `_localRehearsalProblem` ties only a 33-byte answer whose first byte is zero, reading the hash from offset 1. The
  rest of the gate (loopback, `anvil/`, the tie, the refusal text) is unchanged. Rehearsal only: the gate runs for a
  `_standIns` config, never on Arc.
- **Tests:** `test_AF_136_aHashStartingWithEFPassesTheGate` and `test_AF_136_aWrongHashIsStillRefused` (new);
  `test_R2_T_8_theProbeReturnsTheBlockHash` and `test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash` moved to the
  33-byte form. **Mutants:** RG11 (the leading byte removed), RF5 (decoded from offset 0), RF6 (the first byte
  unchecked) new; RG9, RF1, RF2 re-pointed; `deploygates-r2-rehearsal` 11 / 11, `ra-t5-rehearsal-fetch` 6 / 6 killed.
- **Findings' statuses are unchanged.** No master-table row moves.
- **The rehearsal (runbook §9 (A6b)):** `tools/portal9-rehearsal --fresh all` on a fresh fork, keeper `e84f5648`, Node
  24: one attempt, every step passed, (A6)'s figures. The regenerated set equals (A6)'s except fork-time values (the
  canary launch deadlines, +10 s; bUSDC-ARGUS's terms hash through its TWAP-priced `minCrankRaw`; the keeper
  fixture's ids and time; the config's run-filled Safe): **nothing committed**. Peak memory: forge 2.13 GB resident,
  all sampled 2.82 GB.
- **Checks:** forced full `forge build -D warnings` 341 files ok (1,376 s, 9.47 GB max resident); `make test` 70
  suites, 690 / 690; `make sizes` ok (unchanged); `make pytests` 323 / 62 / 6 / 18; `check-reqs --strict` PASS (119 /
  119; 32 / 32); `make audit-index` 0 misses; `make mutate-check` 40 lists, 461 mutants; `pymutate --check` 229; `make
  session-log` ok; **`make ci` with `ARC_RPC_URL`: passes** (375 s); `make test-fork` 26 suites, **199 / 199 in one
  pass** (49 s).
- **New index rows:** `AUDIT_TEST_INDEX.md` §31 (2).

### 2026-10-19 (am-3) — the P9 audit final changes, run A6: the close (reconcile, rehearsal set, final checks, the new audit tag)

Source: M's run-A6 brief (2026-10-19); [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.10, §4.11. Branch
`portal9/audit-final-1`, after `45f3f996`; not pushed. **No `src/` change** (`git diff 45f3f996 HEAD --
contracts-portal9/src` empty: the predicted addresses of the deploy-scripts report §12 stand). The tag
`portal9-audit-2026-10-14` (`e1fac943`) is not moved; the new annotated tag **`portal9-audit-2026-10-19`** is made on
this branch's tip after this run's last commit, locally (not pushed; re-made in run A6b, pushed to `origin` 2026-10-20,
corrected in run A9). Commits: `3135b845` (the rehearsal set),
`acd385e2` (the reconcile), `594ca5c6` (a test helper `view`), and the records and hand-off commits after this one.
- **Reconcile:** keeper `portal9/audit-final-1-keeper` read at **`e84f5648`** (runs B6, B7) and site
  `portal9/audit-final-1-site` at **`8d47e8f3`** (runs C5, C6); all 31 cited commits are ancestors of their heads.
  AF-113…AF-122 DONE with their keeper and site commits; AF-28b's queued items DONE (keeper `fbb58631`); AF-110's fork
  test run; AF-112 DONE. Every row has its final status (101 rows: DONE 92, CLOSED 3, DONE in part 3, INPUT 2, WAITING
  1); the rows not final, each with its owner: AF-01 (Potato), AF-28 (M), AF-46 (M), AF-47 (Andrew), AF-48 (M, the
  external audit), AF-96 (Potato). New rows AF-123…AF-137: the residuals of runs A5c, B7, C6 and A6 (AF-124 and AF-137
  DONE here; the rest OPEN or WAITING, owners M, Potato or Andrew's round 4).
- **Findings' statuses are unchanged here.** No master-table row moves; the external audit (AF-48) reviews the
  round-3 `src/` changes with the rest.
- **The rehearsal (runbook §9 (A6)):** `tools/portal9-rehearsal --fresh all` on a fresh anvil fork of Arc at
  23,926,200 (official `ARC_RPC_URL`), the keeper's driver at `e84f5648`: every step passed; stage A 17 / 38,232,544
  gas, stage B 9 / 5,386,836, `CheckPortal9` 264 / 0, nine canaries with the EURC dev lock, 8 × 33 trades, the keeper
  9 / 9 launches, 30 passes, 80 sends all proved, `checkLaunchedBy` passed, unpause at nonce 15. The final scan 194
  logs CLEAN (cross-checked); `etherscan-launch --verify` 36 / 36 parts; every canary's `Launched.launcher` is the Safe
  (`0xa9bf19e9…95c5`), and so is its creator. Peak memory: forge 2.95 GB resident. The `.anvil` set, both anchor
  sheets, the keeper fixture and `launch_verify.py`'s fixture regenerated (`3135b845`). Two earlier attempts were
  discarded: the block-hash probe's `0xEF` refusal (AF-136, OPEN) and one transient `-32603` from the endpoint.
- **Found and fixed (AF-137, `594ca5c6`):** a forced full `forge build -D warnings` failed on Warning (2018) in
  `test/integration/ArgusV6Integration.t.sol:853` (run A5c's `_launched` can be `view`); run A5c's build was
  incremental. Test only.
- **Checks at the end of the run:** `forge build -D warnings` ok: forced full build after `594ca5c6`, 341 files, 1,357 s, peak 9.97 GB (the first forced build failed on AF-137's warning); `make test` 70 suites, 688 / 688 (279 s, 3.1 GB); `make sizes` ok, Portal 21,254 (margin 2,746 to the 24,000 gate), LaunchMath 13,070, PartsFactory 22,930 (1,070), TakeoverDesk 9,856, Zap 7,891, VestingVault 5,460; `make pytests` deploy-config 323, eventscan 62, crank replay 6, check-reqs 18; `tools/check-reqs --strict` PASS (119 / 119; 32 / 32 amended dated); `make audit-index` 830 rows, 0 misses (836 with §30, at the records commit); `make mutate-check` 40 lists, 458 mutants, all valid; `pymutate --check` 9 lists, 229, all valid; `make session-log` ok. **`make ci` with `ARC_RPC_URL` set: passes** (session-log, build, sizes, test 688 / 688, reqs-strict, audit-index, pytests; 359 s). **The fork suites (`make test-fork`, not part of `make ci`):** 26 suites; the first pass 161 passed, 14 failed, every failure the official endpoint (HTTP 429 `rate limit exceeded`, `-32603 internal error`, or a CREATE2 call failing on such a read) in 8 suites (ArgusV6DeployScripts, ArgusV6FullLineFork, ArgusV6P1dFork, BondLatchGasSweep, BondReadMultiHop, IA3FindingsFork, IAVAFork, P8DiffSurchargeFork); each passed run alone with `--threads 1` (IAVAFork and P8DiffSurchargeFork on their second try): **199 / 199 in the end**. Keeper (read-only, `e84f5648`, Node 24.21.0): `npm run typecheck` clean; `npm test` 736, 735 pass, 0 fail, 1 skipped.
- **New index rows:** `AUDIT_TEST_INDEX.md` §30 (6).

### 2026-10-19 (am-2) — the P9 audit final changes, run A5c: `Launched` names the launcher (AF-121, AF-122)

Source: M's run-A5c brief and ruling (2026-10-19) on run A5b's finding 1; rows AF-121 and AF-122 of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.10. Branch `portal9/audit-final-1`, after `f06c18cc`; not
pushed; the tag `portal9-audit-2026-10-14` not moved, no new tag. **`src/` changed** for these two items only.
Commits: `b9c0bb52` (AF-121: `src`, tests, mutant P21g), `8edc146f` (AF-122), `24f0c12d` (the off-chain decoders),
`64008ba9` (spec v2.32), `b85d16b2` (register DR-C-106), `f4fb6c38` (hand-off docs), `aefed700` (the deploy-scripts
report §12), and this records commit.
- **Contracts:** `Launched` ends with `address launcher` (the address key: the caller, or the permit signer),
  unindexed; new topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`. A contract naming any
  address as creator of record can no longer pass as that address's launch on the log. The types' comments name the
  launcher (they move every predicted address but the VestingVault's).
- **Findings' statuses are unchanged here.** No master-table row moves; the external audit (AF-48) reviews AF-121 with
  the rest of the round-3 `src/` changes.
- **Off chain:** eventscan, `launch_verify.py` and `portal9-deploy` decode the new event; the keeper and site syncs take
  the signature and topic0 from the deploy-scripts report §12.
- **Mutation:** P21g (the creator in `launcher`'s place) KILLED by hand in a scratch copy (2 of 7 tests fail); the
  runner refuses the portal list without `ARC_RPC_URL`.
- **Checks at the end of the run:** `forge build -D warnings` ok; `make test` 70 suites, 688 / 688; `make sizes` ok
  (Portal 21,254, margin 2,746; LaunchMath 13,070; PartsFactory 22,930, 1,070); `make pytests` 323 / 62 / 6 / 18;
  `check-reqs --strict` PASS (119 / 119; 32 / 32 amended); `make mutate-check` 458 valid; pymutate 229 valid; `make audit-index` 830 rows, 0 misses. New
  index rows: `AUDIT_TEST_INDEX.md` §29 (7).

### 2026-10-19 (am-1) — the P9 audit final changes, run A5b: J11's address key (AF-120)

Source: the dev team's run-A5b brief (2026-10-19; M may veto), fixing run A5's finding 1; row AF-120 of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.10. Branch `portal9/audit-final-1`, after `2b97d8d8`; not
pushed; the tag `portal9-audit-2026-10-14` not moved, no new tag. **`src/` changed** for this fix only. Commits:
`6e6ce852` (the fix, tests, tools, mutant P21f), `742bd557` (spec v2.32), `7085e7c4` (register DR-C-102), `c6459ef5`
(hand-off docs), `80d3c884` (the types-file comments reverted), `09481f84` (the deploy-scripts report §11), and this
records commit.
- **Contracts:** AF-101 keyed a contract launcher's token, escrow, locker and hook on `payout.wallet`, so a third party
  could take any wallet's announced addresses (an EOA's too) and make its launch revert `TokenSaltUsed`. Now the
  address key is always the launcher (`msg.sender`, or the permit signer) and the payout wallet is the creator of
  record only. EOA and permit addresses unchanged. Spec v2.32 R-CR-1b, R-POR-10, §5 steps 4, 5, 9 (and J10's measured
  latch in §5 step 12 and R-HOOK-7).
- **Findings' statuses are unchanged here.** No master-table row moves; the external audit (AF-48) reviews AF-120 with
  the rest of the round-3 `src/` changes.
- **Off-chain predictors:** the views' first argument is the launcher; `tools/mine-hook-salt --launcher`; AF-101's
  wallet flags refused. The keeper and site syncs follow (the deploy-scripts report §11).
- **Mutation:** P21f (the wallet key again) KILLED by hand in a scratch copy (5 of 8 AF tests fail); the runner refuses
  the portal list without `ARC_RPC_URL`.
- **Checks at the end of the run:** `forge build -D warnings` ok; `make test` 70 suites, 683 / 683; `make sizes` ok
  (Portal 21,225, margin 2,775; PartsFactory 22,930, 1,070); `make pytests` 322 / 61 / 6 / 18; `check-reqs --strict`
  PASS (119 / 119; 32 / 32 amended); `make mutate-check` 457 valid; pymutate 229 valid. New index rows:
  `AUDIT_TEST_INDEX.md` §28 (6); one §27 row repointed (the AF-101 resolver test is gone).

### 2026-10-19 (am) — the P9 audit final changes, run A5: audit round 3 (`R3`)

Source: M's run-A5 brief; `R3` (Andrew's heavy pass, round 3) and M's rulings on it, every R3 recommendation taken
(2026-10-19); rows AF-100…AF-119 of [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.10. Branch
`portal9/audit-final-1`, after `5a2a0f3c`; not pushed; the tag `portal9-audit-2026-10-14` not moved, no new tag (A6).
**`src/` changed** (the no-`src/` rule ends for AF-100…AF-103 only). Commits: `62d6ba50` (§4.10 rows), `c3981e95` (AF-100), `be84bdbb` (AF-101), `d30d1d1e` (AF-102), `bf45a47a`
  (AF-103), `b3982be3` (AF-104), `29089c6a` (AF-105), `546ff088` (AF-106), `d82c841c` and `52a045c9` (AF-107),
  `13155653` (AF-108), `2de0473c` and `be43191b` (AF-109), `250cf1fb` (AF-110), `686712d9` (AF-111), `6c748904`
  (AF-112), `f906ad04` (spec v2.32), `479635e7` (register), `9cd176d0` (hand-off docs), and this records commit
  (the §4.10 statuses, §1, `AUDIT_TEST_INDEX.md` §27, `AUDIT_CHANGELOG.md` (am), this log).
- **Contracts:** J10 (DL25) the opening buy may cross the bond (`BundleCrossedTheBond` removed; the latch, measured:
  the next block's first public swap); J11 (DL26) a contract launcher's WALLET launch names `payout.wallet` as creator
  of record and `_predict`'s key (`ContractLauncherWithoutWallet` for a zero wallet or a SPLIT; IDENTITY unchanged);
  a rejected takeover's fee goes to the router; the Zap's amount error. Spec v2.32 §0.24; register DR-C-101…DR-C-105.
- **Accepted, no code:** dust sells in second 0 (R-HOOK-5, DR-C-104), measured.
- **Findings' statuses are unchanged here.** No master-table row moves; the external audit (AF-48) reviews the new
  `src/` changes with the rest.
- **Deploy tooling:** dRPC retired (DR-OPS-41); the `stdjson` job's `AUDIT`; `canary-trade-usdc --simulate` as the
  deploy-day dry run; the freshness extension after bundle 1 (DR-D-48); §6.3's script bounded.
- **Not run:** `make ci`, the fork suites and AF-110's rehearsal-fork test (no `ARC_RPC_URL`); the new forge mutants
  (listed, valid). The `.anvil` rehearsal set predates the new bytecode (the next rehearsal regenerates it).
- **Checks at the end of the run:** `make test` 70 suites, 679 / 679; `check-reqs --strict` PASS (31 / 31 amended);
  `make audit-index` 817 rows, 0 misses; `make pytests` 322 / 61 / 6 / 18; `make mutate-check` 456 valid; pymutate 229
  valid. New index rows: `AUDIT_TEST_INDEX.md` §27 (19); four rows renamed (AF-100).

### 2026-10-17 (al-4) — the P9 audit final changes, run A4: the last AF-86 fixes and the keeper / site records

Source: M's run-A4 brief; rows AF-86 (16)…(19), (K-B4), (K-B5), (S-C3), (S-C4) and §3.2 row 12 of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md). Branch `portal9/audit-final-1`, after `cbcd0e7d`; not pushed.
**No `src/`, `script/` or `test/` change.** Commits: `fa7ec6d5` (item 16), `9cba1013` (item 17), `30462ab9` (item
18), `a3d62add` (item 19), `767d7a0a` (item 20, the §4.9 keeper / site rows and §3.2 row 12), and the records commit.
- **Findings' statuses are unchanged here.** No master-table row moves; AF-22's row text is superseded on reload
  (the dev team, 2026-10-17).
- **Deploy tooling:** `canary-trade-usdc` reads the trader's pending nonce (a broadcast, unmined send is MAY BE MINED)
  and the Safe's `nonce()` before every round; the preflight reports an approval whose sha256 is not the config's.
- **Mutation:** new pymutate list `deploytools-af86` (11) and five `deploytools-ra` mutants re-anchored: 16 / 16
  killed, each alone; the tree clean after the run.
- **Hand-off:** `handoff/PORTAL9_DECISIONS_CHANGELOG.md` DR-OPS-01's heading reads three independent services (option
  A struck through).
- **Keeper and site:** runs B4 / B5 (keeper head `c10cc6c6`) and C3 / C4 (site head `6750c798`) recorded DONE with
  their commits; the dev team's rulings they carry: high anomalies page as critical, the site's burst rule is the
  keeper's two-way window, AF-22 on a reload, the severity scale.
- **Checks at the end of the run** (16 GB machine; `make build` / `make ci` not run): `make session-log` ok;
  `check-reqs --strict` PASS (119 / 119; 28 / 28); `make audit-index` 798 rows, 0 misses; `make pytests` deploy-config
  306, eventscan 61, crank replay 6, check-reqs 18; `make mutate-check` 450 mutants valid (pymutate 229 valid). No
  forge test (no Solidity touched). New index rows: `AUDIT_TEST_INDEX.md` §26 (3).

### 2026-10-17 (al-3) — the P9 audit final changes, run A3: the independent review's fixes (AF-86)

Source: the independent review of `portal9/audit-final-1` at `2e9e5ad3` (M's run-A3 brief); row AF-86 of
[`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) §4.9. Branch `portal9/audit-final-1`, after `2e9e5ad3`; not
pushed. **No `src/` change**; one `script/` change beyond comments (`Portal9DeployBase._approvalPath()`, virtual).
Commits: `3e2f0435` (item 1), `e22d05c7` (item 2), `00c1030d` (item 3), `45806629` (items 4, 5, 6, 11, 12), `40791553` (item 7), `30a62c82` (item 8), `5eeb970c` (items 9, 10), `ce9e4cd4` (item 13), `13c8371e` (item 14), `d085c2a0` (item 15), and the records commit after them.
- **Findings' statuses are unchanged here.** No master-table row moves; the review's items are deploy-tooling and
  record fixes, each a sub-row of AF-86.
- **Blockers:** the approval's sha256 is written and read as "0x" + 64 hex digits (forge refused the bare form: every
  broadcasting entry point would have refused on deploy day); solc for `etherscan --verify` resolves on Linux too.
- **Should-fix:** `make mutate-check` valid again (PR1–PR3 re-anchored; PR5 and SB2 new, each killed alone) and run by
  the gate job before its build; `canary-trade-usdc` keeps its resume point on every stop (the trader's nonce read
  around each send), mints only a basket's shortfall, and runs forge's gates in Python (AF-11 freshness, AF-93
  stand-ins, the Safe's nonce 13); `verify_batch` accepts a §6.3-rebuilt batch.
- **Nits:** AF-16's effective margin (about 4.5%); https for `ARC_RPC_URL` unless loopback; the preflight reads its
  config's approval; `--keeper-stopped` removed; each cast send announced; the rotated-out key's claim reverts; the
  AF-42 comment's 28; run A2's leftovers.
- **Keeper and site:** runs B4 (`keeper/HANDOFF.md` "Run B4") and C3 (`SESSION_LOG_SITE.md` (s9)) on their branches,
  in parallel; cited, not awaited.
- **Checks at the end of the run** (16 GB machine; `make build` / `make ci` not run): `make session-log` ok;
  `check-reqs --strict` PASS (119 / 119; 28 / 28); `make audit-index` 795 rows, 0 misses; `make pytests` deploy-config
  303, eventscan 61, crank replay 6, check-reqs 18; `make mutate-check` 450 mutants valid; `AuditFinalGates` 4 / 4,
  `ArgusV6IdentityClaims` 26 / 26, `ArgusV6FullLineInvariant` 22 / 22. Fork suites not run (no `ARC_RPC_URL`). New
  index rows: `AUDIT_TEST_INDEX.md` §25 (17).

### 2026-10-17 (al-2) — the P9 audit final changes, run A2: the USDC canary tool, the signer-key check, the reconcile

Source: [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md), M's rulings of 2026-10-17 (§3.2 row 10) and the dev
team's of 2026-10-17 (row 11). Branch `portal9/audit-final-1`, after run A (`3e647343`); not pushed. **No `src/`
change** (`contracts-portal9/src/` still byte-identical to the audit tag `e1fac943`) and no `script/` change. Commits:
`70f53284` (AF-18), `5e61ffe3` (AF-04), `e2fd5e7d`, `85750818` (AF-83), `08318a59` (register; AF-84), `832245fe`
(the changes file: new rows, §4.8 deploy inputs, the reconcile), `19c70591` (spec v2.31 §0.23), `40a227a7` (hand-off),
and the records commit after them.
- **Findings' statuses are unchanged here.** No master-table row moves (AF-48 still WAITING on the external audit).
- **AF-18:** `tools/portal9-broadcast canary-trade-usdc` sends the three USDC-moving canary buys with cast under the
  forge path's rules (8 rounds one block apart, the fill less 1%, DEPLOY-13 / DEPLOY-15, `--rpc-url arc`); runbook
  12.5 (b) replaces run A's by-hand fallback. 13 tests; not run against Arc.
- **AF-04:** the preflight refuses a signer key that is a Safe owner (offline and live), the deployer, the pauser or
  another role address (DR-D-08 over all three keys). 2 tests.
- **AF-83:** `test_R_ID_3_compromisedServiceRecovery` models three independent services, two breached.
- **The reconcile:** every keeper row (AF-20…AF-29; AF-24b, AF-24c, AF-26b, AF-26c, AF-28b new) and site row
  (AF-30…AF-39, AF-34 (a)…(d), AF-62 / AF-63's copy, AF-94, AF-95, AF-97 with five tokens) marked from the branches'
  own records (keeper `portal9/audit-final-1-keeper` `6941a652`, site `portal9/audit-final-1-site` `38f03c10`).
  AF-28 is DONE in part (the keeper suite green locally at `12da2158`: 689 tests, 688 pass, 1 skipped; no hosted run);
  AF-28b's #1, #2 and #6 are QUEUED for the next keeper pass.
- **Checks at the end of the run** (16 GB machine; `make build` / `make ci` not run): `make session-log` ok;
  `check-reqs --strict` PASS (119 / 119; 28 / 28 amended requirements dated); `make audit-index` 778 rows, 0 misses;
  `make pytests` deploy-config 292, eventscan 61, crank replay 6, check-reqs 18; `ArgusV6IdentityClaims` 26 / 26. Fork
  suites not run (no `ARC_RPC_URL`). New index rows: `AUDIT_TEST_INDEX.md` §24 (16).

### 2026-10-16 (al) — the P9 audit final changes, run A: tests, deploy tooling, runbook, spec v2.31, register

Source: [`P9_AUDIT_FINAL_CHANGES.md`](P9_AUDIT_FINAL_CHANGES.md) (scope final, M, 2026-10-16), from `R2` and M's rulings
of 2026-10-15 / 16. Branch `portal9/audit-final-1` (from `portal9/audit-final-changes` `5656dff7`); not pushed. **No
`src/` change:** `contracts-portal9/src/` is byte-identical to the audit tag `portal9-audit-2026-10-14` (`e1fac943`).
Commits: `963890e6`, `f1d6f3e6` (build and tests), `eab9113d` (deploy day), `16906f6b` (text), `c54676f7` (spec v2.31),
`a5c81a89` (register), `919c1a5c` (hand-off), and the records commit after them.
- **Findings' statuses are unchanged here.** No master-table row moves: the 64 Fixed-pending-verify findings wait on the
  external audit (AF-48, WAITING), and so does the review of `618640bb`. RA-C-1 stays accepted (DR-C-95), its condition
  restated (AF-60, DR-C-97).
- **`R2 runs`' I-15 failure was a harness defect, fixed (AF-41):** the full-line handler took the block-opening tick only
  in its own swap actions; it now takes every launch's at the start of every handler call. Regression
  `test_I15_zapBeforeSwapInBlock_AF41` (fails `bondFalse 1 != 0` on the old handler); `invariant_I_15_bondNeverFalse`
  passes at 512 × 500 (256,000 calls).
- **`make build` passes (AF-40):** three `view` fixes (R2 named two; the compiler then reported a third) and 67
  pre-existing forge-lint warnings that `-D warnings` also failed on, annotated per line (none under `src/`).
- **The four contract Lows of `R2 J8` (AF-60…AF-63) are accepted with reasons, none coded** (DR-C-97…DR-C-100; audit
  package §11); AF-61 is enforced off chain (stage B and the pre-wire check).
- **Static analysis (AF-49):** Slither 0.11.6's reentrancy detectors run on `src/` alone (default recursion limit):
  27 results, no defect (audit package §10).
- **Deploy-tooling Lows (AF-93):** PRE_HANDOFF_DELTA §3 Lows 3, 5 and 9 fixed (`eab9113d`; DR-D-24); the rest accepted.
- **Checks at the end of the run** (16 GB machine; no full cold build, `make build` / `make ci` not run): `make test`
  69 suites, 663 / 663 (at `963890e6`); `forge build -D warnings` passes (incremental); `check-reqs --strict` PASS
  (119 / 119; 28 / 28 amended requirements dated); `make audit-index` 762 rows, 0 misses; `make pytests` 277 + 61 + 6 +
  18; fork suites not run (no `ARC_RPC_URL`). New index rows: `AUDIT_TEST_INDEX.md` §22, §23.

### 2026-10-14 (aj) — the hand-off window: DR-C-95 decided (option D); RA-T-4 closed

Source: M's rulings of 2026-10-13 (DR-C-95, option D) and 2026-10-14 (final); register DR-C-95. **No `src/` change.**
- **RA-C-1, accepted (DR-C-95, option D).** `BOND_READ_RESERVE` stays 204,000. Guaranteed by ≥ 20% (I-16): Universal
  Router routes of one and two hops through a Portal 9 pool. Accepted limits (a revert when the registry uses its whole
  stipend; never a loss of funds): routes of three or more hops, and every Zap sell (spec §15). Site rule: every Zap
  call is sent with a gas limit of at least 2,300,000; UR routes through a Portal 9 pool use at most two hops.
- **Zap buys:** the measured need 198,995 is covered at 204,000 without the 20% margin: a thin-margin case; the site's
  floor applies to every Zap call, buys included (site spec `7c226ee8`).
- **RA-T-4, closed:** the two-hop route needs 160,038 by the direct method (RA-C-1's record), a 27% margin at 204,000.
- **The re-audit's findings are now all dispositioned:** 7 fixed-pending-verify, 4 accepted, 1 closed by measurement.

### 2026-10-13 (ai) — the re-audit of round 2's fixes: RA-C-1 stopped, the tooling findings fixed

Source: `round2/REAUDIT_CONTRACTS_TOOLING.md` (head `e8faa2af`, folded in at `41aa81a6`), M's rulings 2026-10-13 (final).
**No `src/` change.**
- **RA-C-1, STOPPED (DR-C-95, OPEN for M).** Ruling 1, option A: the reserve sized over every first-party path and
  Universal Router routes up to three hops, each by ≥ 20%. Measured on the pinned fork; the method bisects the reserve
  itself against a registry that burns everything, the read failing as well as succeeding.
  - Worst: **841,554**, the Zap's sell paying USDC through three real Arc legs.
  - So the value would be **1,010,000**, above the 350,000 stop. 204,000 stands.
  - Record: `round2/RA-C-1_first_party_tail_measurement.md`; tests: a measure-only patch (`8de7c67a`).
- **Accepted (M):** RA-T-1 (ruling 2: the NatSpec and docs corrected; DR-D-38), RA-T-7 and RA-T-8 (ruling 3: docs;
  DR-D-41).
- **Fixed-pending-verify (`618640bb`):**
  - RA-T-2: `verify_batch` binds every argument (DR-D-39).
  - RA-T-3: loopback only with `_standIns`.
  - RA-T-5: a test and a mutant for each gap.
  - RA-T-6: IPv6 redaction.
  - RA-T-9: the eventscan audit-bound.
  - RA-T-10: decode with replacement.
  - RA-T-11: `prewire --safe-nonce`.
  - All of them DR-D-40, except RA-T-2. Test index §21.
- **Open with RA-C-1:** RA-T-4 (the reserve was not re-decided).
- **Mutants (each alone):** new forge lists `ra-t5-*` and Python lists `deploytools-ra` and `eventscan-ra`; the deploy-gate
  lists whose functions changed were re-run; then the full `pymutate` run (session log (ai)).

### 2026-10-13 (ah) — R2-C-2: the bond-read reserve 204,000 (M's ruling, option A)

Source: M's ruling 2026-10-13 (final) on DR-C-94. **The one `src/` change:** `ArgusV6TaxHook.BOND_READ_RESERVE` 187,000 →
**204,000** and its NatSpec (`b41aa913`): the worst two-hop Universal Router tail 169,752 × 1.2 = 203,703, rounded up to
the thousand. Of the 78 `src/` artifacts only `ArgusV6TaxHook` and `ArgusV6HookFactory` changed (init and runtime);
runtime sizes unchanged (15,429 / 18,354).
- **I-16's guarantee** (the reserve covers the tail after the hook by ≥ 20%) now covers single-hop and two-hop routes
  through a Portal 9 pool, the pool first or last, both token orderings. **Three or more hops are an accepted limit**
  (spec §15): a three-hop route measured 223,732 (token → EURC → USDC → ARGUS, the Portal 9 pool first).
- **Tests (`7aad7604`):** `BondReadMultiHop` (4 two-hop regressions, the margin read from the contract; the three-hop
  measurement, logged only); `BondLatchGasSweep`'s helpers moved into `BondTailFixture`, the pin 204,000 checked against
  the contract. At 204,000: two-hop worst 169,752 (20.17%), P9 last 146,644; C10's 48 layout measurements unchanged
  (155,214, 31.4%); the read threshold ~542,500 buy and sell (was ~525,000); headroom 804,000 (was 787,000).
- **Mutants (`47d9c98a`):** new list `bondreserve` (BR1: 187,000; BR2: 203,000), each killed alone; the hook list and every
  list whose tests cover the bond-read path re-run alone (session log (ah)).
- **Regenerated (`7735dfd6`), rehearsed (`80ea5128`):** the hook init code hash changed: hook salts, the `.anvil`
  predictions, bundles, sidecars and anchor sheets regenerated through the tools; the full local rehearsal re-run
  (runbook §9 (ah)). The production placeholders are unchanged (deploy-day work).

### 2026-10-13 (ag) — audit round 2: the contracts and tooling findings fixed per M's triage

Source: `round2/CONTRACTS_TOOLING_FINDINGS.md` (head `59143672`, PR #151), M's triage 2026-10-13 (final). No `src/`
change (byte-identical to `59143672`, session log (ag)). Commits: `d1722963` (R2-T-1, R2-T-9, R2-T-10's scan item),
`3bd6362a` (R2-T-2), `15297222` (R2-T-4, R2-T-7), `45b8eae6` (R2-T-3, R2-T-5, R2-T-6, R2-T-8; the rehearsal's
planted-lock step), `1b8ae73f` (R2-C-3), then the records and the rehearsal (session log (ag)).
- **Fixed-pending-verify:** R2-T-1…R2-T-9, R2-C-3, R2-T-10's eventscan item and its stale docs (V5.md, TOOLING_D1.md,
  the runbook, this log's VV-4 row, the register, `tools/portal9-rehearsal`'s header, the eventscan README).
- **Accepted (M, 2026-10-13):** R2-C-1 (decision 3, in the contract; DR-C-91), R2-C-4 (DR-C-92), R2-C-5 (DR-C-93),
  R2-T-6's approval (decision 1, procedural; DR-D-34), R2-T-10's other notes (DR-D-37).
- **Open:** R2-C-2, STOPPED (**fixed in (ah)**, the entry above: 204,000). The two-hop measurement (the C10 method, the pinned fork): worst 169,752 (the Portal 9
  pool first, a sell token → EURC → USDC at 450k), so 187,000 covers it by 10.2% (the rule needs ≥ 203,703, i.e.
  204,000). A `src/` change, for M (DR-C-94). The Portal 9 pool last (a buy): 146,644 (27.5%).
- **Naming note (the findings file's stale-doc list):** the change log's "check 14 / 15" for V-A-02 and the nonce check
  are the code's `ok[13]` / `ok[14]` (`_safeChecks`, 0-based): both master rows now name them.
- **Mutants:** `py-mutants/eventscan-r2.json` R2E1–R2E10 and `mutants/canary-devlock.json` CD1–CD12, each alone, all
  KILLED; the Part 4 lists and re-runs in the session log (ag).

### 2026-10-12 (ac) — the 10-08 review reconciled with its original (tests, docs)

- **What ran.** Branch `portal9/vesting-vault` from `dfbe2b19`, not pushed. `948e4efc`: the original review and the
  2026-10-07 findings list copied from the Yoga (`yoga-sources/`); `PORTAL9_OPEN_GATES_2026-10-09.md` not found.
  `e2e957f6`: three tests from the original. Item-by-item comparison: [`RECONCILE_1008.md`](RECONCILE_1008.md).
- **Differences found (the original wins).** B1008-3: the axis is the allocation, as (ab) read it, but (ab) kept the
  assertion the review names as weak; mutant FS1 (cap_g ignores the shares) passed all 21 of (ab)'s fairness tests.
  B1008-8: the named assertion still passed on `TokenSaltUsed`. B1008-9: I3 is defined (D2), built. B1008-11 is not in
  the review. The review's "vault" tests are moot (no executor → vault call). G4's "I4 ruling of 2026-10-08" is not in
  the review (D3 is a recommendation, "M's call" empty).
- **Rows.** B1008-3, B1008-8, B1008-9 updated. Index §16: 14 rows added (49).
- **Mutants** (each alone): I3A, I3B (`takeoverdesk.json`, the runner), FS1, FS2 (new `p4b-fairness.json`, a fork
  suite: by hand in a scratch clone, `--match-test '^test_fairness_' --threads 1`): all KILLED. FS1 against (ab)'s
  version of the file: 21 / 21 pass (survives).
- **I8c.** Not named in the review; by elimination the vault-rewrite guards of its §3; moot on that reading; OPEN (M) to
  confirm (spec v2.30 §0.22 E17; DR-C-87).
- **C10 (Part B).** `3339d39f`: the reserve 187,000 (the one `src/` change); `7cfea54b` / `29514cd0` the layout
  measurement and the test mirror. Row C10; index §17, 12 rows.

### 2026-10-12 (ab) — the 10-08 review's test / CI backlog; item texts and three rulings (docs, tests, tooling)

- **What ran.** Branch `portal9/vesting-vault` from `76d0ef5d`, not pushed. Part 0 (`01cc949d`): the item texts from
  M's 2026-10-11 handoff (§4–§5, supplied in chat; `docs/portal9/inbox/` was empty, so no Yoga original is in the repo)
  and M's three rulings (the Safe holds its canary dev-lock tokens; DR-OPS-35 is M's; I1 moot). Part A: `c2add53a` CI and
  tooling (items 1, 6, 10, 11), `7a89ecc2` unit tests (7, 8, 9), `10bd48ee` the full-line Zap and p4b fork tests (2–5),
  `db5d7f09` the v4 protocol fee fork test (9). No `src/` change: a fresh contracts-only build of `src/` at HEAD and of
  `76d0ef5d` (`git archive`): all 79 artifacts byte-identical.
- **Rows.** Master table: [the 10-08 backlog](#backlog-1008) B1008-1 … B1008-11. Index: §16, 35 rows.
- **Inventory (before building).** Done before: item 4's EXEC-01 PoC at the default allocation (`test_pumpAndHold_*`,
  asserts no profit before 1,200 blocks; extended here to three splits); item 8's used Permit2 nonce (`aadf9129`);
  item 10's generator (`tools/portal9-deploy etherscan`, R17 3e; it had no tests and `make stdjson` did not call it);
  item 7 in part (the existing I-12 fuzz lets cranks share a block only by chance). Not built: item 9's "I3 non-payee
  block" and "reserved-address sweep": neither the repo nor M's summary defines them (closest existing coverage:
  `test_R_CR_7_heartbeat`, `test_R_CR_3b_*`, the R-CR-7 invariant; `test_R_ID_9_emergencySweep`, the vault's sweep tests).
- **Mutants** (each run alone): X37, IC1, IC2, CR1, ZF1 (forge; `make mutate-check` 23 lists, 387 mutants) and ST1, ST2,
  RX1, J8, J20, F1 (python; `pymutate --check` 4 lists, 130): all KILLED. `pymutate` itself cannot run here: its
  deploy-config baseline is red (the 3 stale verify_batch tests, regeneration window), so the python mutants were run by
  a scratch runner counting only failures beyond those 3.
- **Findings.** Two new, both OPEN for M (spec v2.30 §0.22 D): **C9**, the Uniswap v4 protocol fee is live on Arc (a
  controller since block 24,430,314; fees up to 0.1% set on Arc pools), and can reach Portal 9 pools: measured, a buy
  pays it on top of the creator's tax and a sell's tax base shrinks; **C10**, `test_fork_BondLatchGasSweep_tailCost`
  fails since (aa)'s metadata change: the reserve 186,000 is 19.83% above the worst tail 155,214, not ≥ 20% (the swap
  sweeps still pass).
- **Checks.** `tools/check-reqs --strict` PASS; `make audit-index` 0 misses; `make mutate-check` valid; `pymutate --check`
  valid. Test counts: `SESSION_LOG.md` (ab).

### 2026-10-12 (aa) — Vesting vault V6: spec v2.30, the register, the runbook and this record (docs, three code exceptions)

- **What ran.** Branch `portal9/vesting-vault` from `b435a2e6` (V0–V5 done), not pushed. Docs plus M's three code
  exceptions: `37fa8810` the `IArgusV6Token` NatSpec (comments only; a contracts-only `--sizes` build: every size
  unchanged; 45 artifacts differ only in their CBOR metadata, 10 of them `src/` contracts); `c5a116a9` R-VV citations in
  the vault and dev-lock tests (comments only, M's 2026-10-12 ruling so `check-reqs --strict` can cover the R-VV rows);
  `7b9a93b8` `test_PH6_buyback_wallet_or_lock_vault_as_the_safe_is_refused` → `test_PH6_buyback_wallet_as_the_safe_is_refused`
  (PH-6 row updated). Then spec v2.30 (`66f046f9`), the register / records / runbook (`ecfa00bb`) and this entry.
- **Rows.** Master table: [vesting vault](#vesting-vault) VV-0 … VV-5, VV-H (the work of (x), (y), (z), recorded here);
  Tooling D1's "Pending" DEPLOY-16 marked built. Index: §15, 75 rows (every test added since the lane removal, the updated
  canary test and the handler probes); §14's four LR-1 rows fixed (their 7-hex SHA was below the checker's 8-40, so
  `make audit-index` reported 4 misses; now `6163ef3f`) and X35 marked killed.
- **Findings.** None opened or closed by an audit. Owner items left open (spec v2.30 §0.22 D): I8c (M); the texts of G2,
  G3, G3b, G3c (M); the Safe's canary dev-lock tokens under the sell-back rule (a gap: no Safe path, no per-tranche step,
  no destination; M and the dev team); the USDC canary buy quote at 12.5 (pre-existing; M and the dev team); the
  regeneration window.
- **Checks.** `tools/check-reqs --strict` PASS (128 R-IDs, 119 / 119 on-chain MUSTs cited); `make audit-index`
  (`check.py --strict`) 0 misses; `make mutate-check` 20 lists, 382 mutants, valid; the preflight suite 52 OK (the
  deploy-config suite 214 run, 211 pass: the 3 verify_batch failures of `V5.md` §7). Counts as the session log (aa)
  states them.

### 2026-10-10 — Tooling D1: twelve owner-ruled deploy-tooling items

- **What ran.** Branch `portal9/deploy-tooling-d1` from `portal9/delta-decided` at `6d54308`; twelve commits
  `adcd894` … `fb2f551`, one per item, plus the docs commit. Not pushed; no PR. Rulings: M, 2026-10-07/08, and the
  2026-10-10 answers (I6's two setup cases; PRICE-1 → I2 → I5 order; the add-on left null; owners/threshold from the
  config; the pause step kept). Rows: [Tooling D1](#tooling-d1); detail: [`TOOLING_D1.md`](../TOOLING_D1.md).
- **Scope held.** No `src/` change; nothing on the lock vault (DEPLOY-16, the canary's `Locked` assertion, eventscan's
  `LockDeferred` pending); no prediction, rehearsal fixture or bundle hash regenerated (the `.anvil` bundles, the
  predicted file and the anchor sheet are pending regeneration); `foundry.toml` untouched (its `[rpc_endpoints]` still
  names third-party RPCs: owner to change at the next settings sign-off).
- **Tests.** Python: deploy-config 209, eventscan 36 (unittest; pytest is not installed here). Forge, one file at a
  time: `ToolingD1GateFork` (new), `ArgusV6DeployConfig`, `SafeVersionsFork`, `SafeProxyCodeFork`,
  `SafeSetupDelegatecallFork`; `forge build script`. Not run (memory): `ArgusV6DeployScripts.t.sol`,
  `IA3DeployChecks.t.sol` (both updated). Counts in `TOOLING_D1.md`.

### 2026-10-09 — Delta D1: seven owner-ruled contract changes; F1 graded

- **What ran.** Branch `portal9/delta-decided`, cut from `codex/argus-portal9-integration` at `0105ca95` (PR #143);
  seven commits `b35efce1` … `f5a8913a`, one per ruling, plus the docs commit. Not pushed; no PR. Rulings: M,
  2026-10-08 (I5, I14, I8a, I8b, I8d, I9, I11) and 2026-10-09 (I8d = option E, LineControl only, no usage tracking;
  I11 by the current payout mode; the I8b test note). Rows: [Delta D1](#delta-d1); detail:
  [`DELTA_D1.md`](../DELTA_D1.md).
- **Per item** (ruling, change, files and lines at `f5a8913a`, tests):
  - **I5** — `MIN_PRICE_READ_GAS_CAP` 120,000 → 150,000 (`src/ArgusV6QuoteRegistry.sol:37-40`, setter NatSpec
    `:375-378`; interface `:77`, `:189-190`). Tests: `test_DeltaD1_I5_priceReadGasCapFloor150k` (new);
    `test_R_QR_3_priceReadGasCapSetter`, `test_R_QR_3_guardFollowsNewCap` (updated to the new floor).
  - **I14** — `BOND_READ_RESERVE` 60,000 → 186,000 (`src/ArgusV6TaxHook.sol:97-101`). Measured on the Arc fork through
    the real Universal Router: worst tail after a real bond read **154,884** (an EURC sell at a 450k limit; a buy to a
    fresh holder 140,932); × 1.2 = 185,861. Tests (`test/fullline/fork/BondLatchGasSweep.t.sol`): `urEurcBuy`,
    `urEurcSell` (every limit from the lowest passing one to 700,000 in 2,500 steps: no revert; no read below 522,500
    / 525,000, refresh + latch from there), `tailCost` (the measurement, reproducible), `registryKeepsEverything`
    (I-16 with the real bytecode). The reported 402,920–432,920 window did not reproduce on this fixture before the
    fix (a real read hands back most of its stipend); the I-16 worst case did fail (`DELTA_D1.md`).
  - **I8a** — `wire` refuses a repeated address among its ten: `DuplicateWiredAddress` (`src/ArgusV6Portal.sol:222-242`;
    interface `:79-80`). Test: `test_DeltaD1_I8a_wireRefusesDuplicateAddresses`.
  - **I8b** — `-SafeCast.toInt256(amountIn)` (`src/ArgusV6Portal.sol:7`, `:648-651`). Plain `launch` reaches the cast
    and reverts `SafeCastOverflowedUintToInt`; the permit paths reject the amount earlier (the full-total pull: USDC
    `ERC20InsufficientBalance`, Permit2 `TRANSFER_FROM_FAILED`). Tests: `test_DeltaD1_I8b_openingBuyAmountIsCheckedCast`,
    `test_DeltaD1_I8b_hugeOpeningBuyRejectedBeforeTheCast`.
  - **I8d** — `correctDexFactoryKind` (`src/ArgusV6LineControl.sol:18-22`, `:85-99`; interface `:21-26`, `:36-37`,
    `:69-75`). Rationale (M): a wrong kind makes every `markPool` through the factory revert, so it was never used.
    Tests: `test_DeltaD1_I8d_correctDexFactoryKindOnce`, `test_DeltaD1_I8d_markPoolAfterKindCorrection`.
  - **I9** — paused at construction (`src/ArgusV6LineControl.sol:31-39`; interface `:29-30`, `:41`). Tests:
    `test_DeltaD1_I9_constructorStartsPaused`, `test_DeltaD1_I9_freshLineLaunchesOnlyAfterSafeUnpause`; six setups
    now unpause explicitly (list in `DELTA_D1.md`).
  - **I11** — `IdentityLaunchNotTakeoverEligible` (`src/ArgusV6TakeoverDesk.sol:160-166`; interface `:39-44`,
    `:114-115`). Test: `test_DeltaD1_I11_identityLaunchNotTakeoverEligible`; nine p2b / p3 tests updated (names kept).
- **F1 graded and added** ([row](#f1)): Low; Fixed-pending-verify by I5. It had been open since 2026-10-07 without a
  row, so the master table's "0 Open" never counted it.
- **Sizes** (runtime, before → after): Portal 22,279 → 22,694; LineControl 1,878 → 2,342; TakeoverDesk 9,643 →
  9,806; QuoteRegistry 13,688 → 13,664; TaxHook 15,425 → 15,429; PartsFactory 22,992 (unchanged, the largest). All
  under 24,576 and the 24,000 gate; contracts-only build with `-D warnings` clean.
- **Checks.** Test groups run one at a time (the machine cannot compile the whole project at once): see
  `DELTA_D1.md` "Test runs". `make ci` was not run (it compiles everything at once).
- **Not in this delta (blocked on the lock vault):** I1 vault guards, I8c, lock terms. **Open for the tooling window:**
  predictions and pins, the Safe bundle's pause, the event scan (`DexFactoryKindCorrected`; the constructor's pause
  event), the site's bond-read headroom (660,000 → 786,000) and ABIs, spec text (`DELTA_D1.md`).

### 2026-10-07 (k) — M's ruling on the two (j) questions; Potato hand-off (docs only)

- **What ran.** Branch `codex/argus-portal9-integration` on `a28b652c`; docs only.
- **Ruling (M, 2026-10-07):** both (j) questions stay logged, not fixed: **J-R2-SC** (Medium, pre-existing: forge
  never verifies `safeCreationTx`) and the (j) Low "the canary path trusts the predicted file's line and Portal on a
  direct `forge script` run". Instead, **the tool-first rule**: never run the forge deploy, bundle or canary scripts
  directly; go through `tools/portal9-deploy`; the only direct `forge script` runs are the ones the tool has no
  subcommand for (the stage A and B simulations and broadcasts, the canary trade and crank, the read-only canary
  status), listed in `DEPLOY_RUNBOOK.md` §3, in order, with no config or predicted-file change in between (before
  stage A: restart from step 1; after a stage A or B broadcast: stop, tell M; §8 updated to match). It
  overrides §4 and §5.3 of the deploy-scripts report where they differ. Runbook §6 and §8: a canary batch revert is
  regenerated (12.2) only while no canary has launched; otherwise stop and tell M.
- **Also (M, 2026-10-07):** the CTO monitor ships in a follow-up PR, not in #144.
- **Correction to (j)'s wording of the canary Low:** on the Safe path the exposure is the seed approvals and the
  canary-fund amounts, bounded by what the Safe holds; on a direct `CanaryPortal9Trade` run it is the trader's balances
  of the canary quotes (its canary fund plus its USDC gas) (`_requirePredictedMatches` checks chain, deployer,
  Safe and lock vault, not the Portal; runbook §1 row 17).
- **Docs:** `DEPLOY_RUNBOOK.md` (rule at the top and in §3); new `docs/portal9/POTATO_HANDOFF.md`, the single entry
  point for Potato across PRs #143, #144 and #142, fact-checked by fresh read-only reviewers (round 1: 4 High, 10
  Medium, 11 Low; round 2: 0 High, 4 Medium, 10 Low; round 3, targeted: 0 High, 2 Medium, 6 Low; all fixed or reworded). No `contracts-portal9/`,
  `script/` or `tools/` change; no forge or anvil run.

### 2026-10-06 (j) — M's rulings 1–5: forge gate pins Arc's values; preflight rulings; rehearsal with the real keeper

- **What ran.** Branch `codex/argus-portal9-integration` from `9c659ef9`: `50f0ccbe` (rulings 1–4), `77e8f3b3` (round-1
  fixes), `f39d6f95` (round-2 fixes), `dd6e3509` (round-2 verification fixes), `0d9884a9` (a test), then docs. **`script/`
  changed; no `src/`, `foundry.toml` or `lib/` change** (compiler settings frozen).
- **Ruling 1:** `script/Portal9ArcConstants.sol` is generated by `python3 tools/deploy-config/arc_constants.py
  --write-sol` (drift fails `make ci`'s pytests). `_requireArcPins` (every entry point: `_requireReady`, both
  predictions, `Portal9SafeBundle`) pins chain id 5042, PoolManager, PositionManager, Universal Router, `deploy.usdc`,
  `quotes.USDC.address`, the CREATE2 deployer, the ARGUS exception and every `safeChecks` row (whole canonical rows);
  the canary's `PERMIT2` is the generated constant. `_requireMeasuredPins` (the Safe bundle, the canary scripts) pins
  every measured value the bundles send. `_requireLineIsPredicted` (the bundle) binds the predicted line to the config.
- **Rulings 2–4 (preflight):** teamWallet = Safe admitted (it always was; now tested and in the runbook); live
  `measuredAtBlock` at most 170,000 blocks below the head, `measuredAtBlockMaxAge` may only lower it; new input
  `addresses.identityColdSigner`: one of the 3 signers, never a role key or hot key (offline) or a Safe owner (live).
  The committed config now refuses with 13 problems offline and 14 with both RPCs (anvil 20).
- **Review:** round 1 ×2 (forge gate; preflight), round 2 ×2 (verify + sweep; attacker), then two verifications.
  Mediums fixed (master table). **Open:** forge does not verify `safeCreationTx` (pre-existing; question for M). Lows
  logged, not fixed: the canary path trusts the predicted line and Portal when forge runs directly (bounded by the
  seed approvals; the tool re-predicts first); MultiSendCallOnly is a literal in `CanaryPortal9.s.sol` (tests only);
  stage B trusts the predicted file's line ((i) Low 1, linked build cannot recompute it); `priceVenues` /
  `dexFactories` order is exact in forge, any order in Python; freshness is checked at the preflight only.
- **Gate:** `env -u ARC_RPC_URL make ci`: exit 0 at `50f0ccbe` (575/575), `77e8f3b3` (577/577), `f39d6f95`
  (577/577), `dd6e3509` (**578/578**); pytests `tools/deploy-config` 158 → 170 → 172 → 173 (174 at `0d9884a9`), eventscan
  33. `ARC_RPC_URL=https://5042.rpc.thirdweb.com make ci-fork` at `0d9884a9`: **146/146**. `FOUNDRY_PROFILE=ci make
  fullline-invariants` at `0d9884a9`: **18/18**, 512 runs × 500 depth.
- **Mutation:** forge, the new gate checks (G21–G63, E1–E4) at `0d9884a9`: **47/47 killed**. Python, every list at
  `0d9884a9`: 127, **125 killed, 0 survived, 2 equivalent** (D13, F21, as before). See
  [`AUDIT_TEST_INDEX.md` §12](AUDIT_TEST_INDEX.md#j).
- **Ruling 5, rehearsal:** `tools/portal9-rehearsal all` on a fresh loopback anvil fork at 23,926,200 with
  `REHEARSAL_KEEPER_ROOT` = `argus-portal9/keeper` `c5adaba8`, node 24.21.0: **exit 0, all 22 steps**; the crank step
  passed with **the real keeper driver** (30 passes, 7/7 launches, every duty proved, 0 refusals), no
  `CanaryPortal9Crank` fallback; `nonce()` 13; `.anvil.*` restored byte for byte. Runbook §9 (j).

### 2026-10-06 (i) — recorded rulings; pre-handoff Lows fixed; three review rounds

- **What ran.** Branch `codex/argus-portal9-integration` from `97536097`: `b55e7cf9` (root SESSION_LOG.md frozen, guard),
  `e2bd300d` (Lows), `6b67010f` (round-1 fixes), `0978d753` (round-2 fixes), then docs. **No `src/`, `script/`,
  `foundry.toml` or `lib/` change** (`git diff --stat 97536097..HEAD -- contracts-portal9/` lists only the Makefile), so
  no `ci-fork` or invariant re-run (as instructed).
- **Rulings recorded (M, 2026-10-06), docs only:** identity signers option A (runbook §1 row 9: one Potato signing
  service holds 2 of 3 keys, the third cold; accepted risk: until split, one compromised service can sign any claim;
  **GOV-02 was accepted on a 2-of-3 independent set, so the external auditor must be told**); the X/GitHub verification
  in front of the service is Potato's; the sell-back returns to the 12.1 funder (§6.1); the site e2e tests are the
  evidence for the panel sell path, plus one live drive by hand (§6.2, step 12.13). The root `SESSION_LOG.md` is frozen;
  sessions log in `docs/portal9/SESSION_LOG.md`, and `make ci` fails otherwise.
- **Lows fixed** (delta report §3 numbering): 8, 11, 12, 13, 14 (keeper / canaryTrader = deployer), 15 (proposedValuesHold;
  pin above head), 17, 20. **Left**, with reasons: [master table](#pre-handoff-i) and `outputs/argus/PR143_BODY_2026-10-06i.md`.
- **Review:** round 1 ×2 (code; guard + docs), round 2 ×2 (verify; fresh sweep), round 3 ×1 (targeted). Round 1: one
  High (CI guard) and two Mediums; round 2: two Mediums; round 3: Lows only. All Highs and Mediums fixed. Round-3 Lows
  logged, not fixed: the predicted file is read without the duplicate-key hook (forge likely last-wins too); `etherscan`
  / `etherscan-launch` take constructor args / the Portal address from the predicted file unchecked (verification
  inputs only); a missing or unreadable config file is a traceback, not a REFUSED line (fails closed); a bad
  `--rpc-url` in the preflight is reported as a config-shape problem. Round-3 runbook Lows were fixed (docs).
- **Mutation:** `py-mutants/deploytools-i.json`, 52 mutants on the new guards; the final full run of both lists: see
  [`AUDIT_TEST_INDEX.md` §11](AUDIT_TEST_INDEX.md#phi).
- **Gate:** `env -u ARC_RPC_URL make ci` at `0978d753`: exit 0, **562/562** (61 suites), size gate OK, audit-index 398,
  pytests `tools/deploy-config` **158** (114 + 44), eventscan 33; session-log guard green.

### 2026-10-06 (h) — pre-handoff audit of the deploy and verification tooling

- **What ran.** Branch `codex/argus-portal9-integration` from `9da470ef`; fixes in `428a9dfb`. Report:
  [`PRE_HANDOFF_DELTA_2026-10-06.md`](PRE_HANDOFF_DELTA_2026-10-06.md).
- **Delta since G-IA (`f6989e76`):** 14 files; on-chain code 0, deploy scripts 0 (`git diff --quiet f6989e76..9da470ef --
  contracts-portal9/` exit 0); 4 deploy/verify tool files, 2 CI, the rest docs.
- **Portal 8, read live at block 24,639,000 (two public RPCs agree):** its PoolManager is `0x8366…0951`, the FeeRouter's,
  so forwarded 6909 claims are redeemable. Treasury Safe `0x1D79…767f`: v1.5.0, threshold 3, 4 owners, nonce 0, no
  module or guard. Runbook §7 and §1 row 18 updated. Key holders stay a Potato input.
- **Review:** three rounds of fresh reviewers (3, then 2, then 1). **No High. 8 Medium, all fixed** (master table,
  [pre-handoff](#pre-handoff)); Lows fixed or logged (report §3). Every fix has a regression test:
  [`AUDIT_TEST_INDEX.md` §10](AUDIT_TEST_INDEX.md#ph), 45 rows. Gate change in `script/Portal9DeployBase.sol` only
  (`_addr`, check 12); no `src/`, `foundry.toml` or `lib/` file changed.
- **Mutation of the deploy-tool guards (new):** Python 53 (51 killed, 0 survived, 2 equivalent); Solidity gates
  `deploygates` 20 (19 killed, 0 survived, 1 equivalent). `make mutate-check`: 15 lists, 265 mutants.
- **Gate at `428a9dfb`.** `env -u ARC_RPC_URL make ci`: exit 0, **562/562** (559 + 3 new gate tests; 61 suites; size
  gate OK; R-IDs 107 on-chain MUSTs; audit-index 353 resolved at that commit, 0 misses; pytests `tools/deploy-config`
  **114** (72 + 42), eventscan 33). `make ci-fork` **146/146** (23 suites, 0 HTTP 429), at `9da470ef` and again at
  `428a9dfb`. Full-line invariants under `ci`: **18/18 at 512 × 500**, 256,000 calls each, 0 reverts, 1,648.99 s
  (sources identical to `428a9dfb`'s `src/`). `IA3_003_build_env.sh` exit 0.

### 2026-10-06 (g) — site fork e2e re-run (E2E-ZAP passes); per-launch verification inputs; runbook rulings

- **What ran.** Branch `codex/argus-portal9-integration` from `98414b05`. Nothing under `contracts-portal9/` changed.
  No finding opened or closed; no master-table row changes.
- **Site fork e2e, final (E2E-g).** The `codex/argus-portal9-site-fork-e2e` branch was merged into PR #144 at
  `43247e25`; the tests now live on #144. Re-run at site head `47f8d78e` (the Zap venue decoding and fresh-quote
  fixes), detached in the `argus-portal9-site-e2e` worktree, loopback anvil fork of Arc at 23,926,200, free
  `arc.drpc.org`, fork cache: **7 tests, 6 pass, 0 fail, 1 skip** (the USDC EIP-3009 skip, as before). **E2E-ZAP now
  passes** (buy paying USDC, sell to USDC, sell to the constituents; each fill = the exact preview, each `FeeBooked` fee
  = the preview fee). No site code was edited. The 11 mutants were not re-run. Rows:
  [`AUDIT_TEST_INDEX.md` §9](AUDIT_TEST_INDEX.md) (new column "E2E-g").
- **Per-launch verification inputs (runbook open question 2).** `tools/portal9-deploy etherscan-launch` +
  `tools/deploy-config/launch_verify.py` + **`test_launch_verify.py` (20 new tests; offline, stdlib, a fixture
  recorded from the USDC canary)**: for a launch, the standard-JSON input and the constructor args of its token, hook,
  escrow and locker, read-only from the `Launched` event, the Portal's record and the parts' getters. Per part it
  requires `keccak(creation ++ args)` = the factory's on-chain init-code hash and runtime = `eth_getCode` (immutables
  masked); `--verify` repeats both on solc's recompilation. On the 7 canary launches of a local fork: **28/28
  `recompiledEqual: true`**. Tool tests, not finding tests: no `AUDIT_TEST_INDEX.md` row.
- **Runbook rulings (`DEPLOY_RUNBOOK.md`).** §6.1 / step 12.12: the trader sell-back is by hand in v1 (M), site panel or
  `cast` with Universal Router calldata; the `cast` recipe and the return-to-treasury loop ran on a fork on all 7 canaries
  (each fill = the simulated fill exactly; every balance 0 after). §7: the Portal 1–7 treasury EOA and the Portal 8
  treasury Safe found in the repo and cited; their key holder and owners are Potato inputs; Portal 8 pays its treasury in
  ERC-20; 6909 claims, if any, can be transferred to the FeeRouter and redeemed there (`ArgusV6FeeRouter.sol:66-79`, v4
  `ERC6909.transfer` has no receiver callback) if they are on the router's PoolManager. Forwarding stays post-deploy.
  §9: how `tools/portal9-rehearsal` locates the keeper driver; the `eth_getLogs` failure is routed to keeper step 3b.
- **Gate.** `env -u ARC_RPC_URL make ci`: exit 0, 559/559 (61 suites; size gate OK; R-IDs 107 on-chain MUSTs indexed;
  audit-index 353 resolved, 0 misses; pytests `tools/deploy-config` **72** (52 + 20), `tools/portal9-eventscan/tests` 33).
  Not re-run: `make ci-fork` (146/146 in (e)) and the 512 × 500 invariant campaign; no contract, script, `foundry.toml`
  or `lib/` file changed.

### 2026-10-06 (f) — the deploy handoff pack: runbook, preflight, dry run

- **What ran.** Branch `codex/argus-portal9-integration` from `28788b17`. Added `docs/portal9/deploy/DEPLOY_RUNBOOK.md`,
  `tools/deploy-config/preflight.py` and **`tools/deploy-config/test_preflight.py` (14 new tests; offline, stdlib, a
  stub RPC)**. These are tool tests, not finding tests: no master-table row changes and no `AUDIT_TEST_INDEX.md` row.
  Nothing under `contracts-portal9/` changed.
- **Preflight** on the committed config: REFUSED, 12 problems (9 null addresses, the R12b pin, no signers, no RPC).
- **Dry run** of the runbook on a loopback anvil fork of Arc at 23,926,200:
  - `tools/portal9-deploy check` at Safe nonces 3 and 12 found 240 checks with 0 mismatches (plain) and 26 with 0 (linked);
  - both event scans were CLEAN;
  - `nonce()` was 13 after the unpause.
- **Keeper driver.** `argus-gk` `rehearse-p9.ts` failed (`AllEndpointsFailed` eth_getLogs), so `CanaryPortal9Crank`
  ran instead. Details: `DEPLOY_RUNBOOK.md` §9.
- **Gate.** `env -u ARC_RPC_URL make ci`: exit 0, 559/559 (61 suites; reqs 107/107; audit-index 353 resolved, 0 misses;
  pytests `tools/deploy-config` 52, `tools/portal9-eventscan/tests` 33).

### 2026-10-06 (e) — Q-26-1 closed; the deferred Arc-fork end-to-end tests (site)

- **Q-26-1 (M, 2026-10-06):** no separate USDC/ARGUS Zap buy limitation; the note meant the written v1 **sell**
  limitation (v2.16 R12 Q6, IA2 U-1). Closed in place in spec v2.26 §0.18 (item 4, the Q-26-1 row, header, Appendix A),
  no version bump. New SHA-256 `ff0d93a5…`, 245,291 bytes; `outputs/` copy `cmp`-identical; `check-reqs --strict` pass.
- **Deferred fork e2e: what was deferred, and where.** None of this branch's records (STATUS, `IA_V_C2_REPORT.md`, this
  file, `AUDIT_TEST_INDEX.md`, spec §0/§13, this branch's `SESSION_LOG.md`) defers a fork test. §13 E3b still says
  "the burn-then-take fork test is still needed", but that text is stale: §0 item 9 marks it answered in P1b, and
  `test/p1b/fork/ArgusV6P1bFork.t.sol::test_fork_E3b_burnThenTakeInsideOneUnlock_{EURC,USDC}` exist and pass. The only
  written deferrals are two **site** items in the site branch's `SESSION_LOG.md` (2026-10-06 and (b)): a
  `launchWithPermit` end-to-end through the site's submit path, and router/Zap trading on an Arc fork. M ruled: implement
  them as site tests.
- **What was added:** branch `codex/argus-portal9-site-fork-e2e` `1cd7b2bf` (off `codex/argus-portal9-site` `74edfc0f`):
  `ark-web/lib/fork/portal9ForkE2e.test.ts`, `ark-web/tools/portal9-fork-e2e/run.sh`, `npm run test:fork`. Rows:
  [`AUDIT_TEST_INDEX.md` §9](AUDIT_TEST_INDEX.md). Nothing under `contracts-portal9/` changed.
- **Results (loopback anvil fork at 23,926,200, free `arc.drpc.org`, fork cache, 0 HTTP 429):** 7 tests, 5 pass, 1 fail,
  1 skip. Raw `V4TooLittleReceived` on a Portal 9 pool. Router buy and sell fills equal the preview at the same block and
  `FeeBooked` equals the preview fee. The bond refresh runs at the site's limit (estimate × 1.2 + 660k) but not at the
  bare estimate or at estimate × 1.2. **Fail: a site bug.** `loadPortal9Basket` cannot decode the Aero Lite CL USDC/EURC
  pool's 6-word `slot0()`, and that pool is in the mainnet `zapPoolWhitelist`. With the decoder narrowed (scratch only),
  every Zap assertion passes. **Skip:** USDC EIP-3009 on anvil (Arc USDC precompile); forge covers it.
  Mutation: 11/11 site mutants killed.
- **Regression gate on this branch, after the docs:** `make ci-fork` 146/146 (23 suites, 0 transport errors);
  `env -u ARC_RPC_URL make ci` exit 0, 559/559 (61 suites; reqs 107/107; audit-index 353 resolved, 0 misses).
  Invariants: the 18 full-line tests ran inside `make ci` at the default profile; the 512 × 500 `ci`-profile campaign
  was not re-run (no contract, script, `foundry.toml` or `lib/` change since IA-V-C3's 18/18).

### 2026-10-06 — IA-V-C3: the HTTP 429 re-run, the G-IA evaluation, and the CI compile fix

- **What ran.** Branch `codex/argus-portal9-integration` from `a351c1a5`. Contract evidence at `3cdb0a88` (`make ci`,
  `make ci-fork`, invariants) and `e3e38374` (mutation); neither changes anything under `contracts-portal9/` since the
  pin `3dab81ac` except C2's test fixes. Full record: [`IA_V_C2_REPORT.md` § IA-V-C3](IA_V_C2_REPORT.md#ia-v-c3-g-ia-evaluation);
  raw logs (including `make ci`, the mutation log and `RUN_HEADS.txt`) and a SHA-256 manifest:
  `outputs/portal9-audit-log/ia_v_c3_20261006/`. Public RPC `https://arc.drpc.org` (in `foundry.toml`), read-only, pinned
  blocks, one fork thread; transport-only retries (HTTP 429 / connection reset), none needed. Most fork reads were hits in
  Foundry's local RPC cache, so this says nothing about the endpoint's limits.
- **IA-V-C2 (not entered here before).** Its report (`c562d508`, `a351c1a5`) verified every internal and IA-V/IA-F fix,
  ran `make ci`, `make ci-fork`, the invariants and a fresh 46/46 mutation subset, and left G-IA open on the final review
  and one scratch basket fork test that hit HTTP 429. This entry records C2's statuses in the master table: **32 rows
  Fixed-pending-verify → Fixed**; IA3-004 → Fixed (1 of 3 paths hosted); N6 → Fixed (v2.25 R-LCK-1, `44069382`); V-A-05,
  V-A-08, N7 point at their v2.25 §15 lines. IA3-008 stays Carried; N4 stays Measured.
- **The 429'd suite.** `test/fullline/fork/ArgusV6FullLineFork.t.sol` in a scratch copy with its `isolate` line removed
  (hashes `f58ea494…` → `f55b5f8a…`, exactly C2's): 1 pass, 3 expected `dividends accrued to the holder: 0 <= 0`
  mismatches (basket 106,352,137 gas, as C2's focused retry), **0 transport errors**. The unchanged isolated suite passes
  4/4 (basket 139,726,509, as C2's control). Counterfactual: 57 pass, 13 expected mismatches, 0 unresolved RPC cases.
- **Checks.** `env -u ARC_RPC_URL make ci`: exit 0, **559 passed, 0 failed, 0 skipped, 61 suites**, size gate OK, reqs
  107/107, `audit-index --strict` 353/353 (0 misses), pytests 38 + 33. `make ci-fork FORK_THREADS=1`: **146 / 146, 23
  suites**, 0 retries. `FOUNDRY_PROFILE=ci make fullline-invariants`: **18 / 18, 512 × 500, 0 reverts**, 1,532.64 s.
  `make mutate JOBS=2` (fresh, all 14 lists): **245 generated, 236 killed, 0 survived, 9 equivalent, 0 stillborn**,
  10,846.64 s; `mutation/SUMMARY.md` regenerated with its seed/fork section carried forward and a tool note
  (`killedBy` can under-list killers: A5).
- **G-IA: DECLARED** — all nine criteria met on this branch (table in the report). Criterion 9, the final independent
  review C2 left open: round 1 found 0 Critical/High, 5 Medium, 6 Low, all addressed; round 2 confirmed them fixed and
  found nothing above Low (6 Low, 2 Info, logged in the report; one corrects this entry's sample peak to
  3,425,452,032 bytes). Limits: IA3-005's two flipped PoCs have no measured
  pre-fix red (14 of 16 PoC rows do), a question for M below; IA3-008 carried to the real-vault review. G-IA is not
  GitHub CI, the real-vault delta review, the external audit or live acceptance; all four stay open.
- **CI (separate from G-IA).** The portal9 workflow has run 7 times on GitHub; all **10 gate/invariants jobs** were
  killed 7.9–12.7 min into the cold `forge build -D warnings` ("runner has received a shutdown signal", exit 143), none
  near the 120-min timeout; no test ever ran there. Private-repo `ubuntu-24.04` runners have 2 CPUs / 8 GB RAM (GitHub
  docs). The local cold build took 1,104.6 s; maxrss 9,480,585,216 bytes, peak footprint 3,400,731,600 bytes, 10-s samples
  ≤ 3,425,452,032 bytes, so memory exhaustion is the leading hypothesis, not proven. `3cdb0a88` and `a3a426a4` add swap, a 30-s memory
  log, a forge build cache saved straight after a passing `-D warnings` build, and failure diagnostics to all three jobs
  (`.github/scripts/portal9-ci.sh`); compiler settings and every make target are unchanged. **IA3-004's first hosted
  evidence:** runs 37413573506, 37421090860 and 37443409889 (same-repository PRs, secret empty) each failed the `fork`
  job in 4–6 s with the IA3-004 error.
- **Index.** No new test rows (353 / 49 files unchanged); IA3-004's "no test" line in §2.1 records the hosted runs; §8
  records this run.
- **Questions.** (1) IA3-005's flipped PoCs: accept the missing pre-fix red in writing, or require a port to
  `portal9/ia-3`? (2) Still open: M's sign-off of the v2.25 §15 lines is not recorded in this log.

### 2026-10-06 — Codex continuation integration (pending review)

Base `3dab81ac`, branch `codex/argus-portal9-integration`. No contract source change. Added `arc-chain` to the Portal9 workflow's PR base filter (three original jobs and read-only permission unchanged). Reconciled spec v2.25 and updated README/review guide. YAML structure assertions and diff whitespace check passed; GitHub execution not claimed. Evidence: `CODEX_INTEGRATION_REPORT.md`. IA-V-C2 verdict and independent review pending; no finding status promoted by this entry.


### 2026-10-05 — IA-M2: the IA-F branches merged, and the full gate

- **What ran.** Part A on `portal9/iaf-3`: `2ca3f6e6` (IA-F3b Q1, Q2, Q6; `IA_R3` "IA-F3b follow-ups"). Then on
  `portal9/ia-fixed` from `75feed18` (= origin), `git merge --no-ff` in order: `5c2c8936` iaf-2 (`d0defad5`), `6bd4cb3f`
  iaf-1 (`f5f66c25`), `ca9bd4ba` iaf-3 (`2ca3f6e6`), `ac1733c1` p7-eventscan (`8d6ca669`). **No conflicts**, in docs or
  src. **No IA-F1 test broke under deny-by-default**; no test fix was needed. Then `02ba7e87` (pytests adds the event
  scan), `c01c91e6` (this record), `04a7c19e` (index run commands), and the commit holding this entry. Full report:
  `IA_M2_REPORT.md`.
- **Findings.** The 19 IA-V / IA-F rows above (master table). **New: the index's 271 `--match-test '^name$'` commands
  matched no test under forge 1.7.1** (it matches against `name()`) and exited 0. All were rewritten to `'^name\('`, and
  six sampled each ran 1 test. `check.py` does not run commands, so it could not see this.
- **Gate (merged tree, `forge clean` first; W1 building in parallel, so every forge step ran alone).**
  - **Sizes:** 75 gated, all < 24,000. PartsFactory **22,992** (margin 1,008 to 24,000, 1,584 to EIP-170's 24,576);
    Portal 22,279 (1,721 / 2,297); Token 7,853; TokenFactory 11,806.
  - **Launch gas.**
    - Unit: typical max **11,942,627** (basket SPLIT(10) permit; 57,373 under the 12M target); worst **13,061,875**.
    - Fork: typical max **12,016,053** (EURC SPLIT(10) permit, **TARGET EXCEEDED** by 16,053; 483,947 under the 12.5M
      hard limit); basket 12,011,983 (TARGET EXCEEDED); worst **13,162,923** (1,837,077 under 15M).
    - `p1d`: 11,489,899 / 12,916,768 (`launch`), 11,497,668 / 12,985,458 (permit).
    - **No hard limit exceeded.**
    - Per transaction, the isolated column (the record): buy 202,910, sell 201,494, `crankLiquidity` 671,769,
      `crank` 1,000,871, `crankBuy` 550,439.
  - **`env -u ARC_RPC_URL make ci`:** exit 0; **559 passed, 0 failed, 61 suites**; reqs 107 / 107; `audit-index --strict`
    **342 / 342**; pytests **36 + 33**; 187 s.
  - **`FORK_THREADS=1 make ci-fork`** (`https://5042.rpc.thirdweb.com`): **145 / 146, 23 suites**.
    `test_fork_fullLine_e2e_basket` failed (`EvmError: Revert`, 2,215,250 gas) on a logged **HTTP 429**; re-run alone it
    **passes** (139,726,509 gas).
  - **`FOUNDRY_PROFILE=ci make fullline-invariants`:** **18 / 18, 512 × 500, 0 reverts**, 1,072 s.
  - **Mutation.** `make mutate-check`: 14 lists, 245 mutants, valid. `make mutate JOBS=2` at `04a7c19e`: **245
    generated, 236 killed, 0 survived, 9 equivalent, 0 stillborn**, 11,027 s. `mutation/SUMMARY.md` regenerated, with a
    section naming the seed- and fork-dependent killers:
    - fuzz-only: X20, P26, D13, with seeds;
    - fork-only: Z13, Z16 and Z3-Z9 (0 HTTP 429 in the zap log).
- **Index.** 238 → **342 rows** (48 files): one renamed, 29 reworded, §2.2 (35), §6 (69 Python rows; `check.py` now
  resolves them; negative control exit 1), §5 the mutation table.
- **M's answers recorded.** IA-F1 Q1, Q2; IA-F3b Q1–Q6; the event scan's five. The runbook's event-scan lines were
  added at §5.3 steps 10 and 12.11.
- **Snapshot:** `tools/audit-log/snapshot.sh dca2acad ~/Desktop/"Agent Mac"/outputs/portal9-audit-log/ia-m2`: `audit-snapshot-dca2acad.zip`, **62 files** (docs, 46 test files, 2 Python test files), **531,743 bytes**, sha256 `5b78f7ff4cd7682072c25e609530785228daa553123a99ae99399a13e79f1010`; `MANIFEST.txt` beside it; every index row's home commit is in `dca2acad`. Cut at `dca2acad`, the commit before the one recording this line. The outputs mirror (`outputs/portal9-audit-log/AUDIT_CHANGELOG.md`, `AUDIT_TEST_INDEX.md`) is refreshed from the recording commit.
- **Questions:** `IA_M2_REPORT.md` "Questions" (7).

### 2026-10-05 — P7-EVENTSCAN (W2): the post-deploy event scan

- **What ran.** Branch `portal9/p7-eventscan` from `75feed18`, head `8d6ca669` (`07478dd6` events and topic0 derived from
  `src`, no compile; `d8bc818d` the scan; `8d6ca669` README). Merged by IA-M2 (`ac1733c1`). Source:
  `tools/portal9-eventscan/README.md`.
- **What it is.** IA3-006's open item ("the absence of anything extra"): the checker reads views, mappings cannot be
  enumerated, so the tool reads every log the 17 line contracts emitted over the deploy's range, replays each
  registry, and prints every EXTRA, MISSING, CHANGED and UNKNOWN entry against the set the config implies. Read-only:
  `eth_chainId`, `eth_blockNumber`, `eth_getLogs` only; no key. Exit 0 clean, 1 differences, 2 bad input or an
  unclassified src event.
- **Tests.** 33, offline (a fake transport; fixture logs written by hand from the deploy sequence, not from the expected
  set); decoding checked against `cast abi-encode` vectors; 8 throwaway mutants killed. Live run on real Arc logs (USDC
  over three ranges) proved the RPC path; **no Portal 9 event exists on chain yet (n = 0 for the real population)**.
- **Findings opened / closed:** none (IA3-006's last item now has a tool).
- **M's answers (IA-M2):** the report is committed on deploy day; run at runbook §5.3 step 10 (`--stage configured`)
  and at step 12.11 (`--stage final`); each run twice against two different RPCs; the CTO / recovery dry-runs stay
  read-only; the keccak import from `tools/deploy-config/rpc.py` is fine. IA-M2 wrote the runbook lines.

### 2026-10-05 — IA-F3b (W3): the Safe that hides a module through `setup`'s delegatecall (IA-F3-Q1)

- **What ran.** `portal9/iaf-3` on top of IA-F3: `418119e6` regression first (green by design: it pins the hole), `334352d8`
  `tools/deploy-config/safe_creation.py` + 35 Python tests, `f5022c21` gate check 15 (the Safe's `nonce()`), `3932bce6`
  runbook §3.4 / §5.1 / §5.3, `a074059d` report. Then IA-M2 Part A `2ca3f6e6` (below). Source: `IA_R3` IA-F3b.
- **Finding.** IA-F3-Q1 (Medium, M's grade) → Fixed-pending-verify. A real SafeProxy whose `setup` delegatecall wrote an
  unlinked module passes every on-chain check (mappings are not enumerable), so the fix is off chain: the creation
  transaction must be the factory's `createProxyWithNonce` with `setup`'s `(to, data)` zero/empty or exactly the
  canonical `SafeToL2Setup.setupToL2(<SafeL2>)`, payment 0, and only the expected logs. Check 15 refuses a Safe that
  has executed anything before bundle 1 (0 at stages A and B; `PORTAL9_SAFE_NONCE` elsewhere, unset fails closed).
- **Measured first.** `safe_creation.py --samples`: the 13 real creations on Arc, 13 / 13 decoded and admitted (8
  SafeToL2Setup, 5 none); one carries a 32-byte `0x5afe…` Safe{Wallet} identifier suffix, admitted only in that shape.
- **Checks** (as the report states them): `make ci` at `3932bce6` **547 passed**, 57 suites; `IA3DeployChecks` 37 / 37;
  `test/deploy/fork/*` 32 / 32; Python 35 / 35; `safe-creation` live: committed config refused (null), sample 10
  verified, the same transaction against another Safe refused.
- **M's answers (IA-M2):** Q1 (a): the gate refuses a null `addresses.safeCreationTx` whenever `addresses.safe` is set,
  every stage. Q2: the Python tests (safe_creation, measure, eventscan) run in `make ci`. Q3: the rehearsal's needs at
  the P7-prep re-run. Q4: keep accepting the `0x5afe` suffix. Q5: IA-M2 adds the index rows. Q6: add the hidden-owner
  test, cheaply. **Done in IA-M2 Part A** (`2ca3f6e6`): Q1 (`_loadConfig` and `_requireNonNull`; the offline test drives
  all 12 script entry points against the anvil config, which now carries `"safeCreationTx": null`), Q6
  (`test_hiddenOwnerThroughSetupDelegatecall`), Q2 (`make pytests` in `make ci`; **`measure.py` has 0 unit tests**);
  Part A also fixed two IA-F3b test helpers, `view` over a `pure` override, a `-D warnings` error a warm cache hid.

### 2026-10-05 — IA-F3 (W3): IA-V-A's V-A-02, V-A-07, V-A-08, V-A-09

- **What ran.** `portal9/iaf-3` from `75feed18`: `7d270cda` V-A-02 regression alone (red), `d3bf50de` the fix, `1deb3c45`
  runbook §5.4 and §3.4 / §5.1, `a75643c9` workflow header, `6feb646c` V-A-07, `e66bbf19` report. Source: `IA_R3` IA-F3.
- **Findings.** V-A-02 (Medium) → Fixed-pending-verify: check 14, `extcodehash(safe)` must equal the config's
  `proxyCodeHashes` entry for its singleton's version (measured from each canonical factory's `proxyCreationCode()` and
  equal on all 13 real proxies on Arc). Red first: `[FAIL: next call did not revert as expected]` at `7d270cda`.
  V-A-07 → Fixed-pending-verify (`tools/portal9-deploy` refuses any resolved remapping set but foundry.toml's 8; the
  build-env script covers all 17 contracts, case E). V-A-09 → Fixed-pending-verify (runbook §5.4). V-A-08: the fork-PR
  path recorded as accepted (comment only).
- **The re-scoped controls.** Every "Safe" in `IA3DeployChecks` is now Arc's real SafeProxy runtime over a stand-in
  singleton; the old mock shape is refused. The index rows now say so (IA-M2).
- **Checks:** `make ci` **543 passed**, 57 suites; `IA3DeployChecks` 33 / 33; `test/deploy/fork/*` 28 / 28; build-env
  script exit 0, 17 / 17, E1-E3 refused.
- **Questions:** Q1 became IA-F3b. Q2 (`IA3_003_build_env.sh` in `make ci`): **not answered in the IA-M2 brief; still
  open**. Q3 (index and log rows): done in IA-M2. Q4 (anvil config `safeChecks`): the P7-prep re-run (IA-F3b Q3).

### 2026-10-05 — IA-F2 (W2): IA-V-A's V-A-01 (High) and V-A-03 (Low)

- **What ran.** `portal9/iaf-2` from the local `fe2b10ad` (M confirmed the base): `668f2c5c` fix + regression, `a9c2005b`
  A3, `7067c32e` A7 / A9, `a316f50c` A2 / A4 (fork), `09c8e3fb` I13 / I18 equivalent, `77143667` + `d0defad5` report.
  Source: `IA_R2` IA-F2.
- **Findings.** V-A-01 (High) → Fixed-pending-verify: **deny-by-default**, `ArgusV6Token._update` treats every excluded
  sender (`fromFlag != 0`) as an inflow source, so a `SWEEP` through the PositionManager no longer launders the loan.
  Red / green: the three `test_IAVA_posmSweep…` tests fail on `fe2b10ad` (kept 923,333 / 509,788 / 920,475) and keep 0
  after; fork A2 on Arc's PositionManager the same. Every excluded address enumerated before coding; no path breaks
  safety or accounting. V-A-03 (Low) → Fixed-pending-verify: deduped per account per transaction, not capped (M);
  ≈ 2,232 gas per listed holder per later accrual. V-A-06 closed by construction.
- **What deny-by-default broke: test expectations only** (15 failures, all in non-isolated suites): p1b token and
  escrow isolated; the p8diff harness's `endTx()` taught the new marker; `test_IA2R2b_markedPoolOutflowIsInflowOtherExcludedIsNot`
  flipped into `test_IAF2_everyExcludedSenderIsAnInflowSource` (the index row renamed by IA-M2).
- **Checks:** `make ci` **547 / 547** in 60 suites; full-line invariants 18 / 18, 512 × 500, 0 reverts; fork suites one
  at a time all green except the full-line fork's `e2e_eurc` / `e2e_basket` over the old 12M assert (both under 12.5M;
  IA-M's `bed87b2a` raised the assert). Mutation: inflow 19 / 19 (I13, I16, I18 equivalent), token 3 / 3.
- **Gas / sizes.** Typical launch (unit) 11,942,627 (+17,346); worst 13,061,875; Token 7,853 B (+61), TokenFactory
  11,806 B.
- **Questions:** Q1 (flags 2 and 3 now labels only): IA-F2 recommends keeping them until the post-verify bump; not
  answered in the IA-M2 brief. Q2 (`ArgusV6Escrow.t.sol` isolate header) and Q3 (`e2e_basket` in the threshold update):
  the update was IA-M's `bed87b2a`; both fork flows pass under it at IA-M2 (below).

### 2026-10-05 — IA-F1 (W1): IA-V-B's N1, N2, N3, N5, N7, N8 and IA-V-A's V-A-04

- **What ran.** `portal9/iaf-1` from `75feed18`: `1fcb66df` N1, N2 (CreditProbe, three IAVB tests), A5, N5, N8 (K9);
  `0f213a61` N3 (`IAR1Gas` isolated); `f5f66c25` report. Source: `IA_R1` IA-F1.
- **Findings** → Fixed-pending-verify: N1 (`DonationProbe` matches the exact `WrappedError`, `refusedOther == 0`), N2
  (CreditProbe: quote and token credits in the invariant run, R-ESC-1 asserted across every crank; `q0 = false`
  covered), N3 (isolated gas), N5 (NatSpec, the p4a mock), N8 (mutant K9, killed by unit tests), V-A-04 (A5:
  `inflowTotal() == 0` at the start of every handler call). N7: no change, recorded.
- **Checks:** `make ci` at `0f213a61` **542**, 0 failed; full-line invariants 18 / 18, 512 × 500, 0 reverts
  (`CreditProbe.credit` 10,062 calls, `DonationProbe.donate` 10,325); fork p4a 8 / 8, full-line fork 4 / 4. Mutation:
  locker 9 / 9, hook 3 / 3, executor 34 / 34 (**X20 killed by fuzz only**).
- **M's answers (IA-M2):** Q1: **the isolated gas column is the record** (the warm IA-R1 column stays in IA-R1 as
  measured then). Q2: **the trader-funded credits stay** (no `deal` to the PoolManager).

### 2026-10-05 — AL-1: this change log and the test index

- **What ran.** Docs and tooling only, on `portal9/ia-fix-1` from `3187af01`, after `git fetch origin`. Read W2's and W3's
  work with `git show`, nothing checked out. **`origin/portal9/ia-fix-3` had moved** from the `0840be07` the brief named
  to **`2ea293ed`** (IA-R3c: six commits dated 2026-10-05, on origin); IA-R3c is logged from it. `origin/portal9/ia-fix-2` was
  `63b83f6f` as named.
- **Added.** `docs/portal9/audit/AUDIT_CHANGELOG.md` (this file), `docs/portal9/audit/AUDIT_TEST_INDEX.md`,
  `tools/audit-log/check.py`, `tools/audit-log/snapshot.sh`, `tools/audit-log/README.md`. No change to `src/`, `test/`,
  `script/`, the Makefile, `.github/` or `tools/mutate`.
- **Rows.** Master table: 55 Portal 8 + 20 internal (21 findings). Test index: **234** rows (132 Portal 8 over 46 findings,
  84 internal, 18 invariants) in 39 files.
- **Findings opened / closed:** none. No status changed: AL-1 records.
- **Checks.** `python3 tools/audit-log/check.py` on the index before committing (`--index`, REF = `3187af01`): 234 rows,
  168 resolved at REF, 66 at their home commit (`63b83f6f` 19, `2ea293ed` 46, `54a6a050` 1), **0 misses**, exit 0.
  Negative control: a row naming a function that is not in its file, and one naming a file that does not exist, gave
  exit 1 with both listed. `--strict` at `3187af01` lists the 66 off-branch rows (expected until IA-M).
  **Snapshot** (`tools/audit-log/snapshot.sh HEAD ~/Desktop/"Agent Mac"/outputs/portal9-audit-log`, cut at `d816db63`, the
  commit before the one recording it): `audit-snapshot-d816db63.zip`, **47 files** (11 docs, 36 test files),
  **373,765 bytes**, sha256 `d2cdcd7cc9f3a2da79bebc009afb946350588f8f1a277220d3b2de69872b156e`; `MANIFEST.txt` beside it.
  At that ref 3 indexed test files are absent (`IA2R2Inflow`, `IA2R2Info`, `SafeVersionsFork`) and 7 are archived as their
  pre-fix copy; the manifest names each with the commit holding the copy the index cites. Commits: `d9d33b95` (docs and
  tools), `d816db63` (manifest names pre-fix copies), and the commit recording this line.
- **Questions:** below ("Questions from AL-1").

### 2026-10-05 — IA-M: the merge of the three fix branches, and the gate

- **What ran.** On `portal9/ia-fixed`, after `git fetch`: heads confirmed `ia-fix-1` `8e9f299e`, `ia-fix-2` `8f5e80dd`,
  `ia-fix-3` `c8fdc90c`, `ia-base` `4f507edc`. `git switch -c portal9/ia-fixed origin/portal9/ia-base`, then
  `git merge --no-ff` of the three in order: `863c0a1c` (ia-fix-1), `529a387a` (ia-fix-2), `ed59580b` (ia-fix-3). **No
  conflicts.** The expected overlaps merged automatically with both sides kept: `test/p1c/ArgusV6TaxHook.t.sol` and
  `test/p1c/fork/ArgusV6P1cFork.t.sol` carry W1's `0x28EC` and W2's isolate header; `docs/portal9/REQUIREMENTS.md`
  carries W3's line 3 (v2.24) and W1's line 59 (R-HOOK-1). Then `forge clean`.
- **Integration commits.** (a) `8ffef0f5` Makefile `audit-index` (`check.py --strict`) in `make ci`; the GitHub `gate`
  job's checkout gets `fetch-depth: 0`, since the check resolves each row's home commit and a depth-1 clone has none.
  (b) `d9c4274f` `.gitattributes`: 81 generated files `linguist-generated` (listed in `REVIEW_GUIDE.md` §8). (c)
  `fdf002f5` `REVIEW_GUIDE.md`. (d) this entry, the IA-R2b and IA-R3d entries, the index rows, M's answers.
- **Index at the merge.** `check.py --strict` at `ed59580b`: 234 rows, 232 resolved, **2 misses**: IA-R2b renamed
  `test_IA2R2_007_008_selfCalled…` to `…selfActive…` (`a2e2d828`) after AL-1 indexed it. Both rows renamed here; with
  the 4 new rows: **238 rows, 238 resolved, 0 misses**.
- **Findings:** none opened or closed. GOV-04 → Fixed-pending-verify (M's answer to AL-1 Q7).
- **Launch-gas ruling (M, 2026-10-05; into the post-verify spec bump).** §9.2's 12M for a typical launch is the
  **target** (Q-D7); the hard limits are typical ≤ **12,500,000** and worst ≤ **15,000,000** (≤ 50% of Arc's 30M
  block). Commit `bed87b2a`: `FullLineFlow` (shared by the unit and fork full-line suites) hard-asserts those and logs
  `TARGET EXCEEDED (typical > 12M)` above 12M. Before it, the fork EURC flow failed the old 12M assert (below).
- **Gate (merged tree; `src/` identical at `fe2b10ad` and `bed87b2a`).**
  - **Sizes** (`make sizes`, 75 gated, all < 24,000): PartsFactory **22,992**, margin **1,008** (embeds the locker,
    +607, and the escrow, +9); Portal **22,279**, margin **1,721** (≥ 1,500); LaneExecutor 20,011; HookFactory 18,350;
    TaxHook 15,425; Escrow 14,962; Token 7,792.
  - **Launch gas, unit full line** (`test/fullline/ArgusV6FullLine.t.sol`, isolated; `launch` / `launchWithPermit`):
    USDC WALLET 11,402,344 / 11,385,980, SPLIT(10) 11,830,371 / 11,870,441, IDENTITY 11,366,671 / 11,406,573; basket
    WALLET 11,459,959 / 11,457,896, SPLIT(10) 11,887,987 / **11,925,281**, IDENTITY 11,424,302 / 11,461,167. Typical
    max **11,925,281** (74,719 under the 12M target). Worst case 12,978,969 / 12,966,639 (USDC), 13,016,800 /
    **13,049,251** (basket). `test/p1d/ArgusV6Portal.t.sol::test_launchGas`: typical 11,477,275, worst 12,904,144.
  - **Launch gas, Arc fork full line** (`test/fullline/fork/ArgusV6FullLineFork.t.sol`, block 23,926,200): USDC WALLET
    11,406,898 / 11,425,862, SPLIT(10) 11,856,672 / 11,910,349, IDENTITY 11,392,986 / 11,441,507; EURC WALLET
    11,514,838 / 11,536,003, SPLIT(10) 11,959,992 / **12,003,405** (**TARGET EXCEEDED** by 3,405; under the 12.5M
    limit by 496,595), IDENTITY 11,496,297 / 11,534,586; basket WALLET 11,524,849 / 11,531,934, SPLIT(10) 11,957,331 /
    11,999,359, IDENTITY 11,493,637 / 11,530,514. Typical max **12,003,405**. Worst case EURC 13,116,237 /
    **13,150,287**, basket 13,109,193 / 13,129,359 (1,849,713 under 15M).
  - **What the merge added** (per the reports; code deposit, so the same on unit and fork): IA-R1 ≈ +143k (locker
    +607 B, hook +99 B; 143,257 measured here against IA-R2b's basket SPLIT(10) permit); IA-R2 +243,156 (token
    +1,133 B); IA-R2b +47,091 (token +233 B); IA-R3 none (no `src/` change).
  - **`env -u ARC_RPC_URL make ci`** at `fe2b10ad`: exit 0; build `-D warnings` clean; size gate OK; **539 passed, 0
    failed, 57 suites** (172.6 s); reqs 107 / 107 MUST cited; **audit-index 238 / 238, 0 misses**; 178 s wall.
  - **`make ci-fork`**, `FORK_THREADS=1`, `ARC_RPC_URL=https://5042.rpc.thirdweb.com`, at `fe2b10ad`: 135 / 137 in 20
    suites (750 s): `test_fork_fullLine_e2e_basket` failed on HTTP 429; `test_fork_fullLine_e2e_eurc` failed the old 12M
    assert (12,003,405). At `bed87b2a` (a `git archive` in scratch, the worktree's libs copied in), `--threads 1`: both
    **pass** (2 / 2), the EURC run logging `TARGET EXCEEDED`; the unit full-line suite 6 / 6.
  - **Full-line invariants**, `FOUNDRY_PROFILE=ci make fullline-invariants` at `bed87b2a` (same archive): **18 / 18**,
    512 × 500 (256,000 calls each), **0 reverts**, 1,132 s.
  - **`make mutate-check`**: 14 lists, **243 mutants**, all valid. **Full mutation deferred to IA-M2 after the IA-F fix
    round** (M: IA-V-A found a High in the token, so token / inflow results would be stale). `mutation/SUMMARY.md` not
    regenerated; the IA-R2b Q3 confirmation (killer names for the fuzz-only rows and zap Z13 / Z16) moves with it.
  - **Flipped PoCs** (11 in the index), all pass on the merged tree: the 10 offline ones in `make ci` (`IA1Findings`
    `test_IA1_001_donationBricksLiquidityCrank`; `IA3Findings` `test_IA3_001_donationFreezesLiquidityLane`,
    `test_IA3_002_smallDonationMisreportedAndBookedToLiquidity`; `IA1RegistryFindings`
    `test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap`; `IA2Findings` `test_IA2_003_…`, `test_IA2_004_…`,
    `test_IA2_001_…`, `test_IA2_002_…`; `IA3DeployChecks` `test_IA3_005_requireReadyRefusesANonSafe`,
    `test_IA3_005_requireReadyRefusesASafeWithAModuleAndThresholdOne`) and the fork one in `make ci-fork`
    (`IA3FindingsFork` `test_IA3_001_fork_donationFreezesLiquidityLane`).
  - **Snapshot:** none (M: skipped at IA-M).
- **Disclosure.** While the gate ran, another session's uncommitted edits appeared in this worktree (10:33–10:39:
  `IArgusV6TaxHook.sol` NatSpec, the full-line invariant suite, `MockPositionManager.sol`, `locker.json` K9). They
  postdate the `make ci` and `make ci-fork` runs; IA-M did not commit them, and ran the later checks on a `git archive`
  of `bed87b2a` so they could not affect the results. They were gone from the worktree by 11:17.
- **Questions:** none open from IA-M (M answered: the gas ruling above; `fetch-depth: 0` approved; M gives the push).

### 2026-10-05 — IA-R3d (W3): two follow-ups

- **Branch and head.** `portal9/ia-fix-3`, from `2ea293ed`; head **`c8fdc90c`** (commits `c7989935`, `93a5301a`, report
  `c8fdc90c`). Source: IA_R3 section "IA-R3d". `src/`, `.github/`, `tools/mutate/` and the anvil deploy config untouched.
- **What changed.** Item 1 (M's IA-R3c Q1): the gate (`_safeChecks`) and the checker refuse as a Safe owner every
  `hotKeys` entry and a non-null `canaryTrader` or `keeper` (check 12; `N_SAFE_CHECKS` still 13; a null one is skipped
  and still refused at the canary). Item 2 (Q2): `measure.py --config <path>` (default the mainnet config); `--write`
  and `--safe-only --write` read and write that path, keeping its addresses.
- **Findings:** none opened or closed; IA3-005 stays Fixed-pending-verify.
- **Tests.** `test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty` (offline), `test_IA_R3d_gateRefusesAKeeperOwnerWithHotKeysEmpty`
  (fork, real SafeL2 v1.4.1 proxy), `checkerRefusesEachNewCheck` case 11 changed (keeper as an owner: exactly 1
  mismatch; nulled: 0).
- **Checks (as IA_R3 states them).** `IA3DeployChecks.t.sol` 29 / 29; `env -u ARC_RPC_URL make ci` exit 0, **513
  passed, 0 failed, 50 suites**; `test/deploy/fork/*` `--threads 1` **25 / 25**, 3 suites; `forge fmt --check` clean on
  the 5 changed files; `measure.py --config <scratch copy> --safe-only --write` reproduced the committed `safeChecks`
  and left the committed file's SHA-256 unchanged. No HTTP 429.
- **M's answers** to the IA-R3c questions (recorded in IA_R3): Q1 hot keys ∪ {`canaryTrader`, `keeper`}; Q2
  `measure.py --config`, anvil config filled at P7-prep; Q3 one thread on CI is fine, report CI's first single-threaded
  wall time; Q4 IA-M regenerates `mutation/SUMMARY.md`.
- **Question** Q1 (CI's first single-threaded fork-lane wall time): **M: report it when CI first runs** (recorded IA-M).

### 2026-10-05 — IA-R2b (W2): marked pools, `selfActive`

- **Branch and head.** `portal9/ia-fix-2`, from `63b83f6f`; head **`8f5e80dd`** (commits `e6de5c63`, `a2e2d828`, report
  `8f5e80dd`). Source: IA_R2 section "IA-R2b".
- **M's answers to IA-R2 Q1–Q8** (recorded in IA_R2): Q1 keep the six per-file isolate headers, no project-wide
  isolate; Q2 extend the inflow rule to every pool flagged by `markPool`, not to other excluded addresses; Q3 strays at
  the Zap accepted as part of §15.24, no Zap change; Q4 rename to `selfActive`; Q5 the §7 text goes in the post-verify
  bump, W3 handles the bundle generator; Q6 the `_exclusion` layout accepted, flagged for the reviewer's off-chain review; Q7
  recorded for the post-verify bump, no code; Q8 list side in W2, W3 fixes `mutate.py`.
- **What changed.** Item 1 (IA2-003, Q2): `markPool` writes a third flag, `EXCLUDED_MARKED_POOL = 3`; `_update` treats
  flags ≥ 2 (the PoolManager and marked pools) as inflow sources; no extra storage read. Item 2 (IA2-007, Q4):
  `CreatorClaimed(..., bool selfActive, ...)`, same types and topic. Item 3: `zap.json` keeps its fork suite (without
  it, 7 / 16 killed, Z3–Z9, Z13, Z16 survive; with it, 9 / 9 killed).
- **Findings:** none opened or closed; IA2-003 and IA2-007 stay Fixed-pending-verify.
- **Tests.** `test_IA2R2b_flashFromAMarkedV3PoolCapturesNothing` (red on `63b83f6f`: `1018355 != 0`; green on
  `e6de5c63`), `test_IA2R2b_markedPoolOutflowIsInflowOtherExcludedIsNot`; `test_IA2R2_007_008_…` renamed to `…selfActive…`.
- **Checks (as IA_R2 states them).** `make ci`, `ARC_RPC_URL` unset, at `a2e2d828`: exit 0, **502 / 502 in 53
  suites**, reqs 107 / 107; full-line invariants under `ci` **18 / 18** at 512 × 500, 0 reverts (1,350 s); fork suites
  one at a time, `--threads 1`: p1b 8 / 8, p1c 8 / 8, p2b 8 / 8, `P8DiffLedgerFork` 1 / 1, full line 4 / 4. Mutation
  (`make mutate-check`: 12 lists, 224 mutants): inflow 20 / 20 (21 generated, I16 equivalent; I15 re-anchored, I18–I21
  new), token 3 / 3, zap 16 / 16 with its fork suite. Sizes: Token 7,792 (+233), TokenFactory 11,685 (+234), Escrow and
  PartsFactory unchanged (PartsFactory margin 1,615 on that branch). Launch gas +47,103 (code deposit): typical max
  **11,782,024** (SPLIT(10) permit, 217,976 under 12M), worst **12,905,156** (2,094,844 under 15M); swaps +3 gas.
- **Questions (IA-R2b) and M's answers** (recorded IA-M): Q1 `_exclusion` flag 3 goes in the storage note (done:
  `REVIEW_GUIDE.md` §7); Q2 yes: tokens bought from a marked pool earn nothing later in the same transaction, and this
  goes in the post-verify bump's Q7 text; Q3 the runner's `[FAIL …]` bracket defect (Z13, Z16): IA-M confirms on the
  merged tree whether the new parser names their killers (IA-M gate entry); Q4 the marked-pool fuzz op: IA-V decides.

### 2026-10-05 — IA-R3c (W3): seven follow-ups

- **Branch and head.** `portal9/ia-fix-3`, from `0840be07`; head **`2ea293ed`** (commits `baf09b80`, `90715851`, `3d836c78`,
  `ae80876e`, report `14ac83f7` and `2ea293ed`). Source: IA_R3 section "IA-R3c".
- **What changed.** Items 1–3 (IA3-005): the gate and checker check `extcodehash` of the singleton and of a non-zero
  fallback handler against the config, read the v1.5.0 module-guard slot on every version, and refuse any
  `addresses.hotKeys` entry as an owner (`N_SAFE_CHECKS` 10 → 13). Item 4: runbook §5.3 runs `forge clean` once after the
  clone and asserts `foundry.toml` unchanged from the audit commit before each build. Item 5: `make ci-fork` runs on one
  thread (`FORK_THREADS ?= 1`); forge's `--fork-retries` was measured not to reach `vm.createSelectFork` forks. Item 6:
  `mutate.py` names fuzz-only and invariant killers and refuses fork lists without `ARC_RPC_URL`. Item 7:
  `approvePayoutRequest` is called by no script, tool or bundle (0 files), so no bundle needs IA2-001's third argument.
- **Findings:** none opened or closed; IA3-005 stays Fixed-pending-verify.
- **Checks (as IA_R3 states them).** `env -u ARC_RPC_URL make ci` at HEAD: 512 passed, 0 failed, 50 suites;
  `IA3DeployChecks.t.sol` 28 / 28; `test/deploy/fork/*` `--threads 1` 24 / 24; `make ci-fork` 135 / 135, 20 suites
  (warm cache, 32 s); `make mutate-check` 11 lists, 192 mutants; `forge fmt --check` clean on the 5 changed files.
- **M's answers recorded here** (to the IA-R3b questions): Q1 `forge clean` once after the clone, assert `foundry.toml`
  before each build; Q2 check the singleton's and handler's code hash; Q3 add `hotKeys`, refused as owners; Q4 re-measure
  the anvil config at P7-prep with `measure.py --safe-only`, no change now; Q5 the module-guard slot empty on every
  version.
- **Open questions** (no answer in the sources): Q1 should the gate add `canaryTrader` and `keeper` to the hot keys
  automatically; Q2 a `--config` flag for `measure.py` at P7-prep; Q3 the CI fork lane's first single-threaded wall time
  (to be reported); Q4 who regenerates `mutation/SUMMARY.md` (10 of its 187 KILLED rows name no killer).

### 2026-10-05 — IA-R1b (W1): stale NatSpec

- **Branch and head.** `portal9/ia-fix-1`, from `4909a476`; head **`3187af01`** (edits `6b9b8c4c`, report section `3187af01`).
  Source: IA_R1 section "IA-R1b".
- **What changed (NatSpec and doc text only).** `0x28CC` → `0x28EC` with BEFORE_DONATE named in `ArgusV6HookFactory`,
  `IArgusV6Factories`, `ArgusV6Types`; `ArgusV6Fees`'s crank constants say DECIDED (IA3-007's other half);
  `ArgusV6PriceMath:8` takes IA1-004's rounding wording (IA1-004's other half); a P1b fork comment, the REQUIREMENTS
  R-HOOK-1 row and `INVARIANT_COVERAGE.md:191`.
- **Findings:** none opened or closed (IA1-004 and IA3-007 completed; still Fixed-pending-verify).
- **Checks.** `make ci`, `ARC_RPC_URL` unset: 496 tests, 0 failed; size gate OK (75 gated); reqs 107 / 107; 17:23.
  Sizes: no runtime or init size changed; 51 of 74 contracts byte-identical, 20 differ only in metadata, 3 factories in
  64 metadata bytes. Margins: PartsFactory 1,017, Portal 1,721. No mutation or fork run (comments only).
- **M's answers** to IA-R1's nine questions are recorded in this section (see the IA-R1 entry). No new questions.

### 2026-10-04 — IA-R3b (W3): four follow-ups

- **Branch and head.** `portal9/ia-fix-3`, from `7eb729a4`; head **`0840be07`** (commits `167a1533`, `2f08c40d`,
  `7020861c`, `dc629dd4`). Source: IA_R3 section "IA-R3b".
- **What changed.** The gate admits Safe v1.4.1 and v1.5.0, plain and L2 (version set compiled in), refuses a v1.5.0
  module guard (check 7); the fallback handler must be zero or that version's CompatibilityFallbackHandler (check 8); the
  gate refuses a pauser that is a Safe owner (check 9); runbook §5.3 step 1 is a fresh clone at the audited commit with
  `forge clean`. `safeChecks` written by `measure.py --safe-only --write` (4 singletons, 2 handlers, at block 23,926,200;
  each code hash equals `safe-global/safe-deployments`).
- **Findings:** none opened or closed (IA3-005 follow-ups).
- **Checks.** `make ci` per commit: 501, 505, 506, 506, 506 passed, 0 failed; `test/deploy/fork/*` `--threads 1` at HEAD
  19 / 19 (one HTTP 429 at commit 1, passed after a 60 s back-off); `IA3DeployChecks` 13 → 22.
- **M's answers** to IA-R3's questions as acted on here: Q1 admit v1.4.1 and v1.5.0; Q2 pin the fallback handler; Q3 the
  gate refuses the pauser as an owner; Q6 fresh clone and `forge clean`. IA-R3 Q4, Q5, Q7, Q8: **no answer recorded in
  the sources read.**
- **Questions** Q1–Q5 (cost of `forge clean` before every build; singleton code hash; the hot EOA; the anvil config;
  the module-guard slot on v1.4.1): answered by M, recorded in IA-R3c.

### 2026-10-04 — IA-R3 (W3): deploy and system fixes, docs to v2.24

- **Branch and head.** `portal9/ia-fix-3`, from `ia-base` `4f507edc` with `--no-ff` merges of `ia-1`, `ia-2`, `ia-3`
  (no conflicts); head **`7eb729a4`**. Commits `8828d62f` (spec v2.24 copy, README, REQUIREMENTS, the map's `p5diff:`
  bullet), `67d260e3` (IA3-005), `54a6a050` (IA3-003), `2ef04d74` (IA3-006 and IA2-002's checker side), `a7eebf74`
  (IA3-004), `d02db3b4` (IA-0 Q2). Source: IA_R3.
- **Findings:** IA3-005, IA3-003, IA3-006, IA3-004 and IA2-002 (checker side) → Fixed-pending-verify.
- **Checks.** `make ci` per commit: 486, 497, 497, 497, 497, 497 passed, 0 failed (commit 3 after `forge clean`: a
  `foundry.toml` change alone left stale artifacts with 15 remappings, measured); `bash test/ia/IA3_003_build_env.sh`
  exit 0 (11 s); `test/deploy/fork/*` 11 / 11 (commit 2), 12 / 12 (commit 4); `make ci-fork` final: 97 passed, 12 failed,
  every failure HTTP 429; backed-off rerun 123 / 123, 19 suites. **Stale evidence, not regenerated** (scheduled for the
  P7-prep re-run): 16 / 16 predicted anvil addresses move, 22 Safe-bundle files, the rehearsal log, the anvil config.
- **Questions** Q1–Q8. M's answers to Q1, Q2, Q3, Q6 are acted on in IA-R3b; Q4 (signers before the checker), Q5
  (`tools/portal9-rehearsal` rewrite at P7-prep?), Q7 (desk settings), Q8 (absence of anything extra): **no answer
  recorded in the sources read.**

### 2026-10-04 — IA-R2 (W2): the IA-2 findings

- **Branch and head.** `portal9/ia-fix-2`, from `ia-base` `4f507edc` with `--no-ff` merges of `ia-1`, `ia-2`, `ia-3` (no
  conflicts); head **`63b83f6f`**. Commits `a694a89a` (IA2-003), `06641a48` (IA2-004), `2888f347` (IA2-001), `fd5113af`
  (IA2-002), `41fdb4ee` (IA2-005…009). Source: IA_R2.
- **Findings:** IA2-001…IA2-009 → Fixed-pending-verify (IA2-002 also needs W3's checker side).
- **Checks.** `make ci` per commit: 496, 496, 496, 496, **500 / 500** in 53 suites, exit 0; full-line invariants
  under `ci` 18 / 18 at 512 × 500; `make ci-fork` first run 108 / 122 (12 HTTP 429, 2 the one-transaction class, 1 a
  harness bug, fixed), then every suite green one at a time; flipped PoCs on `ia-base` 0 / 4 (by design); mutation
  inflow 16/16, zap 16/16, feerouter 23/23, basket 16/16, token 3/3 (survivor `inflow:I12` closed by two tests).
  Sizes: Token +1,133, TokenFactory +1,882, FeeRouter +416, PartsFactory 1,615 margin. Launch gas +~243k (the token's
  larger init code); typical ≤ 12M (largest 11.69M), worst ≤ 15M.
- **Decision made in-session (M):** `/// forge-config: default.isolate = true` on four W1 test suites; W2 applied the same
  line to two more W1 fork suites under that decision (six in all; IA_R2 §7).
- **Questions** Q1–Q8 (isolate headers; other flash lenders such as marked v3 pools; strays at the Zap; renaming
  `selfCalled`; §7 runbook text; the `_exclusion` storage layout; same-transaction launches; mutation tooling). Q8 and
  Q5 were taken up by W3 as IA-R3c items 6 and 7. **No other answer recorded in the sources read** (IA-R2b pending).

### 2026-10-04/05 — IA-R1 (W1): the IA-1 findings and the donation freeze

- **Branch and head.** `portal9/ia-fix-1`, from `ia-base` `4f507edc` with `--no-ff` merges of `ia-1`, `ia-2`, `ia-3`
  (`ed544b02`, `e08219dd`, `c7a2b992`; no conflicts, no `src/` change); head **`4909a476`**. Commits `3ab152fe`,
  `85d7b452`, `57854bbf`, `77a1551f`, `51222c8d`, `4a20f80b`, `0ca05796`, `277a66e0`, `4909a476`. Source: IA_R1.
- **Findings:** IA1-001 = IA3-001, IA3-002, IA1-002, IA1-003, IA1-004, IA3-007 → Fixed-pending-verify.
- **Checks.** `make ci` per commit 1–8: 490, 494, 494, 494, 494, 496, 496, 496 tests, 0 failed, size gate OK;
  `make ci-fork`: 112 passed, 11 failed (all HTTP 429), throttled rerun **123 / 123**; full-line invariants under `ci`
  **18 / 18** at 512 × 500, 0 reverts (24 donation attempts, all refused); mutation hook 3/3, locker 8/8,
  quoteregistry 20/20, executor 34/34, portal P26 1/1; `make mutate-check` 13 lists, 211 mutants. Flipped PoCs and new
  tests against ia-base's `src`: each FAILS at its fixed-behaviour assertion (10 listed; the Arc test with
  `DeltaNotNegative(0x3600…0000)`). Sizes: PartsFactory margin **1,017** (embeds the locker), Portal 1,721. Launch gas
  +142,793 (typical 11,140,586); `crankLiquidity` −26,596.
- **Disclosure kept from the report:** commit 1's Arc fork PoC asserted 5 of 5 later cranks execute; on Arc 3 of 5
  legitimately skip; commit 2 corrected it.
- **Questions** Q1–Q9, **all answered by M** (IA_R1, IA-R1b): Q1 a launch-token credit joins the executor's residue;
  Q2 quote above `drawn[LIQUIDITY]` goes to the escrow as income, POSM strays accepted; Q3 IA-M re-measures the size
  gate on the merged tree; Q4 `LiquidityAdded` unchanged, `CreditReturned` stays separate; Q5 `DonationProbe` as a
  second invariant target accepted; Q6 the `MockPositionManager` change accepted for IA-V; Q7 the stale text taken in
  IA-R1b; Q8 the P7-prep re-run regenerates the rehearsal and salts; Q9 IA-V uses a keyed RPC, W3 throttles
  `make ci-fork`.

### 2026-10-04 — Triage: spec v2.24 §0.16

- **What.** M's triage of IA-1…IA-3: 21 findings (20 distinct), severities under IA_SCOPE §9.1 (approved as written),
  decisions and fix owners (W1, W2, W3). Spec copy committed on `portal9/ia-fix-3` (`8828d62f`). Source: §0.16.
- **Severity changes.** IA1-001 = IA3-001 **High → Critical**. IA2-004 kept High ("rule as written; tiny per sell").
  All others as filed.
- **Decisions.** Fix: every Critical, High, Medium and Low; IA3-002 (with IA1-001), IA1-003, IA3-007, IA2-007, IA2-008,
  IA2-009, IA3-004, IA3-006. Document: IA1-004, IA2-005, IA2-006. Carried: IA3-008 (G5). M signs off IA3-003's change
  to the frozen build settings.
- **Unconfirmed items answered:** IA2 U-1 consistent with v2.16 (sells deliver constituents); IA2 U-2 / Q5 accepted
  under §15.17; IA2 Q4 (a 10% holder re-applying blocks a CTO) intended, **added to §15**; IA3 U-1 replay not needed
  before verify; IA3 Q7 `VenueKind.ALGEBRA` a later Safe addition; IA1 Q3 the two-pool band is a sanity check; IA1 Q4
  **§8 gains an off-chain requirement** (the site shows decoded launch details before a `launchWithPermit` signature).
- **IA-0 questions** Q1–Q11 answered (Q2 `measure.py` keeps its fallbacks; Q5 the `p5diff:` bullet reworded in IA-R;
  Q6 `portal9 / invariants` becomes a required check; Q8 AR numbers at the post-verify bump; Q9 severity rule approved).
- **Next, per §0.16:** IA-M merges `ia-fix-1`, `-2`, `-3` into `portal9/ia-fixed`; IA-V (a fresh session) reviews every
  fix's diff, flips every PoC, runs `make ci`, `make ci-fork`, the full-line invariants at 512 × 500, `make mutate` on the
  changed contracts, and the donation and flash attacks on the Arc fork. G-IA passes when IA-V reports no open
  Critical, High or Medium.

### 2026-10-04 — IA-1, IA-2, IA-3: the internal audit of `portal9/ia-base`

All three cut from `ia-base` `4f507edc`, against spec v2.23, severities per IA_SCOPE §9.1, PoCs that pass while the bug
exists (§9.2). No `src/` change.

| Pass | Branch, head | Scope | Filed | `make ci` with the PoCs | Source |
|---|---|---|---|---|---|
| IA-1 (W1, launch path) | `portal9/ia-1` `3471bb2e` | Portal, factories, LaunchMath, TaxHook, Token, Locker, QuoteRegistry, readers, FeeMath, SwapCases, SwapHandshake | High 1, Low 1, Info 2 | 478 / 478, 47 suites (IA-0 baseline 475); no fork test added | `IA1_FINDINGS.md` |
| IA-2 (W2, money path) | `portal9/ia-2` `86f96918` | Escrow, CreatorRegistry, TakeoverDesk, IdentityClaims, FeeRouter, Basket, BasketFactory, Zap, RewardAccounting | High 2, Medium 2, Info 5; 2 unconfirmed | 479 / 479, 45 suites; fork not run (no PoC needs it) | `IA2_FINDINGS.md` |
| IA-3 (W3, system, admin, deploy) | `portal9/ia-3` `c1937550` | LaneExecutor, LineControl, bases, Fees, PriceMath, deploy scripts, CI | High 1, Medium 1, Low 1, Info 5 | 479 / 479, 46 suites; fork: `test/p4b/fork/*` 36 / 36, the IA3-001 fork PoC 1 / 1 | `IA3_FINDINGS.md` |

- **Opened:** 21 findings (IA1-001…004, IA2-001…009, IA3-001…008); IA1-001 and IA3-001 the same bug, found
  independently.
- **Each pass re-checked the Portal 8 rows in its scope in the code** (`IA1_FINDINGS.md` "Portal 8 regression check",
  `IA2_FINDINGS.md` §5, `IA3_FINDINGS.md` "Portal 8 regression check"). Rows a new finding touches: EXEC-02 (the position
  can be stopped from growing: IA1-001), EXEC-05 (a new revert path: IA3-001), GOV-04 (the recommended check not built:
  IA3-005), GOV-09 (holds partly: IA3-005), CREATOR-07 (`markActive` emits nothing: IA2-008), CREATOR-10 (see IA2-001).
  The map's dispositions were not changed; the master table notes each.
- **Questions** (IA1 Q1–Q5, IA2 Q1–Q6, IA3 Q1–Q8): answered in §0.16 (triage entry), except IA1 Q5 (who notes the
  executor-side effect of IA1-001) and IA3 Q8 (IA_SCOPE §7.3 still lists the four moved libraries under IA-3): no
  recorded answer.

### 2026-10-04 — IA-0 (W3): the internal-audit base and its scope

- **Branch and head.** `portal9/ia-base` = `p5-full-line` `4cd3a689` + `deploy-scripts` `6a1d9913` + `p5-diff`
  `95321a22`; head **`4f507edc`**. `src/` diff against the full line: empty. Source: `IA0_REPORT.md`.
- **What.** Every fork test reads `ARC_RPC_URL` through `ArcForkRpc` under a `fork/` directory (2 files moved, 6
  changed); CI split into `gate` and `invariants`; `IA_SCOPE.md` written: 50 `src/` files (5,884 SLOC), one owner each,
  459 function rows, 39 Safe-only functions mapped to §7, the §9.1 severity matrix.
- **Findings:** none (IA-0 reviews no contract code).
- **Checks.** `make ci` (unset) 475 / 475; `make ci-fork` 121 / 121; bare fork run unset 18 / 18 fail at `setUp`; `ci` gate
  457 / 457 (527 s); full-line invariants under `ci` 18 / 18 at 512 × 500 (1,100 s); sizes all < 24,000; launch gas typical
  max 11,334,411, worst 12,527,217 (41.8% of the block); `make mutate-check` 11 lists, 192 mutants.
- **Questions** Q1–Q11: answered in §0.16.

### 2026-09-27 → 2026-10-03 — Portal 8 external audit and the regression map (R15a, R15b, R16a, R16b)

- **The audit.** The Portal 8 external audit of 2026-09-27, extract `outputs/ARGUS_PORTAL8_AUDIT_2026-09-27_extract.txt`:
  52 open findings (High 2, Medium 7, Low 30, Info 13) + 3 accepted whole = **55** (`MAP` §1). Its 270-test harness is
  not on this machine (`HARNESS_PORT_PLAN.md`; still absent 2026-10-05).
- **R15a, 2026-10-03** (`portal9/audit-prep`, `16c1d295`, spec v2.17; `R15A_REPORT.md`). The map: every finding traced to
  its V6 disposition and proving tests. **39 PROVEN** (4 only on `p4c`), **2 PARTIAL**, **1 MISSING**, 7 off-chain, 6 n/a.
  Also found: ESCROW-03 still reproduced on V6 (by reading); GOV-02 not built as the audit approved (2-of-3 signers,
  accepted in §15); HOOK-11 unreachable by any test. Plus `INVARIANT_COVERAGE.md` (8 of 18 invariants with no
  invariant or fuzz test), `MUTATION_COVERAGE.md`, `HARNESS_PORT_PLAN.md`, `AUDIT_PACKAGE_DRAFT.md`, `DIFFERENTIAL_PLAN.md`.
  Questions Q1–Q12, answered in spec v2.19 §0.11 (copy in v2.24): among them Q1 present GOV-02 as replaced by the 2-of-3
  signer set; Q2 **fix ESCROW-03**; Q4 "270-test port green" is a 270-row P / R / K table; **Q5 the harness copy: pending**;
  Q6 the audit goes ahead with the placeholder vault (scoped delta review before G5); Q7 commit the mutation tooling;
  Q12 auditor still to be booked.
- **R15b, 2026-10-03** (`portal9/p5-fixes`; `R15B_REPORT.md`). ESCROW-03 **fixed** (`bdceca1e`, the token excludes its
  own address; mutant `T-SELF` killed by both ESCROW03 tests); HOOK-07 and HOOK-11 tests (`c49889c3`), HOOK-02's
  empty-float test; mutation tooling committed (91 mutants, final 86 killed, 0 survived, 5 equivalent); CI workflow.
- **R16a, 2026-10-03** (`portal9/p5-full-line`; `MAP` header). Recount on the full line: **42 PROVEN, 0 PARTIAL, 0
  MISSING**, 7 off-chain, 6 n/a. EXEC-01/02/03/05 now point at the full line; 18 full-line invariants, one per I-ID.
- **R16b, 2026-10-03** (`portal9/p5-diff`, `0b5302e5`; `R16B_REPORT.md`). Differential tests against Portal 8; HOOK-11's
  clamp edge accepted (v2.20 §15) and its bound pinned by `testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess`.
- **Open from the map:** three *recommended* tests — §3.4 (EXEC-01 literal PoC port; needs the harness), §3.5 (done in
  R15b), §3.6 (GOV-04 deploy check; now IA3-005's gate on `ia-fix-3`).

## Questions from AL-1

1. **`ia-fix-3` moved under the brief.** The brief named `0840be07`; the fetch gave `2ea293ed` (IA-R3c). I logged IA-R3c
   from it and indexed W3's tests at `2ea293ed`. Confirm, or should the IA-R3c entry wait for IA-M?
2. **Status vocabulary for Portal 8 rows.** The five status values have no place for the map's "n/a" (6 rows) and
   "off-chain" (7 rows). I added *Not applicable* and *Off-chain*, labelled Portal 8 only. Keep, or map them to
   *Accepted* with a §14 reference?
3. **Four Info fixes have no test** because they are NatSpec or comments only: IA1-004, IA3-007, IA2-005, IA2-006. Is
   IA-V's diff review the evidence for them, or do you want a test (e.g. a NatSpec grep) per row?
4. **IA3-004 has no committed test.** IA-R3 ran the workflow step's script by hand for its three cases; the workflow had
   not run on GitHub. Should IA-V record the first GitHub run (fork job failing without the secret on a branch PR) as
   the evidence?
5. **"Fails on" is measured only for IA-R1's and IA-R2's flipped PoCs and new tests** (each run on a `git archive` of
   `4f507edc`). IA-R3's flipped IA3-005 PoCs and every other new regression test say "not stated". Should IA-V run the
   whole IA set once against `4f507edc` the same way, so every IA row gets a measured pre-fix failure?
6. **Portal 8 fix commits are "—"** for every row but ESCROW-03 (V6 was written to the requirements; the map records no
   commit). Is that acceptable for the external auditor, or should a later run name, per row, the commit that introduced
   its first proving test (`git log -S`)?
7. **GOV-04's status.** The map says off-chain; §0.16 made its recommended deploy check IA3-005. I left GOV-04 as
   *Off-chain* with a pointer to IA3-005 rather than changing a Portal 8 disposition. Should it become
   *Fixed-pending-verify* with IA3-005?
8. **Unanswered report questions** as far as the sources show: IA-R2 Q1–Q4, Q6, Q7; IA-R3 Q4, Q5, Q7, Q8; IA-R3c Q1–Q4;
   IA1 Q5; IA3 Q8. IA-M should copy M's answers into the matching entries (IA-R2b may carry some).

**M's answers (recorded in IA-M, 2026-10-05).** Q1: logging IA-R3c from `2ea293ed` is fine. Q2: keep *Not
applicable* and *Off-chain* as Portal 8-only statuses. Q3: IA-V's diff review is the evidence for the comment-only fixes
(IA1-004, IA3-007, IA2-005, IA2-006). Q4: IA-V records the workflow's first GitHub run as IA3-004's evidence. Q5: IA-V-C
measures the pre-fix failure of every flipped PoC. Q6: no; keep "—" (built to the requirement). Q7: GOV-04 →
*Fixed-pending-verify* (done in the master table). Q8: IA-R2 Q1–Q8 are answered in IA-R2b and IA-R3c Q1–Q4 in IA-R3d
(both entries above); IA-R3 Q4, Q5, Q7, Q8, IA1 Q5 and IA3 Q8: no answer in the sources IA-M read.
