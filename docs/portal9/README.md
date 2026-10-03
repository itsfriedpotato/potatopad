# Portal 9 (the V6 line): spec

**The spec is [`ARGUS_PORTAL9_PRD_FINAL_v2.15_2026-10-03.md`](ARGUS_PORTAL9_PRD_FINAL_v2.15_2026-10-03.md), version v2.15.** It is the only source of truth for this build. Its §0.7 answers the P3-fixes and P4c reports' questions, §0.6 the P1d-2, P3 and P4b reports' and §0.5 the P1d-1, P2b and P4a reports'; earlier answers are in its Appendix A.

- **§0 of the spec is the open-items list.** Anything not listed there is decided and is built as written. §13 gives the DECIDED / PROVISIONAL / OPEN status of each engineering item.
- Copied unchanged on **2026-10-03** from `~/Desktop/Agent Mac/outputs/ARGUS_PORTAL9_PRD_FINAL_v2.15_2026-10-03.md` (`cmp` identical). Size 182,496 bytes. SHA-256 `8aa3511f3fb72f9a34156d2b51ec64a247c2429fd0bc943d82411a15fd8bf1c8`.
- Do not edit a spec here. A new version is copied in as a new file and this README is updated to point at it.
- Requirement IDs (`R-HOOK-3`, `R-ESC-7`, …) are stable. Cite them in tests, NatSpec and PR titles.
- **Names the spec does not give** (v2.9 header): the builder names them in each phase and lists every new name in the phase report; once merged they are part of the spec.

**History (not an input to the build):**

| File | Version | Role | Size | SHA-256 |
|---|---|---|---|---|
| `ARGUS_PORTAL9_PRD_FINAL_v2.11_2026-10-02.md` | v2.11 | The Phase 1b-fixes, Phase 1c (P1c) and Phase 2a (P2a) spec, kept for history | 151,436 bytes | `2f125bae9c5fb4aea32d1e5108e9cf857f2bb00e7d5d1387e2ce0f3ab2a3a3aa` |
| `ARGUS_PORTAL9_PRD_FINAL_v2.10_2026-10-02.md` | v2.10 | The Phase 1a-fixes and Phase 1b (P1b) spec, kept for history | 145,886 bytes | `8b24fe4e46c57955d7984716499236a606ccd6bffcd7d1ebeef220e96f7b89ad` |
| `ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md` | v2.9 | The Phase 1a (P1a) spec, kept for history | 142,799 bytes | `5e847aff041e875b5c18e104a3331825a90df4a5ccaa3b8897ac76ca51b660f3` |
| `ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` | v2.8 | The Phase 0 (P0) spec, kept for history | 139,492 bytes | `0e1c66a368c0e42f5f4cd590f79425724340943d0b750bd038560142cce05aa6` |

These are history only and are not in this folder: `ARGUS_PORTAL9_PRD_v2_2026-10-01.md`, its changes addendum, and `ARGUS_PORTAL9_OPEN_ITEMS_2026-10-02.md` (the v2.8 header supersedes all three).

Other files in this folder:

