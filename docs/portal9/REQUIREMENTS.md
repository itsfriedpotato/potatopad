# Portal 9 requirements index

Source: `ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md` (v2.8). Status comes from §0 (open items) and §13 (engineering status key).

**Count.** 115 R-IDs are defined in the spec. Counted with `grep -oE '\*\*R-[A-Z]+-[0-9]+[a-z]?' | sort -u`; every R-ID referenced anywhere in the spec is among them.

| Kind | Count |
|---|---|
| MUST | 112 |
| SHOULD | 1 (R-BSK-9) |
| REMOVED | 2 (R-ID-5, R-ID-6) |

Three MUSTs contain a sub-item at a lower level. Each is noted in its row:

- R-POR-13: Permit2 for non-USDC quotes is a SHOULD.
- R-CR-7: `heartbeatBySig` is a SHOULD.
- R-QR-4: `CHAINED` routes are a MAY.

## How status is assigned

**Status** is the most restrictive status of any part of the requirement:

- **REMOVED**: deleted by the spec.
- **OPEN**: an item in §0 still needs an answer. That includes §0.2 items, where "the builder decides and reports it in the phase PR".
- **PROVISIONAL**: built as written, but the numbers or safety claims rest on model or fork evidence that P4 must reproduce (§0 item 12, §6.14, §13).
- **DECIDED**: everything else. Per §0: "Everything outside this list is decided."

The **Open parts** column says exactly what is open, so a row marked OPEN can still be built.

**Kind:**

- `on-chain`: a Foundry test in `contracts-portal9/test` can cite it.
- `off-chain`: a monitor, the site or an indexer (§8). No Solidity test can exercise it. See report Q-REQ-1.

**Blocked on:**

- `LV-qN`: question N of the six R-LV-1 questions for Redbullish (§0 item 1).
- `§0 #N`: item N of the spec's open-items list.

**Phase** follows §12's milestone table. "P1/P4" marks a requirement whose contract is a P1 deliverable while §12 lists the feature under P4 (report Q-PH-1).

`tools/check-reqs` parses the table below. Keep one row per R-ID and keep the column order.

