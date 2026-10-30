Earlier entries are in the root `SESSION_LOG.md` (frozen after `97536097`; never edit it, see `AGENTS.md`).

# Argus Portal 9 — session log (from 2026-10-06 (i))

This branch (`portal9/audit-final-1-keeper`) does not carry the integration log: run B2 (`56a72145`) removed run B's
copy of this file, and the contracts runs copy the keeper's entries into the integration branch's
`docs/portal9/SESSION_LOG.md`. Recreated by run B16 because its instructions asked for its entry here; it holds only
that entry. On merge, append the entry below to the integration branch's log (or drop this file, as run B2 did).

## 2026-10-30 (al-B16) — P9 audit final, run B16: keeper, Andrew's round-7 report (keeper `ec677d77`)

- **Scope:** Andrew's round-7 report (2026-10-28) on keeper `ec677d77`, eight items. Keeper code and docs only; no
  `contracts-portal9/`, no `tools/`; root `SESSION_LOG.md` untouched; no RPC, no mainnet broadcast, no URL on a
  command line; no tag moved or created; nothing pushed. The contracts worktree (`portal9/audit-final-1` at
  `3dbde45b`, run A20) read with `git -C` and `grep` only. Node 24.21.0.
- **Baseline** (`ec677d77`, run B15's record): `npm test` 824 tests, 823 pass, 0 fail, 1 skipped.
- **Commits** (one per item, each with a test that fails before the fix): item 1 `0e052d9e` a failing route candidate
  (an empty v3 fee tier) is skipped and named (`p9:route-candidate-skipped`, warn), the floor and primary alerts
  committed before the candidates are listed; item 2 `68b99660` AF-334: a holder with code is checked with an
  `eth_call` of `token.markPool(holder)` before any dividend (marked instead of paid; an unmarkable pool not paid,
  `p9:unmarkable-pool`), marks planned first, the factory scan one cursor per factory (a launch token's address can be
  known before the deployment, so one one-time backfill from each factory's creation block), 10,000-block windows or
  the official host's serial rules; item 3 `d4b19f7d` keeper-api mounts the webhook file (the frozen-crank watchdog
  delivers); item 4 `63f886da` `p9:quote-unpriced` (critical) whenever `priceUsd` is not ok; item 5 `0e7fb24d` the
  Portal 8 cutover: all-refused sends are a stall, the census caught up by cursor lag (900 launches pass), holder push
  mode's head check a 120-block tolerance, the runbook's phase table of who pushes Portal 8 dividends and the stop
  proof "no crank transaction since `STOP`" (`cutover-compare.ts shadow` `stopProof[]`); item 6 `09105cac` a slow
  per-launch holder rescan (`holders:rescan-added`); item 7 `dbd58bd8` Arc USDC's "Blocked address" is AR-5; item 8
  `6aca4be6` `TwapGuardBandError` names EURC, XAUM and ARGUS at deploy (WETH and GBPA later), as the deploy config;
  record `06dafdba` (`keeper/HANDOFF.md` "Run B16 (2026-10-30)", §6 updated: 96 key patterns in 84 rows).
- **Time to a launch's first markPool candidate** (synthetic model: four factories created 100,000 blocks before the
  deployment, the pool 3,000 blocks after it, 1 s per request): 7 launches 14,948 requests (about 4.2 h) before, 28
  (27 s) after; 200 launches 415,616 (about 4.8 days) before, 28 (27 s) after.
- **After** (`6aca4be6`): typecheck clean; `npm test` 839 tests, 838 pass, 0 fail, 1 skipped (90.8 s). Not re-run:
  `test:a6`, `handoff-check` on the CI fixture, Docker.
- **Found, not fixed:** 13 items in the HANDOFF record (among them: the empty-tier warning is standing; whether the
  old keeper's cranks and dividend pushes share a wallet is Potato's to show with the pre-`STOP` shadow; the
  rehearsal's "six quotes at deploy, GBPA included" is stale against the deploy config; this file's recreation).
