# Site spec windows: session log

This is a separate log for the site-spec branch `portal9/site-spec`. The brief forbids editing any existing file, the
shared `docs/portal9/SESSION_LOG.md` included. The root `SESSION_LOG.md` stays frozen (`AGENTS.md`). Newest entry last.

- **2026-10-12 (s1), `05518943`.** Wrote `SITE_SPEC_FOR_POTATO.md` with Appendix A (errors) and Appendix B (PR #144
  locations) for M's ruling G5. New files only. No forge and no build: selectors and topics come from `cast sig` /
  `cast keccak`. Not pushed. The shared session log was not edited, per the brief.
- **2026-10-12 (s2), this commit.**
  - C10 ruled (`3339d39f` on `portal9/vesting-vault`): `BOND_READ_RESERVE` 187,000, `PORTAL9_BOND_READ_HEADROOM`
    787,000, latch threshold ~525,000 for buy and sell (register DR-C-90 there). §0, §1.7, the checklist, §7 X8 and
    O3 (closed) are updated.
  - `docs/portal9/DISCLOSURES.md` D-1, read from `portal9/vesting-vault` at `256b3821` (added in `7a047eeb`), is quoted verbatim in
    §4 as the final wording. O5 is narrowed: the text is final, and the monitoring is the keeper's (D-1); the placement
    and the live read stay open.
  - Link check re-run.
  - No forge. Not pushed.
- **(s3) 2026-10-13, audit round 2 fixes** (M's triage of 2026-10-13, final). Findings:
  `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` on `portal9/keeper-followup` (Disposition column there).
  - R2-S-1 … R2-S-13, the "stale in the site spec" list, and the contracts audit's R2-C-1 / R2-C-4 (M, decision 3)
    corrected; where each landed: spec §6.3.
  - Every selector / topic recomputed with viem from the vendored ABIs (`recompute-selectors.mjs`): 52 values, 2 wrong,
    1 missing, fixed (Appendix A.3, B.1, A.2).
  - §4's monitoring statement matches the keeper after its audit round 2 fixes (`fd0ed239`).
  - No forge, no anvil. Not pushed.
