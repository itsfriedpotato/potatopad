# Portal 9 v2.25 / integration independent review — round 1

Reviewer: IA-V-C2 verifier (independent of the spec editor). 2026-10-06. Source contract pin: `3dab81aca0862be8262bc2c61ba117fe8b81d718`.

Scope count: one complete spec delta (`SPEC_v2.25_CHANGE.diff`, 37,311 bytes when reviewed), and one workflow delta (comment plus explicit `arc-chain` PR base target). Provenance: filesystem byte count/full diff read; `git --no-optional-locks -C argus-portal9-w3 diff -- .github/workflows/portal9.yml`.

Compared the delta to the opened IA-M2 report, IA-R1 / IA-R2 / IA-R3 evidence, IA-V-A/B follow-up lists, handoff §4, and the source fixes (token, RewardAccounting, locker, executor, Safe gate, safe_creation.py and deployment helper). This is document/integration review, not a claim that the continuing IA-V-C2 test campaign passed.

## Findings (all Low editorial precision; no Critical/High/Medium)

1. §0.17 said each inflow holder is re-checkpointed once per transaction. The **list entry** is deduped once; the actual checkpoint repeats after each applicable accrual. Requested exact distinction. Code: `ArgusV6RewardAccounting.accrue`, `_listPush`.
2. R-LCK-1 said quote credits return to the LIQUIDITY lane without naming the cap exception. `_refundLiquidity` returns up to `drawn[LIQUIDITY]` through refundBudget and transfers the excess as plain escrow income. Requested explicit exception so the body agrees with the implementation and credit tests.
3. §15 described the 500-holder case as adding about 1.2M gas. The recorded total is 1,202,697; the baseline is 86,685; incremental cost is 1,116,012. Requested “totals about 1.2M”.

The parent editor reports all three corrected in SHA-256 `5addaa77357c505b75b450542e262d7890d45e6d7f888e80262c502e32c05f18`. Round 2 must inspect the final bytes independently; this review does not substitute for that check.

## Workflow delta

Adding `arc-chain` under `pull_request.branches` fixes the missing automatic CI coverage for the intended consolidated PR. It does not widen workflow permissions, disclose secrets to forks, or alter the existing fork-secret conditional. No actionable issue in the opened delta. The original IA-V-C2 pin lacks this target; report it separately from contract verification.

## Limits

No hosted workflow was dispatched. GitHub's three execution paths remain unverified as hosted runs. Local replay of the exact workflow condition exercised 3/3 branches successfully, recorded in `portal9-audit-log/ia_v_c2_20261006/workflow-local.json`.

The real vault, actual deployment inputs, Safe rehearsal, external audit and production keeper operation remain separate gates. No acceptance was invented by this review.
