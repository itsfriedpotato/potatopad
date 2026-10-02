# Portal 9 (the V6 line): spec

**The spec is [`ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md`](ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md), version v2.9.** It is the only source of truth for this build from Phase 1 on. v2.9 answers the Phase 0 report's questions (its Appendix A, v2.9 entry).

- **§0 of the spec is the open-items list.** Anything not listed there is decided and is built as written. §13 gives the DECIDED / PROVISIONAL / OPEN status of each engineering item.
- Copied unchanged on **2026-10-02** from `~/Desktop/Agent Mac/outputs/ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md` (`cmp` identical). Size 142,799 bytes. SHA-256 `5e847aff041e875b5c18e104a3331825a90df4a5ccaa3b8897ac76ca51b660f3`.
- Do not edit a spec here. A new version is copied in as a new file and this README is updated to point at it.
- Requirement IDs (`R-HOOK-3`, `R-ESC-7`, …) are stable. Cite them in tests, NatSpec and PR titles.
- **Names the spec does not give** (v2.9 header): the builder names them in each phase and lists every new name in the phase report; once merged they are part of the spec.

**History (not an input to the build):**

| File | Version | Role | Size | SHA-256 |
|---|---|---|---|---|
| `ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` | v2.8 | The Phase 0 spec, kept for history | 139,492 bytes | `0e1c66a368c0e42f5f4cd590f79425724340943d0b750bd038560142cce05aa6` |

These are history only and are not in this folder: `ARGUS_PORTAL9_PRD_v2_2026-10-01.md`, its changes addendum, and `ARGUS_PORTAL9_OPEN_ITEMS_2026-10-02.md` (the v2.8 header supersedes all three).

Other files in this folder:

| File | What |
|---|---|
| `REQUIREMENTS.md` | Every R-ID: MUST/SHOULD/MAY, contract, phase, status, kind (`on-chain` / `OFF-CHAIN`), blockers. `tools/check-reqs` reads it and checks it against the newest spec here. |
| `PORTAL9_P0_REPORT.md` | Phase 0 report (against v2.8): steps, Portal 8 baseline byte-match, compiler and dependency pins, spec questions, what P1 needs. |
| `PORTAL9_P1A_REPORT.md` | Phase 1a report (against v2.9): LineControl, QuoteRegistry, the three price readers, FeeRouter, `ArgusV6Fees`; fork block, gas table and the proposed per-pool cap; new names; open questions. |