| File | What |
|---|---|
| `REQUIREMENTS.md` | Every R-ID: MUST/SHOULD/MAY, contract, phase, status, kind (`on-chain` / `OFF-CHAIN`), blockers. `tools/check-reqs` reads it and checks it against the newest spec here (by version number, so v2.12 > v2.11 > v2.10 > v2.9). |
| `PORTAL9_P0_REPORT.md` | Phase 0 report (against v2.8): steps, Portal 8 baseline byte-match, compiler and dependency pins, spec questions, what P1 needs. |
| `PORTAL9_P1A_REPORT.md` | Phase 1a report (against v2.9): LineControl, QuoteRegistry, the three price readers, FeeRouter, `ArgusV6Fees`; fork block, gas table and the proposed per-pool cap; new names; open questions. |
| `PORTAL9_P1A_FIXES.md` | Phase 1a fixes (against v2.10): open price venue kinds, reversible revocation, the v2.10 confirmations; new names; test counts. Its v2.11 section: the Safe-settable price-read gas cap (C23). |
| `PORTAL9_P1B_REPORT.md` | Phase 1b report (against v2.10): `ArgusV6Token`, `ArgusV6Escrow`, `ArgusV6Locker`; E3b on Arc's PoolManager; the Arc USDC precompile mocks (for Potato's review); sizes; new names; open questions. |
| `PORTAL9_P1B_FIXES.md` | Phase 1b fixes (against v2.11): the P1a v2.11 merge, per-identity carry, closed-epoch leg recovery, the dividend surplus to the router, `TreasuryPushed(0, 0)`, the v2.11 confirmations; new names; test counts; mutants. |
| `PORTAL9_P1C_REPORT.md` | Phase 1c report (against v2.11): `ArgusV6TaxHook` and its libraries; R-IDs; tests and coverage; the Arc fork block; the reference tick's gas (E1e); sizes; new names; open questions. Its "P1c fixes (v2.12)" section: snipe-listed origins public after the 3-second window (Q-C1), the bond refresh's `interval − 1` (Q-C3), Q-C2/C4/C5/C6 confirmed. |
| `PORTAL9_P1D1_REPORT.md` | Phase 1d part 1 report (against v2.12): the three factories, `ArgusV6Portal` and the §5 launch flow through plain `launch`; R-IDs; tests and coverage; the Arc fork block; sizes and the R8 compiler options; new names; shared-file changes; open questions. |
| `PORTAL9_P1D2_REPORT.md` | Phase 1d part 2 report (against v2.13): the P1d-1 fixes (Q-D9, Q-D10, Q-D2, Q-D3, escrow views, `positionId`); the compiler frozen at via-IR, with before/after sizes, E1e and launch gas; R-POR-13 `launchWithPermit` (EIP-3009 for USDC, Permit2 witness for other quotes) and the R-POR-12 size steps; launch gas against Arc's block gas limit; the offline hook-salt miner `tools/mine-hook-salt`; `ArgusV6LaunchMath`'s deploy position and Etherscan link entry; new names; shared-file changes; open questions. |
| `PORTAL9_P4A_REPORT.md` | Phase 4 part 1 report (against v2.12): `ArgusV6LaneExecutor` and the buyback bucket (DEC-1 option C); R-IDs; tests, mutants and coverage; the Arc fork block; gas per crank and size (no F5 split); new names; shared-file changes; missing pieces; open questions. |
| `PORTAL9_P4B_REPORT.md` | Phase 4 part 2 report (against v2.13): the P4a fixes (Q-D1, Q-1, Q-2, Q-4, Q-5, Q-6); the R-EX-2 attack suite on the Arc fork at four tax settings; the Portal 8 crank-history replay under v2.13 rules (E1h); liveness and the proposed skip ceiling; the PROVISIONAL constants confirmed; finding F-1 (the minority group when the bucket binds) with a prototype fix; shared-file changes; open questions. |
| `PORTAL9_P4C_REPORT.md` | Phase 4 part 3 report (against v2.14): one bucket level per group (F-1, Q-B2) in the executor; the attack suite and the Portal 8 replay re-run under it, against the v2.14 acceptance and skip ceiling; the 1-tick griefer test (expected-fail at 10/10) and the options; via-IR proofing of the tests, with size and gas under both pipelines; shared-file changes; open questions. |
| `PORTAL9_P4_INTEGRATION.md` | P4 integration report (R10c, against v2.15): the P4a/P4b/P4c merges with `portal9/main` (P1 stack, via-IR), conflicts and sides taken; tests changed by the merges; the executor on `IArgusV6Escrow`'s views; `test/integration/` (real Portal + real executor, unit and Arc fork); gas per crank and size under via-IR; mutants; questions. |
