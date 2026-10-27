# Argus Portal 9 — Product Requirements Document (final build spec, v2.32)

| | |
|---|---|
| **Product** | Argus — Portal 9 (the "V6 line") |
| **Chain** | Arc mainnet, chain id 5042 (~0.508 s blocks). Uniswap v4 PoolManager `0x8366a39cc670b4001a1121b8f6a443a643e40951`, PositionManager `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b`, Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`, Universal Router `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1` |
| **Owner** | M (Slabz) · **Build:** M, via Claude Code, for Potato / the Argus team; Potato reviews each phase's pull request · **Date:** 2026-09-28, final 2026-10-02 · **Status:** **v2.32, the finished line's spec after audit round 3: v2.31 with `R3`'s changes, §0.24 (2026-10-19, run A5: J10, J11, the takeover fee on a rejection and the Zap's amount error in `src/`; the dust sells accepted; dRPC retired; the deploy tooling's round-3 fixes)**; v2.31 was v2.30 (the hand-off spec) with the P9 audit final changes, §0.23 (2026-10-16; updated in place 2026-10-17, run A2) (v2.9–v2.11 answered the P0, P1a and P1b questions and dev review C22/C23; v2.12 answered the P1c, P1b-fixes and P2a questions and dropped the verification service: contracts are submitted to Etherscan by hand; v2.13 answered the P1d-1, P2b and P4a questions (§0.5); v2.14 answered the P1d-2, P3 and P4b questions and decided BSK-2 (§0.6); v2.15 answered the P3-fixes and P4c questions and took the crank numbers out of PROVISIONAL (§0.7); v2.16 answered the baskets (P2b) questions (§0.8); v2.17 answered the R11c and R10c integration questions and took §6.14 out of PROVISIONAL (§0.9); v2.18 approved the deploy config (§0 item 10b, R12b; §0.10); v2.19 answered the audit-prep questions (R15a) and fixed ESCROW-03 (§0.11); v2.20 answered the full-line (R14), P5-fixes (R15b) and deploy-scripts (R17) questions (§0.12); v2.21 answered the differential-test (R16b) and rehearsal (R18) questions and fixed the canary order (§0.13); v2.22 answered the R16a and R17c questions (§0.14); v2.23 answered the R16d and R17d questions (§0.15); **v2.24 is the internal-audit triage — §0.16; v2.25 reconciles the subsequent fixes and recorded decisions — §0.17 (2026-10-06); v2.26 records M's 2026-10-06 rulings on gas estimates, the relayer, Permit2, the trading UI, IA3-005 and the Zap address source, and closes Q-26-1 (no Zap buy limitation) — §0.18; v2.27 reconciles the spec with the hand-off records (identity signers option A, the deploy runbook's recorded steps, stale rows) — §0.19 (2026-10-07); v2.28 records the basket cap measurement (the cap stays 3; the griefed-route launch classification; the open price-read write-reserve finding F1) — §0.20 (2026-10-07); v2.29 records the owner rulings through 2026-10-10: the Delta D1 contract changes (`DELTA_D1.md`) and the Tooling D1 deploy-tooling changes (`TOOLING_D1.md`), closes F1 (Q-28-1) by the on-chain 150,000 floor, and marks the decisions still open as **OPEN (owner)**; same day, second commit: I7 accepted as a risk (no `confirmBond()`) and the lock lane's removal marked PENDING REDESIGN; third commit: **the lock lane removed** (contracts, tests, tooling; the vault part stays PENDING) — §0.21 (2026-10-10); **v2.30 records the vesting vault and its partial dev lock (built V0–V5 on `portal9/vesting-vault`), the owner rulings on them through 2026-10-12, and the deploy changes (the stage-A vault, `N_LINE` 17, the canary dev lock)** — §0.22 (2026-10-12)**). All eight M decisions (DEC-1…DEC-8) are answered. Everything still open is in **§0**. Version history: Appendix A |
| **Supersedes** | `ARGUS_PORTAL9_PRD_FINAL_v2.31_2026-10-16.md` (the P9 audit final changes, §0.23; kept as written), `ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` (the hand-off spec; kept as written), `ARGUS_PORTAL9_PRD_FINAL_v2.29_2026-10-10.md` (owner rulings through 2026-10-10, §0.21), `ARGUS_PORTAL9_PRD_FINAL_v2.28_2026-10-07.md` (the basket cap measurement, §0.20), `ARGUS_PORTAL9_PRD_FINAL_v2.27_2026-10-07.md` (the hand-off reconciliation, §0.19, with M's answers), `ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md` (M's 2026-10-06 rulings, §0.18), `ARGUS_PORTAL9_PRD_FINAL_v2.25_2026-10-06.md` (the post-internal-audit reconciliation), `ARGUS_PORTAL9_PRD_FINAL_v2.24_2026-10-04.md` (preserved audit-triage version), `ARGUS_PORTAL9_PRD_FINAL_v2.23_2026-10-04.md` (the IA-0 / IA-1…3 spec), `ARGUS_PORTAL9_PRD_FINAL_v2.22_2026-10-04.md` (the R16d / R17d spec), `ARGUS_PORTAL9_PRD_FINAL_v2.21_2026-10-03.md` (the R16a / R17c spec), `ARGUS_PORTAL9_PRD_FINAL_v2.20_2026-10-03.md` (the R16a / R16b / R18 spec), `ARGUS_PORTAL9_PRD_FINAL_v2.19_2026-10-03.md` (the R15b spec), `ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md` (the R17 spec), `ARGUS_PORTAL9_PRD_FINAL_v2.17_2026-10-03.md` (the R14 / R15a spec), `ARGUS_PORTAL9_PRD_FINAL_v2.16_2026-10-03.md` (the R12b spec), `ARGUS_PORTAL9_PRD_FINAL_v2.15_2026-10-03.md` (the R10c / R11c spec), `ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (the P3-fixes / P4c / baskets spec), `ARGUS_PORTAL9_PRD_FINAL_v2.13_2026-10-02.md` (the P1d-2 / P3 / P4b spec), `ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (the P1d-1 / P2b / P4a spec), `ARGUS_PORTAL9_PRD_FINAL_v2.11_2026-10-02.md` (the P1c / P2a spec), `ARGUS_PORTAL9_PRD_FINAL_v2.10_2026-10-02.md` (the P1b spec), `ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md` (the P1a spec), `ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` (the Phase 0 spec), `ARGUS_PORTAL9_PRD_v2_2026-10-01.md` (identical spec text, kept for history), its changes addendum, and `ARGUS_PORTAL9_OPEN_ITEMS_2026-10-02.md`. **This file is the single source of truth** |
| **Inputs** | `ARGUS_PORTAL9_SCOPE_HANDOFF_2026-09-28.md` (§1–§14, all rulings) · `ARGUS_PORTAL9_OPEN_QUESTIONS_2026-09-28.md` · the Portal 8 audit of 2026-09-27 (`ARGUS_PORTAL8_AUDIT_2026-09-27_extract.txt`) |
| **Code baseline** | **The byte-matched deployed Portal 8 sources** (the audit's `audit/inputs/*.std.json`), **not** `integ/portal8 0ffe5475`, which is older than the deployed line |

**How to read this.** §0 lists everything still open. §1–§3 say what and why. §4 is the architecture. §5 is the launch flow. §6 is the per-contract
requirements (the build spec). §7 is admin powers. §8 is off-chain dependencies. §9–§12 cover testing, deployment,
migration and acceptance. §13 lists what engineering still has to decide. §14 traces every audit finding. **v1.2 addendum at the end:**
§6.15 (USD market-cap anchoring) and §6.16 (basket quotes), with their own questions.

Requirement IDs (`R-HOOK-3`, `R-ESC-7` …) are stable. Tests and PR titles should cite them.

**Names the spec does not give (v2.9).** Where a requirement needs a function, event, error or parameter that this spec
does not name, the builder names it in that phase and lists every new name in the phase's pull request for review.
Once merged, those names are part of the spec.
**MUST** = required for v1 · **SHOULD** = expected unless engineering shows a cost reason · **MAY** = optional.

---

## 0. Open items (as of 2026-10-02)

Everything outside this list is decided and is built as written. **PROVISIONAL** items are built as written; P4's
tests confirm their numbers, and §13 says what happens if they don't. **v2.17:** P4 confirmed every crank number on the real
contracts, so nothing in §6.14 is PROVISIONAL any more.

**v2.25 reading rule:** §0.17 and the reconciled requirement body supersede conflicting pre-fix wording in historical answer rows. This document does not declare G-IA passed; IA-V-C2 supplies that verdict.

**v2.26 reading rule:** §0.18 supersedes conflicting earlier wording, including historical answer rows. It changes no contract, deploy script or compiler setting.

**v2.27 reading rule:** §0.19 supersedes conflicting earlier wording, including historical answer rows and §0.18. It changes no contract, deploy script, tool or compiler setting.

**v2.28 reading rule:** §0.20 supersedes conflicting earlier wording on the basket constituent cap, the gas evidence behind it and how a griefed price route counts against the launch-gas limits. It changes no contract, deploy script, tool, test or compiler setting.

**v2.29 reading rule:** §0.21 supersedes conflicting earlier wording, including historical answer rows and §0.10, §0.16 and §0.20. It records contract and tooling changes already made on this branch (`docs/portal9/DELTA_D1.md`, `docs/portal9/TOOLING_D1.md`); this document itself changes no code. Passages marked **OPEN (owner)** are decisions not yet taken: they are built as the code stands and must not be read as decided.

**v2.30 reading rule:** §0.22 supersedes conflicting earlier wording, including §0.21 items 9–10, §0.21's "OPEN (owner): the lock vault" note, the historical answer rows that describe Redbullish's vault, the placeholder `IArgusLockVault`, the executor's lock path or the external `addresses.lockVault` input (§0.5 Q-5, Q-7 and "Deployer", §0.6 Q-D3, §0.9 R10c Q2, §0.10 Q6, §0.11 Q6, §0.13 R17 Q10), and every passage that names R-LV-1. It records code already on this branch (`docs/portal9/V5.md`; `docs/portal9/SESSION_LOG.md` (x), (y), (z)); this document itself changes no code. Passages marked **OPEN (owner)** remain undecided.

**v2.31 reading rule:** §0.23 (the P9 audit final changes, `audit/P9_AUDIT_FINAL_CHANGES.md`; owner rulings of 2026-10-15 and 2026-10-16) supersedes conflicting earlier wording, including historical answer rows and §0.19–§0.22. It records changes already made on `portal9/audit-final-1` (tests, tooling, runbook, documents) and on the keeper and site branches; **it changes no contract**: `src/` is byte-identical to the audit tag `portal9-audit-2026-10-14` (`e1fac943`). Every option-A passage below is restated for three independent signing services (AF-70); the struck text is kept for history.

### 0.1 Blocks completion (not the start of coding)

| # | Item | Owner | Needed by | Where |
|---|---|---|---|---|
| 1 | **Done (v2.30, §0.22): the vault is built in house and deployed with the line.** The lock lane is removed (§0.21 item 10). `ArgusV6VestingVault` (§6.13, R-VV-1…R-VV-13) holds the optional, partial dev lock of the opening buy (§5 step 12) and any later ERC-20 lock; stage A deploys it by CREATE2 with the Safe as its only privileged address (§10 step 3 item 4); the Portal wires it in slot 7 (`PortalWiring.vestingVault`). ~~Lane part done (lane removal, 2026-10-10, §0.21 item 10): the lock lane is removed from the contracts; the vault part below stays PENDING. PENDING REDESIGN (owner, 2026-10-10): the lock lane is being removed from Portal 9 (buyback-and-lock is dropped; the burn, liquidity (LP) and holder / creator distributions stay), and the lock vault is re-scoped to an optional dev-supply lock at launch (a per-launch schedule within limits; the beneficiary fixed forever per lock). A design doc follows on another branch. The text below is not yet rewritten and is not current where it describes the lock lane or the lock vault (§0.21 item 9). Lock vault interface. The six answers R-LV-1 needs: deposit call, per-launch terms, recipient, dividends, address, events. Portal 9 codes against a placeholder `IArgusLockVault` and a mock until then. Portal 9 is not complete until the vault is. OPEN (owner), v2.29: the vault is being redesigned as an in-house vesting vault; its schedule and redirect rules are pending, so R-LV-1, DEC-4's interior and the lock-related text below are not updated in v2.29 (§0.21)~~ | **This line** (G1, M: build the vault ourselves; Redbullish out). ~~Redbullish designs and builds it (M hopes so; if he doesn't, this line builds it later to the same interface)~~ | **Built before P6** (V0–V5, commits in §0.22); in the P6 audit scope as a line contract. ~~Interface frozen before P4 exit (the lane executor's lock path); vault in the P6 audit; deployed and verified before Portal 9 deploys (P7). P1–P3 do not wait for it~~ | R-VV-1…R-VV-13, DEC-4, §10, §12. ~~R-LV-1, DEC-4, §10, §12~~ |
| 2 | **Independent auditor** for the V6 line, including ~~the lock vault~~ the vesting vault (v2.30, §6.13). Not yet named; Andrew Seb is not re-auditing. **v2.27 (M 2026-10-07, Q-27-4; §0.19 answer 8):** Potato commissions the external audit; the register and the hand-off tell him about option A, and the audit package's GOV-02 text carries a note on it | Potato (commissions; M 2026-10-07) | P6 | §9.3 |
| 3 | **Identity signers:** owners and infrastructure for the three signers and the claim monitor. ~~**v2.27 (option A, M 2026-10-06; §0.19 item 11):** three signer keys, two in Potato's one signing service and one held cold; … **OPEN (owner), v2.29:** the signer arrangement itself (option A versus independent keys) … under review; option A stays the written arrangement until the owner rules (§0.21)~~ **v2.31 (AF-01, AF-70; M's I4 ruling, RULED 2026-10-15, confirmed 2026-10-16): three independent signing services, one key each, 2-of-3; GOV-02 stays reduced and accepted on that independent set (§0.23).** Still open (inputs, added last): the three services' addresses and which key is `identityColdSigner` (Potato); the claim alerts go through the keeper's webhook (AF-34) | Potato / team | P3 exit | ID1, R-ID-3, §8.2 |

### 0.2 Answered by the build (the builder decides and reports it in the phase pull request)

| # | Item | Phase | Where |
|---|---|---|---|
| 4 | ✅ **Answered in P0 (v2.19 tick):** **Portal 8 baseline:** the byte-matched deployed Portal 8 sources are not on hand. Fetch them from the explorer and byte-match against chain | P0 | Header, "Code baseline" |
| 5 | ✅ **Answered in P4a (v2.13):** one contract, 19,122 bytes runtime (legacy settings); no F5 split | P4 | E1g, F5, R-EX-0 |
| 6 | ✅ **Answered (v2.19 tick):** per-swap gas added by the reference tick (target < 5k): 657 legacy (P1c), **430 via-IR** (P1d-2) | P1 | E1e, R-HOOK-8 |
| 7 | ✅ **Answered in P1a (v2.10):** price-read gas cap **120,000 per pool** (+10,000 overhead) with the `gasleft()` guard. Measured worst 82,504 today, 92,116 after a griefer raises a pool's cardinality. **Superseded (v2.11, dev review C23; restated v2.27, §0.19 item 12):** the cap is 150,000 per pool read by default (+10,000 overhead), Safe-settable within [120,000, 500,000] (R-QR-3); the fixed 120,000 above is withdrawn. **v2.29 (Delta D1 I5, §0.21):** the floor is now **150,000**, enforced on chain (`MIN_PRICE_READ_GAS_CAP`): the range is [150,000, 500,000], ~~[120,000, 500,000]~~ | P1a | R-QR-3 |
| 8 | ✅ **Answered (v2.11, dev review C22):** USDC launches sign **only** EIP-3009 `receiveWithAuthorization`, with the launch-details fingerprint as its nonce; no `permit`, no standing-approval fallback. Non-USDC quotes sign one Permit2 witness transfer carrying the same fingerprint. Still for the builder (R8): whether the Permit2 path ships in v1 (if not, non-USDC quotes launch through plain `launch()`). **v2.13:** it ships if the Portal still keeps ≥ 1,500 bytes of margin (R-POR-12). **v2.26 (M): the Permit2 path ships in v1 (§0.18)** | P1d | R-POR-13 |
| 9 | ✅ **Answered in P1b (v2.19 tick):** burn-then-take fork test on Arc's PoolManager passes (EURC and USDC) | P1 | E3b |
| 10 | ✅ **Answered in P1a (v2.10):** `buybackBps` 0–10,000, not narrowed (the Safe already controls both wallets) | P1a | X1 |
| 10b | **Deploy config the spec doesn't give:** each price pool's `twapWindow` and `minLiquidity` (raw L), and each quote's `minCrankRaw` (~$1). Constraint: `twapWindow ≤ cardinality − 1` (v2.18, measured at 23,926,200: the Aero Lite and XAUM pools allow 899–999 s, cirBTC v3 3,599 s, ARGUS v3 4,499 s). Builder proposes, M approves. **v2.18: proposal approved with changes (§0.10); re-measured at P7** | Before P7 | R-QR-3, R-QR-4, §10 step 4 |
| 11 | ✅ **Answered in P2a (v2.19 tick):** signed heartbeat (`heartbeatBySig`, ERC-1271) ships | P2 | CTO-C |
| 12 | ✅ **Decided (v2.15, P4 R10 + R10b): the crank numbers below are final** (re-measured at P5/P6, changed only by M). They were PROVISIONAL until P4 reproduces the fork results on the real contracts: `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, bucket `CAP` = θ/2 per 1,200 blocks. Option C itself is decided | P4 | DEC-1, E1a, E1b, E1c, E1f, E1h, E1i |

### 0.3 Research and later decisions

| # | Item | Owner | When | Where |
|---|---|---|---|---|
| 13 | ✅ **Decided (v2.12, M):** no verification service. The team submits the Portal 9 contracts to Etherscan by hand; Etherscan's automatic similarity verification then covers each launch's contracts. A keeper module stays a future option. The reproducible build (§10 step 5) is still a MUST, because exact matches depend on it. **v2.29 (owner, §0.21):** the Etherscan team handles verification after a one-time manual handover of the inputs; Sourcify is dropped from §10 step 5 | Team | Before launch | DEC-6, §8.4c, §10 step 5 |
| 14 | ✅ **Decided (v2.14, M):** baskets are **fixed-quantity** (the value split drifts; no oracle, no rebalancing). The constituent engineering cap is set in P2b from measured gas: **3**, kept at 3 after the v2.28 griefed measurement (§0.20) | M | Basket phase (P2b) | BSK-2 |
| 15 | DEC-2 is **decided**; these details are **built as written** and stay changeable on request: its buys don't count; it follows a recovery of its own address; a CTO hands it to the winner; on identity launches only the identity's claims count; no Safe setter | M | Before P2 exit | R-CR-1b, DEC-2 |
| 16 | App reviews for Instagram, Facebook and TikTok (TikTok's `union_id` has its own eligibility). Launch is X + GitHub; the Safe adds the others when they pass, with no contract change | Team | Start now; after launch | DEC-5, R-ID-1, R-ID-2 |

### 0.4 Outside the Portal 9 contracts

| # | Item | Owner | When | Where |
|---|---|---|---|---|
| 17 | ⚠️ **Portal 8's attest module is still enabled.** The admin Safe must disable module `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` and remove the hot owner (O1, O7) | Portal 8 Safe signers | **Now** | §11 |
| 18 | Off-chain parts: site changes, the identity signing services (~~option A: three signer keys, two in one service, one cold; v2.27 §0.19 item 11; **OPEN (owner), v2.29: the arrangement is under review, §0.21**~~ **v2.31: three independent services, 2-of-3, AF-01**), claim monitor, CTO monitor, interim keeper (v2.12: no verification service) | M and team, after the contracts | Before P7 | §8 |
| 19 | Global keeper open items O1–O10 | See that PRD | — | `ARGUS_GLOBAL_KEEPER_PRD_v1_2026-10-01.md` |

### 0.5 v2.13 answers (P1d-1 = R7, P2b = R6, P4a = R9; M, 2026-10-02)

Each answer is also written into the requirement it changes. Builders: these are decided; build them as written.

**P1d-1 (Portal, factories, launch flow)**

| Q | Answer | Where |
|---|---|---|
| Q-D1 | **Every contract with a one-shot setter takes `deployer` as an explicit constructor argument**: Portal, the three factories, CreatorRegistry, TakeoverDesk, lane executor, IdentityClaims. Deploys go through the CREATE2 deployer `0x4e59…956c`, so `msg.sender` at construction is that contract and `deployer = msg.sender` is uncallable. P2a's registry, P2b's desk and P4a's executor are fixed in their windows' next runs | R-POR-11, §10 step 2 |
| Compiler | **via-IR, line-wide:** solc 0.8.26, EVM cancun, `via_ir = true`, optimizer 200 runs, CBOR metadata kept. Set in R8 (P1d-2) and then frozen for the line (§10 step 5). The legacy pipeline cannot fit `launchWithPermit` (448 bytes of margin) | R-POR-12, §10 step 5 |
| Q-D7 | Launch gas: target stays **≤ 12M for a typical launch**; v2.25 hard ceiling **≤ 12.5M typical**, with `TARGET EXCEEDED` above 12M (IA-M2; handoff §2.6). **Hard ceiling for the worst case the Portal allows: ≤ 15M and ≤ 50% of Arc's block gas limit** (R8 reads `block.gaslimit` on the fork and records it). If over, the snipe-list cap drops from 25 to 15 first. Re-measured under via-IR (smaller code, less deposit gas) | §9.2 |
| Q-D8 | `ArgusV6LaunchMath` **stays** a deployed, linked library under via-IR too (the margin is kept for audit fixes). Added to §4.1; deployed through CREATE2 just before the Portal; linked in the Portal's standard-JSON for Etherscan; in audit scope. After R8 the Portal keeps **≥ 1,500 bytes** of margin; if via-IR alone doesn't give that, also move the launch digest / EIP-3009 / Permit2 building into the library and the registry part of `isReserved` into the QuoteRegistry (`isReservedQuoteSide`) | §4.1, R-POR-12, §10 step 3 |
| PartsFactory | Split into `EscrowFactory` + `LockerFactory` only if its margin falls under 1,000 bytes. If that happens, report it; §4.1 is changed then | §4.1, §6.6 |
| Q-D2 | "Every basket" = `basketFactory.isBasket(addr)`, true for **every basket the factory ever created**, admitted or not. P2b implements it. The BasketFactory and the Zap must be non-zero at wiring (mocks in tests until P2b) | R-POR-8, §6.16 |
| Q-D3 | The cross-check as built, **plus**: `portal()` on IdentityClaims; `creatorRegistry.takeoverDesk()` and `.identityClaims()`; `takeoverDesk.registry()`; `laneExecutor.lockVault()` equals the wired vault; the BasketFactory and the Zap non-zero. Every P2, P3 and P4 contract exposes the getter the check reads | R-POR-11 |
| Q-D4 | Confirmed: the bond tick rounds toward the start (at or below $45,000), so "at or past the bond" is never late. An opening buy may be refused up to one spacing (~2%) early | R-MCAP-2 |
| Q-D5 | Confirmed: steps 0–3 in order, then `HookMismatch` and `SeedTooExpensive` before any deploy | R-POR-3 |
| Q-D6 | Confirmed: the seed's liquidity-rounding dust goes to `0x…dEaD` in the same call | §5 step 8 |
| Q-D9 | The latch's confirming read uses the **same `interval − 1` maxAge as the refresh** (119 blocks near the bond) | R-MCAP-7 |
| Q-D10 | **Launch parts are reserved line-wide.** Every Portal 9 launch's token (`isPortal9Launch`), hook, escrow and locker are reserved for **every** launch, not only their own. The Portal records `isLaunchPart[addr]` at step 13. Launch A's escrow can never be launch B's payee, snipe entry, opening-buy recipient or CTO applicant | R-POR-8 |
| Q-D11 | Confirmed: no separate "executor wired" check; `wire` already guarantees it | §5 step 3 |
| Q-D12 | Confirmed: a registered price reader stays reserved forever (pools snapshot their reader) | R-POR-8 |
| Escrow views | `IArgusV6Escrow` declares `token()`, `quote()`, `laneExecutor()`, `laneBudget(Lane)` (already public on the escrow). Added in R8; the executor switches from its local interface at integration | R-EX-1 |
| `positionId` | `launches(token)` returns the record with `positionId` filled (step 13); R8 tests it | R-POR-9, R-EX-1 |

**P2b (TakeoverDesk)**

| Q | Answer | Where |
|---|---|---|
| Q-P2B-1 | Confirmed and now spec: **at most 10 unresolved applications per token** (`MAX_PENDING_PER_TOKEN`; lapsed ones count until `expire`), so `cancelAll` stays bounded inside recovery | R-CTO-2, R-CTO-5 |
| Q-P2B-2 | **Events widened:** `RefundCredited(applicant, asset, amount)` and `RefundWithdrawn(applicant, asset, amount)`. The `RefundAsset*` companion events are dropped. `withdrawRefund()` pays every asset owed; `withdrawRefundToken(asset)` stays | R-CTO-6b |
| Q-P2B-3 | **Setter bounds** (each setter reverts outside them): `inactivityWindow` 3–30 days (the floor is the default, so the Safe can only lengthen it, and "even the Safe can't override" holds); `minAge` 0–7 days; `lapse` ≥ `minAge` + 1 day and ≤ 60 days; `holdBps` 100–2,000; `burnBps` ≤ `holdBps`; `fee` ≤ 5,000 USDC. Defaults unchanged | R-CTO-2 |
| Q-P2B-4 | Confirmed: `routerFeesOwed` credited in `approve`; permissionless `withdrawRouterFees()` sends it | R-CTO-4 |
| Q-P2B-5 | Confirmed: the returned half of an approved deposit is pushed in `approve` (the launch token cannot refuse it). I-11's "pull refunds" covers reject, expire and cancel | R-CTO-4, I-11 |
| Q-P2B-6 | Confirmed: `approve` resolves only the approved application; lapsed ones wait for the permissionless `expire` | R-CTO-4 |

**P4a (lane executor, buyback bucket)** — all crank numbers stay PROVISIONAL until R10

| Q | Answer | Where |
|---|---|---|
| Q-1 | **`BUCKET` is measured against the group's fair share.** Skip when `bucketQ < MIN_FILL_BPS × min(full, fairQ)`, with `fairQ` = the quote for `CAP × share(group)` ticks at `Y_ref` and `share(group)` = the allowance's own budget share. A minority group now runs once the level reaches about half of `CAP`. A sole group (share 1) is unchanged; `ROOM` is unchanged; `charge ≤ allowance ≤ level` still holds. R10 must show both groups executing at 1%/1%, 2%/2% and 1%/10% with the default allocation, and re-run the ratchet / JIT suite | R-EX-2 |
| Q-2 | In `crank(token)`, **both allowances are taken from the level at the call's start** (BUY's charge ≤ its allowance, so the sum stays ≤ the level) | R-EX-2 |
| Q-3 | Recorded (≈1 BUY crank per 510–600 blocks at 1%/1% with a deep backlog). R10 re-measures liveness | R-EX-2 |
| Q-4 | The liquidity swap share is computed at the **price the swap is planned to reach** (post-swap, at most the bound), not the pre-swap price. The residue carry stays as a backstop; unpaired quote is refunded. PROVISIONAL target for R10: ≥ 90% of bought tokens paired at the opening price on the fork | R-EX-0, R-EX-4 |
| Q-5 | Placeholder lock shape confirmed. **Add a permissionless `retryLock(token)`** that offers `lockPending` under the same gas guard, so a pending lock share never depends on a later BUY crank. Final shape follows Redbullish's interface (R13) | R-LV-1 |
| Q-6 | Confirmed: `Cranked.refTick` is in **pool orientation** (the hook's `effectiveRefTick()`); `anchorTickUp` is in the buy direction | R-EX-5 |
| Q-7 | Confirmed: the vault is an executor constructor immutable and a token whose `vault()` differs is refused. **One vault for Portal 9's life:** replacing the vault means a new executor and a new Portal | R-LV-1 q5 |
| Deployer | The executor takes `deployer` as a constructor argument (Q-D1) and exposes `portal()` and `lockVault()` for the cross-check | R-POR-11 |

### 0.6 v2.14 answers (P1d-2 = R8, P3 = R11, P4b = R10; M, 2026-10-02)

Each answer is also written into the requirement it changes. Builders: these are decided; build them as written.

**P1d-2 (one-signature launch, via-IR, hook-salt miner)**

| Q | Answer | Where |
|---|---|---|
| Q-R8-1 | Confirmed: the digest's `deadline` is `p.deadline`, also EIP-3009's `validBefore` and Permit2's `deadline`; `validAfter` = 0. At `block.timestamp == p.deadline` the permit path refuses one second earlier than plain `launch` (EIP-3009's `validBefore` is strict). Accepted; the front end signs with a deadline at least a minute out | R-POR-13 |
| Q-R8-2 | Confirmed: Permit2 signs a maximum (`p.maxSeedQuote + p.openingBuyQuote`, plus `p.maxLaunchFee` of USDC in the batch form); the Portal requests exactly what is due. USDC signs the exact EIP-3009 `value` | R-POR-13 |
| Q-R8-3 | Confirmed: the witness is the struct `ArgusV6LaunchWitness(bytes32 launchDigest)`; type string as built | R-POR-13 |
| Q-R8-4 | Confirmed: EIP-3009's `bytes`-signature form (ERC-1271 wallets can launch) | R-POR-13 |
| Q-R8-5 | Confirmed: no digest view on the Portal. Front ends and relayers call `ArgusV6LaunchMath.launchDigest(p, portal, signer, seed, fee)` directly, with `seed` and `fee` from `previewTerms` | R-POR-13, §8 |
| Q-R8-6 | Confirmed; listed for the auditor: `collect` re-decodes the Portal's own calldata and hashes the canonical re-encoding of `p` | §9.3 |
| Q-R8-7 | Confirmed: `wire` also requires `isBasket(address(0)) == false` from the BasketFactory | R-POR-11 |
| Q-R8-10 | **Deploy procedure:** the Portal that is deployed is compiled with the library's precomputed CREATE2 address in `settings.libraries` (`forge build --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<address>`), so Etherscan's recompile of the published standard JSON matches byte for byte, metadata hash included. CI builds stay unlinked | §10 step 3, step 5 |
| Q-R8-11 | Confirmed: no explicit opening-buy residue check (a partial fill crosses the bond and reverts) | R-POR-13 |
| Q-R8-9 | via-IR reaches the other windows' branches when they merge `portal9/main` after G1; their tests then read `vm.getBlockNumber()` / `vm.getBlockTimestamp()` after `vm.roll` / `vm.warp` | §10 step 5 |
| Docs (Q-R8-8, Q-P3-15, Q-B5) | Each branch's `docs/portal9/README.md` provenance line and `REQUIREMENTS.md` "Source:" header name the current spec (exact text given in each run's prompt) | — |

**P3 (IdentityClaims)**

| Q | Answer | Where |
|---|---|---|
| Q-P3-1 | **Accepted as built:** FQ-B1 carry moves by **claim right** inside IdentityClaims (the migrated-to key claims everything the old key could, on every token; the old key can never claim again). No escrow entry. This also covers carry on tokens CTO'd away | R-ID-8 |
| Q-P3-2 | `migrateTokens` stays **Safe-only** (a remap moves a token's payee record and activity, so its timing must not be a third party's choice) | R-ID-8 |
| Q-P3-3 | **The CreatorRegistry's `bind` refuses an IDENTITY config whose key has migrated away** (`identityClaims.migratedTo(key) != 0`), error `IdentityMigrated(key)`. The Portal is unchanged | R-CR-1 |
| Q-P3-4 | Confirmed: `claimedFrom[token]` is set only by a claim of the token's **current** identity (or a key it inherited and the token is still bound to) | R-ID-4, R-ID-7 |
| Q-P3-5 | Confirmed: exactly `threshold` signatures; more are refused | R-ID-3 |
| Q-P3-6 | Confirmed: the signer set is **empty at deploy**; the Safe's `setSignerSet` (3 signers, threshold 2) enables claims, before launches unpause | R-ID-3, §10 step 4 |
| Q-P3-7 | Confirmed: provider id = the ASCII name left-aligned in `bytes32` (`x` = `0x78` followed by zeros); app-scoped ids must fit 32 bytes | R-ID-1 |
| Q-P3-8 | Confirmed: `emergencySweepIdentity(token, key, to)` sweeps a key IdentityClaims never saw on that token (CTO'd away) | R-ID-9 |
| Q-P3-9 | Confirmed: `lapse ≥ minAge + 1 day` is checked from both setters | R-CTO-2 |
| Q-P3-10 | `MAX_TOKENS_PER_CLAIM` stays **50** (8.73M gas legacy, under 30% of Arc's 30M block gas limit). Ceiling: ≤ 15M under via-IR, re-measured at integration | R-ID-4, E3e |
| Q-P3-11 | Confirmed: `MAX_CARRIED_FROM = 4` | R-ID-8 |
| Q-P3-12 | Confirmed: one unbound or duplicate token reverts the whole claim | R-ID-4 |
| Q-P3-13 | Confirmed: a zero-amount claim emits `Claimed(…, 0)` and counts as activity for the current identity | R-ID-10, R-CR-7 |
| Q-P3-14 | Confirmed: one PoolManager unlock per claim | R-ID-4, R-ESC-2 |

**P4b (attack suite, replay)**

| Q | Answer | Where |
|---|---|---|
| Q-B1 | Confirmed: in `crank(token)` both the level **and** both budgets are read at the call's start | R-EX-2 |
| Q-B2 / F-1 | **One bucket level per group** (option a). `cap_g = CAP × share_g` (start-of-call budget shares; a group under `minCrankRaw` counts 0, so the other gets all of CAP); each level refills at `cap_g / BUCKET_WINDOW` per block, never above `cap_g`; a group's allowance is its own level and its charge comes off its own level; `fairQ` is the quote for `cap_g`. If the shares move, a level above its new `cap_g` is cut to it (never raised). Σ `cap_g` = CAP, so the I-12 bound is unchanged. **Acceptance (R10b):** both groups execute at 1/1, 2/2, 10/10 and 1/10 under the keeper and under forced `crankBuy`-first; the whole attack suite re-run with no worse first-profit block; the 1-tick griefer test passes as written (§6.14 "a griefer … only delays that one crank"), or the run reports why it can't and the options | R-EX-2 |
| Q-B3 | **Skip ceiling approved** (§6.14): all skips ≤ 12% of replayed cranks; DUST + RATE + BUCKET ≤ 1%; launches the bucket ever slows ≤ 5% of launches with lane income; no ceiling on a bucket wait's length (the keeper alert handles it). Re-measured at P6 on Portal 9 data | R-EX-2, §6.14 |
| Q-B4 | Confirmed: ~1 BUY crank per ~545 blocks at 1%/1% with a deep backlog is the designed pacing; the keeper alerts when the backlog exceeds the θ/2-equivalent of depth (§8.4) | R-EX-2, §8.4 |
| Q-B6 | Confirmed: the liquidity gate (R-HOOK-12) stays the only JIT defence. CAP is not resized from the buy tax (MAX_MOVE 50 starves LIQUIDITY) | R-HOOK-12 |
| Constants | `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000 and `CAP` θ/2 per 1,200 blocks are **confirmed by P4** (fork attack suite + Portal 8 replay). They leave PROVISIONAL once R10b passes with the per-group levels | §0 item 12 |

### 0.7 v2.15 answers (P3 fixes = R11b, P4c = R10b; M, 2026-10-03)

| Q | Answer | Where |
|---|---|---|
| R11b Q1 | Confirmed: the migrated-key check is in `bind` only (`reassign` already refuses one step earlier in IdentityClaims) | R-CR-1 |
| R11b Q2 | Confirmed: both error names stay (`IdentityMigrated` in the registry, `IdentityMigratedAway` in IdentityClaims); front ends decode by ABI | R-CR-1, R-ID-8 |
| R11b Q3 | Confirmed: each window keeps its own phases' tests via-IR-proof; tests that already pass under via-IR are not converted for their own sake | §10 step 5 |
| Q-C1 | **Option (a): keep v2.14's per-group rule** and state the griefer property as measured (§6.14). The R10 griefer test stays as the tracker, expected-fail with its numbers. D2 (freezing a sub-floor group's level) is not adopted: it shrinks the active group's cap while the other is dormant | R-EX-2, §6.14 |
| Q-C2 | **The attack acceptance line is "first profit ≥ `BUCKET_WINDOW` with the gate on"**, not "no earlier than R10" (R10's figures were flattered by F-1's starvation) | §6.14 |
| Q-C3 | **The slowed-launch ceiling counts waits longer than 10 minutes** (≤ 5% of launches with lane income); every slowed launch is still reported | §6.14 |
| Q-C4 | Confirmed: `bucketQ == 0` skips BUCKET (a zero-size swap would revert) | R-EX-2 |
| Q-C5 | Confirmed: each `cap_g` rounds down on its own (Σ ≤ CAP; at most 2 units of 1e-6 tick lost) | R-EX-2 |
| Q-C6 | Confirmed: a cut is applied on every read and stored only when a group executes (a skip writes nothing) | R-EX-2 |
| Q-C7 | Confirmed: BUY pacing with a deep backlog (~1 crank per 600 blocks at 1%/1%) is acceptable; the keeper alert (§8.4) covers it | R-EX-2, §8.4 |
| Q-C8 | Confirmed: `bucketLevelsNow(token) → (levelBuy, levelLiq, capBuy, capLiq)` and `bucketState(token) → (levelBuy, levelLiq, bucketBlock, cap, lockPending)`; `Cranked.bucketLevel` is the cranked group's own level | R-EX-0, R-EX-5 |
| Q-C9 | **The crank numbers leave PROVISIONAL** (§0 item 12; E1a, E1b, E1c, E1f, E1i): `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, `CAP` θ/2 per 1,200 blocks, one level per group. Re-measured at P5/P6; any change is M's | §0 item 12, §13 |

### 0.8 v2.16 answers (P2b baskets = R12; M, 2026-10-03)

| Q | Answer | Where |
|---|---|---|
| R12 Q1 | **Accepted as built:** the QuoteRegistry and the FeeRouter learn the BasketFactory through Safe-only, **one-shot** `setBasketFactory` (both are deployed before the factory). Two new §7 rows | §7, §10 step 4 |
| R12 Q2 | Confirmed: while any constituent is revoked, the basket's launch-time price is unavailable, so new launches on it stop; existing launches are unaffected | R-BSK-3 |
| R12 Q3 | Confirmed: a basket's `minCrankRaw` is $1 of basket at admission; the Safe can change it like any quote's | R-QR-1 |
| R12 Q4 | Confirmed: if a basket bond read runs out of gas part-way, the constituents already read keep their fresh shared prices (each a valid R-QR-7 write) and no basket price is written. **v2.28 (§0.20 item 4, F1, ~~open,~~ Q-28-1):** not true in every gas band at `priceReadGasCap` = 120,000, where a griefed read can leave too little gas for the write and the whole call reverts, losing that call's progress; ~~interim rule: the Safe keeps the cap ≥ 150,000~~. **v2.29 (Delta D1 I5):** closed; the contract refuses a cap below 150,000, where no revert was measured | R-QR-7 |
| R12 Q5 | Confirmed: a router blocklisted by a constituent keeps the basket tokens and retries; there is no fallback to splitting basket tokens. Added to §15 with R-BSK-7 | R-BSK-6, §15 |
| R12 Q6 | **No v4 constituent legs in v1.** A USDC/ARGUS basket's Zap sell delivers the constituents instead of USDC; the site says so. v4 legs are a later Zap (the Zap is replaceable: it holds nothing and has no launch-side role) | R-BSK-5 |
| R12 Q7 | Confirmed: the Zap trusts the caller's pool key (it holds nothing between transactions, so a wrong key costs only its caller) | R-BSK-5 |
| R12 Q8 | The README history table is left as it is (not an input). R-BSK-1's status becomes DECIDED (BSK-2 decided in v2.14) | — |
| Cap | `MAX_CONSTITUENTS` = **3**. **v2.28 (§0.20), measured, replacing the v2.16 model:** with griefed pool histories (3 TWAP pools per constituent, 65,535-slot histories fully written) a one-call basket bond refresh needs a **480,000** gas stipend at 3, **622,500** at 4 and **767,500** at 5, against the hook's 600,000 (`BOND_READ_GAS`). The P2b table (+137,358 / +197,493 / +257,600 at 2 / 3 / 4) used **live routes only**; the v2.16 "~420k griefed at 4" was a model, not a measurement | R-BSK-1, BSK-3 |

### 0.9 v2.17 answers (P2/P3 integration = R11c, P4 integration = R10c; M, 2026-10-03)

| Q | Answer | Where |
|---|---|---|
| R11c Q1 | **Keep: no Portal pre-check** for a migrated-away identity key (it is P1-owned and spends Portal bytes; margin 1,809). The site reads `migratedTo(key)` and simulates every launch; relayers of `launchWithPermit` simulate before sending. The race left (key migrated between simulation and inclusion) costs only the sender (~10.3M gas). Added to §8.1 and §15 | R-CR-1, §8.1, §15 |
| R11c Q2 | A 10-leg `SPLIT` launch is **typical**: for all six mode × entry-point launches, target ≤ 12M and enforce ≤ 12.5M (v2.25, IA-M2); historical build measurement via-IR 11.26M / 11.25M | §9.2 gates |
| R11c Q3 | Confirmed: the real BasketFactory and Zap join the fixture in the P5a full-line merge (with `portal9/p2b-baskets`); the `isBasket(0)` probe then runs against the real factory | P5a |
| R11c Q4 | Keep P3's 50-token fixture test (8.78M) as the conservative bound. The full-line suite also asserts the real-launch figure (6.19M) ≤ 15M. The difference need not be isolated | §9.2 |
| R11c Q5 | The `Scratch` / `Smoke` fixture self-test file names: M's call, pending. Kept until then | — |
| R11c Q6 | The unformatted P1d mock line is left; W1 formats it the next time it touches the P1d mocks (not in `make ci`) | — |
| R10c Q1 | Leave the stale R-EX-0 note segment on p4a; it drops out when #133 lands on top of #130 | — |
| R10c Q2 | **Yes.** REQUIREMENTS: R-EX-1…R-EX-5 and R-HOOK-8's `MAX_STEP` note → DECIDED; R-EX-0 → DECIDED except its lock leg, which stays OPEN on the vault interface (R-LV-1). Spec: the §6.14 opening, DEC-1, E1g, E1h and the §14 row no longer say PROVISIONAL | §6.14, §13, §14 |
| R10c Q3 | Intended (one anchor and one bound per block, v1.9). After a room-bound BUY, LIQUIDITY skips ROOM for the rest of that block and runs in a later block. **The keeper does not alert on it** | R-EX-2, §8.4 |
| R10c Q4 | Yes: `portal9/main`'s README lines 3 and 6 are fixed when the stacks merge (the full-line branch rewrites them to the v2.17 text) | — |
| R10c Q5 | P1d's fixture keeps `minCrankRaw` = 1 raw unit (its tests must not hit DUST). The integration and full-line fixtures use ~$1 | E1f |

### 0.10 v2.18 answers (deploy config proposal = R12b, §0 item 10b; M, 2026-10-03)

Source: `docs/portal9/PORTAL9_DEPLOY_CONFIG_PROPOSAL.md` and `docs/portal9/deploy/portal9-deploy-config.json` on
`portal9/deploy-config` (`d712c4b5`), measured at Arc block 23,926,200 and re-checked at 24,004,120.

| Q | Answer | Where |
|---|---|---|
| Q1 | **`minLiquidity` = 25% of the pool's 7-day time-weighted median L, for every pool** (TWAP and v4), never above the harmonic-mean L over the window at the measuring block (v4: never above current L). One rule for every pool, so the P7 re-measure applies it unchanged; the run's 25%-of-minimum rule missed the EURC and GBPA drains R-QR-3 exists for. A drained pool pauses new launches on its quote (the bond keeps its cached level); the liquidity monitor (R-QR-4b) alerts on it. EURC's floor has the least headroom (~1.3× current L at the pin) | R-QR-3, §8.4b |
| Q2 | **Superseded (v2.29, Tooling D1 I2, §0.21): XAUM is admitted at deploy; the $10k window test is removed.** Original answer, kept for history: ~~**XAUM is not admitted at deploy.** A 5% hold over the longest allowed window (960 s) costs ~$214 at the 7-day minimum, ~$863 at the median; reaching $10k needs ~16 h. The Safe admits it later (admission is instant, DEC-8) once a re-measure passes the $10k test~~ | §10 step 4, R-QR-4 |
| Q3 | **Superseded (v2.29, Tooling D1 I2, §0.21): GBPA is admitted at deploy; the $10k window test and the trade-count test are removed.** Original answer, kept for history: ~~**GBPA is not admitted at deploy** (thin trading, ~851 swap blocks a week; an 8.6 h drain in the measured week). Path to admission: anyone raises the pool's cardinality to ≥ 2,161; once a re-measure with a 2,160 s window and the Q1 floor passes the $10k test, the Safe admits it~~ | §10 step 4, R-QR-4 |
| Q4 | Standard basket unit: **$1 at creation** (0.5 + 0.5 of each constituent's value). v1 standard baskets: USDC/EURC and USDC/ARGUS only | BSK-1, R-BSK-1 |
| Q5 | ~~**Keep a 5% reference move** and the $10,000 target for the window test~~ **Superseded (v2.29, I2, §0.21):** no window or trade-count test gates admission. The only admission test is the price pool's liquidity, a bar of **$30,000–$50,000** (R-QR-4). `measure.py` still proposes windows from the $10k target and flags a pool that misses it, as advice only (`TOOLING_D1.md`) | R-QR-3 |
| Q6 | The Safe, pauser, deployer, buyback / team wallets and the lock vault stay **null** in the JSON until M or the team supplies them. The deploy scripts (R17) **refuse to run** while any required address is null or has no code where code is required | §10, R17 |
| Windows | Approved as proposed: WETH 600 s, EURC 600 s, cirBTC 600 s on both pools, ARGUS 1,200 s; ~~v4 cross-check pools 0~~ (v2.29 PRICE-1: EURC and ARGUS have no v4 pool; XAUM 960 s and GBPA 840 s keep their measured windows; every window ≥ 600 s, DEPLOY-17). `minCrankRaw` per quote as proposed ($1 at the measuring block, rounded up; re-measured at P7). Line values as proposed (§10 step 4) | §0 item 10b |
| Drift | §0 item 10b's cardinality note is corrected: at 23,926,200, cirBTC v3 is 3,600 and ARGUS v3 4,500; the five Aero Lite / XAUM pools are 900–1,000 | §0 item 10b |

~~**At deploy (P7) the line admits five quotes: USDC, EURC, cirBTC, WETH, ARGUS.**~~ **v2.29 (I2, §0.21): at deploy the line admits all seven quotes: USDC, EURC, cirBTC, WETH, ARGUS, XAUM, GBPA.** The P7 re-measure (`tools/deploy-config/measure.py`) re-derives every value with these rules at the deploy head; M approves the re-measured file before the Safe applies it.

### 0.11 v2.19 answers (P5 audit prep = R15a; M, 2026-10-03)

Source: `docs/portal9/audit/` on `portal9/audit-prep` (`16c1d295`).

| Q | Answer | Where |
|---|---|---|
| Q1 | Confirmed: the audit package presents GOV-02 as "the approved Portal 8 fix (the Safe approves each claim) was replaced by a 2-of-3 signer set, accepted in §15", so the auditor reviews the signer-set design. **v2.27 (§0.19 item 11):** the production set is option A (one service holds two of the three keys); GOV-02 was accepted on a 2-of-3 **independent** set, so the external auditor is to be told: Potato commissions the audit (told about option A by the register and the hand-off), and the package's GOV-02 text carries a note on option A (M 2026-10-07, Q-27-4; §0.19 answer 8). **v2.31 (AF-70): the set is independent at deploy (three services, M 2026-10-15); the package presents GOV-02 as first confirmed here, with no option-A note** | §14, §15, R-ID-3 |
| Q2 | **Fix ESCROW-03:** `ArgusV6Token`'s constructor also excludes `address(this)` from dividends. Tokens sent to the token's own address then earn nothing (as tokens sent to `0x…dEaD`). The init code stays constants-only (R-TOK-1), so vanity grinding is unchanged in kind; the grinder must use the new init-code hash. §14's row becomes "Fixed (v2.19)" | R-TOK-1, R-TOK-4, §14 |
| Q3 | Keep `f6e56e65` (the live `portal9/main` after G2) as the base | — |
| Q4 | **"The 270-test port green" (§12) means a 270-row table**, one row per Portal 8 harness test, each marked P (ported to V6), R (replaced by a named V6 regression test) or K (kept on Portal 8 only: removed contracts such as the Converter, IdentityEscrow, attest module and the V5 executors, and live-chain checks). Every P and R row is green on V6; every K row says why it does not apply. All 55 findings are P or R | §9.2, §12 |
| Q5 | M copies the harness (without its RPC key file) and `PORTAL_9_CHANGELIST.md` into `~/Desktop/Agent Mac/outputs/portal8-audit/` (pending). Andrew's harness code may be reused verbatim, with a header naming its origin | §9.2 |
| Q6 | **P5 and P6 go ahead with the placeholder vault interface.** The audit starts without the vault; the vault, the executor's lock leg and anything the frozen interface changes are a scoped delta review before G5. Before deploy, an interface change means a new executor build only (the Portal reads the executor's `lockVault()` in the cross-check and does not call the vault) | R-LV-1, §0.1 #1, G4 |
| Q7 | Commit the mutation tooling: the phases' Python runner, formalised under `tools/mutate/` with committed mutant lists and a `make mutate` target. Mandatory targets (§9.2): FeeRouter (including the 80/20 split), `ArgusV6RewardAccounting` (dividend ledger), the escrow's accounting, the fee math, the desk | §9.2 |
| Q8 | Allowed: an `[invariant]` section (runs, depth) and a `ci` invariant profile in `foundry.toml`. Compiler settings stay frozen (§10 step 5). No suite lowers its own runs below the default (P4c's I-12 fuzz is restored to the default) | §9.1, §10 step 5 |
| Q9 | (a) Yes: R-HOOK-5 and the differential plan state that V6's surcharge cap omits Portal 8's `BASE_FEE_BPS`, so in second 0 the V6 surcharge can be up to 100 bps larger. (b) Yes: `ArgusV5RewardAccounting` may be compiled at 0.8.26 under `test/p8diff/` (pragma-only change, noted). (c) Refetch the Portal 8 logs through the cache; commit only a trimmed derived fixture (≤ 5 MB) | §9.2 |
| Q10 | Yes: a Portal 9 GitHub workflow on PRs into `portal9/**` (build, `make ci`, sizes, reqs); the fork lane runs only when the `ARC_RPC_URL` secret is set, and is skipped otherwise. The deploy scripts are R17 | §9.2, §10 |
| Q11 | Answered in v2.18 (§0.10) | §0.10 |
| Q12 | Auditor still to be booked (M / team) | §0.1 #2 |
| §0.2 | Items 4 (P0: Portal 8 baseline byte-matched), 6 (E1e: 657 gas legacy, 430 via-IR, P1c / P1d-2), 9 (E3b passes on Arc's PoolManager, P1b) and 11 (`heartbeatBySig` ships, P2a) are answered by the build | §0.2 |

### 0.12 v2.20 answers (full line = R14, P5 fixes = R15b, deploy scripts = R17; M, 2026-10-03)

| Q | Answer | Where |
|---|---|---|
| R14 Q1 | **Keep: no executor change.** A launch whose escrow its quote's issuer has blocklisted cannot pay any lane, so its executed cranks revert inside `drawBudget` (not a skip). The keeper simulates every crank (§8.4) and never sends it; swaps and every other launch are unaffected. Added to §15 with AR-5 | R-EX-0, §8.4, §15 |
| R14 Q2 | Keep `f6e56e65` (the live `portal9/main` after G2) as the full line's base | — |
| R14 Q3 | Split the four two-contract test files into one contract per file (e.g. `LaneIntegrationBase.sol`, `P2bBasketsBase.sol`) | — |
| R14 Q4 | Add README history rows for every spec version in the folder | — |
| R14 Q5 | REQUIREMENTS: clear §0 #12 from the "Open parts" of R-HOOK-8, R-EX-0 and R-EX-2; **R-HOOK-8 → DECIDED** (§0 #6 answered v2.19, §0 #12 decided v2.15). R-EX-5 keeps LV-q6 (the vault's events are still open) | R-HOOK-8, R-EX-* |
| R14 Q6 | The parts of I-12 and I-15 no handler reaches stay covered by the P1c / P4 branch tests; the audit package names them | §9.1 |
| R15b Q1 | OK. Merge #137 (audit-prep docs) first; the p5-fixes merge of it then becomes a no-op | — |
| R15b Q2 | Fix the stale Portal comment now (pre-audit; only the metadata hash changes) | — |
| R15b Q3 | IdentityClaims invariants: depth 200 in the default profile, **500 in the `ci` profile** (the GitHub lane has no local time budget) | §9.1 |
| R15b Q4 | **Accept the HOOK-11 clamp edge in §15:** when `reclassified > fee` the clamped excess stays in the escrow and is also counted in `totalReclassifiedRaw`, so `receipts()` can over-count by that excess (whole wei). Reaching it needs ~1e11 carry retirements; I-3 already allows flooring dust. A test pins the bound; the auditor is told | R-ESC-1, R-HOOK-6, §15 |
| R15b Q5 | `make ci` runs **without** the fork suites (deterministic, no network); `make ci-fork` runs them and fails if `ARC_RPC_URL` is unset. Every run reports both | §9.2 |
| R15b Q6 | Rename `test/p1d/Scratch.t.sol`, `test/p1c/Smoke.t.sol` and `test/p4a/ArgusV6LaneExecutorSmoke.t.sol` to `*FixtureSelfTest.t.sol` (`git mv`) | — |
| R15b Q7 | Mutation runs at 32 × 100 are working evidence. The audit package's run is one full pass at 256 × 500 on the audit-tag commit | §9.2 |
| R15b Q8 | M adds the `ARC_RPC_URL` secret and makes `portal9 / gate` a required check on `portal9/main` after its first green run | §9.2 |
| R15b Q9 | The site's vanity grinder moves to the new token creation code; off-chain backlog (O4–O5) | §8.1 |
| R15b Q10 | Yes: re-check the ESCROW-03 tests against the original harness test when it arrives | §0.11 Q5 |
| R17 Q1 | Keep `LineControl.pause()` as bundle 1's first transaction (no quote is admitted before it, so no launch can start) | §10 step 4 |
| R17 Q2–Q3 | OK: providers come from the constructor and the checker asserts them; the explicit default setters stay (intent on-chain and checkable) | §10 step 4 |
| R17 Q4 | Bundles follow the Safe Transaction Builder schema exactly; the per-transaction descriptions move to a sidecar `.md` beside each bundle (and a summary in `meta.description`) | §10 step 4 |
| R17 Q5 | **Confirmed as the §10 step 5 procedure:** two builds (the line from the plain build, the Portal from the `--libraries` build); each contract's Etherscan input comes from its own build | §10 step 5 |
| R17 Q6 | The Safe funds bundle 2's basket test transfers from the treasury (returned to the Safe in the same transaction) | §10 step 4 |
| R17 Q7, Q9 | **§10 step 0 becomes a local anvil-fork rehearsal of Arc mainnet** (R18), with a hand-written committed config `portal9-deploy-config.anvil.json`; a public testnet run only if Arc testnet has Uniswap v4 and price pools by P7 | §10 step 0 |
| R17 Q8 | No vanity salts for the singletons | — |
| R17 Q10 | The rehearsal uses a mock lock vault; the real vault is required for P7 (R-LV-1) | R-LV-1 |
| R17 Q12 | **The Etherscan inputs are not committed** (they go stale with any source change, e.g. ESCROW-03): `tools/portal9-deploy etherscan --verify` generates them at the audit tag and at P7 | §10 step 5 |

### 0.13 v2.21 answers (differential tests = R16b, rehearsal = R17b/R18; M, 2026-10-03)

| Q | Answer | Where |
|---|---|---|
| R16b Q1 | Keep the `tools/check-reqs` fix (the first occurrence that carries a level wins). Three runs made the same fix independently; the internal-audit base (IA-0) keeps one copy | — |
| R16b Q2 | OK: Portal 8's `FullMath.sol` copied the same way as `ArgusV5RewardAccounting` (pragma-only change, origin header, `tools/p8diff/check_v5_copy.py`) | §9.2 |
| R16b Q3 | OK: the plan's report-only items are asserting tests | §9.2 |
| R16b Q4 | Accept the D-DIV-3 coverage (31 of 34 tokens, 2,923 accruals, 1,251 addresses, all matching the chain); the fixture stays ≤ 5 MB | §9.2 |
| R16b Q5 | Answered by R16a: `make ci` runs without the fork suites, `make ci-fork` runs them | §9.2 |
| R18 Q1 | **The canary order is fixed (§10 step 6).** A launch is refused while launches are paused, so "canary, then unpause" cannot run. The canary is **one Safe transaction per canary launch: `unpause` → `launch` (the Safe is the creator and pays the seed) → `pause`**, so the line is never publicly open before the canary passes. Seven launches cannot share one transaction (~10.7M gas each against Arc's 30M block). Trades, cranks and claims on the canary launches run while paused (only `launch` is paused, I-13). After the canary passes, the Safe unpauses for good | §10 step 6 |
| R18 Q2 | Add to §15: Arc's WETH checks Circle's USDC blocklist on every transfer, so a USDC-blocklisted address cannot move WETH either (an AR-5 case for WETH launches) | §15 |
| R18 Q3 | The canary is funded by the Safe from the treasury (~$2,800 of quote at $50 × 8 buys per launch; mostly recovered by selling the canary tokens, less tax) | §10 step 6 |
| R18 Q4 | Keep the rehearsal files committed (the anvil config, its predictions and bundles, the run log, `tools/portal9-rehearsal`): they are the audit's evidence for §10 step 0 | — |
| R18 Q5 | Yes: the site and the keeper use the 6-field v4 swap struct (`minHopPriceX36`) that Arc's UniversalRouter decodes; off-chain backlog (O4–O5, O12–O13) | §8 |
| R18 Q6 | **Yes, mandatory:** re-run the rehearsal against the P7 re-measured config, pinned at the deploy head, before the mainnet deploy | §10 step 0 |
| §13 | Housekeeping: E1e is answered (657 gas legacy, 430 via-IR); CTO-C shipped (`heartbeatBySig`, P2a) | §13 |

### 0.14 v2.22 answers (P5 fixes on the full line = R16a, canary as Safe transactions = R17c; M, 2026-10-04)

| Q | Answer | Where |
|---|---|---|
| R16a Q1 | **Option (b), recorded exception.** The full-line invariant suite keeps 32 × 100 in the default profile (`make ci` stays a few minutes; this is the one exception to §0.11 Q8, written in the suite's NatSpec) and uses the profile defaults under `ci` (512 × 500, ~30 min). The audit tag (R16c) runs it at 256 × 500 as evidence. Raise the gate job's timeout to 120 min if the `ci` lane needs it | §9.1, §9.2 |
| R16a Q2 | OK: one contract per file, so `MockFotToken.sol` and `MockReentrantToken.sol` stay separate | — |
| R16a Q3 | **Yes:** remove the public-RPC fallback from every fork test. With `ARC_RPC_URL` unset a fork test fails with a clear message; only `ARC_RPC_URL` (or `make ci-fork`) reaches a network. Test-only change | §9.2 |
| R16a Q4 | Confirmed (the result on v2.17 and v2.19 is unchanged). Next time a tool fix goes in its own commit, not in a merge commit | — |
| R16a Q5 | Yes: copy v2.18 into `docs/portal9/` (`cmp` identical) and give it a history row | — |
| R16a Q6 | **Accepted, added to §15:** a launch token sent to the Zap outside a zap is the sender's loss; the next zap returns it to its caller, so the Zap still ends every transaction empty (I-14). The internal audit (IA-2) confirms the sweep cannot take anything a caller owns mid-transaction | R-BSK-5, §15 |
| R16a Q7 | OK: mutants killed only on the fork are caught by the fork lane, which becomes a required check once M adds the `ARC_RPC_URL` secret (R15b Q8) | §9.2 |
| R16a Q8 | Fine as decided (R15b Q3): IdentityClaims 512 × 500 under `ci` | — |
| R17c Q1 | **`CANARY_SEED_TOLERANCE_BPS` default 500 (5%)** for the rehearsal and P7: mainnet signing takes hours, and the canary seed is one cent, so the cost is at most 0.05 cents per launch. If the price moves more than that, the Safe transaction reverts as a whole; regenerate and re-sign | §10 step 6 |
| R17c Q2 | **Reset the allowance:** each canary batch ends with `approve(Portal, 0)` on the quote (a basket's on the basket token), so the Safe keeps no allowance to the Portal (5 calls, a basket's 8). A basket's spare units (≤ the tolerance) stay with the Safe | §10 step 6 |
| R17c Q3 | OK: 7 days from generation | — |
| R17c Q4 | Keep the claims batch file (`claimCreator` is permissionless, so the keeper may run it instead) | — |
| R17c Q5 | At P7 the **keeper is the production keeper wallet** (the canary proves its real path) and the **canary trader is a team wallet M names**. Both are deploy-config fields (`canaryTrader`, `keeper`); null refuses at P7 as for every other address. The Safe funds the trader in its own Safe transaction before the trades, from a generated `portal9-safe-bundle-canary-fund.json` (each quote's buys; a basket's buys as constituents) | §10 step 6 |
| R17c Q6 | **Yes, in the mandatory P7-prep re-run (R18 Q6):** the rehearsal uses a real Safe v1.4.1 proxy on the fork, owners approving with `approveHash` from unlocked accounts (no keys), so the signature path and its gas are measured | §10 step 0 |
| R17c Q7 | Yes, in the same re-run: bundles 1 and 2 also as one Safe transaction each, with their gas reported against the 30M block (split only if one does not fit, at a stated boundary) | §10 step 0 |
| R17c Q8 | Yes: the P7 canary files are committed with the executed Safe transaction hashes in the P7 evidence commit | §10 step 6 |

### 0.15 v2.23 answers (full-line follow-ups = R16d, canary follow-ups = R17d; M, 2026-10-04)

| Q | Answer | Where |
|---|---|---|
| R16d Q1 | **Split the CI:** the gate job runs `FOUNDRY_PROFILE=ci make ci` without the full-line invariant suite; a separate job runs that suite under `ci` (512 × 500) in parallel. Both are required checks once the first runs are green. Local `make ci` is unchanged | §9.2 |
| R16d Q2 | Keep the explicit `ci.invariant.runs` / `ci.invariant.depth` lines, equal to `foundry.toml` (Foundry applies a `default.` inline key under every profile that does not set its own) | §9.1 |
| R16d Q3 | Fix now (IA-0): `AUDIT_PACKAGE_DRAFT.md` and `DIFFERENTIAL_PLAN.md` describe the fork tests as reading `ARC_RPC_URL` only | — |
| R16d Q4 | Leave the fallbacks in the Python measurement tools (`tools/p4b-crank-replay`, `portal8-baseline`, `v4-pin`): they are read-only tools run by hand, not gates. Each says so in its usage text | — |
| R17d Q1 | Leave it: the trader pays its Arc gas from the 5% on its USDC (~0.45 USDC of gas against ~$40). M may send the trader extra USDC; the runbook says so | §10 step 6 |
| R17d Q2 | OK: each buy is $50 at the live price (the price the Portal reads); the funding batch is computed the same way | §10 step 6 |
| R17d Q3 | Yes: a null `canaryTrader` or `keeper` refuses only at the canary (its scripts and `bundle --rpc-url`), not at the deploy stages or bundles 1 and 2 | §10 step 6 |
| R17d Q4 | **Yes:** after the canary, the trader sells its canary tokens and returns every remaining quote, constituent and basket balance to the treasury; a runbook step (P7 prep), checked in the P7-prep rehearsal | §10 step 6 |
| R17d Q5 | **Every Arc fork test reads `ARC_RPC_URL` only** (`ArcForkRpc`), including `test/deploy/` and `test/p8diff/fork/`. A fork test lives under a `fork/` directory, so `make ci` opens no fork: `make ci` passes with `ARC_RPC_URL` unset (IA-0) | §9.2 |

### 0.16 v2.24: internal-audit triage (IA-0, IA-1, IA-2, IA-3; M, 2026-10-04)

**Status.** The internal audit of `portal9/ia-base` (`4f507edc`) filed 21 findings (20 distinct): IA-1 (`portal9/ia-1`), IA-2
(`portal9/ia-2`), IA-3 (`portal9/ia-3`), each in `docs/portal9/audit/IA<n>_FINDINGS.md`. IA1-001 and IA3-001 are the
same bug, found independently. Severities use IA_SCOPE §9.1 (approved as written). **Gate G-IA holds until every
Critical, High and Medium below is fixed and verified (IA-V).** Where this section and the body differ, this section
wins; the body is folded in at the post-verify bump.

**Findings, decisions and owners (remediation round IA-R).**

| ID | Sev (final) | Finding | Decision | Fix owner |
|---|---|---|---|---|
| IA1-001 = IA3-001 | **Critical** (was High) | Anyone can freeze a launch's LIQUIDITY lane and `crank(token)` by donating to its pool: the hook has no before-donate bit, the donation accrues as fees to the locked position, and the locker's `SETTLE(OPEN_DELTA)` reverts `DeltaNotNegative`. A donation above the crank's plateau (~0.76 USDC/add measured) freezes it indefinitely; no §7 power repairs it | **Fix, both layers.** (1) The hook refuses donations: `HOOK_FLAGS` gains `BEFORE_DONATE` (0x28CC → 0x28EC) and `beforeDonate` reverts; the salt miner, its mask and every test salt follow. (2) The locker resolves both signs: a debt is settled, a credit is taken and returned to the escrow's LIQUIDITY lane through the executor's refund path; the locker never keeps funds. (3) `LiquidityAdded` reports the principal actually added (IA3-002). (4) The full-line invariant handler gains a donate action; I-12 asserts no crank ever reverts `DeltaNotNegative` | W1 |
| IA2-003 | **High** | A trader flash-borrows launch tokens from the PoolManager inside its own unlock and keeps up to `Y/(S+Y)` of its own trade's dividend slice (66% measured); holders lose it. Inherited from Portal 8's ledger | **Fix.** Tokens transferred **out of any excluded address** (`fromFlag != 0`, IA-F2 / V-A-01) are ineligible for any accrual in the same transaction: the token tracks them in transient storage (per account and in total); accrual divides by `eligibleSupply − inflowTotal`, and a settle in that transaction uses `balance − inflow`. A transfer moves the account's inflow with the tokens first. Everything returns to normal when the transaction ends. Consequence (accepted): tokens received from any excluded address do not earn on later accruals in the same transaction; the re-checkpoint list is deduped per account per transaction, without a cap (V-A-03). The Portal 8 differential records this as an intended difference | W2 |
| IA2-004 | **High** (rule as written; tiny per sell) | In a Zap sell the Zap holds the seller's tokens when the sell's dividend accrues, so the seller's share is booked to the Zap and anyone can sweep it (I-14) | **Fix, Zap only:** the seller's tokens go to the PoolManager inside the Zap's unlock (settled from the seller, never held by the Zap during `afterSwap`), so the seller keeps its pro-rata share as a direct seller does | W2 |
| IA2-001 | **Medium** | `approvePayoutRequest(token, leg)` does not bind the address approved; the leg holder can swap it while the Safe signs | **Fix:** `approvePayoutRequest(token, leg, expectedWallet)` reverts unless the pending request's wallet equals it. §7, the interface and the runbook follow | W2 |
| IA2-002 | **Medium** | `FeeRouter.setBasketFactory` is one-shot and unvalidated; a wrong value freezes every `distribute` forever | **Fix:** the setter requires code at the address and a successful `isBasket(address(0)) == false` probe (as the Portal's wiring check); the checker also asserts it | W2 (setter), W3 (checker) |
| IA3-005 | **Medium** | The deploy gate and checker never verify the Safe is a Safe; `getOwners` failing is skipped silently. GOV-04's recommended check was never built | **Fix (fail closed)** in `_requireReady` and the checker: `getOwners` must succeed; threshold ≥ 2; deploy key not an owner; no module enabled; no guard set; the proxy's singleton is the Safe v1.4.1 singleton read from Arc | W3 |
| IA1-002 | **Low** | A route of one TWAP and two v4 spot pools lets the two spot prices outvote the TWAP | **Fix:** a quote's route holds at most one current-price pool (`setPricePools` reverts otherwise) | W1 |
| IA3-003 | **Low** | Bytecode and every CREATE2 address depend on remappings auto-detected from nested submodules | **Fix:** `auto_detect_remappings = false` in `foundry.toml`, every needed remapping declared. **M signs off this change to the frozen build settings** (metadata only; compiler settings unchanged). Every address moves; the anvil rehearsal is regenerated at the P7-prep re-run, not now | W3 |
| IA3-002 | Info | A donation below the add's principal is swept into the LIQUIDITY lane and `LiquidityAdded` under-reports | Fixed with IA1-001 | W1 |
| IA1-003 | Info | `isReserved(token, 0)` is true for any non-launch | Fix (false for a non-launch) | W1 |
| IA1-004 | Info | TWAP readers round the USD price up by < 1 tick when the quote is token1 | Document in NatSpec | W1 |
| IA3-007 | Info | Executor comments still say PROVISIONAL | Fix the comments | W1 |
| IA2 Info ×5 | Info | Closed-epoch flooring dust; heartbeat nonce shared across a payee's launches; misleading `selfCalled` flag; no event on no-op router calls and `markActive`; `migrateIdentity` does not check the old identity | Fix the event flag, the missing events and the `migrateIdentity` check; document the dust bound and the shared nonce | W2 |
| IA3-004 | Info | The `fork` CI job is skipped, not failed, without the secret, and a skipped job satisfies a required check | Fix: the job fails when the secret is missing, except on PRs from forks | W3 |
| IA3-006 | Info | The checker does not re-derive the Portal or read its immutables, nor check the signer set, desk settings and some price-pool fields | Fix: all of these, and the signer set (3, threshold 2) must be in place before the final `unpause` | W3 |
| IA3-008 | Info | `_lock` reverts if the vault's deposit raises the executor's token balance | Carried to the lock-vault review (G5) | — |

**Unconfirmed items and questions, answered.**
- IA2 U-1 (Zap sell to USDC on USDC/ARGUS reverts): consistent with v2.16 R12 Q6 (such sells deliver constituents). The site says so.
- IA2 U-2 and Q5 (a contract creator of record that anyone can call keeps its launch safe from takeover): accepted under §15.17; the creator chose that contract.
- IA2 Q4 (a 10% holder can block a CTO by re-applying after each reject): intended, R-CTO-4 "nobody wins"; added to §15. **v2.29 (§0.21 item 7):** the §15 entry was missing until v2.29, which adds it ("Contest griefing").
- IA3 U-1 (production-depth replay of the freeze): not needed; the verify run replays the donation on the Arc fork against the fixed line.
- IA3 Q7 (`VenueKind.ALGEBRA`): allowed as a later Safe addition; R-LC-3 lists the kinds admitted at deploy.
- IA1 Q3: the two-pool band is a sanity check, not a manipulation defence; manipulation resistance comes from the TWAP and R-QR-3 (a v4 pool never prices alone).
- IA1 Q4: **§8 gains an off-chain requirement**: the site shows the decoded launch details before it asks for a `launchWithPermit` signature (the wallet sees only an opaque nonce or witness).

**IA-0 questions (IA0_REPORT.md).** Q1 noted. Q2 `tools/deploy-config/measure.py` keeps its fallbacks as a hand-run
tool; its usage text says so. Q3 leave `P4bForkBase`. Q4 the anvil config's path string is fixed at the P7-prep
re-run. Q5 `AUDIT_REGRESSION_MAP.md`'s `p5diff:` bullet is reworded in IA-R. Q6 M adds `portal9 / invariants` as a
required check and lowers the gate timeout after both jobs have run on GitHub. Q7 confirmed: test and evidence tooling
is not an audit target. Q8 §15 gets AR numbers at the post-verify bump. Q9 approved. Q10 the per-contract R-ID set is
enough. Q11 confirmed.

**After IA-R.** IA-M merges `portal9/ia-fix-1`, `ia-fix-2` and `ia-fix-3` into `portal9/ia-fixed`. IA-V is a fresh
session that reviews every fix's diff as an audit, flips every PoC into a regression test, and runs `make ci`,
`make ci-fork`, the full-line invariants at 512 × 500, `make mutate` on the changed contracts, and the donation and
flash attacks replayed on the Arc fork. G-IA passes when IA-V reports no open Critical, High or Medium.

### 0.17 Post-internal-audit bump (v2.25, 2026-10-06)

**CHANGES and sources.** This reconciles the existing rulings and fixes at `portal9/ia-fixed` `3dab81aca0862be8262bc2c61ba117fe8b81d718`; it grants no new risk acceptance and does not replace IA-V-C2.

- Gas target / hard limits and isolated transaction measurements: `IA_M2_REPORT.md`, handoff §2.6 / §4.
- Deny-by-default inflow and per-transaction dedupe: `IA_R2_REPORT.md`, IA-F2 (V-A-01, V-A-03, V-A-05, V-A-06).
- Hook donation refusal and locker credit settlement: `IA_R1_REPORT.md` Q4 / IA-R1b; `IA_V_B.md` N6.
- `CreatorClaimed.selfActive`: `IA_R2_REPORT.md` IA-R2b item 2 (IA2-007); types/topic unchanged.
- Safe proxy runtime (check 14), nonce (check 15), creation transaction, hot-key exclusions and remapping environment: `IA_R3_REPORT.md` IA-R3c/d, IA-F3/b and IA-M2 follow-ups; `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3.
- Two-RPC configured/final event scans and CI Python/index checks: `IA_M2_REPORT.md`; deployment report §5.3 steps 10 and 12.11.
- Recorded limitations: `IA_V_A.md` V-A-03/05/06/08; `IA_V_B.md` N6/N7; IA-M2 plus handoff §4 for fork-only mutants and +4,420 gas variance; §0.16 for IA3-008.

Report paths are `docs/portal9/audit/` on the pinned branch, except the deployment report at `docs/portal9/` and verifier reports in `outputs/portal9-audit-log/`. Handoff means `outputs/ARGUS_CODEX_HANDOFF_2026-10-06.md`. Earlier numerical results are evidence at their recorded pins, not fresh measurements by this document.

| Topic | Reconciled requirement / disposition |
|---|---|
| Gas | Typical target ≤ 12,000,000, hard limit ≤ 12,500,000; worst ≤ 15,000,000 and ≤ 50% of the measured block gas limit (30M at the recorded Arc pin). Report `TARGET EXCEEDED` above target. The isolated per-transaction column is authoritative. IA-M2 typical fork 12,016,053: 16,053 above target / 483,947 below hard limit; worst 13,162,923: 1,837,077 below 15M. |
| Inflow | All excluded senders, not just pools; `fromFlag != 0`. Flags 2 and 3 remain labels, not different accounting policies. List each inflow holder once per transaction; re-checkpoint listed holders after each accrual; no cap. See R-TOK-3 and §15. |
| Locker | Donation entry is refused by the hook; the locker additionally resolves debt and credit. Its `DECREASE_LIQUIDITY` amount is constant zero; no principal withdrawal is introduced. See R-HOOK-1 / R-LCK-1. |
| Creator event | `selfActive = (msg.sender == payee && epoch == currentEpoch)`; `byCreatorOfRecord` remains separate. Closed-epoch self-claims are not self-activity. See R-ESC-4 / R-CR-7. |
| Deployment | Safe checks, creation verification, nonce accounting and two independent RPC event scans are mandatory; see §10. A recorded hash alone is not off-chain creation verification. |
| CI | `make ci` includes Python tests and `audit-index --strict`; zero selected tests never count as a pass. Fork PR exception and fork-only mutants remain disclosed in §15. |
| Gates | No new G-IA declaration here. IA-V-C2 independently verifies fixes. IA3-008 remains carried to the real vault review, not silently closed by the token's V-A-06 fix. |

### 0.18 v2.26 rulings (M, 2026-10-06)

Documentation only: no contract, deploy script, compiler setting or test changes. The contracts are frozen after G-IA
(IA-V-C2 § IA-V-C3). Each row is one ruling and its changelog line.

| # | Ruling (changelog line) | Where it lands | Source / evidence |
|---|---|---|---|
| 1 | **Gas figures in the UI are estimates, not guarantees.** The UI labels every pre-inclusion gas, gas-price and fee figure as an estimate; only the receipt is final; a signed gas limit caps gas used, not the fee; a simulated success can still revert at inclusion, and a revert still pays for its gas | §8.1 (new bullet) | M, 2026-10-06 |
| 2 | **No relayer in v1.** Argus runs no relayer, gas sponsor or submission service. Users' own wallets send every launch, trade, claim and approval. `launchWithPermit` stays callable by any address, as built; that is a contract property (the fingerprint bounds what a third party can submit), not an Argus service | §8.1 (new bullet; the "a relayer of `launchWithPermit` simulates before sending" clause removed) | M, 2026-10-06 |
| 3 | **Permit2 ships in v1.** Non-USDC quotes may launch with one Permit2 witness signature (R-POR-13); plain `launch()` stays available. Closes the builder's call left open in §0 item 8 since v2.11 / v2.13 | §0 item 8, R-POR-13 | M, 2026-10-06. The path is in the sources on this branch: `permitWitnessTransferFrom` appears in `src/interfaces/IArgusV6Portal.sol`, `src/libraries/ArgusV6LaunchMath.sol` and `src/types/ArgusV6Types.sol` |
| 4 | **No separate USDC/ARGUS Zap buy limitation (closes Q-26-1).** The "Zap buy gap" note referred to the existing written v1 limitation on **sells** (v2.16 R12 Q6, IA2 U-1): a USDC/ARGUS basket's Zap sell delivers the constituents, not USDC, and the site says so. Zap **buys** on a USDC/ARGUS basket are not limited | — (no requirement text changes; R-BSK-5 and the §8.1 R12 Q6 sell copy stand) | M, 2026-10-06 (Q-26-1 ruling). Evidence: `test/p2b/fork/ArgusV6P2bFork.t.sol` `test_fork_usdcArgusBasket` passes a Zap buy through ARGUS's taxed v3 pool on the Arc fork (`docs/portal9/PORTAL9_BASKETS_REPORT.md`) |
| 5 | **§8.1 gains a trading-UI bullet**: the router path for single-asset launches, the Zap for basket launches, simulate before signing, slippage 0.1–10% (default 1%), 60 s quote life, tax / surcharge / §8.5 behaviours shown, the R12 Q6 sell copy, estimates per item 1, no relayer per item 2 | §8.1 (new bullet) | M, 2026-10-06; slippage and quote life: M's ruling recorded with site PR #144 (2026-10-06) |
| 6 | **IA3-005 accepted as verified without a measured pre-fix red.** Its two flipped PoCs (`test/ia/IA3DeployChecks.t.sol`: `test_IA3_005_requireReadyRefusesANonSafe`, `test_IA3_005_requireReadyRefusesASafeWithAModuleAndThresholdOne`) have no measured pre-fix failure; the evidence is that the unflipped PoCs (`…AcceptsANonSafe`, `…AcceptsASafeWithAModuleAndThresholdOne`) passed on `portal9/ia-3`. M accepts this in writing; no port to `portal9/ia-base` is required. The fix and its verification stand unchanged | §0.18 only (no requirement text changes) | Finding: `docs/portal9/audit/IA3_FINDINGS.md` IA3-005. Fix: `docs/portal9/audit/IA_R3_REPORT.md` "Fix 1: IA3-005". Verification and the question this answers: `docs/portal9/audit/IA_V_C2_REPORT.md`, the IA3-005 row and § IA-V-C3 "Recorded limits" ("For M: IA3-005's two flipped PoCs have no measured pre-fix red") |
| 7 | **The Zap address is sourced from `docs/portal9/deploy/portal9-predicted-addresses.json` `.line.Zap`, never hardcoded (normative).** It applies to every off-chain consumer: site, keeper, indexer, deploy and canary tooling. A manifest or configuration value that carries the address is a copy of that field. Consumers keep their on-chain wiring checks (the Portal's `Wired` event, `isReserved`, the Zap's `poolManager` and `basketFactory`) | R-BSK-5 (new sub-bullet), §8.1 trading-UI bullet | M, 2026-10-06. Writer: `tools/portal9-deploy predict` (`PredictPortal9Line`, `script/Portal9DeployBase.sol` `DEFAULT_PREDICTED`). **Measured:** on this branch the Arc file does not exist yet (nothing is deployed); only the anvil rehearsal copy `portal9-predicted-addresses.anvil.json` does, with `.line.Zap` present. The anvil copy is never a source for an Arc consumer |

**Relayer wording flagged, not rewritten (item 2).** These passages describe what the contract allows a third-party
submitter to do. They stay true as contract behaviour. Read any implication that Argus runs a relayer as superseded by
item 2:

- §0.6 Q-R8-5 ("Front ends and relayers call `ArgusV6LaunchMath.launchDigest` …");
- §0.9 R11c Q1 ("relayers of `launchWithPermit` simulate before sending");
- §3, "Creator of record" ("the signer, never the relayer");
- R-POR-13 ("A relayer may submit …", and its relayer-submission tests: these test the contract and stay);
- R-CR-1b ("never the relayer");
- §6.11 payee buys ("relayed or gasless");
- §15, "A refused launch on a migrated-away identity key burns its gas" ("The site and relayers simulate first");
- Appendix A, v2.17 ("site and relayers simulate").

**Open questions for M (v2.26)** — none open; Q-26-1 is resolved (item 4).

| ID | Question | What was found |
|---|---|---|
| Q-26-1 | **Resolved (M, 2026-10-06): no new limitation; see v2.16 R12 Q6 / IA2 U-1 (item 4).** Original question, kept for history: **USDC/ARGUS Zap buy gap: what exactly is the v1 limitation, and what is its scope?** Which pay tokens, which basket compositions, and should the site refuse, warn, or route differently? Item 4 records nothing until this is answered | The only written records say the gap goes into the next spec bump, and neither gives wording or scope: site PR #144 body (2026-10-06c) "M's rulings recorded" item 3, and the 2026-10-06 (c) entry of `SESSION_LOG.md` on the site PR #144 branch ("USDC/ARGUS basket Zap buys in v1"). The contract evidence points the other way: `docs/portal9/PORTAL9_BASKETS_REPORT.md` `test_fork_usdcArgusBasket` passes a Zap **buy** through ARGUS's taxed v3 pool on the Arc fork, and Q-BSK-6 says a buy leg works and receives the net. The written ruling (v2.16 R12 Q6, IA2 U-1) covers **sells** only |


### 0.19 Handoff reconciliation (2026-10-07)

Documentation only, so that Potato reads one consistent document: no contract, deploy script, tool, test or compiler
setting changes, and no new decision. Each row aligns the spec with a decision that is already recorded, and names
the record and, where it is a ruling, who decided (rows 3, 4, 6, 7 and 8 describe built tooling and the runbook's
recorded procedure; rows 12, 13 and 15 restate earlier spec answers). Two rows (5 and 16) write in **builder defaults** that M had not ruled on when v2.27 was written, because the
built tooling and contracts already behave that way; their body text was tagged "builder default" or "builder
choice" and stayed open as Q-27-2 and Q-27-3 until M confirmed it (the update below). Where the right wording is not recorded at all, the
spec is left as it was and the question is listed below.
The contracts stay frozen after G-IA (IA-V-C2 § IA-V-C3).

**Update, same day (2026-10-07, session (n); in place, no version bump, as v2.26 did for Q-26-1).** M answered
Q-27-1…5 and ruled on five hand-off points. These answers are new decisions; they are listed in "M's answers" at the
end of this section and written into the passages they touch (§0 item 2, §0.11 Q1, R-ESC-2, §5 step 7, R-ID-11,
§8.4, §11, §14 GOV-02). Rows 5 and 16 are no longer builder defaults: M confirmed both (answers 6 and 7). Still no
contract, deploy script, tool, test or compiler setting change.

Inputs: the "next spec bump" list kept in `control/status/argus/STATUS.md` across sessions (f)–(k) (items 1–11
below, in that list's order), and the "Inconsistencies found while building this register" list in
`docs/portal9/DECISIONS_REGISTER.md` (items 12–16, plus item 1). "Runbook" is `docs/portal9/deploy/DEPLOY_RUNBOOK.md`
and "register" is `DECISIONS_REGISTER.md`, both on `codex/argus-portal9-integration` (PR #143).

| # | Change | Where it lands | Source / record |
|---|---|---|---|
| 1 | **§13 E3b's "the burn-then-take fork test is still needed" was stale.** The tests pass on Arc's PoolManager (EURC and USDC) | §13 E3b | §0 item 9 (P1b, v2.19 tick); `test/p1b/fork/ArgusV6P1bFork.t.sol` `test_fork_E3b_burnThenTakeInsideOneUnlock_EURC` / `_USDC`. Register inconsistency 3 |
| 2 | **The canary trader's sell-back is done by hand in v1**, after the final unpause; "the treasury" of v2.23 R17d Q4 is the wallet that funded step 12.1, and the return stops unless exactly one funder appears in the 12.1 Transfer logs and it is that wallet (the runbook §6.1 script's check, added in (i); M ruled the destination) | §10 step 6 | M, 2026-10-06: runbook §3 step 12.12 and §6.1; `control/decisions.md` (2026-10-06, canary sell-back); register DR-OPS-06 |
| 3 | **The per-launch verification seeds have a tool**: `tools/portal9-deploy etherscan-launch --verify` (singletons: `etherscan --verify`). Named in §8.4c, with its rehearsal proof (28/28 parts `recompiledEqual: true`) | §8.4c | Runbook §0, §5 item 4, step 12.10, §9 (g). Recorded as the tool's name; DEC-6 itself is unchanged |
| 4 | **The signer set is set before the configured checker** (step 9, before step 10), which requires it; "before launches unpause" still holds | §10 step 4 | §0.16 IA3-006 (the checker requires the signer set); runbook §3 step 9; deployment report §5.3 step 9 |
| 5 | **A4 forwarding is a post-deploy step after the final unpause**, not a deploy step or an unpause gate. The two source addresses and the ERC-20 / ERC-6909 procedure are written into §8.4 (6909 claims: `PoolManager.transfer` to the FeeRouter, then `redeem` and `distribute`; valid only on the FeeRouter's PoolManager, which Portal 8 shares) | §8.4, §11 | Runbook §7 ((g); addresses and the shared PoolManager read live in (h), block 24,639,000). **Who decided:** the builder's runbook ((g)); **confirmed by M, 2026-10-07 (Q-27-2, answer 6)** (register DR-OPS-03) |
| 6 | **Safe-check numbering**: the spec counts from 1, the code from 0 (spec check 14 = code check 13; spec check 15 = code check 14, "the 15th"); the runbook and the deploy-scripts report mix the two (runbook §1 row 2 "gate check 12" and report "check 13" zero-based; runbook §3 "gate check 15" and report "check 15" one-based). A note only; no check changes | §10 step 1 | `script/Portal9DeployBase.sol` comments ("check 13 requires the address's own runtime code…", "check 14 (`nonce()`, the 15th)") and `what[12]`; runbook §1 row 2; `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §3.4 |
| 7 | **The deploy RPCs are environment variables** (`ARC_RPC_URL`, `ARC_RPC_URL_2`), not config fields; the config's `rpc.endpoints` are the measurement's public read endpoints | §10 step 5 (configured event scan) and step 6 (final event scan) | Runbook §1 row 8 and §2 |
| 8 | **`$AUDIT`**: the audited commit is exported in the deploy shell; `tools/portal9-deploy` refuses the production config without it or from a differing checkout (PH-2); every build asserts `git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'` | §10 step 5 | Runbook §1 row 16 and §3; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (PH-2) |
| 9 | **Not a spec item**: `PORTAL9_R18_REHEARSAL.md` §2 (referenced by the deployment report's §5.2) lists `check` before `signers`; the script and §5.3 run `signers` first. **No spec change**; those reports are history and are not edited; the runbook records the difference (§9, "Where the rehearsal differs") | — | Runbook §9 |
| 10 | **Post-deploy live acceptance**: Potato drives the site trade panel's sell path once by hand (step 12.13); not an unpause gate; the site e2e tests are the pre-deploy evidence | §10 step 6 | M, 2026-10-06: runbook §6.2; `control/decisions.md` (2026-10-06, canary sell-back); register DR-OPS-08 |
| 11 | ~~**Identity signers, option A.**~~ **Superseded by v2.31 §0.23 (AF-01, AF-70): three independent signing services, 2-of-3; the GOV-02 note is withdrawn.** Kept for history: **Identity signers, option A.** `IdentityClaims` stays as audited (`MIN_THRESHOLD` 2); production set 3 signers, threshold 2; Potato's **one** signing service holds 2 of the 3 keys; the third is held cold (`addresses.identityColdSigner`), never a Safe owner key (a Safe signer person may hold it as a separate key); the Safe can rotate or split the keys later with `setSignerSet`, no redeploy. **Accepted risk:** until the keys are split, one compromised signing service can sign any identity claim. **The external auditor is to be told**, because GOV-02 was accepted on a 2-of-3 **independent** set (M, 2026-10-07, Q-27-4: Potato commissions the external audit, and the audit package's GOV-02 text carries a note on option A, answer 8). The v2.0 "independent signers" wording is kept for history, marked as superseded | §0 items 3 and 18, §0.11 Q1, §1 item 11, R-ID-3, R-ID-11, §8.2, §12 (acceptance, P3 row, parallel-work line), §13 ID1, §14 GOV-02, §15 | M, 2026-10-06: runbook §1 row 9; `control/decisions.md` (2026-10-06, option A); the cold-key rule: (j) ruling 4 (`docs/portal9/audit/AUDIT_CHANGELOG.md` (j)); register DR-OPS-01. The X / GitHub verification in front of the service is Potato's (same ruling) |
| 12 | **§0 item 7 printed the withdrawn 120,000 price-read gas cap.** It now points to v2.11 C23: 150,000 default (+10,000 overhead), Safe-settable [120,000, 500,000] | §0 item 7 | R-QR-3 (v2.11, dev review C23); `src/ArgusV6QuoteRegistry.sol`. Register inconsistency 1, DR-C-08 |
| 13 | **§8.1 still called USDC/ARGUS Zap buys an open question.** §0.18 item 4 closed Q-26-1: Zap buys are not limited | §8.1 trading-UI bullet | §0.18 item 4 and Q-26-1. Register inconsistency 2, DR-C-48 |
| 14 | ~~**§15 "two compromised signers"** restated for option A~~ **(v2.31, AF-70: undone: with independent services §15's "two compromised signers" holds as first written)**: one compromised signing service can sign any identity claim until the keys are split; "mitigations kept" no longer says the signers are independent | §15 | Item 11's ruling. Register inconsistency 4 |
| 15 | **IA2 Q7 written in**: the opening-buy recipient counts as inflow for the rest of the launch transaction; today nothing runs after the opening buy. The behaviour was already covered by §15's deny-by-default consequence; only the explicit note was missing | §15 (deny-by-default consequence) | `docs/portal9/audit/IA_R2_REPORT.md` §10 Q7 (M: "recorded for the post-verify bump; no code"). Register inconsistency 6, DR-C-34 |
| 16 | **Built but not in the spec (P1b Q-B8, Q-B12).** The escrow binds the CreatorRegistry ("registry") **and** IdentityClaims, the only caller of `payIdentity` and `emergencySweepIdentity`; the `expectingCallback` flag is in transient storage. Recorded as built | §5 step 7, R-ESC-2 | `docs/portal9/PORTAL9_P1B_REPORT.md` §8 Q-B8, Q-B12 and §9 ("built as described"); `src/ArgusV6Escrow.sol` (`EXPECTING_CALLBACK_SLOT`, `NotIdentityClaims`). **Who decided:** the builder; **confirmed by M, 2026-10-07 (Q-27-3, answer 7)** (register DR-C-50). Register inconsistency 5 |

**Left for their owners (not spec; flagged in the register, unchanged here):**

- Register inconsistency 7: the site's operator preview does not echo payout, identity or recipient (site branch,
  PR #144; DR-S-21). §0.16 IA1 Q4's off-chain requirement stands as written.
- Register inconsistency 8: the keeper versus §8.4 (gas limit, preflight method, keys). Answered by M, 2026-10-07
  (Q-27-1, answer 5): the Global Keeper PRD governs; §8.4 carries a note saying so.
- Register inconsistency 9: `control/decisions.md` lacked M's (j) rulings 1–5, the (k) tool-first rule and the CTO
  monitor follow-up ruling. Added to that file in the same session (M's machine; not in this repository).
- Register inconsistency 10: `tools/portal9-deploy` lines 103–104 still say the forge gate does not compare the
  infrastructure addresses to constants; untrue since `50f0ccbe` (DR-D-04). A tools file: for the next tools change.
- Register inconsistency 11: site doc drift (`ark-web/tools/portal9-claims/README.md:45`,
  `ark-web/tools/portal9-cto-monitor/README.md:3`, `ark-web/DEPLOYING.md:101-102`): site branch.
- Register inconsistency 12: the keeper cutover plan was in no committed file (DR-OPS-20). Now committed on
  `codex/argus-gk5-handoff-fixes` as `keeper/docs/CUTOVER_RUNBOOK.md` (`c683d1e3`); M's rulings on it: answer 10.
- Item 11's action, not a wording: telling the external auditor. Answered (Q-27-4, answer 8): Potato commissions the
  audit; the audit package's GOV-02 text carries a note on option A. **(v2.31, AF-70: the note is withdrawn; the signers
  are independent.)**

**Open questions for M (v2.27)** — none open; Q-27-1…5 are resolved (M, 2026-10-07; "M's answers" below). The
original questions are kept for history.

| ID | Question | What was found |
|---|---|---|
| Q-27-1 | **Resolved (M, 2026-10-07): the Global Keeper PRD governs the keeper; §8.4 is the interim Portal 9 coverage it supersedes where they differ (answer 5).** Original question, kept for history: **Which document governs the Portal 9 keeper: spec §8.4 (the interim keeper) or the Global Keeper PRD §7.4, which says it replaces §8.4?** They differ on the gas limit (§8.4: planned gas plus a margin; the keeper signs every Portal 9 send at `KEEPER_MAX_GAS`, O-15), the preflight (§8.4: `eth_call`; the keeper: `eth_simulateV1`) and keys (§8.4: one signing key per service; the keeper: 16 Portal 9 signing keys, DR-OPS-23). The gas-limit and keys departures are M's rulings (DR-K-01, DR-OPS-23); the `eth_simulateV1` preflight is a builder default (DR-K-02). Only which document governs is open | Register inconsistency 8, DR-K-01, DR-K-02, DR-OPS-23, DR-K-12. When v2.27 was written no ruling on which document governs had been found; §8.4 now carries a note at its head (answer 5) |
| Q-27-2 | **Resolved (M, 2026-10-07): confirmed; A4 runs after the final unpause and is not a deploy gate (answer 6).** Original question, kept for history: **Confirm A4's timing and procedure** (item 5): after the final unpause, not a gate; ERC-20 by transfer, 6909 by `PoolManager.transfer` then `redeem` | Written in v2.27 from the builder's runbook §7 ((g)); register DR-OPS-03 found no M ruling text. If M rules otherwise, §8.4's v2.27 sentence changes |
| Q-27-3 | **Resolved (M, 2026-10-07): Q-B8 and Q-B12 confirmed as built (answer 7).** Original question, kept for history: **Confirm P1b Q-B8** (the escrow also binds IdentityClaims) and **Q-B12** (transient callback flag), written in as built (item 16) | P1b asked M to confirm Q-B8; no confirmation was found in v2.11–v2.26. Q-B12 was "a builder choice and needs no answer". Changing either is a contract change (REDEPLOY) |
| Q-27-4 | **Resolved (M, 2026-10-07): Potato commissions the external audit; the register and the hand-off tell him about option A, and the audit package's GOV-02 text carries a note on it** ~~(the note)~~ **(v2.31: the note is withdrawn, AF-70; the external audit follows the code and M manages it, M 2026-10-16)** (answer 8).** Original question, kept for history: **Who tells the external auditor about option A, and does the audit package's GOV-02 text change?** §0.11 Q1 confirmed the package presents a 2-of-3 signer set | The records say only that the auditor "is to be told" (runbook §1 row 9; register DR-OPS-01). The auditor is not yet named (§0 item 2) |
| Q-27-5 | **Resolved (M, 2026-10-07): a claim signed with the cold key is an anomaly and the monitor flags it; building that is deferred (answer 9).** Original question, kept for history: **Claim monitor under option A (R-ID-11):** the monitor compares every `Claimed` with the signing services' logs. With one service plus a cold key, how is a claim signed with the cold key matched to a log (or is any cold-key signature itself an alert)? | Not recorded. R-ID-11 is tagged in v2.27; the monitor's owner is still open (§13 ID1) |

**M's answers (2026-10-07, session (n); recorded in place, no version bump).** Each is also in
`docs/portal9/DECISIONS_REGISTER.md` and `docs/portal9/POTATO_HANDOFF.md`.

| # | Answer (M, 2026-10-07) | Where it lands |
|---|---|---|
| 1 | **PR #143 is merged with a merge commit, not a squash.** A recommendation to Potato, who merges: #144 carries merge commits of #143's branch, and a squash would leave #144, retargeted to `arc-chain`, re-carrying #143's diff | Not spec. `POTATO_HANDOFF.md` (a) "Merge method"; register DR-OPS-32 |
| 2 | **The tool-first reading is confirmed.** Stages A and B (simulate, then broadcast), `CanaryPortal9Trade`, `CanaryPortal9Crank` and the read-only `CanaryPortal9Status` stay direct `forge script` runs, in the runbook §3 order; everything else goes through `tools/portal9-deploy` | Not spec. Runbook §3, "The tool-first rule"; register DR-D-01 |
| 3 | **A canary batch that reverts after a canary has launched has a written procedure** (docs only): the state the line is in, what to check, how to rebuild and re-sign the batch at the current price, and when to stop and escalate. Until now the only recorded action was "stop and tell M" | Not spec (§10 step 6 is unchanged). Runbook §6.3 (new), §6, §8; register DR-D-21. The rebuild in §6.3 step 3 is a hand-built batch outside the tool. **Confirmed by M, 2026-10-07 (session (p), recorded in place, no version bump): it is an exception to the tool-first rule and needs no go from M first**; §6.3's stop-and-tell-M conditions are unchanged |
| 4 | **The existing `argus-keeper` Railway service's start command is a Potato input**; Potato confirms it in the hand-off | Not spec. `POTATO_HANDOFF.md` (b) item 5; register DR-OPS-31 |
| 5 | **Q-27-1: the Global Keeper PRD governs the Portal 9 keeper.** Spec §8.4 is the interim Portal 9 coverage, and the PRD supersedes it where they differ (gas limit, preflight method, keys: DR-K-01, DR-K-02, DR-OPS-23) | §8.4 (note at its head); register DR-K-12 |
| 6 | **Q-27-2: confirmed.** A4 forwarding happens after the final unpause and is not a deploy gate (item 5's procedure stands) | §8.4, §11; register DR-OPS-03 |
| 7 | **Q-27-3: confirmed.** P1b Q-B8 (the escrow also binds IdentityClaims) and Q-B12 (the transient callback flag) as built (item 16) | §5 step 7, R-ESC-2; register DR-C-50 |
| 8 | **Q-27-4: Potato commissions the external audit.** The register and the hand-off tell him about option A, and the audit package's GOV-02 text must carry a note on it **(v2.31: withdrawn, AF-70; the audit follows the code, M manages it)** | §0 item 2, §0.11 Q1, §14 GOV-02; `POTATO_HANDOFF.md` (d) (the note's text); register DR-OPS-01 |
| 9 | **Q-27-5: a claim signed with the cold third key is an anomaly**, because the cold key never signs in normal operation; the claim monitor must flag it. Building it needs signer recovery from each claim's calldata in the site's claim monitor (`ark-web/lib/portal9ClaimMonitor.ts`, PR #144), and it is **deferred to the follow-up PR with the CTO monitor**: an open build item. Until then nothing flags a cold-key claim | R-ID-11; register DR-S-29 |
| 10 | **Keeper cutover** (`keeper/docs/CUTOVER_RUNBOOK.md`, committed on `codex/argus-gk5-handoff-fixes` at `c683d1e3`): the shadow run lasts **72 h, as three 24 h windows with at least one Global Keeper restart inside them** (satisfies keeper HANDOFF H10). **Portal 8 must be enabled in the Global Keeper's crank and holder paths before the old keeper stops** (H12): a hard step | Not spec (keeper). Register DR-OPS-20, DR-OPS-21 |

### 0.20 Basket cap measurement (v2.28, 2026-10-07)

Documentation only: no contract, deploy script, tool, test or compiler setting changes. M asked whether
`ArgusV6BasketFactory.MAX_CONSTITUENTS` could go from 3 to 5 before deploy (`setBasketFactory` is one-shot on the
QuoteRegistry and the FeeRouter, so the cap can only be chosen before deploy). The answer was measured, in scratch
copies only, on the Arc fork at block 23,926,200, with solc 0.8.26, optimizer 200 and via-IR unchanged. The report is
`docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md`.

**Method.** Worst case: cold storage (Forge `isolate`, every call its own transaction), the most price pools the
registry allows (3 UniV3 TWAP pools per constituent; R-QR-4 allows 1–3), and every pool's history griefed in full
(cardinality 65,535, every observation `observe(600)` loads written as initialised, so its binary search runs 15 steps
with two cold loads per step). Constituents, in order: EURC, WETH, cirBTC, XAUM, GBPA, $1 each. ARGUS was not used:
the test line's registry names no fee-on-transfer exception (`test/integration/IntegrationBase.sol:300-302`). The
production registry names ARGUS (`addresses.argusFeeOnTransferException`, pinned at `script/Portal9DeployBase.sol:278`),
so the planned USDC/ARGUS basket is not affected. Live-route runs used each constituent's real Arc route, ungriefed.
The P2b cap test (`test/p2b/fork/ArgusV6P2bFork.t.sol::test_fork_BSK_3_constituentCapGasTable`), extended in scratch
to 5, reproduced P2b's figures within 1 gas (137,358 / 197,492 against P2b's 197,493 / 257,600).

| # | Item | Where it lands | Record |
|---|---|---|---|
| 1 | **`MAX_CONSTITUENTS` stays 3** (M, 2026-10-07). 3 is the largest cap whose griefed basket bond refresh completes in one call inside the hook's 600,000 stipend. The path to 4 for a future portal is written below | §0 item 14, §0.8 cap row, R-BSK-1, BSK-2, BSK-3 | The report §0, §2; register DR-C-51 |
| 2 | **F3: the evidence is measured, not modelled.** The §0.8 cap row's "~420k griefed at 4" and R-BSK-1's gas note now carry the measured stipend figures. The P2b cap table used live routes only | §0.8 cap row, R-BSK-1, R-QR-3 evidence | The report §0 F3, §1; register DR-C-46 |
| 3 | **F2: a griefed price route counts as a worst-case launch (≤ 15M); live routes count as typical (≤ 12.5M)** (M, 2026-10-07) | §9.2 gates | Register DR-C-52 |
| 4 | ~~**F1, open for Potato (Q-28-1):**~~ **F1 (closed in v2.29 by Delta D1 I5: the 150,000 floor is enforced on chain, §0.21):** at `priceReadGasCap` = 120,000 a griefed read can leave too little gas for the bond write, and `bondPriceUsd` reverts. ~~Interim operational rule: the Safe keeps `priceReadGasCap` ≥ 150,000~~ (now the contract's own floor) | R-QR-7, §0.8 R12 Q4, §13 Q-28-1; runbook | Register DR-C-53 |

**Measured, 3 vs 4 vs 5** (gas; griefed unless stated; 4 and 5 were built in scratch, with a 5-slot Basket for 5):

| Metric | Limit | 3 | 4 | 5 |
|---|---|---|---|---|
| Launch, worst case (§9.2 shape, max of `launch` / `launchWithPermit`) | ≤ 15,000,000 | 14,071,594 (928,406 under) | 14,425,197 (574,803 under) | 14,773,036 (226,964 under) |
| Launch, typical max, live routes (SPLIT(10), permit) | ≤ 12,500,000 (target 12,000,000) | 12,265,628 (TARGET EXCEEDED) | 12,309,297 (TARGET EXCEEDED) | 12,401,677 (TARGET EXCEEDED) |
| Launch, typical shape, griefed routes (item 3: counted as worst case) | ≤ 15,000,000 | 12,924,710 | 13,273,898 | 13,621,763 |
| One-call basket bond refresh: stipend needed (cap 150,000) | hook gives 600,000 | **480,000** | **622,500** | **767,500** |
| Refresh-due swaps at the site's gas limit until the level refreshes | 1 | 1 | 2 | 2 |
| `priceUsd(basket)` (Portal path) | inside the launch | 1,052,679 | 1,397,903 | 1,742,910 |
| Worst refresh adds, live routes (P2b method) | P2b rule ≤ 400,000 | 197,492 | 257,600 | 318,205 |
| Router `distribute(basket)` / Zap buy / Zap sell | keeper and site gas limits | 369,006 / 943,140 / 438,660 | 475,775 / 1,081,335 / 515,573 | 590,634 / 1,382,862 / 627,844 |

The site's limit is `estimate × 12/10 + 660,000` (`[SITE]` `ark-web/lib/portal9Trade.ts:393`, `PORTAL9_BOND_READ_HEADROOM`
= `BOND_READ_GAS` + `BOND_READ_RESERVE`, `src/ArgusV6TaxHook.sol:96`, `:98`; **v2.29 (Delta D1 I14):** the reserve is 186,000, so the headroom becomes 600,000 + 186,000 = **786,000**, a site change on its own branch; **v2.30 C10 (M, 2026-10-12):** the reserve is **187,000**, so the headroom is 600,000 + 187,000 = **787,000**, for the site port; **R2-C-2 (M, 2026-10-13, §0.22 C10):** the reserve is **204,000**, so the headroom is 600,000 + 204,000 = **804,000**, a site follow-up). Every swap at that limit succeeds (I-16);
at 4 and 5 griefed constituents the first swap refreshes three of them and the second completes the level. On live
routes 4 and 5 refresh in one swap.

**Path to 4 (for a future portal; not taken in this line).**
- `src/factories/ArgusV6BasketFactory.sol:26`: `MAX_CONSTITUENTS = 4` (the Basket already holds 4 slots).
- `script/Portal9SafeBundle.s.sol:276`: the baskets bundle is sized `nb * 4` (up to 3 approves + 1 create per basket),
  so a basket of more than 3 constituents overflows `_push` (`:84-90`); size it from the constituent counts.
- `test/p2b/ArgusV6Baskets.t.sol:270`: the pin `assertEq(max, 3, ...)`.
- `tools/mutate/mutants/basket.json:81-86`: mutant BF3 (`3 -> 4`) loses its meaning; rewrite it.
- Keeper `keeper/scripts/rehearse-p9.ts:94-98` (`codex/argus-gk16`; the same lines on `codex/argus-gk15-driver` and
  `codex/argus-gk5-handoff-fixes`): the rehearsal refuses any basket that is not exactly 2 constituents (`:98`).
- The bond refresh, one of: **(a)** a ruling that a griefed basket refresh may take 2 swaps (extending §0.8 R12 Q4);
  or **(b)** `BOND_READ_GAS` (`src/ArgusV6TaxHook.sol:96`) at least ~640,000, with the site's headroom
  (`PORTAL9_BOND_READ_HEADROOM`) at ~700,000. (b) changes the hook's bytecode.
- **5 additionally needs** `ArgusV6Basket.MAX_SLOTS = 5` (`src/ArgusV6Basket.sol:27`, a fifth immutable pair `_c4` /
  `_u4` beside `:34-41`, the constructor `:56-63` and `_part` `:122-127`), (b) at ~790,000 with the headroom at
  ~850,000 if one-swap refreshes are wanted, and it leaves the worst-case launch **226,964** under 15M.

**F2 (item 3), M's ruling.** With griefed routes a typical-shape basket launch is above 12.5M even at today's cap. At
N = 3 (the 3-constituent basket): **griefed typical shape 12,924,710**, **griefed worst case 14,071,594**, **live
typical 12,265,628**. A griefed route is an attack state, not a typical launch: it is held to the worst-case limit
(≤ 15M), which it meets. Live routes are typical (≤ 12.5M).

**F1 (item 4), an open finding for Potato (Q-28-1). v2.29: closed by Delta D1 I5** (`MIN_PRICE_READ_GAS_CAP` = 150,000, `setPriceReadGasCap` refuses less; `src/ArgusV6QuoteRegistry.sol:37-40`; `DELTA_D1.md` row 1). The finding text is kept for history. R-QR-3's guard (`_read`, `src/ArgusV6QuoteRegistry.sol:537-541`)
makes sure the reader gets the whole cap, but reserves nothing for what `_refreshBond` does after a successful read:
the `SSTORE` (`:506`) and the `BondPriceUpdated` event (`:507`). At `priceReadGasCap` = 120,000 a griefed read uses
nearly all of it, the caller keeps about cap / 63 + the 10,000 overhead, and the write runs out of gas: `bondPriceUsd`
reverts and every constituent refreshed earlier in that call is lost. So §0.8 R12 Q4's "progress is kept" (Q-BSK-4) is
false in that band.
- **Measured band** (stipend swept 300,000–1,400,000 in 2,500 steps, all constituents stale and griefed): at N = 3 the
  call reverts at stipends of **315,000 or less**, below the hook's 600,000, so **hook-driven refreshes are not affected
  at today's cap**. (At N = 4 and 5 the bands reach 457,500 and 602,500.)
- **I-16 holds:** the hook's call is low-level and the swap never reverts.
- **No reverts at the 150,000 default or at 500,000.**
- ~~**Interim operational rule:** the Safe keeps `priceReadGasCap` ≥ 150,000 (runbook §3).~~ v2.29: a contract rule (I5); the deploy tooling also pins it (DEPLOY-17).
- **Proposed fix, NOT applied** (v2.29: not needed; the floor makes the band unreachable at the measured worst case): reserve the post-read write in the `_read` guard (`:537-541`), or check `gasleft()`
  before the `SSTORE` in `_refreshBond` (`:499-509`) and return `ok = false`. Either is a QuoteRegistry change (a delta
  to the audited set). **Potato decides.**

**Open question (v2.28)**

| ID | Question | What was found |
|---|---|---|
| Q-28-1 | **Closed (v2.29, owner ruling I5, 2026-10-08): the 150,000 floor is enforced on chain (§0.21 item 1).** Original question, kept for history: **Potato decides:** fix F1 before deploy (a QuoteRegistry change, re-audit delta), or deploy as audited with the interim rule (the Safe keeps `priceReadGasCap` ≥ 150,000) | At 120,000 a griefed read can revert the bond write; none at 150,000 or 500,000; at today's cap of 3 the revert band (≤ 315,000) lies below the hook's 600,000 stipend |

### 0.21 v2.29: owner rulings through 2026-10-10 (Delta D1, Tooling D1)

Records M's rulings of 2026-10-07, -08, -09 and -10 (where a row gives no single date, the ruling falls in that span and the D1 records do not date it more precisely). The contract changes are on `portal9/delta-decided` and are
described, with files, lines, tests and commits, in **`docs/portal9/DELTA_D1.md`** (seven changes, prefix "Delta D1:",
last item commit `f5a8913a`). The deploy-tooling changes are on `portal9/deploy-tooling-d1` (cut from it) and are
described in **`docs/portal9/TOOLING_D1.md`** (twelve items, prefix "Tooling D1:"). This branch, `portal9/spec-v2.29`,
carries both; this section changes no code. Each change is written into the passages it touches; superseded text is
struck, not deleted. Status of every D1 item in the audit change log: Fixed-pending-verify
(`docs/portal9/audit/AUDIT_CHANGELOG.md`, "Delta D1" and "Tooling D1").

| # | Ruling (M) | Change | Where it lands | Record |
|---|---|---|---|---|
| 1a | **I5** (2026-10-08) | `MIN_PRICE_READ_GAS_CAP` 120,000 → **150,000**, enforced on chain: `setPriceReadGasCap` refuses anything below it; the default stays 150,000. **Closes F1 / Q-28-1** (§0.20 item 4): the v2.28 interim rule is now a contract rule | §0 item 7, §0.20, R-QR-3, R-QR-7, §7, §13 Q-28-1 | `DELTA_D1.md` row 1 (`b35efce1`) |
| 1b | **I14** (2026-10-08) | The hook's `BOND_READ_RESERVE` 60,000 → **186,000**: measured worst tail after a real bond read 154,884 gas (Arc fork, EURC sell through the Universal Router) + 20%. At 186,000 a swap below ~522,500 (buy) / ~525,000 (sell) gas skips the bond read (was ~390,000); a registry that hands back only the reserve never reverts the swap (I-16). The site's headroom `BOND_READ_GAS + BOND_READ_RESERVE` becomes 786,000 (site branch). **v2.30 C10 (M, 2026-10-12): 187,000** (worst tail over 24 address layouts 155,214 + 20%, rounded up to 1,000; headroom 787,000; a swap below ~525,000 gas, buy or sell, skips the read; §0.22 C10) | R-MCAP-7, I-16, §0.20 | `DELTA_D1.md` row 2 and "I14" (`7c1b5a3c`) |
| 1c | **I8a** (2026-10-08) | `Portal.wire` requires its ten addresses to be pairwise distinct (`DuplicateWiredAddress(addr)`), after the zero checks and before the cross-checks | R-POR-11 | `DELTA_D1.md` row 3 (`a4348c84`) |
| 1d | **I8b** (2026-10-08; test note 2026-10-09) | The seed's and opening buy's `-int256(amountIn)` → `-SafeCast.toInt256(amountIn)`. Before D1, an `openingBuyQuote` ≥ 2^255 on plain `launch` wrapped into an exact-output buy with a false `OpeningBuy.quoteIn`; it now reverts at the cast. On the permit paths the whole total is pulled before any swap, so a huge amount is refused earlier; nothing moves | §5 step 12, R-POR-5 | `DELTA_D1.md` row 4, "I8b detail" (`c47c17b7`) |
| 1e | **I8d, option E** (2026-10-09) | `LineControl.correctDexFactoryKind(factory, newKind)`: Safe-only, an added factory only, a different kind only, **once per factory**, event `DexFactoryKindCorrected(factory, oldKind, newKind)`, view `dexFactoryCorrected(factory)`. **No usage flag**, no Token / TokenFactory change, no wiring. **Rationale (M):** the stored kind fixes the factory lookup, so a factory with the wrong kind makes every `markPool` through it revert; it can never have been used, so the "unused" condition holds automatically in the only case the correction exists for | R-LC-3, R-LC-4, §7 | `DELTA_D1.md` row 5 and "I8d rationale" (`e0bfeecb`) |
| 1f | **I9**, contract half (2026-10-08) | `LineControl` is **paused at construction** (`launchesPaused = true`; `LaunchesPausedSet(false, true, msg.sender)`, where `msg.sender` is the CREATE2 deployer). The Safe bundle's first `pause()` is kept and is a no-op (re-pauses if the pauser unpaused in between) | §5 step 0, R-LC-1, §10 steps 3–4 | `DELTA_D1.md` row 6 (`2903b1d8`); `TOOLING_D1.md` item 6 |
| 1g | **I11** (2026-10-08; current-mode reading 2026-10-09) | **Identity launches cannot be taken over**, judged by the **current** payout mode: `applyForTakeover` reverts `IdentityLaunchNotTakeoverEligible(token)` when `identityKeyOf(token) != 0`. A launch reassigned to WALLET (R-ID-7) follows the normal CTO rules. A launch with any identity claim can never leave IDENTITY (reassign is refused once `claimedFrom`, and CTO is refused), so it can never be taken over. `approve` and `markIdentityActive` are unchanged | §3, R-CTO-3, R-CR-1b | `DELTA_D1.md` row 7 (`f5a8913a`) |
| 2a | **I2** (2026-10-07) | **All seven quotes are admitted at deploy** (XAUM and GBPA added; the checker expects 7). The $10k window test and the trade-count test are **removed** from §0.10 Q2 / Q3 and DR-OPS-10 / DR-OPS-11. The only admission test is the price pool's liquidity, **$30,000–$50,000** (R-QR-4) | §0.10, R-QR-4, §10 step 4 | `TOOLING_D1.md` item 1 (`434e12d`) |
| 2b | **PRICE-1** (2026-10-08) | **EURC and ARGUS are TWAP-only**: one TWAP pool each (EURC the Aero Lite pool, ARGUS the v3 pool), band (`maxDeviationBps`) 0; their v4 spot pools are removed from the routes, so the line's price pools go from **9 to 7**. **Rule: never add a v4 route next to two TWAPs** (a three-pool median can sit on the v4 spot price). This **resolves** (it is not accepted as a risk) the exposure that anyone could refuse EURC / ARGUS launches through the v4 cross-check (a v4 spot pool moved within one transaction pushes the two-pool band out and the launch is refused). The UniV4SpotReader and the v4 venue stay deployed and registered; no route uses them | R-QR-3, R-QR-4, §15 | `TOOLING_D1.md` item 8 (`adcd894`); runbook §1 "Price sources" |
| 2c | **I9a** (2026-10-08) | **Official RPCs only** for the deploy tooling: `ARC_RPC_URL`, `rpc.mainnet.arc.io`, ~~`rpc.drpc.mainnet.arc.io`~~ (**v2.32: dRPC retired, M 2026-10-16; AF-107**: the allowlist is `rpc.mainnet.arc.io` plus the config's pinned `rpc.paidNodeHosts`); no endpoint rotation on HTTP 429 | §10 step 5 | `TOOLING_D1.md` item 3 (`e265e02`) |
| 2d | **I9b** (2026-10-08) | The config's freshness (`block.number − measuredAtBlock` ≤ **170,000** blocks) is enforced **in the forge gate**, not only at the preflight | §10 step 5 | `TOOLING_D1.md` item 4 (`d602772`) |
| 2e | **I9c** (2026-10-08) | **Stage B is re-runnable**: each one-shot setter is skipped when it already holds this config's value and refused when it holds another | §10 step 2 | `TOOLING_D1.md` item 5 (`a029de8`) |
| 2f | **I6** (2026-10-08 / -10) | **The forge gate verifies the Safe's creation** (the creation receipt and its logs: canonical factory, `ProxyCreation(safe)`), accepting `setup.to` = zero **or** the version's canonical `SafeToL2Setup` only (pinned address and code hash); anything else is refused | §10 step 1 | `TOOLING_D1.md` item 2 (`d418484`) |
| 2g | **DEPLOY-1..4** (2026-10-08 / -10) | The **verify-batch tool** (`tools/deploy-config/verify_batch.py`) decodes every argument of a Safe batch, refuses a call to the Safe itself and non-zero gas fields, and checks the **anchor sheet** (`docs/portal9/deploy/portal9-safe-tx-anchors.json`, pending regeneration); the expected **owners and threshold are read from config** (`addresses.safeOwners`, `safeThreshold`; null refuses, pending Potato); signers compare out of band | §10 step 4 | `TOOLING_D1.md` item 9 (`029fcd6`) |
| 2h | **DEPLOY-5..8** (2026-10-08 / -10) | The **Portal 8 treasury Safe `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f`** is refused as the team or buyback wallet (preflight and forge gate). **OPEN:** the treasury add-on check (`addresses.treasuryAddOn`, null) is pending Potato's full address and type (module or guard) | R-FR-3, §10 step 4 | `TOOLING_D1.md` item 10 (`f489e1a`), "Open items" |
| 2i | **DEPLOY-9** (2026-10-08) | No paid RPC key in a committed report or config; logs and the committed report print hosts only | §10 step 5 | `TOOLING_D1.md` item 11 (`af82179`) |
| 2j | **DEPLOY-10..15** (2026-10-08) | Broadcasting goes through **`tools/portal9-broadcast`** only: **hardware wallet or keystore only**; the **approved config hash** (`portal9-deploy-config.approval.json`, null until M approves the re-measured config); **explicit gas limits** on every send; the canary buy's **minimum-out = the quote less 1%**; **no `CANARY_*` overrides** (or `_standIns`) in production; ~~the **keeper is stopped during step 12.7**~~ **the keeper is not stopped: it cranks the canaries at step 12.7 (AF-10, `R2 J4`; corrected 2026-10-21, run A7, §0.24)** | §10 steps 5–6 | `TOOLING_D1.md` item 12 (`fb2f551`) |
| 2k | **DEPLOY-17** (2026-10-08) | The tooling pins `priceReadGasCap` ≥ **150,000** and every price pool a TWAP with a window ≥ **600 s** | R-QR-3, §10 step 4 | `TOOLING_D1.md` item 7 (`0304971`) |
| 3 | **I3**: accepted risk | **R-CR-1b is corrected:** its follow rules do **not** cover the dead end of a creator of record who is **not a payee** (it keeps the launch CTO-proof with a free claim every 3 days while the payee is gone). The §15 entry "Creator of record keeps a launch CTO-proof" stays. **Remedy:** the Safe moves the payee with `recoverLeg` on request (R-CR-3) | R-CR-1b, §15 | M (rulings of 2026-10-07…10) |
| 4 | **Verification** | **The Etherscan team handles verification after a one-time manual handover** of the inputs (`tools/portal9-deploy etherscan` / `etherscan-launch`). DR-OPS-13 records that as the method. **Sourcify is dropped from §10 step 5** | §0 item 13, §8.4c, §10 step 5, DEC-6 | M (rulings of 2026-10-07…10) |
| 5 | **FEES-7, FEES-4** (2026-10-07) | Accepted as **Low / Info and skipped**: no change | §15 | M, 2026-10-07 |
| 6 | **Keeper cutover decoupled from the Portal 9 launch** | At launch the Global Keeper runs **Portal 9 only**; the old keepers keep **Portals 6–8 and the treasury `split()`**. The cutover of Portals 6–8 (§0.19 answer 10, DR-OPS-20) is a later, separate step. **Runbook rule (ID-2):** after an incident, the Safe rotates the identity signer set (`setSignerSet`) **before any unpause** | §8.2, §8.4, §11 | M (rulings of 2026-10-07…10) |
| 7 | **I13 corrections** | I-12 restated: "no crank executes below `MIN_FILL_BPS` of `min(full, fairQ)`"; the superseded "one bucket per launch" lines in §6.14 struck; R-POR-11 reworded to what `wire` checks; §0.16's contest-griefing entry actually added to §15; §7 gains `rejectAll`, `migrateTokens`, `emergencySweepIdentity`, and notes that `setWallets` also redirects balances already owed; §15 gains the v4 protocol fee (outside the hook's control), the snipe list's `tx.origin` keying (a listed bundler exempts everything it carries), and ARGUS's taxed v3 pool on the Zap whitelist (USDC/ARGUS basket sells deliver constituents) | §6.14, §7, §9.1, R-POR-11, §15 | M (rulings of 2026-10-07…10) |
| 8 | **I7 / I-15: accepted risk, no `confirmBond()`** (M, 2026-10-10) | After the D1 reserve change (186,000) the bond read only runs on swaps sent with a gas limit of **about 525,000 or more**. Wallets that use the node's estimate, and bots, no longer latch, so on launches traded mostly outside the Argus site the bonded badge can **lag well beyond one refresh interval**. The bond is a flag and an event only; **no funds move**. The Argus site's swaps carry enough gas to latch. I-15 and the §15 entry are restated | R-MCAP-7, §9.1 I-15, §13 I7, §15 | M, 2026-10-10 |
| 9 | **Lock lane removal: PENDING REDESIGN** (M, 2026-10-10) | The **lock lane is being removed** from Portal 9 (buyback-and-lock dropped; burn, LP and holder / creator distributions stay). The lock vault is re-scoped to an **optional dev-supply lock at launch** (per-launch schedule within limits; beneficiary fixed forever per lock). The lane sections are **not rewritten yet**: each lock-lane / R-LV-1 / DEC-4 section carries a "PENDING REDESIGN (owner, 2026-10-10)" note at its top. A design doc follows on another branch. Supersedes the "in-house vesting vault" OPEN note below. **Lane part done the same day: row 10.** The vault part stays PENDING | §0 item 1, §1, §3 Lanes, §4.1, §6.13, §6.14, §7, §10 step 3, §13 DEC-4, §15 | M, 2026-10-10 |
| 10 | **Lock lane removed** (M, 2026-10-10; built on `portal9/lane-removal`, `VAULT_AND_LANE_REMOVAL_DESIGN.md` §A and §F.1, record `LANE_REMOVAL.md`) | **No buyback-and-lock in Portal 9.** `Lane.LOCK` is deleted (it was the last member, index 4, so CREATOR 0, BURN 1, DIVIDENDS 2, LIQUIDITY 3 keep their indices); `LaunchParams.alloc`, `EscrowBinding.alloc`, `Launched`, `Bound` and `previewTerms` take **`uint16[4]`** (creator, burn, dividends, liquidity), summing to 10,000. The executor's **BUY group is the burn lane alone**: one draw, one swap, every token bought straight to `0x…dEaD`. Deleted: `Locked`, `LockDeferred`, `retryLock`, `lockPending`, `LOCK_VAULT_GAS`, `InsufficientGasForVault`, the executor's `lockVault` immutable (constructor `(poolManager, positionManager, deployer)`), the Portal's `laneExecutor.lockVault()` wiring check and `IArgusLockVault`. `bucketState` returns `(levelBuy, levelLiq, bucketBlock, cap)`. **Kept:** the Portal's tenth wiring slot `PortalWiring.lockVault` and the token's `vault`, now the coming **vesting vault's** slot (non-zero, distinct, excluded, bound, reserved; renamed with the vault commit). Burn, LP (LIQUIDITY) and holder / creator distributions are unchanged. **IA3-008 is closed by removal** (no `_lock`). Bytes (runtime): executor 20,011 → 17,465; escrow 14,962 → 14,900; PartsFactory 22,992 → 22,930; Portal 22,694 → 22,646 | §1, §3 Lanes, §4.1, §4.2, §6.14 R-EX-0 / R-EX-5, §13 DEC-4 (lane part) and E1g, §15 IA3-008 | M, 2026-10-10 |

**OPEN (owner) — not written in v2.29.** These are open decisions. The text they touch is left as v2.28 wrote it,
with an "OPEN (owner)" marker; nothing below is decided.

- ~~**OPEN (owner): identity signers.** The arrangement (option A, one service with two of three keys, versus
  independent keys), GOV-02's treatment, the `addresses.identityColdSigner` input and the scope of the R-ID-11 claim
  monitor. Option A stays the written arrangement until the owner rules.~~ **v2.31: RULED (M, 2026-10-15; §0.23
  AF-01, AF-70): independent services; GOV-02 reduced and accepted on the independent set; the R-ID-11 claim alerts
  go through the keeper's webhook (AF-34).** Marked at §0 items 3 and 18, §1 item 11,
  R-ID-3, R-ID-11, §8.2, §13 ID1, §14 GOV-02, §15.
- ~~**OPEN (owner): the lock vault.** Being redesigned as an **in-house vesting vault**; its schedule and redirect rules
  are pending.~~ **Superseded the same day by row 9 (PENDING REDESIGN: the lock lane is removed; the vault becomes an
  optional dev-supply lock at launch).** Kept for history: R-LV-1, DEC-4's interior (the six interface questions) and the lock-vault rows are not updated. Marked at
  §0 item 1, §6.13, §7, §13 DEC-4, §15. (Pending in the tooling too: DEPLOY-16 vault code-hash pins, the canary's
  `Locked` assertion, eventscan's `LockDeferred`; `TOOLING_D1.md` "Pending".) **v2.30: built and recorded in §0.22** (DEPLOY-16 is the vault's code-hash pin; the dev-lock canary's `Locked` check is in; eventscan's `LockDeferred` is gone).
- ~~**OPEN (owner): I7, invariant I-15 and the bond-latch timing.** Pending a ruling on adding `confirmBond()`.~~
  **Resolved the same day (row 8): accepted as a risk, no `confirmBond()`.** Note:
  the D1 reserve change (item 1b) moved the gas threshold below which a swap skips the bond read, and so cannot latch,
  to about **525,000** gas (was ~390,000); about **542,500** since R2-C-2's 204,000 reserve (§0.22 C10). Marked at R-MCAP-7 and §9.1 I-15.
- ~~**OPEN (owner): the keeper's `eth_call` fallback acceptance rule versus §8.4.** §8.4 says "simulate every crank
  with `eth_call` first"; the keeper's mandatory preflight is `eth_simulateV1` (DR-K-02); whether an `eth_call`
  fallback is acceptable, and on what rule, is not decided. Marked at §8.4 and §13.~~ **Decided (M, 2026-10-12,
  final; v2.30 §0.22 A, DR-K-13):** degraded mode only, with a critical alert; never normal operation.

**Not done by this branch (pending, from the D1 records):** every CREATE2 prediction and pin, the committed `.anvil`
bundles and sidecars, the rehearsal log and the SafeTx anchor sheet are address-dependent and **pending regeneration**
(they still show the pre-D1 bundle: 27 calls, 5 quotes; Bundle 1 now has 31 calls). `ArgusV6DeployScripts.t.sol` and
`IA3DeployChecks.t.sol` were updated but not run (memory). The site's headroom (786,000), the new errors
(`DuplicateWiredAddress`, `IdentityLaunchNotTakeoverEligible`, `SafeCastOverflowedUintToInt`) in the site and keeper
ABIs, and hiding "apply for takeover" on IDENTITY launches belong to the site and keeper branches (`DELTA_D1.md`
"Follow-ups"). `foundry.toml [rpc_endpoints]` still names non-official endpoints: frozen file, owner to change at the
next settings sign-off (no tool reads it).

### 0.22 v2.30: the vesting vault and the partial dev lock (V0–V5; owner rulings through 2026-10-12)

Records the vault work on `portal9/vesting-vault` (cut from `portal9/lane-removal` at `57a308e`; not pushed) and every
owner ruling it rests on. The code and its evidence are in `docs/portal9/SESSION_LOG.md` (x), (y), (z) and
`docs/portal9/V5.md`; the design in `docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md`. This document changes no code. The
v2.30 window itself made three comment-or-name changes, listed in table B. Every number below cites its record; a
ruling whose text is not in the repo says so and stays with its owner.

**A. Owner rulings recorded in v2.30.** "M" is the owner. "(x)" = the 2026-10-11 session log entry, which records
E1, E2–E9, E10 (overridden), E11, E12 (amended), E13, E14, E16, E18 and E20 as M's final rulings.

| # | Ruling | Decider, date | What it decides | Lands in | Record |
|---|---|---|---|---|---|
| A1 | **Lock lane removed**: no buyback-and-lock; burn, LP (LIQUIDITY) and holder / creator distributions stay | M, 2026-10-10 | Done in v2.29 (§0.21 item 10) | §3, §6.14 | `LANE_REMOVAL.md`; `077f682`, `db8905e`, `6163ef3`, `57a308e` |
| A2 | **Vault scope**: an optional dev-supply lock at launch, inside the one-signature launch, the launcher picking the schedule within limits (types (a) and (b)); and a **general-purpose** vesting vault (anyone, any ERC-20, same rules) | M, 2026-10-10 (design decisions 2 and 4) | The vault's two users | §5 step 12, §6.13 | design, header |
| A3 | **Beneficiary**: defaults to the locker; may name another wallet at lock time; then fixed forever (no transfer, redirect or admin override) | M, 2026-10-10 (decision 3) | R-VV-2 | §6.13, §15 | design, header |
| G1 | **Build the vault ourselves; Redbullish out.** "Unlock = a vesting contract finishing: all at once, or in intervals" (types (a) and (b), R-VV-3) | M, 2026-10-09 (the date and the unlock sentence: M's Yoga → Mac Mini handoff of 2026-10-11, §4–§5, supplied by M in chat on 2026-10-12 (the Yoga originals did not reach `docs/portal9/inbox/`); was "date not in the repo's records") | No external vault or interface; R-LV-1 removed | §0.1 item 1, §6.13, §12, §13 DEC-4, §15 | this section |
| G2 | **The beneficiary is named at lock time; default = the wallet that locked** | M, 2026-10-09 | Matches R-VV-2 (`lock`: zero = `msg.sender`) and E3 | R-VV-2, R-VV-13 | M's Yoga → Mac Mini handoff of 2026-10-11, §4–§5, supplied by M in chat on 2026-10-12 (the Yoga originals did not reach `docs/portal9/inbox/`); register DR-C-68 |
| G3 | **Locks are tied to the wallet that locked them, never re-resolved to the creator** | M, 2026-10-09 | Matches R-VV-2: the vault has no creator lookup or redirect (`src/ArgusV6VestingVault.sol:103`) | R-VV-2 | as G2; DR-C-69 |
| G3b | **The schedule is chosen per launch, within limits** | M, 2026-10-10 | Matches E10 (`LaunchParams.devLock`) and E8 (the vault judges the schedule) | R-VV-3, R-VV-13 | as G2; DR-C-70 |
| G3c | **Each lock's beneficiary is fixed forever; a later lock can name a different wallet** | M, 2026-10-10 | The same as A3 and E5 | R-VV-2 | as G2; DR-C-71 |
| G11 / I7 | "Option B" = **accept the bond-latch lag; no `confirmBond()`** (its read needs ≥ ~525k gas) | M, 2026-10-10 | The I7 ruling of record: **accepted risk, no `confirmBond()`** (§0.21 item 8, register DR-C-63). ~~What "option B" names is not defined in the repo: **M to confirm** that it is this ruling~~ The mapping is confirmed by M's own text (M's Yoga → Mac Mini handoff of 2026-10-11, §4–§5, supplied by M in chat on 2026-10-12 (the Yoga originals did not reach `docs/portal9/inbox/`)) | R-MCAP-7, §9.1 I-15, §15 | §0.21 item 8 |
| E1 | **Size pass first, measured** (the R-POR-12 margin) | M, (x) | V0 moved `checkWiring`, `validatePayout`, `emitLaunched` into `ArgusV6LaunchMath`: Portal 22,646 → 20,592; after V2 **21,234**, 2,766 under 24,000 (target in (x): ≤ 22,500 after V2) | R-POR-12 | (x); `4181b9f` |
| E2 | **No dividends while locked**: the vault in every launch's exclusion set | M, (x) | No code change (the slot was already excluded, bound, reserved) | §5 step 6, R-VV-12 | (x) |
| E3 | Beneficiary default = `openingBuyRecipient` (site pre-fills the launcher's wallet; editable before signing); in the vault's own `lock`, zero = `msg.sender` | M, (x) | | R-VV-2, R-VV-13 | (x) |
| E4 | A fixed beneficiary that becomes unusable (lost keys, a token's blocklist): **accepted**, disclosed on the site before signing | M, (x) | | §15 | (x) |
| E5 | **No top-up**: every lock is a new id | M, (x) | | R-VV-2 | (x) |
| E6 | **No extend** | M, (x) | | R-VV-2 | (x) |
| E7 | **Anyone may release**; it always pays the fixed beneficiary | M, (x) | | R-VV-5, R-VV-6 | (x) |
| E8 | **Limits**: first tranche ≥ 1 day; last tranche 7 days…5 years (1,825 days); interval 1–365 days; count 1–260; amount ≥ count | M, (x) | | R-VV-3 | (x) |
| E9 | **No schedule pre-check in the Portal** (variant 1c); the site pre-checks with `checkSchedule` | M, (x) | A bad schedule reverts the launch at step 12 | §5 step 3, §15 | (x) |
| E10 | **OVERRIDDEN: a partial dev lock.** `DevLock {lockBps, firstUnlockAfter, interval, count}`; locked = floor(out × lockBps / 10,000); the rest liquid to `openingBuyRecipient` | M, (x) | Replaces the recommendation "all of the opening-buy output" | §5 step 12, R-POR-2, R-VV-13 | (x); `81ff841` |
| E11 | **Relative schedule** (seconds from inclusion), recorded as absolute in the event | M, (x) | | R-VV-2 | (x) |
| E12 | **AMENDED: `OpeningBuy` unchanged**: recipient = `openingBuyRecipient`, tokensOut = the full output; the vault's `Locked` carries the locked part, depositor the Portal | M, (x) | Replaces the recommendation "recipient = the vault" | R-POR-9, R-VV-10, R-VV-13 | (x) |
| E13 | No on-chain per-token lock index; a per-beneficiary index, paginated | M, (x) | | R-VV-9 | (x) |
| E14 | No on-chain identity check of the vault in `wire`; `CheckPortal9` pins the code hash, `sweeper` and the limits | M, (x) | DEPLOY-16 | R-POR-11 | (x); `V5.md` §2.4 |
| E15 | **The vault in stage A**, CREATE2 singleton, constructor `(Safe)`; the external `lockVault` input and its has-code checks go | M (final; not listed in (x); recorded 2026-10-12) | Built in V5 | §10 step 3 item 4 | `V5.md` §2.1–§2.3; `b10654b` |
| E16 | `bucketState` a 4-tuple | M, (x) | Done in the lane removal | R-EX-1 | `LANE_REMOVAL.md` §1 |
| E17 | DELTA_D1's "I1 vault guards" and "I8c": moot, or restated against the vault | M (final; not listed in (x)) | **I1: MOOT (confirmed by M, 2026-10-12). I8c: MOOT (confirmed by M, 2026-10-12).** See "E17" below | — | this section |
| E18 | `PortalWiring.lockVault` → `vestingVault`, same position (slot 7) | M, (x) | | R-POR-11, R-VV-12 | (x); `81ff841` |
| E19 | What the site shows: (a) the launch form's dev-lock toggle, schedule, beneficiary (with the "fixed forever" warning) and live preview; (b) the token page's "Dev supply locked" badge (amount, % of supply, next unlock, schedule; never called a burn); (c) the beneficiary's locks and a Release button; (d) "lock tokens" for any token with the `exclusionStatus` warning | M (final; not listed in (x)) | The site (PR #144); not built on this branch | §8 | design E19 |
| E20 | Name `ArgusV6VestingVault` | M, (x) | | §4.1, §6.13 | (x) |
| N1 | **The Safe HOLDS its EURC canary dev-lock tokens**: the liquid half, and every tranche as it is released to it (anyone may release; it always pays the Safe). No sell-back for them, no code; what the treasury does with them later is outside the runbook. ~~The EURC canary's dev-lock tokens follow the existing canary sell-back rule: the liquid half when that rule runs, and each tranche as it vests and is released to the Safe~~ (M's earlier ruling of the same day, replaced) | M, 2026-10-12 (final) | **The gap is closed by this ruling, not by code** (C3 below) ~~Applied as far as the rule's mechanics go; the gap is OPEN~~ | §10 step 6; runbook 12.12, §6.1 | this section; register DR-OPS-34 |
| N2 | **The EURC canary carries the dev lock** (EURC because forge cannot simulate an Arc USDC transfer) | M, 2026-10-12 (M✓B: M's ruling on the V5 builder choice) | Register DR-OPS-35 was "B, not separately ruled by M" | §10 step 6 | register DR-OPS-35; `V5.md` §2.6 |
| C9 | **The live Uniswap v4 protocol fee: DISCLOSE and MONITOR.** §15 says it is enabled on Arc, with the facts; a plain-language disclosure for the site and the launch docs (`DISCLOSURES.md` D-1); the keeper alerts on any `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool (built in the keeper window). One try of the second official RPC for the unscanned range | M, 2026-10-12 (final) | The rescan (`rpc.drpc.mainnet.arc.io`, once): refused, HTTP 400 "ranges over 10000 blocks are not supported on free plan"; **24,730,314 → 25,633,073 stays unverified** | §15, §8.4b | this section (D, C9); register DR-OPS-36; `DISCLOSURES.md` |
| C10 | **The bond-read reserve: re-measure and bump** | M, 2026-10-12 (final) | ~~**187,000** (`3339d39f`): worst tail over 24 CREATE2 layouts × both orderings 155,214 + 20% = 186,257, rounded up to 1,000; headroom 787,000~~ **204,000 since R2-C-2 (M, 2026-10-13, final: option A; `b41aa913`):** the worst two-hop Universal Router tail 169,752 × 1.2 = 203,703, rounded up to the thousand. I-16 covers single-hop and two-hop routes through a Portal 9 pool (the pool first or last, both token orderings), each by ≥ 20%; three or more hops are an accepted limit (§15; a three-hop route measured 223,732). Headroom 804,000; a swap below ~542,500 gas skips the read | §6.15 R-MCAP-7 text, I-16, §0.21 item 1b, §15 | this section (D, C10); register DR-C-90, DR-C-94. **Re-audit RA-C-1 (2026-10-13, session (ai)): the extension to every first-party path computed 1,010,000 (the Zap's 3-leg sell, 841,554 × 1.2) > the 350,000 stop: STOPPED; 204,000 stands. DR-C-95 decided (M, 2026-10-13, final: option D): 204,000 stays; one- and two-hop UR routes guaranteed by ≥ 20%; three or more hops and every Zap sell accepted limits; the site sends every Zap call with ≥ 2,300,000 gas and UR routes over at most two hops (Zap buys, 198,995: covered without the 20% margin, M 2026-10-14)** |
| K13 | **§8.4: the keeper's `eth_call` fallback is allowed only as a degraded mode with a critical alert, never normal operation** (as built in PR #145, `1000dcd2`, `b0e5c962`) | M, 2026-10-12 (final) | DR-K-13 decided | §8.4, §8.4b, §13 K-FB | register DR-K-13 |
| G5 | **The site is a SPEC for Potato:** freeze the `ark-web` UI; the portable logic and the dev-lock / lane-removal changes go into a spec that Potato ports into `arguspad` (written in the site window, branch `portal9/site-spec`; not on this branch) | M, 2026-10-12 (final) | E19's site items and C6's site part are delivered as that spec | §8, E19 | register DR-S-31; `POTATO_HANDOFF.md` (0.5) row 13 |

**E17: I1 and I8c.** The repo holds only their names: `DELTA_D1.md` closes with "NOT in this delta (blocked on the lock
vault): I1 vault guards, I8c, lock terms", and the design notes that their definitions are not in the repo (§A.7, E17).
- **I1 ("vault guards"): moot on the repo's evidence.** The only vault guards the line ever had were the executor's on
  its lock path (`src/` at `8002ff1`): `LOCK_VAULT_GAS` 300,000 and `LOCK_VAULT_RESERVE` 40,000
  (`ArgusV6LaneExecutor.sol:59`, `:61`), the gas check that reverts `InsufficientGasForVault` (`:380`), the gas-capped
  `try deposit{gas: LOCK_VAULT_GAS}` (`:385`), `lockPending` / `retryLock`, and `_auth`'s `t.vault() != lockVault`.
  All were deleted with the lane (`077f682`); at this head `src/` names none of them except in NatSpec saying they are
  gone. No executor → vault call remains. The one call into the vault from a line contract is
  `ArgusV6LaunchMath.devLock` → `vault.lock`, inside the launch, where a failure reverts the whole launch by design
  (R-VV-13; nothing is stranded), and the vault it calls is the stage-A contract that `CheckPortal9` pins by code
  hash, sweeper and limits (DEPLOY-16). So there is nothing left for an executor vault guard to guard. ~~Because the
  ruling's own text is not in the repo, M confirms on reading that I1 meant these guards.~~ **M confirmed, 2026-10-12
  (final): I1 is MOOT; I1 = the lane executor's vault guards, all deleted with the lane in `077f682`** (`DELTA_D1.md`;
  register DR-C-87).
- **I8c: MOOT (M confirmed, 2026-10-12, final: the reading by elimination below; register DR-C-87).** ~~OPEN (owner: M).~~ Nothing in the repo records what I8c asks. Its siblings are Portal / LineControl hardening
  (I8a `wire` distinctness, I8b the checked cast, I8d the factory-kind correction; `DELTA_D1.md` rows 3–5), and I8c was
  deferred as "blocked on the lock vault". With no text, the repo cannot show that the lane removal or the vault makes
  it moot. M supplies the text; the dev team then checks it against the vault and the dev lock. ~~(2026-10-12: the 10-08
  implementation review, a possible source of its text, did not reach the repo; I8c stays OPEN.)~~
  **Session (ac), 2026-10-12:** the review reached the repo (`docs/portal9/audit/yoga-sources/`). It never writes
  "I8c". Its §3 has four rows sourced "I8"; Delta D1 lettered three (I8a, I8b, I8d). The only unlettered one is the
  vault rewrite's guards: a has-code check on the executor's `lockVault_`, a low-level call ("a missing contract is a
  deferral, not a revert") and a saturating subtraction for `locked`. Read by elimination, I8c is those guards, and
  against the vault and E14 they are **moot**: the executor's lock path they guarded (`ArgusV6LaneExecutor.sol:380-389`
  at `0105ca95`) was deleted in `077f682`; the vault has no external input or has-code check (E15) and `wire` has no
  identity check by design (E14), `CheckPortal9` pinning it instead (DEPLOY-16); the one vault call
  (`ArgusV6LaunchMath.sol:466`) is inside the launch, which a failure reverts (R-VV-13). ~~**Still OPEN (M), only to
  confirm the reading** (`audit/RECONCILE_1008.md` §4).~~ **v2.31 (AF-78, `R2 J9`): MOOT, as the first line of this item
  says (M, 2026-10-12, final; DR-C-87); nothing about I8c is open.**
- **"Lock terms"** (the third deferred item) are settled: R-VV-1…R-VV-13 and §5 step 12.

**B. What changed since v2.29** (commits on `portal9/vesting-vault` unless named).

| Item | What | Commits | Record |
|---|---|---|---|
| Lane removal | Done (v2.29 §0.21 item 10): 675 tests passed, 0 failed (163 fork) at `6163ef3` | `077f682`, `db8905e`, `6163ef3`, `57a308e` (`portal9/lane-removal`) | `LANE_REMOVAL.md` §4 |
| Delta D1 | Seven contract changes; status in the audit change log unchanged (Fixed-pending-verify). Its "not in this delta" list: lock terms settled, I1 moot, I8c moot (E17; both confirmed by M, 2026-10-12) | `b35efce1` … `f5a8913a` (`portal9/delta-decided`) | `DELTA_D1.md` |
| Tooling D1 | Its "Pending: vault-dependent pins" are done: **DEPLOY-16** is the vault's code-hash pin (`_checkVault`), the canary's `Locked` check is the dev-lock canary's, eventscan's `LockDeferred` went with the lane. Still open: the treasury add-on and the Safe owners / threshold (Potato), the approved config hash (M), `foundry.toml [rpc_endpoints]` (owner, frozen file) | `b10654b`, `163fabf`; `db8905e` | `TOOLING_D1.md` "Open items"; `V5.md` §2.4–§2.5 |
| V0 | Portal size pass, zero behavior change: Portal 22,646 → 20,592 (wiring −1,428, payout −461, emit −17 alone); launch gas +6,104 typical, +30,256 / +30,264 worst (plain / permit) | `4181b9f` | (x) |
| V1 | `ArgusV6VestingVault` + interface, `test/vault/` (unit, fuzz, invariants V-1…V-4); 5,460 bytes | `6d553f4` | (x) |
| V2 | The partial dev lock: `DevLock`, `BadDevLock`, `DevLockWithoutBuy`, `ArgusV6LaunchMath.devLock`; `lockVault` → `vestingVault`; selectors below; Portal 21,234, LaunchMath 13,041 | `81ff841` | (x) |
| V3 | The real vault in the integration and full-line fixtures; two test pins after the size pass | `3757dcb`, `62700e5` | (x) |
| Test hardening | The fee-constant guard proven by six plants (no change); the full-line fixture split into `FullLineHandler` (55,121 bytes) and the test (313,194, was 357,122), the dev lock in the full campaign (L0 50%, L4 100%) with the three VV invariants (21 / 21, 0 reverts) | `05299dc` | (y) |
| V4 | Mutants: the vault list 58 (57 killed, 1 equivalent, VV6), the dev-lock list 17 (17 killed); lane-removal X35 / X36 killed | `e742707` | (y); `audit/mutation/vesting-vault/RESULTS.md` |
| V5 | IA3DeployChecks fixed (16 failures, a missing config JSON in setUp since `d6027722`: 57 / 57, 59 / 59 with V5's two); mutant lists into `tools/mutate` (`make mutate-check`: 20 lists, 382 mutants, valid); I-13 exact-reason probe and the CI scope; the vault in stage A, `N_LINE` 17, wiring slot 7, the `lockVault` input removed, `_checkVault`, the eventscan vault events (45 tests), the EURC dev-lock canary, the stale canary literals since I2 fixed, the rehearsal without the vault stand-in. Final run: 794 forge tests passed, 0 failed | `a08bab1`, `1a06624`, `650198f`, `b10654b`, `163fabf`, `51f1b44`, `7845fc7` | (z); `V5.md` |
| v2.30 window | `IArgusV6Token` NatSpec (comments only; every size unchanged; 45 artifacts differ only in their CBOR metadata); R-VV citations in the vault and dev-lock tests (comments only, M's ruling of 2026-10-12); `test_PH6_buyback_wallet_or_lock_vault_as_the_safe_is_refused` → `test_PH6_buyback_wallet_as_the_safe_is_refused` | `37fa881`, `c5a116a`, `7b9a93b` | (aa) |

**C. Numbers** (each from the record named).

| What | Value | Source |
|---|---|---|
| Portal runtime | 22,646 (after the lane removal) → 20,592 (V0) → **21,234** (V2): **2,766** under the 24,000 gate, 3,342 under 24,576 | (x); this window's contracts-only `--sizes` build, unchanged |
| `ArgusV6LaunchMath` | 8,267 → **13,041** | (x); this window, unchanged |
| `ArgusV6VestingVault` | **5,460** | (x); this window, unchanged |
| `ArgusV6PartsFactory` (largest) | 22,930 | (x); this window, unchanged |
| Launch gas with a dev lock | p1d worst + 100% lock 13,144,669 (+ 50%: 13,124,891); permit worst + 100% 13,277,446 (+ 50%: 12,851,259); Arc fork worst + 100% (Permit2 batch) 13,098,528; all ≤ 15,000,000 | (x) |
| Vault deploy gas (fork) | 1,129,361; stages A + B 39,909,675 | `V5.md` §2.1 |
| EURC canary Safe transaction | 11,674,075 gas (the others 11.16–11.34 M) | `V5.md` §2.6 |
| Vault salt | `keccak256("argus.portal9.v1:VestingVault")` = `0xeb6fe444a546b08c048fa9870fae9a8dab0796980b8e20bbbb585ea7d8710604` | `V5.md` §2.1 |
| Selectors | `launch` `0x5c093a86` (was `0xe4bb3709`; before the lane removal `0x59a8d3e5`); `launchWithPermit` `0x4ec8cc7f` (was `0xad996317`); `previewTerms` `0x78a639da` unchanged | this build's artifacts (`out/ArgusV6Portal.sol/ArgusV6Portal.json`); (x); `LANE_REMOVAL.md` §6 |
| New errors | `BadDevLock()` `0x7c13a140`, `DevLockWithoutBuy()` `0xdcefb266` | `cast sig`, this window |
| Vault events (topic0) | `Locked` `0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043`; `Released` `0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01`; `SurplusSwept` `0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd` | `cast keccak`, this window |
| Tests | vault 41 (+3 in V4); p1d 67 (+8 dev lock); full line 35; IA3DeployChecks 59 / 59; ArgusV6DeployScripts 8 / 8; eventscan 45; total forge **794 passed, 0 failed** | (y), (z) |

**D. Open after v2.30** (each with its owner; nothing here is decided).
- **C1, regeneration (the dev team, then M).** **Local half done (2026-10-12, session (ad)):** the `.anvil` predictions, bundles, anchor sheets and the full local rehearsal (`91e262cc`, `e53a1f68`; runbook §9 (V5)); the production files and M's config-hash approval (DEPLOY-15) remain. The predicted addresses (17 line contracts + the Portal; the committed
  `.anvil` predicted file still names `lockVault` and is refused until regenerated), the `.anvil` bundles and
  sidecars, the SafeTx anchor sheet, the rehearsal fixture and log; then verify_batch's three stale tests pass; M
  approves the changed config hash (DEPLOY-15). The v2.30 NatSpec edit moved the CBOR metadata, so the init-code hashes
  of ten `src/` contracts changed with it (CreatorRegistry, Escrow, HookFactory, IdentityClaims, LaneExecutor,
  PartsFactory, Portal, TaxHook, Token, TokenFactory): regenerate after it (`SESSION_LOG.md` (aa)).
- **C2, the USDC canary buy at 12.5 (pre-existing; owner M, code the dev team).** Forge cannot simulate an Arc USDC
  transfer, so `CanaryPortal9Trade`'s USDC buy quote (DEPLOY-11) cannot run against the real chain; the rehearsal
  sidesteps it with the anvil stand-in. Decide how 12.5's USDC buys are quoted and sent (`V5.md` §8).
- **C3, the Safe's canary dev-lock tokens (N1): CLOSED by M's ruling (2026-10-12), not by code.** The Safe holds them
  (the liquid half and every released tranche); nothing is sold, so no Safe batch, anchor rows, per-tranche step or
  proceeds destination is needed. ~~The sell-back rule covers the canary trader's tokens: one by-hand step at 12.12 (runbook §6.1), after the final unpause, signed from the trader's own wallet (way A the site's panel, way B `cast` with the trader's wallet flag), then a return of every balance to the wallet that funded 12.1. Applied to the Safe's EURC canary tokens it covers **what is sold** (the liquid half, and each tranche once released to the Safe) but not **how**: (1) the seller is the Safe, which signs only Safe transactions, and §6.1 has no Safe path (any Safe batch must also pass `verify_batch.py` and the anchor sheet, DEPLOY-1..4); (2) the rule runs once at 12.12, while the 7 tranches vest daily from one day after the canary launch; (3) the return names the 12.1 funder, a rule written for the trader's balances; where the Safe's proceeds go is not written. Code a later window would need: a Safe-batch builder for the Safe's EURC canary-token sell (approvals to Permit2 and the Universal Router, the swap with a DEPLOY-11 minimum from a quote, `approve(…, 0)` after), with its anchor rows and `verify_batch` coverage; a release step (`release(id)` or `releaseMany`, permissionless; the status script already prints `released`) and a repeatable runbook step per tranche; and M's ruling on the proceeds' destination.~~
- ~~**C4, I8c (M)** (E17).~~ **C4 closed (2026-10-12):** M confirmed I8c MOOT (E17; DR-C-87). ~~**C5, the text of G2, G3, G3b, G3c (M).**~~ **C5 closed (2026-10-12):** their texts are in
  table A (from M's 2026-10-11 handoff).
- **C6, the keeper and the site (the dev team; Potato reviews).** The keeper re-inventory against PR #145 (the lane
  removal's list, `LANE_REMOVAL.md` §6; an optional release job, design §F.3); the site on PR #144 (E19's dev-lock UI,
  the regenerated ABIs and the selectors above).
- **C7, `tools/mutate/pymutate.py --check`** ~~still lists J8, J20 and F1 as stale (pre-existing; the dev team)~~ **2026-10-12: re-anchored; `--check` valid; each killed alone** (`SESSION_LOG.md` (ab)). A `pymutate` run still needs a green deploy-config baseline (the 3 stale verify_batch tests, C1).
- **C9, the Uniswap v4 protocol fee is live on Arc (2026-10-12; owner M).** Read live: Arc's PoolManager (`0x8366…0951`) had no protocol-fee controller at the fork pin 23,926,200, but its owner (`0xbCA3…5a75`) set one at block 24,430,314 (2026-10-05 18:10 UTC): `0x2f2bd3F43880b9644211f16d861b0672aaB23782` (a contract, 3,481 bytes). Between 24,430,314 and 24,730,313 it emitted 19 `ProtocolFeeUpdated` on Arc pools (values 125 to 1,000 pips per direction, 1,000 = 0.1%, the v4 maximum); the rest of the range to 25,618,870 was not verified (the RPC returned HTTP 403 to `eth_getLogs`). Which pools (Portal 8's included) is not established. It can set a fee on any pool, a Portal 9 pool included, at any time. Measured on a Portal 9 pool (`test_fork_v4ProtocolFee`): on a buy the fee comes on top of the creator's tax; on a sell it shrinks the creator's tax base. §15 says "monitor it, and disclose it if it is ever enabled on Arc": it is now enabled on Arc. ~~M decides the disclosure and the monitoring.~~ **DECIDED (M, 2026-10-12, final): DISCLOSE + MONITOR** (table A, C9): §15 states it with the facts; `DISCLOSURES.md` D-1; the keeper's `ProtocolFeeUpdated` alert (keeper window). The second official RPC refused the unscanned range once (HTTP 400, ranges over 10,000 blocks), so 24,730,314 → 25,633,073 stays unverified until the keeper scans it.
- **C10, the bond-read reserve's 20% margin (2026-10-12; owner M).** `test_fork_BondLatchGasSweep_tailCost` now fails: the worst measured tail is 155,214 (Delta D1 recorded 154,884), so 186,000 is 19.83% above it, not ≥ 20% (186,257 needed). The swap sweeps still pass (no revert at any gas limit). It passed in (z)'s final run (`7845fc74`); the only `src/` change since is (aa)'s `IArgusV6Token` NatSpec (`37fa8810`), which moved ten contracts' CBOR metadata and so their CREATE2 addresses; no `src/` change here. The tail moves with the deployed addresses, so it is re-measured at the audited commit (regeneration window). **DECIDED and DONE (M, 2026-10-12: re-measure and bump; table A, C10):** over 24 CREATE2 layouts the tail depends only on the token's side of the quote (154,884 as currency0, 155,214 as currency1, identical in every layout); the reserve is **187,000** (`3339d39f`), headroom 787,000; every `BondLatchGasSweep` test passes (session log (ac)). **Superseded by R2-C-2 (M, 2026-10-13, final: option A; DR-C-94; session log (ah)):** audit round 2 measured two-hop Universal Router routes through a Portal 9 pool: worst **169,752** (the pool first, a sell token → EURC → USDC, token = currency1, at a 450k limit), which 187,000 covered by 10.2% only. `BOND_READ_RESERVE` = **204,000** (`b41aa913`; 169,752 × 1.2 = 203,703, rounded up to the thousand). I-16 now covers **single-hop and two-hop** Universal Router routes through a Portal 9 pool, the pool first or last, both token orderings (regression tests `BondReadMultiHop`, `7aad7604`: worst two-hop 169,752, margin 20.17%; Portal 9 pool last 146,644; C10's single-hop layouts re-run at 204,000: 155,214, unchanged). **Three or more hops are not guaranteed** (accepted, §15: one three-hop route measured 223,732). Headroom **804,000**; a swap below about **542,500** gas (buy and sell, 2,500 grid) skips the read.
- **C8, the hand-off's open items (2026-10-12; text from M's 2026-10-11 handoff §4–§5, supplied in chat; recorded in
  `POTATO_HANDOFF.md` (0.5) and `DECISIONS_TREE.md` §6).** G4 the identity signer arrangement (Potato; conflicts with
  register DR-OPS-01's option A, see there); ~~G5 the site scope now that Potato owns the site in `arguspad` (M);~~ G5 **decided** (M, 2026-10-12; table A): the site is a spec for Potato (`portal9/site-spec`, site window); G6 the
  deployer wallet as the hot keeper key (Potato; deferred to the keeper cutover; unsafe if that wallet holds any admin
  role); G7 the Portal 9 team Safe's address and who creates it (Potato; never `0x1D79`); G8 / SITE-3 whether the
  `argus-keeper` writes are on (Potato); G9 who "the dev team" is, per item (M); G10 the heads-up to Potato (M, pending
  send); P1 Redbullish's admin keys on Portals 1–8 and the sweeper of `0xf616…` (Potato); K2 the Portal 8 failover
  before the old keeper stops (Potato); S1 the three off-chain monitors (owner per G9). S2–S4 and K3: no text
  anywhere (M to supply).

---

### 0.23 v2.31: Audit final changes (the P9 audit final changes; owner rulings of 2026-10-15 and 2026-10-16)

**Source of truth:** [`audit/P9_AUDIT_FINAL_CHANGES.md`](audit/P9_AUDIT_FINAL_CHANGES.md) (scope final, M, 2026-10-16), built from `R2` (Andrew's implementation review,
round 2) and M's rulings of 2026-10-15 and 2026-10-16. Every row of that file is listed here, with what this version
records and where the change lives; the status column is the file's (RULED / CONFIRMED rows are implemented;
INPUT rows only in the parts that need no value; WAITING rows wait on the external audit, which follows the code and
M manages). **No contract changes:** `src/` is the audit tag's (`portal9-audit-2026-10-14` = `e1fac943`), and the
bytecode sizes match the hand-off. Keeper rows are on branch `portal9/audit-final-1-keeper`, site rows on branch
`portal9/audit-final-1-site`; everything else is on `portal9/audit-final-1` (run A, session (al), commits `963890e6`,
`f1d6f3e6`, `eab9113d`, `16906f6b`, this version and the register and hand-off commits after it).

**Run A2 (2026-10-17, session (al-2)) updates this section in place** (the version stays v2.31): M's rulings of
2026-10-17 (the USDC canary tool, AF-18; the burst count 3; the explorer `arc.etherscan.io`; the extra fixes AF-04,
AF-24b, AF-26b and AF-97 extended to five surfaces; AF-83…AF-85) and the dev team's of 2026-10-17 (AF-24c, AF-26c,
AF-28b), and the keeper and site rows marked done with their branches and commits, read from the branches' own
records (keeper `portal9/audit-final-1-keeper` at `6941a652`, runs B, B2, B3; site `portal9/audit-final-1-site` at `38f03c10`, runs C, C2). Run A2's commits on
`portal9/audit-final-1`: `70f53284` (AF-18), `5e61ffe3` (AF-04), `e2fd5e7d` and `85750818` (AF-83), `08318a59` (register, AF-84),
`832245fe` (the changes file, AF-85), this update and the records after it. The deploy inputs added last are listed in
{a48.format("§4.8 of the changes file")} (register DR-OPS-40).

**M's rulings recorded.**
- **D-1: the keeper's bond refresh is OFF at deploy** (2026-10-16, per `R2 J3`): the longer badge lag is accepted
  (§15 "Live-USD bond", I-15, R-MCAP-7); it can be switched on later with no redeploy.
- **D-2: `R2`'s four rulings** (2026-10-15, confirmed 2026-10-16): identity signers held independently (I4); PRICE-1
  confirmed; all four deploy-day steps and the two stale lines fixed before deploy; the bond lag accepted.
- **D-3: every dev-team decision CONFIRMED as written** (2026-10-16): AF-16, AF-24, AF-25, AF-27, AF-29, AF-34, the
  AF-35 defaults, AF-36, the AF-39 indexing, AF-44, AF-49, AF-60…AF-63 and AF-90…AF-98, each with its reason.
- **M's rulings of 2026-10-17** (the changes file §3.2 row 10): the USDC canary buys from their own cast tool (AF-18);
  the fresh-recipient burst count is 3 identities within an hour (AF-34 (d)); the explorer is `arc.etherscan.io`
  (AF-32); the extra fixes AF-04, AF-24b, AF-26b and AF-97 extended to five surfaces; AF-83…AF-85.
- **The dev team's rulings of 2026-10-17, M informed** (row 11): AF-24c, AF-26c, AF-28b; AF-34's fresh-recipient
  difference between the keeper and the port accepted as is.
- **The 2026-10-08 rulings in full** (`R2 J1`; the ruled round-1 page never reached the repo): `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1. Of them,
  this version writes I3 (R-CR-1b, AF-72), I4 (AF-01, AF-70), I7 (AF-73), I8 (AF-74), I11 verification, takeovers and
  forfeits (AF-75…AF-77), I13's leftover (AF-78).

| Row | What v2.31 records | Where | Status |
|---|---|---|---|
| [AF-01](audit/P9_AUDIT_FINAL_CHANGES.md#41-signers-and-price-routes-owner-rulings) | Identity signers: three independent signing services, 2-of-3 (option A withdrawn); GOV-02 reduced and accepted on the independent set. The addresses (`identitySigners`, `identityColdSigner`) are inputs, added last | R-ID-3, §1 item 11, §8.2, §13 ID1, §14, §15; runbook §1 row 9; DR-OPS-37, DR-OPS-01, DR-D-08; the preflight's check of all three keys against the Safe owners and role addresses: AF-04 | RULED 2026-10-15 · INPUT (addresses; §4.8) |
| [AF-02](audit/P9_AUDIT_FINAL_CHANGES.md#41-signers-and-price-routes-owner-rulings) | PRICE-1: EURC and ARGUS price from one TWAP each, no v4 cross-check; M's ruling dated 2026-10-15; the single-source risk and its figures | §15 "Single price source"; DR-C-60 | RULED |
| [AF-03](audit/P9_AUDIT_FINAL_CHANGES.md#41-signers-and-price-routes-owner-rulings) | Keeper bond refresh at deploy: off, by M's ruling (the lag accepted) | §15, I-15, R-MCAP-7; DR-K-10; Q-19 | RULED 2026-10-16 |
| [AF-04](audit/P9_AUDIT_FINAL_CHANGES.md#41-signers-and-price-routes-owner-rulings) | The preflight refuses any of the three signer keys that is a Safe owner (offline and live), the deployer, the pauser or another role address (DR-D-08 over all three keys) | `tools/deploy-config/preflight.py` (`5e61ffe3`); runbook §1 row 9; DR-D-08 | RULED 2026-10-17 · **DONE** |
| [AF-10](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | USDC canary buys (12.5) and canary cranks (12.7) from the keeper's driver, not forge (revm cannot run Arc USDC's precompile) | runbook 12.5, 12.7, §3.0; `CanaryPortal9.s.sol`; `tools/portal9-broadcast`; DR-D-43 (`eab9113d`). ~~The keeper's canary-buy command is not built yet~~ The USDC buys: AF-18 | RULED · **DONE** |
| [AF-11](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | Freshness extension: re-measure, M's diff, approval, preflight | runbook §3.2; `tools/deploy-config/remeasure.py`; DR-D-44 (`eab9113d`) | RULED |
| [AF-12](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | Canary recovery (runbook §6.3) and report §5.3 rewritten against the current ABI and nonces 3–11, with the dev-lock case | runbook §6.3; `test_runbook.py` (`eab9113d`); DR-D-21 | RULED |
| [AF-13](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | No RPC URL on a command line: `--rpc-url arc` / `arc2`; `ARC_RPC_URL` only on an official or pinned host (`rpc.paidNodeHosts`) | `tools/deploy-config/rpc.py`, every tool, runbook (`eab9113d`); DR-D-45 | RULED |
| [AF-14](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | Runbook §8: launches are paused from construction | runbook §8 (`eab9113d`) | RULED |
| [AF-15](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | The deploy's own tests for AF-10…AF-14 | `test_remeasure.py`, `test_runbook.py` (`eab9113d`) | RULED |
| [AF-16](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | `verify_batch`: `maxSeedQuote` and the dev-lock opening buy within 1.10× the live value; live values on the anchor sheet | `tools/deploy-config/verify_batch.py` (`eab9113d`); DR-D-39 | CONFIRMED 2026-10-16 |
| [AF-17](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | Rehearsal script: `TMPDIR` default, `--fresh` | `tools/portal9-rehearsal` (`eab9113d`) | RULED |
| [AF-18](audit/P9_AUDIT_FINAL_CHANGES.md#42-deploy-day-runbook-scripts-and-tooling-r2-j4-ruled-fix-all) | The USDC canary buys (the USDC launch, bUSDC-EURC, bUSDC-ARGUS) from `tools/portal9-broadcast canary-trade-usdc`: cast against the node, the same 8 rounds one block apart, the same minimum out (the fill less 1%), the same wallet rule and approved-config hash, `--rpc-url arc` | `tools/portal9-broadcast`, runbook 12.5 (b) (`70f53284`); DR-D-47 | RULED 2026-10-17 · **DONE** (not yet run against Arc) |
| [AF-20](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Basket bond-refresh proof: one `BondPriceUpdated` per non-USD constituent | `portal9/audit-final-1-keeper` `2ea22531`; DR-K-10 | RULED · **DONE** |
| [AF-21](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Degraded mode: a receipt with a skip reason counts as a no-op for the backoff | `portal9/audit-final-1-keeper` `782943d5` | RULED · **DONE** |
| [AF-22](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Holder policy `p9: true` with `send.json` holders off is refused, with a critical alert | `portal9/audit-final-1-keeper` `b24c0ac5` | RULED · **DONE** |
| [AF-23](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | `wallet-underfunded` warning between one send and floor + one send | `portal9/audit-final-1-keeper` `998c1b39` | RULED · **DONE** |
| [AF-24](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Every crank mode needs a valid webhook; `handoff-check` requires D-1's five conditions (`webhook`, `p9-module-on`, `p9-deployment`, `p9-monitor`, `p8-source`) | `portal9/audit-final-1-keeper` `441e3814`; DISCLOSURES D-1 (`16906f6b`); DR-K-17 | CONFIRMED · **DONE** |
| [AF-24b](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | `handoff-check --pre-deploy`: `webhook` and `p8-source`; the three P9 conditions deferred until deploy | `portal9/audit-final-1-keeper` `c7d2804e`; DR-K-21 | RULED 2026-10-17 · **DONE** |
| [AF-24c](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | `handoff-check --post-deploy` (all five conditions, sending allowed; step 3.6); `--pre-deploy` refused once P9 is on | `portal9/audit-final-1-keeper` `738fc15a`; DR-K-21 | dev team 2026-10-17 · **DONE** |
| [AF-25](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | P8 failover on at cutover; `cutover-compare.ts preflight` marks the old keeper stoppable only after a full live P8 pass | `portal9/audit-final-1-keeper` `34f0fa6a`; runbook §10 (`eab9113d`); DR-K-18 | CONFIRMED · **DONE** |
| [AF-26](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Official Arc endpoints only in the env example and both probes; URLs from env, never argv, never printed | `portal9/audit-final-1-keeper` `fccbb177`, `920b0329` | RULED · **DONE** |
| [AF-26b](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Official-host allowlist at startup (`operations.json` `rpc.paidNodeHosts`); the three evidence scripts on the same list | `portal9/audit-final-1-keeper` `f989f13d`, `b11d498b`; DR-K-22 | RULED 2026-10-17 · **DONE** |
| [AF-26c](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | The probes' host check; official hosts printed by name; CI runs `--pre-deploy` | `portal9/audit-final-1-keeper` `e5955943`, `12da2158`; DR-K-22 | dev team 2026-10-17 · **DONE** |
| [AF-27](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | One launch per pass on day 1, bound B(N) = 4·N·(1 s + t_pass) | `portal9/audit-final-1-keeper` `47031d72` (record; no code); DR-K-19 | CONFIRMED · **DONE** |
| [AF-28](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Keeper CI: green locally at each run's head (run B3: 689 tests, 688 pass, 1 skipped); no hosted run (blocked; the runner is AF-46) | `portal9/audit-final-1-keeper` `920b0329`, `56a72145`, `12da2158` | RULED · **DONE in part** |
| [AF-28b](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | Run B3's residuals: #3, #4, #5 accepted; #1 (no mode accepts a sending host before deploy), #2 (step 3.5 omits the holder keystores), #6 (the stale restore step and README line 8) queued for the next keeper pass | `portal9/audit-final-1-keeper` `6941a652` (record); DR-K-23 | dev team 2026-10-17 · #1, #2, #6 **QUEUED** |
| [AF-29](audit/P9_AUDIT_FINAL_CHANGES.md#43-keeper-r2-j5-f2c99fbc) | TWAP-versus-spot deviation guard for EURC and ARGUS (`twapGuard`, band required, no default) | `portal9/audit-final-1-keeper` `e83704c1`; DR-K-20 | CONFIRMED · **DONE** · INPUT (venues and band, §4.8) |
| [AF-30](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | The seed check is `seed <= maxSeedQuote` | `portal9/audit-final-1-site` `7f711446` | RULED · **DONE** |
| [AF-31](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | The Portal pinned by the manifest address plus its code hash, at startup | `portal9/audit-final-1-site` `ed5350c8` | RULED · **DONE** · INPUT (the hash, after deploy) |
| [AF-32](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | Official Arc RPC and explorer pinned (the explorer `arc.etherscan.io`, M 2026-10-17); the index RPC is the paid node | `portal9/audit-final-1-site` `db5c4cb0`, `441743c1`; DR-OPS-28 | RULED · **DONE** |
| [AF-33](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | "Argus" everywhere, the staged DefiLlama and GeckoTerminal texts included | `portal9/audit-final-1-site` `a58a5a17` | RULED · **DONE** |
| [AF-34](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | (a) the keeper's alerts as the alerting path; (b) claim alerts through the keeper's webhook (keeper `8cf5f409`); (c) the owners; (d) a fresh recipient warns, 3 identities within an hour are critical (M, 2026-10-17). The keeper's wider "fresh" accepted as is (the dev team, 2026-10-17) | `portal9/audit-final-1-site` `d4c6622e`, `aef29082`; DR-S-34 | CONFIRMED · **DONE** |
| [AF-35](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | The port's missing steps (zap first, Permit2), the defaults, the trade path | `portal9/audit-final-1-site` `579b4790`; DR-S-35 | RULED / CONFIRMED · **DONE** |
| [AF-36](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | The opening buy's `minTokensOut` = quote less slippage | `portal9/audit-final-1-site` `44f4a2dc`; DR-S-36 | CONFIRMED · **DONE** |
| [AF-37](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | Two hops can't be enforced on aggregators; the site routes launch-pool trades itself | `portal9/audit-final-1-site` `1b33a551` | RULED · **DONE** |
| [AF-38](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | D-1's publication gate restores `pending == 0` (site side) | `portal9/audit-final-1-site` `059fa50e`; DISCLOSURES (`16906f6b`) | RULED · **DONE** |
| [AF-39](audit/P9_AUDIT_FINAL_CHANGES.md#44-site-spec-r2-j6-7c226ee8-s1s4) | latest − 32, not "finalized head"; Transfer and Swap indexed | `portal9/audit-final-1-site` `f16dec3f`; DR-S-37 | RULED / CONFIRMED · **DONE** |
| [AF-40](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | `make build` passes: the `view` fixes (three) and the forge-lint warnings `-D warnings` fails on | tests (`963890e6`) | RULED |
| [AF-41](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | I-15 harness: every launch's block-opening tick taken at the start of every handler call; R2's counterexample as a regression | `test/fullline/` (`963890e6`) | RULED |
| [AF-42](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | Zap handler: a full-depth run must call the Zap | `ArgusV6FullLineInvariant.t.sol::afterInvariant` (`963890e6`) | RULED |
| [AF-43](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | Round-1 review tests: the F1 band test and the 10:90 fairness case; the mapping of the rest | `ArgusV6BondWriteBand.t.sol`, `ArgusV6P4bAttacks.t.sol`; `AUDIT_TEST_INDEX.md` §22 | RULED |
| [AF-44](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | `check-reqs`: a requirement amended in v2.29 or later needs a test dated at or after its amendment; `correctDexFactoryKind` tests cite R-LC-3 | `tools/check-reqs` (`963890e6`); DR-D-42 | CONFIRMED 2026-10-16 |
| [AF-45](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | Vault gas §8.2 stands (R2's cold run matched) | — | CLOSED |
| [AF-46](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | CI ready for a large or self-hosted runner; standard JSON published (`make stdjson-bundle`, the `stdjson` job). The runner is M's decision | `.github/workflows/portal9.yml` (`963890e6`); DR-OPS-38 | RULED · INPUT (runner) |
| [AF-47](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | R2's eight targeted tests and evidence files | — | INPUT (Andrew) |
| [AF-48](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | The 64 Fixed-pending-verify findings and `618640bb` | the external audit (§6) | WAITING |
| [AF-49](audit/P9_AUDIT_FINAL_CHANGES.md#45-build-tests-ci-and-the-audit-record-r2-j7-r2-runs) | Slither's reentrancy detectors run on `src/`: 27 results, no defect | `AUDIT_PACKAGE_DRAFT.md` §10; DR-D-46 | CONFIRMED 2026-10-16 |
| [AF-60](audit/P9_AUDIT_FINAL_CHANGES.md#46-contract-lows-r2-j8-each-is-the-dev-teams-decision-recorded-with-a-reason-no-src-change) | Zap sell revert band: accepted; §15 and I-16 state the real condition | §15, I-16; DR-C-97 | CONFIRMED 2026-10-16 |
| [AF-61](audit/P9_AUDIT_FINAL_CHANGES.md#46-contract-lows-r2-j8-each-is-the-dev-teams-decision-recorded-with-a-reason-no-src-change) | `wire` vault slot: accepted on chain; stage B and the pre-wire check refuse a vault at the PoolManager, PositionManager, FeeRouter or Portal | `Portal9PortalStage.sol`, `CheckPortal9.s.sol` (`eab9113d`); DR-C-98 | CONFIRMED 2026-10-16 |
| [AF-62](audit/P9_AUDIT_FINAL_CHANGES.md#46-contract-lows-r2-j8-each-is-the-dev-teams-decision-recorded-with-a-reason-no-src-change) | Double-entry-point token in the vault: accepted as Info, documented | §15; vault doc §5.2 (`16906f6b`); DR-C-99; the "Lock tokens" UI copy `portal9/audit-final-1-site` `7777ef49` | CONFIRMED 2026-10-16 · **DONE** |
| [AF-63](audit/P9_AUDIT_FINAL_CHANGES.md#46-contract-lows-r2-j8-each-is-the-dev-teams-decision-recorded-with-a-reason-no-src-change) | Rebase and reflection yield as sweepable surplus: accepted, documented | §15; vault doc §5.2, §6 (`16906f6b`); DR-C-100; the "Lock tokens" UI copy `portal9/audit-final-1-site` `7777ef49` | CONFIRMED 2026-10-16 · **DONE** |
| [AF-70](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | Every option-A passage restated for independent services | this file (§0 items 3 and 18, §0.19 items 11 and 14, §0.21, §1 item 11, R-ID-3, R-ID-11, §8.2, §10 step 4, §12, §13 ID1, §14 GOV-02, §15); runbook, hand-off docs, audit package, tools' text (`16906f6b`) | RULED |
| [AF-71](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | "Five quotes" corrected to seven | register `:174`; deploy-scripts report (`16906f6b`) | RULED |
| [AF-72](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | R-CR-1b states the accepted risk in the ruling's words | R-CR-1b | RULED |
| [AF-73](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | I-15, §15 and R-MCAP-7 restated: the latch condition and the accepted lag with the refresh off | I-15, §15, R-MCAP-7 | RULED |
| [AF-74](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | I8: `correctDexFactoryKind` is option E; "unused" is not checked on chain; accepted | DR-C-96 (§0.21 item 1e already records option E) | RULED |
| [AF-75](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | Verification: the Etherscan team takes over after a one-time handover; C21 closed (v2.32, AF-106: C21 is item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling); Sourcify dropped from §10 step 5 (done in v2.29) | DR-OPS-13; §10 step 5 | RULED |
| [AF-76](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | Identity launches cannot be taken over (R-CTO-3 and §3 say so since v2.29, Delta D1 I11) | R-CTO-3, §3 (no change needed) | RULED |
| [AF-77](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | Forfeits: the DefiLlama adapter labels them as dividends; fix later | §15, §8; DR-S-24 | RULED |
| [AF-78](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | I8c MOOT; the OPEN clause struck | §0.22 (E17) | RULED |
| [AF-79](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | Vault doc: the rounding sentence, the double-entry-point exception, the surplus list | `handoff/PORTAL9_VESTING_VAULT.md` (`16906f6b`) | RULED |
| [AF-80](audit/P9_AUDIT_FINAL_CHANGES.md#7-how-a-code-run-uses-this-file) | This version | this file; v2.30 kept as written | RULED |
| [AF-81](audit/P9_AUDIT_FINAL_CHANGES.md#7-how-a-code-run-uses-this-file) | Hand-off documents refreshed | `docs/portal9/handoff/` | RULED |
| [AF-82](audit/P9_AUDIT_FINAL_CHANGES.md#7-how-a-code-run-uses-this-file) | Register entries | `DECISIONS_REGISTER.md` | RULED |
| [AF-83](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | The R-ID-3 recovery test models three independent services: one breach alone cannot sign; two must be breached | `test/p3/ArgusV6IdentityClaims.t.sol` (`e2fd5e7d`, `85750818`) | RULED 2026-10-17 · **DONE** |
| [AF-84](audit/P9_AUDIT_FINAL_CHANGES.md#47-spec-and-document-text-r2-j9-ruled-apply-at-the-next-spec-bump) | DR-S-29 restated for three independent services: the backup key (`identityColdSigner`) does not sign in normal operation; a claim it signs is flagged | DR-S-29 (`08318a59`) | RULED 2026-10-17 · **DONE** |
| [AF-85](audit/P9_AUDIT_FINAL_CHANGES.md#48-deploy-inputs-af-85) | The deploy inputs added last, each with who supplies it, its file and key, and what refuses until it is filled | the changes file §4.8; DR-OPS-40 | RULED 2026-10-17 · **DONE** |
| [AF-90](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Testnet: no public testnet run; the anvil rehearsal at the deploy head with the real keeper is the gate | §10 step 0; DR-D-23 | CONFIRMED 2026-10-16 |
| [AF-91](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Pin bounds, not values: each re-measured value within its band of the last approved one, or M accepts it explicitly | `remeasure.py`, the preflight (`eab9113d`); DR-D-05 | CONFIRMED 2026-10-16 |
| [AF-92](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Canary opening buys: the quote less 1% (already so: only the EURC dev-lock canary has an opening buy) | DR-D-20 (no change needed) | CONFIRMED 2026-10-16 |
| [AF-93](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Three input-binding Lows fixed (bundles bound to the predicted file; zero baskets refused; stand-ins refused by the gate); the rest accepted | `Portal9DeployBase.sol`, `CheckPortal9.s.sol`, `verify_batch.py`, `portal9-deploy` (`eab9113d`); DR-D-24 | CONFIRMED 2026-10-16 |
| [AF-94](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Index ERC-20 Transfer and PoolManager Swap | on branch `portal9/audit-final-1-site` `f16dec3f`; DR-S-37 | CONFIRMED 2026-10-16 · **DONE** |
| [AF-95](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | The site's four Lows fixed (minimum out, CSP nonces, HSTS, the unwired WalletConnect dependency) | on branch `portal9/audit-final-1-site` `44f4a2dc`; DR-S-38 | CONFIRMED 2026-10-16 · **DONE** |
| [AF-96](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | Treasury key holders | the changes file §4.8 | INPUT (Potato) |
| [AF-97](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | One bearer token per surface: three (2026-10-16), extended by M (2026-10-17) to five: `PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN` (may be public, status code only), `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN`; the shared token retired. PR #144's planned CTO operator page has no token yet: it gets its own when the CTO monitor (site spec O11) is built | `portal9/audit-final-1-site` `42ec4999`, `8fced06c`; DR-OPS-39 | CONFIRMED 2026-10-16 · RULED 2026-10-17 · **DONE** · INPUT (the values) |
| [AF-98](audit/P9_AUDIT_FINAL_CHANGES.md#5-the-builder-defaults-and-the-dev-teams-open-items-decisions) | DR-C-40 and DR-C-19 accepted as reviewed by the internal audit and audit round 2 | DR-C-40, DR-C-19 | CONFIRMED 2026-10-16 |

### 0.24 v2.32: Audit round 3 (`R3`; owner rulings of 2026-10-16…19)

**Source of truth:** [`audit/P9_AUDIT_FINAL_CHANGES.md` §4.10](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3), built from `R3` (Andrew's heavy pass, round 3,
2026-10-17 / 18) and M's rulings recorded on it: **J10** and **J11** (2026-10-17); the takeover fee, the dust sells
and the Zap legs (2026-10-18); dRPC retired (2026-10-16). **M confirmed every R3 recommendation on 2026-10-19.** The
dev team's ruling on J10's latch (2026-10-19): R-HOOK-7 as written. The register records J10 as **DL25** (DR-C-101),
J11 as **DL26** (DR-C-102), the takeover fee (DR-C-103), the dust (DR-C-104), the Zap (DR-C-105), dRPC (DR-OPS-41) and
the extension after bundle 1 (DR-D-48).

**Contract changes (the no-`src/` rule ends for AF-100…AF-103 only, M 2026-10-19; for AF-120, run A5b, the dev
team's fix of 2026-10-19; and for AF-121 and AF-122, run A5c, M's ruling of 2026-10-19).** The bytecode of the Portal, the
TakeoverDesk and the Zap changes, so the audit tag `portal9-audit-2026-10-14` (`e1fac943`) no longer matches the line;
a new tag is run A6's. Everything derived from the build is regenerated (AF-112). Run A5's commits are on
`portal9/audit-final-1` (session (am)); the keeper and site rows are on their branches.

| Row | What this version records | Where in this spec | Where it lives |
|---|---|---|---|
| [AF-100](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **J10 (DL25): the opening buy may cross the bond.** `BundleCrossedTheBond` and its `getSlot0` read deleted from `_buys`; `Slippage` and the OPENING class kept. The latch, measured: never within the launch or its block; the next block's first public-class swap latches | §5 step 12, R-POR-5, AR-3 (struck) | `src/ArgusV6Portal.sol` |
| [AF-101](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **J11 (DL26): a contract launcher names its creator of record**: a WALLET launch's `payout.wallet` (zero refused; SPLIT refused, `ContractLauncherWithoutWallet`); IDENTITY keeps the launcher; EOAs and `launchWithPermit` unchanged. **Two roles since AF-120:** the payout wallet is the **creator of record** only; the **address key** stays the launcher. ~~the creator keys `_predict`; `tools/mine-hook-salt` resolves it the same way~~ | §5 step 9, R-CR-1b, R-POR-10 | `src/ArgusV6Portal.sol` |
| [AF-102](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **The takeover fee on a rejection**: kept and credited to the router; the deposit refunded; expiry and cancellation refund both; `approve` unchanged | R-CTO-5, §15 "Contest griefing" (250 USDC per round) | `src/ArgusV6TakeoverDesk.sol` |
| [AF-103](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **The Zap's launch-leg amount above int256's maximum** reverts `SafeCastOverflowedUintToInt`, not `ZeroAmount`; the header says a whitelisted pool can take up to the call's slack | R-BSK-5 (unchanged text), §7 | `src/ArgusV6Zap.sol` |
| [AF-104](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **Dust sells in second 0**: accepted, no code change | R-HOOK-5 | — |
| [AF-105](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **The Zap whitelist policy**: standard Uniswap v3 and Aero Lite pools only | §7 | runbook |
| [AF-106](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **C21** is item 21 of the spec v2.8 review (2026-10-02), "Verification: the requirements are not written", closed 2026-10-08 with the Etherscan handover ruling | §0.23 (AF-75) | register DR-OPS-13 |
| [AF-107](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **dRPC retired** (M, 2026-10-16): the allowlist is `rpc.mainnet.arc.io` plus the pinned `rpc.paidNodeHosts` | §0.21 item 2c, §10 step 5 (struck history) | `tools/deploy-config/rpc.py`, the configs, the runbook |
| [AF-108](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **The `stdjson` job** exports `AUDIT` as the dispatched commit | §10 step 5 | `.github/workflows/portal9.yml` |
| [AF-109](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **`canary-trade-usdc --simulate`**: the deploy-day mainnet dry run, nothing sent | §10 step 6 | `tools/portal9-broadcast`, runbook 12.5 |
| [AF-110](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **The freshness extension after bundle 1**: `measuredAtBlock` only, the values exact | §10 step 5 | `tools/deploy-config/remeasure.py`, runbook §3.2 |
| [AF-111](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **Runbook §6.3's script** bounds its new words and requires a future deadline | §10 step 6 | runbook §6.3 |
| [AF-112](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **Everything derived from the build** regenerated; sizes and margins | §10 | the `.anvil` files, the deploy-scripts report |
| [AF-113…AF-116](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **Keeper, run B6** (`portal9/audit-final-1-keeper`) | §8 | keeper; pending |
| [AF-117…AF-119](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **Site spec, run C5** (`portal9/audit-final-1-site`): v2.32 bound, dRPC retired, J10, J11, the takeover fee | §8 | site spec; pending (run C6) |
| [AF-120](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **J11 address key: the caller, not the payout wallet** (run A5's finding 1; the dev team's fix, 2026-10-19). AF-101 keyed a contract launcher's token, escrow, locker and hook on `payout.wallet`, so anyone could launch from a contract naming a victim's wallet (an EOA's too) with the victim's salts, name and symbol, take the victim's announced addresses with its own taxes, snipe list and opening buy, and make the victim's launch revert `TokenSaltUsed`. Now the **address key** (`_predict`, the factories' deploy and predict calls, the hook's init code) is always the launcher: `msg.sender` on `launch`, the signer on `launchWithPermit`; the **creator of record** (`CreatorRegistry.bind`, `Launched.creator`, every creator-keyed read) stays as J11 ruled. The prediction views take the launcher (`predictToken(launcher, …)`, `predictEscrow`, `predictLocker`, `hookInitCodeHash`); `tools/mine-hook-salt` takes `--launcher` and refuses AF-101's wallet flags. EOA and permit addresses unchanged | §5 steps 4, 5, 9; R-CR-1b, R-POR-10 | `src/ArgusV6Portal.sol`, the factories (parameter names), `tools/mine-hook-salt` |
| [AF-121](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **`Launched` names the launcher** (run A5b's finding 1; M's ruling, 2026-10-19). Since AF-120 a contract launcher's creator of record is its `payout.wallet`, which can be **any** address, so `Launched.creator` and the registry could name a victim (or a famous address) who never launched, and no event said who did. `Launched` now ends with **`address launcher`** (the address key: `msg.sender` on `launch`, the signer on `launchWithPermit`), unindexed (the three indexed slots are `token`, `creator`, `quote`); every earlier field keeps its order and data offset. New topic0 **`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`** (was `0xbeab4017…dc24a4c`). Indexers and the keeper and site syncs read `launcher` for "launched by" and `creator` for the creator of record only | §5 step 13, R-POR-9, R-CR-1b | `src/interfaces/IArgusV6Portal.sol`, `src/libraries/ArgusV6LaunchMath.sol` (`emitLaunched`), `src/ArgusV6Portal.sol`; `tools/portal9-eventscan`, `tools/deploy-config/launch_verify.py`, `tools/portal9-deploy` |
| [AF-122](audit/P9_AUDIT_FINAL_CHANGES.md#410-audit-round-3-r3) | **`ArgusV6Types.sol`'s stale comments**: `LaunchParams.tokenSalt` says `keccak(portal, launcher, tokenSalt)` and `PermitData.signer` names the address key (AF-120). Comments only, but with `bytecode_hash = "ipfs"` they move the metadata (and so the predicted address) of every contract importing the file; held back in run A5b, applied in A5c since nothing is deployed | — | `src/types/ArgusV6Types.sol` |


**Corrected 2026-10-21 (run A7, AF-141; the file name and version are kept: text corrections only, no requirement
changes).** Two passages still said what the final line no longer does:
1. §0.21 row 2j (DEPLOY-10..15) and §10 step 6 (the v2.29 canary note) said the **keeper is stopped during step
   12.7**. It is not: since AF-10 (`R2 J4`) the production keeper's driver cranks the nine canaries at 12.7, and the
   forge canary crank is refused on a production config (runbook 12.7, §3.0 item 6; `--keeper-stopped` removed,
   AF-86 item 11). Both struck and restated.
2. §13 **ID1** still led with v2.27's option-A text and carried the independent-services decision only as a v2.31
   note. It now states the decision (three independent services, 2-of-3; AF-01, AF-70), with the option-A text struck.

Recorded in `audit/P9_AUDIT_FINAL_CHANGES.md` §4.12 (AF-141).

## 1. Summary
Portal 9 is a new, immutable launchpad line that replaces Portal 8 for new launches. It keeps what Portal 8 got right:
- **every fee and tax is taken in the quote asset**;
- per-swap dividend accrual;
- single-sided seeding with the whole supply locked as LP;
- burn~~, lock~~ and liquidity lanes (~~**PENDING REDESIGN (owner, 2026-10-10):** the lock lane is being removed; §0.21 item 9~~ **lane removal, 2026-10-10:** the lock lane is removed, there is no buyback-and-lock; §0.21 item 10); **v2.30:** plus an optional, partial dev-supply vesting lock of the opening buy at launch (§5 step 12, §6.13);
- CREATE2 determinism.

It fixes what the audit found, and adds what the owner asked for:

1. The fee is **exactly the creator's 1–10% tax per leg**. The hidden 1% base fee is gone, the pool LP fee stays 0, and
   there is no base fee of any kind.
2. Fees are booked as **ERC-6909 claims**. The first-buy revert and the blocklist trading brick are gone. The forced
   dev buy is replaced by a tiny **seed buy that burns**.
3. **Vanity token addresses** return: CREATE2, default `3e3` suffix, custom prefix/suffix.
4. **Keeper-friendly**: every lane permissionless and quote-agnostic.
5. **A Safe can pause new launches.**
6. **The platform fee share is Safe-adjustable** (0–70%, default 30%, new launches only).
7. **Supply is fixed at 1B.**
8. **Creator-controlled lanes skip only the anti-snipe surcharge**, never the tax.
9. **A rebuilt CTO process** (application + deposit + Safe approval).
10. **The platform's revenue is split automatically 80/20** (buyback / team).
11. **No single hot key** controls identity fees: a 2-of-3 independent signer set (v2.0). ~~(at deploy, one hot service holds two keys: see below). **v2.27 (option A, M 2026-10-06; §0.19 item 11):** at deploy the three keys are not independent … **OPEN (owner), v2.29 (§0.21):** … option A stands until the owner rules.~~ **v2.31 (AF-01, AF-70; M, 2026-10-15): the set is independent at deploy: three signing services, one key each, so one breach cannot sign a claim (R-ID-3, §8.2, §15).**
12. **X/GitHub identity fees** are claimable to any wallet, **instantly and without limits**, under 2-of-3 server signatures, with room for more social
    providers.
13. **Crank manipulation protection:** a rate-limited reference, price-bounded one-sided cranks and a per-launch,
    quote-metered buyback bucket (v2.0).
14. **Hard-coded USD starting market cap and USD bond milestone**, identical for every quote asset (§6.15).
15. **Basket quotes:** a launch can pair against one tokenized basket of approved quote assets, e.g. USDC/ARGUS 50/50
    (§6.16).

Plus: no payout changes after launch except Safe recovery, a Safe-approved request from the leg's own wallet, or CTO; launch-time splits across up to 10 wallets; pay in
the quote asset only.

## 2. Goals and non-goals
**Goals**
- G1. A trader pays exactly the configured tax, 1–10% per leg, in the quote asset, plus only the documented 3-second
  anti-snipe surcharge. No base or pool fee. (Uniswap v4's own protocol fee is outside Argus's control; it is listed in
  §15.)
- G2. No trade on a Portal 9 pool can revert because of fee delivery (float, blocklist or recipient state).
- G3. Every escrow is solvent to the wei at all times, including 6909 claims and reclassified dividends.
- G4. No key can redirect an existing creator stream except:
  - (a) the Safe's documented recovery and identity powers;
  - (b) an approved CTO;
  - (c) a Safe-approved change requested by that leg's own payout wallet (R-CR-3b).
  
  Every such action emits one indexed event.
- G5. Launches cannot be front-run, squatted, re-priced mid-flight, or impersonated with official bytecode.
- G6. Platform revenue lands 80/20 in two wallets the Safe can reassign at any time, without manual splitting.
- G7. Everything a keeper needs is permissionless, batchable and quote-agnostic.

**Non-goals (v1)**
- The **global keeper** covering Portals 1–9 is a separate PRD. Only interim Portal 9 coverage is in scope (§8.4).
- Buyback automation. The 80% wallet buys back manually or with its own tooling.
- Paying out in an asset other than the quote. Dropped.
- Any change to Portal 8 or earlier contracts. Portal 8 gets operational fixes only (§11).
- Upgradeability. No proxies, no delegatecall upgrades, no selfdestruct.
- A configurable base or pool fee. Fixed at 0, permanently.
- A trustless identity proof (zkTLS). Deferred; Option C is v1.

## 3. Definitions
- **Quote:** the asset a launch trades against: USDC `0x3600000000000000000000000000000000000000` (the 6-decimal ERC-20
  view of native USDC), EURC, cirBTC, XAUM, WETH, ARGUS, **GBPA `0xbbe6aab0ed76e90aea0d1cd978ec231c8adcdf8b`** (v2.5,
  Portal 8's seventh quote), or any asset the Safe admits later.
- **Leg:** buy or sell. **Tax:** the creator-chosen fee per leg, 100–1,000 bps.
- **Surcharge:** the anti-snipe opening charge, Portal 8's schedule (DL2): `9,900 >> ((elapsed × 14) / 3)` bps, i.e.
  **9,900 bps in second 0, 618 in second 1, 19 in second 2, 0 from second 3**. It goes 100% to the treasury. The
  schedule is fixed.
- **Treasury share (`treasuryBps`):** the platform's slice of every fee, taken off the top. Range 0–7,000, default 3,000.
  Snapshotted per launch.
- **Lanes:** ~~PENDING REDESIGN (owner, 2026-10-10): the lock lane is being removed from Portal 9 (buyback-and-lock is dropped; the burn, liquidity (LP) and holder / creator distributions stay), and the lock vault is re-scoped to an optional dev-supply lock at launch (a per-launch schedule within limits; the beneficiary fixed forever per lock). A design doc follows on another branch. The text below is not yet rewritten and is not current where it describes the lock lane or the lock vault (§0.21 item 9).~~ **Lane removal (M, 2026-10-10; §0.21 item 10):** the lock lane is removed; there is no buyback-and-lock. ~~The vault part (an optional dev-supply lock at launch) stays PENDING (§6.13).~~ **v2.30 (§0.22):** the vault part is built: an optional, partial dev-supply lock of the opening buy at launch (§5 step 12, §6.13). It is not a lane and draws on no fee.
  The post-treasury remainder is split by the launch's allocation into **creator / burn / dividends /
  liquidity**~~ / lock~~, summing to 10,000 (`uint16[4] alloc`, the `Lane` order).
- **θ (round-trip ticks, v2.0):** `ln(1 / ((1 − buyTax)(1 − sellTax))) / ln(1.0001)`, rounded down. That is 201 at
  1%/1%. A round trip around a buyback only pays if the buyback lifts the price by more than θ.
- **Buyback bucket (v2.0):** a per-launch allowance of crank buying, metered in quote as own-position price impact.
  `CAP = θ/2`, refilling `CAP` per 1,200 blocks (R-EX-2).
- **Router:** the line-wide 80/20 fee router. Everywhere this PRD says "treasury", the destination is the router.
- **Payout mode:**
  - `WALLET` — one address;
  - `SPLIT` — 2–10 addresses with bps;
  - `IDENTITY` — a (provider, subject) social identity. **v2.29 (Delta D1 I11; §0.21 item 1g):** a launch whose
    **current** mode is `IDENTITY` (`identityKeyOf(token) != 0`) cannot be taken over (R-CTO-3). Reassigned to
    `WALLET` or `SPLIT`, it follows the normal rules; once any identity claim has been made it can never leave
    `IDENTITY`, so it can never be taken over.
- **Payee set (v2.3):** the launch's **current** fee recipient address(es), derived
  live from the payout config.
  - `WALLET`: the wallet.
  - `SPLIT`: every leg.
  - `IDENTITY`: the identity, with its claims as activity.
  
  Because the set is derived from the current config, it follows every post-launch change automatically: recovery,
  payout-change request, CTO (not on an `IDENTITY` launch, v2.29), reassign.
- **Creator of record (v2.6, DEC-2, M):** the wallet that created the launch (`launcher`; for `launchWithPermit`, the
  signer, never the relayer). Its **claims** count as activity alongside the payees' (R-CR-7), even when it is not a
  payee. Its buys do not count. It follows the launch through payout changes as set out in R-CR-1b.
- **Payee activity (v2.3; v2.6):** what proves the launch is not abandoned (R-CTO-7): a buy delivered to a payee, a payee's
  **self-claim**, a payee **heartbeat**, an identity claim, or (v2.6) a **claim called by the creator of record**.
  Pushes by a keeper or any third party never count.
- **Safe:** the new Portal 9 admin Safe (§7). **Pauser:** a separate key that can only pause launches.
- **Market cap (mcap):** total supply (1B) × token price in USD. Portal 9's start and bond milestones are **USD
  constants**, the same for every quote.
- **Basket:** a fully collateralised ERC-20 that holds **fixed quantities** of 2 or more admitted quote assets per unit
  (engineering gas cap, R-BSK-1). It is
  admitted as a quote like any other asset.

---

## 4. Architecture

### 4.1 Contract inventory
| Contract | Kind | New / changed vs Portal 8 | Purpose |
|---|---|---|---|
| `ArgusV6Portal` | singleton | New | Launch orchestration. The only caller of the factories |
| `ArgusV6LineControl` | singleton | New | Safe config: pause, `treasuryBps`, DEX-factory list (with venue kinds), pauser role, `launchFee` |
| `ArgusV6QuoteRegistry` | singleton | New (pricing-only) | Per-quote admission, economics, decimals, **price pools (1–3 per quote on approved venues, v2.5)** |
| `ArgusV6TokenFactory` | singleton | New (split out of PartsFactory, PORTAL-12) | CREATE2 token deploy, Portal-only |
| `ArgusV6PartsFactory` | singleton | Changed | CREATE2 escrow + locker, Portal-only |
| `ArgusV6HookFactory` | singleton | Changed | CREATE2 hook, Portal-only |
| `ArgusV6Token` | per launch | Changed from `ArgusV5RewardedToken` | 1B fixed ERC-20 with the per-swap dividend ledger |
| `ArgusV6TaxHook` | per launch | Changed | Quote-only fee machine, **6909 booking**, reference price |
| `ArgusV6Escrow` | per launch | Changed | Lanes, 6909-aware accounting, creator/identity payout, settle |
| `ArgusV6Locker` | per launch | Changed | LP NFT custody (add-only), stores the position range |
| `ArgusV6CreatorRegistry` | singleton | New | Payout config, payee set and `lastActive`, recovery, CTO/identity write paths |
| `ArgusV6TakeoverDesk` | singleton, **permanent** | New | CTO applications, deposits, atomic approval |
| `ArgusV6IdentityClaims` | singleton | New (replaces IdentityEscrow + attest module) | Provider allowlist, bounded-signature claims, Safe identity powers |
| `ArgusV6FeeRouter` | singleton | New | Receives all platform revenue, splits 80/20, pays each leg independently |
| `ArgusV6Fees` | library | New (v2.9 inventory) | The one definition of `MIN_FEE_BPS` / `MAX_FEE_BPS` and the crank constants (R-HOOK-2b, R-EX-2) |
| `ArgusV6LaunchMath` | library, **deployed and linked** | New (v2.13, P1d) | The Portal's pure launch maths (anchor ticks, seed range; more if R8 needs the room). No owner, no state. CREATE2-deployed just before the Portal, linked in its standard-JSON, in audit scope (R-POR-12). **v2.30 (V0, V2):** also `checkWiring`, `validatePayout` and `emitLaunched` (the size pass, E1) and `devLock` (§5 step 12), each run by DELEGATECALL in the Portal's context; 13,041 bytes (`SESSION_LOG.md` (x)) |
| Price readers ×3 | singletons | New (v2.9 inventory) | Uniswap v3 TWAP, Aero Lite TWAP, Uniswap v4 current-price cross-check (R-QR-3, R-QR-4); reserved per R-POR-8 |
| `ArgusV6LaneExecutor` | singleton | **New in v2.0** (replaces Portal 8's Burn / Liquidity / Lock executors) | Permissionless lane cranks: one **BUY group = the burn lane** (one swap, every token bought to `0x…dEaD`; lane removal, 2026-10-10) and one **LIQUIDITY group**; a shared per-launch anchor and **one bucket level per group** (v2.14, P4b F-1) (§6.14). ~~one BUY group (burn + lock in one swap) and one LIQUIDITY group, a shared per-launch anchor and buyback bucket~~ (the v2.0 wording; "shared bucket" superseded in v2.14, the lock leg removed in v2.29) |
| `ArgusV6VestingVault` (v2.30; ~~Lock vault (DEC-4)~~) | singleton | **New, built in house (v2.30, G1)**. ~~New, built to Redbullish's interface. PENDING REDESIGN (owner, 2026-10-10): re-scoped to an optional dev-supply lock at launch; the lock lane is removed (§0.21 item 9)~~ | The dev-supply vesting vault (§6.13): any ERC-20 under per-lock schedules (type (a) one unlock, type (b) equal tranches); each lock pays only its fixed beneficiary; release is permissionless; the Safe (immutable `sweeper`) may take only the surplus above `lockedTotal`. Stage A, CREATE2, constructor `(Safe)`; wiring slot 7; excluded from every launch's dividends. 5,460 bytes. ~~Real lock with unlock / vesting for the lock lane (v2.8). Replaces the Portal 8 permanent sink. Portal 9 is not complete until it is (R-LV-1)~~ |
| `ArgusV6BasketFactory` | singleton | New | Safe-only creation of basket tokens from admitted quotes |
| `ArgusV6Basket` | per basket | New | Fixed-quantity, fully collateralised basket ERC-20 (mint/redeem) |
| `ArgusV6Zap` | singleton | New | Buy or sell a basket-quoted launch with USDC or any constituent in one tx |
| **Removed** | | | Converter, IdentityEscrow/Vault, attest module, KeeperForwarder dependency, `minSeedPpm`, `BASE_FEE_BPS`, `proposePayout`/`acceptPayout`, post-launch `setPayoutSplit`, `initiateTakeover`/`executeTakeover`, `payoutAsset` |

### 4.2 Money flow (one taxed swap)
```
trader ──quote──▶ PoolManager ──(hook computes fee in quote, both callbacks as in Portal 8)──▶
   hook: mint 6909 (quote) ─┬─▶ escrow:  fee − reclassified
                            └─▶ router:  surcharge + reclassified
   hook: accrue dividend slice on the token's O(1) ledger
escrow lanes (balance-derived over ERC-20 + 6909 + drawn):
   treasury share ──▶ router (6909 transfer, no unlock)
   creator lane   ──▶ WALLET / each SPLIT leg / IDENTITY bucket (pulled via IdentityClaims)
   dividends      ──▶ holders (pull, or push by a keeper)
   burn/liq       ──▶ lane executor (permissionless cranks, BUY only, bucket-metered)
router: redeem 6909 → ERC-20 → split 80/20 into per-leg ledgers → withdraw per leg
```
(Lane removal, 2026-10-10, §0.21 item 10: the executor line read `burn/liq/lock` until then.)
Nothing is ever received in the launch token. The only token-side activity is **buying with quote**: the seed, the
opening buy, and the burn~~/lock~~/liquidity lanes.

---

## 5. Launch flow (one transaction, all-or-nothing)
`ArgusV6Portal.launch(LaunchParams p)`:

| Step | Action | Refuses with |
|---|---|---|
| 0 | `LineControl.launchesPaused == false`; `block.timestamp ≤ p.deadline`. **v2.29 (Delta D1 I9):** LineControl is paused from construction, so no launch runs until the Safe's `unpause` | `LaunchesPaused`, `LaunchExpired` (v2.9 rename; the desk's `Expired` event keeps its name) |
| 0b | **Launch fee (v2.5):** require `launchFee ≤ p.maxLaunchFee`; pull `LineControl.launchFee` in USDC (the `0x3600` view) from the launcher and send it to the FeeRouter. Skipped when the fee is 0 | `LaunchFeeTooHigh`, `LaunchFeeUnpaid` |
| 1 | Quote admitted, not revoked, `decimals()` re-read and matching the registry, price returns `ok` under R-QR-3 (skipped for `isUsd` quotes) | `QuoteNotAdmitted`, `QuoteRevoked`, `DecimalsMismatch`, `PriceUnavailable` |
| 2 | Recompute `termsHash` (§6.1 R-POR-4) and require `== p.expectedTermsHash` | `TermsChanged(expected, actual)` |
| 3 | Validate the params:<br>• taxes in [100, 1,000];<br>• allocation sums to 10,000 with an **exact** dividend share (`(10,000 − treasuryBps)·div` divisible by 10,000);<br>• the lane executor is wired for funded lanes (v2.13, Q-D11: guaranteed by `wire`; no separate check);<br>• name ≤64 bytes, symbol ≤16 bytes, symbol ≠ any admitted quote's symbol (**exact bytes, case-sensitive**: only the exact ticker, e.g. `USDC`, is refused; lookalikes such as `usdc`, `USDC.e` or upside-down / unicode variants are allowed, as memes — M, v2.10);<br>• snipe list ≤25, no duplicates, no reserved addresses;<br>• payout config valid (§6.9);<br>• opening-buy recipient not reserved;<br>• predicted token and escrow addresses empty;<br>• **dev lock (v2.30, R-VV-13):** with `devLock.count == 0`, `lockBps`, `firstUnlockAfter` and `interval` are all 0; with `count != 0`, `lockBps` is in [1, 10,000]; a lock needs an opening buy. The schedule itself is judged by the vault at step 12 (E9: no pre-check) | named errors per check; v2.30: `BadDevLock`, `DevLockWithoutBuy` |
| 4 | Deploy the token: TokenFactory, CREATE2 salt `keccak(portal, msg.sender, p.tokenSalt)`. 1,000,000,000e18 minted to the Portal. **v2.32 (AF-120):** `msg.sender` here is the **address key**: the launcher, a contract launcher too (never its payout wallet), or the signer on `launchWithPermit` | `TokenSaltUsed` |
| 5 | Deploy the escrow and locker (PartsFactory; escrow salt `keccak(portal, msg.sender, p.partsSalt)`, the same address key as step 4, AF-120), then the hook (HookFactory; the mined `p.hookSalt` must yield the permission bits) | `HookMismatch` |
| 6 | Token exclusions, all before any trade and then frozen (DEX-pool classification §6.3 R-TOK-5 excepted):<br>PoolManager, PositionManager, Portal, escrow, locker, hook, the lane executor, ~~LockVault~~ the vesting vault (v2.30, `PortalWiring.vestingVault`; E2), TakeoverDesk, IdentityClaims, FeeRouter, `0x000000000000000000000000000000000000dEaD` | — |
| 7 | Bind the token (hook, escrow, locker, vault = the vesting vault, v2.30). Write the snipe list to the hook. Bind the escrow (snapshot `treasuryBps`, allocation, quote, `minCrankRaw`, router, lane executor, registry) and assert `sharesHash`. **v2.27 (P1b Q-B8, as built; confirmed by M 2026-10-07, Q-27-3; §0.19 item 16):** "registry" is the CreatorRegistry; the escrow also binds IdentityClaims, the only caller of `payIdentity` and `emergencySweepIdentity` | `SharesMismatch` |
| 7b | **Anchor the milestones in USD (§6.15):** read `priceUsd(quote)`; compute `tickStart` from `START_MCAP_USD` and `tickBond` from `BOND_MCAP_USD` | `PriceUnavailable` |
| 8 | Initialise the pool at the opening tick (dynamic-fee key, tick spacing 200). Seed the whole supply single-sided into the locker. Store the position range in the locker | `SeedFailed` |
| 9 | `CreatorRegistry.bind(token, config, launcher = msg.sender)` (**v2.32, J11 / DL26, AF-101:** `launcher` = the creator of record of R-CR-1b: a contract launcher's `payout.wallet` on a WALLET launch; the permit signer on `launchWithPermit`. **AF-120:** the creator of record only; it never keys an address, steps 4-5) | per §6.9; v2.32: `ContractLauncherWithoutWallet` (checked before step 0b's pull) |
| 10 | Hook: bind the bond (USD-anchored, R-MCAP-7) and dividend share | `SharesNotWired` |
| 11 | **Seed buy (mandatory):** compute the seed amount (§6.1 R-POR-6), require `≤ p.maxSeedQuote`, pull it from `msg.sender`, swap as `SEED` (fully fee-exempt), send the tokens to `0x000000000000000000000000000000000000dEaD` | `SeedTooExpensive`, `SeedFailed` |
| 12 | **Opening buy (optional):** pull `p.openingBuyQuote`, swap as `OPENING` (taxed, surcharge-exempt), ~~require no bond crossing and~~ require `out ≥ p.minTokensOut` (**v2.32, J10 / DL25, AF-100:** it may cross the bond); deliver to `p.openingBuyRecipient`. **v2.29 (Delta D1 I8b):** the swap amount is a checked cast (`SafeCast.toInt256`), as is the seed's. **v2.30 (§0.22; E10 overridden, E12 amended; R-VV-13):** with a dev lock (`p.devLock.count != 0`) the output comes to the Portal and the ~~bond and~~ `minTokensOut` check~~s~~ run~~s~~ on the **full** output; then `ArgusV6LaunchMath.devLock` (DELEGATECALL) approves exactly `locked = floor(out × lockBps / 10,000)` to the vesting vault, calls `vault.lock(token, locked, openingBuyRecipient, firstUnlockAfter, interval, count)` (depositor the Portal, beneficiary the recipient) and transfers `out − locked`, if any, to the recipient, liquid. `OpeningBuy` is unchanged: recipient = `openingBuyRecipient`, `tokensOut` = the full output; the vault's `Locked` carries the locked part. Any vault refusal reverts the whole launch. **v2.32, the latch (AF-100, measured by run A5, `test_J10_…`; R-HOOK-7):** an opening buy past the bond does not latch: the bond never latches within the launch, nor later in the launch block; the first public-class swap of the next block latches | ~~`BundleCrossedTheBond`~~ (removed, v2.32), `Slippage`, `SafeCastOverflowedUintToInt` (v2.29); v2.30: the vault's refusals (R-VV-2, R-VV-3), `DevLockTransferFailed` |
| 13 | Record `LaunchRecord` (incl. quote, pool id and **`positionId`**, v2.0). Emit `Launched` with every term (R-POR-9) and, **v2.32 (AF-121)**, the **launcher** (the address key of steps 4-5), beside the creator of record of step 9 | — |

The creator's approval of the quote covers the seed and the opening buy, plus the launch fee on a USDC quote. On any
other quote, a non-zero launch fee also needs a USDC approval (or, with `launchWithPermit`, the Permit2 batch
signature, R-POR-13).
**One-signature launch (v2.5, R-POR-13):** `launchWithPermit` replaces that approval with a signature, so a creator
launches in one transaction.

---
## 6. Contract requirements

### 6.1 `ArgusV6Portal`
- **R-POR-1 MUST.** No owner and no admin functions. It reads `LineControl` and `QuoteRegistry` at launch and snapshots
  everything into the launch's own contracts. After launch, nothing on the Portal can reach an existing launch.
- **R-POR-2 MUST.** Launch params (one struct):
  - `name`, `symbol`, `tokenSalt`, `hookSalt`, `partsSalt` (v2.5, R-FAC-2);
  - `buyTaxBps`, `sellTaxBps`;
  - ~~`alloc[5]` (creator, burn, dividends, liquidity, lock)~~ `alloc[4]` (creator, burn, dividends, liquidity; lane removal, §0.21 item 10);
  - `quote`;
  - `payout` (§6.9: mode + wallet | split[] | provider+subject);
  - `snipeList[]` (≤25);
  - `openingBuyQuote`, `openingBuyRecipient`, `minTokensOut`;
  - **v2.30:** `devLock` = `DevLock {uint16 lockBps; uint32 firstUnlockAfter; uint32 interval; uint16 count}`, `count == 0` = no lock (§5 steps 3 and 12, R-VV-13);
  - `maxSeedQuote` (slippage bound on the source-priced seed);
  - `expectedTermsHash`, `deadline`;
  - `maxLaunchFee` (v2.5: refuses if `LineControl.launchFee` is higher).
  
  **No `totalSupply`** (fixed 1B). **No `payoutAsset`.** **No base or pool fee.**
- **R-POR-3 MUST.** The refusal order follows §5 (config errors the caller cannot fix come first). Every refusal
  happens before any deploy where possible.
- **R-POR-4 MUST (rebuilt v2.5).** **Every value the launch snapshots from LineControl or QuoteRegistry is in the
  hash.**
  
  `termsHash = keccak256(abi.encode(PORTAL_VERSION, treasuryBps, launchFee, quote, quote.decimals,
  quote.priceSourceHash, quote.minCrankRaw, START_MCAP_USD, BOND_MCAP_USD, basketCompositionHash /* 0 for TOKEN */,
  SEED_USD_CENTS /* = 1 */, buyTaxBps, sellTaxBps, alloc))`.
  
  - The ticks are not hashed, because they move with the quote price; the creator is protected by `minTokensOut`.
  - The **seed amount itself is not hashed**: it moves with the quote price every block. It is bounded by
    `maxSeedQuote`.
  - Expose `previewTerms(quote, taxes, alloc) → (hash, seedAmountNow, treasuryBps, launchFee, priceUsed)` for the
    front end.
  - **v2.30:** `devLock` is **not** in `termsHash`. The vault's limits are constants of an immutable contract, not Safe-settable, so nothing new can change between preview and launch; the schedule is a launcher input like the recipient, signed through `launchDigest` (R-POR-13). `previewTerms(address,uint16,uint16,uint16[4])` keeps its selector `0x78a639da` (this build's artifacts).
- **R-POR-5 MUST.** ~~The launch fails if the pool tick after the opening buy is at or past the bond.~~ **v2.32 (J10, DL25;
  M 2026-10-17; AF-100):** the opening buy may cross the bond; nothing checks the pool tick after it
  (`BundleCrossedTheBond` is removed). The launch ~~also~~ fails if `out < minTokensOut` (`Slippage`). The opening buy
  has one recipient (`MAX_BUNDLE = 1`) and no size cap ~~below the bond (AR-3)~~; it stays OPENING (taxed,
  surcharge-exempt), with or without a dev lock.
  - **v2.32, the latch (the dev team 2026-10-19: R-HOOK-7 as written; measured, `test_J10_…`):** the launch itself
    never latches the bond (the seed and the opening buy are not public-class); a public swap later in the launch
    block does not latch either, because the latch compares the **block-opening** tick (R-MCAP-7) and the launch block
    opened at the start tick; the **first public-class swap of the next block** latches, at that block's opening tick,
    past the bond (on a priced quote through the shared bond price read, on an `isUsd` quote with no read).
  - **v2.29 (Delta D1 I8b; §0.21 item 1d):** the seed's and opening buy's swap amount is `-SafeCast.toInt256(amountIn)`,
    not `-int256(amountIn)`. On plain `launch` an `openingBuyQuote` ≥ 2^255 reverts `SafeCastOverflowedUintToInt`
    at the cast (before D1 it wrapped into an exact-output buy and `OpeningBuy` logged a false `quoteIn`). On the
    permit paths the authorization pulls the whole total before any swap, so such an amount is refused earlier and
    nothing moves. No reachable path emits a false `OpeningBuy.quoteIn` (tests: `DELTA_D1.md` row 4).
- **R-POR-6 MUST.** Seed amount:
  - USDC quote: **0.01 USDC** (10,000 base units);
  - any other quote: **$0.01** of the quote at the registry's price (R-QR-3) (v2.5, M: one cent on every quote),
    rounded up, at least 1 base unit.
  
  Paid by `msg.sender` via ERC-20 `transferFrom` of the quote's ERC-20 (for USDC, the `0x3600` view), **never native
  value**. For the seed, round the price **down** (pay slightly more quote, never less than 1¢). Seed tokens go to
  `0x000000000000000000000000000000000000dEaD`.
- **R-POR-7 MUST.** Swaps the Portal makes carry `hookData` = `SEED` or `OPENING`. The hook honours `hookData` **only
  when `sender == portal`**.
- **R-POR-8 MUST.** `_isReserved(addr)` covers:
  - PoolManager, PositionManager, Permit2, Universal Router, Portal;
  - the token, hook, escrow and locker;
  - LineControl, QuoteRegistry, all three factories, CreatorRegistry, TakeoverDesk, IdentityClaims, FeeRouter,
    ~~LockVault~~ the vesting vault (v2.30), the lane executor, `0x000000000000000000000000000000000000dEaD`;
  - (v2.5) the BasketFactory, every basket, the Zap and every registered price reader.
    **v2.13 (Q-D2, Q-D12):** "every basket" = `basketFactory.isBasket(addr)`, true for every basket the factory ever
    created, admitted or not. A price reader stays reserved forever once registered (pools snapshot their reader).
  - **v2.13 (Q-D10): every Portal 9 launch's parts, line-wide.** Any launch's token (`isPortal9Launch`), hook, escrow
    and locker are reserved for **every** launch, not only their own. The Portal records `isLaunchPart[addr]` at step 13.
  
  It is exported as a view (`isReserved(token, addr)`) for the registry and the desk (PORTAL-04).
- **R-POR-9 MUST.** `Launched(token, creator, quote, poolId, hook, escrow, locker, positionId, payoutMode, payoutHash,
  identityKey, buyTax, sellTax, alloc, treasuryBps, tickStart, tickBond, quotePriceUsd, launchFee, launcher)` (v2.5: the price
  used and the fee paid, for indexers; `token`, `creator` and `quote` indexed). `OpeningBuy(token, recipient,
  quoteIn, tokensOut)`. `SeedBurned(token, quoteIn, tokensBurned)` (PORTAL-06).
  - **v2.30:** `OpeningBuy` is unchanged with a dev lock (recipient = `openingBuyRecipient`, `tokensOut` = the full output; E12 amended). The same transaction carries the vault's `Locked(id, token, beneficiary, depositor = the Portal, amount = locked, firstUnlock, interval, count)` (R-VV-10). Since V0, `Launched` is emitted by `ArgusV6LaunchMath.emitLaunched` in the Portal's context (DELEGATECALL): the Portal's address, `IArgusV6Portal.Launched.selector` (`SESSION_LOG.md` (x); `V5.md` §2.5).
  - **v2.32 (AF-121, run A5b's finding 1; M 2026-10-19):** `launcher` (last, unindexed: the three indexed slots are
    taken) is the **address key**, the one who actually launched: `msg.sender` on `launch`, the signer on
    `launchWithPermit`. `creator` is the creator of record (R-CR-1b), which a contract launcher's WALLET launch sets to
    `payout.wallet`, any address it names; so `creator` never proves who launched, `launcher` does. `launcher ==
    creator` on every EOA, permit and IDENTITY launch. Signature `Launched(address,address,address,bytes32,address,
    address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)`,
    topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`; 20 data words (`uint16[4]` inline), the
    first 19 at the offsets they had before.
- **R-POR-10 MUST.** Views: `predictToken(creator, tokenSalt, name, symbol)`, `predictEscrow(creator, partsSalt)`,
  `hookInitCodeHash(...)`, `launches(token)`, `isPortal9Launch(token)`, and (v2.5) `launchCount()` and `tokenAt(i)`
  so launches can be listed. ~~**v2.32 (J11, DL26; AF-101):** `creator` is the creator of record of R-CR-1b, which on
  plain `launch` is not always `msg.sender`: a contract launcher's WALLET launch is keyed on `payout.wallet`.~~
  **v2.32 (AF-120, run A5's finding 1; the dev team 2026-10-19):** the first argument of `predictToken`,
  `predictEscrow`, `hookInitCodeHash` (and the PartsFactory's `predictLocker`) is the **address key**, named
  `launcher`: the caller of `launch` (an EOA or a contract, whatever its payout wallet) or the signer of
  `launchWithPermit`. It is never the creator of record when the two differ, so no caller can produce another
  launcher's addresses.
- **R-POR-11 MUST.** When the last one-shot setter is called (§10 step 2), the Portal cross-checks ~~every wired address
  against its counterpart~~ its wired addresses (v2.29 wording, §0.21 item 7: see the list of what `wire` checks below) (e.g. `partsFactory.laneExecutor() == laneExecutor`, each factory's `portal()` equals this
  address) (ESCROW-04). Launches stay paused until it passes. These deployer-only setters, locked after use, are the
  only exception to R-POR-1's "no admin functions".
  - **v2.13 (Q-D1):** every contract with a one-shot setter takes its `deployer` as an explicit constructor argument
    (deploys go through the CREATE2 deployer, so `msg.sender` at construction is that contract).
  - **v2.13 (Q-D3), the full cross-check:** each factory's `portal()`; the PartsFactory's lane executor, PoolManager and
    PositionManager; `portal()` on the lane executor, CreatorRegistry, TakeoverDesk and IdentityClaims;
    `creatorRegistry.takeoverDesk()` and `.identityClaims()`; `takeoverDesk.registry()`; ~~`laneExecutor.lockVault()`
    equals the wired vault;~~ (gone with the lock lane, §0.21 item 10) the BasketFactory and the Zap are non-zero.
  - **v2.29 (Delta D1 I8a; §0.21 item 1c):** the ten wired addresses (TokenFactory, PartsFactory, HookFactory, lane
    executor, CreatorRegistry, TakeoverDesk, IdentityClaims, ~~lock vault~~ vesting vault (v2.30), BasketFactory, Zap) must be **pairwise
    distinct**, else `DuplicateWiredAddress(addr)`; checked after the zero checks and before the cross-checks.
  - **v2.29 (§0.21 item 7), what `wire` actually checks** (`src/ArgusV6Portal.sol`, `wire`): none of the ten is zero;
    the ten are distinct; **seven `portal()` reads** (the three factories, the lane executor, CreatorRegistry,
    TakeoverDesk, IdentityClaims) equal this Portal; and **a few pairs**: the PartsFactory's `laneExecutor()`,
    `poolManager()` and `positionManager()`; `creatorRegistry.takeoverDesk()` and `.identityClaims()`;
    `takeoverDesk.registry()`; ~~`laneExecutor.lockVault()`;~~ and `basketFactory.isBasket(address(0)) == false`. The Zap
    is checked as non-zero only. **The off-chain checker (`script/CheckPortal9.s.sol`) covers the links `wire` does
    not read:** `IdentityClaims.registry()`, `TakeoverDesk.router()`, `Zap.basketFactory()` and
    `BasketFactory.quoteRegistry()`.
  - **v2.30 (§0.22; E14, E18):** the tenth slot is `PortalWiring.vestingVault` (renamed from `lockVault`, same position, slot 7). `wire` checks it as non-zero and distinct only; there is no on-chain identity probe (E14). Since V0 these checks run in `ArgusV6LaunchMath.checkWiring` (DELEGATECALL; same checks, same revert data). **The off-chain checker pins the vault** (`CheckPortal9._checkVault`, DEPLOY-16): its runtime code hash equals this build's `ArgusV6VestingVault(addresses.safe)` (deployed in a reverted snapshot; the runtime embeds the immutable sweeper), `sweeper() == addresses.safe`, the six E8 limits as literals, and the Portal's storage slot 7 equals the stage-A vault; each check is shown to fail alone (`V5.md` §2.4).
- **R-POR-12 MUST.** Runtime size < 24,000 bytes, enforced in CI (`forge build --sizes`) (PORTAL-12).
  **v2.13:** after R8 (P1d-2) the Portal keeps **≥ 1,500 bytes** of margin for audit fixes. Its pure maths lives in the
  linked library `ArgusV6LaunchMath` (§4.1). Compiler settings: §10 step 5 (via-IR).
  **v2.30 (V0 size pass, ruling E1; §0.22):** `checkWiring`, `validatePayout` and `emitLaunched` moved into the library (Portal 22,646 → 20,592), then V2 added the dev lock (`devLock` in the library): **21,234 bytes, 2,766 under 24,000** (3,342 under 24,576). The ≥ 1,500-byte margin holds again; it was 1,306 after Delta D1 and 1,354 after the lane removal. `ArgusV6LaunchMath` 8,267 → 13,041. Launch gas after V0: +6,104 typical, +30,256 / +30,264 worst (plain / permit). Sources: `SESSION_LOG.md` (x); the sizes re-measured unchanged in this window (contracts-only `--sizes` build).
- **R-POR-13 MUST (v2.5, M: one-signature launch).** `launchWithPermit(LaunchParams p, PermitData d)`.
  - **v2.11 (dev review C22, M): the signature must commit to the launch details.** A relayer may submit, so a
    signature that only authorises an amount could be submitted with different launch details (name, symbol, taxes,
    allocation, payout config, salts, snipe list, opening-buy recipient). Therefore:
  - **Launch fingerprint:** `launchDigest = keccak256(abi.encode(LAUNCH_TYPEHASH, block.chainid, address(portal),
    keccak256(abi.encode(p)), signer, totalAmount, deadline))`, where `p` is the full `LaunchParams`. The Portal
    recomputes it from the submitted parameters; any difference makes the signature invalid.
  - **USDC: EIP-3009 `receiveWithAuthorization` only**, `to = Portal`, `value` = seed + opening buy + launch fee, and
    **`nonce = launchDigest`**. EIP-2612 `permit` is **not** accepted for launches. USDC on Arc supports EIP-3009
    (`version() = "2"`).
  - **No fallback to a standing approval.** `launchWithPermit` never pulls from an existing allowance. If the
    authorization fails (used, expired, wrong nonce), the call reverts.
  - **Front-run tolerance comes from the fingerprint:** anyone who submits the creator's signature can only submit the
    creator's exact launch, for the creator (the signer is the creator of record, R-CR-1b). A second submission
    reverts because the nonce is spent.
  - **Other quotes:** one Permit2 `permitWitnessTransferFrom` (batch form when a USDC launch fee is also due), with
    **witness = `launchDigest`** and a fixed witness type string. Requires the wallet's one-time approval of each token
    to Permit2 (`0x000000000022D473030F116dDEE9F6B43aC78BA3`). A quote's own `permit` is not accepted. **v2.26 (M):
    this path ships in v1** (§0.18). Until v2.26 it was the builder's call (§0 item 8). Plain `launch()` stays
    available for every quote.
  - **Plain `launch(p)`** pulls only from `msg.sender`'s own allowance, and `msg.sender` is the creator. It never pulls
    from any other address.
  - The Portal is immutable, so this entry point must ship in the first version.
  - **Tests:** a one-signature USDC launch from a wallet with no prior approval; a relayer submission with **any**
    launch field changed reverts (one test per field group); the exact submission by a third party launches for the
    creator; a reused, expired or wrong-`to` authorization reverts; a wallet with a large standing USDC approval
    cannot be launched for by anyone else; no `permit` path exists; the Permit2 witness equivalents.
  - **v2.30 (V2):** `p.devLock` is part of `p`, so the signature commits to it with no typehash, witness-type or amount change (the lock moves tokens the opening buy already paid for). A relayer changing any `devLock` field reverts (`test_R_POR_13_relayerChangesDevLock`). The selectors moved with `LaunchParams` (read from this build's artifacts): `launch` `0xe4bb3709` → **`0x5c093a86`**, `launchWithPermit` `0xad996317` → **`0x4ec8cc7f`**.

### 6.2 `ArgusV6TaxHook` (per launch)
- **R-HOOK-1 MUST.** Portal 8's quote-only fee design is kept.
  - The dynamic-fee pool is overridden to LP fee 0 on every swap.
  - The fee is taken in `beforeSwap` when the quote is the specified side, and in `afterSwap` otherwise.
  - Exactly one callback carries the fee.
  - Permission bits: Portal 8's `0x20CC` **plus `BEFORE_ADD_LIQUIDITY` and `BEFORE_DONATE`** = **`0x28EC`**
    (v2.25, IA1-001 = IA3-001, IA-R1). `beforeDonate` always refuses donations. The HookFactory salt is mined for these bits.
- **R-HOOK-2 MUST.** The fee per leg equals the leg tax exactly: `pips = legBps × 100`. **`BASE_FEE_BPS` is deleted**
  (not zeroed). FeeMath derives its pip bounds from `ArgusV6Fees` (`MIN_FEE_BPS × 100`, `MAX_FEE_BPS × 100`) and
  defines no fee constants of its own (v2.0 wording fix).
  **TOTAL fee per side = the creator's tax, min 1% and max 10%, on BOTH buy and sell, with no exceptions (M,
  2026-10-01).** No pool fee, no base fee, nothing added anywhere. The Portal 7 "one side may be 0%" fallback is
  **withdrawn**.
  The surcharge is a separate lane, capped so that tax + surcharge ≤ 9,900 bps of the gross (R-HOOK-5). `totalFeeBps()` returns
  `(buyTaxBps, sellTaxBps)` (HOOK-01).
- **R-HOOK-2b MUST. One source of truth for the fee (no repeat of Portal 8's hidden 2%).**
  - `MIN_FEE_BPS = 100` and `MAX_FEE_BPS = 1_000` are defined **once**, in a single library (`ArgusV6Fees`). Every
    other piece imports them; none redefines them:
    - Portal launch validation (§5 step 3);
    - the hook constructor check;
    - the fee math (`pips = legBps × 100`, bounds 10,000–100,000 derived from the same constants);
    - `previewTerms`, the terms hash;
    - the front end, which reads them from the Portal's `feeBounds() → (minFeeBps, maxFeeBps)` view (v2.9).
  - There is **no other fee constant** anywhere in the line: no base fee, no pool/LP fee, no "composite". The pool's LP
    fee is overridden to 0 on every swap.
  - **CI test, required (the exact Portal 8 failure, tested both ways):**
    - a launch at 1%/1% charges exactly 1.00% on a buy and 1.00% on a sell;
    - a launch at 10%/10% charges exactly 10.00%;
    - `totalFeeBps()` returns exactly the two creator taxes;
    - 0.99% and 10.01% (99 / 1,001 bps) are refused at launch;
    - checked in all 4 swap shapes, both token orderings, and 6/8/18-decimal quotes.
  - **The one thing above 10%:** the existing 3-second anti-snipe surcharge (DL2; 99% → 6% → 0.2%, gone after 3 s). It
    goes 100% to the treasury and is not part of the fee.
- **R-HOOK-3 MUST.** Fee booking by **ERC-6909 mint**, never `take`, at **every** fee site in every swap shape:
  - `mint(escrow, id(quote), fee − reclassified)`;
  - `mint(router, id(quote), surcharge + reclassified)`.
  
  Use `reclassified = min(reclassified, fee)` (HOOK-02, HOOK-03, HOOK-11).
- **R-HOOK-4 MUST.** Exemption classes:
  - **FULL** (no tax, no surcharge, no accrual): escrow, the lane executor, the FeeRouter, and the Portal when
    `hookData == SEED`.
  - **SURCHARGE-ONLY** (pays the tax, skips the surcharge): the Portal when `hookData == OPENING`, and `tx.origin` in
    the launch's snipe list from `launchBlock + 1` **while the surcharge window is live** (AR-2 kept). **v2.12 (P1c
    Q-C1):** once the 3-second window has passed, a snipe-listed origin is an ordinary public trader, so its swaps can
    refresh and latch the bond like anyone's.
  - Everyone else pays tax plus surcharge.
- **R-HOOK-5 MUST.** The surcharge schedule is unchanged and immutable (9,900 bps → halving per shift → 0 at 3 s). **v2.19 (R15a Q9):** because `BASE_FEE_BPS` is deleted, V6's cap leaves the surcharge up to 100 bps larger than Portal 8's in second 0; the differential tests expect this. The
  cap on tax + surcharge is ≤ 9,900 bps of the gross. Exact-output swaps are refused during the window, except for
  exempt senders.
  - **v2.32 (`R3`; accepted, M 2026-10-18; AF-104; no code change): dust sells in second 0.** The tax on a sell's
    quote output rounds **up** (`ArgusV6FeeMath.quoteFeeFromGross`, R-HOOK-11) and the surcharge rounds **down**
    (`ArgusV6TaxHook._surcharge`), so a sell whose gross quote is under 100 base units can pay more than 9,900 bps of
    its gross, up to all of it, never more; a sell whose rounded-up tax would take its whole gross reverts
    (`InvalidAmount`). Dust only (under 100 base units of the quote), so accepted.
- **R-HOOK-6 MUST.** Dividend accrual per swap, as Portal 8. When there are no eligible holders (including the opening
  buy), the dividend slice is reclassified to the router. Accrual **saturates** at the ledger bound and reclassifies
  the overflow; it never reverts (ESCROW-05). **v2.11:** the hook never calls accrual on a zero fee or a fee below its
  dust floor (R-HOOK-11), so a retired carry can never exceed the fee it is routed against (P1b Q-B6). **v2.12 (P1c
  Q-C2):** the dust floor is "the dividend slice floors to 0". The one remaining over-count (treasury 0%, dividends
  100%, zero eligible supply, and a retired carry ≥ 1 wei, about one wei per ~2³⁸ cohort changes) is **accepted**; the
  hook's `min(reclassified, fee)` cap bounds it to dust. Also (Q-C6): the initial `refTick` write keys on `sender ==
  portal`.
- **R-HOOK-7 MUST.** The bond latch is set **only by swaps in the public class**: no exemption of any kind.
  FULL and SURCHARGE-ONLY swaps (seed, opening buy, snipe-listed origins while the window is live, lane executor) never
  latch (HOOK-06, PORTAL-02).
  **v2.32 (J10, AF-100; measured by run A5, `test_J10_…`):** an opening buy that crosses the bond does not latch it:
  the bond never latches within the launch, nor on a public swap later in the launch block (the latch compares the
  block-opening tick, R-MCAP-7, and the launch block opened at the start tick); the first public-class swap of the
  next block latches.
  **There is no on-chain KOTH in Portal 9** (M, 2026-09-30). KOTH is a front-end badge computed from prices the site
  already has (§8.1): 0 of 2,236 Portal 8 launches ever set it (block 23,630,780), and no contract ever read it.
- **R-HOOK-8 MUST.** It maintains a **rate-limited reference tick** for the lane executor (§6.14). This replaces the
  v1.3 lagged checkpoint, which went stale on quiet pools.
  - Stored: **`refTick` only** (v2.0, Andrew #6). `refBlock` is the existing `tickBlock`; both are written on the first
    swap of a block, so `refTick` fits the existing checkpoint slot.
  - **Initial value (v2.0, Andrew #5):** in the `afterSwap` of **each** Portal swap (`SEED`, then `OPENING` if any),
    keyed on **`sender == portal`** (v2.5), the hook sets `refTick` to the post-swap tick. The last write stands, so the reference starts after the launch's own
    buys. Before v2.0 this was unspecified.
  - **Effective reference** at block `b`:
    `eff(b) = clamp(openTick(b), refTick − MAX_STEP·(b − refBlock), refTick + MAX_STEP·(b − refBlock))`.
    `openTick(b)` is the tick before any swap in block `b`: the recorded block-opening tick if a swap already ran this
    block, otherwise the current tick.
  - **Order of writes (v2.0):** on the first swap of block `b` the hook first computes `eff(b)` using the **stored**
    `tickBlock` as `refBlock`. Only then does it write `refTick = eff(b)` together with the existing
    `(openTick, tickBlock = b)` checkpoint, in one SSTORE per block. Doing it the other way round gives `b − refBlock = 0`
    and freezes the reference; there must be a test for this.
  - `effectiveRefTick()` is exposed as a view for the lane executor.
  - **No staleness concept.** On a quiet pool `b − refBlock` grows, the window widens, and the reference converges to
    the unmoved price. **Long-tail pools crank normally.**
  - **A pump of Δ ticks is only "accepted" after Δ / MAX_STEP blocks.** Until then the attacker holds an exposed
    position, and cranks refuse to buy into the unaccepted part.
  - **`MAX_STEP = 10` ticks/block (v2.0, M, 2026-10-01; guard option C chosen by M under DEC-1 on 2026-10-02; confirmed by P4, DECIDED in v2.15, E1a)**: ≈0.1% per block, ≈12% per minute. With the buyback bucket
    (R-EX-2) this is a liveness setting, not a safety one. The fork replay of the **full** v2 rules skips **21.9%** of
    Portal 8's cranks: 14.6% under the $1 floor (now fixed by R-EX-2's budget-only floor), 7.1% for lack of room,
    0.1% rate-limited. The room-only figure is 7.8% at `MAX_STEP` 10 and 16.2% at 5.
  - `effectiveRefTick()` returns the pool-orientation tick. The executor converts it to the buy direction (R-EX-2).
- **R-HOOK-9 MUST.** `FeeBooked(poolId, isBuy, exactInput, fee, toEscrow, toRouter, reclassified, surcharge)` replaces
  `QuoteFeeTaken` (HOOK-07).
- **R-HOOK-10 MUST** (D4: include). `currentSurchargeBps(address origin, bool isBuy)` view (HOOK-08). The UI need not
  show it. Drop it only if bytecode forces it, with M's sign-off.
- **R-HOOK-11 MUST.** Keep `PartialFill`, dust-sell and exact-out-in-window refusals. Document them for integrators
  (HOOK-09). **v2.5:** the lane executor is **exempt from `PartialFill`**. Its swaps stop at their price limit by
  design (R-EX-2), and the refund path depends on it.

- **R-HOOK-12 MUST (v2.0, E1j). Outside-liquidity gate.** `beforeAddLiquidity` reverts unless the add comes from the
  launch's own position:
  - `sender == locker`; or
  - `sender ==` the canonical PositionManager **and** `IMsgSender(sender).msgSender() ∈ {portal, locker}`.
    `IMsgSender` is the v4-periphery interface. **`msgSender()` returns the direct caller of the PositionManager**
    (v2.5 wording fix), so the allow-list holds only because the Portal (at launch) and the **locker itself** (never
    the lane executor) make that call. It is confirmed present on Arc's PositionManager
    `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b` (selector `0xd737d0c7`), so the direct-position fallback below is not
    needed.
  - The hook accepts callbacks from the PoolManager only.
  - **The gate is a deployment condition, not an extra** (v2.5). The fork showed that without it an outside liquidity
    position at 1%/10% is in profit after 10 blocks. The bucket alone does not stop it, because an LP exit pays no
    sell tax.
  
  The hook receives `locker` and the PositionManager address as **constructor immutables**. The locker exists before
  the hook (§5 step 5), so both are part of the hook's init code hash and the mined salt.
  
  Why:
  - LP fee is 0, so no honest LP is lost.
  - The own position becomes the whole pool's liquidity, which removes the JIT-liquidity attack class on cranks.
  - Removals are not gated (only the locker holds a position, and it never removes).
  
  Fallback, kept for reference only: the locker owns its position **directly** in the PoolManager, keyed by
  `(owner = locker, tickLower, tickUpper, salt = bytes32(0))`, with `modifyLiquidity` called by the locker. In that case:
  - only `sender == locker` (and the Portal at launch) is allowed;
  - R-EX-1's position check becomes "read the locker's stored range and position key";
  - `positionId` in `LaunchRecord` is replaced by that key.
### 6.3 `ArgusV6Token` (per launch)
- **R-TOK-1 MUST.** 18 decimals, total supply fixed at 1,000,000,000e18, minted once to the Portal. The constructor
  takes **(name, symbol) only** plus constants, so the vanity init code depends on nothing else. Every other binding is
  a one-shot, Portal-only bind. **v2.11:** the token learns its Portal from its deploying TokenFactory's `portal()`
  (not a constant), so its init code stays independent of the Portal build (P1b Q-B1).
- **R-TOK-2 MUST.** A plain ERC-20 with no transfer tax. The tax exists only in the pool.
- **R-TOK-3 MUST.** The per-swap dividend ledger, as Portal 8. It exposes `totalReclassifiedRaw()` (ESCROW-01),
  `pendingOf`, `rawLiability`, and `consumeClaim` (escrow-only).
  **v2.25, IA-F2 (V-A-01 / V-A-03):** every excluded sender (`fromFlag != 0`) creates transient inflow when
  transferring launch tokens to an eligible account. Earning balance is `balance − inflowOf(account)`; accrual uses
  `eligibleSupply − inflowTotal`. Transfers move inflow first, and excluded-to-excluded transfers create none.
  After each accrual the inflow-holder list is re-checkpointed; it is deduped per account per transaction, not capped.
  All transient inflow clears at transaction end. Exclusion flags 2 and 3 remain labels only. This applies to
  PoolManager, marked pools, PositionManager sweeps, desk refunds, router withdrawals and future vault releases.
  Unmarked pools and non-markable lenders remain eligible; see §15 V-A-05 and V-A-03 for the limits.
- **R-TOK-4 MUST.** Exclusions are set in the launch transaction (§5 step 6) and cannot change afterwards, except as
  in R-TOK-5. **v2.19 (ESCROW-03):** the constructor excludes the Portal, `0x…dEaD` **and the token's own address**.
- **R-TOK-5 MUST.** DEX-pool exclusion (D6c):
  - `markPool(address a)` is permissionless;
  - `a` must have code;
  - `a.factory()` (staticcall, gas-bounded) must return **exactly 32 bytes** that decode to a **non-zero** address on
    `LineControl.dexFactories` (v2.5);
  - **`a.token0()` or `a.token1()` must be this token** (v2.5): 6 of 11 factory-confirmed holder pools on Portal 8
    were pools of other pairs;
  - the factory must confirm the pool **by the call its stored venue kind fixes** (v2.5, no probing):
    - `V2`: `getPair(t0, t1)`;
    - `V3_FEE`: `getPool(t0, t1, uint24 fee)`;
    - `CL_TICKSPACING` (Aero Lite / Aerodrome-CL style): `getPool(t0, t1, int24 tickSpacing)`;
    - `ALGEBRA`: `poolByPair(t0, t1)`.
    
    Other kinds need a new LineControl;
  - a periphery contract that merely exposes `factory()` must not qualify;
  - the token then moves `a`'s pending rewards into a `poolForfeitRaw` counter and excludes `a`. The escrow counts
    `poolForfeitRaw` in the R-ESC-1 identity and pays it to the router through `pushTreasury`;
  - it is idempotent;
  - v4 side pools need nothing, because tokens inside the PoolManager are already excluded.
- **R-TOK-6 MUST.** `bindHook` and the other binds are one-shot and Portal-only. **v2.11:** `bindHook` also takes
  LineControl (for `markPool`, R-TOK-5) and checks that the parts it binds are excluded; the Portal checks the rest of
  §5 step 6's exclusion list (P1b Q-B2).

### 6.4 `ArgusV6Escrow` (per launch)
- **R-ESC-1 MUST.** Receipts are balance-derived over **ERC-20 balance + 6909 balance (`PoolManager.balanceOf(escrow,
  id)`) + every drawn/paid counter + `token.totalReclassifiedRaw()`**, the last as an already-drawn term of the
  dividend lane.
  - Lane entitlements = share × receipts − drawn.
  - The `ClaimCoverageMismatch` check includes the reclassified term.
  - Invariant: `ERC20 + 6909 + Σdrawn + dividendsPaid + reclassified + poolForfeitPaid ≥ Σ (toEscrow + reclassified)`
    over `FeeBooked` events (v2.5 fix). `toEscrow` already excludes the reclassified amount, so the right side must add
    it back, or the check would pass with the term missing. The difference is a named `surplus`
    term: donations and force-sent USDC, split as income under R-ESC-9, never a shortfall.
- **R-ESC-2 MUST.** Redemption (`_ensureLiquid(amount)`) redeems **only the shortfall** a payout needs. Read the lock
  state with `exttload(IS_UNLOCKED_SLOT)`:
  - **Locked:** `unlock → (callback) burn(this, id, shortfall) → take(quote, this, shortfall)`.
  - **Already unlocked** (inside a router, batch, or IdentityClaims' own unlock): call `burn` then `take` directly.
    The two deltas net to zero on the escrow, so v4's settlement check passes. This lets IdentityClaims pay ~50
    escrows under **one** unlock.
  - `unlockCallback` sits **outside** the `nonReentrant` lock. It requires `msg.sender == PoolManager` and an internal
    one-shot `expectingCallback` flag set by `_ensureLiquid`. **v2.27 (P1b Q-B12, as built; confirmed by M 2026-10-07, Q-27-3; §0.19 item 16):**
    the flag is in transient storage (`TSTORE` / `TLOAD` at `keccak256("argus.v6.escrow.expectingCallback")`),
    so it clears at the end of the transaction.
- **R-ESC-3 MUST.** `pushTreasury()` is permissionless. It pays the treasury lane plus `poolForfeitRaw` to the router:
  first as a **6909 `transfer`** (no unlock) up to the escrow's 6909 balance, then in ERC-20 for any remainder
  (donations, force-sent USDC). It never runs inside a holder or creator payout (DL22). **v2.11:** with nothing owed
  it still emits `TreasuryPushed(0, 0)`, so a keeper can verify every action by its event (§8.4; P1b Q-B10).
- **R-ESC-4 MUST.** Creator lane by payout mode (config read from `CreatorRegistry`):
  - `WALLET`: `claimCreator()` (the current epoch; `claimCreator(epoch)` for a closed one), permissionless, pays the
    wallet. A self-claim records activity only for the **current epoch**; a claim by the creator of record records activity for any epoch (v2.25, IA-R2b; R-CR-7).
  - **All creator claims (v2.5):**
    - **succeed with nothing owed** and still emit `CreatorClaimed(token, leg, payee, caller, amount, selfActive, byCreatorOfRecord)`;
    - `selfActive` is true only when caller equals payee **and** the epoch is current (IA2-007 / IA-R2b); `byCreatorOfRecord` is a separate flag;
    - are callable by **contracts**: no `tx.origin`, EOA-only or signature check on the claim path;
    - **return the amount paid**, so a contract can account for it.
  - `SPLIT`: `claimCreatorLeg(epoch, i)`, permissionless. Each config **epoch** has its own leg table. A leg's
    entitlement is `(epochAccrued + epochCarryIn) × bps_i / 10,000 − legDrawn[epoch][i]`, so a failing leg never
    blocks the others (G4). Legs of a closed epoch stay claimable forever. A self-claim by the leg's current payee,
    or a claim by the creator of record (v2.6), records activity (R-CR-7).
  - `IDENTITY`: pays only on `IdentityClaims` instruction: `payIdentity(recipient, amount)`.
- **R-ESC-5 MUST.** Config epochs.
  - Each payout-config change (CTO, identity reassign or migrate; **not** a recovery, see below) **closes the current
    epoch** and opens a new one. Closing snapshots each old leg's undrawn entitlement.
  - **Recovery is per wallet, not per config** (fixes review round 2).
    - `recoverLeg(token, i, newAddress)` changes only leg `i`'s address. That leg's undrawn balance follows it to the
      new address.
    - Every other leg's address, balance and bps are untouched, and **no new epoch is opened**.
    - A `WALLET` launch is simply leg 0.
    - Nothing is ever re-spread across legs by a recovery.
  - **CTO (`settleCreator`):** nothing is transferred inside `approve`. The old epoch's legs keep their undrawn
    balances as **pull-claimable** amounts (`claimCreatorLeg(oldEpoch, i)`, `claimCreator(oldEpoch)`). A blocklisted or
    dead old payee therefore can never make the approval revert. For an `IDENTITY` old payee, the undrawn goes to
    `identityCarry[token]`, claimable by that identity through IdentityClaims.
  - **Identity reassign / migrate:** the undrawn goes to `identityCarry[token]` (stays with the original identity) for
    reassign; it follows the new key for migrate.
  - **B5 emergency sweep** (R-ID-9): the Safe moves the current `identityCarry` plus the undrawn identity-lane balance
    to any address. It **never changes the config**. (There is no claim queue since v2.4.)
  - **v2.11: identity carry is kept per identity** (`identityCarry[identityKey]` within each escrow), so balances of
    two identities on one launch (e.g. A reassigned to B, later B CTO'd) never mix. IdentityClaims pays and sweeps per
    key (P1b Q-B4).
  - **v2.11: closed-epoch payees are recoverable.** The Safe can replace a **closed** epoch's leg address under the
    same rules and policy as `recoverLeg` (verified lost key), so an old payee's pull-claimable balance is never
    stranded (R-CR-3, P1b Q-B5).
  - **v2.11: activity on a closed epoch.** A claim by a closed epoch's payee pays that payee but does **not** count as
    CTO activity; only the current payees and the creator of record count (R-CR-7, P1b Q-B3).
- **R-ESC-6 MUST.** Dividends: `claimDividends()` (pull) and `claimDividendsFor(holder)` (push; pays the holder, never
  the caller). Both emit `DividendClaimed(holder, caller, amount)` (v2.5); `pushTreasury()` emits
  `TreasuryPushed(amount, poolForfeit)`. Payout is always the quote. **v2.11:** a dividend claim with nothing owed
  succeeds, returns 0 and emits, like creator claims (P1b Q-B9).
- **R-ESC-7 MUST.** `drawBudget(amount, lane)` routes by the lane argument. The only authorised caller is the snapshotted
  lane executor (v2.0). Unspent quote comes back through the lane-executor-only `refundBudget(lane, amount)`, which
  decrements `drawn[lane]` (never a plain transfer that R-ESC-1 would book as income). It is
  `nonReentrant`, and emits `ExecutorDraw(executor, lane, amount)`. Refunds emit `ExecutorRefund(executor, lane,
  amount)`.
- **R-ESC-8 MUST.** `nonReentrant` on every fund-mover. No converter, no `payoutAsset`, no inventory (A2 dropped).
- **R-ESC-9 MUST.** Donations are not special-cased: split as income, and the sender's loss (A7). **v2.11:** the
  dividend share of a donation can never reach a holder's ledger (only the hook accrues), so it is sent to the router
  instead of staying in the escrow forever (P1b Q-B7). **v2.12 (FQ-B4):** the same surplus also carries the dividend
  slice's per-swap flooring dust and any un-accrued dust fee; none of it can reach a holder, so it goes to the router
  too.

### 6.5 `ArgusV6Locker` (per launch)
- **R-LCK-1 MUST.** Holds the LP position NFT. Add-only from the lane executor's liquidity group. No withdraw;
  **“no fee collection except the add's own credit, returned to the LIQUIDITY lane in the same call”**
  (exact IA-R1 Q4 wording, confirmed IA-R1b). Pool donations are refused by the hook; as a second layer the locker
  resolves both signs: settle debt, take credit and return it through the executor's refund path, retaining nothing.
  The bytecode contains `DECREASE_LIQUIDITY(0)` + `TAKE_PAIR`; the decrease amount is a constant **0**, so this
  does not withdraw LP principal (IA-V-B N6). Quote credit refunds the LIQUIDITY lane up to `drawn[LIQUIDITY]`; any excess reaches the escrow as plain
  income under R-ESC-9 (IA-R1 / `_refundLiquidity`). Launch-token credit is
  offered to the next add under R-EX-4. `CreditReturned(positionId, amount0, amount1)` reports credit separately.
  Its LP fee is 0 by design, because the pool fee is 0. **v2.11:** adds settle from the
  PositionManager's own balance, so the locker grants **no token approvals**; the lane executor transfers both legs
  to the locker before calling (P1b Q-B11).
- **R-LCK-2 MUST.** Stores the position range (`tickLower`, `tickUpper`, sqrt bounds) at `bindPosition`, so the
  lane executor's liquidity group sizes against the real range (EXEC-02).

### 6.6 Factories
- **R-FAC-1 MUST.** Every `deploy*` is callable **only by the Portal**. Each factory's Portal is set once, through a
  deployer-only one-shot setter, then locked (§10 step 2) (PORTAL-05, GOV-08).
- **R-FAC-2 MUST.** Every CREATE2 target folds in `portal` and the creator (`msg.sender` of `launch`):
  - token: `keccak(portal, creator, tokenSalt)`;
  - escrow: `keccak(portal, creator, partsSalt)` (**v2.5: a separate `partsSalt`, not `hookSalt`**);
  - locker: `keccak(portal, creator, partsSalt, "locker")`;
  - hook: the mined `hookSalt`, over init code that embeds the **Portal, the predicted escrow, the predicted locker
    and the PositionManager** (R-HOOK-12).
  - **Why separate salts** (v2 review C13 / v2.2 audit C1, critical): with `hookSalt` in the escrow and locker addresses, every mining
    attempt changes the hook's ~12 KB init code, so it must be re-hashed every time. That is ~90× the work over the
    ~16,384 attempts that the permission-bit mask needs (`0x28EC` since IA-R1). With `partsSalt` the init code is fixed before mining starts.
  - `partsSalt` is added to `LaunchParams` (R-POR-2), and `predictEscrow(creator, partsSalt)` replaces the hookSalt
    form (R-POR-10).
  
  Each factory refuses a target whose address already has code (PORTAL-11).
- **R-FAC-3 MUST.** Expose the init-code hashes the off-chain miners need: token (per name/symbol), escrow, hook.

### 6.7 `ArgusV6LineControl`
- **R-LC-1 MUST.** `launchesPaused`. `pause()` is callable by the Safe **or** the pauser key; `unpause()` by the Safe
  only. Pause affects **only** `Portal.launch`. Swaps, claims, cranks, CTO and identity are unaffected.
  **v2.29 (Delta D1 I9; §0.21 item 1f):** the constructor sets `launchesPaused = true` and emits
  `LaunchesPausedSet(false, true, msg.sender)` (by = the CREATE2 deployer), so a fresh line launches only after the
  Safe's `unpause`.
- **R-LC-2 MUST.** `treasuryBps`, default 3,000. `setTreasuryBps(x)` is Safe-only, **instant**, `0 ≤ x ≤ 7,000`, and
  applies to new launches only (snapshotted in the escrow). A floor of 0 requires the guards in R-HOOK-3 and R-HOOK-6.
- **R-LC-3 MUST.** `dexFactories`: a Safe-managed, **add-only** set of `(factory, venueKind)` read by R-TOK-5.
  - Approve by address and store the kind; never probe for it.
  - Initial set:
    - Uniswap v3 `0xf0db7b58379503491d857db50ac9ece64c653918` (`V3_FEE`);
    - Aero Lite `0xb89df768af2cfe637ceb352c587fe8edaf491d03` (`CL_TICKSPACING`);
    - Uniswap v2 `0x89e5db8b5aa49aa85ac63f691524311aeb649eba` (`V2`; launch tokens can be paired on it, though it is
      not a price venue).
    
    The v4 PoolManager is not listed: v4 pools need nothing (R-TOK-5).
  - **v2.29 (Delta D1 I8d, option E; §0.21 item 1e): one kind correction per factory.**
    `correctDexFactoryKind(factory, newKind)` is Safe-only and changes the stored kind of an **added** factory
    (`DexFactoryNotAdded`) to a **different** kind (`DexFactoryKindUnchanged`), **once** per factory
    (`DexFactoryAlreadyCorrected`); event `DexFactoryKindCorrected(factory, oldKind, newKind)`, view
    `dexFactoryCorrected(factory)`. There is no usage flag. **Rationale (M):** the stored kind fixes the factory
    lookup, so a factory with the wrong kind makes every `markPool` through it revert (`PoolNotConfirmed`); it can
    never have been used, so "unused" holds automatically in the only case the correction exists for. The set is
    otherwise still add-only.
- **R-LC-5 MUST (v2.5, M).** `launchFee` in USDC: default **0**, Safe-set, **hard cap 50 USDC in the contract**, new
  launches only, event with old/new value, in `termsHash`. Paid to the FeeRouter in the launch tx (§5 step 0b).
- **R-LC-4 MUST.** Every setter emits an event carrying the old and new values.

### 6.8 `ArgusV6QuoteRegistry` (pricing-only)
- **R-QR-1 MUST.** Per quote:
  - `admitted`, `revoked`;
  - `decimals`;
  - ~~`startFdv`, `bondFdv`~~ **removed in v1.2**: milestones are USD constants (§6.15);
  - `kind`: `TOKEN` or `BASKET` (a basket is priced from its constituents, §6.16);
  - `symbolHash` (for the R-POR-3 symbol check);
  - **`pricePools`** (v2.5, replacing v2.1's adapter fields): **1–3 pool readers**, each with its venue, pool,
    `twapWindow` and `minLiquidity`, plus `maxDeviationBps` for the two-pool case. `priceSourceHash` = keccak of the
    set; it goes in `termsHash`;
  - `flags`: `REBASING` and `FEE_ON_TRANSFER` must be false to admit (R-QR-6);
  - USDC is flagged `isUsd = true` (priced at $1);
  - `minCrankRaw` (v1.8): the minimum lane budget a crank will execute, in the quote's raw units (~$1 equivalent),
    snapshotted into each escrow at launch (R-EX-2).
- **R-QR-2 MUST.** Safe-only setters, **instant**, each emitting an event with the old and new values (v2.5: admit,
  revoke, `minCrankRaw`, venues, readers, price pools) (in-flight launches are protected by `termsHash`).
  **`setRevoked(quote, bool)`** (v2.10, M: revocation is reversible): `true` stops new launches on that quote, `false`
  allows them again. Neither ever touches existing launches. Add-only setters (admitting a quote, approving a DEX
  factory) emit the new value only, since the old value is necessarily "absent" (v2.10).
- **R-QR-3 MUST (v2.5). Pool-only pricing** (M: no Chainlink; prices from live pools on approved venues; as little
  manual upkeep as possible). `priceUsd(quote) → (price1e18PerWholeToken, updatedAt, ok)`.
  - **Venues:** the registry holds a Safe-managed list of approved factories, each with its **venue kind** (approve by
    address, store the kind, never probe). Price venue kinds are separate from LineControl's DEX kinds for `markPool`
    (`V2`, `V3_FEE`, `CL_TICKSPACING`, `ALGEBRA`, R-LC-3); the two lists do different jobs (v2.9).
    **v2.10 (M: be ready for any venue, e.g. where tokenized stocks trade): price venue kinds are open, not a fixed
    enum.** The Safe registers a new venue kind together with its **audited reader**; the reader does both jobs for its
    kind: it **confirms** a pool against its factory and it **reads** the price. The three day-1 kinds (Uniswap v3 TWAP,
    Aero Lite TWAP, Uniswap v4 current price) are just the first registered. A kind's v4-style "current price only"
    status is declared by its reader and enforced by the registry (never primary, never alone). Every change emits an
    event. A price pool is accepted only if its venue's reader confirms it against the approved factory. Withdrawing a
    venue stops new registrations on it; pools already registered keep pricing until the Safe re-points the quote
    (v2.10). Initial venues:

    | Factory | Venue | Reader | Pool lookup |
    |---|---|---|---|
    | `0xf0db7b58379503491d857db50ac9ece64c653918` | Uniswap v3 | `observe` TWAP (slot0 has 7 fields) | `getPool(a, b, uint24 fee)` |
    | `0xb89df768af2cfe637ceb352c587fe8edaf491d03` | Aero Lite (concentrated liquidity) | `observe` TWAP (slot0 has **6** fields) | `getPool(a, b, int24 tickSpacing)` |
    | `0x8366a39cc670b4001a1121b8f6a443a643e40951` | Uniswap v4 PoolManager | **current price only** (`extsload`); the pool must have a **zero hook address** | registered by its **full `PoolKey`** (v2.9): the registry requires `hooks == address(0)`, requires the quote to be one of the two currencies, and derives the pool id itself |

  - **Rule:**
    - With **3 pools**, the median.
    - With **2**, they must agree within `maxDeviationBps`, or the launch is refused. Default bands from 7-day data:
      0.25% for ~~EURC and~~ cirBTC~~, 5% for ARGUS~~ (**v2.29 PRICE-1, §0.21 item 2b:** EURC and ARGUS are TWAP-only, one
      pool each, band 0). **Returned value (v2.10):** two TWAP pools → their mean; a TWAP pool plus a
      current-price cross-check → the TWAP's own value.
    - With **1**, its TWAP as read.
    - **Counter-asset (v2.10):** every price pool pairs the quote with an admitted `isUsd` quote (USDC `0x3600`). A
      pool keyed on native currency (`address(0)`) is not accepted.
    - **v4 per-read check (v2.10):** v4 keeps no observations, so its check is current in-range liquidity ≥
      `minLiquidity`, with `twapWindow = 0`.
    - A pool whose read fails, or whose liquidity has drained, is left out; if none is left, `ok = false`.
    - **A v4 current-price pool is a cross-check only.** It never prices alone, as a primary or as a fallback, because
      it can be moved and restored inside one transaction.
    - **v2.29 (PRICE-1, M 2026-10-08; §0.21 item 2b): no day-1 route uses a v4 pool.** EURC's and ARGUS's v4 spot
      cross-checks are removed (a v4 spot pool moved inside one transaction could push a two-pool route out of band and
      refuse launches on that quote; removing it **resolves** that exposure). **Rule: never add a v4 route next to two
      TWAPs** (with three pools the median could sit on the v4 spot price). The v4 reader and venue stay registered,
      unused.
  - **Checked on every read, not only at registration:**
    - harmonic-mean liquidity over the window ≥ `minLiquidity`, set per pool (the GBPA pool fell to 0.16% of normal
      for 48 s on 2026-10-01);
    - observation cardinality ≥ `twapWindow` + 1 (replacing "≥ 2"; anyone can raise it for gas).
  - **Gas cap, from measurement:** one `observe` costs up to ~80,000 gas (62,165–79,124 measured on the seven TWAP
    pools; GBPA read 16,819 at the pin only because it had not traded). The cap is ~80,000 per registered pool plus
    the reader's own work. **v2.11 (dev review C23, M): default 150,000 per pool read plus 10,000 overhead, and
    Safe-settable** with `setPriceReadGasCap(newCap)` within ~~**[120,000, 500,000]**~~ **[150,000, 500,000]** (**v2.29,
    Delta D1 I5:** `MIN_PRICE_READ_GAS_CAP` = 150,000, enforced on chain; closes F1, §0.20 item 4), with an old/new
    event. The floor keeps the cap above the griefable range; the setter lets it follow a future Arc gas repricing.
    The deploy tooling also refuses a configured cap below 150,000 (DEPLOY-17).
    Evidence: worst read today 82,504 (P1a, live); 92,116 measured with a pool's observation cardinality forced to the
    maximum (P1a); 97,000–102,000 for a fully written maximum-size history plus the reader's own work (dev model,
    calibrated to live reads within ~4,000 gas). **v2.28 (§0.20):** a fully written 65,535-slot history (a 15-step
    `observe` search, every loaded observation initialised) was measured on the Arc fork: each such read completes
    under the 120,000 floor, but at that floor it can leave too little gas for the R-QR-7 bond write (F1, Q-28-1; v2.29: the floor is now 150,000, where no revert was measured). Anyone can permanently enlarge a pool's history for about $28, so a
    cap below the worst case lets a griefer stop launches on single-pool quotes (WETH, XAUM, GBPA, ARGUS; v2.29: EURC too, PRICE-1) and freeze
    every quote's bond updates. The v2.1 80k cap, the v2.5 ~85,000 proposal and the v2.10 fixed 120,000 are withdrawn.
  - **Gas-starvation guard** (v2 review C2 / v2.2 audit C3, critical): before each capped read, require `gasleft() ≥ cap × 64/63 +
    overhead`. Otherwise **revert the whole call** for the Portal, or **skip without side effects** for the bond path.
    A caller can't pass just enough gas to make the read fail on purpose. A gas-starved-caller test is required.
  - The price is returned **in USD per whole token, 1e18**. Consumers round **against the user** (the seed rounds the
    price down), accounting for token0/token1 ordering.
  - The Portal reverts `PriceUnavailable`. The bond keeps its cached level, and **a failed read never resets the bond
    refresh interval** (R-MCAP-7).
  - **No further price limit:** by M's decision the protocol sets no limit on the launch price beyond these rules
    (accepted in §15).
- **R-QR-4 MUST (v2.5). Readers and initial routes.** P1 ships three pool readers (v3 TWAP, Aero Lite TWAP, v4
  current-price cross-check). The 3-pool median is built into R-QR-3, so no separate `MedianSource`. A chained route
  (e.g. quote → EURC → USD) is a `CHAINED` pool entry naming the intermediate quote, priced recursively; it is MAY in v1.
  **No Chainlink
  reader** (M). A venue whose pools don't expose `observe` in a known form needs a new reader: the Safe can register a
  new audited reader contract with its venue kind. **The route table lists v4 pools by id for reference; registration
  passes the full `PoolKey`** (v2.9).

  Initial routes (deepest pool with an on-chain average, block 23,700,928):

  | Quote | Price pool | Second pool |
  |---|---|---|
  | WETH | Aero Lite `0x6f302decb49fb30b2d2c609bdd16e04e7dd096fc` | none |
  | EURC | ~~Aero Lite `0xbe080ac37ad1305dfcc9521f5e6f68cfdc41b7fa`~~ **Uniswap v3 fee 500 `0x6fd5f2fb831940dcd61a98c5b3acb7d8c6f3bfc1` (amended 2026-10-27, run A17, DR-C-109)** | none (v2.29 PRICE-1; was ~~Uniswap v4 `0xeb0fd02fb8044d5514fb6e165ee134fd547eff0378bb33b76f4b81d8b03bd1ae` (cross-check)~~; ~~run A12: Uniswap v3 fee 500, band 25~~; run A17: none, band 0) |
  | cirBTC | Uniswap v3 `0x82916bee18fcef517b26c72d7cb5f13694e1db41` | Aero Lite `0xd945caee4635bcd7fb8a9fa74dc1d0c4c1472782` |
  | ARGUS | Uniswap v3 `0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02` | none (v2.29 PRICE-1; was ~~Uniswap v4 `0xb3f441e8871840ecfcb284e5cbb5b9c21a50e961e1c50109bdced25e429f00cc` (cross-check)~~) |
  | XAUM | Uniswap v3 `0x5e82892d361a6c680027a97da2280064b8fc8a52` | none |
  | GBPA | Aero Lite `0x5e9331bf2731887556f7064cebca00ba6d0b02ae` (**run A17, 2026-10-27: not set at deploy; GBPA is admitted later, DR-C-109**) | none |

  **v2.29 (PRICE-1, §0.21 item 2b):** the line has **7 price pools** (was 9): one each for WETH, EURC, ARGUS, XAUM and
  GBPA, two for cirBTC. All seven quotes are admitted at deploy (I2, item 2a). **Amended 2026-10-25 (run A12, M's
  rulings of 2026-10-25; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16, register DR-C-107, DR-C-108): the line still has 7
  price pools at deploy, now two for EURC (the Aero Lite pool, primary, and the Uniswap v3 fee-500 pool
  `0x6fd5f2fb831940dcd61a98c5b3acb7d8c6f3bfc1`, band 25 bps; PRICE-1 reversed for EURC only), two for cirBTC, one each
  for ARGUS, XAUM and GBPA; WETH's one pool is measured and configured but not set at deploy, because WETH is not
  admitted at deploy (I2 reversed for WETH only: its pool sat at 0.743x its liquidity floor at run A11's head
  27,832,504); the Safe admits WETH later (runbook §6.4). Six quotes at deploy, eight canaries.** **Amended 2026-10-27
  (run A17, M's rulings of 2026-10-27; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20, register DR-C-109): after Aero's full
  launch on Arc (2026-10-21, a new CL factory `0x7f83235643181e440433400a027618cd50879751` that is not an approved
  venue), the line has 5 price pools at deploy: two for cirBTC, one each for EURC (the Uniswap v3 fee-500 pool alone,
  band 0: its Aero Lite pool drained to 0.044x its floor, and the bond refresh reads the primary only), ARGUS and XAUM.
  GBPA's one pool is measured and configured but not set at deploy, like WETH's: GBPA is not admitted at deploy (its
  Aero Lite pool held about $17 at run A16b's head 28,070,266); the Safe admits it later (runbook §6.4). Five quotes at
  deploy, seven canaries. PRICE-1 and "never a v4 route next to two TWAPs" stand.**

  **Admission is the Safe's decision.** The team's one measure is the liquidity in the price pool, with a bar of
  $30,000–$50,000. **v2.29 (I2):** this is the **only** admission test; the $10k window test and the trade-count test
  of §0.10 Q2 / Q3 / Q5 are removed.

  `setPricePools(quote, …)` is Safe-only and **instant (DEC-8, DECIDED by M 2026-10-02)**. Every change emits an event
  with old and new values, and **clears that quote's shared bond price** (R-QR-7), so the next refresh reads the new
  primary pool. **It reaches existing launches through the live-USD bond (R-MCAP-7)**, as recorded in §7 and §15.
- **R-QR-4b MUST (v2.5).** A liquidity monitor (§8) alerts when a registered pool falls below its bar or a deeper pool
  appears, so a route can be re-pointed before the old pool thins out.
- **R-QR-7 MUST (v2.6, DEC-7, M). One shared bond price per quote.** The live-USD bond (R-MCAP-7) reads a price that
  the registry stores **once per quote** and every launch on that quote shares. It is not used for launch-time pricing,
  which stays on R-QR-3's 1–3 pool rule.
  - **Stored:** `bondPrice[quote] = (price1e18PerWholeToken, updatedAt)`.
  - **Source:** the quote's **primary pool** (`pricePools[0]`), one TWAP read with all of R-QR-3's per-read checks
    (liquidity, cardinality, gas cap, `gasleft()` guard). `pricePools[0]` must be a TWAP venue; a v4 current-price pool
    can never be primary.
  - **`bondPriceUsd(quote, maxAge) → (price, ok)`:** returns the stored price if it is at most `maxAge` old; otherwise
    reads the primary pool, stores the result, emits `BondPriceUpdated(quote, price, updatedAt)` and returns it. A
    failed read writes nothing and returns `ok = false`; the caller keeps its cached level (R-MCAP-7).
  - **`refreshBondPrice(quote)`:** permissionless, same rules. A keeper may call it, so traders rarely pay the read.
  - **Baskets:** a basket's shared price is composed from its constituents' shared prices (each refreshed under the same
    rule), so one refresh per constituent serves every basket and launch that uses it.
  - **v2.28 (§0.20 item 4, F1, ~~OPEN, Q-28-1, Potato decides~~ closed in v2.29 by Delta D1 I5):** at `priceReadGasCap` = 120,000 a griefed read can
    use nearly the whole cap, leaving too little gas for the `SSTORE` and event in `_refreshBond`; `bondPriceUsd` then
    reverts out of gas and every constituent refreshed earlier in that call is lost. I-16 holds (the hook's call is
    low-level). ~~Interim operational rule: the Safe keeps `priceReadGasCap` ≥ 150,000.~~ **v2.29:** the contract
    refuses a cap below 150,000, so the 120,000 band can no longer be set.
  - **Cleared** on `setPricePools(quote, …)` (DEC-8: instant).
  - `maxAge` and `updatedAt` are in **blocks** (DEC-3, decided): `updatedAt` is a block number.
  - **Effect:** at most one price read per quote per refresh interval across the whole line, instead of one per launch.
    Every launch on a quote sees the same price.
- **R-QR-6 MUST (v2.1). Admission rules for RWA / stock quotes.**
  - **No rebasing and no fee-on-transfer quotes.** Escrow lanes are balance-derived (R-ESC-1); a rebase would be booked
    as income. Tokenized stocks that rebase for dividends must be admitted only through a non-rebasing wrapper.
  - **ARGUS exception (v2.5):** ARGUS `0xece5ca8bf9220718e5727754026757512212cb3c` taxes transfers to and from its own
    v3 pool `0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02` and nothing else. The target can't move: `setMainPool` is
    Portal-only and one-shot. Admit it by name. The admission test moves the quote through the PoolManager, the
    escrow and the router, so balance-derived accounting holds.
  - Share multipliers (v2.10): pool-only pricing prices the token itself, so no multiplier applies. None of the seven
    day-1 quotes has one.
  - **Market hours:** a tokenized stock's pools may thin out off-hours. The per-pool `minLiquidity` check refuses
    launches when liquidity is too thin.
  - **Issuer controls:** an issuer may pause or blocklist the token, the same class of risk as AR-5 for USDC. Disclose
    it per quote.
- **R-QR-5 MUST.** None of Portal 7's routes, tiers, keep, keeper-offline or forwarder config (GOV-06).

### 6.9 `ArgusV6CreatorRegistry`
- **R-CR-1 MUST.** `bind(token, PayoutConfig, launcher)`, Portal-only, once. **v2.14 (P3 Q-P3-3):** an IDENTITY config whose
  key has migrated away (`identityClaims.migratedTo(key) != 0`) is refused, `IdentityMigrated(key)`. **v2.12 (P2a Q-P2A-7, Q-P2A-8):** the Portal
  refuses a payout config carrying fields of another mode, so `Launched`'s payout hash always equals the hash of what
  `configOf` returns; and the Portal's `isReserved` must already answer for the launch's own token, hook, escrow and
  locker when `bind` calls it at §5 step 9, before the launch record is written. Replacement addresses that are
  already a leg (including the leg's own current address) are refused, keeping "no duplicates" true (Q-P2A-5); a
  payout request is valid through `requestedAt + 7 days` inclusive (Q-P2A-9):
  - `WALLET`: any non-reserved address.
  - `SPLIT`: 2–**10** recipients, bps > 0, sum = 10,000, no duplicates, none reserved. The UI defaults to equal
    shares; the contract accepts any bps.
  - `IDENTITY`: provider on the IdentityClaims allowlist, subject ≠ 0. No split for identity launches.
  
  - Payees may be **EOAs or contracts** (v2.3): a Safe, a smart account, a revenue-splitter or any contract. Payouts
    are plain ERC-20 transfers of the quote, so no receive hook is needed.
  - The UI warns that a contract payee that can **neither call** `claimCreator` / `heartbeat` **nor sign** (R-CR-7) can
    only stay active through buys.
  - It sets `lastActive[token] = now` (launch counts as activity) and stores **`creatorOfRecord[token] = launcher`**
    (v2.6, DEC-2).
- **R-CR-1b MUST (v2.6, DEC-2). Creator of record.** One address per launch, used **only** to decide whether a claim
  counts as activity (R-CR-7). It never receives fees and has no other power.
  - **Set at launch** to the launching wallet (the signer of the `launchWithPermit` authorization, never the relayer).
    **v2.32 (J11, DL26; M 2026-10-17; AF-101):** on plain `launch`, a **contract launcher** (`msg.sender` has code, or
    `msg.sender != tx.origin`, which a call from a constructor is) names its creator of record: on a WALLET launch it
    is `payout.wallet` (the creator-fee recipient), ~~which also keys the predicted token, escrow, locker and hook
    (R-POR-10)~~ **(AF-120: the creator of record only; the addresses stay keyed on the launcher, R-POR-10, so naming
    a wallet gives no claim to that wallet's addresses)**. **(AF-121, M 2026-10-19: the creator of record can name
    anyone, a victim or a famous address that never launched; it is not evidence of who launched. `Launched.launcher`
    (R-POR-9) is: the address key, the caller or the permit signer)**; a zero wallet, or a SPLIT launch (no single recipient), is refused `ContractLauncherWithoutWallet()`
    before anything moves; an **IDENTITY** launch (the directed-launch rule) keeps the launcher (M, 2026-10-19). The
    payer stays `msg.sender`. An EOA launcher and `launchWithPermit` are unchanged.
  - **Follows the wallet it names:** when `recoverLeg` or an approved payout request replaces an address equal to the
    creator of record, the creator of record moves to the new address with it. Otherwise it is unchanged.
  - **CTO:** set to the CTO winner (the old creator must not be able to block the next CTO).
  - **Identity reassign:** set to `address(0)`; the new wallet(s) count as payees anyway.
  - **`IDENTITY` launches:** the launcher has no claim path on an identity launch (the identity's claims go through
    IdentityClaims), so in practice only the identity's claims count. *Default; see §13 DEC-2 note.*
  - No Safe setter in v2.6 (the audit's `setCreatorOfRecord` is not added; ~~the follow rules above cover the dead ends it
    was for~~). Event `CreatorOfRecordChanged(token, old, new)` on every change.
  - **v2.29 correction (I3, accepted risk; §0.21 item 3):** the follow rules do **not** cover every dead end the
    setter was for. A creator of record that is **not a payee** (it handed the fees to another wallet) is never moved
    by a recovery or payout change of that payee, so it can keep the launch CTO-proof (a free claim every 3 days) after
    the payee has gone quiet. Accepted (§15, "Creator of record keeps a launch CTO-proof", kept). **Remedy:** on
    request, the Safe moves the payee with `recoverLeg` (R-CR-3); still no Safe setter for the creator of record.
  - **v2.31 (AF-72; M's I3 ruling of 2026-10-08 as `R2 J1` restates it):** the accepted risk in the ruling's own words:
    **a launcher whose wallet is hacked asks the team, and the Safe moves the payee with `recoverLeg`.** The follow
    rules do not cover that dead end, and nothing on chain does; the Safe's `recoverLeg` on request is the whole remedy.
- **R-CR-2 MUST.** No creator-callable function changes the payout or the split after launch **by itself**. A leg's own
  payout wallet can only request a change, which the Safe approves (R-CR-3b). `proposePayout`, `acceptPayout`, post-launch `setPayoutSplit` and voluntary surrender do not
  exist. **Reconfirmed 2026-10-01 (Potato review #2):** no pump.fun-style post-launch split editing, by the creator
  or by an admin. Changes happen only via R-CR-3, R-CR-3b or CTO.
- **R-CR-3 MUST.** `recoverLeg(token, uint8 legIndex, address newAddress)`:
  - Safe-only, **instant**;
  - replaces **one** wallet's address; all other legs and every bps are untouched;
  - **reverts on `IDENTITY`-mode launches** (those use R-ID-7/8/9); `newAddress` is checked against `isReserved`;
  - the payee set updates automatically (it is derived from the config), and `lastActive[token] = now`: the new payee
    gets a fresh inactivity window (**DECIDED, CTO-B**, M 2026-10-02); the creator of record follows if it was the
    replaced address (R-CR-1b);
  - that leg's undrawn creator fees move with it (R-ESC-5);
  - cancels any open CTO applications (the desk moves them to pull refunds);
  - emits `PayoutRecovered(token, legIndex, oldAddress, newAddress)`.
  - **v2.11:** a Safe-only companion recovers a **closed** epoch's leg address (same rules, its own event), for an old
    payee's pull-claimable balance (R-ESC-5, P1b Q-B5). It changes no current config and no `lastActive`.
  - After an identity `reassign` to a wallet or split, the new wallet(s) become the payee set. After `migrate`, the
    identity stays the payee.
  
  Policy (off-chain): verbal notice, and only for verified lost keys. For `IDENTITY` launches use R-ID-7/8 instead.
- **R-CR-3b MUST.** **Creator-requested payout change** (M, 2026-09-30, option B): consent from the current wallet,
  approval by the Safe.
  - `requestPayoutChange(token, uint8 legIndex, address newAddress)` is callable **only by that leg's current payout
    address itself** (`msg.sender == legAddress`). A contract payee calls it the same way. Nobody else can call it: not the Safe, not the launcher, not another
    leg. For a `WALLET` launch that is leg 0 = the dev wallet.
  - One pending request per leg. The requester can `cancelPayoutRequest`. Requests expire after 7 days. `newAddress` is
    checked against `isReserved`.
  - `approvePayoutRequest(token, legIndex)` is Safe-only and instant. It moves that leg's address and its undrawn
    balance exactly like `recoverLeg` (R-ESC-5). The payee set follows, `lastActive[token] = now` (CTO-B), the
    creator of record follows if it was the replaced address (R-CR-1b), and open CTO applications are cancelled (pull
    refunds).
  - **A pending request is cleared** when the same leg is recovered, taken over by CTO, or reassigned (v2.5).
  - Not available on `IDENTITY` launches (identity holders already claim to any wallet).
  - Events: `PayoutChangeRequested`, `PayoutChangeCancelled`, `PayoutChangeApproved`.
- **R-CR-4 MUST.** `ctoApply(token, newPayout)`, callable only by the TakeoverDesk inside `approve`:
  1. escrow `settleCreator()`: closes the epoch. The old payee's undrawn stays pull-claimable, or goes to
     `identityCarry` for an identity (R-ESC-5);
  2. config ← `WALLET(newPayout)`;
  3. the payee set is now `{newPayout}`, `creatorOfRecord[token] = newPayout` (R-CR-1b), and `lastActive[token] = now`
     (CTO-B).
  **v2.12 (P2a Q-P2A-6, Q-P2A-11):** `ctoApply` does not call `cancelAll` (`approve` already requires exactly one open
  application) and refuses a reserved winner. `CtoApplied.oldPayeesHash = keccak256(abi.encode(payeesOf(token),
  identityKeyOf(token)))` taken before the change.
- **R-CR-5 MUST.** Identity write paths (reassign, migrate) callable only by IdentityClaims. Each one cancels open CTO
  applications on the affected tokens.
- **R-CR-6 MUST.** Views: `configOf(token)`, `payeesOf(token)`, `creatorOfRecord(token)` (v2.6), `lastActive(token)`, `identityKeyOf(token)`. Events name the acting
  party, not `msg.sender` (CREATOR-07).

- **R-CR-7 MUST (v2.3). Payee activity, recorded on-chain.** `lastActive[token]` (uint64) is set to `now` by:
  - **Self-claim:** escrow `claimCreator()` / `claimCreatorLeg(epoch, i)` when **`msg.sender` is the payee being
    paid and the claimed epoch is current**. The escrow reports it to the registry (`markActive`, escrow-only).
    `CreatorClaimed(token, leg, payee, caller, amount, selfActive, byCreatorOfRecord)` carries the flags (IA-R2b).
    A closed-epoch self-claim has `selfActive == false`; the creator-of-record path is separate and unchanged.
  - **Heartbeat:** `heartbeat(token, leg)`, callable only by that leg's current payee. It works with nothing to claim,
    for one SSTORE. Emits `PayeeActive(token, leg, payee)`. This is the "contract can call claim" path: any contract
    that can make a call (Safe, smart account, a bot-driven contract) can keep its launch active.
  - **Signed heartbeat (SHOULD):** `heartbeatBySig(token, leg, deadline, sig)`, relayable by anyone.
    - It verifies an EIP-712 `Heartbeat(token, leg, payee, deadline, nonce)` with OpenZeppelin `SignatureChecker`:
      ECDSA for EOAs, **ERC-1271** for contracts.
    - It is for contracts that can sign but can't easily call.
  - **Creator-of-record claim (v2.6, DEC-2, M):** escrow `claimCreator()` / `claimCreatorLeg(epoch, i)` when
    **`msg.sender` is the creator of record** (R-CR-1b), on any leg. The fees still go to the payees, never to the
    caller. A zero-amount claim counts (R-ESC-4), so this works with nothing owed. `CreatorClaimed` gains a
    `byCreatorOfRecord` flag. `heartbeat` stays payee-only; the zero-amount claim does the same job for the creator.
  - **Identity:** a `claim` on that identity's tokens (IdentityClaims → registry).
  - Launch, recovery, approved payout change, CTO, reassign, and (**v2.12, P2a Q-P2A-1**) identity migrate: the new
    payee starts fresh (**DECIDED, CTO-B**). A closed-leg recovery does not move `lastActive` or the creator of record
    (P2a Q-P2A-2).
  - **v2.12 confirmations (P2a, P1b fixes):** identity activity counts only for the token's **current** payout identity
    (an old identity claiming its reserved carry pays but is not activity, Q-P2A-4); a current payee claiming its own
    **closed-epoch** leg is not activity (FQ-B3); `payeesOf` returns an empty array on an IDENTITY launch, so the CTO
    monitor reads `identityKeyOf` too (Q-P2A-10).
  
  **Not activity:** a claim, push or heartbeat called by anyone other than the payee or (claims only) the creator of
  record. That includes the global keeper,
  which pushes creator payouts for everyone; counting those would make every launch CTO-proof.
  
  Buys are not recorded on-chain; they stay a monitor check (R-CTO-7).
  
  **`SPLIT`:** activity by **any one** current leg keeps the launch active (**DECIDED, CTO-A**, M 2026-10-02).
### 6.10 `ArgusV6IdentityClaims` (Option C — bounded server signatures)
- **R-ID-1 MUST.** Providers:
  - a Safe-managed **add-only** allowlist of canonical `bytes32` provider ids;
  - initial set: `x`, `github`, `instagram`, `facebook`, `tiktok`;
  - app-scoped platforms carry their app in the id where needed (e.g. `instagram:<appId>`);
  - **v2.14 (P3 Q-P3-7):** an id is the ASCII name left-aligned in `bytes32` (`x` = `0x78` then zeros); it must fit 32 bytes;
  - `identityKey = keccak256(abi.encode("argus.v6.identity", provider, subject))` (**v2.12, P2a Q-P2A-3:** `abi.encode`,
    not packed; the registry, the escrow and IdentityClaims must derive it identically).
- **R-ID-2 MUST.** Subject encoding:
  - numeric platform ids stored as-is;
  - string ids → `uint256(keccak256(bytes(provider ‖ ":" ‖ id)))`;
  - TikTok keyed on **`union_id`** (stable across one developer's apps), not `open_id`. Confirm the app qualifies for
    `union_id` before this is final (DEC-5);
  - **verify each platform's current id fields at build time.**
- **R-ID-3 MUST.** Claim signature: EIP-712, domain `{name:"ArgusIdentityClaims", version:"1", chainId,
  verifyingContract}`, type `Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,uint256
  nonce,uint256 expiry)`. The per-identity nonce is strictly sequential.
  **Signer set (v2.0, M 2026-10-01): m-of-n, default 2-of-3.** **v2.14 (P3 Q-P3-5, Q-P3-6):** exactly `threshold`
  signatures (more are refused); the set is empty at deploy and the Safe's `setSignerSet` enables claims. The exact
  domain, typehash, field order and test vectors for the signer services are in `PORTAL9_P3_REPORT.md` §4.
  - A claim carries `threshold` signatures from distinct members of a Safe-managed signer set, sorted by signer address
    ascending, with no duplicates.
  - The Safe can add, remove or replace signers, change the threshold (**2 ≤ m ≤ n ≤ 7**; never 1-of-n) and **pause**
    signing.
  - **v2.31 (AF-01, AF-70; M's I4 ruling, RULED 2026-10-15, confirmed 2026-10-16): the production set is 3 signers,
    threshold 2, held by three independent signing services, one key each, on separate infrastructure.** No single
    service, and no single server breach, can forge a claim (as v2.0 first wrote). `IdentityClaims` is unchanged (the
    contract as audited); the services and their addresses are deploy inputs (Potato, added last). One of the three keys
    is the backup that does not sign in normal operation (`addresses.identityColdSigner`; R-ID-11 flags a claim it
    signs), never a Safe owner key. The superseded option-A text follows, kept for history.
  - ~~**v2.27, option A (M, 2026-10-06; §0.19 item 11).**~~ The production set is 3 signers, threshold 2
    (`MIN_THRESHOLD` 2: the contract as audited). Potato's **one** signing service holds **2 of the 3** keys and
    verifies the OAuth token itself (§8.2; the X / GitHub verification in front of the service is Potato's, details
    pending, so which component performs this check is his to state); the **third key is held cold** as the backup (deploy input
    `addresses.identityColdSigner`) and is never a Safe owner key (a Safe signer person may hold it as a separate
    key). The Safe can rotate the keys or split them across independent services later with `setSignerSet`, no
    redeploy.
  - ~~**Accepted risk (option A):** until the keys are split, one compromised signing service can sign any identity
    claim, paid immediately with no limit (§15).~~ (v2.31: withdrawn with option A.)
  - ~~**OPEN (owner), v2.29 (§0.21):** the signer arrangement (option A versus independent keys), GOV-02's treatment
    and the `addresses.identityColdSigner` input are under review.~~ **v2.31: decided, as above (§0.23).**
  - **v2.29 runbook rule (ID-2; §0.21 item 6):** after an incident, the Safe rotates the signer set (`setSignerSet`)
    **before any unpause** of signing or launches.
  - Superseded v2.0 wording, kept for history: each signer runs on **independent
    infrastructure** (a different cloud account and KMS) and verifies the OAuth token itself (§8.2), so no single
    server breach can forge a claim; the signer set protects against a **server or key compromise** of up to one
    signer.
  - **Nothing protects against a hacked social account:** every signer correctly verifies the hacker's login, and the
    payout is immediate. Accepted by M (2026-10-01, §15). The only response after the fact is the Safe pausing
    signing.
- **R-ID-4 MUST (v2.4). `claim(Claim, sigs)`: immediate payout, no limits.** Permissionless relay; the front end
  submits it.
  1. Verifies `threshold` valid signer-set signatures, the nonce, the expiry and "not paused".
  2. For each listed token, pays the **whole** owed balance (`identityCarry` + the undrawn identity lane) through the
     escrow's `payIdentity` to the **recipient named in the signature**, **in the same transaction**.
  3. Marks `claimedFrom[token] = true` when the amount paid is ≥ that quote's `minCrankRaw` (the ~$1 dust floor
     already snapshotted per launch, R-QR-1). No price read is needed.
  4. Records identity activity for CTO (R-CR-7) and emits `Claimed`.
  
  Tokens per claim ≤ 50 (gas; E3e). An identity with more tokens claims again **immediately**; there is no cooldown.
- **R-ID-5 (v2.4): removed.** These are all deleted:
  - the 6 h queue (`submitClaim` / `executeClaim` / `executableAt`);
  - the Safe's `cancelClaim`;
  - the $10k per-claim cap;
  - one claim per identity per 12 h;
  - the $50k rolling 24 h line-wide limit;
  - `claimEarmark`.
- **R-ID-6 (v2.4): removed.** Identity claims no longer read any price, so a `QuoteRegistry` outage can't block a
  claim.
- **R-ID-7 MUST.** `reassign(token, PayoutConfig target)`:
  - Safe-only, instant;
  - **only if `claimedFrom[token] == false`**;
  - the target may be a wallet, a split or another identity;
  - accrued fees stay reserved for the original identity.
  
  Policy: 3-day verbal notice.
- **R-ID-8 MUST.** `migrateIdentity(oldProvider, oldSubject, newProvider, newSubject)`: Safe-only, instant. It remaps
  every token bound to the old key (paginated), and reserved balances follow. This covers platform or app changes and
  id swaps (C2). **v2.12 (P1b-fixes FQ-B1):** "reserved balances follow" includes carry the old key still holds on
  tokens it is **no longer bound to** (e.g. reassigned away). IdentityClaims keeps, per identity key, the list of tokens
  where that key holds carry (it performs every reassign, so it knows them), and a migrate moves that carry too, through
  an IdentityClaims-only escrow entry. Built in P3. **v2.14 (P3 Q-P3-1, Q-P3-2), as built:** the carry moves by **claim right**
  inside IdentityClaims, not by an escrow entry: the migrated-to key claims everything the old key could, on every token
  (CTO'd-away tokens included), and the old key can never claim again. `migrateTokens(oldKey, tokens[])` (the remap,
  paginated by the caller's list) stays Safe-only.
- **R-ID-9 MUST.** `emergencySweep(token, to)`: Safe-only, instant. It moves that token's unclaimed and reserved
  identity fees to **any address the Safe chooses** (B5). Policy: verbal warning. Emits `IdentityEmergencySweep`.
- **R-ID-10 MUST.** Events: `Claimed(provider, subject, recipient, token, quote, amount)` (the public "marketing
  moment"), `SignerSetChanged(signers, threshold)`, `SignerPaused`, `ProviderAdded`, `Reassigned`,
  `IdentityMigrated`, `IdentityEmergencySweep(token, to, amount)`.
- **R-ID-11 MUST (v2.5).** The claim monitor compares every `Claimed` with the three signing services' own logs, and
  alerts on any claim they did not issue. ~~**v2.27 (option A; §0.19 item 11):** at deploy there is one signing service
  (two keys) plus the cold key, so "the three signing services" is that one service.~~ **v2.31 (AF-70, AF-34):** the
  three signing services are three independent services; the owner of the cold-key flag and of the signer-log
  reconciliation is whoever runs them; the claim alerts go through the keeper's webhook (a first claim to a fresh
  recipient is a warning, three identities claiming to fresh recipients within an hour is critical). **A claim signed with the cold
  key is itself an anomaly**, because the cold key never signs in normal operation: the monitor must flag it (M
  2026-10-07, Q-27-5; §0.19 answer 9). That needs the signers recovered from each claim's calldata (`claim(c, sigs)`
  against `claimDigest(c)`); it is deferred to the follow-up PR with the CTO monitor and is not built yet.
  ~~**OPEN (owner), v2.29 (§0.21):** the monitor's scope is under review with the signer arrangement; nothing here is
  re-decided.~~ **v2.31: decided with the arrangement (§0.23 AF-01, AF-34).** Today's exposure is $793.70 across 21 identities on 24 Portal 8 launches
  (block 23,630,780).

### 6.11 `ArgusV6TakeoverDesk` (CTO) — permanent singleton
- **R-CTO-1 MUST.** Excluded from dividends on every Portal 9 token (§5 step 6). It never sits in any fee path. Its
  **write surface** is exactly: `CreatorRegistry.ctoApply`, escrow `settleCreator` (through the registry), token
  transfers of deposits, and USDC transfers. Tested as an invariant.
- **R-CTO-2 MUST.** Parameters, Safe-adjustable, **snapshotted per application**:
  - `holdBps = 1,000` (10%);
  - `burnBps = 500` (5%);
  - `fee = 250 USDC`;
  - `lapse = 14 days`;
  - `minAge = 0`;
  - `inactivityWindow = 3 days` (v2.3).
  - **v2.13 bounds (P2b Q-P2B-3).** Each setter reverts outside them: `inactivityWindow` 3–30 days (the floor is the
    default, so the Safe can only lengthen it); `minAge` 0–7 days; `lapse` ≥ `minAge` + 1 day and ≤ 60 days; `holdBps`
    100–2,000; `burnBps` ≤ `holdBps`; `fee` ≤ 5,000 USDC.
  - **v2.13 (P2b Q-P2B-1):** at most **10 unresolved applications per token** (`MAX_PENDING_PER_TOKEN`; lapsed ones
    count until `expire`), so `cancelAll` stays bounded inside the registry's recovery paths.
- **R-CTO-3 MUST.** `applyForTakeover(token, uint256 tweetId, string contact)` (v2.9: `apply` is a reserved word in Solidity):
  - the token is a Portal 9 launch;
  - the applicant is not reserved;
  - pulls `snap.holdBps × totalSupply / 10,000` tokens (default **100,000,000 = 10%**) and `snap.fee` USDC (default
    **250**), using the parameters snapshotted into the application;
  - emits `Applied(token, applicant, appId, tweetId, contact)`.
  
  ~~Identity launches are eligible.~~ **v2.29 (Delta D1 I11; §0.21 item 1g): identity launches are not eligible.**
  `applyForTakeover` reverts `IdentityLaunchNotTakeoverEligible(token)` when the launch's **current** payout mode is
  `IDENTITY` (`registry.identityKeyOf(token) != 0`); nothing moves. A launch the Safe reassigned to `WALLET` (or
  `SPLIT`) before any claim follows the normal rules. A launch with any identity claim can never leave `IDENTITY`
  (`reassign` needs `claimedFrom == false`, R-ID-7, and a CTO is refused), so it can never be taken over; `migrate`
  keeps it `IDENTITY`. `approve` and `markIdentityActive` are unchanged.
  Multiple applications are allowed on-chain but make the token **contested** (griefing: §15, "Contest griefing").
- **R-CTO-4 MUST.** `approve(token, appId)`, Safe-only. Requires:
  - exactly one open application;
  - `now ≥ appliedAt + minAge`;
  - `now < appliedAt + lapse`;
  - **`now ≥ registry.lastActive(token) + snap.inactivityWindow`** (v2.3). Otherwise it reverts `PayeeStillActive` (v2.9 rename; the registry's `PayeeActive` event keeps its name).
    - On-chain activity (payee self-claim, heartbeat, creator-of-record claim, identity claim, recent payout change)
      **hard-blocks** a CTO.
      Even the Safe can't override it.
    - In short, no one can CTO a launch whose payee actively claims or sends a heartbeat.
  
  Atomically:
  1. `registry.ctoApply(token, applicant)`;
  2. burn `snap.burnBps` of supply (default **50,000,000**) to `0x000000000000000000000000000000000000dEaD`;
  3. return the rest of the deposit (default **50,000,000**) to the applicant;
  4. credit `snap.fee` (default **250 USDC**) to the router as a **pull balance** (v2.5), so a blocklisted router or
     desk can't revert the Safe's approval (I-11).
  
  "Open" means **not resolved and `now < appliedAt + lapse`**. A lapsed application never counts toward "exactly one".
  
  With more than one application open, it reverts `Contested` ("nobody wins").
- **R-CTO-5 MUST.** `reject(token, appId)`, `rejectAll(token)` (Safe-only), `expire(appId)` (permissionless after
  `lapse`) and `cancelAll(token)` (registry, on recovery, reassign or migrate) **never push funds**. Each one credits
  ~~a full refund~~ a refund to a pull balance (`withdrawRefund()`), so a blocklisted applicant can never make a rejection,
  recovery or reassignment revert. **v2.32 (`R3`; M 2026-10-18; AF-102):** the refund is **the deposit, plus the fee
  unless the application was rejected**: on `reject` and `rejectAll` the fee is credited to the router
  (`routerFeesOwed`, paid by `withdrawRouterFees`), as on `approve`; `expire` and `cancelAll` refund both.
- **R-CTO-6 MUST.** **No early withdrawal** by the applicant.
- **R-CTO-6b MUST (v2.5). Events:** `Applied`, `Approved(token, appId, applicant, burned, returned, fee)`,
  `Rejected(token, appId)`, `Expired(appId)`, `RefundCredited(applicant, asset, amount)`, `RefundWithdrawn(applicant,
  asset, amount)` (**v2.13, Q-P2B-2:** refunds are in two assets; `withdrawRefund()` pays every asset owed,
  `withdrawRefundToken(asset)` pays one), and the registry's `CtoApplied(token, oldPayeesHash, newPayout)`.
- **R-CTO-7 MUST.** The following stay **off-chain**, in the monitor and Safe policy:
  - the 3-day **payee**-inactivity check for **buys** (v2.3: the launcher's **buys** count only if it is a payee; its **claims** count on-chain, v2.6 R-CR-1b). **A buy
    counts** when one transaction both swaps on the launch's pool **and** delivers the launch token to **any current
    payee** (an ERC-20 `Transfer` to that address). On-chain activity (R-CR-7) is enforced by `approve` itself.
    - This works for every wallet type: EOA, Safe, ERC-4337 smart account, relayed or gasless.
    - `tx.origin` is not used.
    - Not counted: plain transfers with no swap in the same tx, and buys delivered elsewhere and forwarded later.
    - Known side effect: a third party can buy *to* the creator's address to make it look active. That costs them the
      purchase, and the daily Safe review can discount it.
    - For identity launches: the identity's claims;
  - the 3-day notice;
  - the tweet review;
  - daily review cadence.
- **R-CTO-8 MUST.** UI copy discloses that deposits earn no dividends, are refunded on rejection or expiry, and that 5%
  is burned on approval.

### 6.12 `ArgusV6FeeRouter` (80/20)
- **R-FR-1 MUST.** It receives:
  - 6909 claims (hook surcharge and reclassified amounts; escrow treasury lanes);
  - ERC-20 (CTO fees; **forwarded funds from the Portal 1–7 treasury EOA and the Portal 8 treasury Safe**; anything
    else);
  - native USDC. **On Arc, native USDC and the `0x3600` ERC-20 are one balance.** The router accounts for USDC **only
    through `0x3600`**: `distribute(native)` is a no-op alias (R-FR-2's "and native" means native value arriving is
    counted through the `0x3600` balance, not distributed separately). Sub-1e12 native dust is swept by a separate
    `sweepNativeDust()` into the same split.
- **R-FR-2 MUST.**
  - `redeem(quote)`: permissionless; burns the held 6909 into ERC-20.
  - `distribute(token)`: permissionless; splits the **whole unallocated balance of any ERC-20** (and native) by
    `buybackBps` (default **8,000**; public copy says "currently 80%", since the Safe can change it) into two per-leg
    owed ledgers.
  - `withdraw(leg, token)`: permissionless; pays that leg's wallet. The legs are independent, so a blocked wallet
    stalls only itself.
- **R-FR-3 MUST.** Safe-only and instant: `setWallets(buyback, team)` and `setBuybackBps(x)` (proposed bound 0–10,000;
  engineering may narrow it). The ratio applies at `distribute` time.
  - **v2.29 (§0.21 item 7):** `setWallets` also redirects balances **already owed** to a leg (its per-leg ledger is
    paid to the leg's current wallet at `withdraw`), not only future distributions.
  - **v2.29 (Tooling D1 DEPLOY-5..8):** the deploy tooling refuses the Portal 8 treasury Safe
    `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` as the team or buyback wallet. The treasury add-on check is **OPEN**
    (pending Potato).
  - Initial buyback wallet: the **existing ARGUS dev wallet**.
  - Initial team wallet: a **new team treasury**.
  - ⚠️ The dev wallet is the hot deployer EOA — accepted by M, changeable by the Safe.
- **R-FR-4 MUST.** Events for every redeem, distribute, withdraw and config change. `pending(leg, token)` view.

### 6.13 `ArgusV6VestingVault` (v2.30; was `ArgusV6LockVault`)
**v2.30 (§0.22): rewritten.** The lock lane is removed (§0.21 item 10), so no lane deposits into a vault. The vault is
the in-house **`ArgusV6VestingVault`** (G1: this line builds it; Redbullish out): one immutable singleton that holds any
ERC-20 under per-lock vesting schedules, used by the Portal for the optional, partial dev lock of the opening buy (§5
step 12) and by anyone for any later lock under the same rules (owner decisions 2 and 4, M, 2026-10-10). Design:
`VAULT_AND_LANE_REMOVAL_DESIGN.md` §C, with the owner's rulings E1–E20 as recorded in §0.22. Code:
`src/ArgusV6VestingVault.sol`, `src/interfaces/IArgusV6VestingVault.sol` (V1, `6d553f4`; tests strengthened in V4,
`e742707`); the Portal side in `src/ArgusV6Portal.sol` and `src/libraries/ArgusV6LaunchMath.sol` (V2, `81ff841`).
Runtime 5,460 bytes (contracts-only build; `SESSION_LOG.md` (x), re-measured unchanged in this window).

- **R-LV-1 (removed in v2.30).** The lock vault "built to Redbullish's interface" and its six interface questions
  (LV-q1…q6) are gone with the lock lane (§0.21 item 10) and G1. The dev-supply lock and the vault are specified by
  R-VV-1…R-VV-13 below. The v2.29 text is kept, struck, at the end of this section.
- **R-VV-1 MUST. One immutable singleton; the Safe sweeps the surplus and nothing else.** No owner, admin, proxy,
  initializer, `delegatecall`, `selfdestruct` or `receive()`. The only privileged address is `sweeper`, an immutable
  constructor argument (zero refused: `ZeroAddress`): the Portal 9 Safe, `addresses.safe`, by construction in stage A
  (§10 step 3 item 4; E15). It is not rotatable (the Safe rotates its signers behind a stable address). Its only power
  is `sweep` (R-VV-7). The vault takes no Portal address and trusts no caller: the Portal is one depositor among any
  (decision 4).
- **R-VV-2 MUST. `lock(token, amount, beneficiary, firstUnlockAfter, interval, count) → id`.** Permissionless.
  - Refuses a zero token (`ZeroAddress`) and a schedule outside R-VV-3 **before** pulling anything.
  - Pulls `amount` with `safeTransferFrom` (approve first) and credits the **measured** balance delta, never the
    argument: `NothingReceived` on 0, `AmountBelowCount(received, count)` below `count` (each tranche ≥ 1 unit),
    `AmountTooLarge` above `type(uint128).max` (exactly 2^128 − 1 is accepted). Fee-on-transfer tokens are credited
    what arrived.
  - **Beneficiary (decision 3; E3):** zero means `msg.sender`; the vault itself is refused (`BeneficiaryIsVault`);
    any other address is written once and **never changes**: no setter, no transfer, no admin path. A later, separate
    lock may name anyone.
  - **Relative schedule (E11):** `firstUnlockAfter` counts from `block.timestamp`; the record and `Locked` carry the
    absolute `firstUnlock`. Type (a), all at once: `count = 1`, `interval = 0`. Type (b), equal tranches: `count`
    2…260 every `interval` from `firstUnlock` (a cliff is a later first tranche).
  - **Every call creates a new id** (ids 1…`lockCount`; id 0 never exists). No top-up (E5), no extend (E6): a lock's
    amount and schedule are fixed. The depositor is recorded in the event only and has no power over the lock.
- **R-VV-3 MUST. The limits (E8; constants, one set of rules for every user).** `MIN_FIRST_UNLOCK` 1 day; the last
  tranche (`firstUnlockAfter + (count − 1) × interval`) between `MIN_END` 7 days and `MAX_END` 1,825 days; type (b)
  `interval` between `MIN_INTERVAL` 1 day and `MAX_INTERVAL` 365 days; `count` 1…`MAX_COUNT` 260; `count == 1` ⇔
  `interval == 0`; amount ≥ count (R-VV-2). Errors `CountOutOfRange`, `IntervalOutOfRange`, `FirstUnlockTooSoon`,
  `EndTooSoon`, `EndTooFar` (an absurd `firstUnlockAfter` is refused before the end is formed, so it cannot overflow).
  `checkSchedule(firstUnlockAfter, interval, count)` is `pure` and applies exactly these rules; `lock` calls it, and
  the site calls it before signing. The Portal adds no limit of its own (E9: the vault alone judges the schedule).
- **R-VV-4 MUST. Vesting math (O(1) whatever `count` is).** `vested(t) = 0` before `firstUnlock`; else
  `n = (count == 1) ? 1 : 1 + (t − firstUnlock) / interval`; `vested = amount` when `n ≥ count`, otherwise
  `floor(amount × n / count)`. It is monotone, `released` never exceeds `vested`, and the last tranche pays the exact
  remainder (all rounding dust), so the releases of a lock sum to exactly `amount`.
- **R-VV-5 MUST. `release(id)`.** Permissionless (E7); pays everything vested and unpaid on `id` to **its**
  beneficiary, never the caller; the caller chooses only when. `NothingToRelease(id)` when that is 0 (an unknown id
  included). Checks-effects-interactions: `released` and `lockedTotal` are written before the transfer; after it the
  vault re-reads its balance and reverts `BalanceBelowLocked(balance, lockedTotal)` if the balance fell below the new
  `lockedTotal` (a token that debits the sender extra cannot pull other locks under water). A token that blocklists
  the beneficiary makes the release revert until it no longer does (§15).
- **R-VV-6 MUST. `releaseMany(ids)`.** Permissionless batch of `release`; an id with nothing to release, an unknown id
  and an id already paid in the same batch are **skipped**, not reverted. A batch that pays nothing transfers nothing
  and emits nothing.
  *Note (audit round 2 R2-C-1, accepted in the contract: M, 2026-10-13, decision 3; DR-C-91).* A lock whose token
  reverts on transfer out is **not** skipped: it reverts the whole batch. Anyone may lock any token for any beneficiary
  (R-VV-2; DR-C-78), so a stranger can plant such a lock in `locksOf(b)`, and `releaseMany(locksOf(b))` then reverts for
  `b`; `release(id)` per lock still pays, and no locked wei is at risk. Consumers (site, keeper) therefore release lock
  by lock, or batch only locks they recognise, and show as a dev lock only the launch transaction's `Locked` whose
  depositor is the Portal (E13), never every entry of `locksOf(creator)`.
- **R-VV-7 MUST. `sweep(token, to, amount)`, the sweeper only.** `NotSweeper(caller)` for anyone else; zero token or
  `to` refused, zero amount refused. Only the surplus above `lockedTotal[token]`: above `sweepable(token)` it is
  **refused** (`ExceedsSweepable(requested, available)`), not clamped. After the transfer it re-reads the balance and
  reverts `BalanceBelowLocked` below `lockedTotal`. A sweep never changes `lockedTotal` and cannot release, shorten,
  redirect or reduce a lock. Event `SurplusSwept`.
- **R-VV-8 MUST. Reentrancy.** `lock`, `release`, `releaseMany` and `sweep` are `nonReentrant`
  (OpenZeppelin `ReentrancyGuardTransient`); a token hook that re-enters any of them reverts
  `ReentrancyGuardReentrantCall`. Load-bearing in `lock`: a nested deposit would otherwise be credited twice.
- **R-VV-9 MUST. Views.** `getLock(id)` (the record; zeros for an unknown id), `releasable(id)` and `vestedAt(id, t)`
  (0 for an unknown id, never a revert), `lockedTotal(token)` (Σ (amount − released) of that token's locks, per
  token), `locksOf(beneficiary, offset, limit) → (ids, records, total)` (paginated, so spam locks naming a victim only
  lengthen that list), `lockCountOf(beneficiary)`, `lockCount()`, `sweepable(token)` (balance − `lockedTotal`,
  saturating at 0), `exclusionStatus(token) → (excluded, known)` (advisory: whether the token excludes this vault from
  dividends; an address with no code answers `(false, false)`), `sweeper()`, and the six limits (R-VV-3). No on-chain
  per-token lock list (E13): a launch's dev lock is found from its transaction's `Locked` event.
- **R-VV-10 MUST. Events.** `Locked(uint256 indexed id, address indexed token, address indexed beneficiary, address
  depositor, uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count)` (topic0 `0x0f3475a9…4b043`);
  `Released(uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount, uint256
  releasedTotal)` (`0xb1b9258b…37d01`); `SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256
  lockedTotal)` (`0x94c7777c…09fd`). Each topic0 differs from Portal 8's `ArgusV5LockVault.Locked(address,address,
  uint256,uint256)` and from the removed executor `Locked(address,uint256,uint256,address)`, so an indexer keyed on
  topic0 cannot mix a vesting lock with a permanent sink. (Topic0s: `cast keccak` of the signatures, this window.)
- **R-VV-11 MUST. Invariants V-1…V-4 (§9.1)** hold under any sequence of locks with valid fuzzed schedules, single and
  batched releases from arbitrary callers, surplus donations, sweeps by the Safe and time warps
  (`test/vault/ArgusV6VestingVaultInvariant.t.sol`, fail-on-revert).
- **R-VV-12 MUST. Portal 9 tokens in the vault (E2).** The vault takes the tenth wiring slot
  (`PortalWiring.vestingVault`, slot 7; E18), so every launch excludes it from dividends at §5 step 6, the token binds
  it as `vault` at step 7, and `isReserved` reserves it (R-POR-8): locked tokens earn no dividends and leave
  `eligibleSupply`, which raises every other holder's share. `lock`, `release` and `sweep` are plain ERC-20 transfers,
  untaxed (the hook taxes pool swaps only). Released tokens are an inflow from an excluded address: they earn from the
  next transaction (IA-F2; §15). Proven on the full line by the VV invariants (§9.1).
- **R-VV-13 MUST. The launch-time dev lock (the Portal's use of the vault; §5 steps 3 and 12).** `LaunchParams.devLock
  = DevLock {uint16 lockBps; uint32 firstUnlockAfter; uint32 interval; uint16 count}`; `count == 0` = no lock, and then
  every field is 0 (`BadDevLock` otherwise); with a lock `lockBps` is in [1, 10,000] (`BadDevLock`) and an opening buy
  is required (`DevLockWithoutBuy`). **Partial lock (E10 overridden):** `locked = floor(out × lockBps / 10,000)` of the
  opening buy's full output goes into the vault for `openingBuyRecipient` (the beneficiary; E3) through
  `ArgusV6LaunchMath.devLock` (DELEGATECALL: the approval of exactly `locked`, the deposit and the transfer are the
  Portal's), and `out − locked` goes to the recipient liquid. The bond and `minTokensOut` checks run on the full
  output first. **`OpeningBuy` is unchanged (E12 amended):** recipient = `openingBuyRecipient`, `tokensOut` = the full
  output; the vault's `Locked` names the beneficiary, the Portal as depositor and the locked amount. Any vault refusal
  reverts the whole launch; nothing is stranded and the Portal's allowance ends at 0. `devLock` is signed through
  `launchDigest` (R-POR-13) and is not in `termsHash` (R-POR-4). Gas (p1d unit, `SESSION_LOG.md` (x)): no lock
  11,484,457 typical / 12,935,879 worst; worst with a 100% lock 13,144,669, 50% 13,124,891; permit worst 100%
  13,277,446, 50% 12,851,259; Arc fork worst 100% (Permit2 batch) 13,098,528; all ≤ 15,000,000.

**Struck: the v2.29 text of this section, kept for history (not current).**

> **Lane part done (2026-10-10, §0.21 item 10):** the lock lane is removed, so the executor-side items below (q1's
> deposit call from the executor, `LOCK_VAULT_GAS`, `lockPending`, `retryLock`, q6's executor `Locked` event) no longer
> exist. **The vault part stays PENDING:** this section is rewritten with the vesting vault.
> **PENDING REDESIGN (owner, 2026-10-10):** the **lock lane is being removed from Portal 9** (buyback-and-lock is dropped; the burn, liquidity (LP) and holder / creator distributions stay), and the lock vault is re-scoped to an **optional dev-supply lock at launch** (a per-launch schedule within limits; the beneficiary fixed forever per lock). A design doc follows on another branch. The text below is not yet rewritten and is **not current** where it describes the lock lane or the lock vault (§0.21 item 9).
>
> - **OPEN (owner), v2.29 (§0.21):** the lock vault is being redesigned as an **in-house vesting vault**; its schedule
>   and redirect rules are pending. R-LV-1 below is v2.28's text, unchanged, and is not to be read as current on who
>   builds the vault or on its interior.
> - ~~R-LV-1 MUST (v2.8, DEC-4, M 2026-10-02). Real lock, built to Redbullish's vault interface.~~ Portal 9 does **not**
>   ship the Portal 8 permanent sink. The lock lane deposits into a lock vault, owned and specified by **Redbullish**,
>   that supports unlock and vesting. **Portal 9 is not complete until the vault is:** its interface must be frozen before
>   **P4 exit** (the lane executor's lock path; P1–P3 do not wait for it), the vault must be in Portal 9's P6 audit scope,
>   and Portal 9 cannot deploy (§10) until the vault is deployed and verified.
>   - **Who builds it (v2.9, M):** Redbullish is expected to design and build the vault. If he does not, this line builds
>     it later, to the same interface, as its own phase before P6.
>   - **What Portal 9 needs from the interface** (Redbullish answers; until then Portal 9 codes against a placeholder
>     `IArgusLockVault` and a mock):
>     1. **Deposit call:** how the lane executor hands tokens over (transfer then `notify(token, amount)`, or approve and
>        `deposit(token, amount, …)` with the vault pulling). It must never revert a crank for reasons outside the
>        executor's control, or the BUY group needs a fallback (the burn share still executes).
>     2. **Per-launch terms:** whether the schedule (cliff, linear, both) is set by the creator at launch. If yes, the
>        Portal passes it at launch, it goes into `termsHash` (R-POR-4), and its bounds are checked at launch.
>     3. **Recipient:** who receives unlocked tokens (creator payout, holders, an address named at launch), and what a
>        recovery, payout change, CTO or identity reassign does to it.
>     4. **Dividends:** the vault address is excluded from dividends at launch (§5 step 6, frozen). If locked or vested
>        tokens should earn dividends, the exclusion rule changes, and that must be settled before freeze.
>     5. **Address:** the vault is a singleton whose address every launch binds at launch, so it must be deployed (and
>        non-upgradeable, or upgradeable only under rules M approves) before Portal 9's first launch.
>     6. **Events:** the executor emits `Locked(token, quoteSpent, tokensLocked, vault)` (R-EX-5); the vault emits its own
>        deposit and release events.
>   - Any sweeper or admin power on the vault is listed in §7 once Redbullish specifies it.
>   - **v2.13 (P4a Q-5, Q-7), until the interface lands:** the executor approves and calls `deposit` under a gas cap
>     (`LOCK_VAULT_GAS`, placeholder 300,000) and resets the approval. If the vault fails, the burn share still executes
>     and the lock share waits as `lockPending` (`LockDeferred`); anyone may call `retryLock(token)` to offer it again,
>     and the next executed BUY crank offers it too. A caller that starves the vault call on purpose reverts. The vault
>     is an executor constructor immutable: **one vault for Portal 9's life**; replacing it means a new executor and
>     a new Portal.

### 6.14 `ArgusV6LaneExecutor` — permissionless lane cranks (v2.0)
~~PENDING REDESIGN (owner, 2026-10-10): the lock lane is being removed from Portal 9 (buyback-and-lock is dropped; the burn, liquidity (LP) and holder / creator distributions stay), and the lock vault is re-scoped to an optional dev-supply lock at launch (a per-launch schedule within limits; the beneficiary fixed forever per lock). A design doc follows on another branch. The text below is not yet rewritten and is not current where it describes the lock lane or the lock vault (§0.21 item 9). In this section that concerns the BUY group's lock share, `lockPending` / `retryLock`, `LOCK_VAULT_GAS` and the `Locked` event.~~
**Lane removal (M, 2026-10-10; §0.21 item 10):** the lock lane is removed. The BUY group is the burn lane alone: every
token it buys goes straight to `0x…dEaD`. `lockPending`, `retryLock`, `LOCK_VAULT_GAS`, `InsufficientGasForVault`,
`Locked`, `LockDeferred` and the `lockVault` immutable are gone; slot 2 is 160 bits. The old text is struck below.

v2.0 rewrites this section after the 2026-10-01 re-check (`ARGUS_PORTAL9_CRANK_RECHECK_AND_OPEN_ITEMS_2026-10-01.md`).
**v2.17: every parameter here is DECIDED** (P4 reproduced the fork results on the real contracts in R10–R10c; §13: E1a–E1j, DEC-1). It was PROVISIONAL from v2.2 to v2.16. **v2.5:** the audit built these rules as a
test contract and ran 58 new fork tests at Arc block 23,045,000. It reproduced the one-block result (0 of 5,496 runs
profitable) and the ≈10-min floor (first profitable exit at 1,206–1,931 blocks). It found nine rule bugs, fixed below,
and showed the bucket alone does **not** stop JIT across blocks, so the liquidity gate is mandatory (R-HOOK-12). The
guard option is **DEC-1: C** (one-sided, decided by M 2026-10-02); the parameter values were confirmed by P4 (v2.15).
It replaces the v1.5–v1.9 rules. Results come from that document and its scripts, and (v2.5) from the 10-02 audit's
fork tests.

**Parameters.** Constants, immutable, defined once in the `ArgusV6Fees` library alongside the fee bounds. The hook
imports `MAX_STEP`; the executor imports the rest:

| Name | Value | Notes |
|---|---|---|
| `MAX_STEP` | 10 ticks per block | Lives in the hook (R-HOOK-8) |
| `MAX_MOVE` | 100 ticks | Must be ≤ the smallest `CAP`, i.e. 100.5 at the 1%/1% minimum. CI asserts this |
| `K` | `MAX_MOVE / MAX_STEP` = 10 blocks | |
| `MIN_FILL_BPS` | 5,000 | |
| `BUCKET_WINDOW` | 1,200 blocks | ≈10 min at today's ~0.508 s blocks. **Blocks (DEC-3, decided by M 2026-10-02)**; block-time risk in §15 |

The two per-launch values come from the launch's immutable taxes:

- `θ = ln(1 / ((1 − buyTax)(1 − sellTax))) / ln(1.0001)` ticks, rounded **down**: 201 at 1%/1%, 404 at 2%/2%, 2,107 at 10%/10%;
- `CAP = θ / 2`. (Defence-in-depth option, not adopted: size `CAP` from the buy tax alone, since an LP exit pays no
  sell tax. That would halve `MAX_MOVE`. The liquidity gate covers this case instead.)

- **R-EX-0 MUST. One executor contract** (E1g, adopted).
  - `ArgusV6LaneExecutor` is a singleton. It replaces the Burn / Liquidity / Lock executors (Portal 8's; Portal 9 has no lock lane).
  - It runs two crank **groups** per launch:
    - **BUY:** the burn lane: **one** swap, and every token out goes to `0x000000000000000000000000000000000000dEaD` (lane removal, 2026-10-10). ~~the burn and lock lanes in **one** swap. The tokens out are split pro rata to the quote each lane put in: the burn share goes to `0x000000000000000000000000000000000000dEaD`, the lock share to the lock vault through `IArgusLockVault` (R-LV-1).~~
    - **LIQUIDITY:** swaps a share of its budget and adds liquidity through the locker (R-EX-4). The swap share is
      `1 − the position's quote share at the price the swap is planned to reach` (**v2.13, P4a Q-4:** post-swap, at most
      the bound; v2.5 used the current price).
  - Entry points: `crankBuy(token)`, `crankLiquidity(token)` and `crank(token)` (both groups).
  - **Fairness between groups (v2.5).** Each group may use at most its share of the current bucket level:
    `allowance(group) = bucketLevel × budget(group) / (budget(BUY) + budget(LIQ))`. A group whose budget is below
    `minCrankRaw` counts as 0, so the other group gets the whole level. Without this, calling `crankBuy` first every
    time starves the liquidity group: on the fork, 11 BUY cranks and 0 LIQUIDITY cranks in 6,000 blocks.
    **v2.13 (P4a Q-2):** in `crank(token)` both allowances are taken from the level at the call's start (BUY's charge
    ≤ its allowance, so the sum stays ≤ the level).
    **v2.14 (P4b F-1, Q-B2) — supersedes the shared level here and in the bucket text below:** with a deep backlog the
    shared level let BUY drain it first, so LIQUIDITY never ran at 2%/2%, 10%/10% or 1%/10%. **Each group now has its own
    level:** `cap_g = CAP × share_g` (start-of-call budget shares, Q-B1; a group under `minCrankRaw` counts 0, so the other
    gets all of CAP); each level refills at `cap_g / BUCKET_WINDOW` per block and never exceeds `cap_g` (a level above a
    new, smaller `cap_g` is cut to it); a group's allowance is its own level and its charge comes off its own level;
    `fairQ` is the quote for `cap_g`. Σ `cap_g` = CAP, so the bound on total charges (I-12) is unchanged. Slot 2 holds
    `levelBuy uint32, levelLiq uint32, bucketBlock uint32, cap uint64`~~`, lockPending uint96`~~ (lane removal, 2026-10-10).
  - **No amount argument.** The executor always computes the size, so a caller can't burn the rate window with a 1-unit crank (Andrew #7).
  - Per-launch state lives here, in **two slots per launch** (A2 fix):
    - slot 1: `anchorSqrtUp uint160`, `anchorBlock uint32`, `lastCrank[BUY] uint32`, `lastCrank[LIQ] uint32`;
    - slot 2: ~~`bucketLevel uint64` (fixed point, 1e-6 tick), `bucketBlock uint32`, `cap uint64` (cached `CAP` in the
      same units, computed once from the hook's immutable taxes)~~ (v2.29: superseded by the v2.14 layout above,
      `levelBuy`, `levelLiq`, `bucketBlock`, `cap`~~, `lockPending`~~; `bucketState(token)` returns these four).
  - **Fallback if the size gate fails (F5):** separate BUY and LIQUIDITY contracts, with the anchor and bucket state
    moved into the escrow behind lane-executor-only setters. R-ESC-7 then authorises both. The builder decides at P1.
- **R-EX-1 MUST. Authenticate everything.**
  - `token.escrow() == escrow`, `token.hook() == key.hooks`, `keccak(key) == hook.poolId()` (EXEC-03).
  - **The own position comes from the Portal:** `positionId = portal.launches(token).positionId` (R-POR-9).
  - `PositionManager.ownerOf(positionId)` must equal the launch's locker (Andrew #10).
- **R-EX-2 MUST. Crank rules** (EXEC-01, EXEC-05).
  - **Buy direction (Andrew #2).**
    - Every tick and price comparison is made in the buy direction: `up(t) = quoteIsToken0 ? −t : t`, and
      `sqrtUp = quoteIsToken0 ? 2^192 / sqrtPriceX96 : sqrtPriceX96`.
    - `min_up(a, b)` is the one with the smaller `sqrtUp`.
    - `toPool(x)` converts back, rounding against the crank: up when quote = token0, down when quote = token1.
    - Price limits are converted back to the pool's orientation for `sqrtPriceLimitX96`.
    - Tested in both token orderings: on Portal 8, 1,270 of 1,616 launches had quote = currency0.
  - **Reference:** `eff = up(hook.effectiveRefTick())` (R-HOOK-8).
  - **Anchor, per launch per block, shared by both groups (v1.9).**
    - The first **executed** crank of a launch in a block stores `anchorSqrtUp = min_up(spotSqrt, sqrtAt(eff))` with `anchorBlock = b`.
    - `sqrtAt(eff)` uses the tick edge **lower in the buy direction**, so both orderings crank the same 100 ticks
      (v2.5: they were 99.999 and 99.248 before):
      - quote = token1: `getSqrtPriceAtTick(eff)`;
      - quote = token0: the pool tick is `T = −eff`, and the value is `2^192 / getSqrtPriceAtTick(T + 1)`.
    - It is ordinary storage, so cranks in separate txs in the same block share it.
  - **Price bound, as a price (Andrew #3).**
    - `bound = min_up(anchorSqrtUp, spotSqrt) × 1.0001^(MAX_MOVE/2)` in the buy direction, rounded against the crank.
    - The swap is exact-input with `sqrtPriceLimitX96 = toPool(bound)`.
    - **One-sided:** there is no lower guard. A dip never blocks a crank; the anchor and the bucket cap what a dip crank can do.
  - **Size, from the own position only, never pool `liquidity()`:**
    - `full = min(group budget, quote that moves spot by MAX_MOVE)`. **There is no 1% depth cap** (Andrew #1: it never bound).
    - `est = quote that moves spot to bound`.
    - `bucketQ = Y_ref × (1.0001^(allowance/2) − 1)`, rounded down (allowance per group, above).
      - `Y_ref` is the own-position virtual quote depth (current own `L`) at `min_up(anchorSqrtUp, spotSqrtUp at crank start)`.
      - Using the lower of the two means an attacker who sells **below** the anchor between cranks is charged at the
        thinner depth (B5 fix).
    - `size = min(full, est, bucketQ)`.
  - **No-ops.** A no-op never reverts and changes no state. It emits `CrankSkipped(token, group, reason)`. Checks run in
    this order:
    1. `DUST`: **group budget** < `minCrankRaw` (snapshotted at launch, R-QR-1). The floor applies to the budget only,
       never the computed size (v2.5). On the fork, 150 of 152 floor skips were liquidity cranks whose swap share was
       under $1. A budget under $1 on a launch that stops trading stays unspent (accepted, §15);
    2. `RATE`: `b − lastCrank[group] < K`;
    3. `ROOM`: `bound ≤ spot`, or `min(full, est) < MIN_FILL_BPS × full`;
    4. `BUCKET`: `bucketQ < MIN_FILL_BPS × min(full, fairQ)` (**v2.13, P4a Q-1**). `fairQ` is the quote for
       `CAP × share(group)` ticks at `Y_ref` (same interpolation as `bucketQ`), and `share(group)` is the allowance's
       budget share. With `full` alone, a group under ~50% of the budgets could never pass at small `CAP` (1%/1%: 0
       LIQUIDITY cranks in 3,600 blocks at the default allocation). A sole group (share 1) is unchanged. DECIDED (v2.15).
    
    A crank either runs at ≥ 50% of its full size (`ROOM`) and of its fair share (`BUCKET`), or not at all. It can never shrink to dust.
  - **Buyback bucket (E1i, required; the fix for the ratchet and JIT).** ~~One bucket per launch, shared by both groups.~~
    **v2.29 (§0.21 item 7; superseded since v2.14, P4b F-1):** one level **per group** (`cap_g = CAP × share_g`,
    Σ `cap_g` = CAP), as in R-EX-0's v2.14 note; read "the bucket" and `CAP` below per group.
    - ~~It starts full at `CAP` and refills linearly at `CAP` per `BUCKET_WINDOW` blocks, never above `CAP`.~~ (v2.29:
      each level starts full at `cap_g` and refills at `cap_g` per `BUCKET_WINDOW` blocks, never above `cap_g`.)
    - **Units and rounding (B1).** `bucketLevel` is fixed point at 1e-6 tick.
      - Refill = `CAP · (b − bucketBlock) / BUCKET_WINDOW`, rounded down, capped at `CAP`. `bucketBlock` is set to `b`
        whenever the level is updated.
      - **Charge and allowance are exact inverses, both measured from tick 0** (v2.5 fix: the v2.4 formula was not an
        inverse, and 40 of 40 bucket-sized cranks reverted on the fork):
        - `charge = tickOf((Y_ref + q) / Y_ref)` = `getTickAtSqrtPrice(2^96 × (Y_ref + q) / Y_ref)`, with the fractional
          part interpolated and **rounded up**;
        - `bucketQ = Y_ref × (getSqrtPriceAtTick(allowance) / 2^96 − 1)`, interpolated and rounded **down**.
      - `charge ≤ allowance(group) ≤ bucketLevel` then holds by construction. The check is made on `bucketQ` before
        the swap and skips (`BUCKET`), **never reverts**, so "a no-op never reverts" stays true.
    - Each executed crank is charged `2·ln(1 + q / Y_ref) / ln(1.0001)` ticks, rounded up.
      - `q` is the quote **actually swapped**. For the liquidity group, that excludes the quote added as LP.
      - Charging cranks separately is conservative: ln(1+a) + ln(1+b) ≥ ln(1+a+b).
    - **It meters quote, not realised price movement**, so liquidity placed to absorb a crank (JIT) can't hide spend from it.
  - **Rate:** one **executed** crank per group per launch per `K` blocks. Only an executed crank sets `lastCrank`.
  - **Unspent quote** (the swap stopped at `bound`) is returned in the same tx via the escrow's lane-executor-only
    `refundBudget(lane, amount)`, pro rata to the lanes drawn. It **decrements `drawn[lane]`**; it is never sent back as
    a plain balance, which R-ESC-1 would re-split as income (B8). Invariant: lane budget after = before − quote actually
    swapped.
  - **Safety statement.** This replaces the v1.x "each crank stays below break-even" line (Andrew #9).
    - **One block:** for any sequence of trades, lanes or txs, the metered crank spend is ≤ `CAP` = θ/2. An attacker exposed to it can't recover the θ round-trip tax.
    - **Over h blocks:** metered spend ≤ θ/2 + (θ/2)·h/1,200. So no hold shorter than about 1,200 blocks (≈10 min) can be profitable.
    - **Fork results (audit, v2.5):**
      - one block: 0 of 5,496 runs profitable at 1%/1%, 2%/2%, 1%/10% and 10%/1%;
      - first profitable multi-block exit: 1,206–1,931 blocks (1%/1%), 1,281 (1%/10%), with the gate on;
      - pump and hold at a 16.11% budget: nothing within 1,200 blocks; +5.57 USDC by 3,000; +296.10 after 14,614 blocks
        (2 h). **The bucket delays the attack, it doesn't shrink it**;
      - without the bucket, a dip position is in profit after 20 blocks.
    - **Without the liquidity gate, JIT is profitable over several blocks** (+859.74 USDC within 30 blocks at 1%/10% on
      a 3.76M pool), so the gate is a deployment condition (R-HOOK-12).
  - **Liveness (fork replay of the full v2 rules on Portal 8's 1,038 cranks):**
    - **21.9% skipped**: 14.6% under the $1 floor (fixed by the budget-only floor rule), 7.1% no room, 0.1% rate, 0
      bucket. Expected after the floor fix: ≈7.8%. Re-measure at P4;
    - the bucket slows 1 of 179 launches, longest wait **43.1 min**; at a $1 keeper cadence, 2 of 179, longest
      19.2 min.
  - **Tests (port Andrew's `PrdCrank.t.sol`; include his +0.63-tick rounding and both token orderings):**
    - the EXEC-01 cross-block PoC fails;
    - **ratchet:** the attacker sells back to the anchor (and, separately, **below** it) after each crank, BUY + LIQUIDITY in one tx and across txs, from dips of 0–8,000 ticks. A loss at 1%/1% and 2%/2%;
    - **JIT:** an outside add is refused (R-HOOK-12). With the gate disabled, the fork shows JIT profit over several
      blocks: that test documents why the gate is required;
    - group fairness: forced `crankBuy`-first ordering still leaves LIQUIDITY its allowance;
    - the lane executor's partial fills don't trip `PartialFill` (R-HOOK-11);
    - **pump and hold:** no profit before 1,200 blocks at B/Y 1–30% and `MAX_STEP` 10;
    - buy → crank → third-party sell → crank → sell is a loss;
    - bucket math: refill (fractional, never truncated to 0 at K = 10), cap, charge rounding up, `Y_ref` from the own position at `min_up(anchor, spot)`; the `refTick` write order (R-HOOK-8);
    - the taper and bucket never execute below `MIN_FILL_BPS × full` (v2.29: the bucket check is against `MIN_FILL_BPS × min(full, fairQ)`, R-EX-2 `BUCKET`; I-12);
    - dust floor;
    - a skip leaves `lastCrank` and the bucket unchanged;
    - no-amount entry points;
    - dip cranks execute;
    - a quiet pool cranks at the move-fit after 1 h;
    - position-owner check;
    - **replay** Portal 8 histories with the final rules and the chosen guard option (DEC-1: C): report skips by reason
      and the bucket's delays. A ceiling on skipped cranks is set before spec freeze; **v2.14 (P4b Q-B3), the ceiling:** all
      skips ≤ 12% of replayed cranks; DUST + RATE + BUCKET ≤ 1%; launches the bucket ever slows ≤ 5% of launches with lane
      income; no cap on a wait's length (the keeper alert, §8.4). Measured in R10: 8.1% / 0.3% / 1 of 58. **v2.15 (P4c Q-C3):**
      the third line counts launches with a bucket wait **longer than 10 minutes** (≤ 5%); every slowed launch is still
      reported. Measured under per-group levels (R10b): 8.1% / 0.3% / 1.7% to the old pin, 9.6% / 0.1% / 2.3% to block
      23,926,200;
    - (dropped since v1.5: "a griefer moving the price 1 tick before each crank only delays that one crank". Restore it.)
      **v2.15 (P4c Q-C1), as measured:** a 1-tick griefer delays at most that one crank, except that near `minCrankRaw` the
      order of cranks can cut the other group's level to its (then zero) `cap_g` (measured once: 6 of 65 cranks over 1,200
      blocks at 10%/10%; 0 at the other taxes; a 2-tick griefer, a sell or income alone lose nothing). Liveness only; never
      funds or the I-12 bound. The R10 test stays as the tracker (expected-fail with the measured numbers);
    - **v2.15 (P4c Q-C2), the attack acceptance line:** with the liquidity gate on, no attack's first profitable exit comes
      before `BUCKET_WINDOW` (1,200 blocks). Measured under per-group levels: 1,270 blocks or later everywhere;
- **R-EX-3 MUST.** Draw from the escrow **before** opening the executor's own unlock (R-ESC-2). BUY only. Never sell.
- **R-EX-4 MUST.** The liquidity group:
  - sizes against the locker's stored range (EXEC-02);
  - applies `full`, `est` and `bucketQ` to its **swap share** only (R-EX-0: 1 − the position's quote share); the
    `minCrankRaw` floor is on the group budget (R-EX-2 `DUST`);
  - adds through the locker with `increaseLiquidity` on the **same** `positionId`, never a new position.
  - **v2.13 (P4a Q-4):** tokens the swap buys but the add cannot pair stay in the executor (excluded from dividends,
    never sold or burned) and are offered to the next add of the same launch; unpaired quote is refunded to the lanes.
    Target (R10): ≥ 90% of bought tokens paired at the opening price on the fork. **Met: 99.85% on the real Portal, both orderings (R10c).**
- **R-EX-5 MUST (v2.5: indexer-complete).**
  - `Cranked(token, group, refTick, anchorTickUp, bucketCharge, bucketLevel)`, plus one event per lane outcome:
    - `Burned(token, quoteSpent, tokensBurned)`;
    - ~~`Locked(token, quoteSpent, tokensLocked, vault)`. **A lock is reported as a lock, never as a burn** (M); its
      terms follow DEC-4;~~ (removed with the lock lane, 2026-10-10; `LockDeferred` too)
    - `LiquidityAdded(token, quoteSwapped, tokensBought, quoteAdded, tokensAdded, liquidity)` reports principal actually added (IA3-002).
    - The locker emits `CreditReturned(positionId, amount0, amount1)` separately when the add resolves a credit (IA-R1).
  - `CrankSkipped(token, group, reason)`.
  - `anchorTickUp` = the buy-direction tick of `anchorSqrtUp`, rounded down. `refTick` is the hook's
    `effectiveRefTick()`, in **pool orientation** (v2.13, P4a Q-6).
  - These feed the site's Buybacks tab and the indexers (v2 review C14 / v2.2 audit H2).


---
## 7. Admin powers (the complete list)
Portal 9 roles belong to a **new Safe** with no modules (or a module guard), without the hot deployer EOA as an owner,
and with a stated threshold (e.g. 2-of-3 or 3-of-5). The **pauser** is a separate key that can only pause launches.

| Power | Contract | Holder | Delay | Reaches existing launches? |
|---|---|---|---|---|
| Pause new launches | LineControl | Safe or pauser | instant | No |
| Unpause | LineControl | Safe | instant (v2.29: the line is paused from construction, I9) | No |
| Set `treasuryBps` (0–7,000) | LineControl | Safe | instant | No (snapshotted) |
| Admit/size a quote, set its price pools (1–3), set `minCrankRaw`, revoke | QuoteRegistry | Safe | instant (DEC-8 decided: instant; clears the shared bond price) | Economics: no. **Price source: yes**, because it drives the live-USD bond for existing launches (R-MCAP-7) |
| Approve a price venue (factory + kind) or register a new pool reader | QuoteRegistry | Safe | instant, event | Yes, via pools set on it |
| Set the price-read gas cap (~~120,000~~ **150,000**–500,000; v2.11; floor v2.29, Delta D1 I5) | QuoteRegistry | Safe | instant, event | Yes: price reads for launches and the bond |
| Recover a closed epoch's leg address (v2.11) | CreatorRegistry | Safe | instant, event | That old leg's pull-claimable balance only |
| Approve a DEX factory (+ venue kind) for `markPool` | LineControl | Safe | instant, add-only | Yes: dividends classification |
| Correct an added DEX factory's venue kind, once per factory (`correctDexFactoryKind`; v2.29, Delta D1 I8d) | LineControl | Safe | instant, event | Yes: `markPool` through that factory (which reverted before the correction) |
| Set the launch fee (0–50 USDC) | LineControl | Safe | instant, event | No (new launches; in `termsHash`) |
| Set the pauser key | LineControl | Safe | instant, event | No |
| Set the Zap's whitelisted pools (**v2.32, AF-105:** standard Uniswap v3 and Aero Lite pools only, each confirmed against its factory: a whitelisted pool is paid whatever its callback asks, up to the call's slack, AF-103) | Zap | Safe | instant, event | No |
| Wire the BasketFactory into the QuoteRegistry (v2.16) | QuoteRegistry | Safe | one-shot, event | No (baskets are admitted only through the factory) |
| Wire the BasketFactory into the FeeRouter (v2.16) | FeeRouter | Safe | one-shot, event | No (only which tokens are unwrapped) |
| Set router wallets and ratio | FeeRouter | Safe | instant | Yes: all future distributions; **v2.29:** `setWallets` also redirects balances already owed to each leg (paid to the current wallet at `withdraw`) |
| Recover one payout wallet (`recoverLeg`) | CreatorRegistry | Safe | instant (verbal notice) | **Yes: that one wallet's share, incl. undrawn** |
| Approve a creator's own payout-change request | CreatorRegistry | Safe (the request itself only from the current payout wallet) | instant | Yes: that one wallet, with the owner's on-chain consent |
| Approve / reject a CTO | TakeoverDesk | Safe | instant (after `minAge`) | **Yes: that launch's stream (future)** |
| Reject every open application on a token (`rejectAll`; v2.29 listing, R-CTO-5) | TakeoverDesk | Safe | instant | No (refunds as pull balances) |
| Set CTO parameters | TakeoverDesk | Safe | instant | No (snapshotted per application) |
| Change the identity signer set or threshold, or pause signing | IdentityClaims | Safe | instant | Yes: claim flow |
| Add a provider | IdentityClaims | Safe | instant, add-only | No |
| Reassign an identity launch (never claimed) | IdentityClaims | Safe | instant (3-day verbal notice) | **Yes** |
| Migrate an identity (platform, app, id) | IdentityClaims | Safe | instant | **Yes** |
| Remap a migrated identity's tokens (`migrateTokens(oldKey, tokens[])`; v2.29 listing, R-ID-8) | IdentityClaims | Safe | instant | **Yes: the listed tokens' payee record and activity** |
| Emergency-sweep identity fees | IdentityClaims | Safe | instant (verbal warning) | **Yes: to any address** |
| Emergency-sweep a key IdentityClaims never saw on a token (`emergencySweepIdentity(token, key, to)`; v2.29 listing, R-ID-9) | IdentityClaims (through the escrow) | Safe | instant | **Yes: to any address** |
| Sweep a token's surplus above `lockedTotal` (`sweep(token, to, amount)`; v2.30, R-VV-7) | `ArgusV6VestingVault` | Safe: the immutable `sweeper`, set at construction; the vault's only privileged address | instant, event (`SurplusSwept`) | **No lock**: the sweeper cannot release, shorten, redirect or reduce any lock; it takes only tokens above `lockedTotal` (e.g. dividends pushed by a token that does not exclude the vault, stray transfers). ~~Lock vault powers (PENDING REDESIGN (owner, 2026-10-10): an optional dev-supply lock at launch, beneficiary fixed per lock; §0.21 item 9) / Lock vault (Redbullish) / TBD by Redbullish's interface (DEC-4) / TBD / TBD; listed here before freeze. OPEN (owner), v2.29: the vault is being redesigned in house (§0.21)~~ |
| Create a basket and admit it as a quote | BasketFactory, QuoteRegistry | Safe | instant | No (the composition is immutable once created) |

**No key can:**
- change a hook's taxes, surcharge schedule or bond milestone (`BOND_MCAP_USD`; the bond **level** follows the quote's
  price pools, R-MCAP-7), `MAX_STEP`, or the crank parameters and a launch's buyback bucket
  (all immutable);
- touch LP positions or locked tokens (v2.30: including every vesting-vault lock; no key releases, shortens, redirects or reduces one, R-VV-1, R-VV-7);
- move the treasury, burn, liquidity~~, lock~~ or dividend lanes;
- change exclusions (other than DEX-pool classification);
- upgrade anything.

## 8. Off-chain dependencies (required for launch; not contracts)
- **8.1 Site.**
  - Launch UI: taxes 1–10%, allocation, payout mode (wallet / split up to 10 with equal-default bps / identity),
    opening buy with slippage, snipe list (keyed on `tx.origin`, which also covers EIP-7702 accounts; HOOK-05 copy),
    terms-hash preview, launch fee, one-signature launch (R-POR-13).
  - Vanity toggle: default `3e3` suffix; custom prefix and/or suffix, **max 6 characters total, max 4 per side**,
    case-insensitive; grinder in the browser or on the server.
  - Refuse reserved payees.
  - **Refuse a launch on a migrated-away identity key (v2.17, R11c):** read `IArgusV6IdentityClaims.migratedTo(key)` and
    simulate (`eth_estimateGas`) every launch before asking for a signature. The Portal has no pre-check: such a
    launch reverts at §5 step 9 after ~10.3M gas. (v2.26: the clause "a relayer of `launchWithPermit` simulates
    before sending" is removed. There is no relayer in v1; see below and §0.18.)
  - Flag side pools and publish the canonical pool id.
  - Show "bonded" only while it is true.
  - Label unclaimed identity launches.
  - **KOTH badge (front end only):** computed by the site from pool price × quote USD price, at a threshold the team
    can change any time (e.g. a % of the $45k bond).
  - `cto.argus.world` for applications.
  - **No relayer in v1 (v2.26, M).** Argus operates no relayer, gas sponsor or submission service for any Portal 9
    transaction. The creator's own wallet sends every launch (`launch` or `launchWithPermit`), and every trade, claim
    and approval is sent by the user's own wallet. `launchWithPermit` stays callable by any address, as built
    (R-POR-13; the contracts are frozen after G-IA): the launch fingerprint is what makes a third-party submission
    safe, and the signer stays the creator of record (R-CR-1b). That is a property of the contract, not an Argus
    service. Earlier wording that reads as an Argus relayer is listed and superseded in §0.18.
  - **Gas figures are estimates, not guarantees (v2.26, M).** Every gas amount, gas price or fee the UI shows before
    a transaction is included is an estimate: from `eth_estimateGas`, an `eth_call` simulation, the wallet's fee
    quote, or a measured figure in this spec (§0.17, IA-M2). The UI labels each one as an estimate and never presents
    it as a guarantee, a cap or a price Argus honours. Only the receipt states the gas used and the fee paid.
    - The gas limit the wallet signs caps the gas the transaction may consume. It does not fix the fee.
    - A transaction that simulated successfully can still revert at inclusion if state changes in between (for
      example the migrated-identity-key race above, or a price move past the slippage bound). A reverted
      transaction still pays for the gas it used.
  - **Trading UI (v2.26, M).** The site's trade panel buys and sells Portal 9 launch tokens:
    - a launch quoted in a single asset trades on its canonical pool through Arc's Universal Router; a basket-quoted
      launch trades through the Zap (R-BSK-5), whose address is taken only from
      `portal9-predicted-addresses.json` `.line.Zap` (§0.18 item 7);
    - it simulates every trade before asking for a signature, and sends nothing whose simulation fails;
    - slippage is settable from 0.1% to 10%, default 1%; a quote lives 60 s and is fetched again after that
      (M, 2026-10-06, recorded with site PR #144);
    - it shows the trade's tax and the surcharge schedule, and the §8.5 integrator behaviours a trader can hit
      (PartialFill, dust sells, exact-out refused for 3 s);
    - on a USDC/ARGUS basket launch, a Zap sell delivers the constituents, not USDC, and the site says so (R12 Q6).
      USDC/ARGUS Zap **buys** are not limited (§0.18 item 4, Q-26-1 closed; v2.27 §0.19 item 13);
    - every gas or fee figure follows the estimate rule above; no trade goes through a relayer.
- **8.2 Identity signing service + claim monitor.**
  - OAuth for X, GitHub, Instagram, Facebook and TikTok.
  - **Signer keys: 3, threshold 2 (v2.0). v2.31 (AF-01, AF-70; M, 2026-10-15): three independent signers, each in a
    separate cloud account with its own KMS key** (the v2.0 wording, in force again). ~~option A (v2.27, M 2026-10-06;
    §0.19 item 11). Potato's **one** signing service holds two keys; the third is held cold as the backup (R-ID-3).~~
    One key is the backup that does not sign in normal operation (R-ID-11). Each signing service:
    - receives the user's OAuth token and checks it with the provider **itself** (the X / GitHub verification in
      front of the service is Potato's, details pending; M, 2026-10-06; which component performs the check is his to
      state);
    - signs `Claim` structs only for the verified subject and the requesting wallet.
    
    The front end collects the signatures and submits.
  - A **monitor** that alerts on large or unusual `Claimed` events (v2.4: alert only, nothing to cancel). It is the
    trigger for the Safe to pause signing if accounts look compromised.
  - The Safe can replace any signer, change the threshold or pause signing. **v2.29 runbook rule (ID-2; §0.21 item 6):**
    after an incident the Safe rotates the signer set (`setSignerSet`) **before any unpause**.
  - ~~**OPEN (owner), v2.29 (§0.21):** the signer arrangement, the cold-key input and the claim monitor's scope are
    under review; the option A text in this section stands until the owner rules.~~ **v2.31: decided (§0.23).**
  - Owners for the three signers and the claim monitor: Potato/team. ~~**v2.27 (option A):** Potato runs the signing
    service;~~ **v2.31:** Potato names the three independent services and supplies their addresses; the cold key's
    address is a deploy input (`addresses.identityColdSigner`); the claim monitor's alerts go through the keeper's
    webhook, and the services' operator owns the cold-key flag and the signer-log reconciliation (AF-34). The identity handoff of 2026-10-01 predates v2.4: its delay and limits are removed.
- **8.3 CTO monitor.**
  - Tracks, against the **current payee set** (`payeesOf(token)`), following every payout change:
    - payee buys (a tx with a Swap on the launch pool **and** a launch-token Transfer to a payee; any wallet type);
    - `lastActive` / `PayeeActive` / self-claims;
    - creator-of-record claims (`CreatorClaimed` with `byCreatorOfRecord`, v2.6);
    - identity claims.
  - Never counts keeper or third-party pushes.
  - Flags 3-day inactivity.
  - Tracks applications, the notice period and contested state.
  - The team reviews daily.
- **8.4 Interim Portal 9 keeper (launch blocker).** **v2.27 (M 2026-10-07, Q-27-1; §0.19 answer 5):** the Global
  Keeper PRD governs the Portal 9 keeper. This section is the interim Portal 9 coverage, and the PRD supersedes it
  where they differ (the gas limit, the preflight method and the keys below: DR-K-01, DR-K-02, DR-OPS-23).
  **v2.29 (§0.21 item 6): the keeper cutover is decoupled from the Portal 9 launch.** At launch the Global Keeper runs
  **Portal 9 only**; the old keepers keep **Portals 6–8 and the treasury `split()`**. Moving Portals 6–8 to the Global
  Keeper (§0.19 answer 10, DR-OPS-20) is a later, separate step and does not gate the Portal 9 launch.
  - Quote-agnostic lane cranks at a ~$1 cadence, respecting the rate limits;
  - dividend pushes (including sold-out holders);
  - `pushTreasury`, then router `redeem`, `distribute` and `withdraw`;
  - forwarding funds from the Portal 1–7 treasury EOA and the Portal 8 treasury Safe into the router (A4): a **manual or
    Safe action** with the owners' keys, not a keeper duty. **v2.27 (§0.19 item 5; deploy runbook §7's procedure,
    confirmed by M 2026-10-07: Q-27-2):** a
    post-deploy step after the final unpause (§10 step 6), not a deploy step and not an unpause gate. Sources: the
    Portal 1–7 treasury EOA `0x934DEA9Ab179De155db10519aA89a8C418C50705` and the Portal 8 treasury Safe
    `0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f` (Safe v1.5.0, 3-of-4; both read live 2026-10-06, block
    24,639,000; re-read before forwarding). ERC-20 balances are transferred to the FeeRouter, then `distribute`
    and `withdraw`. ERC-6909 claims are forwarded unredeemed with `PoolManager.transfer(FeeRouter,
    uint160(token), amount)`, then `FeeRouter.redeem(token)` and `distribute(token)`; this works only for claims
    on the FeeRouter's PoolManager, which Portal 8 shares (`0x8366…0951`, read live 2026-10-06). A claim on any
    other PoolManager is redeemed there by its holder and forwarded as ERC-20;
  - calls `crank(token)` (no amount, R-EX-0);
  - **sends every action with an explicit gas limit** (planned gas plus a margin), never the node's estimate (v2.5).
    In a failure-tolerant batch the estimate can let the last call run out of gas under a successful receipt; this
    failed 721 Portal 8 actions;
  - **after each tx, reads `Cranked` / `CrankSkipped` (or the payout event) per action.** An action with neither
    failed;
  - one signing key per service, a second RPC, and state that survives a restart (Global Keeper PRD);
  - alerts when a launch's buy-lane backlog exceeds θ/2-equivalent of its depth, or the bucket stays empty for more
    than 30 min;
  - does **not** alert on a LIQUIDITY ROOM skip in the same block as a room-bound BUY (one anchor and one bound per
    block, R-EX-2): LIQUIDITY runs in a later block (v2.17, R10c Q3);
  - **simulate every crank with `eth_call` first and send only the ones that would execute**, so skips cost no gas
    (v1.8); ~~**OPEN (owner), v2.29 (§0.21):** the keeper's preflight is `eth_simulateV1` (DR-K-02); the acceptance rule
    for an `eth_call` fallback, against this line, is not decided;~~ **v2.30 (M, 2026-10-12, final; DR-K-13):** the
    preflight is `eth_simulateV1` (DR-K-02); an `eth_call` fallback is allowed **only as a degraded mode with a
    critical alert, never as normal operation** (as built in PR #145, `1000dcd2` and `b0e5c962`);
  - **dip timing (v1.8):** when a lane has a backlog, prefer cranking in the first block after sell pressure
    (spot ≤ `eff`), where the price bound leaves the most room. Bucket refill is time-based, so waiting for a dip
    costs nothing.
  
  The global keeper is a separate PRD (`ARGUS_GLOBAL_KEEPER_PRD_v1_2026-10-01.md`).
- **8.4b Monitoring (v2.5).** Alerts on:
  - the age of the keeper's last tx and last finished pass;
  - crank backlog per launch;
  - the router's pending balances;
  - price-pool liquidity (R-QR-4b);
  - a daily escrow solvency sweep;
  - the identity claim monitor (R-ID-11);
  - **v2.30 C9 (M, 2026-10-12):** every `ProtocolFeeUpdated` from Arc's PoolManager for a Portal 9 or a Portal 8 pool,
    and any `ProtocolFeeControllerUpdated` (owner: the keeper; built in the keeper window; `DISCLOSURES.md` D-1);
  - **v2.30 (DR-K-13):** a critical alert whenever the keeper runs on the `eth_call` fallback (degraded mode).
- **8.4c Contract verification (v2.12, DEC-6 decided).** The team submits the Portal 9 contracts' sources to Etherscan
  (arc.etherscan.io) by hand at deploy: the singletons, and one launch's token, hook, escrow and locker. Etherscan's
  automatic similarity verification then covers every later launch's contracts. **No verification service and no
  keeper module** (a keeper module stays a future option if coverage falls short). Watch coverage after launch; on
  Portal 8, 27% of per-launch contracts were verified nowhere. **v2.27 (§0.19 item 3):** the inputs are generated
  read-only by `tools/portal9-deploy`: `etherscan --verify` for the singletons and `etherscan-launch --verify` for
  the per-launch seeds (one canary launch's token, hook, escrow and locker; deploy runbook §5 item 4, step 12.10).
  Proven on the rehearsal's 7 canary launches (2026-10-06 (g), local fork): 28/28 parts `recompiledEqual: true`.
  **v2.29 (owner; §0.21 item 4):** the **Etherscan team handles verification** after a **one-time manual handover**
  of these inputs; that is the method (DR-OPS-13). Sourcify is not used (§10 step 5).
- **8.5 Indexers / integrators.**
  - Recognise launches only via `Portal.launches`.
  - Read `FeeBooked`, not ERC-20 Transfers, for fee income: 6909 booking removes the in-swap fee transfers.
  - Update the DefiLlama fees adapter (#9563) and GeckoTerminal. **v2.31 (AF-77; M's I11 ruling of 2026-10-08, as
    `R2 J1` restates it): open reporting item, "Fix later: the DefiLlama adapter labels forfeits as dividends; on chain
    they go to the platform."** (§15; DR-S-24.)
  - Publish integrator notes (PartialFill, dust sells, exact-out refused for 3 s, the surcharge schedule).
  - **Arc USDC logs `Transfer` twice** (v2.5). An ERC-20 USDC transfer emits a log from
    `0x3600000000000000000000000000000000000000` (6 decimals) **and** one from
    `0xfffffffffffffffffffffffffffffffffffffffe` (18 decimals); a native-value transfer emits only the second. Read
    both and de-duplicate, or you miss native transfers or double-count ERC-20 ones.
  - Publish the official RPC's `eth_getLogs` limits (10,000 blocks, 20,000 results per call).
  - Indexer handlers and backfill for every Portal 9 event are ready **before cutover**; the site doesn't replay the
    chain itself.

## 9. Security invariants and test plan
### 9.1 Invariants (each is a Foundry invariant or fuzz test)
| ID | Invariant |
|---|---|
| I-1 | Trader pays exactly `ceil(legTax × gross)` (+ the surcharge in the window) in quote, in all 4 swap shapes, both token orderings, 6/8/18-decimal quotes |
| I-2 | No swap reverts because of fee delivery, whatever the state of the recipients (blocklisted escrow or router, empty PoolManager float) |
| I-3 | Escrow solvency: ERC-20 + 6909 ≥ Σ owed lanes + `rawLiability` at all times; R-ESC-1 accounting identity holds to ≤ flooring dust |
| I-4 | Σ creator-leg draws ≤ creator entitlement; no leg failure changes another leg's entitlement |
| I-5 | Router: Σ withdrawn per leg ≤ Σ distributed × leg share; one leg's failure never blocks the other |
| I-6 | Only the §7 powers can change a creator stream; the desk's and IdentityClaims' write surfaces are exactly as specified |
| I-7 | **Accrual never depends on the desk, IdentityClaims, the router's destinations, or any payout recipient** |
| I-8 | The token's exclusion set changes only in the launch tx and via `markPool` |
| I-9 | Every CREATE2 target folds in the Portal and the caller; salts can't be reused; the factories are Portal-only |
| I-10 | Identity: a claim pays only the signed recipient, only what that identity is owed, in the same tx; it needs `threshold` distinct signer signatures; a nonce can't be replayed; a paused signer set pays nothing |
| I-11 | CTO: approve impossible with ≠1 open application, or within `inactivityWindow` of `lastActive` (self-claim, heartbeat, identity claim, payout change); a third-party or keeper claim never updates `lastActive`; deposits always returned in full (as pull refunds) except the approved burn; `expire` always available after the lapse; no refund or settlement can revert a Safe action |
| I-12 | Lane executor: per launch, the sum of executed crank charges over any window of h blocks ≤ `CAP + CAP·h/BUCKET_WINDOW` (quote-metered on own-position depth at `min_up(anchor, spot at crank start)`); each crank ends ≤ `bound`; ~~no crank executes below `MIN_FILL_BPS` of its full size~~ **no crank executes below `MIN_FILL_BPS` of `min(full, fairQ)`** (v2.29 restatement, §0.21 item 7; R-EX-2 `BUCKET`), or with a group budget below `minCrankRaw`; skips never revert and change no state; the reference moves ≤ `MAX_STEP` per block; one executed crank per group per launch per K blocks; quiet pools always crank |
| I-13 | The pause affects only `launch`. **v2.30 (`V5.md` §5):** the full-line probe `actTryLaunch` uses a fresh deadline per attempt and counts a refusal only when it is exactly `LaunchesPaused`; any other refusal fails the invariant. The same exact-reason rule (DonationProbe's, IA-F1) now covers I-17 (`OutsideLiquidity`), I-9 (`NotPortal`) and I-10 (`BadNonce`, `WrongSignatureCount`, `SigningPaused`) |
| I-14 | Basket: always fully collateralised; mint/redeem exact, rounding against the user; the zap holds nothing after a tx |
| I-15 | Start mcap within one tick-spacing of `START_MCAP_USD` for every quote kind; `bonded` latches only when a fresh oracle read confirms mcap ≥ `BOND_MCAP_USD` at the block-opening price; never falsely; ~~misses at most one refresh interval~~ **v2.29 (I7 accepted, §0.21 item 8): misses at most one refresh interval measured over swaps sent with a gas limit of about 525,000 or more (about 542,500 since R2-C-2's 204,000 reserve, §0.22 C10) (the Argus site's swaps); swaps below that never read or latch, so a launch traded mostly by node-estimate wallets or bots can lag well beyond one interval (a flag and event only; no funds move)**; dead pools perform zero oracle reads. ~~**OPEN (owner), v2.29 (§0.21):** the latch-timing part (I7) is pending a ruling on `confirmBond()`; a swap below ~525,000 gas skips the read since Delta D1 I14~~ **v2.31 (AF-73, `R2 J3`; D-1 RULED off, M 2026-10-16): restated.** ~~swaps below that never read or latch~~: **any public swap latches while the shared bond price is fresh** (the confirming read reuses a stored price younger than 120 blocks, which needs no gas headroom); **otherwise only a read-capable swap latches**, one sent with about **542,500** gas or more. **The accepted lag, with the keeper's bond refresh off at deploy** (Dune query 8949775, 7 days): **11.4%** of swaps are read-capable; on an active pool the median gap between read-capable swaps is **35 s**, **266 s** in the worst tenth of pools; the badge flips on the next read-capable swap after the crossing, and every Argus-site trade (804,000 headroom) is one. The refresh can be switched on later with no redeploy (DR-K-10). |
| I-16 | No oracle failure (revert, bad data, gas) can revert a swap; it only skips the latch check. **v2.29 (Delta D1 I14):** holds with the 186,000 reserve even when the registry hands back only the reserve (`BondLatchGasSweep`, `DELTA_D1.md`). **v2.30 C10:** holds with 187,000 (the same tests, 2026-10-12). **R2-C-2 (M, 2026-10-13; DR-C-94):** `BOND_READ_RESERVE` = 204,000; the guarantee (the reserve covers the tail after the hook by ≥ 20%) covers single-hop and two-hop Universal Router routes through a Portal 9 pool, the pool first or last, both token orderings (`BondLatchGasSweep`, `BondReadMultiHop`; worst two-hop tail 169,752). Three or more hops are NOT guaranteed: an accepted limit (§15; such a swap can revert when the registry uses its whole stipend, with no loss of funds). **Re-audit RA-C-1 (session (ai), 2026-10-13):** the line's own Zap is public class: its sells that pay out through constituent legs need up to **841,554** after the read (three real Arc legs, the read failing), the sell delivering the constituents 236,029, the buys 198,995. M's extension to every first-party path (ruling 1, option A) computed **1,010,000**, above its 350,000 stop, so it was not made. **Final coverage (DR-C-95, M, 2026-10-13, final: option D; Zap buys and RA-T-4, M 2026-10-14):** `BOND_READ_RESERVE` stays 204,000. **Guaranteed by ≥ 20%:** Universal Router routes of one and two hops through a Portal 9 pool (two-hop worst 169,752 by the keep method, 20.17%; **160,038** by RA-C-1's completion method, 27%: RA-T-4 closed). **Covered without the 20% margin (a thin-margin case):** Zap buys, 198,995 (2.5%). **Not guaranteed (accepted limits, §15):** routes of three or more hops, and every Zap sell: such a swap may revert when the registry uses its whole stipend, never a loss of funds. **v2.31 (AF-60, `R2 J8`; DR-C-97): the Zap-sell condition restated.** A Zap sell on a refresh-due launch can revert when its gas limit lies within about one bond read's cost below its full cost (the read runs and leaves the sell's tail short), **even with a working registry**; not only when the registry uses its whole stipend. `R2`'s `Review2ZapSellBand` did not reproduce such a band with a working registry over 241 gas limits (one-leg and three-leg), and the site's 2,300,000-gas floor is above every Zap sell's band; accepted (DR-C-95), never a loss of funds. **Site rule:** every Zap call, buys included, is sent with a gas limit of at least 2,300,000; UR routes through a Portal 9 pool use at most two hops. |
| I-17 | Only the launch's own position (Portal or locker via PositionManager, or the locker directly) can add liquidity to a Portal 9 pool |
| I-18 | No sequence of trades, LP actions and cranks within one block yields an attacker profit at any allowed tax (ratchet, multi-lane, JIT, third-party trades) |
| V-1 | (v2.30, the vesting vault, R-VV-11) `lockedTotal[token] == Σ (amount − released)` over that token's locks |
| V-2 | `lockedTotal[token] ≤ token.balanceOf(vault)` for every well-behaved token; `release` and `sweep` re-check it after every transfer, for every token (`BalanceBelowLocked`) |
| V-3 | For every lock: `released ≤ vested(now) ≤ amount`; `released` only increases; at or after the last tranche `vested == amount`; the total ever released for a lock is exactly `amount` |
| V-4 | For every lock: `beneficiary`, `token`, `amount` and the schedule never change after `lock`; every outbound transfer of a lock's tokens goes to its beneficiary (only `release` and `sweep` transfer; `sweep` is bounded by V-2) |
| VV | (v2.30, the full line, R-VV-12) With the real vault in the full-line campaign (L0 a 50% dev lock, 30 daily tranches after 1 day; L4 100%, one unlock after 7 days; release / `releaseMany` by any caller): locked dev supply is **excluded from dividends** (the vault is excluded, owed nothing, outside `eligibleSupply`), **untaxed in and out** (the vault holds exactly the unreleased part, the beneficiary exactly its liquid share plus every release, no release touches the fee accounting) and **released only to its beneficiary** (`released` equals what it was paid, never ahead of vesting). Three invariants in `ArgusV6FullLineInvariant.t.sol`; the gate excludes that file for time (R16d Q1), so on GitHub they run in the `invariants` job (`ci`, 512 × 500), and `make fullline-invariants` fails unless all three ran and passed (`V5.md` §5) |

### 9.2 Test plan
- **Port the audit's 270-test fork harness** (Arc USDC precompile mocks at `0x1800…00`/`…01`) to the V6 line. Every
  Portal 8 finding gets a regression test proving it is fixed or deliberately accepted.
- **Differential tests** against Portal 8 for unchanged behaviour: curve and ticks, dividend ledger, surcharge schedule.
- **Adversarial suites:**
  - blocklisted escrow, router and each leg;
  - nested-unlock payouts;
  - hostile quote reentrancy;
  - forged hooks, keys and escrows;
  - cross-block pump vs cranks (EXEC-01 PoC must fail);
  - price-pool suite (v2.5): reverting, drained (< `minLiquidity`) and low-cardinality pools; two pools out of band; a
    v4 pool never pricing alone; Aero Lite's 6-field slot0; a gas-starved caller (63/64); 6/8/18 decimals, both
    orderings, at launch and on the bond path;
  - the v2.0 crank attack suite (R-EX-2 tests: ratchet, JIT, pump-and-hold, multi-lane, buy-direction both orderings);
  - signature replay and cross-chain replay;
  - CTO front-run / contest;
  - CTO activity (v2.6): a zero-amount claim by the creator of record blocks `approve`; its buys and its heartbeat
    don't count; the creator of record follows a recovery of its own address, moves to the CTO winner, and is cleared
    on reassign; a keeper claim never counts; any one `SPLIT` leg's activity blocks; every payout change restarts
    the window;
  - shared bond price (v2.6, R-QR-7): two launches on one quote in one interval cause one pool read; a failed read
    writes nothing; `setPricePools` clears it; basket composition from constituents; a v4 pool can't be primary;
  - force-sent native USDC and 18-decimal dust (V2-N2).
- **Mutation testing** on the fee math, escrow accounting, router and desk.
- **Gates in CI:** every contract < 24,000 bytes; launch-gas budget (target ≤ 12,000,000 and **hard limit ≤ 12,500,000** for a typical launch (v2.25, IA-M2), **every payout mode including a 10-leg SPLIT, both entry points** (v2.17); **v2.13, Q-D7:** the worst case the Portal allows ≤ 15M and
  ≤ 50% of Arc's block gas limit, else the snipe-list cap drops from 25 to 15; Portal 8 was 7.85–10.34M);
  per-swap gas delta vs Portal 8 reported. Above the typical target, report **TARGET EXCEEDED**, even when the hard
  gate passes. The isolated per-transaction gas column is the record; report margin to both target and hard limit.
  **v2.28 (§0.20 item 3, M):** a launch on a quote whose price route is griefed counts as a **worst case** (≤ 15M);
  a launch on live routes is **typical** (≤ 12.5M).
- **v2.25 CI evidence (IA-M2):** `make ci` runs offline Solidity checks, Python tests and `audit-index --strict`.
  Every test command must select at least one test. `IA3_003_build_env.sh` stays a separate IA-V-C2 / release
  check, outside `make ci`; the executable audit-index sampling runner also stays outside `make ci`.

### 9.3 Audit gate
**No mainnet deploy until an independent audit of the V6 line reports zero open Critical/High findings.** Every
Medium must be fixed or accepted in writing by M. After deploy, a byte-match of every contract to the audited source.

## 10. Deployment
0. **Rehearsal first (v2.20, R18).** The whole production path (prediction, stage A from the plain build, stage B the
   Portal from the linked build, both Safe bundles, the read-only checker, one launch per quote and basket) runs on a
   local anvil fork of Arc mainnet, broadcasting only to that local node from unlocked stand-in accounts (no key).
   ~~A public testnet run is added only if Arc testnet has Uniswap v4 and price pools by P7 (it had no official Uniswap
   v3 or v4 deployment when last checked, 2026-09-06).~~ **v2.31 (AF-90; the dev team's decision on the I11 testnet
   question, CONFIRMED by M 2026-10-16; DR-D-23): no public testnet run.** The full anvil rehearsal at the deploy head,
   with the real keeper, is the gate: it runs against forked mainnet state (the real pools, PoolManager and quotes),
   which a testnet cannot reproduce, and a testnet would need the scripts to admit another chain id.
1. Stand up the new Safe and the pauser key. **v2.25, IA-R3 / IA-F3 / IA-F3b:** the team creates a fresh
   Safe v1.4.1 or v1.5.0 through that version's canonical SafeProxyFactory, with no other calls bundled into creation.
   The gate/checker requires the configured singleton, version and code hashes, threshold ≥ 2, no enabled module,
   no guard or module guard, and only the version's allowed fallback handler (or zero). The deployer, pauser and
   `addresses.hotKeys` ∪ {non-null `canaryTrader`, `keeper`} must not be Safe owners.
   - **Check 14 (one-based):** the Safe's own runtime is its version's canonical SafeProxy runtime, verified by
     `safeChecks.proxyCodeHashes` (IA-F3 / V-A-02), not merely a proxy-shaped contract exposing Safe getters.
   - **Creation proof:** `addresses.safeCreationTx` is required whenever `addresses.safe` is set. Every script
     entry point refuses a missing/null hash. Before stage A, `tools/portal9-deploy safe-creation` verifies the
     successful, zero-value creation transaction on the correct chain, the canonical factory and singleton,
     canonical setup calldata, payment and payment token zero, and exactly the expected creation/setup logs.
     **v2.29 (Tooling D1 I6; §0.21 item 2f): the forge gate itself also verifies the creation** (the receipt and its
     logs: the canonical factory and `ProxyCreation(safe)`), accepting `setup.to` = zero or the version's canonical
     `SafeToL2Setup` only (pinned address and code hash); anything else is refused.
     Setup delegatecall is absent or exactly the version's verified `SafeToL2Setup.setupToL2(<SafeL2>)`;
     no extra logs are allowed. The measured outer-call Safe{Wallet} identifier suffix beginning `0x5afe`,
     at most 64 bytes, is accepted; the initializer itself remains byte-exact. A recorded hash is not proof by itself.
   - **Check 15 (one-based):** `nonce()` must be 0 at stages A/B; later entry points require the expected
     `PORTAL9_SAFE_NONCE`. The CLI supplies it with `--safe-nonce N` and clears an inherited shell value.
     The standard runbook counts are 3 after configuration / for canary batch generation, ~~11 after seven
     canary launches plus trader funding, and 12 after claims, before final unpause~~ **13 after nine canary launches
     (seven quotes + two baskets, v2.29 I2) plus trader funding, and 14 after claims, before final unpause**
     (`TOOLING_D1.md`: the runbook's nonces after 12.3 move by 2; 12.11 checks `--safe-nonce 14`). Each executed Safe rejection
     increments the expected count; a transaction reverting as a whole does not. Record every deviation.
     A mismatch stops the deployment sequence for investigation (IA-F3b; deployment report §5.3).
   - **Numbering (v2.27, §0.19 item 6):** this spec counts the Safe checks from 1; the code
     (`script/Portal9DeployBase.sol`, its `what[i]` labels and comments) counts from 0. The spec's check 14 is the
     code's check 13, and the spec's check 15 is the code's check 14 ("the 15th"). The deploy runbook and the
     deploy-scripts report mix the two: runbook §1 row 2's "gate check 12" and the report's "check 13" are
     zero-based; runbook §3's "gate check 15" and the report's "check 15" are one-based. Same checks, two labels.
2. Pick a deploy key (not the hot EOA). Deploy through the canonical CREATE2 deployer
   `0x4e59b44847b379578588920ca78fbf26c0b4956c` (present on Arc).
   - **Breaking address cycles (v2.5):** contracts that need each other's address (Portal ↔ lane executor ↔
     factories; CreatorRegistry ↔ TakeoverDesk ↔ IdentityClaims) take it through **one-shot setters**, callable once
     by the deployer and then locked, each with an event.
   - R-POR-11's cross-check runs when the last setter is called. Launches stay paused until it passes.
   - **v2.29 (Tooling D1 I9c):** stage B is re-runnable: each one-shot setter is skipped when it already holds this
     config's value and refused when it holds another.
   - **v2.13 (Q-D1):** every contract with a one-shot setter takes the deploy key as an explicit `deployer` constructor
     argument.
3. Deploy in dependency order:
   1. LineControl (v2.29, Delta D1 I9: paused from its constructor; the Safe bundle's `pause()` is kept, a no-op)
   2. QuoteRegistry
   3. FeeRouter
   4. ~~the lock vault (Redbullish's, DEC-4; must exist and be verified first) (PENDING REDESIGN (owner, 2026-10-10): re-scoped to an optional dev-supply lock at launch; §0.21 item 9)~~ **v2.30 (V5, E15): `ArgusV6VestingVault`**, by CREATE2 through `addresses.create2Deployer`, constructor `(addresses.safe)`, salt `keccak256("argus.portal9.v1:VestingVault")` = `0xeb6fe444a546b08c048fa9870fae9a8dab0796980b8e20bbbb585ea7d8710604` (fork gas 1,129,361; stages A + B 39,909,675 in all, each deploy under Arc's 30M block; `V5.md` §2.1). Stage A now deploys **17** line contracts (`N_LINE` 16 → 17; every site in `V5.md` §2.2). The external `lockVault` input is gone from the config, the preflight, `measure.py`, the loader and the predicted file; a stale `lockVault` key or file is refused (`V5.md` §2.3). The Portal's wiring slot 7 is this vault; DEPLOY-16 pins it (R-POR-11)
   5. the lane executor
   6. IdentityClaims
   7. CreatorRegistry
   8. TakeoverDesk
   9. TokenFactory / PartsFactory / HookFactory
   10. the price-pool readers (v3, Aero Lite, v4 cross-check), BasketFactory, Zap (P2b)
   11. `ArgusV6LaunchMath` (v2.13), then the Portal (linked to it), then the one-shot setters and the cross-check.
       **v2.14 (Q-R8-10):** the Portal deployed is compiled with the library's precomputed CREATE2 address in
       `settings.libraries`, so the published standard JSON reproduces it byte for byte (metadata hash included)
4. Configure:
   - approve the three price venues; admit ~~**five** quotes at deploy (USDC, EURC, cirBTC, WETH, ARGUS; v2.18 §0.10: XAUM and GBPA
     wait for a passing re-measure)~~ **all seven quotes at deploy (v2.29, Tooling D1 I2: USDC, EURC, cirBTC, WETH,
     ARGUS, XAUM, GBPA; 7 price pools, EURC and ARGUS TWAP-only, PRICE-1)** ~~(run A12, 2026-10-25: six, WETH admitted
     later)~~ **five quotes at deploy (amended 2026-10-27, run A17, DR-C-107, DR-C-109: USDC, EURC, cirBTC, XAUM, ARGUS;
     WETH and GBPA admitted later by the Safe, runbook §6.4; 5 price pools, EURC, ARGUS and XAUM on one TWAP pool each)**
     with the R-QR-4 routes and the values in `portal9-deploy-config.json` (re-measured at P7;
     the tooling pins `priceReadGasCap` ≥ 150,000 and every pool a TWAP with a window ≥ 600 s, DEPLOY-17). Bundle 1
     grows from 27 to 31 calls (`TOOLING_D1.md`; **27 again since run A17**: 5 `admitQuote`, 4 `setPricePools`);
   - `launchFee = 0`;
   - `treasuryBps = 3000`;
   - identity providers: `x` and `github` (**DEC-5**, decided); the others are added later by the Safe (add-only, R-ID-1);
   - the identity signer set (3 signers, threshold 2), set by the Safe with `setSignerSet` before launches unpause (it is
     empty at deploy, v2.14). **v2.27 (§0.19 item 4):** set before the configured checker (deployment report §5.3
     step 9, before step 10), which requires it (IA3-006, §0.16); the three addresses are the three independent services' keys (v2.31, AF-01; R-ID-3);
   - the router wallets (v2.29, DEPLOY-5..8: never the Portal 8 treasury Safe `0x1D79…767f`; the treasury add-on
     check is OPEN, pending Potato);
   - **v2.29 (DEPLOY-1..4):** every Safe batch is checked with `tools/deploy-config/verify_batch.py` against the
     anchor sheet, with the expected owners and threshold read from the config (null refuses); signers compare the
     anchors out of band;
   - DEX factories for `markPool`, with venue kinds (R-LC-3).
5. **Reproducible build (v2.8, MUST, DEC-6):** the compiler settings (version, optimizer runs, `via_ir`) are measured and
   set **once** in P1, then frozen for the line; every later change needs M's sign-off (v2.9). **v2.13 (M): solc
   0.8.26, EVM cancun, `via_ir = true`, optimizer 200 runs, CBOR metadata kept**, frozen in P1d-2 (R8). one pinned compiler version and settings for the whole line, standard-JSON inputs published, the CBOR metadata hash kept in the bytecode (no `bytecodeHash = none`), so every per-launch contract can be exact-matched. Verify all sources, byte-match, run the wiring checks. Seed one exact-match verification of each per-launch contract
   type (token, hook, escrow, locker) on ~~Sourcify and~~ Etherscan (DEC-6; **v2.29:** Sourcify dropped; the Etherscan team handles verification after a one-time manual handover of the inputs, §8.4c). Keep launches paused until the canary passes. **v2.20 (R17 Q5):** two builds: every contract except the Portal from
   the plain build, the Portal from the build with `ArgusV6LaunchMath`'s CREATE2 address in `settings.libraries`; each
   contract's Etherscan input comes from its own build and is generated (not committed) at the audit tag and at P7.
   **IA3-003 / V-A-07:** `auto_detect_remappings = false` and exactly the eight frozen `foundry.toml` remappings
   must resolve. Deployment tooling refuses remapping-environment or root `remappings.txt` overrides; stale cached
   artifacts are not proof. Compare settings to the audit commit before each build/deploy/checker run.
   **v2.27 (§0.19 item 8):** the audited commit is `$AUDIT`, exported in the deploy shell (`export AUDIT=<the
   audited commit>`). With the production config `tools/portal9-deploy` refuses without it, or from a checkout that
   differs from it (PH-2); before every build the operator asserts
   `git diff --quiet "$AUDIT" -- ':/contracts-portal9/foundry.toml'` exits 0 (deploy runbook §1 row 16, §3).
   **Configured event scan (deployment report §5.3 step 10):** after both checker builds pass, run
   `tools/portal9-eventscan/eventscan.py --stage configured` from stage A's first block to the same pinned end block
   against two independent RPC endpoints (**v2.27, §0.19 item 7:** the deploy shell's `ARC_RPC_URL` and
   `ARC_RPC_URL_2`, environment variables, not config fields; the config's `rpc.endpoints` are the public read
   endpoints the measurement uses; deploy runbook §1 row 8). Both reports must be CLEAN and `logs.total` equal. Commit both reports
   on deploy day; a difference stops the canary sequence.
   **v2.29 (Tooling D1; §0.21 items 2c, 2d, 2i, 2j):** the tooling uses **official RPCs only** (`ARC_RPC_URL`,
   `rpc.mainnet.arc.io`, ~~`rpc.drpc.mainnet.arc.io`~~; no rotation on HTTP 429; I9a; **v2.32: dRPC retired, M
   2026-10-16, AF-107**: the allowlist is `rpc.mainnet.arc.io` plus the pinned `rpc.paidNodeHosts`, and the second,
   independent RPC is the paid node); the forge gate refuses a config
   whose `measuredAtBlock` is more than **170,000** blocks behind (I9b); no paid RPC key appears in a committed report
   or config (DEPLOY-9); every broadcast goes through `tools/portal9-broadcast`, with a **hardware wallet or keystore
   only**, the **approved config hash**, **explicit gas limits**, and no `CANARY_*` overrides in production
   (DEPLOY-10..15).
6. Canary (v2.21, R18 Q1): one internal launch per admitted quote and per standard basket, **each in its own Safe
   transaction `unpause` → `launch` (Safe as creator) → `pause`**, so the line is never publicly open before the canary
   passes. Then, while paused: trades, every lane cranked, a claim, a CTO dry-run and a recovery dry-run. Then the Safe
   unpauses for good. **v2.22 (R17c):** each canary transaction is `approve(Portal, maxSeedQuote)` → `unpause` → `launch` →
   `pause` → `approve(Portal, 0)` (a basket first approves its constituents and mints); `maxSeedQuote` = the seed read at
   generation + 5%; the keeper is the production keeper, the trader a team wallet funded by its own Safe transaction.
   **v2.29 (Tooling D1 I2, DEPLOY-10..15):** nine canary launches (seven quotes + two baskets); the canary buy's
   minimum-out is the quote less 1%; ~~the **keeper is stopped during step 12.7**~~ **the keeper is not stopped: since
   AF-10 (`R2 J4`) the production keeper's driver cranks the nine canaries at step 12.7, and the forge canary crank is
   refused on a production config** (runbook 12.7, §3.0 item 6; corrected 2026-10-21, run A7, §0.24).
   **v2.30 (V5; `V5.md` §2.6): the canary dev lock.** The **EURC** canary (the second) also makes an opening buy of one canary buy's worth (`_buyUsd()`, $50 at the live price) to the Safe, with a **partial dev lock** `DevLock(5,000, 1 day, 1 day, 7)`: half locked in the vesting vault for the Safe (7 daily tranches, the first 1 day after inclusion, the last at 7 days: E8's minimums), half liquid to the Safe. Its `minTokensOut` keeps DEPLOY-11's rule (a reverted dry run of the same launch, less 1%), so **the Safe must already hold the EURC seed and the opening buy when the canary bundles are generated (runbook 12.1 before 12.2)**; the batch approves `maxSeedQuote + openingBuyQuote` and still ends with `approve(Portal, 0)`. EURC, not USDC: a forge simulation cannot move Arc USDC (its 0x1800 native-balance precompile; `test/arc/ArcUsdcPrecompiles.sol`). The other eight canaries are unchanged (no opening buy). `CanaryPortal9Status` checks the one lock and prints `PORTAL9_CANARY_DEVLOCK <name> <token> <id> <amount> <released> <firstUnlock>`; the final event scan expects exactly one `Locked`, the EURC canary's (beneficiary the Safe, depositor the Portal, amount = floor(`OpeningBuy.tokensOut` × 5,000 / 10,000)). Gas: the EURC canary's Safe transaction 11,674,075.
   **The Safe's canary dev-lock tokens (M, 2026-10-12, final):** **the Safe holds them**: the liquid half, and every tranche as it is released to it (anyone may release; it always pays the Safe). No sell-back for them and no code; what the treasury does with them later is outside the runbook (§0.22 N1, C3; runbook 12.12, §6.1). ~~they follow the canary sell-back rule below: the liquid half when that rule runs, and each tranche as it vests and is released to the Safe (anyone may release; it always pays the Safe). **OPEN (owner: M; the code: the dev team):** the rule as written (runbook §6.1) is one by-hand step at 12.12, run from the canary trader's own wallet and returning to the 12.1 funder; it has no step for a balance held by the Safe, none for tranches that vest after 12.12, and does not say where the Safe's proceeds go (§0.22 C3; runbook §6.1).~~
   **v2.23 (R17d Q4):** after the canary the trader sells its canary tokens and returns every remaining balance to the
   treasury. **v2.27 (M, 2026-10-06; §0.19 items 2 and 10):** in v1 the sell-back is done **by hand** (the site's
   trade panel or `cast`; no script), after the final unpause (deploy runbook step 12.12, §6.1). "The treasury" is
   the wallet that funded step 12.1; the return stops unless the 12.1 funding transactions' Transfer logs show
   exactly one funder and it is that wallet (the runbook §6.1 script's check, added in (i)). Then, as post-deploy live acceptance and not an unpause gate, Potato
   drives the site trade panel's sell path once by hand (step 12.13, §6.2); the site e2e tests are accepted as the
   evidence for that path before deploy.
   **Final event scan (deployment report §5.3 step 12.11):** before permanent unpause, repeat the two-independent-RPC
   event scan with `--stage final` (the same two RPCs, `ARC_RPC_URL` and `ARC_RPC_URL_2`; v2.27, §0.19 item 7),
   the same start and a common new end block; require CLEAN reports and equal
   `logs.total`, and commit both reports on deploy day. Run the checker with the expected nonce (normally ~~12~~ 14, v2.29).

## 11. Migration and Portal 8
- **Cutover day:** Safe `setQuoteRevoked` on every Portal 8 quote (this stops new Portal 8 launches, since its
  `launch()` is permissionless and still charges 2–11%). Point the site at Portal 9. Ship the indexer and adapter
  updates.
- Portal 8 launches keep running unchanged: they keep Portal 8 semantics, including its Safe-initiated takeover under
  the O4 procedure.
- **Portal 8 ops (no redeploy):**
  - **O1 disable the attest module: NOT done** (audit, block 23,839,338). Module
    `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` is still enabled on admin Safe
    `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, not paused, signer `0xC50503470292657e3ADE6692e5CAe25f980e2968`.
    This is the Portal 8 audit's HIGH. **Do it now, before Portal 9**, together with O7 (remove the hot owner);
  - O2 dividend pushes on every quote (~$1,544);
  - O3 quote-agnostic cranks;
  - O5 / O6 front-end and indexer fixes;
  - O8 docs;
  - O9 treasury report including 6909;
  - O10 tell creators about ~$4.8k in unclaimed shares;
  - A4 forwarding plus the manual 80/20 split (post-deploy, after the final unpause; §8.4, v2.27: confirmed by M, Q-27-2).
- **Keepers (v2.29, §0.21 item 6):** at the Portal 9 launch the Global Keeper runs Portal 9 only; the old keepers keep
  Portals 6–8 and the treasury `split()`. Their cutover to the Global Keeper is decoupled from the Portal 9 launch.

## 12. Acceptance criteria, metrics, milestones
**Acceptance (all MUST):**
- every R-* requirement implemented and cited by at least one test. **Off-chain MUSTs** (R-QR-4b, R-ID-11, R-CTO-7,
  R-CTO-8, R-BSK-8: monitors, UI copy, indexers) are tagged OFF-CHAIN, tested in the off-chain build, and excluded
  from the contract repo's check (v2.9);
- I-1…I-18 green;
- the 270-test port green (v2.19: the 270-row P / R / K table of §0.11 Q4, every P and R row green on V6);
- size and gas gates green;
- audit gate passed;
- canary passed;
- the §8 off-chain pieces live (site, the identity signing services (v2.31: three independent services, AF-01, R-ID-3) + claim monitor, CTO monitor, interim keeper, indexers,
  ; v2.12: no verification service, manual Etherscan submission at deploy, §8.4c).

**Success metrics (first 30 days):**
- 0 fee-delivery reverts;
- 100% of fees equal the configured tax;
- escrow solvency 100% (daily sweep);
- identity claims pay in the same tx (no queue, v2.4);
- share of launches with all four per-launch contracts verified on Etherscan (watched; a keeper module is the fallback, §8.4c);
- 0 unauthorised stream changes;
- keeper backlog below $1 per lane;
- Portal 9 share of new launches → 100% after cutover.

**Milestones:**

| Phase | Scope | Exit |
|---|---|---|
| P0 | Engineering answers §13; spec freeze | §13 closed **except items marked PROVISIONAL, which close at P4**; DEC-1…DEC-8 decided (DEC-2, 7, 8 in v2.6; DEC-1, 3, 5 in v2.7; DEC-4, 6 in v2.8) ~~(the lock-vault interface is not a P0 gate: it must be frozen before P4 exit, R-LV-1)~~ (v2.30: no external vault interface remains; the vault is built in house, §6.13) |
| P1 | Hook + fee library (**including** the reference tick R-HOOK-8 and the liquidity gate R-HOOK-12, v2.9), Token, Escrow, Locker, factories, Portal, LineControl, QuoteRegistry + the three price readers, FeeRouter | unit + fork green. Contracts from later phases (CreatorRegistry, TakeoverDesk, IdentityClaims, lane executor, lock vault) are **mocks** in P1 tests (v2.9) |
| P2 | CreatorRegistry (wallet/split/recovery), TakeoverDesk | CTO + recovery suites green |
| P2b | Basket, BasketFactory, Zap; USD mcap anchoring for baskets | basket suites green; I-14/I-15 |
| P3 | IdentityClaims (2-of-3 signer set, immediate claims) + three independent signers + claim monitor (~~v2.27: option A at deploy, §0.19 item 11~~ v2.31: independent at deploy, AF-01) | identity suites green |
| P4 | Lane executor and buyback bucket; **proves** the P1 reference price and liquidity gate (a P4 change to `MAX_STEP` is a constant change and a recompile, before deploy); ~~Redbullish's vault interface swapped in for the placeholder~~ (v2.30: no placeholder remains, §6.13) | EXEC suites green: the EXEC-01 PoC fails, and the R-EX-2 attack suite is a loss everywhere |
| P5 | Full integration, invariants, mutation, gas/size | all gates green |
| P6 | External audit + fixes (v2.30: the vesting vault is in scope as a line contract) | the §9.3 gate |
| P7 | Deploy, canary, cutover | §10 and §11 done; ~~Redbullish's lock vault deployed and verified first (DEC-4)~~ (v2.30: the vesting vault is deployed in stage A with the line, §10 step 3 item 4) |

The site, the identity signing services (v2.31: three independent services, AF-01), the monitor and the keeper run in parallel from P1.

## 13. Open engineering items — defaults assumed until answered (summary of what is still open: §0)
**Status key:**
- **DECIDED**: final; changing it needs M.
- **PROVISIONAL**: M chose it on **model evidence only**. It stays **OPEN** until P4's Solidity/fork tests reproduce
  the result. These are the build defaults, not final answers.
- **OPEN**: no answer yet.

Nothing in the crank system is finalised with certainty yet. **DEC-1…DEC-8 are M's decisions**, listed first.

| ID | Question | Status and default in this PRD |
|---|---|---|
| **DEC-1** | **Crank guard option** (was E1k): A restrictive, B buy dips not pumps, C liberal on top of B | **DECIDED (M, 2026-10-02): C** (one-sided, `MAX_STEP` 10, `K` 10), the only option fork-tested. The option is final; its parameter values (E1a, E1b, E1i) are **DECIDED** (v2.15; P4 reproduced the fork results) |
| **DEC-2** | CTO activity: payees only (v2.3), or also the creator of record's claims (audit C4)? | **DECIDED (M, 2026-10-02): claims by the wallet that created the launch and by all fee recipients count** (R-CR-1b, R-CR-7). Defaults inside it (change on request): its buys don't count; it follows a recovery of its own address; a CTO hands it to the winner; on identity launches only the identity's claims count; no Safe setter |
| **DEC-3** | Safety windows in blocks or seconds (audit, critical) | **DECIDED (M, 2026-10-02): blocks everywhere** for the crank and bond windows (the 3-second anti-snipe surcharge, R-HOOK-5, is unchanged). Bucket refill 1,200 blocks; bond refresh ~120 / ~1,200 blocks; shared bond price age in blocks. Block-time risk accepted in §15 |
| **DEC-4** | Lock lane: permanent sink now, or a real lock with unlock/vesting in Portal 9 | **Lane part DECIDED (M, 2026-10-10; §0.21 item 10): neither: the lock lane is removed** (no buyback-and-lock; built on `portal9/lane-removal`). ~~The vault part (an optional dev-supply lock at launch) stays PENDING.~~ **Vault part DECIDED and built (v2.30, §0.22):** the in-house `ArgusV6VestingVault` (G1: this line builds it; Redbullish out) holds the optional, partial dev lock of the opening buy (§5 step 12) and any later ERC-20 lock under the same rules (§6.13, R-VV-1…R-VV-13). ~~PENDING REDESIGN (owner, 2026-10-10): the lock lane is being removed from Portal 9 (buyback-and-lock dropped; burn, LP and holder / creator distributions stay); the vault is re-scoped to an optional dev-supply lock at launch (per-launch schedule within limits; beneficiary fixed forever per lock); design doc to follow on another branch (§0.21 item 9). The decision below is not current.~~ ~~**DECIDED (M, 2026-10-02): a real lock, through a vault built to Redbullish's interface. Portal 9 is not complete until the vault is** (R-LV-1). **OPEN inside it, owner Redbullish:** the interface (deposit call, per-launch terms, recipient, dividends, address, events; R-LV-1 items 1–6). Portal 9 codes against a placeholder interface and a mock until then. The permanent sink is dropped.~~ **OPEN (owner), v2.29 (§0.21):** ~~the vault is being redesigned as an in-house vesting vault; schedule and redirect rules pending~~ superseded by the PENDING REDESIGN note above |
| **DEC-5** | Identity providers at launch | **DECIDED (M, 2026-10-02): X + GitHub at launch**; Instagram, Facebook and TikTok are added by the Safe as their app reviews pass. Adding one needs no contract change (add-only list, R-ID-1); the signers must also support it off-chain |
| **DEC-6** | Per-launch contract verification approach | **DECIDED (M, v2.12): manual Etherscan submission** of the Portal 9 contracts; Etherscan's automatic similarity verification covers each launch. No verification service, no keeper module (a future option). **No contract logic depends on it**, but one thing must be fixed before deploy because bytecode can't change afterwards: a reproducible build (pinned compiler and settings, published standard-JSON inputs, the CBOR metadata hash kept in the bytecode so ~~Sourcify~~ Etherscan can give exact matches). **v2.29 (§0.21 item 4):** the Etherscan team handles verification after a one-time manual handover; Sourcify is dropped |
| **DEC-7** | Which pools the bond refresh reads (gas on the swap path) | **DECIDED (M, 2026-10-02): one shared bond price per quote**, read from the quote's primary pool and reused by every launch on it (R-QR-7) |
| **DEC-8** | Price-pool changes: instant (M's earlier ruling), or a delay for the bond path | **DECIDED (M, 2026-10-02): instant.** Accepted in §15; the change clears the shared bond price (R-QR-4, R-QR-7) |
| E1a | Reference type and `MAX_STEP` | **DECIDED (v2.15, confirmed by P4):** rate-limited reference tick (R-HOOK-8), `MAX_STEP` 10 (follows DEC-1) |
| E1b | K and `MAX_MOVE` | **DECIDED (v2.15, confirmed by P4):** `MAX_MOVE` 100 (must be ≤ the smallest `CAP` = 100.5), `K = MAX_MOVE / MAX_STEP` = 10. `MAX_DRIFT` and the "180 ceiling" are retired |
| E1c | Crank size cap | **DECIDED (v2.15, confirmed by P4):** the 1% depth cap is removed (it never bound in Andrew's tests). Size = min(budget, move-fit, room, bucket) |
| E1d | Parameters fixed or Safe-tunable | **DECIDED:** fixed (immutable). θ and `CAP` per launch from its immutable taxes |
| E1e | Per-swap gas added by the reference | **ANSWERED (v2.19/v2.21):** `refTick` in the existing slot (R-HOOK-8): 657 gas legacy (P1c), 430 via-IR (P1d-2), target < 5k |
| E1f | `MIN_FILL_BPS` and `minCrankRaw` | **DECIDED (v2.15, confirmed by P4):** 50%; ~$1 equivalent per quote, snapshotted at launch |
| E1g | One combined buy crank | **DECIDED (P4a v2.13, confirmed R10c v2.17):** one `ArgusV6LaneExecutor` (R-EX-0): **BUY group = burn** (one swap, tokens to `0x…dEaD`), LIQUIDITY group separate, **a shared anchor and one bucket level per group** (v2.14, P4b F-1). 17,465 bytes runtime (via-IR, after the lane removal; 19,898 at R10c); no F5 split. ~~BUY group = burn + lock in one swap, LIQUIDITY group separate, shared anchor and bucket. 19,898 bytes runtime (via-IR); no F5 split. The lock leg's final shape still follows the vault interface (R-LV-1)~~ (the lock leg removed 2026-10-10, §0.21 item 10; "shared bucket" superseded in v2.14) |
| E1h | Re-check of the crank rules | **PARTLY CLOSED (v2.5):** the audit's 58 fork tests reproduced the one-block result and the ≈10-min floor for option C, found 9 rule bugs (fixed) and the JIT dependency (gate now required). ~~Closes fully when P4 reproduces it on the real contracts~~ **CLOSED (v2.17):** P4 reproduced it on the real contracts (R10 fork attack suite, R10b per-group levels, R10c real Portal) |
| E1i | Buyback bucket | **DECIDED (v2.15, P4), required:** quote-metered, per launch, `CAP` = θ/2, refill `CAP` per 1,200 blocks (R-EX-2). The θ/2 size and the 10-min window can still be tuned at P4 |
| E1j | Outside-liquidity gate | **DECIDED, required** (deployment condition). `msgSender()` confirmed on Arc's PositionManager (`0xd737d0c7`). Only 11 of 2,309 Portal 8 pools ever had an outside add ($600.60 today) |
| ID1 | Identity signer set | **DECIDED: 2-of-3 independent signers** (R-ID-3): three independent signing services, one key each, on separate infrastructure, so 2-of-3 means two breaches (M's I4 ruling, RULED 2026-10-15, confirmed 2026-10-16; AF-01, AF-70). One of the three is the backup key (`identityColdSigner`), which does not sign in normal operation; a claim it signs alerts (R-ID-11, DR-S-29). **Open for Potato:** the three services and their addresses (inputs, added last; the preflight refuses until they are filled). The claim monitor's alerts go through the keeper's webhook, and the cold-key flag and the signer-log reconciliation are owned by whoever runs the services (AF-34). ~~**v2.27, option A (M, 2026-10-06; §0.19 item 11):** Potato's one signing service holds 2 of the 3 keys and the third is held cold; the Safe can split them across independent services later (`setSignerSet`). Was "2-of-3 independent signers". **OPEN for Potato / team:** the signing service's infrastructure, the cold key's holder (deploy input) and who runs the claim monitor.~~ ~~**OPEN (owner), v2.29 (§0.21):** option A versus independent keys, GOV-02, the `identityColdSigner` input and the R-ID-11 monitor scope~~ (option A withdrawn in v2.31; this row restated 2026-10-21, run A7, §0.24) |
| CTO-A | `SPLIT` activity rule (v2.3) | **DECIDED (M, 2026-10-02):** activity by **any one** current leg keeps the launch active |
| CTO-B | Does a payout change (recovery, approved request, CTO) restart the inactivity window? | **DECIDED (M, 2026-10-02):** yes, the new payee gets a fresh 3 days |
| CTO-C | Signed heartbeat (EIP-712 + ERC-1271) | **SHIPPED (P2a; v2.21):** `heartbeatBySig` (DEC-2 is decided; a contract payee can sign but not call) |
| PS1 | Day-1 price readers | **DECIDED (v2.5, M: no Chainlink):** v3 TWAP, Aero Lite TWAP, v4 current-price cross-check; `Chained` / `Median` over pools. Routes in R-QR-4 |
| E3a | Who holds the 6909 claims | The escrow (and the router) |
| E3b | Payout called inside another unlock | Redeem directly with `burn` + `take` (the deltas net to zero). The PoolManager answers `exttload` and the lock slot reads zero outside an unlock (audit). **v2.27 (§0.19 item 1):** the burn-then-take fork test passes on Arc's PoolManager (P1b, §0 item 9: `test_fork_E3b_burnThenTakeInsideOneUnlock_EURC` / `_USDC`); the earlier "still needed" is stale |
| E3c | Redemption size | Shortfall only |
| E3d | Treasury → router | `pushTreasury` 6909 transfer; the router redeems |
| E3e | Max tokens per identity claim | 50 |
| F5 | Sizes and launch gas | **ANSWERED (v2.13):** the executor is one contract (P4a); the Portal fits with `ArgusV6LaunchMath` + via-IR; the launch-gas ceiling is in §9.2 |
| X1 | Router `buybackBps` bounds | **ANSWERED (P1a, v2.10):** 0–10,000, not narrowed |
| X2 | DEX factory list for day 1 | **ANSWERED:** 33 factories assessed (audit `F_AMM_FACTORIES.md`). Price venues: Uniswap v3, Aero Lite, v4 (R-QR-3). `markPool` adds Uniswap v2 (R-LC-3) |
| X4 | Price sources on Arc | **ANSWERED:** a deep pool exists for all six token quotes (R-QR-4). Chainlink feeds exist for EURC, BTC, ETH and XAUM but are not used (M); none for ARGUS or GBPA; no equity feeds |
| X3 | Deterministic deployer to use on Arc | **ANSWERED:** the canonical CREATE2 deployer `0x4e59b44847b379578588920ca78fbf26c0b4956c` is present (§10) |
| Q-28-1 | F1: the R-QR-3 guard reserves no gas for the R-QR-7 bond write after a read (§0.20 item 4) | **CLOSED (v2.29, M, Delta D1 I5):** `MIN_PRICE_READ_GAS_CAP` = 150,000 is enforced on chain. Was: ~~**OPEN (Potato decides).** Interim: the Safe keeps `priceReadGasCap` ≥ 150,000. Proposed fix, not applied: reserve the write in the `_read` guard, or check `gasleft()` before the `SSTORE` and return `ok = false`~~ |
| I7 | Bond-latch timing (I-15): add `confirmBond()`? | **ACCEPTED RISK (M, 2026-10-10; §0.21 item 8): no `confirmBond()`.** ~~OPEN (owner), v2.29 (§0.21). Pending a ruling.~~ The Delta D1 reserve (186,000) moved the latching-swap gas threshold to about 525,000 (about 542,500 at R2-C-2's 204,000, §0.22 C10); §15 "Live-USD bond" |
| K-FB | The keeper's `eth_call` fallback versus §8.4 | **DECIDED (M, 2026-10-12, final; DR-K-13):** an `eth_call` fallback to the mandatory `eth_simulateV1` preflight (DR-K-02) is allowed **only as a degraded mode with a critical alert, never as normal operation** (as built in PR #145, `1000dcd2`, `b0e5c962`). ~~OPEN (owner), v2.29 (§0.21).~~ |

## 14. Traceability — Portal 8 audit → Portal 9
| Finding | Disposition | Where |
|---|---|---|
| HOOK-01 (High) | Fixed | R-HOOK-2 |
| GOV-02 (High) | **Reduced and accepted** (v2.4/2.5): a 2-of-3 signer set authorises identity payouts with no limits; the Safe can change and pause the set. Portal 8's O1 attest module is still enabled (§11). **v2.27 (option A, §0.19 item 11):** at deploy one service holds two of the three keys; this acceptance was given on an independent set, so the external auditor is to be told (M 2026-10-07, Q-27-4: Potato commissions the audit; the audit package's GOV-02 text carries a note on option A). ~~**OPEN (owner), v2.29 (§0.21):** GOV-02's treatment is under review with the signer arrangement~~ **v2.31 (AF-70): reduced and accepted on an independent 2-of-3 set (three services, M 2026-10-15); the option-A note is withdrawn from the audit package** | §6.10 (R-ID-3), §15, O1 |
| HOOK-02, PORTAL-03 | Fixed: 6909 booking; seed replaces the forced buy | R-HOOK-3, R-POR-6 |
| HOOK-03 | Trading brick removed; payout-side blocklist accepted (AR-5); independent legs | R-HOOK-3, R-ESC-4, R-FR-2 |
| PORTAL-01 | Fixed: opening buy taxed | R-HOOK-4 |
| PORTAL-13, HOOK-04, AR-4 | Accepted (AR-3, AR-2, AR-4) | §15 |
| ESCROW-01 | Fixed | R-ESC-1, R-TOK-3 |
| ESCROW-02, ESCROW-06, GOV-05, EXEC-07 | Removed with payout ≠ quote | §4.1 |
| ESCROW-03 | **Fixed (v2.19, R15a Q2):** the token excludes its own address at construction; other contract addresses remain the sender's loss; DEX pools via `markPool` | R-ESC-9, R-TOK-1, R-TOK-4, R-TOK-5 |
| ESCROW-04 | Fixed | R-POR-11 |
| ESCROW-05, HOOK-11 | Fixed | R-HOOK-3, R-HOOK-6 |
| EXEC-01, EXEC-05, EXEC-03, EXEC-02 | **Redesigned; DECIDED (confirmed by P4 on the real contracts, v2.15 / v2.17)** (§13). Fork-reproduced in the 10-02 audit: one block safe; multi-block floor ≈10 min; gate required | §6.14 (R-EX-0…5), R-HOOK-12, R-LCK-2 |
| EXEC-06 | Design constraint (executor params fixed at deploy) | E1d |
| CREATOR-01 | Rebuilt: CTO desk; Safe recovery power accepted | §6.9, §6.11 |
| CREATOR-02 | Superseded (v2.3; v2.6): payee set + creator of record's claims + on-chain `lastActive` (self-claim, heartbeat) + off-chain buy check | R-CR-1b, R-CR-7, R-CTO-4, R-CTO-7 |
| CREATOR-03 | No splits for identity launches | R-CR-1 |
| CREATOR-05 | Reopened under C; closed by EIP-712 + nonce + expiry | R-ID-3 |
| CREATOR-06/07/08/09/10/11 | Fixed / not applicable (no proposals; applicant applies; reserved checks; lapse; canonical providers) | §6.9–§6.11 |
| HOOK-06 | Fixed | R-HOOK-7, R-POR-5 |
| PORTAL-02 | Removed: there is no on-chain KOTH | R-HOOK-7 |
| HOOK-07, PORTAL-06 | Fixed | R-HOOK-9, R-POR-9 |
| HOOK-08 | Included | R-HOOK-10 |
| HOOK-09, HOOK-05, HOOK-12, PORTAL-07 | Docs / UI / NatSpec | §8 |
| HOOK-13 | UI flag + `markPool` | §8.1, R-TOK-5 |
| PORTAL-04, PORTAL-05, GOV-08, PORTAL-08/09/10/11/12 | Fixed | R-POR-3, R-POR-8, §6.6, R-POR-12 |
| GOV-01 | Fixed: terms hash + deadline + minTokensOut | R-POR-4, R-POR-5 |
| GOV-04, GOV-09 | New Safe; decimals re-check | §7, §5 step 1 |
| GOV-06, GOV-07 | Pricing-only registry; docs | R-QR-5, §11 |

## 15. Accepted risks (signed off by M, 2026-09-28; v2.0–v2.5 items 2026-10-01/02)
- **AR-2** Snipe-listed EOAs may buy from launch block + 1 (often second 0 on Arc).
- ~~**AR-3** The opening buy is uncapped below the bond (up to ~76% of supply).~~ **Struck in v2.32 (J10, DL25; AF-100):**
  the opening buy is uncapped and may cross the bond (R-POR-5).
- **AR-4** The Safe is the final authority on CTOs.
- **AR-5** Circle may blocklist any address. A blocked recipient's own payout reverts; nobody else's does.
- **Safe instant powers** (§7): recovery, reassignment, migration, emergency sweep, router wallets and ratio, fee share.
  Notices are policy, not code. Mitigation: the new Safe's hygiene.
- **Unbounded identity risk (accepted by M, 2026-10-01, v2.4):** claims are immediate and unlimited.
  - A **hacked social account** drains that identity's whole balance in one transaction.
  - **Two compromised signers** can drain every identity balance at once. ~~**Under option A (v2.27; M, 2026-10-06):**
    two of the three keys sit in one signing service, so **one compromised signing service** can sign any identity
    claim, paid immediately with no limit, until the Safe splits the keys (`setSignerSet`).~~ **v2.31 (AF-70): the
    three keys are held by three independent services (M, 2026-10-15), so it takes two breaches, as first written.**
  - There is no cancel window. The only response is the Safe pausing signing after the fact.
  - Mitigations kept: the 2-of-3 **independent** signer set (v2.31; ~~independent only once the keys are split; option A~~), the Safe pause, nonces and expiry, and the claim monitor (§8.2), whose alerts go through the keeper's webhook (AF-34: a first claim to a fresh recipient warns, three identities to fresh recipients within an hour is critical).
  - ~~**OPEN (owner), v2.29 (§0.21):** the signer arrangement behind this entry is under review; the entry stands as
    written until the owner rules.~~ After an incident the Safe rotates the signer set before any unpause (ID-2).
- **Buyback pacing (v2.0):** the buyback bucket caps each launch's buybacks at θ/2 of price impact per ~10 min. On the
  hottest launches, buybacks trail fee income: on Portal 8 data, 1 of 179 launches by up to 43.1 min (2 of 179, up to
  19.2 min, at a $1 keeper cadence; fork, v2.5). An attacker
  willing to hold a position against the market for more than ~10 min can still front-run buybacks, for small
  profits bounded by the bucket.
- **Crank-safety evidence:** the 10-01 re-check was a model. The 10-02 audit's fork tests reproduced the one-block
  result and the ≈10-min floor **for option C only**. P4 must reproduce them on the real contracts.
- **80% revenue to the hot dev wallet** (changeable by the Safe).
- **No creator-initiated rotation without the Safe:** a compromised creator key keeps claiming until the Safe recovers
  it or approves the leg's own change request (R-CR-3b). That request has no waiting period and no acceptance step
  (accepted by M).
- **Revenue:** removing the hidden 1% cuts platform revenue ~30% at the same volume and 30% share (~44% would hold it
  flat). Creator and holder lanes earn half as much on 1%/1% launches. Communicate this to creators.
- **Directed launches:** an identity that claimed from a token and then lost its account can be helped by
  `migrateIdentity` (to its new account) or the Safe's emergency sweep; `reassign` is blocked once claimed.
- **Live-USD bond (R-MCAP-7):** the badge depends on the quote asset's price oracle. A launch can be marked bonded by
  the quote asset rising, not just by buying. The latch is permanent. An oracle outage delays the badge but never blocks
  trading. Swaps near the bond pay extra gas. **v2.29 (I7 accepted, M 2026-10-10; §0.21 item 8; no `confirmBond()`):**
  since the D1 reserve change (186,000) the bond read only runs on swaps sent with a gas limit of **about 525,000 or
  more** (about **542,500** since R2-C-2's 204,000 reserve, §0.22 C10). Wallets that use the node's estimate, and bots, no longer latch, so on launches traded mostly outside the
  Argus site the bonded badge can **lag well beyond one refresh interval**. The bond is a flag and an event only; no
  funds move. The Argus site's swaps carry enough gas to latch.
  **v2.31 (AF-73; `R2 J3`; D-1 RULED, M 2026-10-16: the keeper's bond refresh is OFF at deploy, the longer lag
  accepted).** ~~Wallets that use the node's estimate, and bots, no longer latch~~: the latch condition is **any public
  swap while the shared bond price is fresh** (younger than 120 blocks: the confirming read needs no headroom then),
  **otherwise a read-capable swap of about 542,500 gas or more**. A plain node estimate on a refresh-due swap is about
  425,000 (about 531,000 with a 1.25× bot buffer): neither reaches the read. Measured (Dune query 8949775, the same
  7-day window and method as round 1's 75.6%): **11.4%** of swaps are read-capable; the median pool's share 2.7%; the
  median gap between read-capable swaps **35 s**; **266 s** in the worst tenth of pools; 4,102 of 4,419 pools under
  10% read-capable. So the badge flips on the next read-capable swap after the price crosses the level: about 35 s on
  an active launch (median), minutes on the worst tenth, sooner when an Argus-site trade (804,000 headroom; every one
  latches) passes first. The keeper's refresh (`params.bondRefresh`, one small transaction per non-USD quote about
  every 51 s while a launch of it is unbonded and near its level) makes the first public swap latch; it can be
  switched on later with no redeploy (DR-K-10, Q-19).
- **Single price source for EURC and ARGUS (PRICE-1; AF-02; M's ruling of 2026-10-15, `R2 J2`, confirmed
  2026-10-16; DR-C-60):** each prices from one TWAP pool (band 0), with no v4 cross-check
  (`script/Portal9ArcConstants.sol:122`, `:125`). The cross-check had let anyone block EURC and ARGUS launches for a
  while by pushing the v4 pool off the TWAP (free and repeatable). The cost: one price source per quote. **EURC's
  pool sits at 1.32× its liquidity floor; moving ARGUS's pool 5% costs about $3,289 at the floor.** A manipulated TWAP
  sets the start caps and bond levels of every launch on that quote, and nothing on chain catches it. **Off-chain
  guard (AF-29, CONFIRMED 2026-10-16; DR-K-20):** the keeper alerts (warning, then critical) when an EURC or ARGUS
  TWAP read differs from that quote's spot on a second venue by more than a band set from the deploy measurements;
  the pauser can then `pause()` new launches. The Safe can restore a two-pool route later (`setPricePools`; config
  only, no bytecode).
- **Bond-read reserve on routes of three or more hops (R2-C-2; M, 2026-10-13; DR-C-94):** `BOND_READ_RESERVE` (204,000)
  is sized for single-hop and two-hop Universal Router routes through a Portal 9 pool (the worst two-hop tail 169,752,
  + 20%). A route with three or more hops can have a longer tail after the hook: measured, token → EURC → USDC → ARGUS
  with the Portal 9 pool first, worst **223,732** (at a 500k gas limit; `BondReadMultiHop`, logged, not asserted),
  19,732 above the reserve. If the price registry then uses its whole stipend, that swap runs out of gas and reverts;
  the same swap sent with more gas, or a route of at most two hops, succeeds. No funds are lost (the swap reverts as a
  whole). Accepted; not guaranteed by I-16. **Kept by DR-C-95 (M, 2026-10-13, option D):** the site's routes use at
  most two hops.
- **The Zap's swaps (re-audit RA-C-1, 2026-10-13, session (ai); DR-C-95, accepted: M, 2026-10-13, option D):** the Zap is public class, so its
  launch swap reads the bond, and its tail after the hook is longer than any Universal Router route's.
  - Measured, the reserve each needs (the read failing, so nothing it touched stays warm): a sell paying USDC through
    three real Arc legs **841,554** (wallet estimate 1,245,155), through one leg 442,841; a sell delivering the
    constituents 236,029; a buy (the launch swap last) 198,995.
  - At 204,000 such a sell reverts when the registry uses its whole stipend: 40 of 71 gas limits from its estimate to 3M,
    for the three-leg sell. ~~The same sell succeeds with a working registry, or with enough gas.~~ **v2.31 (AF-60,
    `R2 J8`; DR-C-97): the real condition is a gas band, not only a burning registry.** A Zap sell on a refresh-due
    launch can revert when its gas limit lies within about one bond read's cost below its full cost (the read runs and
    the sell's tail is left short), even with a working registry. `R2`'s `Review2ZapSellBand` did not reproduce it
    with a working registry over 241 limits (one-leg and three-leg); with enough gas the sell succeeds.
  - No funds are lost.
  - Covering it computes a reserve of 1,010,000, above M's 350,000 stop.
  - **Accepted (DR-C-95, M, 2026-10-13, final: option D):** every Zap sell is an accepted limit of the 204,000 reserve
    (a revert, never a loss of funds). Zap buys (198,995) are covered, but without the 20% margin: a thin-margin case
    (M, 2026-10-14). The mitigation is off chain: **the site sends every Zap call, buys included, with a gas limit of at
    least 2,300,000** (the level at which the worst three-leg sell completes against a registry that burns its stipend)
    and keeps Universal Router routes through a Portal 9 pool to at most two hops. A wallet or bot that calls the Zap
    with less gas can see the revert.
- **Uniswap v4 protocol fee:** the PoolManager's protocol-fee controller (not Argus) can set a protocol fee of up to
  0.1% on a swap's input currency — the launch token on sells. Argus cannot prevent it. Monitor it, and disclose it if
  it is ever enabled on Arc. **v2.29 (§0.21 item 7):** it is outside the hook's control: the hook overrides only the
  LP fee (to 0, R-HOOK-1), so a protocol fee would be charged on top of the creator's tax (G1).
  **v2.30 C9 (M, 2026-10-12, final): it is ENABLED ON ARC; DISCLOSE and MONITOR.** Arc's PoolManager
  (`0x8366a39CC670B4001A1121B8F6A443A643e40951`) has had a protocol-fee controller,
  `0x2f2bd3F43880b9644211f16d861b0672aaB23782`, since block **24,430,314** (2026-10-05); it set fees of **125 to 1,000
  pips per direction** (up to 0.1%) on Arc pools (19 `ProtocolFeeUpdated` in 24,430,314–24,730,313; then 3 more to block
  25,673,989, 400–500 pips, on three hookless static-fee pools, none a Portal 9 or Portal 8 pool: session log (ad),
  `DISCLOSURES.md` D-1). Measured on a Portal 9 pool at 0.1% /
  0.1% (`test_fork_v4ProtocolFee`, EURC, both orderings): a buy's tax is unchanged and the buyer receives ~0.096% fewer
  tokens; a sell's tax falls 2,476,288 → 2,471,340 raw and the seller receives 147,049,466 → 146,955,454 raw. The
  disclosure for the site and the launch docs is `docs/portal9/DISCLOSURES.md` D-1; the monitor is the keeper's alert
  on any `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool (§8.4b).

- **No launch-price limit (v2.5, M):** the protocol sets no limit on the launch price beyond R-QR-3's rules. A held or
  stale price on a single-pool quote, and a thin quote moved by the launchpad's own demand, are not checked on-chain.
- **Instant price-pool change (v2.5; DEC-8 decided instant by M, 2026-10-02):** the Safe can change a quote's price
  pools at once. A wrong source would mark every unbonded launch on that quote "bonded", permanently. With the shared
  bond price (R-QR-7) this reaches every launch on the quote at its next refresh. The 24 h bond-path delay was offered
  and declined.
- **Creator of record keeps a launch CTO-proof (v2.6, DEC-2, M):** the launching wallet can block CTO indefinitely with
  a free claim every 3 days, even after it handed the fees to another wallet that has gone quiet, and even if the
  launcher key is compromised (it still cannot take fees: claims pay the payees). Only a CTO, or a recovery of that
  same address, moves the creator of record. **v2.29 (I3, accepted; §0.21 item 3):** R-CR-1b's follow rules do not
  cover this non-payee dead end; the remedy is the Safe moving the payee with `recoverLeg` on request (R-CR-3).
- **Contest griefing (v2.29; IA2 Q4, §0.16; §0.21 item 7):** a 10% holder can keep a CTO from being approved by
  re-applying after each rejection, since two open applications make the token contested and `approve` reverts
  (R-CTO-4, "nobody wins"). A griefer ~~pays~~ locks **one extra 10% deposit per round** (returned on the rejection)
  **and, since v2.32 (AF-102), pays the fee: 250 USDC per round**, kept and credited to the router. The Safe resolves a round with one
  **batched transaction: reject** the griefer's application, **then approve** the legitimate one.
- **Snipe list keys on `tx.origin` (v2.29; §0.21 item 7):** a snipe-listed origin is SURCHARGE-ONLY while the window
  is live (R-HOOK-4). If a **bundler** (or any relaying origin) is listed, **everything it carries** is exempt from
  the surcharge, whoever the user is. The snipe list is the creator's choice (§5 step 3).
- **ARGUS taxes transfers through its own v3 pool (v2.29; §0.21 item 7):** that pool is on the Zap's whitelist, so a
  USDC/ARGUS basket's Zap sell does not end in USDC: it delivers the constituents (R12 Q6, R-BSK-5, §8.1).
- **FEES-7 and FEES-4 (v2.29; §0.21 item 5):** accepted by M as Low / Info and skipped (2026-10-07); no change.
- **Gas and seed share one USDC balance:** a launch that spends the whole balance reverts. The site sets no gas
  reserve aside today (§8.1 SHOULD: warn when the launch would leave under ~$0.10 for gas).
- **The lane executor has no pause:** a fault in it reaches every launch. Guarded by testing and audit alone.
- **`minCrankRaw` is fixed in quote units at launch**, so its dollar value drifts with the quote's price. Sub-floor
  budgets on dead launches stay unspent.
- **A blocklisted escrow freezes its launch's lanes (v2.20, R14 Q1; AR-5):** if a quote's issuer blocklists a launch's
  escrow, that launch's executed cranks revert in `drawBudget` and its lanes stop; the keeper's simulation skips it.
  Swaps and every other launch are unaffected.
- **HOOK-11 clamp edge (v2.20, R15b Q4):** when `reclassified > fee`, the clamped excess stays in the escrow and is also
  counted in `totalReclassifiedRaw`, so `receipts()` can over-count by that excess (whole wei). It needs ~1e11 carry
  retirements to reach; bounded and pinned by a test.
- **Arc's WETH depends on Circle's USDC blocklist (v2.21, R18 Q2; AR-5):** WETH's transfer checks `USDC.isBlacklisted`,
  so an address Circle blocklists cannot move WETH either; on a WETH launch this is the same case as a blocklisted escrow,
  router or payee.
- **A stray at the Zap goes to the next caller (v2.22, R16a Q6):** a launch token sent to the Zap outside a zap is the
  sender's loss; the next zap returns it to its caller, so the Zap ends every transaction empty (I-14).
- **Basket constituent issuer risk** (R-BSK-7): an issuer blocklisting a basket freezes its mint and redeem. **v2.16:** an issuer blocklisting the FeeRouter leaves that basket's fee tokens in the router (retried on every `distribute`, never split as basket tokens).
- **A refused launch on a migrated-away identity key burns its gas (v2.17, R11c):** the Portal has no pre-check, so
  the launch reverts at §5 step 9 after ~10.3M gas. The site and relayers simulate first (§8.1); only a key migrated
  between simulation and inclusion is hit, and only the sender pays.
- **Pump-and-hold is delayed, not removed:** an attacker willing to hold a pump for hours can still extract a small
  profit from buybacks (fork: +296 USDC after 2 h at a 16% budget).
- ~~Lock-vault dependency (v2.8, DEC-4, M): PENDING REDESIGN (owner, 2026-10-10): the lock lane is being removed and the vault re-scoped to an optional dev-supply lock at launch (§0.21 item 9); this entry is not current. Portal 9's schedule now depends on Redbullish's vault interface and build. A bug in the vault reaches every Portal 9 launch's locked tokens; it is in Portal 9's audit scope (P6). OPEN (owner), v2.29 (§0.21): the vault is being redesigned as an in-house vesting vault; this entry is not updated.~~
- **Vesting vault (v2.30, §0.22, §6.13):** no external dependency (built in house, G1). A bug in the vault reaches every lock in it, the launch dev locks included; it is in Portal 9's audit scope (P6), with unit, fuzz, invariant (V-1…V-4, VV) and mutation evidence (the vault list 57 of 57 killed with 1 equivalent; the dev-lock list 16 of 16, `tools/mutate/mutants/devlock.json`, last run in `RESULTS_BOND_RESERVE.md`; its first run, 17 of 17, included P23r, which moved to `portal.json` in V5 (`docs/portal9/V5.md`); `docs/portal9/audit/mutation/vesting-vault/RESULTS.md`).
- **Fixed beneficiary (decision 3; E4, accepted):** a lock's beneficiary can never change. If it becomes unusable (lost keys, or a token that blocklists it, e.g. a USDC lock), its tokens can never be released to anyone; no redirect exists. The site discloses this before signing (E4, E19).
- **Outside the vault's isolation guarantee (§6.13 R-VV-2, R-VV-5, R-VV-7):** negative-rebasing tokens, tokens that charge the sender extra on transfer out, and blocklisting tokens. For those, isolation among locks of the same token can fail or a release can revert; `release` and `sweep` re-read `lockedTotal ≤ balance` after every transfer and revert rather than cross the locks. Argus launch tokens have no transfer fee and no blocklist.
- **Non-Portal-9 tokens' dividends become surplus:** a token that does not exclude the vault (e.g. a Portal 8 token) keeps accruing dividends to it; they arrive as surplus above `lockedTotal`, recoverable only by the Safe's `sweep`. `exclusionStatus(token)` lets the site warn before such a lock.
- **Forfeits reported as dividends (v2.31, AF-77; open reporting item, M's I11 ruling, "fix later"; DR-S-24):** the
  DefiLlama fees adapter labels forfeits as dividends; on chain they go to the platform. Reporting only: no funds
  move differently; the adapter is corrected later.
- **Double-entry-point tokens in the vault (v2.31, AF-62, `R2 J8`; accepted as Info, CONFIRMED 2026-10-16; DR-C-99):** `lockedTotal` is keyed per token address (`src/ArgusV6VestingVault.sol:84`) but such a token's two addresses share one balance, so the Safe could sweep locked tokens through the second address (`:183-189`). Only the Safe can sweep (the owner's rule); Portal 9 launch tokens have one entry point; the case is a third-party token locked through the site's "Lock tokens for any token", whose copy warns. Documented in the vault doc §5.2.
- **Rebase and reflection yield on a locked token (v2.31, AF-63; accepted, CONFIRMED 2026-10-16; DR-C-100):** a positive rebase or a reflection raises the vault's balance above `lockedTotal`; the lock pays only its `amount`, and the excess is surplus the Safe can sweep. The same reach as AF-62 (third-party tokens, the Safe only); documented in the vault doc's surplus list and the "Lock tokens" copy.
- **Late schedule refusal (E9, variant 1c):** the Portal does not pre-check the dev-lock schedule. A malformed schedule reverts the whole launch at step 12, after the deploys and swaps, not before (R-POR-3: "where possible"); it costs the sender gas, never funds. The site calls `checkSchedule` before signing.
- **Permissionless release (E7):** anyone can make a beneficiary receive a vested tranche at a time it did not choose. For a Portal 9 token, the received tokens earn dividends from the next transaction (IA-F2's deny-by-default rule; "vault releases" below).
- **Block time (DEC-3, M chose blocks, 2026-10-02):** every window is a block count and immutable. If Arc's blocks get
  faster, each window shrinks in real time: at 0.25 s blocks the buyback bucket refills about twice as fast (buybacks
  can lift the price twice as fast, and the ≈10-min pump-and-hold floor falls to ≈5 min), and the bond refresh runs
  twice as often. Slower blocks do the reverse. Seconds for the long windows were offered and declined.

- **V-A-03 — uncapped inflow list (IA-F2; handoff §4):** deduplication removes repeat entries but not the linear
  cost per distinct inflow holder on each later accrual in the same transaction: about 2,232 gas per holder
  (the recorded 500-holder later swap totals about 1.2M gas, roughly 1.116M above its 86,685 baseline). A batch creating n inflow holders and then
  making k accruals pays approximately k × n × 2,232 gas; an estimate omitting the list can run out of gas.
- **V-A-05 — eligible lenders:** unmarked v2/v3 pools and non-markable lenders remain eligible holders.
  Their loans are not inflow; a borrower earns the lender's displaced share, not other holders' shares.
  For an unmarked pool this can displace the router's future `poolForfeitRaw`. Protection depends on `markPool`.
- **Deny-by-default consequence (IA-F2):** tokens received from any excluded address earn nothing on later
  accruals in that transaction and earn fully from the next transaction. Desk refunds, router withdrawals,
  PositionManager sweeps and vault releases follow the same rule as pool withdrawals; flags 2/3 are labels only.
  **IA2 Q7 (recorded for the post-verify bump, written in v2.27; §0.19 item 15):** in particular, a launch's
  opening-buy recipient counts as inflow for the rest of the launch transaction: if a snipe or any taxed swap with a
  dividend slice ever ran later in that transaction, the recipient would not earn on it. Today nothing does: the
  opening buy is the launch's last swap (§5 step 12).
- **V-A-06 / IA3-008 — distinct vault issues:** V-A-06's possible same-transaction vault hop is closed by the
  token's deny-by-default rule. ~~This does **not** close IA3-008: a vault deposit increasing the executor's launch-token
  balance can revert `_lock`; that Info finding remains carried to the real vault/lock-leg review before deployment.~~
  **IA3-008 is closed by removal (2026-10-10, §0.21 item 10):** the lock lane and `_lock` are gone; the executor never
  calls a vault.
- **V-A-08 — fork PR CI:** a fork-origin PR can show a green fork job with no tests executed because the secret
  is unavailable. This is accepted workflow behavior, never fork execution evidence (handoff §4).
- **N6 — locker wording:** the implementation includes `DECREASE_LIQUIDITY(0)` and `TAKE_PAIR`; the zero decrease
  preserves principal. R-LCK-1 above reconciles the previously overbroad no-fee-collection wording (IA-V-B).
- **N7 — zero snipe-list address:** `address(0)` is accepted after IA1-003; it cannot match `tx.origin`, so it adds
  no exclusion. Accepted behavior (IA-V-B, IA-F1, handoff §4).
- **Fork-only mutant evidence (IA-M2; handoff §4):** zap mutants Z3–Z9, Z13 and Z16 are killed by fork tests;
  their offline killers remain a coverage gap, not surviving mutants in the recorded full mutation campaign.
- **Fork gas variance (IA-M2; handoff §4):** the basket's suite and isolated rerun differ by +4,420 gas.
  Record the variance rather than silently choosing the smaller measurement; use the isolated per-transaction
  column for the gas gate and retain margins.

---

## 6.15 USD market-cap anchoring (v1.2 — M, 2026-09-28)
**What:** every launch starts at the **same USD market cap**, and "bonded" means the **same USD market cap**, whatever
the quote asset. Portal 8 sized these per quote in quote units (2,500 → 45,000 on USDC), so a cirBTC or ARGUS launch's
real dollar start and bond drifted with those assets' prices.

- **R-MCAP-1 MUST.** Portal immutables `START_MCAP_USD` and `BOND_MCAP_USD` (1e18-scaled USD). They are **hard-coded**:
  no setter, and changing them means a new Portal.
  - Values: **$2,500 start, $45,000 bond** (Portal 8's live USDC economics). **DECIDED (MC-1).**
  - KOTH is **not on-chain** in Portal 9 (front-end badge only, §8.1).
- **R-MCAP-2 MUST.** At launch (§5 step 7b), `P = priceUsd(quote)`: $1 for USDC; the quote's price source (R-QR-3) for
  a token quote; the sum of
  constituent value for a basket (§6.16).
  - `startFdvQuote = START_MCAP_USD / P` and `bondFdvQuote = BOND_MCAP_USD / P`, converted to ticks with the existing
    `ArgusV4Curve.tickForFdv` and snapped to spacing 200.
  - Rounding: the start tick rounds so the launch never opens **below** `START_MCAP_USD` at the launch-time price.
  - Result: a $2,500 start and $45,000 bond on USDC, EURC, cirBTC, ARGUS or a basket alike, within one tick-spacing.
- **R-MCAP-3 MUST.** The **bonded flag** is **(B) live USD** (M, 2026-09-28). The option analysis is kept below for
  the record; the spec is R-MCAP-7.
  - **(A) Not chosen — fixed at launch.** `tickBond` is computed once at launch (R-MCAP-2) and latched exactly as today
    (R-HOOK-7).
    - Cheap: one tick compare per swap, no oracle in the hook.
    - Deterministic, and it cannot be gamed through the quote's price.
    - The trade-off: if the quote asset later moves (e.g. ARGUS doubles), the real USD mcap at the bond moves with it.
  - **(B) Live USD.** The hook marks bonded only when `spot mcap × current priceUsd(quote) ≥ BOND_MCAP_USD`.
    - (Superseded by R-MCAP-7: there is no band; a cached level is refreshed on traded pools.)
    - It adds an oracle read to the hook.
    - The badge can flip on quote-price moves alone.
    - The price pools' own protections (TWAP window, liquidity floor, two-pool band) bound manipulation.
- **R-MCAP-4 MUST.** The bond is a **flag and event only**. There is **no migration action**: the whole supply is
  already locked from launch, as one **single-sided** position from the start tick (not full-range: 0 of 2,309
  Portal 8 positions are full-range). **DECIDED (MC-3)**: no migration or LP move at bond.
- **R-MCAP-5 MUST.** The Safe can no longer re-size a quote's economics, which removes most of GOV-01's re-pricing
  vector. The price source still matters and is covered by `termsHash` and `minTokensOut`.
- **R-MCAP-7 MUST.** Live-USD bond — **fix (a), cached bond level** (M, 2026-09-30). The bond is **always exactly
  $45,000 of market cap at the current quote price**, confirmed at the moment it latches against the shared quote
  price (R-QR-7) refreshed within the last near-bond interval (v2.6).
  - **Stored per hook:** `bondTickLive` — the pool tick at which market cap = `BOND_MCAP_USD` at the last-read quote
    USD price — plus `bondTickBlock`.
  - **Every public-class swap (R-HOOK-7):** one comparison of the **block-opening tick** against `bondTickLive`. There
    is no oracle read on this path. Using the block-opening tick means a buy-and-sell round trip in one transaction
    cannot earn the badge; the price has to be held across a block boundary.
  - **Refresh:** the first public swap after the refresh interval reads the **shared bond price**
    `bondPriceUsd(quote, interval − 1)` (R-QR-7, v2.6; **v2.12, P1c Q-C3:** `interval − 1`, so a stored price is reused
    only while it is younger than one interval and the level never lags by more than one interval) and recomputes
    `bondTickLive`. If another launch or a keeper has already refreshed that quote within the interval, no pool is read.
    **v2.12 confirmations (P1c Q-C4, Q-C5):** "within 4× of the bond level" means the block-opening tick is within
    ln 4 / ln 1.0001 ≈ 13,863 ticks below the cached level, or at or past it; `refreshBond()` refreshes only, never
    latches, and respects the interval.
    - The interval is adaptive: ~1 min while the price is within 4× of the bond level, ~10 min when it is further away
      (even a 4× quote move could not bond it). These are **block counts (~120 / ~1,200)** (DEC-3, decided by M 2026-10-02).
    - Anyone may call `refreshBond()` (same rules, same cost) — optional for keepers.
  - **Latch:** when the comparison says "at or past", the same swap confirms against the shared bond price, refreshed
    first if it is older than the near-bond interval (~1 min; v2.6; **v2.13, P1d Q-D9:** the same `interval − 1` maxAge as the refresh). The price is itself a TWAP, so this adds at most
    one interval of lag. It latches
    `bonded = true` only if `1B × tokenPrice(openingTick) × bondPrice(quote) ≥ BOND_MCAP_USD` (the shared price, R-QR-7), and emits
    `Bonded(poolId, tick, mcapUsd, quoteUsdPrice)`. A stale cached tick level can therefore never cause a false bond by itself (the confirming price is at most one
    near-bond interval old, v2.6), and a stale level that is too high self-corrects at the next refresh. **The latch is permanent** (Portal 8 semantics).
  - **No band.** It works whether the quote goes up 10× or down 90% (fixes the review's >3× gap).
  - **USDC launches** never read an oracle: `bondTickLive` is fixed at launch.
  - **After `bonded = true`, the hook never reads the oracle again.** The bond check is skipped entirely.
  - **Fail-safe:** an oracle failure (revert, bad data, gas stipend exceeded) keeps the old level, skips the latch, and
    **never reverts the swap** (I-16).
    - **v2.29 (Delta D1 I14; §0.21 item 1b):** the hook keeps `BOND_READ_RESERVE` = **186,000** gas back from the
      bond read (`BOND_READ_GAS` 600,000), up from 60,000: the measured worst tail after a real read is 154,884 gas
      (Arc fork, an EURC sell through the Universal Router; `DELTA_D1.md` "I14") + 20%. At 186,000, even a registry that
      hands back only the reserve never reverts the swap. A swap sent with less than about **522,500 (buy) / 525,000
      (sell)** gas skips the read (was ~390,000). The site's headroom becomes `BOND_READ_GAS + BOND_READ_RESERVE` =
      786,000 (site branch).
    - **v2.30 C10 (M, 2026-10-12: re-measure and bump; §0.22 C10):** `BOND_READ_RESERVE` = **187,000**. The tail
      moves with the deployed addresses; measured over 24 CREATE2 layouts with the token on each side of the quote
      (`BondLatchGasSweep` `tailLayouts_*`), the worst is **155,214** (the token as currency1; 154,884 as currency0; the
      same in every layout), × 1.2 = 186,257, rounded up to the next 1,000. A swap sent with less than about
      **525,000** gas (buy and sell, on the 2,500 grid) skips the read. The site's headroom is `BOND_READ_GAS +
      BOND_READ_RESERVE` = **787,000**.
    - **R2-C-2 (M, 2026-10-13, final: option A; §0.22 C10; DR-C-94):** `BOND_READ_RESERVE` = **204,000**: the worst
      two-hop Universal Router tail (169,752: the Portal 9 pool first, a sell token → EURC → USDC, token = currency1,
      450k) × 1.2 = 203,703, rounded up to the next 1,000. Covered by ≥ 20%: single-hop and two-hop routes through a
      Portal 9 pool, the pool first or last, both token orderings. Three or more hops are not guaranteed (§15). A swap
      sent with less than about **542,500** gas (buy and sell, on the 2,500 grid) skips the read. The site's headroom
      is `BOND_READ_GAS + BOND_READ_RESERVE` = **804,000**.
    - ~~**OPEN (owner), v2.29 (§0.21): I7, I-15 and the bond-latch timing** are pending a ruling on adding
      `confirmBond()`. Until then the latch rule above stands as written; the D1 reserve change moved the gas
      threshold for a latching swap to about 525,000.~~ **v2.29 (M, 2026-10-10; §0.21 item 8): accepted risk, no
      `confirmBond()`.** The bond read, and so the latch, only runs on a swap sent with a gas limit of about 525,000
      or more (about 542,500 since R2-C-2). Wallets on the node's estimate and bots no longer latch, so on a launch traded mostly outside the Argus
      site the badge can lag well beyond one refresh interval. The bond is a flag and an event only; no funds move. The
      Argus site's swaps carry enough gas to latch (§15).
    - **v2.31 (AF-73, `R2 J3`; D-1 RULED off, M 2026-10-16): the latch condition restated.** A public swap latches
      whenever the shared bond price is fresh (the confirming read, `maxAge` 119 blocks, then returns the stored price
      and needs no headroom); otherwise only a read-capable swap (about 542,500 gas or more) runs the read. With the
      keeper's bond refresh off at deploy, the accepted lag is: 11.4% of swaps read-capable; a median 35 s between
      them on an active pool, 266 s in the worst tenth; the badge flips on the next read-capable swap after the
      crossing, every Argus-site trade included (§15; I-15). "Swaps below that never read or latch" is withdrawn.
  - The launch-time opening-buy check (§5 step 12) uses the same rule with a fresh read.
  - **Cost at scale:**
    - Nothing on-chain ever iterates over launches; each hook maintains itself only when it is traded.
    - **Dead pools cost zero**: no swaps means no refreshes and no oracle reads, and no keeper ever needs to poke them.
    - **One read per quote, not per launch (v2.6, DEC-7):** the shared bond price (R-QR-7) is refreshed at most once
      per interval for each quote, by whichever swap (or keeper) gets there first. That read is **~62–80k gas**
      (measured, one pool), about 24–29% of a median swap, under $0.002 on Arc. Every other launch on that quote
      reuses it.
    - Bonded pools and USDC pools pay nothing.
    - Report the measured gas (E1e).
- **R-MCAP-6 MUST.** Tests: start and bond mcap within one tick-spacing of the USD targets for every quote, in both token
  orderings, across 6/8/18 decimals and baskets. The opening buy can never cross the bond.

## 6.16 Basket quotes (v1.2 — M, 2026-09-28)
**What:** a launch's LP can be paired against **one tokenized basket** of approved quote assets, e.g. **USDC/ARGUS
50/50**, instead of a single asset. Everything else (fees, lanes, dividends, CTO, identity) works unchanged, with the
basket token as the quote.

**Design (recommended):** a **fixed-quantity basket**. Each basket unit is backed by fixed amounts of each constituent,
set at creation so the value split is, for example, 50/50 at creation prices. Mint deposits exact amounts; redeem
returns exact amounts. It needs no oracle, no rebalancing trades and no admin over collateral, and it is always fully
backed. **Trade-off:** the value split drifts as prices move (if ARGUS doubles, a 50/50 basket becomes ~67/33 by
value). Keeping it at exactly 50/50 would need an actively rebalanced basket: an oracle, keeper trades, MEV exposure
and a much larger audit surface. Not recommended for v1 (**BSK-2**).

- **R-BSK-1 MUST.** `ArgusV6Basket` (ERC-20, 18 decimals):
  - immutable constituents (2 or more, each an admitted `TOKEN` quote; no nested baskets) and immutable
    `unitAmounts[i]` per 1e18 basket;
  - ⚠️ **Gas note:** M set no product maximum on constituents. But with the live-USD bond (R-MCAP-7), every bond
    refresh on a basket-quoted pool reads one oracle **per constituent**, and every mint, redeem, zap and router unwrap loops over them. The
    contract therefore needs an engineering cap sized from measured gas. At ~80k per constituent read, ~8 constituents
    is ~640k gas on a refresh swap, which is too much. **v2.6 (DEC-7):** constituents use their shared bond prices
    (R-QR-7), so a basket refresh only reads constituents whose shared price is stale; the worst case is still one
    read per constituent, so keep an engineering cap (expect 2–3). **Set at 3 (v2.16), kept at 3 (v2.28 §0.20):**
    measured with griefed pool histories, a one-call basket refresh needs a 480,000 gas stipend at 3, 622,500 at 4 and
    767,500 at 5 (~143,500 per griefed constituent), against the hook's 600,000; P2b's cap table used live routes
    only. The Safe chooses freely below it;
  - `mint(amount, to)` pulls exactly `unitAmounts × amount / 1e18` of each constituent, rounded **up**;
  - `redeem(amount, to)` returns exactly that, rounded **down**;
  - permissionless, `nonReentrant`, no fees, no owner, no pause, no upgrade;
  - supply = mints − redeems.
  - Invariant: `balanceOf(constituent_i) ≥ unitAmounts_i × totalSupply / 1e18` at all times.
- **R-BSK-2 MUST.** `ArgusV6BasketFactory.create(constituents, unitAmounts, name, symbol)` is **Safe-only**. It
  validates that constituents are admitted `TOKEN` quotes with live price sources, and that no constituent is
  fee-on-transfer or rebasing (checked by a test transfer).
  - The basket is then admitted to the QuoteRegistry as `kind = BASKET` with a composition hash.
  - The UI offers **Safe-curated standard baskets**; creators pick one at launch.
  - Whether creators may define their own baskets is **BSK-1** (recommend no for v1: fragmented liquidity, routing
    and review cost).
- **R-BSK-3 MUST.** `priceUsd(basket) = Σ unitAmounts_i × priceUsd(constituent_i)`. `ok = false` if **any** constituent
  price fails. Each consumer rounds against the user, as in R-QR-3.
- **R-BSK-4 MUST.** Launch pools pair the launch token with the basket token exactly as with any quote.
  - Every fee rule is unchanged, and **fees are taken in the basket token** (the quote-only rule still holds).
  - Dividends and creator payouts are paid in basket tokens.
  - Holders can `redeem` into the constituents at any time.
- **R-BSK-5 MUST.** `ArgusV6Zap` (stateless; custody only within one tx):
  - **buy:** the user pays USDC (or any constituent) → the missing constituents are bought on their Safe-whitelisted
    pools → mint basket → swap into the launch token → deliver;
  - **sell:** the reverse, optionally ending in USDC.
  - Per-leg `minOut`, a `deadline`, and a refund of every leftover to the user in the same tx.
  - It holds no approvals between transactions and charges no Argus fee.
  - The site uses it by default. Aggregators that don't understand baskets can still route through the pool with
    basket tokens.
  - **Address source (v2.26, M; normative):** every off-chain consumer (site, keeper, indexer, deploy and canary
    tooling) takes the Zap's address from `docs/portal9/deploy/portal9-predicted-addresses.json`, field `.line.Zap`,
    and never from a hardcoded literal. A manifest or configuration value that carries it is a copy of that field.
    See §0.18 item 7.
- **R-BSK-6 MUST.** The FeeRouter **redeems basket tokens into their constituents before splitting 80/20**, so both
  revenue wallets receive USDC/ARGUS, not basket tokens (**BSK-4**).
  - (Removed in v2.4/v2.5: identity claims no longer read any price.)
  - The seed is **$0.01** of basket at the basket price (v2.5). The creator supplies basket tokens, and the site zaps first.
- **R-BSK-7 MUST.** Constituent issuer risk: if any constituent's issuer (e.g. Circle for USDC) blocklists the basket
  contract, mint and redeem freeze for that basket. Trading in the launch pool continues, because the pool holds basket
  tokens. Listed in §15 and disclosed.
- **R-BSK-8 MUST.** Indexers and the site show basket-quoted pools in USD using `priceUsd(basket)`, and show
  composition and drift.
- **R-BSK-9 SHOULD.** Put baskets in their own delivery phase (**P2b**) and their own audit scope item. They add three
  contracts and a zap on top of the core line.

### Questions this adds (for M)
| ID | Question | Recommendation |
|---|---|---|
| MC-1 | Start and bond USD values | **DECIDED: $2,500 start / $45,000 bond** |
| MC-2 | Bond flag fixed at launch-time prices, or live USD | **DECIDED: live USD, fix (a): cached bond level, refreshed only on traded pools, confirmed at the crossing** (R-MCAP-7) |
| MC-3 | Any migration or LP action at bond, or flag only | **DECIDED: flag only** |
| BSK-1 | Safe-curated standard baskets only, or creator-defined baskets per launch | **DECIDED: Safe-created only** |
| BSK-2 | Fixed quantities (value split drifts) or actively rebalanced to exact weights | **DECIDED (v2.14, M): fixed quantities.** Engineering cap on constituents set in P2b from measured gas: **3** (kept after the v2.28 measurement, §0.20) |
| BSK-3 | Max constituents per basket | **DECIDED: no product maximum.** The engineering cap is 3 (v2.28 §0.20, measured). ⚠️ See the gas note under R-BSK-1 |
| BSK-4 | Router unwraps baskets before the 80/20 split | **DECIDED: yes** |
| BSK-5 | Ship baskets with Portal 9 v1, or as a fast follow in the same line (P2b) | **DECIDED: its own side phase, once the core Portal is deeper in the build** |

---

## Appendix A. Version history

- **v2.32 (2026-10-19: audit round 3, §0.24 — `R3` (Andrew's heavy pass, round 3) and M's rulings of 2026-10-16…19,
  every R3 recommendation taken): J10 (DL25), the opening buy may cross the bond (R-POR-5's first sentence and AR-3
  struck; the latch measured: the next block's first public swap); J11 (DL26), a contract launcher's creator of record
  is its WALLET payout wallet (R-CR-1b, R-POR-10; SPLIT refused, IDENTITY unchanged; AF-120, run A5b: the addresses
  stay keyed on the launcher, the wallet is the creator of record only; AF-121, run A5c: `Launched` appends `launcher`,
  so the one who launched is on the log whatever creator of record it names (R-POR-9; AF-122 the types' comments)); a rejected takeover's fee goes to
  the router (R-CTO-5, §15 "Contest griefing"); the Zap's amount error; the dust sells in second 0 accepted (R-HOOK-5);
  the Zap whitelist policy (§7); C21 named; dRPC retired (§0.21 item 2c and §10 step 5 kept as struck history); the
  deploy tooling's round-3 fixes (the stdjson job's `AUDIT`, the canary dry run, the extension after bundle 1, the
  recovery script's bounds). Contract changes in `src/` (the Portal, the TakeoverDesk, the Zap).**
- **v2.31 (2026-10-16: the P9 audit final changes, §0.23 — `R2` (Andrew's round-2 implementation review) and M's
  rulings of 2026-10-15 / 16: identity signers held by three independent services (option A withdrawn everywhere;
  GOV-02 reduced and accepted on the independent set); PRICE-1 recorded as M's 2026-10-15 ruling with the
  single-source risk in §15; the keeper's bond refresh off at deploy and I-15 / §15 / R-MCAP-7 restated with the lag
  figures; the Zap-sell condition corrected (AF-60); the vault's double-entry-point and rebase / reflection cases in
  §15; R-CR-1b's accepted risk in the ruling's words; I8c's OPEN clause struck; forfeits as an open reporting item; no
  public testnet (AF-90). No contract change; v2.30 is kept as written.)**
- **v2.30 (2026-10-12: the vesting vault and the partial dev lock, §0.22 — `ArgusV6VestingVault` built in house (G1; R-LV-1 removed, R-VV-1…R-VV-13 added, §6.13; V-1…V-4 and the full-line VV invariants, §9.1); the Portal size pass (E1; 21,234 bytes, margin 2,766 vs 24,000); the partial dev lock at launch (E10 overridden: `DevLock {lockBps, firstUnlockAfter, interval, count}`, locked = floor(out × lockBps / 10,000), the rest liquid to the recipient; E12 amended: `OpeningBuy` unchanged; `BadDevLock`, `DevLockWithoutBuy`; selectors `launch` 0x5c093a86, `launchWithPermit` 0x4ec8cc7f); the vault in stage A by CREATE2 with the Safe as sweeper, `N_LINE` 17, wiring slot 7 `vestingVault`, the `lockVault` input removed, DEPLOY-16 the code-hash pin; the EURC canary's dev lock and the Safe's canary tokens under the sell-back rule (M, 2026-10-12; a gap OPEN); E17: I1 moot on the repo's evidence, I8c OPEN. Records the code; documentation only. Same day, in place without a version bump: the texts of G1–G3c and G11 from M's 2026-10-11 handoff; M's rulings that the Safe holds its canary dev-lock tokens (replacing the sell-back ruling; C3 closed), that DR-OPS-35 is M's, and that I1 is moot; the hand-off's open items as C8)**
- **v2.29 (2026-10-10: owner rulings through 2026-10-10, §0.21 — Delta D1 (`DELTA_D1.md`): price-read gas cap floor 150,000 on chain (closes F1 / Q-28-1), hook bond-read reserve 186,000 (measured tail 154,884), `wire` requires ten distinct addresses, checked cast on the opening buy, one Safe correction of a DEX factory's kind (option E, no usage flag), LineControl paused at construction, IDENTITY launches (current mode) not takeover-eligible; Tooling D1 (`TOOLING_D1.md`): all seven quotes at deploy with the $10k / trade-count tests removed, EURC and ARGUS TWAP-only (9 → 7 price pools; never a v4 route next to two TWAPs), official RPCs only, freshness in the forge gate, stage B re-runnable, the forge gate verifies the Safe's creation, verify-batch and anchor sheet, the Portal 8 treasury Safe refused as team or buyback, `tools/portal9-broadcast`, cap and window pins; I3 accepted (R-CR-1b corrected); Etherscan team verifies after a one-time handover, Sourcify dropped; FEES-7 / FEES-4 skipped; keeper cutover decoupled (Global Keeper runs Portal 9 only at launch), ID-2 rotate before unpause; I13 corrections (I-12, §6.14, R-POR-11, §7, §15). **OPEN (owner):** identity signers / GOV-02 / cold key / R-ID-11 scope; the lock vault; ~~I7 / I-15 latch timing~~; the keeper's `eth_call` fallback. Same day, second commit: I7 / I-15 accepted as a risk, no `confirmBond()` (I-15 and §15 restated); the lock lane's removal and the vault's re-scope to an optional dev-supply lock marked PENDING REDESIGN (owner, 2026-10-10) at each lock section. Documentation only. Same day, third commit (`portal9/lane-removal`): **the lock lane removed** (§0.21 item 10): `Lane.LOCK` and the executor's lock path deleted, `alloc` `uint16[4]`, BUY group = burn, IA3-008 closed by removal; §1, §3, §4.1 (incl. the v2.14 "one bucket level per group" correction), §4.2, §6.14, §13 DEC-4 (lane part) and E1g, §15 updated; the vault sections stay PENDING)**
- **v2.28 (2026-10-07: basket cap measurement, §0.20 — `MAX_CONSTITUENTS` stays 3 (M), with the griefed 3 / 4 / 5 measurement and the documented path to 4; the §0.8 cap row, R-BSK-1's gas note and R-QR-3's evidence carry measured figures instead of the model; a griefed price route counts as a worst-case launch (≤ 15M), live routes as typical (≤ 12.5M) (M); F1 open for Potato (Q-28-1): at `priceReadGasCap` 120,000 a griefed read can revert the bond write, interim rule cap ≥ 150,000. Documentation only)**
- **v2.27 (2026-10-07: the hand-off reconciliation, §0.19 — identity signers option A written into §0 items 3 and 18, §0.11 Q1, §1 item 11, R-ID-3, §8.2, §12, §13 ID1, §14 GOV-02 and §15; the deploy runbook's recorded steps (sell-back by hand, `etherscan-launch`, signer set before the checker, A4 after the unpause (§8.4, §11; confirmed by M, Q-27-2), Safe-check numbering, RPCs as environment variables, `$AUDIT`, the panel sell as live acceptance); stale rows fixed (§0 item 7's cap, §8.1's Zap-buy question, §13 E3b); IA2 Q7 and P1b Q-B8 / Q-B12 written in (confirmed by M, Q-27-3); documentation only. Same day, in place without a version bump: M's answers to Q-27-1…5 and five hand-off rulings (§0.19 "M's answers"; session (n)))**
- **v2.26 (2026-10-06: M's rulings, §0.18 — UI gas figures are estimates, not guarantees (§8.1); no relayer in v1 (§8.1; relayer wording flagged); the Permit2 path ships in v1 (§0 item 8, R-POR-13); §8.1 gains a trading-UI bullet; IA3-005 accepted without a measured pre-fix red; the Zap address comes only from `portal9-predicted-addresses.json` `.line.Zap` (R-BSK-5). Q-26-1 resolved the same day, in place without a version bump: there is no separate USDC/ARGUS Zap buy limitation; the note referred to the R12 Q6 / IA2 U-1 sell limitation. Documentation only.)**

- **v2.25 (2026-10-06: §0.17 post-internal-audit reconciliation — 12M target / 12.5M typical hard ceiling; deny-by-default inflow and dedupe; donation refusal and locker credit wording; selfActive; Safe runtime/nonce/creation proof/hot keys; two-RPC event scans; remapping refusal; CI evidence and recorded limitations. G-IA remains IA-V-C2’s verdict.)**

- **v2.24 (2026-10-04: internal-audit triage, §0.16 — 21 findings (20 distinct) from IA-1…IA-3; the pool-donation crank freeze is Critical (hook refuses donations, locker resolves both signs); the flash-held dividend capture and the Zap dividend leak are High; three Mediums (payout approval binds the wallet, router factory setter validated, deploy gate verifies the Safe); remappings made explicit)**
- **v2.23 (2026-10-04: R16d and R17d answers, §0.15 — the full-line invariant suite gets its own CI job; every fork test reads `ARC_RPC_URL` only and lives under a `fork/` directory, so `make ci` opens no fork; the canary trader returns its leftovers to the treasury)**
- **v2.22 (2026-10-04: R16a and R17c answers, §0.14 — full-line invariant suite: default-profile exception, `ci` at the profile defaults; no public-RPC fallback in fork tests; Zap stray sweep accepted in §15; canary seed tolerance 5% and allowance reset; P7 canary keeper and trader named in the config; the P7-prep rehearsal uses a real Safe proxy and one Safe transaction per bundle)**
- **v2.21 (2026-10-03: R16b and R18 answers, §0.13 — canary order fixed (one Safe transaction per canary launch: unpause → launch → pause); WETH's dependence on the USDC blocklist in §15; the rehearsal re-runs against the P7 config before deploy; §13 E1e and CTO-C updated)**
- **v2.20 (2026-10-03: R14, R15b and R17 answers, §0.12 — blocklisted-escrow and HOOK-11-clamp edges accepted in §15; `make ci` without fork suites plus `make ci-fork`; §10 step 0 becomes an anvil-fork rehearsal of Arc mainnet (R18); two-build Etherscan procedure confirmed, inputs generated not committed; Safe bundles follow the Transaction Builder schema; R-HOOK-8 DECIDED)**
- **v2.19 (2026-10-03: R15a audit-prep answers, §0.11 — ESCROW-03 fixed (token excludes itself); "270-test port green" defined as a P / R / K table; P5/P6 proceed with the placeholder vault, vault and lock leg as a delta review; mutation tooling committed; invariant config allowed in foundry.toml; Portal 9 CI workflow; §0.2 items 4, 6, 9, 11 ticked)**
- **v2.18 (2026-10-03: deploy config approved, §0.10 — `minLiquidity` = 25% of the 7-day median for every pool; XAUM and GBPA not admitted at deploy (five quotes); $1 standard baskets USDC/EURC and USDC/ARGUS; 5% / $10k window test kept; null addresses make the deploy scripts refuse to run)**
- **v2.17 (2026-10-03: R11c and R10c integration answers, §0.9 — no Portal pre-check for migrated identity keys (site and relayers simulate; §8.1, §15); 10-leg SPLIT is typical (≤ 12M); §6.14, DEC-1, E1g, E1h and the §14 row leave PROVISIONAL; keeper does not alert on a same-block ROOM skip)**
- **v2.16 (2026-10-03: baskets (P2b) answers, §0.8 — Safe one-shot BasketFactory wiring (two §7 rows); revoked constituent stops new basket launches; no v4 Zap legs in v1; MAX_CONSTITUENTS = 3)**
- **v2.15 (2026-10-03: P3-fixes and P4c answers, §0.7 — griefer property stated as measured (per-group rule kept); attack acceptance = first profit ≥ 1,200 blocks with the gate on; slowed-launch ceiling counts waits > 10 min; crank numbers DECIDED; P4c names confirmed)**
- **v2.14 (2026-10-02: P1d-2, P3 and P4b answers, §0.6 — permit-path details confirmed; Portal compiled with the library address for exact Etherscan matches; FQ-B1 carry moves by claim right; the registry refuses binds to migrated-away identity keys; signer set empty at deploy; crank bucket split into one level per group (F-1); skip ceiling set; crank constants confirmed by P4; BSK-2 decided: fixed-quantity baskets)**
- **v2.13 (2026-10-02: P1d-1, P2b and P4a answers, §0.5 — via-IR line-wide; explicit `deployer` constructor argument everywhere; `ArgusV6LaunchMath` added to the inventory and deploy order; Portal margin ≥ 1,500 bytes; launch-gas ceiling 15M / 50% of block gas limit; launch parts reserved line-wide; `isBasket`; full wiring cross-check; latch confirm uses `interval − 1`; desk setter bounds and refund events with the asset; crank `BUCKET` measured against the fair share, allowances snapshotted per call, swap share at the post-swap price, `retryLock`; one vault for Portal 9's life)**
- **v2.12 (2026-10-02: DEC-6 decided — no verification service, the team submits contracts to Etherscan by hand; P1c answers — snipe-listed origins public after the 3-second window, bond refresh reuses the shared price only while younger than one interval, dust-floor residue accepted, Q-C4–C6 confirmed; P1b-fixes answers — migrate moves carry on no-longer-bound tokens (P3), closed-epoch claims not activity, surplus includes flooring dust; P2a answers — migrate restarts the CTO window, `abi.encode` identity key, Portal refuses stray payout fields and answers `isReserved` for the in-flight launch, Q-P2A-2/4/5/6/9/10/11 confirmed)**
- **v2.11 (2026-10-02: dev review C22 — one-signature launch must commit to the launch details: USDC by EIP-3009 `receiveWithAuthorization` only, nonce = launch fingerprint, no `permit`, no standing-approval fallback; Permit2 witness for other quotes. Dev review C23 — price-read gas cap default 150,000, Safe-settable within 120,000–500,000. P1b questions answered — identity carry per identity; closed-epoch payees recoverable by the Safe; closed-epoch claims are not activity; donation dividend share to the router; `TreasuryPushed(0,0)`; zero dividend claims succeed; no dividend accrual on zero/dust fees; token reads its Portal from the factory; `bindHook` takes LineControl; locker grants no approvals)**
- **v2.10 (2026-10-02: P1a questions answered — price venue kinds open (Safe registers a kind with its audited reader, which confirms and reads); `setRevoked(quote, bool)` makes revocation reversible; symbol check stays exact-bytes so meme lookalikes are allowed; price-read gas cap 120,000 per pool; `buybackBps` 0–10,000; two-pool value rule; v4 per-read liquidity check; USDC `0x3600` is the only counter-asset; no share multiplier; venue withdrawal affects new registrations only; add-only events carry the new value; deploy config added to §0 as item 10b)**
- **v2.9 (2026-10-02: Phase 0 build questions answered — Redbullish expected to build the lock vault (fallback: this line builds it later); vault interface gates P4 exit, not P0/P1; P1 hook includes the reference tick and liquidity gate, P4 proves them; P1 tests later-phase contracts as mocks; v4 price pools registered by full PoolKey; separate PriceVenue enum; `ArgusV6Fees` and the three price readers added to the inventory; off-chain MUSTs tagged and excluded from the contract check; `feeBounds()` view on the Portal; `applyForTakeover`; errors renamed `PayeeStillActive` and `LaunchExpired`; builder names unnamed surface in each phase PR; compiler settings fixed once in P1)**
- **v2.8 (2026-10-02: DEC-4 decided — Portal 9 uses a real lock vault built to Redbullish's interface, and Portal 9 is not complete until that vault is; DEC-6 research with Andrew Seb, reproducible build made a MUST; DEC-1 C reconfirmed. All eight DEC items now have an answer or an owner)**
- **v2.7 (2026-10-02: M answered three more — DEC-1 guard option C (values stay PROVISIONAL until P4); DEC-3 windows stay in blocks (block-time risk accepted); DEC-5 X + GitHub at launch, others added later. DEC-4 handed to Redbullish and DEC-6 to Andrew Seb for research; both still OPEN, see §13 for what each means for these contracts)**
- **v2.6 (2026-10-02: M answered five decisions — DEC-2 the launching wallet's claims also count as CTO activity (creator of record); DEC-7 one shared bond price per quote, read from its primary pool; DEC-8 price-pool changes stay instant; CTO-A any one leg; CTO-B a payout change restarts the clock. Still open: DEC-1, DEC-3, DEC-4, DEC-5, DEC-6)**
- **v2.5 (2026-10-02: audit fold-in — pool-only pricing on 3 venues with measured gas caps, GBPA, 1¢ seed, launch fee (0, cap 50 USDC), one-signature launch, crank rule fixes and corrected liveness numbers, liquidity gate made a deployment condition, salt-mining fix, complete admin powers and events, off-chain requirements, wording fixes; 8 decisions open in §13 as DEC-1…DEC-8)**
- **v2.4 (2026-10-01: identity claims pay out immediately with no limits — 6 h delay, $10k per claim, 1-per-12 h and $50k/24 h line cap all removed; M decision, risk accepted in §15)**
- **v2.3 (2026-10-01: CTO activity follows the current fee recipient(s), not the launcher; recipients may be contracts; self-claims and a payee heartbeat count as activity and block CTO on-chain; keeper pushes never count — Potato feedback)**
- **v2.2 (2026-10-01: crank parameters and evidence marked PROVISIONAL / OPEN until P4 reproduces them; Andrew's A/B/C guard options logged as open item E1k)**
- **v2.1 (2026-10-01: quote pricing is source-agnostic — pluggable price-source adapters (Chainlink, Uniswap v3 TWAP, fixed $1, composite, chained) instead of v3-only, so tokenized stocks and assets without a Uniswap pool can be quotes; Andrew's note)**
- **v2.0 (2026-10-01: all re-check recommendations folded in — quote-metered buyback bucket, outside-liquidity gate, one lane executor, `MAX_STEP` 10 / `K` 10, buy-direction price bounds, Andrew's 10 spec fixes, identity 2-of-3 signers. Change list: `ARGUS_PORTAL9_PRD_v2_CHANGES_ADDENDUM_2026-10-01.md`)**
- v1.9 (2026-10-01: crank anchor = min(spot, eff) closes the v1.8 dip-lift hole; `MAX_DRIFT` retired; replay 16.2% / 7.7% skips at `MAX_STEP` 5 / 10)
- v1.8 (2026-10-01: crank efficiency — one-sided drift guard, price-bounded swaps, taper with a 50% floor, per-launch dust floor, free skips)
- v1.7 (2026-10-01: post-launch split editing stays locked, per Potato review #2; identity-claims handoff issued, m-of-n signer pending)
- v1.6 (2026-10-01: total fee locked at 1–10% per side, one source of truth)
- v1.5 (2026-09-30: creator-requested payout change; bond fix (a) with dead-pool cost controls; KOTH moved to the front end)
- v1.4 (2026-09-30: review round 2 — tax floor, per-leg recovery, crank reference redesign, CTO activity rule); v1.3: USD market caps with a **live-USD bond** (§6.15, decided); baskets as a later side phase (§6.16); ready for engineering review

Detailed change lists: `ARGUS_PORTAL9_PRD_v2_CHANGES_ADDENDUM_2026-10-01.md`.
