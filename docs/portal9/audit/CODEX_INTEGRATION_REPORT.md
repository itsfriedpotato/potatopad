# Portal 9 continuation integration — 2026-10-06

Status: in progress; no G-IA declaration in this report. Base: `3dab81aca0862be8262bc2c61ba117fe8b81d718`.

## Scope and evidence

- One workflow with three jobs inspected: `.github/workflows/portal9.yml`. Its PR base filter named only `portal9/**`; consolidated `arc-chain` PRs would not trigger it. Added `arc-chain`; permissions, secrets, actions and job bodies unchanged. YAML parsed with the keeper's installed yaml package; asserted exact two branch patterns and three original job names. `workflow_dispatch` and contents:read preserved. Git diff whitespace check passes. No GitHub job execution claimed.
- v2.25 spec copied from the source document; 55 pre-existing section headings and 110 distinct R-ID references preserved, one new §0.17 added. v2.24 preserved byte-for-byte. Source reconciliation covers 11 existing documents plus opened current contract source. The source SHA is `e0c05fd05b92dc258cf903c2f9dad374e0006e704aac30849e32680319624cce` (234,945 bytes); repository copy byte-identical.
- Reconciled requirement body: gas ceilings, hook bits/donation refusal, all-excluded-sender inflow/dedupe, creator event, locker credit path, Safe runtime/nonce/creation verification, hot-key exclusions, remapping refusal, CI checks and configured/final event scans. Existing risk decisions recorded with source IDs; IA3-008 remains carried to vault review, separate from V-A-06.
- README and review guide now point at v2.25. Guide no longer calls the per-accrual inflow re-checkpoint loop O(1), or limits inflow sources to flags 2/3.

## Review

Independent workflow delta review: IA-V-C2 worker reviewed the full three-line diff and found no actionable issue. Full spec/integration round 1 found three Low precision issues (checkpoint frequency, credit cap, incremental gas); all corrected. Independent round 2 found no Critical/High/Medium and one Low WALLET activity wording issue; corrected against Escrow._claimLeg. Review evidence copied alongside this report. No remaining issue in this delta requires a new product decision. No source contracts changed by this integration step, no Forge campaign started by the coordinator.

## Remaining gates

IA-V-C2 execution/verdict; independent two-round review of new deliverables; real vault integration/delta review; external audit; deployment inputs and keeper rehearsal. Live runtime health and balances were not checked.

Final spec precision correction after round 2: R-ESC-4 WALLET bullet now explicitly limits self-activity to the current epoch, preserving creator-of-record activity for any epoch. No runtime source changed.