| R-ID | Level | Contract | Phase | Status | Kind | Blocked on | Open parts / notes |
|---|---|---|---|---|---|---|---|
| R-POR-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | No owner/admin; R-POR-11 setters are the only exception |
| R-POR-2 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | If the vault takes per-launch terms they join `LaunchParams` |
| R-POR-3 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | §5 step 3 "named errors per check" are not named (Q-ERR-1) |
| R-POR-4 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q2 | Vault terms would join `termsHash` |
| R-POR-5 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-6 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-7 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-POR-8 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | LV-q5 | The LockVault address must exist at deploy |
| R-POR-9 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | |
| R-POR-10 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | `hookInitCodeHash(...)` args unspecified (Q-SIG-1) |
| R-POR-11 | MUST | ArgusV6Portal, factories | P1 | DECIDED | on-chain | | One-shot setter names unspecified (Q-SIG-1) |
| R-POR-12 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | CI gate `make sizes` (P0) |
| R-POR-13 | MUST | ArgusV6Portal | P1 | OPEN | on-chain | §0 #8 | Scheme: EIP-3009 vs EIP-2612 for USDC (builder, P1). Permit2 for other quotes is SHOULD |
| R-HOOK-1 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Bits 0x28CC |
| R-HOOK-2 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-2b | MUST | ArgusV6Fees, ArgusV6TaxHook, ArgusV6Portal | P1 | DECIDED | on-chain | | Where the front-end view lives is not stated (Q-SIG-2) |
| R-HOOK-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-5 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-6 | MUST | ArgusV6TaxHook, ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-HOOK-7 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-8 | MUST | ArgusV6TaxHook | P1/P4 | OPEN | on-chain | §0 #6, §0 #12 | E1e gas < 5k is measured at P1 (OPEN). `MAX_STEP` 10 is PROVISIONAL (E1a) |
| R-HOOK-9 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | |
| R-HOOK-10 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | D4: include |
| R-HOOK-11 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Portal 8 names kept: `PartialFill`, `InvalidAmount`, `ExactOutputInSnipeWindow` |
| R-HOOK-12 | MUST | ArgusV6TaxHook | P1/P4 | DECIDED | on-chain | | E1j, a deployment condition |
| R-TOK-1 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-2 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-3 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-TOK-4 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | LV-q4 | Vault exclusion from dividends is frozen at launch |
| R-TOK-5 | MUST | ArgusV6Token, ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-TOK-6 | MUST | ArgusV6Token | P1 | DECIDED | on-chain | | |
| R-ESC-1 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-2 | MUST | ArgusV6Escrow | P1 | OPEN | on-chain | §0 #9 | E3b burn-then-take fork test on Arc's PoolManager (P1) |
| R-ESC-3 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-4 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | Modes depend on CreatorRegistry (P2) |
| R-ESC-5 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-6 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-7 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | Exercised by the lane executor (P4) |
| R-ESC-8 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-ESC-9 | MUST | ArgusV6Escrow | P1 | DECIDED | on-chain | | |
| R-LCK-1 | MUST | ArgusV6Locker | P1 | DECIDED | on-chain | | |
| R-LCK-2 | MUST | ArgusV6Locker | P1 | DECIDED | on-chain | | |
| R-FAC-1 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | |
| R-FAC-2 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | |
| R-FAC-3 | MUST | TokenFactory, PartsFactory, HookFactory | P1 | DECIDED | on-chain | | Getter names unspecified (Q-SIG-1) |
| R-LC-1 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-2 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-3 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-LC-4 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | Event names unspecified (Q-SIG-1) |
| R-LC-5 | MUST | ArgusV6LineControl | P1 | DECIDED | on-chain | | |
| R-QR-1 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-2 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-3 | MUST | ArgusV6QuoteRegistry | P1 | OPEN | on-chain | §0 #7 | Per-pool gas cap (~85,000 proposed) set from P1 measurement |
| R-QR-4 | MUST | ArgusV6QuoteRegistry, pool readers | P1 | DECIDED | on-chain | | DEC-8 instant. `CHAINED` is MAY. Readers are not in the §4.1 inventory (Q-INV-1) |
| R-QR-4b | MUST | liquidity monitor (§8) | P1 (parallel) | DECIDED | off-chain | | |
| R-QR-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-6 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-QR-7 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-7. Basket composition in P2b |
| R-CR-1 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-1b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | §0 #15 | DEC-2 decided. The details are defaults M may change before P2 exit (Q-STAT-1) |
| R-CR-2 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-3 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | Effect on the vault's unlock recipient |
| R-CR-3b | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | |
| R-CR-4 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | LV-q3 | |
| R-CR-5 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | Write-path names unspecified (Q-SIG-1) |
| R-CR-6 | MUST | ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CR-7 | MUST | ArgusV6CreatorRegistry, ArgusV6Escrow | P2 | PROVISIONAL | on-chain | §0 #11 | `heartbeatBySig` SHOULD ships if size and gas allow (CTO-C). The rest is decided |
| R-ID-1 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | DEC-5: x + github at launch. Other providers wait on app reviews (§0 #16) |
| R-ID-2 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #16 | x/github decided. TikTok `union_id` eligibility not confirmed. Verify id fields at build time |
| R-ID-3 | MUST | ArgusV6IdentityClaims | P3 | OPEN | on-chain | §0 #3 | Contract decided (2-of-3). Signer owners and infrastructure OPEN (ID1) |
| R-ID-4 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | |
| R-ID-5 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: queue, caps and limits removed |
| R-ID-6 | — | ArgusV6IdentityClaims | — | REMOVED | — | | v2.4: no price reads in claims |
| R-ID-7 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | |
| R-ID-8 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | LV-q3 | Pagination parameters unspecified (Q-SIG-1) |
| R-ID-9 | MUST | ArgusV6IdentityClaims, ArgusV6Escrow | P3 | DECIDED | on-chain | | |
| R-ID-10 | MUST | ArgusV6IdentityClaims | P3 | DECIDED | on-chain | | Several event parameter lists unspecified (Q-SIG-1) |
| R-ID-11 | MUST | claim monitor (§8.2) | P3 | OPEN | off-chain | §0 #3 | Monitor owner and infrastructure |
| R-CTO-1 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-2 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-3 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | The name `apply` is a Solidity reserved word (Q-CTO-1) |
| R-CTO-4 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-5 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-6 | MUST | ArgusV6TakeoverDesk | P2 | DECIDED | on-chain | | |
| R-CTO-6b | MUST | ArgusV6TakeoverDesk, ArgusV6CreatorRegistry | P2 | DECIDED | on-chain | | |
| R-CTO-7 | MUST | CTO monitor and Safe policy (§8.3) | P2 (parallel) | DECIDED | off-chain | | |
| R-CTO-8 | MUST | site UI copy (§8.1) | P2 (parallel) | DECIDED | off-chain | | |
| R-FR-1 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-2 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | |
| R-FR-3 | MUST | ArgusV6FeeRouter | P1 | OPEN | on-chain | §0 #10 | `buybackBps` bounds 0–10,000 or narrower (X1, builder) |
| R-FR-4 | MUST | ArgusV6FeeRouter | P1 | DECIDED | on-chain | | Event names unspecified (Q-SIG-1) |
| R-LV-1 | MUST | Lock vault (Redbullish) / IArgusLockVault | P0 freeze; P6 audit; P7 deploy | OPEN | on-chain | LV-q1…q6, §0 #1 | Placeholder `IArgusLockVault` and `MockLockVault` until Redbullish's interface lands. No §12 build phase (Q-PH-2) |
| R-EX-0 | MUST | ArgusV6LaneExecutor | P4 | OPEN | on-chain | §0 #5, §0 #12, LV-q1 | Fit under 24,000 bytes or use the F5 two-contract fallback (builder). E1g PROVISIONAL |
| R-EX-1 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | §6.14 intro: every parameter and safety claim is PROVISIONAL |
| R-EX-2 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | §0 #12 | `MAX_STEP` 10, `MAX_MOVE` 100, `K` 10, `MIN_FILL_BPS` 5,000, `minCrankRaw` ~$1, `CAP` θ/2 per 1,200 blocks. DEC-1 = C decided |
| R-EX-3 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | | |
| R-EX-4 | MUST | ArgusV6LaneExecutor, ArgusV6Locker | P4 | PROVISIONAL | on-chain | | |
| R-EX-5 | MUST | ArgusV6LaneExecutor | P4 | PROVISIONAL | on-chain | LV-q6 | |
| R-MCAP-1 | MUST | ArgusV6Portal | P1 | DECIDED | on-chain | | MC-1: $2,500 / $45,000 |
| R-MCAP-2 | MUST | ArgusV6Portal | P1 (+P2b baskets) | DECIDED | on-chain | | |
| R-MCAP-3 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | Option (B) live USD; spec is R-MCAP-7 |
| R-MCAP-4 | MUST | ArgusV6TaxHook | P1 | DECIDED | on-chain | | MC-3: flag only |
| R-MCAP-5 | MUST | ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | |
| R-MCAP-6 | MUST | ArgusV6Portal, ArgusV6TaxHook | P1 (+P2b baskets) | DECIDED | on-chain | | |
| R-MCAP-7 | MUST | ArgusV6TaxHook, ArgusV6QuoteRegistry | P1 | DECIDED | on-chain | | DEC-3: refresh ~120 / ~1,200 blocks |
| R-BSK-1 | MUST | ArgusV6Basket | P2b | OPEN | on-chain | §0 #14 | BSK-2 (fixed vs rebalanced) and the engineering cap on constituents |
| R-BSK-2 | MUST | ArgusV6BasketFactory | P2b | DECIDED | on-chain | | BSK-1: Safe-created only |
| R-BSK-3 | MUST | ArgusV6QuoteRegistry | P2b | DECIDED | on-chain | | |
| R-BSK-4 | MUST | ArgusV6Basket, launch pools | P2b | DECIDED | on-chain | | |
| R-BSK-5 | MUST | ArgusV6Zap | P2b | DECIDED | on-chain | | Entry points unspecified (Q-SIG-1) |
| R-BSK-6 | MUST | ArgusV6FeeRouter | P2b | DECIDED | on-chain | | BSK-4 |
| R-BSK-7 | MUST | ArgusV6Basket (disclosure) | P2b | DECIDED | on-chain | | Accepted risk; disclosure |
| R-BSK-8 | MUST | indexers and site (§8) | P2b | DECIDED | off-chain | | |
| R-BSK-9 | SHOULD | delivery plan | P2b | DECIDED | off-chain | | Phase and audit scoping |
