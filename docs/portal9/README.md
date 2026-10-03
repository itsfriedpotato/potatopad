# Portal 9 (the V6 line): spec

**The single spec is [`ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md`](ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md), version v2.8.** It is the only source of truth for this build.

- **§0 of the spec is the open-items list.** Anything not listed there is decided and is built as written. §13 gives the DECIDED / PROVISIONAL / OPEN status of each engineering item.
- Copied unchanged on **2026-10-02** from `~/Desktop/Agent Mac/outputs/ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md`. Size 139,492 bytes. SHA-256 `0e1c66a368c0e42f5f4cd590f79425724340943d0b750bd038560142cce05aa6`.
- Do not edit the spec here. A new version is copied in as a new file and this README is updated to point at it.
- Requirement IDs (`R-HOOK-3`, `R-ESC-7`, …) are stable. Cite them in tests, NatSpec and PR titles.
- These files are history only and are **not** inputs to this build:
  - `ARGUS_PORTAL9_PRD_v2_2026-10-01.md`
  - its changes addendum
  - `ARGUS_PORTAL9_OPEN_ITEMS_2026-10-02.md`

  The v2.8 header says it supersedes all three.

Other files in this folder:

| File | What |
|---|---|
| `REQUIREMENTS.md` | Every R-ID: MUST/SHOULD/MAY, contract, phase, status, blockers. `tools/check-reqs` reads it. |
| `PORTAL9_P0_REPORT.md` | Phase 0 report: steps, Portal 8 baseline byte-match, compiler and dependency pins, spec questions, what P1 needs. |
