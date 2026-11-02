# Session log

## 2026-11-02: Argus Migrate M1

Built `contracts-migrate/` (ArgusMigration, tests, deploy script), `tools/migrate-snapshot/` and `tools/migrate-checks/` on `feat/argus-migrate`, per the final PRD. Full report: `docs/migrate/M1_BUILD_REPORT.md`.

- Tests: 149 passed, 0 failed, 2 skipped. The 2 skipped are the fork lane: ARC_RPC_URL was unset, so real KAIRO, G1 and G2 were not measured.
- Self-review: no High, 1 Medium (fixed), 8 Low (L-7 fixed, L-1 checked against the Portal 9 token, the rest logged). The PRD's two-round audit gate is still open.
- Blocked on: an RPC URL, and Tolly's factory and FeeLocker addresses.
- Nothing deployed, broadcast or pushed.

## 2026-11-02: Argus Migrate M1.1

Measured real Arc for the first time, fixed round-2 audit findings and added ruling V3's bounds. Full report: `docs/migrate/M1_1_REPORT.md`.

- **M1 is not ready to push.** The PRD file named v1.1 is byte-identical to v1.0, so rulings V1, V2, V4 and V6 were never seen. One Medium (F-1) stays open until runbook step 10 gets its text.
- Tests: 157 passed, 0 failed, 0 skipped, including 6 fork tests on real KAIRO. M1's 38 mutants: 38 killed.
- G2 at block 29,194,401: 3 of 4 assumptions refuted. The factory is the shared Uniswap V3 one; the position stops at tick 198,000; a sell burns nothing itself and the locker later burns 0.8325%. FeeLocker confirmed at `0xE20E4297759597Da75c8998EE76Ec900600aD920`.
- Recovery: net 24,671 to 47,180 USDC, 7 to 9% below the PRD. Runbook step 6's minimum-out can't work at any participation level.
- G1: N+1 shares N's timestamp 49.28% of the time (93.0% if N is first in its second, 4.4% if not).
- Round 2: 0 High, 2 Medium, both addressed. The surplus bound moved from 50% to 20% and needs a ruling.
- 36 contract holders with 14.98M KAIRO remain unidentified, so no KAIRO root can be published.
- Nothing deployed, broadcast or pushed.
