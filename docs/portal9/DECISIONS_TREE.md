# Argus Portal 9: decisions tree

- **Date:** 2026-10-12 (session (aa); updated the same day in the 10-08 backlog window and in session (ac); 2026-10-13 in sessions (ah) and (ai); 2026-10-14 in session (aj), the hand-off window; 2026-10-21 in run A7 (session (am-5), §6 only) and in run A8 (session (am-6))). **Branch:** ~~`portal9/vesting-vault`~~ `portal9/audit-final-1`. **Spec:** ~~v2.30 (`ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md`)~~
  v2.32 ([`ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`](ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md)).
- **What this is.** Every decision recorded in [`DECISIONS_REGISTER.md`](DECISIONS_REGISTER.md) (all ~~221~~ 256 entries), grouped by
  area and by the register's own sub-headings, with its status today; then the open items the register does not carry
  (§6). Generated from the register's entry headings, tag lines and "Recorded." lines: **where this file and the register
  differ, the register wins** (and the register yields to the file it cites). Ruling IDs (E1…E20, G1…, I1, I8c, N1) are
  in the titles; spec v2.30 §0.22 A maps them.
- **Columns.** *Decider*: the register's "who" (M = owner; M✓B = M confirmed the builder's choice; B = builder default,
  not reviewed by M; P = Potato; OPEN = no decision yet). *Date*: the first date the entry states (its tag line, else
  "M, <date>", else any date in it); "not stated" when it gives none. *Recorded*: the entry's own "Recorded." line
  (shortened) and the register ID. *Status*: decided, superseded / closed, or **OPEN** with its owner.
- **G2, G3, G3b, G3c, G4, G6, G7, G8 / SITE-3, P1, K2, S1–S4:** M named these in (aa) without their texts. **Updated
  2026-10-12 (the 10-08 backlog window):** the texts of G1–G3c, G4–G10, G11, P1, K2 and S1 are from M's Yoga → Mac Mini
  handoff of 2026-10-11 (§4–§5), supplied by M in chat (the Yoga originals did not reach `docs/portal9/inbox/`); G2–G3c
  are decided (DR-C-68…DR-C-71), the rest open in §6. S2, S3, S4 and K3 still have no text: "M to supply".

## Counts

| Area | Entries | Decided | Superseded / closed | Open, by owner |
|---|---|---|---|---|
| Contracts | ~~106~~ **115** | ~~102~~ **110** | ~~4~~ **5** | — |
| Deploy tooling | 48 | 47 | 0 | Potato 1 |
| Keeper | 23 | 23 | 0 | — |
| Site | 38 | 37 | 0 | Potato 1 |
| Ops | 41 | ~~32~~ 33 | 1 | M 1, Potato ~~6~~ 5, dev team 1 |
| **total** | ~~**256**~~ **265** | ~~**241**~~ ~~**242**~~ **250** | ~~**5**~~ **6** | M 1, Potato ~~8~~ 7, dev team 1 |

**Corrected 2026-11-02 (run A23):** this file stopped at DR-C-106 while the register went on. DR-C-107…DR-C-114 are added below as the
register's index words them, and DR-C-115 is new: nine rows, eight decided and DR-C-108 superseded (by DR-C-109). The total now equals the register's 265.

**Corrected 2026-10-31 (run A22):** the identity-signer input (the three independent services' addresses, §4.8 row 1)
was counted three times: DR-OPS-01, DR-OPS-37 ("the same input as DR-OPS-01") and DR-OPS-40 ("the inputs added last,
§4.8", which includes row 1). It is counted once, as AF-01, under DR-OPS-01; DR-OPS-37 counts as decided; DR-OPS-40
stays open for §4.8 rows 2–9. Ops open 7 (M 1, Potato 5, the dev team 1); the register's open entries **9** (M 1,
Potato 7, the dev team 1).

Recounted 2026-10-21 (run A8, session (am-6)): every row re-checked against the register's tag lines and every
"Update" bullet ((al), (al-2), (am), (am-6)) and against `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8, §4.11–§4.13 and §5.
**35 entries added** (decided unless named): DR-C-96…DR-C-100 (round 2's Lows and I8, under the vault heading as in
the register), DR-C-101…DR-C-106 (a new "Audit round 3" heading, as in the register), DR-D-42…DR-D-48, DR-K-17…DR-K-23,
DR-S-34…DR-S-38, DR-OPS-37…DR-OPS-41; of these **OPEN**: DR-OPS-37 (Potato: the three services' addresses, the same
input as DR-OPS-01), DR-OPS-38 (M: the CI runner, AF-46) and DR-OPS-40 (Potato: the inputs added last, §4.8).
**Corrected in place** ("Corrected 2026-10-21 (run A8)"): DR-C-60 (the ruling's date), DR-D-05, DR-D-08, DR-D-11,
DR-D-20, DR-D-24, DR-S-02, DR-S-06, DR-S-24, DR-S-27, DR-S-29 (owner: Potato, who names the services that own the
flag; was the dev team), DR-S-31, DR-K-10, DR-OPS-13, DR-OPS-27, DR-OPS-28, DR-OPS-36. DR-OPS-01 is a Potato input since
2026-10-16 (it was M's "under review" in the 2026-10-14 count). Before: 221 entries, 209 decided, M 1, Potato 4, the
dev team 2.

Recounted 2026-10-14 (session (aj), the hand-off window): DR-C-95 decided (M, 2026-10-13, option D; Zap buys and
RA-T-4, 2026-10-14); DR-K-14…DR-K-16 (the keeper re-audit fixes, keeper `f2c99fbc`, and M's acceptance of
`module-gated` with all sending stopped) and DR-S-32, DR-S-33 (the site spec's re-audit fixes and DR-C-95's site rule)
added, decided; before: 216 entries, 203 decided, M 2.

Recounted 2026-10-13 (session (ai)): the re-audit's five entries added: DR-C-95 (RA-C-1, **OPEN**, M: the ruled reserve
computed 1,010,000, above the 350,000 stop) and DR-D-38…DR-D-41 (decided); before: 211 entries, 199 decided, M 1.
Recounted 2026-10-13 (session (ah)): audit round 2's ten entries added (DR-C-91…DR-C-94, DR-D-32…DR-D-37; (ag) had not
carried them here), DR-C-94 decided (M, 2026-10-13: 204,000) and DR-C-90's value superseded by it; before: 201 entries.
Recounted 2026-10-12 (regeneration window): DR-C-87 decided (M confirmed I8c moot); before: 189 decided, M 2.
Earlier, recounted 2026-10-12 (session (ac)) from the Status column: DR-C-90, DR-S-31, DR-OPS-36 new and decided; DR-K-13
decided, and with it DR-K-02's open part. Before: 198 entries, 184 decided, M 4. Earlier, (10-08 backlog window): G2–G3c decided (DR-C-68…DR-C-71, their texts
supplied); DR-OPS-34 decided (the Safe holds its canary tokens; was M + dev team). Before: 179 decided, M 8, M + dev
team 1.

"Decided" includes entries whose decision stands while an input or build item it names is pending; those say so in their status.

## 1. Contracts

### Fees, revenue and Safe economics

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-01 | 80/20 FeeRouter split, Safe-adjustable 0–100% | M | not stated | `SPEC:649` (§1 item 10); R-FR-2 / R-FR-3 `SPEC:1620-1628`; `SPEC:58` (§0 item 10, v2.10); deploy value pinned at 8,000 (`RB:72`); register DR-C-01 | decided |
| DR-C-02 | buybackWallet is the existing ARGUS dev wallet, a hot EOA | M | not stated | `SPEC:1629`; `RB:64`; `ACL:141` (PH-6); register DR-C-02 | decided |
| DR-C-03 | Platform (treasury) share 30%, Safe-adjustable 0–70%, new launches only | M | not stated | `SPEC:645` (§1 item 6); R-LC-2 `SPEC:1189`; deploy value pinned at 3,000 (`RB:72`); register DR-C-03 | decided |
| DR-C-04 | Launch fee 0 at deploy | M | not stated | `RB:72`; spec §10 step 4; register DR-C-04 | decided |
| DR-C-05 | V6 surcharge cap omits Portal 8's base fee | M✓B | not stated | `SPEC:258` (§0.11 Q9(a)); register DR-C-05 | decided |

### Pricing and quotes

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-06 | Price venue kinds are open; the Safe registers a kind with its reader | M | not stated | `SPEC:1228-1234` (v2.10); register DR-C-06 | decided |
| DR-C-07 | Quote symbol check is exact bytes; lookalikes allowed | M | not stated | `SPEC:788` (v2.10); register DR-C-07 | decided |
| DR-C-08 | Price-read gas cap 150,000 per pool, Safe-settable 150,000–500,000 (floor 120,000 until Delta D1) | M | 2026-10-08 | `SPEC:1262-1271` (v2.11, dev review C23); register DR-C-08 | decided |
| DR-C-09 | Two-pool pricing rule; USDC-paired pools only; v4 per-read liquidity check | M | not stated | `SPEC:1246-1252` (v2.10), `SPEC:1241`, `:1196-1197` (v2.9). IA1 Q3: the two-pool band is a sanity check, not a manipulation defence (`SPEC:381`); register DR-C-09 | decided |
| DR-C-10 | A route holds at most one current-price pool | M | not stated | `SPEC:364` (IA1-002, Low, fixed); register DR-C-10 | decided |
| DR-C-11 | Withdrawn venue stops new registrations only; revocation is reversible | M | not stated | `SPEC:1220-1222`, `:1145-1147` (v2.10); register DR-C-11 | decided |
| DR-C-12 | Instant price-pool changes and one shared bond price per quote (DEC-7, DEC-8) | M | not stated | `SPEC:2269-2270` (decided v2.6, before the build; listed because §0.10 Q2–Q3 rely on instant admission); register DR-C-12 | decided |
| DR-C-107 | WETH is not admitted at deploy (its pool at 0.743x its floor, run A11); the Safe admits it later, runbook §6.4 (I2 reversed for WETH only; AF-176, AF-177) | M | 2026-10-25 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16 AF-176, AF-177; register DR-C-107 | decided |
| DR-C-108 | EURC prices from two TWAP pools (Aero Lite primary, Uniswap v3 fee 500), band 25 bps (PRICE-1 reversed for EURC only; AF-178; superseded by DR-C-109) | M | 2026-10-25 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.16 AF-178; register DR-C-108 | superseded (DR-C-109) |
| DR-C-109 | GBPA is not admitted at deploy, and EURC prices from its Uniswap v3 fee-500 pool alone, band 0, after Aero's full launch (runs A16 / A16b; AF-249, AF-250) | M | 2026-10-27 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.20 AF-249, AF-250; register DR-C-109 | decided |
| DR-C-110 | M's concentration rule for every post-deploy route change: (a) 7 days of history, (b) 7-day harmonic minimum >= 0.25x the floor, (c) no position above 80% of in-range liquidity; advisory columns, no tool change; a failing deploy route shown to M (AF-314) | M | 2026-10-27 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.22 AF-314; register DR-C-110 | decided |
| DR-C-111 | Archery v3 is not approved as a price venue (one EOA owns the factory and fee roles, no source or audit, a 659 s oracle under the $10,000 cost target, unknown LPs); revisit only with matching published source, a multisig or timelock owner, a raised cardinality and DR-C-110 passing; WETH on Aero's `0xad5e…` alone (AF-330) | M | 2026-10-28 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 AF-330; register DR-C-111 | decided |
| DR-C-112 | Aero's `0x7F83` into `LineControl.dexFactories`: one Safe transaction by hand right after the unpause, `addDexFactory(0x7F83…, 2)` at nonce 13 (`nonce()` 14), not in bundle 1; a six-point signer checklist (runbook 12.11a; AF-332) | M | 2026-10-28 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.23 AF-332; register DR-C-112 | decided |
| DR-C-113 | Aero's `0x7F83` approved as an `AERO_LITE_TWAP` price venue on deploy day, step 12.11b (§6.7's procedure, `venues.py` + `verify_batch.py`) at nonce 14 (`nonce()` 15), the venue only, no route change; 12.11a and 12.11b in the canary manifest's plan (Andrew's round 7, R1) | M | 2026-10-30 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24; register DR-C-113 | decided |
| DR-C-114 | No `src/` change before deploy; an asset whose only pool is a Uniswap v4 pool (every Argus-launched token) cannot be a quote at launch (`PrimaryMustBeTwap`, `V4PoolHasHook`; the registry immutable in the Portal, the TaxHook, the BasketFactory); the post-launch path (a new audited reader and a v4 price-history contract) to evaluate, with the auditor's view on the hooked-pool rule and circular pricing (Andrew's round 7, R5); run A23: the limitation stands for the line, DR-C-115 is how v4 quotes come in | M | 2026-10-30 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.24 AF-350; register DR-C-114 | decided |
| DR-C-115 | The v4 quote add-on, enabled by the Safe only after 12.11b: M3 (`V4_RECORDED_TWAP`) and M1 (`SAFE_SET_PRICE`); defaults 30 s / 150 s / 10 / 600 s, `maxDevTicks` 20; band ceilings 4 hookless, 2 hooked; DR-C-110 amended for recorded routes; a dedicated `addon` keeper key on the paid node; Argus tokens M1 at launch, M3 opt-in after AF-350; Portal 7/8 M1-only; site O21, O23 | M | 2026-11-02 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.26; `addon/ADDON_CONTRACTS.md` §1a; runbook §6.8; register DR-C-115 | decided |

### Launch, Portal and build

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-13 | One-signature launch: EIP-3009 for USDC, Permit2 witness for others; Permit2 ships in v1 | M | 2026-10-06 | `SPEC:56` (§0 item 8), `SPEC:886-904` (v2.11, dev review C22), `SPEC:429` (§0.18 item 3, M, 2026-10-06). Deadline, maximum and witness details: …; register DR-C-13 | decided |
| DR-C-14 | Deployer is an explicit constructor argument | M | not stated | `SPEC:88` (Q-D1); register DR-C-14 | decided |
| DR-C-15 | Compiler and build settings frozen line-wide | M | not stated | `SPEC:89` (§0.5 "Compiler"), `SPEC:2157-2158` (§10 step 5), `SPEC:365` (IA3-003); register DR-C-15 | decided |
| DR-C-16 | Launch gas: target ≤ 12M typical, hard limits 12.5M typical and 15M worst | M | not stated | `SPEC:90` (Q-D7), `SPEC:215` (R11c Q2), `SPEC:412` (§0.17: IA-M2 typical 12,016,053, 16,053 over the target and 483,947 under the hard limit; …; register DR-C-16 | decided |
| DR-C-17 | ArgusV6LaunchMath stays a deployed, linked library; PartsFactory not split | M | not stated | `SPEC:91-92` (Q-D8, PartsFactory), `SPEC:53` (§0 item 5). Deploy procedure: DR-D-16; register DR-C-17 | decided |
| DR-C-18 | Launch parts are reserved line-wide; wiring cross-check widened | M | not stated | `SPEC:99` (Q-D10), `SPEC:93` (Q-D2), `SPEC:94` (Q-D3), `SPEC:143` (Q-R8-7); register DR-C-18 | decided |
| DR-C-19 | Builder-named functions, events and errors become spec once merged | M | not stated | `SPEC:19-21` (v2.9). The lists: `docs/portal9/PORTAL9_P0_REPORT.md` §5 (line 177), `PORTAL9_P1A_REPORT.md` §8 (384), `PORTAL9_P1A_FIXES.md` §2 …; register DR-C-19 | decided |
| DR-C-20 | Off-chain MUSTs are excluded from the contract requirement check | M | not stated | `SPEC:2215-2217` (v2.9); register DR-C-20 | decided |

### Tokens, escrow and dividends

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-21 | ESCROW-03 fixed: the token excludes its own address from dividends | M | not stated | `SPEC:251` (§0.11 Q2); register DR-C-21 | decided |
| DR-C-22 | Flash-loan dividend fix: inflow from excluded addresses is deny-by-default | M | not stated | `SPEC:359` (IA2-003, High), `SPEC:413` (§0.17); register DR-C-22 | decided |
| DR-C-23 | Storage change on `ArgusV6Token.isExcluded` (bool → uint8), flagged for Potato | M | not stated | `docs/portal9/audit/IA_R2_REPORT.md` §10 Q6 and M's answers (`:292-296`). Not in spec v2.26 or v2.27; register DR-C-23 | decided |
| DR-C-24 | Identity carry per identity; donation share to the router; zero claims succeed | M | not stated | `SPEC:1129-1131` (Q-B4), `:1059-1063` (Q-B7, FQ-B4), `:876-877` (Q-B6), `:1051-1052` (Q-B9), `:1009-1010` (Q-B10); all v2.11–v2.12; register DR-C-24 | decided |
| DR-C-25 | Closed-epoch payee is Safe-recoverable | M | not stated | `SPEC:1132-1136`, `:1294-1295` (v2.11 Q-B5, Q-B3); register DR-C-25 | decided |
| DR-C-26 | HOOK-11 clamp edge accepted | M | not stated | `SPEC:277` (R15b Q4); spec §15; register DR-C-26 | decided |

### Hook, lanes, crank and lock

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-27 | Donations refused by the hook; the locker settles both signs | M | not stated | `SPEC:358` (IA1-001 = IA3-001, Critical), `SPEC:414` (§0.17); register DR-C-27 | decided |
| DR-C-28 | Crank numbers final | M | not stated | `SPEC:61` (§0 item 12), `SPEC:177`, `SPEC:194` (Q-C9), `SPEC:2263` (DEC-1); register DR-C-28 | decided |
| DR-C-29 | One bucket level per group; the griefer property stated as measured | M | not stated | `SPEC:173` (Q-B2 / F-1), `SPEC:186` (Q-C1); supersedes Q-1 (`SPEC:120`); Q-2 stands, extended by Q-B1; register DR-C-29 | decided |
| DR-C-30 | Attack acceptance thresholds | M | not stated | `SPEC:174` (Q-B3), `SPEC:187-188` (Q-C2, Q-C3). Pacing of ~1 BUY crank per 545–600 blocks at 1%/1% with a deep backlog is accepted (`SPEC:175`, …; register DR-C-30 | decided |
| DR-C-31 | The liquidity gate is the only JIT defence | M | not stated | `SPEC:176` (Q-B6); register DR-C-31 | decided |
| DR-C-32 | Liquidity swap share computed at the planned post-swap price | M | not stated | `SPEC:123` (Q-4); register DR-C-32 | decided |
| DR-C-33 | Blocklisted escrow: cranks revert, no executor change | M | not stated | `SPEC:268` (R14 Q1), `SPEC:304` (R18 Q2); spec §15 (AR-5); register DR-C-33 | decided |
| DR-C-34 | Opening-buy recipient is inflow for the rest of the launch transaction | M | not stated | `docs/portal9/audit/IA_R2_REPORT.md` §10 Q7 (answer at `:295`). **Not found** in spec v2.25 / v2.26 (inconsistency 6); covered generically by …; register DR-C-34 | decided |
| DR-C-35 | Permissionless `retryLock`; one lock vault for Portal 9's life | M | 2026-10-10 | `SPEC:124` (Q-5), `SPEC:126` (Q-7); register DR-C-35 | superseded (DR-C-67, DR-D-31) |
| DR-C-36 | Audit proceeds on the placeholder vault interface; the vault is a scoped delta review | M | 2026-10-10 | `SPEC:44` (§0 item 1, DEC-4 `SPEC:2266`), `SPEC:255` (§0.11 Q6), `SPEC:373` (IA3-008). Deploy gate: DR-OPS-04; register DR-C-36 | superseded (DR-C-67) |

### Takeover desk (CTO) and creator registry

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-37 | Desk bounds: 10 pending applications per token; setter bounds | M | not stated | `SPEC:109` (Q-P2B-1), `SPEC:111` (Q-P2B-3), `SPEC:161` (Q-P3-9); register DR-C-37 | decided |
| DR-C-38 | A 10% holder can block a CTO by re-applying | M | not stated | `SPEC:378` (IA2 Q4); register DR-C-38 | decided |
| DR-C-39 | A callable creator-of-record contract keeps its launch safe from takeover | M | not stated | `SPEC:377` (IA2 U-2, Q5); register DR-C-39 | decided |
| DR-C-40 | DEC-2 sub-defaults built as written | M | not stated | `SPEC:69` (§0 item 15), `SPEC:2264` (DEC-2); register DR-C-40 | decided |
| DR-C-41 | Payout request binds the expected wallet | M | not stated | `SPEC:361` (IA2-001, Medium). A request is valid through `requestedAt + 7 days` inclusive (`SPEC:1351`, v2.12 Q-P2A-9); register DR-C-41 | decided |

### Identity claims

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-42 | Signer set empty at deploy; 2 ≤ threshold ≤ n ≤ 7; required before the final unpause | M | not stated | `SPEC:158` (Q-P3-6), `SPEC:157` (Q-P3-5), `SPEC:372` (IA3-006), `SPEC:1476`. Who holds the keys: DR-OPS-01; register DR-C-42 | decided |
| DR-C-43 | Carry moves by claim right; `migrateTokens` Safe-only; `bind` refuses a migrated key | M | not stated | `SPEC:153-155` (Q-P3-1…3), `SPEC:163`. Supersedes v2.12 FQ-B1's escrow entry (`SPEC:1522-1526`); register DR-C-43 | decided |
| DR-C-44 | No Portal pre-check for a migrated-away identity key | M | not stated | `SPEC:214` (R11c Q1); spec §15; register DR-C-44 | decided |
| DR-C-45 | `MAX_TOKENS_PER_CLAIM` 50 | M | not stated | `SPEC:162` (Q-P3-10), `SPEC:217` (R11c Q4); register DR-C-45 | decided |

### Baskets and the Zap

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-46 | Baskets are fixed-quantity; at most 3 constituents | M | not stated | `SPEC:68` (§0 item 14, v2.14), `SPEC:208`, `SPEC:540` (§0.20, v2.28). **Reason (measured, v2.28, DR-C-51).** A griefed one-call basket bond …; register DR-C-46 | decided |
| DR-C-47 | `setBasketFactory` is Safe-only and one-shot; only the FeeRouter's is validated | M✓B | not stated | `SPEC:200` (R12 Q1), `SPEC:362` (IA2-002); register DR-C-47 | decided |
| DR-C-48 | No v4 constituent legs in v1; USDC/ARGUS Zap sells deliver constituents; Zap buys not limited | M | not stated | `SPEC:205` (R12 Q6), `SPEC:376` (IA2 U-1), `SPEC:430` and `SPEC:452` (§0.18 item 4, Q-26-1). Stale text at `SPEC:1939` until v2.27 (inconsistency …; register DR-C-48 | decided |
| DR-C-49 | Zap trust and stray tokens; no fallback for a blocklisted router | M | not stated | `SPEC:206` (R12 Q7), `SPEC:320` (R16a Q6), `SPEC:204` (R12 Q5), `SPEC:360` (IA2-004); register DR-C-49 | decided |
| DR-C-50 | Built but not in the spec: escrow binds IdentityClaims; transient callback flag | M✓B | 2026-10-07 | `docs/portal9/PORTAL9_P1B_REPORT.md:279-297`; no spec text until v2.27, which records both as built (§5 step 7, R-ESC-2; §0.19 item 16; …; register DR-C-50 | decided |
| DR-C-51 | The basket cap stays 3 (measured griefed); the path to 4 is written down | M | 2026-10-07 | `SPEC:540` (§0.20 item 1, the measured table and "Path to 4"), `SPEC:208` (§0.8 cap row); `docs/portal9/reports/BASKET_CAP_MEASUREMENT_2026-10-07.md`; register DR-C-51 | decided |
| DR-C-52 | A griefed price route counts as a worst-case launch, live routes as typical | M | 2026-10-07 | `SPEC:562` (§0.20 item 3), `SPEC:598`, `SPEC:2083` (§9.2). Measured at 3 constituents: griefed typical shape 12,924,710; griefed worst case …; register DR-C-52 | decided |
| DR-C-53 | F1: the price-read guard reserves no gas for the bond write (closed (u): on-chain 150,000 floor) | M | 2026-10-08 | `SPEC:563` (§0.20 item 4), `SPEC:603`, `SPEC:623` (Q-28-1), `SPEC:1321` (R-QR-7), `SPEC:2296` (§13); the report §0 F1; register DR-C-53 | closed (I5, DR-C-08) |

### Delta D1 and owner rulings through 2026-10-10 (session (u), spec v2.29 §0.21)

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-54 | Hook bond-read reserve 186,000 (I14) | M | 2026-10-08 | `DELTA_D1` row 2 and "I14" (`7c1b5a3c`); spec v2.29 §0.21 item 1b, R-MCAP-7, I-16; register DR-C-54 | decided |
| DR-C-55 | `wire` requires its ten addresses to be distinct (I8a) | M | not stated | `DELTA_D1` row 3 (`a4348c84`); spec v2.29 §0.21 items 1c, 7; register DR-C-55 | decided |
| DR-C-56 | Checked cast on the seed and opening buy (I8b) | M | 2026-10-09 | `DELTA_D1` row 4, "I8b detail" (`c47c17b7`); spec v2.29 R-POR-5; register DR-C-56 | decided |
| DR-C-57 | One Safe correction of a DEX factory's venue kind (I8d, option E) | M | 2026-10-09 | `DELTA_D1` row 5 (`e0bfeecb`); spec v2.29 R-LC-3, §7; register DR-C-57 | decided |
| DR-C-58 | LineControl paused at construction (I9) | M | not stated | `DELTA_D1` row 6 (`2903b1d8`); `TOOLING_D1` item 6; spec v2.29 R-LC-1, §5 step 0, §10 step 3; register DR-C-58 | decided |
| DR-C-59 | IDENTITY launches cannot be taken over, by the current payout mode (I11) | M | 2026-10-08 | `DELTA_D1` row 7 (`f5a8913a`); spec v2.29 §3, R-CTO-3. **Follow-up.** The site should not offer "apply for takeover" on an IDENTITY launch (site …; register DR-C-59 | decided |
| DR-C-60 | EURC and ARGUS TWAP-only; never a v4 route next to two TWAPs (PRICE-1) | M | ~~2026-10-08~~ 2026-10-15 | `TOOLING_D1` item 8 (`adcd894`); `RB` §1 "Price sources"; spec v2.29 R-QR-3, R-QR-4; register DR-C-60 | decided. **Corrected 2026-10-21 (run A8):** the ruling is M's of 2026-10-15, confirmed 2026-10-16, never ruled on 2026-10-08 (DR-C-60 (al), AF-02, `R2 J2`); the off-chain guard is DR-K-20 |
| DR-C-61 | The non-payee creator-of-record dead end is accepted (I3) | M | not stated | Spec v2.29 §0.21 item 3, R-CR-1b, §15. Related: DR-C-40; register DR-C-61 | decided |
| DR-C-62 | FEES-7 and FEES-4 accepted as Low / Info and skipped | M | 2026-10-07 | Spec v2.29 §0.21 item 5, §15; register DR-C-62 | decided |
| DR-C-63 | I7: bond-latch timing accepted as a risk; no `confirmBond()` | M | 2026-10-10 | Spec v2.29 §0.21 item 8, R-MCAP-7, §9.1 I-15, §13 I7, §15 "Live-USD bond"; register DR-C-63 | decided |
| DR-C-64 | The lock lane is removed; the vault becomes an optional dev-supply lock (done: v2.29 lane, v2.30 vault) | M | 2026-10-10 | Spec v2.29 §0.21 item 9; a "PENDING REDESIGN (owner, 2026-10-10)" note at the top of each lock-lane / R-LV-1 / DEC-4 section. The lane sections …; register DR-C-64 | decided |

### Vesting vault and the dev lock (session (aa), spec v2.30 §0.22)

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-65 | Vault scope: an optional dev-supply lock at launch, and a general-purpose vesting vault | M | 2026-10-10 | Spec v2.30 §0.22 A2; §6.13 (R-VV-1…R-VV-13); `VAULT_AND_LANE_REMOVAL_DESIGN.md` header; register DR-C-65 | decided |
| DR-C-66 | A lock's beneficiary is fixed forever at lock time | M | 2026-10-10 | Spec v2.30 §0.22 A3; R-VV-2; §15 "Fixed beneficiary"; register DR-C-66 | decided |
| DR-C-67 | G1: this line builds the vault; Redbullish out | M | 2026-10-09 | Spec v2.30 §0.22 A (G1); §0.1 item 1; §6.13; §12; §13 DEC-4. Supersedes DR-C-35's and DR-C-36's "Redbullish builds the vault" and DR-OPS-04's …; register DR-C-67 | decided |
| DR-C-68 | G2: the beneficiary is named at lock time; default the wallet that locked | M | 2026-10-09 | Spec v2.30 §0.22 A (G2); M's 2026-10-11 handoff §4–§5 (in chat, 2026-10-12); register DR-C-68 | decided |
| DR-C-69 | G3: locks are tied to the wallet that locked them, never re-resolved to the creator | M | 2026-10-09 | Spec v2.30 §0.22 A (G3); M's 2026-10-11 handoff §4–§5 (in chat, 2026-10-12); register DR-C-69 | decided |
| DR-C-70 | G3b: the schedule is chosen per launch, within limits | M | 2026-10-10 | Spec v2.30 §0.22 A (G3b); M's 2026-10-11 handoff §4–§5 (in chat, 2026-10-12); register DR-C-70 | decided |
| DR-C-71 | G3c: each lock's beneficiary is fixed forever; a later lock can name a different wallet | M | 2026-10-10 | Spec v2.30 §0.22 A (G3c); M's 2026-10-11 handoff §4–§5 (in chat, 2026-10-12); register DR-C-71 | decided |
| DR-C-72 | E1: a Portal size pass first, measured (R-POR-12's margin) | M | 2026-10-11 | Spec v2.30 §0.22 A (E1), R-POR-12; `SESSION_LOG.md` (x); `4181b9f`; register DR-C-72 | decided |
| DR-C-73 | E2: no dividends while locked; the vault is in every launch's exclusion set | M | 2026-10-11 | Spec v2.30 §0.22 A (E2), R-VV-12, R-TOK-4; register DR-C-73 | decided |
| DR-C-74 | E3: the dev lock's beneficiary is `openingBuyRecipient`; in the vault's own `lock`, zero = `msg.sender` | M | 2026-10-11 | Spec v2.30 §0.22 A (E3), R-VV-2, R-VV-13; register DR-C-74 | decided |
| DR-C-75 | E4: a fixed beneficiary that becomes unusable is accepted, and disclosed | M | 2026-10-11 | Spec v2.30 §0.22 A (E4); §15 "Fixed beneficiary"; register DR-C-75 | decided |
| DR-C-76 | E5: no top-up; every lock is a new id | M | 2026-10-11 | Spec v2.30 §0.22 A (E5), R-VV-2; register DR-C-76 | decided |
| DR-C-77 | E6: no extend | M | 2026-10-11 | Spec v2.30 §0.22 A (E6), R-VV-2; register DR-C-77 | decided |
| DR-C-78 | E7: anyone may release; it always pays the fixed beneficiary | M | 2026-10-11 | Spec v2.30 §0.22 A (E7), R-VV-5, R-VV-6, §15; register DR-C-78 | decided |
| DR-C-79 | E8: the schedule limits | M | 2026-10-11 | Spec v2.30 §0.22 A (E8), R-VV-3; `V5.md` §2.4; register DR-C-79 | decided |
| DR-C-80 | E9: no schedule pre-check in the Portal (variant 1c) | M | 2026-10-11 | Spec v2.30 §0.22 A (E9), §5 step 3, §15 "Late schedule refusal"; register DR-C-80 | decided |
| DR-C-81 | E10 OVERRIDDEN: a partial dev lock | M | 2026-10-11 | Spec v2.30 §0.22 A (E10), §5 step 12, R-POR-2, R-VV-13; (x); `81ff841`; register DR-C-81 | decided |
| DR-C-82 | E11: the schedule is relative to inclusion, recorded as absolute | M | 2026-10-11 | Spec v2.30 §0.22 A (E11), R-VV-2; register DR-C-82 | decided |
| DR-C-83 | E12 AMENDED: `OpeningBuy` unchanged by a dev lock | M | 2026-10-11 | Spec v2.30 §0.22 A (E12), R-POR-9, R-VV-10, R-VV-13; register DR-C-83 | decided |
| DR-C-84 | E13: no on-chain per-token lock index; a paginated per-beneficiary index | M | 2026-10-11 | Spec v2.30 §0.22 A (E13), R-VV-9; register DR-C-84 | decided |
| DR-C-85 | E14: no on-chain identity check of the vault in `wire`; the checker pins it | M | 2026-10-11 | Spec v2.30 §0.22 A (E14), R-POR-11; `V5.md` §2.4; `b10654b`; register DR-C-85 | decided |
| DR-C-86 | E16: `bucketState` returns a 4-tuple | M | 2026-10-11 | Spec v2.30 §0.22 A (E16); `LANE_REMOVAL.md` §1; `077f682`; register DR-C-86 | decided |
| DR-C-87 | E17: DELTA_D1's I1 is moot; I8c is moot | M | 2026-10-12 | Spec v2.30 §0.22 A (E17) and "E17: I1 and I8c"; `DELTA_D1.md` "NOT in this delta"; I1 moot confirmed by M, 2026-10-12; register DR-C-87 | **decided** (I1 moot and I8c moot, both confirmed by M, 2026-10-12; I8c = the vault-rewrite guards of the 10-08 review §3, `audit/RECONCILE_1008.md` §4) |
| DR-C-88 | E18: `PortalWiring.lockVault` renamed `vestingVault`, same position (slot 7) | M | 2026-10-11 | Spec v2.30 §0.22 A (E18), R-POR-11; `81ff841`; register DR-C-88 | decided |
| DR-C-89 | E20: the vault's name is `ArgusV6VestingVault` | M | 2026-10-11 | Spec v2.30 §0.22 A (E20); register DR-C-89 | decided |
| DR-C-90 | C10: the hook's bond-read reserve 187,000 (re-measured over address layouts; 204,000 since DR-C-94) | M | 2026-10-12 | Spec v2.30 §0.22 A / D (C10); `3339d39f`; register DR-C-90 | superseded (value) by DR-C-94; the layout measurement stays |
| DR-C-91 | R2-C-1: `releaseMany` is all-or-nothing against planted locks (accepted in the contract) | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-C-1; spec v2.30 §6.13 R-VV-6 note; register DR-C-91 | decided |
| DR-C-92 | R2-C-4: a lock naming a launch's creator can be forged; the per-beneficiary index can be spammed (Info) | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-C-4; register DR-C-92 | decided |
| DR-C-93 | R2-C-5: `correctDexFactoryKind`'s premise holds for single-shape factories only (Info) | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-C-5; register DR-C-93 | decided |
| DR-C-94 | R2-C-2: the bond-read reserve 204,000; I-16 covers single- and two-hop routes; 3+ hops accepted | M | 2026-10-13 | Spec v2.30 §0.22 A / D (C10), I-16, §15; `b41aa913`, `7aad7604`; register DR-C-94 | decided (regeneration: the hook's init code hash, session (ah)); its coverage is DR-C-95's guarantee (option D) |
| DR-C-95 | RA-C-1: the reserve stays 204,000 (option D): UR one and two hops guaranteed; 3+ hops and every Zap sell accepted; every Zap call ≥ 2,300,000 gas | M | 2026-10-13 | `REAUDIT_CONTRACTS_TOOLING.md` RA-C-1, RA-T-4; `RA-C-1_first_party_tail_measurement.md`; `8de7c67a`; spec v2.30 I-16, §15; register DR-C-95 | decided (option D, 2026-10-13; Zap buys a thin-margin case and RA-T-4 closed, 2026-10-14; no `src/` change) |
| DR-C-96 | I8: `correctDexFactoryKind` is option E; "unused" is not checked on chain (accepted) | M | 2026-10-08 | M's I8 ruling of 2026-10-08 (`R2 J1`, `audit/P9_AUDIT_FINAL_CHANGES.md` §3.1); spec v2.29 §0.21 item 1e, v2.31 §0.23 AF-74; `DELTA_D1.md` row 5; tests `test_DeltaD1_I8d_*`; session (al); register DR-C-96 | decided (recorded 2026-10-16, AF-74) |
| DR-C-97 | RA-C-1 restated: a Zap sell can revert in a gas band, even with a working registry (accepted) | M✓B | 2026-10-16 | `R2 J8`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.6; spec v2.31 I-16, §15; audit package §11; session (al); register DR-C-97 | decided (CONFIRMED, AF-60) |
| DR-C-98 | `wire`'s vault slot is not checked against the PoolManager, PositionManager, FeeRouter or Portal: enforced off chain | M✓B | 2026-10-16 | `R2 J8` (`src/libraries/ArgusV6LaunchMath.sol:325-343`); `eab9113d`; session (al); register DR-C-98 | decided (CONFIRMED, AF-61) |
| DR-C-99 | A double-entry-point token's locked balance is sweepable through its second address (accepted as Info) | M✓B | 2026-10-16 | `R2 J8` (`src/ArgusV6VestingVault.sol:84`, `:183-189`); `16906f6b`; session (al); register DR-C-99 | decided (CONFIRMED, AF-62) |
| DR-C-100 | Rebase and reflection yield on a locked token becomes sweepable surplus (accepted) | M✓B | 2026-10-16 | `R2 J8`; `16906f6b`; session (al); register DR-C-100 | decided (CONFIRMED, AF-63) |

### Audit round 3 (`R3`; session (am), spec v2.32 §0.24)

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-C-101 | J10 (DL25): the opening buy may cross the bond | M | 2026-10-17 | `R3` J10; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test/p1d/ArgusV6Portal.t.sol` (three tests); register DR-C-101 | decided (AF-100; `R3`'s recommendations confirmed 2026-10-19) |
| DR-C-102 | J11 (DL26): a contract launcher names its creator of record | M / the dev team (the address key; M may veto) | 2026-10-17 | `R3` J11; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test_AF101_…` (four tests); AF-120: session (am-1), run A5b, `test_AF120_…` (four tests), mutant P21f; register DR-C-102 | decided (AF-101; SPLIT and IDENTITY 2026-10-19; the address key is the launcher, AF-120; the impersonation it left open closed by DR-C-106) |
| DR-C-103 | A rejected takeover application's fee goes to the router | M | 2026-10-18 | `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `invariant_R_CTO_5_routerOwedApprovedAndRejectedFees`; register DR-C-103 | decided (AF-102) |
| DR-C-104 | Dust sells in second 0 (accepted) | M | 2026-10-18 | `R3` (`ArgusV6FeeMath.sol:39`, `ArgusV6TaxHook.sol:607-611`); `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test_R_HOOK_5_dustSellInSecondZero`; register DR-C-104 | decided (accepted; AF-104) |
| DR-C-105 | The Zap: the amount error, and the whitelist policy | M | 2026-10-18 | `R3` (`src/ArgusV6Zap.sol:181`); `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test_AF103_launchLegAboveInt256MaxIsSafeCastError`; register DR-C-105 | decided (AF-103, AF-105) |
| DR-C-106 | `Launched` names the launcher | M | 2026-10-19 | Run A5b's finding 1; M's ruling, 2026-10-19; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10 (AF-121, AF-122); spec v2.32 §0.24, §5 step 13, R-POR-9, R-CR-1b; session (am-2), run A5c; `test_AF121_…`, mutant P21g; register DR-C-106 | decided (AF-121) |

## 2. Deploy tooling

### Deploy tooling

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-D-01 | The deploy tooling is the only supported path (tool-first rule) | M | 2026-10-07 | M, 2026-10-07: `RB:14-29` and §3 (`RB:133-163`); `ACL:246-254` (entry (k)); commit `9cf4d29d`. **This reading confirmed by M, 2026-10-07 (n)** …; register DR-D-01 | decided |
| DR-D-02 | J-R2-SC accepted: forge never verifies `safeCreationTx` (superseded (u): the forge gate verifies it, I6) | M | 2026-10-08 | `ACL:176` (row J-R2-SC), `ACL:246-248`; `RB:23-25`. M, 2026-10-07; register DR-D-02 | decided |
| DR-D-03 | Canary path trusts the predicted line on a direct forge run | M | not stated | `ACL:256-259` (entry (k), correcting (j)'s wording); `RB:26-29`; register DR-D-03 | decided |
| DR-D-04 | The forge gate pins Arc's known values from one source | M | 2026-10-06 | M, 2026-10-06 (j) ruling 1: `ACL:169`, `:173`, `:175`, `:270-275`; `RB:87-106`; commits `50f0ccbe`, `77e8f3b3`, `f39d6f95`, `dd6e3509`, `0d9884a9`; register DR-D-04 | decided |
| DR-D-05 | ~~Measured values are not pinned; M's diff review is the control~~ Pin bounds, not values: each measured value within its band of the last approved one, or M accepts the change explicitly | ~~B~~ M | not stated | `RB:95-97`; register DR-D-05 | decided. **Corrected 2026-10-21 (run A8):** AF-91, CONFIRMED by M 2026-10-16 (DR-D-05 (al)): the approval refuses a value outside its band until M accepts it (`remeasure.py approve --accept`); `eab9113d`; runbook §3.2 |
| DR-D-06 | Config freshness: `measuredAtBlock` at most 170,000 blocks old | M | 2026-10-06 | M, 2026-10-06 (j) ruling 3: `RB:73`; `ACL:170`, `:276-277`; register DR-D-06 | decided |
| DR-D-07 | teamWallet may equal the Safe | M | 2026-10-06 | M, 2026-10-06 (j) ruling 2: `RB:65`; `ACL:170`, `:276`; register DR-D-07 | decided |
| DR-D-08 | The cold identity key is checked; ~~the two hot keys are not compared to the Safe owners~~ no signer key may be a Safe owner or a role address | M | 2026-10-06 | M, 2026-10-06 (j) ruling 4: `RB:67`; `ACL:170`, `:278`. Hot keys: `RB:67` ("The two hot signer keys are not compared to the Safe's owners"); register DR-D-08 | decided. **Corrected 2026-10-21 (run A8):** ruled for all three signer keys (AF-01) and built (AF-04, M 2026-10-17; `5e61ffe3`): the preflight refuses any of `line.identitySigners.signers` that is a Safe owner, the deployer, the pauser or any other role address (DR-D-08 (al), (al-2)) |
| DR-D-09 | Role separation for keeper, canary trader and deployer | M | not stated | `RB:60`, `RB:69-70`; `ACL:310` ((i) Low 14); `docs/portal9/audit/IA_R3_REPORT.md:294`, `:468`, `:668` (M's IA-R3b/c answers); register DR-D-09 | decided |
| DR-D-10 | Audit binding: the tool runs only at the audited commit | B | 2026-10-06 | `RB:74`; `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` (PH-2); register DR-D-10 | decided |
| DR-D-11 | RPC rules for the deploy | M | 2026-10-08 | `RB:66`; register DR-D-11 | decided. **Corrected 2026-10-21 (run A8):** official RPCs only (u), and dRPC retired (M, 2026-10-16; AF-107, DR-OPS-41): the two RPCs are the paid node (its host in `rpc.paidNodeHosts`) and `rpc.mainnet.arc.io` (DR-D-11 (am)) |
| DR-D-12 | Safe checks fail closed; IA3-005 accepted without a measured pre-fix red | M | not stated | `SPEC:363` (IA3-005), `SPEC:432` (§0.18 item 6), `SPEC:416` (§0.17: creation verification, nonce, two RPC scans mandatory); v1.5.0 and the …; register DR-D-12 | decided |
| DR-D-13 | Null addresses refuse; canary roles refuse only at the canary | M | not stated | `SPEC:238` (R12b Q6), `SPEC:342` (R17d Q3); register DR-D-13 | decided |
| DR-D-14 | Every off-chain consumer takes addresses from the predicted file | M | 2026-10-06 | `SPEC:433` (§0.18 item 7, M, 2026-10-06); runbook extension `RB:222-223`; register DR-D-14 | decided |
| DR-D-15 | Bundle structure | M | not stated | `SPEC:284-288`, `:288` (R17 Q1–Q4, Q6, Q8); register DR-D-15 | decided |
| DR-D-16 | Linked Portal build; Etherscan inputs generated, not committed | M | not stated | `SPEC:144` (Q-R8-10), `SPEC:287` (R17 Q5), `SPEC:292` (R17 Q12); register DR-D-16 | decided |
| DR-D-17 | Canary order: one Safe transaction per canary launch | M | not stated | `SPEC:303` (R18 Q1); register DR-D-17 | decided |
| DR-D-18 | Canary seed tolerance 5% and allowance reset | M | not stated | `SPEC:323-325` (R17c Q1–Q3); register DR-D-18 | decided |
| DR-D-19 | Canary roles and funding | M | not stated | `SPEC:305` (R18 Q3), `SPEC:327` (R17c Q5), `SPEC:340-341` (R17d Q1–Q2); register DR-D-19 | decided |
| DR-D-20 | Canary buys use `amountOutMinimum` 0 (superseded (u): quote less 1%) | ~~B~~ M (DEPLOY-11) | 2026-10-08 | `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3 (Low 10); register DR-D-20 | decided. **Corrected 2026-10-21 (run A8):** superseded by M (DEPLOY-11, 2026-10-08), and AF-92 CONFIRMED 2026-10-16: no change needed (the only canary opening buy, the EURC dev lock's, takes the dry run's output less 1%) |
| DR-D-21 | A reverted canary batch: 12.2 while `nonce()` is 3; after a launch, the runbook §6.3 procedure | M | 2026-10-07 | `RB` §6.3, §6 and §8 ("A canary batch reverts"); `ACL:253-254` (the earlier rule). **Confirmed by M, 2026-10-07 (p):** the rebuild (step 3), a …; register DR-D-21 | decided |
| DR-D-22 | Change control during the deploy | M | not stated | `RB:148-158`; `ACL:251-252`; register DR-D-22 | decided |
| DR-D-23 | Rehearsal on a local Arc fork, re-run before mainnet, with the real keeper | M | not stated | `SPEC:289`, `:289`, `:306`, `:326-327`; `RB:702-725`; `ACL:293-296`; register DR-D-23 | decided |
| DR-D-24 | Logged deploy-tooling Lows | ~~B~~ M | 2026-10-06 | `docs/portal9/audit/PRE_HANDOFF_DELTA_2026-10-06.md` §3; `ACL:282-285`, `:313-317`; register DR-D-24 | decided. **Corrected 2026-10-21 (run A8):** AF-93, CONFIRMED by M 2026-10-16: the three Lows that bind inputs fixed (`eab9113d`), the rest accepted, each with its line (DR-D-24 (al)) |
| DR-D-25 | Verify-batch tool and anchor sheet; owners and threshold from the config (DEPLOY-1..4) | M | 2026-10-08 | `TOOLING_D1` item 9 (`029fcd6`); spec v2.29 §10 step 4; register DR-D-25 | decided |
| DR-D-26 | The Portal 8 treasury Safe is never team or buyback (DEPLOY-5..8); the add-on check is open | M | not stated | `TOOLING_D1` item 10 (`f489e1a`), "Open items"; spec v2.29 R-FR-3, §10 step 4; register DR-D-26 | **decided; OPEN: the add-on check** (Potato (address and type), then the dev team) |
| DR-D-27 | Broadcasting through `tools/portal9-broadcast` (DEPLOY-10..15) | M | 2026-10-08 | `TOOLING_D1` item 12 (`fb2f551`); spec v2.29 §10 steps 5–6; register DR-D-27 | decided |
| DR-D-28 | Stage B is re-runnable (I9c) | M | not stated | `TOOLING_D1` item 5 (`a029de8`); spec v2.29 §10 step 2; register DR-D-28 | decided |
| DR-D-29 | The price-read cap and TWAP windows are pinned (DEPLOY-17) | M | not stated | `TOOLING_D1` item 7 (`0304971`); spec v2.29 R-QR-3, §10 step 4; register DR-D-29 | decided |
| DR-D-30 | No paid RPC key in committed reports or config (DEPLOY-9) | M | not stated | `TOOLING_D1` item 11 (`af82179`); register DR-D-30 | decided |
| DR-D-31 | E15: the vault is deployed in stage A by CREATE2 with the Safe; `N_LINE` 17; the `lockVault` input removed | M | not stated | Spec v2.30 §0.22 A (E15), §10 step 3 item 4; `V5.md` §2.1–§2.3; `b10654b`; register DR-D-31 | decided |
| DR-D-32 | R2-T-1 / R2-T-2: only a Portal-deposited lock is the canary's dev lock (eventscan, CanaryPortal9Status) | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-1, R2-T-2; `d1722963`, `3bd6362a`; register DR-D-32 | decided |
| DR-D-33 | R2-T-3: the line and the vault are checked before stage B's irreversible wire | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-3; `45b8eae6`; register DR-D-33 | decided |
| DR-D-34 | R2-T-6: the DEPLOY-15 approval stays a hash file approved by M's commit; the broadcaster is audit-bound | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-6; `45b8eae6`; register DR-D-34 | decided |
| DR-D-35 | R2-T-7: `verify_batch` binds every call's target and value and the MultiSend; `verify` needs the chain | M / B | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-7; `15297222`; register DR-D-35 | decided |
| DR-D-36 | R2-T-8: `_standIns` skips DEPLOY-15 only on a verified local anvil tied to the run | M / B | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-8; `45b8eae6`; register DR-D-36 | decided |
| DR-D-37 | R2-T-4, R2-T-5, R2-T-9, R2-T-10: endpoint, redaction and event-scan hardening; the Info notes | M | 2026-10-13 | `CONTRACTS_TOOLING_FINDINGS.md` R2-T-4/5/9/10; `15297222`, `45b8eae6`, `d1722963`; register DR-D-37 | decided |
| DR-D-38 | RA-T-1: the rehearsal guard's block-hash tie proves the same chain, not a local fork (accepted) | M | 2026-10-13 | `REAUDIT_CONTRACTS_TOOLING.md` RA-T-1; `618640bb`; register DR-D-38 | decided (accepted) |
| DR-D-39 | RA-T-2: `verify_batch` binds every call's arguments | M / B | 2026-10-13 | `REAUDIT_CONTRACTS_TOOLING.md` RA-T-2; `618640bb`; register DR-D-39 | decided |
| DR-D-40 | RA-T-3, RA-T-5, RA-T-6, RA-T-9, RA-T-10, RA-T-11: loopback, guard tests, redaction, audit binding, the pre-wire nonce | M | 2026-10-13 | `REAUDIT_CONTRACTS_TOOLING.md`; `618640bb`; register DR-D-40 | decided |
| DR-D-41 | RA-T-7, RA-T-8: the status line's lock walk and the scan's cross-check coverage (accepted Info) | M | 2026-10-13 | `REAUDIT_CONTRACTS_TOOLING.md` RA-T-7, RA-T-8; register DR-D-41 | decided (accepted) |
| DR-D-42 | check-reqs: an amended requirement needs a test dated at or after its amendment | M✓B | 2026-10-16 | `R2 J7`; `tools/check-reqs`, `tools/check-reqs-tests` (5 new tests); `963890e6`, `c54676f7`; session (al); register DR-D-42 | decided (CONFIRMED, AF-44) |
| DR-D-43 | The USDC canary buys (12.5) and the canary cranks (12.7) run from the keeper's driver, not forge | M | 2026-10-15 | `R2 J4`; runbook 12.5, 12.7, §3.0; deploy-scripts report §5.3; `eab9113d`; session (al); register DR-D-43 | decided (AF-10); its open part (the USDC buys) closed by DR-D-47 (AF-18) |
| DR-D-44 | Freshness extension: a deploy past 170,000 blocks re-measures, M approves again, the preflight re-runs | M | 2026-10-15 | `R2 J4`; `tools/deploy-config/remeasure.py`, `test_remeasure.py`; `eab9113d`; session (al); register DR-D-44 | decided (AF-11) |
| DR-D-45 | No RPC URL on a command line; `ARC_RPC_URL` only on an official or pinned host | M | 2026-10-15 | `R2 J4`; `tools/deploy-config/rpc.py` and every tool; `test_rpc.py`, `test_runbook.py`; `eab9113d`; session (al); register DR-D-45 | decided (AF-13) |
| DR-D-46 | Slither's reentrancy detectors run on `src/` (27 results, no defect) | M✓B | 2026-10-16 | `R2 runs`; `AUDIT_PACKAGE_DRAFT.md` §10; `f1d6f3e6`; session (al); register DR-D-46 | decided (CONFIRMED, AF-49) |
| DR-D-47 | The USDC canary buys (12.5) from `tools/portal9-broadcast canary-trade-usdc`, cast against the node | M | 2026-10-17 | M, 2026-10-17; `tools/portal9-broadcast`, `test_portal9_broadcast.py` (`AF18UsdcCanaryBuys`, 13 tests); runbook 12.5 (b); `70f53284`; session (al-2); register DR-D-47 | decided (AF-18) |
| DR-D-48 | The freshness extension after bundle 1: `measuredAtBlock` only | M | 2026-10-19 | `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test_remeasure.py` (`AF110ExtensionAfterBundle1`, `AF110RehearsalFork`); runbook §3.2; register DR-D-48 | decided (AF-110; the fork test 2 / 2 in run A6) |

## 3. Keeper

### Keeper

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-K-01 | O-15: sign every Portal 9 send at `KEEPER_MAX_GAS` | M | 2026-10-06 | M, 2026-10-06 (h): `HO:371-379` (§A item 1); `AS2:398` (O-15 is the audit's optimisation ID, not a Global Keeper PRD open item), `AS2:696`; register DR-K-01 | decided |
| DR-K-02 | `eth_simulateV1` at the exact signed gas is the mandatory P9 preflight | B | not stated | `HO:176-189`; `[KFIX]` `keeper/src/core/rpc/pool.ts:1126-1132`; audit fix D-3 (`AS2`); register DR-K-02 | decided (the `eth_call` fallback rule: DR-K-13, decided 2026-10-12) |
| DR-K-03 | The 4th reorg recovery of one subject within 60 min is refused | M | 2026-10-06 | M, 2026-10-06 (h): `HO:387-389`, `HO:278`; `AS2:700`. The alert-outlives-cause gap (H-2) was fixed by the builder on 2026-10-07 …; register DR-K-03 | decided |
| DR-K-04 | Reorg quarantine (H22a, H22c) and how it is cleared | M | 2026-10-06 | M, 2026-10-06 (b), (c), (d): `HO:575-578`, `:587-597`, `:602-612`; L-R2-1 and bulk behaviour `HO:838`; register DR-K-04 | decided |
| DR-K-05 | H14: the mempool-conflict check is best-effort | M | 2026-10-06 | M, 2026-10-06: `HO:579-581`; register DR-K-05 | decided |
| DR-K-06 | Finalized-block pin deferred until the paid endpoint is measured | M | 2026-10-06 | M, 2026-10-06 (c): `HO:594`; `AS2:637`; register DR-K-06 | decided |
| DR-K-07 | Gas price ceiling and fee bump | B | not stated | `HO:120`; audit K-1 (`HO:639-641`); register DR-K-07 | decided |
| DR-K-08 | Step-3b results accepted as they are | M | 2026-10-06 | M, 2026-10-06 (h): `HO:380-386` (§A item 2); `AS2:697-699`; register DR-K-08 | decided |
| DR-K-09 | Keeper behaviour the spec relies on | M | not stated | `SPEC:268` (R14 Q1), `SPEC:175` (Q-B4), `SPEC:222` (R10c Q3); register DR-K-09 | decided |
| DR-K-10 | Portal 8 failover crank ~~off~~ on at cutover (DR-K-18); optional P9 bond refresh off | ~~B~~ M | not stated | `HO:534` (H12), `:864`; `GKPRD:478` (O5); register DR-K-10 | decided. **Corrected 2026-10-21 (run A8):** the bond refresh is off at deploy by M's ruling (2026-10-16, D-1; AF-03), no longer a builder default; the Portal 8 failover is on at cutover with the cutover preflight (AF-25, DR-K-18, keeper `34f0fa6a`) (DR-K-10 (al), (al-2)) |
| DR-K-11 | Logged keeper Lows | B | not stated | `AS2` §9 (`:629-638`); `HO` §B.1; A-4: `AS2:547`, `:671`; register DR-K-11 | decided |
| DR-K-12 | Which document governs the keeper | M | 2026-10-07 | `GKPRD` line 384 (§7.4: it replaces §8.4); spec v2.27 §0.19 answer 5 and the note at §8.4's head (session (n)). Inconsistency 8, resolved; register DR-K-12 | decided |
| DR-K-13 | The keeper's `eth_call` fallback versus spec §8.4: degraded mode only | M | 2026-10-12 | Spec v2.30 §0.22 A (K13), §8.4, §13 K-FB; PR #145 `1000dcd2`, `b0e5c962`; register DR-K-13 | decided |
| DR-K-14 | RA-K-1: a nonce waiting behind a closed module gate raises `module-gated` per nonce; only an explicit `false` cancels | M | 2026-10-13 | keeper `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-K-1; `keeper/HANDOFF.md` "Re-audit fixes"; `9b63da7a`; register DR-K-14 | decided |
| DR-K-15 | `module-gated` also goes critical when all sending is stopped (`"send": false` or `KEEPER_SEND=0`): accepted as built | M | 2026-10-14 | keeper `f2c99fbc`: `keeper/HANDOFF.md` "Re-audit fixes"; register DR-K-15 | decided |
| DR-K-16 | RA-K-2…RA-K-5: C9 off critical; wrong P8 params critical; unknown-pool updates pruned; head refresh throttled | M | 2026-10-13 | keeper `f2c99fbc`: `REAUDIT_KEEPER_SITE.md` RA-K-2…5; `0aa8924c`, `4d9bb5af`; register DR-K-16 | decided |
| DR-K-17 | A keeper crank of any mode needs a valid alert webhook; the hand-off check requires disclosure D-1's five conditions | M✓B | 2026-10-16 | `R2 J5`; keeper `portal9/audit-final-1-keeper` `441e3814`; `DISCLOSURES.md` D-1 (`16906f6b`); session (al), (al-2); register DR-K-17 | decided (CONFIRMED, AF-24; AF-24b, AF-24c) |
| DR-K-18 | Portal 8 failover crank on at cutover; the old keeper stoppable only after the cutover preflight | M✓B | 2026-10-16 | `R2 J5`, K2; keeper `34f0fa6a`; runbook §10 (`eab9113d`); session (al), (al-2); register DR-K-18 | decided (CONFIRMED, AF-25; K2 in §6) |
| DR-K-19 | One launch per pass on day 1, with its bound | M✓B | 2026-10-16 | `R2 J5`, K3; `keeper/HANDOFF.md` "P9 audit final: keeper rows"; keeper `47031d72`; session (al), (al-2); register DR-K-19 | decided (CONFIRMED, AF-27) |
| DR-K-20 | PRICE-1's off-chain guard: the keeper alerts on an EURC or ARGUS TWAP that differs from a second venue's spot | M✓B | 2026-10-16 | From AF-02 (DR-C-60); keeper `e83704c1`; session (al), (al-2); register DR-K-20 | decided (CONFIRMED, AF-29); its venues and bands are a deploy input (§4.8 #8) |
| DR-K-21 | The hand-off check's three modes: `--pre-deploy`, full, `--post-deploy` | M / B | 2026-10-17 | `keeper/HANDOFF.md` "Run B2", "Run B3"; `c7d2804e`, `738fc15a`, `12da2158`; `audit/P9_AUDIT_FINAL_CHANGES.md` AF-24b, AF-24c; session (al-2); register DR-K-21 | decided (AF-24b: M; AF-24c: the dev team, M informed) |
| DR-K-22 | The keeper's official-host allowlist (startup, evidence scripts, probes); official hosts printed by name | M / B | 2026-10-17 | `keeper/HANDOFF.md` "Run B2", "Run B3"; `f989f13d`, `b11d498b`, `e5955943`; `audit/P9_AUDIT_FINAL_CHANGES.md` AF-26b, AF-26c; session (al-2); register DR-K-22 | decided (AF-26b: M; AF-26c: the dev team, M informed) |
| DR-K-23 | Keeper residuals from run B3: three accepted, three queued | B | 2026-10-17 | `audit/P9_AUDIT_FINAL_CHANGES.md` AF-28b; session (al-2); register DR-K-23 | decided (the dev team, M informed); the three queued done in keeper run B4 (`fbb58631`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 row 6, §8), and the accepted #4 and #5 fixed anyway in run B8 (`317b6a6c`, AF-146) |

## 4. Site

### Indexes

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-01 | Q1: a halted index is cleared only by the halt-clear tool | M | 2026-10-06 | M, 2026-10-06 (d): `PR144k:613-628`; `SL:439-443`; register DR-S-01 | decided |
| DR-S-02 | Q2: optional second endpoint before an index halts | M | 2026-10-06 | M, 2026-10-06 (d): `PR144k:630-637`; `ark-web/tools/portal9-indexer/endpoints.ts`; register DR-S-02 | decided. **Corrected 2026-10-21 (run A8):** dRPC is never the second endpoint (DR-S-02 (am), DR-OPS-41); with the paid node as the index primary it is **`rpc.mainnet.arc.io`**, as #144's `PORTAL9_INDEX_CONFIRM_RPC_URL` (DR-S-02 (am-6); site run C7 `a55e0c02`, `60d05ad3`; AF-118, AF-158) |
| DR-S-03 | Q3: the events API stays public, with caps | M | 2026-10-06 | M, 2026-10-06 (d): `PR144k:639-662`. Whether M set the default numbers or the builder did: not recorded; register DR-S-03 | decided |
| DR-S-04 | Readers refuse a stale index | B | not stated | `ark-web/lib/portal9IndexHalt.ts:51-53`; register DR-S-04 | decided |
| DR-S-05 | A reorg behind the checkpoint halts the index; no rewind | B | 2026-10-06 | Site PR body (c) (`outputs/argus/PR144_BODY_2026-10-06c.md:45-46`); register DR-S-05 | decided |
| DR-S-06 | "Every Portal 9 event" = the 106 events the Portal 9 contracts emit, ~~only~~ plus ERC-20 Transfer and PoolManager Swap for launch tokens and pools | ~~B~~ M | 2026-10-06 | Site PR body (c) (`outputs/argus/PR144_BODY_2026-10-06c.md:19`, `:40-42`, `:95`); register DR-S-06 | decided. **Corrected 2026-10-21 (run A8):** decided by M, 2026-10-16 (AF-39, AF-94 CONFIRMED; DR-S-37); done on the site branch `f16dec3f` (DR-S-06 (al), (al-2)); the site spec records it as decided, run C7 `2d0d2841` (AF-154) |

### Identity claims and the claim monitor

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-07 | Claim states; Claimable is the live `owedTo` | M | 2026-10-06 | M, 2026-10-06 (e): `SL:499-500`; `PR144k:534-549` (three states; "Dust claim" was added in (g), DR-S-14); batching …; register DR-S-07 | decided |
| DR-S-08 | Signer services are out of scope for #144; signer-log reconciliation disabled | M | 2026-10-06 | M, 2026-10-06 (e): `SL:498`; `PR144k:532`; `ark-web/lib/portal9SignerLogs.ts:9`, `:34-35`; register DR-S-08 | decided |
| DR-S-09 | The claim monitor is event-only and sends no alerts | M | 2026-10-06 | M, 2026-10-06 (e): `SL:501-504`; `PR144k:561-580`; `ark-web/lib/portal9ClaimMonitor.ts:168-178`; register DR-S-09 | decided |
| DR-S-10 | Large-claim threshold keyed by quote token, off unless set | M | 2026-10-06 | M, 2026-10-06 (f): `CLM:34`; `ark-web/lib/portal9ClaimMonitor.ts:205-206`; `PR144k:471-474`; register DR-S-10 | decided |
| DR-S-11 | Change-near-claim window 600,000 blocks | M | 2026-10-06 | M, 2026-10-06 (f): `ark-web/lib/portal9ClaimMonitor.ts:203-204`; `CLM:35`; `PR144k:476-481`; register DR-S-11 | decided |
| DR-S-12 | Monitor access: bearer token; JSON is bearer-only | M | 2026-10-06 | M, 2026-10-06 (f) and (h): `CLM:33`, `:61-63`; `ark-web/integrations/README.md:26`; `PR144k:482-489`; register DR-S-12 | decided |
| DR-S-13 | Operator login: httpOnly cookie; limiter never locks out; page off by default | M | 2026-10-06 | M, 2026-10-06 (g) cookie, (h) limiter, (e) page flag: `CLM:40-75`; `PR144k:303-317`; `ark-web/DEPLOYING.md:180`; register DR-S-13 | decided |
| DR-S-14 | "Claimed" = the contract's `claimedFrom` | M | 2026-10-06 | M, 2026-10-06 (g): `CLM:85-114`; `ark-web/lib/portal9ClaimMonitor.ts:126-131`, `:156-160`; `PR144k:330-345`; register DR-S-14 | decided |

### Trading and launch UI

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-15 | No relayer in v1 | M | 2026-10-06 | `SPEC:428` and `SPEC:435-446` (§0.18 item 2, M, 2026-10-06); site PR body (b) (`outputs/argus/PR144_BODY_2026-10-06b.md:51-52`); register DR-S-15 | decided |
| DR-S-16 | Gas figures are estimates; estimate after the typed-data signature | M | 2026-10-06 | `SPEC:427` (§0.18 item 1); site PR body (b) (`outputs/argus/PR144_BODY_2026-10-06b.md:50`); register DR-S-16 | decided |
| DR-S-17 | Trading UI: slippage 0.1–10% (default 1%), 60 s quote life | M✓B | 2026-10-06 | `SPEC:431` (§0.18 item 5); builder choice in (b), kept by M in (c) (`outputs/argus/PR144_BODY_2026-10-06c.md:58`); …; register DR-S-17 | decided |
| DR-S-18 | Zap address from configuration pinned to the manifest | M | 2026-10-06 | M, 2026-10-06 (c): `PR144k:666-669`; `ark-web/DEPLOYING.md:176`; register DR-S-18 | decided |
| DR-S-19 | Trading builder defaults | B | 2026-10-06 | Site PR body (b) (`outputs/argus/PR144_BODY_2026-10-06b.md:16`, `:30-31`) and (f) (`PR144k:441-455`); `ark-web/lib/portal9Trade.ts:388`; register DR-S-19 | decided |
| DR-S-20 | Feature flags default off | B | not stated | `PR144k:675-686`; `ark-web/DEPLOYING.md:160-180`; register DR-S-20 | decided |
| DR-S-21 | The site shows the decoded launch details before a permit signature | M | 2026-10-06 | `SPEC:382` (IA1 Q4); register DR-S-21 | decided |

### CTO monitor

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-22 | CTO monitor deferred to a follow-up PR | M | 2026-10-06 | M, 2026-10-06 (h) "DEFERRED" (`ark-web/tools/portal9-cto-monitor/README.md:3`); M, 2026-10-07 follow-up PR (`ACL:255`); register DR-S-22 | decided |
| DR-S-23 | CTO monitor design decided; "buy monitor" dropped | M | 2026-10-06 | M, 2026-10-06 (h): `ark-web/tools/portal9-cto-monitor/README.md:5-11`; register DR-S-23 | decided |

### Integrations

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-24 | DefiLlama: forfeits stay under holder dividends | M | 2026-10-06 | M, 2026-10-06: `ark-web/integrations/README.md:23`; register DR-S-24 | decided. **Corrected 2026-10-21 (run A8):** M's I11 ruling (AF-77, `R2 J1`): "Fix later: the DefiLlama adapter labels forfeits as dividends; on chain they go to the platform"; reporting only, no owner or date named (DR-S-24 (al)) |
| DR-S-25 | DefiLlama: the 80% buyback leg is ProtocolRevenue | M | 2026-10-06 | M, 2026-10-06: `ark-web/integrations/README.md:24`; register DR-S-25 | decided |
| DR-S-26 | Integrations: basket valuation; local only; GeckoTerminal unverified | M | not stated | `ark-web/integrations/README.md:5`, `:27`, `:58-60`; register DR-S-26 | decided |

### Site risks accepted or open

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-27 | Residual site Lows ~~logged, not fixed~~ fixed (the four of AF-95) | ~~B~~ M | 2026-10-06 | `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4. Not shown to M one by one (as far as the record shows); register DR-S-27 | decided. **Corrected 2026-10-21 (run A8):** AF-36, AF-95 CONFIRMED by M 2026-10-16: the opening buy's minimum out, CSP without `unsafe-inline`, HSTS, the WalletConnect dependency removed (DR-S-38); done on the site branch `44f4a2dc` (DR-S-27 (al), (al-2)) |
| DR-S-28 | No server log line or error response carries a secret | M | not stated | `PR144k:12-58` ("New in this push (k, part 2)"), `PR144k:101-103`; register DR-S-28 | decided |
| DR-S-29 | A claim signed with the cold identity key is an anomaly; the claim monitor must flag it | M | 2026-10-07 | register DR-S-29 | **decided; OPEN: the monitor's cold-key flag (follow-up PR)** (~~the dev team (site follow-up PR)~~ Potato). **Corrected 2026-10-21 (run A8):** restated for three independent services (DR-S-29 (al-2), AF-84): the backup key is one of the three signers and does not sign in normal operation; the flag is site spec §3.3's `cold-key-claim`, its build the follow-up PR's; its owner is whoever runs the three services (AF-34 (c), DR-S-34), which Potato names (§4.8 #1); which key is the cold one is a deploy input (DR-OPS-40) |

### Vesting vault UI (session (aa))

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-S-30 | E19: what the site shows for the vault | M | not stated | Spec v2.30 §0.22 A (E19); design E19; register DR-S-30 | decided; not built (PR #144) |
| DR-S-31 | G5: the site is a spec for Potato | M | 2026-10-12 | Spec v2.30 §0.22 A (G5); `POTATO_HANDOFF.md` (0.5) 13; register DR-S-31 | decided (the spec: site window, ~~`portal9/site-spec`~~). **Corrected 2026-10-21 (run A8):** the spec is now `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` on `portal9/audit-final-1-site`, head `f7618e8d` (run C7; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.13) |
| DR-S-32 | RA-S-1…RA-S-5: the site spec's re-audit corrections | M | 2026-10-13 | `REAUDIT_KEEPER_SITE.md` RA-S-1…5 (keeper `f2c99fbc`); site spec `d5ea6a6d`; register DR-S-32 | decided |
| DR-S-33 | DR-C-95 on the site: every Zap call ≥ 2,300,000 gas (buys included); UR routes ≤ 2 hops | M | 2026-10-13 | site spec `d5ea6a6d` §1.7, `7c226ee8` (buys); register DR-S-33 | decided (the port: Potato's site team) |
| DR-S-34 | The three off-chain monitors: the keeper's alerts are the alerting path; claim alerts through the webhook; owners named | M✓B | 2026-10-16 | `R2 J6`, S1; site branch; keeper `8cf5f409`; session (al), (al-2); register DR-S-34 | decided (CONFIRMED, AF-34; the burst count 3, M 2026-10-17; done: site `d4c6622e`, `aef29082`, keeper `8cf5f409`) |
| DR-S-35 | The port's defaults: `maxSeedQuote` = live seed × 1.02; `maxLaunchFee` = the on-chain fee at signing | M✓B | 2026-10-16 | `R2 J6`, S4; site branch; session (al); register DR-S-35 | decided (CONFIRMED, AF-35) |
| DR-S-36 | The opening buy's `minTokensOut` is its quote less the site's slippage, with or without a dev lock | M✓B | 2026-10-16 | `R2 J6`, `R2 J1` I11; site branch; session (al); register DR-S-36 | decided (CONFIRMED, AF-36) |
| DR-S-37 | The site's head is latest − 32; ERC-20 Transfer and PoolManager Swap are indexed | M✓B | 2026-10-16 | `R2 J6`, `J9`; DR-S-06; site branch; session (al); register DR-S-37 | decided (CONFIRMED, AF-39, AF-94; done `f16dec3f`) |
| DR-S-38 | The site's four logged Lows are fixed | M✓B | 2026-10-16 | DR-S-27; site branch; session (al); register DR-S-38 | decided (CONFIRMED, AF-95; done `44f4a2dc`) |

## 5. Ops

### Ops

| ID | Decision | Decider | Date | Recorded | Status |
|---|---|---|---|---|---|
| DR-OPS-01 | Identity signers: three independent signing services, 2-of-3 (option A withdrawn; AF-01, AF-70) | M | 2026-10-06 | M, 2026-10-06: `RB:67` (§1 row 9); `decisions.md:81`; `docs/portal9/SESSION_LOG.md` (i); cold-key checks: (j) ruling 4 (DR-D-08); register DR-OPS-01 | ~~decided as written (option A); OPEN: under the owner's review (v2.29)~~ **decided (M, 2026-10-15; rewritten 2026-10-16, AF-01 / AF-70: three independent services); OPEN: the three services' addresses, added last** (Potato) |
| DR-OPS-02 | The X / GitHub verification in front of the signing service is Potato's | M | 2026-10-06 | M, 2026-10-06: `RB:78-80`; `decisions.md:81`; register DR-OPS-02 | **decided (Potato's); OPEN: details pending** (Potato) |
| DR-OPS-03 | Portal 1–8 treasury forwarding is post-deploy | M✓B | 2026-10-07 | `RB:567-573`, `RB:620-646`; `ACL:366-367`; register DR-OPS-03 | decided |
| DR-OPS-04 | No deploy without the lock vault | M | 2026-10-10 | `SPEC:44`; `RB:68`. See DR-C-35, DR-C-36; register DR-OPS-04 | superseded (DR-D-31) |
| DR-OPS-05 | Treasury key holders are Potato inputs | B | not stated | `RB:76` (§1 row 18); register DR-OPS-05 | **decided; OPEN: the inputs** (Potato) |
| DR-OPS-06 | Canary sell-back by hand, to the 12.1 funder | M | 2026-10-06 | `SPEC:343` (R17d Q4); M, 2026-10-06 (g) by hand and (i) the funder: `RB:300-302`, `:341-378`; `decisions.md:82`; register DR-OPS-06 | decided |
| DR-OPS-07 | Sell-back parameters | B | not stated | `RB:325-388`; register DR-OPS-07 | decided |
| DR-OPS-08 | The trade panel's sell path is driven once by hand after deploy | M | 2026-10-06 | M, 2026-10-06: `RB:401-405` (§6.2); `decisions.md:82`. **Spec v2.27** §10 step 6 (§0.19 item 10); register DR-OPS-08 | decided |
| DR-OPS-09 | Liquidity floors: 25% of the 7-day median L for every pool | M | not stated | `SPEC:233` (R12b Q1); register DR-OPS-09 | decided |
| DR-OPS-10 | ~~Five quotes at deploy; XAUM and GBPA not admitted~~ ~~Seven quotes at deploy (u)~~ ~~Six quotes at deploy (run A12, 2026-10-25: WETH admitted later, DR-C-107; noted 2026-10-26, run A14)~~ Five quotes at deploy (run A17, 2026-10-27: WETH and GBPA admitted later, DR-C-107, DR-C-109) | M | 2026-10-07 | `SPEC:234-235`, `SPEC:242`; register DR-OPS-10 | decided |
| DR-OPS-11 | TWAP windows, `minCrankRaw` and the window test | M | not stated | `SPEC:237`, `SPEC:239`; `SPEC:59` (§0 item 10b); register DR-OPS-11 | decided |
| DR-OPS-12 | Standard baskets USDC/EURC and USDC/ARGUS, $1 unit | M | not stated | `SPEC:236` (R12b Q4); register DR-OPS-12 | decided |
| DR-OPS-13 | No verification service; Etherscan by hand (DEC-6) | M | not stated | `SPEC:67` (§0 item 13, v2.12), `SPEC:2268`; register DR-OPS-13 | decided. **Corrected 2026-10-21 (run A8):** the team submits the inputs by hand once (runbook §5); after that one-time handover the Etherscan team verifies (M's I11 ruling, AF-75); C21 closed (AF-106) (DR-OPS-13 (al)) |
| DR-OPS-14 | X and GitHub at launch; other providers later (DEC-5) | M | not stated | `SPEC:70`, `SPEC:2267`; register DR-OPS-14 | decided |
| DR-OPS-15 | Portal 8's attest module must be disabled now | M | not stated | `SPEC:76` (§0 item 17); register DR-OPS-15 | decided |
| DR-OPS-16 | The root `SESSION_LOG.md` is frozen | M | 2026-10-06 | M, 2026-10-06: `CLAUDE.md`, `AGENTS.md`; `decisions.md:83`; `[SITE]` `ark-web/integrations/README.md:25`; register DR-OPS-16 | decided |
| DR-OPS-17 | CI shape | M | not stated | `SPEC:278` (R15b Q5), `SPEC:281` (R15b Q8), `SPEC:336` (R16d Q1), `SPEC:344` (R17d Q5), `SPEC:371` (IA3-004); runner …; register DR-OPS-17 | decided |
| DR-OPS-18 | QuickNode Enterprise is the production RPC | P | 2026-10-06 | Potato, recorded by M, 2026-10-06: `HO:14-15`; register DR-OPS-18 | decided |
| DR-OPS-19 | Railway with 24 GB as the keeper host | P | 2026-10-06 | Potato, recorded by M, 2026-10-06: `HO:14-15`; register DR-OPS-19 | decided |
| DR-OPS-20 | Keeper cutover: shadow first, then Global-only | M | 2026-10-07 | `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` at `c683d1e3` (committed on `codex/argus-gk5-handoff-fixes`, 6 commits ahead of `3d9ed679`; on GitHub …; register DR-OPS-20 | decided |
| DR-OPS-21 | 72 h `KEEPER_SEND=0` run before `KEEPER_SEND=1` | M | 2026-10-07 | `HO:234`, `:722`; `GKPRD:441`; `[KFIX]` `keeper/docs/CUTOVER_RUNBOOK.md` §A.1–§A.2 at `c683d1e3` (what each window must show: the comparison …; register DR-OPS-21 | decided |
| DR-OPS-22 | Keeper volume bootstrap mode | B | not stated | `HO:20-62`; register DR-OPS-22 | decided |
| DR-OPS-23 | Keeper signing lanes: 16 keys, not one | M | not stated | `HO:744` (row H2). **Departs from** spec §8.4 "one signing key per service" (`SPEC:1992`); register DR-OPS-23 | decided |
| DR-OPS-24 | Keeper alerting: webhook required, kill switch, dead-man monitor | B | not stated | `HO:240-264`, `:750`; register DR-OPS-24 | decided |
| DR-OPS-25 | Keeper operator scripts in the image; the Docker check in CI | M | 2026-10-07 | `HO:598-599`, `:613-615`, `:445-447`; required checks `HO:138-139`; register DR-OPS-25 | decided |
| DR-OPS-26 | OPS-M2: the four index runners run inside `argus-web` | M | 2026-10-06 | M, 2026-10-06 (j): `[SITE]` `ark-web/DEPLOYING.md:188-217`; `ark-web/railway.json:5`; `ark-web/tools/portal9-service/start.sh`; register DR-OPS-26 | decided |
| DR-OPS-27 | Supervisor and Railway defaults for the site | B | not stated | `[SITE]` `ark-web/tools/portal9-service/config.ts`; `ark-web/DEPLOYING.md:208-276`; register DR-OPS-27 | decided. **Corrected 2026-10-21 (run A8):** the one bearer token is split, one per surface, five in all (AF-97 CONFIRMED 2026-10-16, extended by M 2026-10-17; DR-OPS-39) (DR-OPS-27 (al), (al-2)) |
| DR-OPS-28 | Site sizing and the index RPC | B | 2026-10-07 | `[SITE]` `ark-web/DEPLOYING.md:284-319` ((k), measured 2026-10-07); register DR-OPS-28 | decided. **Corrected 2026-10-21 (run A8):** AF-32, RULED (a standing rule): the site pins the official Arc RPC; the index RPC is the paid node; `rpc.arc-scan.org` and `arc.drpc.org` dropped; the explorer is `arc.etherscan.io` (M, 2026-10-17); site `db5c4cb0`, `441743c1` (DR-OPS-28 (al), (al-2)) |
| DR-OPS-29 | Proxy hops for the per-caller limiter | M | not stated | `[SITE]` `ark-web/lib/apiGuard.ts:77-91`; `ark-web/DEPLOYING.md:324-385`; `PR144k:142-145`; register DR-OPS-29 | decided |
| DR-OPS-30 | R3-M4 accepted: several IPv4 addresses can fill the global page cap | B | 2026-10-06 | `[SITE]` `ark-web/PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md:77`; `ark-web/lib/portal9PageGuard.ts`; register DR-OPS-30 | decided |
| DR-OPS-31 | The existing `argus-keeper` Railway service's start command | OPEN | 2026-10-07 | `PR144k:173`; `[SITE]` `ark-web/tools/portal9-service/start.sh:10-18`; `POTATO_HANDOFF.md` (b) item 5; register DR-OPS-31 | **OPEN: a Potato input** (Potato) |
| DR-OPS-32 | PR #143 is merged with a merge commit, not a squash | M | 2026-10-07 | `POTATO_HANDOFF.md` (a) "Merge method"; spec v2.27 §0.19 answer 1; register DR-OPS-32 | decided |
| DR-OPS-33 | ID-2: rotate the identity signer set before any unpause after an incident | M | not stated | Spec v2.29 §0.21 item 6, R-ID-3, §8.2. The runbook text is to follow in the next runbook edit (not changed in (u)); register DR-OPS-33 | **decided; OPEN: the runbook text (not yet written)** (the dev team (docs)) |
| DR-OPS-34 | The Safe holds its EURC canary dev-lock tokens (no sell-back, no code) | M | 2026-10-12 | Spec v2.30 §0.22 A (N1), D (C3); spec §10 step 6; runbook §6.1, 12.12; replaces M's earlier same-day sell-back ruling; register DR-OPS-34 | decided |
| DR-OPS-35 | The EURC canary carries the dev lock; 12.1 funds its opening buy before 12.2 | M✓B | 2026-10-12 | Spec v2.30 §0.22 B (V5), §10 step 6; `V5.md` §2.6; runbook 12.1, 12.2, 12.6, 12.11; `b10654b`; register DR-OPS-35 | decided |
| DR-OPS-36 | C9: the live Uniswap v4 protocol fee is disclosed and monitored | M | 2026-10-12 | Spec v2.30 §0.22 A / D (C9), §8.4b, §15; `DISCLOSURES.md` D-1; runbook §6.2 row 2; register DR-OPS-36 | decided (the alert: ~~keeper window, §6~~ built). **Corrected 2026-10-21 (run A8):** the keeper raises the critical `v4-protocol-fee:<poolId>` on any `ProtocolFeeUpdated` for a known Portal 9 or Portal 8 pool, and `v4-protocol-fee-controller` (keeper `keeper/HANDOFF.md` part C, `src/modules/p9/monitor.ts:50`, at `09850bac`); see §6 |
| DR-OPS-37 | Identity signers: three independent signing services, 2-of-3 (option A withdrawn) | M | 2026-10-15 | `R2 J1` I4; `audit/P9_AUDIT_FINAL_CHANGES.md` §2 D-2, §3.1; DR-OPS-01 (rewritten), DR-D-08; spec v2.31; runbook §1 row 9; session (al); register DR-OPS-37 | **decided (AF-01; confirmed 2026-10-16); OPEN: the three services and their addresses** (Potato; the same input as DR-OPS-01, §4.8 #1; **corrected 2026-10-31, run A22: counted once, as AF-01, under DR-OPS-01; counted here as decided**) |
| DR-OPS-38 | CI: one green hosted run per job at the deploy head; the workflow ready for a large or self-hosted runner; standard JSON published | M | 2026-10-16 | `R2 J7`, RV1 I12; `.github/workflows/portal9.yml`, `.github/scripts/portal9-ci.sh`, `contracts-portal9/Makefile`; `963890e6`; session (al); register DR-OPS-38 | **decided (I12, AF-46); OPEN: the runner** (M: self-hosted, or hosted with at least 64 GB; AF-46 DONE in part; hosted CI is also blocked by billing, §6) |
| DR-OPS-39 | One bearer token per surface: three (claim anomalies JSON, operator page, service health), extended to five | M✓B | 2026-10-16 | DR-OPS-27; site branch; session (al), (al-2); register DR-OPS-39 | decided (CONFIRMED, AF-97; five tokens, M 2026-10-17, site `42ec4999`, `8fced06c`); the values are inputs (§4.8 #9) |
| DR-OPS-40 | The deploy inputs added last: who supplies each, where it goes, what refuses until it is filled | M | 2026-10-16 | `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8; runbook §1; `keeper/HANDOFF.md` "Run B2", "Run B3"; site spec §5, §3.7; session (al-2); corrected in run A7 (AF-142); register DR-OPS-40 | **decided (AF-85); OPEN: the inputs, added last** (Potato; M fills the paid node's host from Potato's, §4.8 rows 4–5; **corrected 2026-10-31, run A22: §4.8 row 1, the identity signers, is counted once, as AF-01, under DR-OPS-01**) |
| DR-OPS-41 | dRPC retired: the allowlist is `rpc.mainnet.arc.io` plus the pinned paid node | M | 2026-10-16 | M, 2026-10-16; `R3`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10; spec v2.32 §0.24; session (am); `test_rpc.py` (`test_AF_107_drpc_is_retired`); register DR-OPS-41 | decided (AF-107; `d82c841c`, `52a045c9`) |

## 6. Open items the register does not carry

| Item | Area | Status | Owner | Why it matters | Where recorded |
|---|---|---|---|---|---|
| Bring the branch chain (`portal9/delta-decided` … `portal9/vesting-vault`) into PR #143 and push this window's commits | ops | OPEN. **Corrected 2026-10-21 (run A8):** pushed and on a PR: the chain is `portal9/vesting-vault`, PR #151 (`origin/portal9/vesting-vault` = `cfd928f6`, `portal9/delta-decided` an ancestor; `audit/P9_AUDIT_FINAL_CHANGES.md` §0), and `portal9/audit-final-1` carries it (pushed to `3fe7f7b7`; local remote refs, not fetched). Still open: bringing it into PR #143 (`origin/codex/argus-portal9-integration` does not contain it) | M | ~~none of D1, the lane removal or the vault is on a PR~~ the merge into #143 | `POTATO_HANDOFF.md` (0), (0.4); `audit/P9_AUDIT_FINAL_CHANGES.md` §0 |
| The regeneration window: predicted addresses (17 line + Portal), `.anvil` bundles and sidecars, the SafeTx anchor sheet, the rehearsal fixture and log; the init-code hashes the v2.30 NatSpec edit moved | deploy tooling | ~~OPEN~~ **done 2026-10-12** (the LOCAL `.anvil` artifacts, `91e262cc`; the rehearsal, `e53a1f68`; verify_batch green, deploy-config 220/220). The production predictions, bundles and anchors are deploy-day work; M's approval is the next row. **Corrected 2026-10-21 (run A8):** the `.anvil` set regenerated again in run A6 for the round-3 bytecode (`3135b845`, AF-112) and re-rehearsed unchanged in run A6b; the production predictions need the Safe first (AF-126, Potato, §4.8 #3) | ~~the dev team, then M (DEPLOY-15 approval)~~ done; then Potato (the Safe, AF-126) and M (the approval, next row) | every address, bundle and anchor is stale until then; verify_batch's 3 stale tests | spec v2.30 §0.22 D (C1); `V5.md` §8; runbook §9 (V5) |
| Approve the regenerated config hash | deploy tooling | OPEN. **Corrected 2026-10-21 (run A8):** still open: `docs/portal9/deploy/portal9-deploy-config.approval.json` has `sha256` null; M approves the re-measured config at runbook §5.3 step 1 (`remeasure.py approve`, AF-91) | M | stage A refuses an unapproved config (DEPLOY-15) | `TOOLING_D1.md` "Open items" |
| How the USDC canary buys at 12.5 are quoted and sent (forge cannot simulate an Arc USDC transfer: **plain Foundry's forge, run A15, 2026-10-26, round-6 R6; Arc Foundry's can**) | deploy tooling | **CLOSED (AF-18, M 2026-10-17): `tools/portal9-broadcast canary-trade-usdc`, cast**; its code first run on an `arc-anvil` fork in run A15 (runbook §9 (A15)) | M; code the dev team | 12.5 on the real chain | spec v2.30 §0.22 D (C2); runbook 12.5 (b); `audit/P9_AUDIT_FINAL_CHANGES.md` AF-18 |
| Safe owners and threshold (`addresses.safeOwners`, `safeThreshold`) | ops | OPEN: an input. **Corrected 2026-10-21 (run A8):** still null in the deploy config; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 row 3 (with `addresses.safe`, `safeCreationTx`) | Potato | `verify_batch.py` refuses while null: no Safe batch can be verified | DR-D-25; `TOOLING_D1.md`; `POTATO_HANDOFF.md` (0.5) 2 |
| GitHub Actions billing | ops | OPEN. **Corrected 2026-10-21 (run A8):** still blocked (`POTATO_HANDOFF.md` (0.5) row 1); after it, the hosted runs wait on AF-46's runner (DR-OPS-38): AF-28 and AF-46 are DONE in part, owner M (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.11, §4.13; **corrected 2026-10-31, run A22:** Potato fixes billing; M decides the runner, AF-46); the keeper workflow also runs on PRs into `portal9/**` since `33054a3e` (AF-152) | Potato (billing); then M (the runner and the hosted runs, AF-28, AF-46) | no required check can pass on any PR | `POTATO_HANDOFF.md` (b) 1, (0.5) 1 |
| The QuickNode probe (`caps.simulate` = `"supported"`) | keeper | OPEN: an action. **Corrected 2026-10-21 (run A8):** still open; the probes refuse a host that is neither official nor in `operations.json` `rpc.paidNodeHosts` (AF-26c), so M fills that first, from Potato's host (§4.8 row 5) | Potato | `eth_simulateV1` is the keeper's mandatory preflight | DR-OPS-18, DR-K-02; `POTATO_HANDOFF.md` (b) 3 |
| The external auditor (scope now includes the vault and the dev lock) | ops | ~~OPEN: an action~~ **Corrected 2026-10-21 (run A8):** **WAITING** (AF-48): the external audit follows the code and M manages it (M, 2026-10-16); its scope is ~~the audit tag `portal9-audit-2026-10-19`, whose `src/` the hand-off tag `portal9-audit-2026-10-21` keeps unchanged~~ **corrected 2026-10-21 (run A10):** the hand-off tag `portal9-audit-2026-10-21` (`67caa621`): `tools/portal9-deploy` binds `$AUDIT` to `AUDITED_PATHS` (~~`tools/portal9-deploy:282-284`~~ `:307-309` at run A14's head, 2026-10-26), which include `tools/portal9-deploy`, `tools/portal9-broadcast`, `tools/deploy-config` and `tools/portal9-eventscan`, and three of those changed after `3fe7f7b7` (run A8, `71b22b5d`, `d6b6a83e`; `tools/portal9-broadcast` did not). So the audit signs off the tree at `67caa621`: `contracts-portal9/src` and `script`, byte-identical to `3fe7f7b7`'s, plus the other audited paths (`foundry.toml`, `lib` and the four tools paths) (`audit/P9_AUDIT_FINAL_CHANGES.md` §4.11, §4.13, AF-48, AF-174; `POTATO_HANDOFF.md` (0.5) row 5). **Run A12 (2026-10-25):** `contracts-portal9/script` and `tools/deploy-config` changed after `67caa621` (WETH out at deploy, EURC's second pool, the canary manifest; `src/` unchanged), so the scope is the tree at **the next hand-off tag**, which includes the changed `script/` and `tools/deploy-config` (§4.16). **Run A13 (2026-10-25):** that tag is **`portal9-audit-2026-10-25`** (§4.17, AF-201; `tools/portal9-deploy` changed again in A13). **Run A14 (2026-10-26):** **`portal9-audit-2026-10-26`** (§4.18, AF-208; `tools/deploy-config` changed again: the preflight's `--safe-nonce`, AF-202). **Run A17 (2026-10-27):** the tree at **`portal9-audit-2026-10-27`** (AF-268; `script/`, `tools/deploy-config`, `tools/portal9-broadcast` and the eventscan's tests changed: GBPA out at deploy, EURC on its v3 pool alone; `src/` still `3fe7f7b7`'s). **Run A18 (2026-10-28):** the tree at **`portal9-audit-2026-10-28`** (AF-294; the post-deploy venue path and the official host's limits; the deploy unchanged) | ~~Potato~~ M | the P6 gate and `$AUDIT`: no deploy without it | spec §0 item 2, §9.3, §12; `POTATO_HANDOFF.md` (0.5) 5 |
| `foundry.toml [rpc_endpoints]` names non-official endpoints | deploy tooling | ~~OPEN~~ **Corrected 2026-10-21 (run A8):** **closed**: `[rpc_endpoints]` holds only `arc = "${ARC_RPC_URL}"`; the thirdweb and `arc.drpc.org` comment was removed in `eab9113d` (AF-13) and dRPC's name in `52a045c9` (AF-107) | ~~M (frozen file; next settings sign-off)~~ — | no tool reads it | `TOOLING_D1.md` "Open items" |
| `pymutate.py --check` lists J8, J20, F1 as stale | deploy tooling | ~~OPEN (pre-existing)~~ **closed 2026-10-12** (re-anchored, `--check` valid, each killed alone; `c2add53a`). ~~Still open: `pymutate` runs need a green deploy-config baseline (the 3 stale verify_batch tests: the regeneration window)~~ **Corrected 2026-10-21 (run A8):** the baseline went green in (ad) and the full run passed (the (ad) count below) | ~~the dev team~~ — | — | spec v2.30 §0.22 D (C7); `SESSION_LOG.md` (ab) |
| Keeper re-inventory against PR #145 (lane removal; optional release job) | keeper | ~~OPEN~~ **Corrected 2026-10-21 (run A8):** **done**: the lock lane removed in the keeper (`keeper/HANDOFF.md` part A); its contract surface vendored at `45f3f996`, this line's final `src/` (keeper run B7 `d0c40dff`; `audit/P9_AUDIT_FINAL_CHANGES.md` §4.10, AF-113…AF-116 row; re-checked in runs B8 and C7, AF-153); no vault release job (part B: later, opt-in) | ~~the dev team~~ — | ~~the keeper still speaks the pre-removal ABI~~ | `LANE_REMOVAL.md` §6; spec v2.30 §0.22 D (C6) |
| G4: the identity signer arrangement (M's I4 ruling of 2026-10-08, "signers held separately, independent 2-of-3", vs Potato's 2026-10-09 "the add-on auto-verifies (signs the 2 of 3)"); not in the repo, which records option A (DR-OPS-01) | ops | ~~OPEN~~ **RULED (M, 2026-10-15; confirmed 2026-10-16): three independent signing services, 2-of-3; option A withdrawn (P9 audit final AF-01, AF-70)** | Potato (the three service addresses, an input added last) | the signer docs, `identityColdSigner`, the GOV-02 note, the unpause criteria, the ID-2 expiry | M's 2026-10-11 handoff §4–§5; `POTATO_HANDOFF.md` (0.5) 6; DR-OPS-01 |
| G5: the site scope now that Potato owns the site in `arguspad` (recommendation on record: freeze the ark-web UI, ship the portable logic and the lane-removal / dev-lock changes as a spec) | site | **decided (M, 2026-10-12): the site is a spec for Potato** (DR-S-31; written in the site window, `portal9/site-spec`) | M | what this line still builds for the site | M's 2026-10-11 handoff §4–§5; (0.5) 13 |
| G6: the deployer wallet as the hot keeper key (swapBack / bond / dispatch) | keeper | OPEN (deferred to the keeper cutover) | Potato | unsafe if that wallet holds any admin role | M's 2026-10-11 handoff §4–§5; (0.5) 7 |
| G7: the Portal 9 team Safe's address and who creates it (its own Safe, never `0x1D79`) | ops | OPEN. **Corrected 2026-10-21 (run A8):** an input: `audit/P9_AUDIT_FINAL_CHANGES.md` §4.8 row 3 (`addresses.safe`, still null); the production predictions need it (AF-126) | Potato | `addresses.safe` and every Safe-owned contract | M's 2026-10-11 handoff §4–§5; (0.5) 8 |
| G8 / SITE-3: are the `argus-keeper` writes on (`SERVICE_ROLE=keeper` in the production logs)? | site | OPEN | Potato | the same service as DR-OPS-31 | M's 2026-10-11 handoff §4–§5; (0.5) 9 |
| G9: who "the dev team" is, per item (testnet row 18; DR-D-05, DR-D-20, DR-D-24, DR-S-06, DR-S-27, DR-OPS-05, DR-OPS-27; K3; S1–S4) | ops | OPEN. **Corrected 2026-10-21 (run A8):** still open (`POTATO_HANDOFF.md` (0.5) row 14), but the items it lists are decided: testnet and the seven builder defaults CONFIRMED by M, 2026-10-16 (AF-90…AF-98, `audit/P9_AUDIT_FINAL_CHANGES.md` §5; DR-OPS-05 stays an input, AF-96), K3 and S1–S4 covered (AF-26, AF-27, AF-32…AF-35); what is left is naming who "the dev team" is for its own rulings (DR-C-102, DR-K-21…DR-K-23, AF-131, AF-161) and DR-OPS-33 | M | every "the dev team" owner here | M's 2026-10-11 handoff §4–§5; (0.5) 14 |
| G10: the heads-up to Potato (lock lane gone; Delta D1, lane removal, vesting vault) | ops | OPEN (pending send) | M | Potato reviews stale contracts until sent | M's 2026-10-11 handoff §4–§5; (0.5) 15 |
| P1: Redbullish's admin keys on Portals 1–8 (rotate any); the immutable sweeper of `0xf616…` (the Portal 8 lock vault) | ops | OPEN | Potato | Redbullish is out (G1) | M's 2026-10-11 handoff §4–§5; (0.5) 10 |
| K2: the Portal 8 failover before the old keeper stops | keeper | ~~OPEN~~ **Corrected 2026-10-21 (run A7):** **decided (AF-25; CONFIRMED by M, 2026-10-16):** the failover crank on at cutover, the cutover preflight (keeper `34f0fa6a`), runbook §10 | ~~Potato~~ Potato runs it at the cutover | Portal 8's cranks and claims (DR-OPS-20). **Run A15 (2026-10-26; M, following round-6 O1): the cranks; the old keeper's dividend pushes keep running until the keeper's holder census is proved (B13; DR-OPS-20's run-A15 note)** | M's 2026-10-11 handoff §4–§5; (0.5) 11 |
| S1: the three off-chain monitors | ops | ~~OPEN~~ **Corrected 2026-10-21 (run A7):** **decided and DONE in the site spec** (`R2 J6`, CONFIRMED 2026-10-16; AF-34: every monitor has an owner, the claim alerts through the keeper's webhook) | ~~owner per G9 (M to name)~~ the owners AF-34 names | — | M's 2026-10-11 handoff §4–§5; (0.5) 12 |
| S2, S3, S4, K3 | — | ~~OPEN: no text anywhere~~ **Corrected 2026-10-21 (run A7):** **covered:** `audit/P9_AUDIT_FINAL_CHANGES.md` takes `R2 J5` / `J6` as their content (§3.1 notes): S2 AF-32, S3 AF-33, S4 AF-35, K3 AF-26 / AF-27, all DONE; M's own texts never arrived | ~~M to supply~~ — | not recorded | (0.5) 12a, 14 |
| The Uniswap v4 protocol fee is live on Arc (a controller since block 24,430,314; fees up to 0.1% set on Arc pools); it can reach Portal 9 pools | contracts | **decided (M, 2026-10-12): disclose + monitor** (DR-OPS-36) | M | on a buy the fee is paid on top of the creator's tax; on a sell it shrinks the tax base (measured) | spec v2.30 §0.22 D (C9); `SESSION_LOG.md` (ab) |
| The bond-read reserve is 19.83% above the measured tail (186,000 vs 155,214), not ≥ 20%: `test_fork_BondLatchGasSweep_tailCost` fails since (aa)'s metadata change | contracts | **decided and done (M, 2026-10-12): 187,000** (DR-C-90, `3339d39f`); **204,000 since R2-C-2** (M, 2026-10-13; DR-C-94, `b41aa913`: two-hop routes) | M | the I14 ruling's margin; no swap reverts | spec v2.30 §0.22 D (C10); `SESSION_LOG.md` (ab) |
| The keeper's `ProtocolFeeUpdated` alert for Portal 9 and Portal 8 pools; its scan of 24,730,314 → head (unverified: both official RPCs refused the range) | keeper | ~~OPEN~~ **Corrected 2026-10-21 (run A8):** **built**: the critical `v4-protocol-fee:<poolId>` on any `ProtocolFeeUpdated` for a known Portal 9 or Portal 8 pool, and `v4-protocol-fee-controller` (keeper `keeper/HANDOFF.md` part C, `src/modules/p9/monitor.ts:50`, at `09850bac`); in place of the log scan, each newly known pool's current fee is read from slot0 (R2-K-1), and the 2026-10-12 read of all 6,227 Portal 8 pools found every protocol fee 0 (keeper `docs/p8-protocol-fee-2026-10-12.json`). The 24,730,314 → head log scan itself was never re-run | ~~the dev team (keeper window)~~ — | C9's monitoring | DR-OPS-36; spec v2.30 §8.4b |
| The 10-08 review's "reserved-address sweep" test: the review lists it without a definition | contracts | ~~OPEN: the text~~ **closed 2026-10-12** (M: build it, tests only; built as the B1008-9 sweep, `test/fullline/ArgusV6ReservedSweep.t.sol`, mutants RS1–RS7) | M | B1008-9's last part | `audit/RECONCILE_1008.md` §2 |
| The 10-08 review: `check-reqs` counts any text mention, comments included (kept: M's 2026-10-12 comment-only R-VV citations rely on it) | deploy tooling | ~~OPEN~~ **closed 2026-10-12** (M: tighten; a citation is a test function's name or its adjacent comment block; `--strict` still PASS) | M | requirement coverage evidence | `audit/RECONCILE_1008.md` §3 |
| G11 / I7 "option B" = accept the bond-latch lag; no `confirmBond()` | contracts | decided (M, 2026-10-10; mapping confirmed by M's own text) | M | — | DR-C-63; spec v2.30 §0.22 A; M's 2026-10-11 handoff §4–§5 |

**§6 counts, recounted 2026-10-21 (run A8, session (am-6)): every row re-checked.** 28 rows, **12 open**: M 5 (the
branch chain, now on PR #151 and still to reach PR #143; the config-hash approval; the external auditor, WAITING,
AF-48; G9; G10); Potato 7 (Safe owners and threshold, CI billing, the QuickNode probe, G6, G7, G8 / SITE-3, P1); the
dev team 0. Closed in run A8: `foundry.toml [rpc_endpoints]` (`eab9113d`, `52a045c9`), the keeper re-inventory (keeper
run B7 `d0c40dff`), the keeper's protocol-fee alert (built; keeper part C); the external auditor moves from Potato to M
(AF-48). With the register's ~~10~~ **9** open entries (M 1, Potato ~~8~~ **7**, the dev team 1): ~~**22 open in all** (M 6, Potato 15, the
dev team 1)~~ **21 open in all (M 6, Potato 14, the dev team 1)** (**corrected 2026-10-31, run A22:** the identity-signer
input counted once, as AF-01; §"Counts").

**Corrected 2026-10-21 (run A7):** K2, S1 and S2–S4 / K3 are no longer open (the three rows above), so **15 open**: M 5, the dev team 2, Potato 8
(K2 out); the other rows were not re-checked in run A7. The 2026-10-17 count, kept:

**§6 counts** (recounted 2026-10-17, run A3, AF-86 item 15): 28 rows, 18 open: M 5 (the branch chain, the config-hash approval, `[rpc_endpoints]`, G9, G10); the dev team 2 (the keeper re-inventory; the keeper's protocol-fee alert and scan); Potato 9 (Safe owners and threshold, CI billing, the QuickNode probe, the external auditor, G6, G7, G8 / SITE-3, P1, K2); owner per G9 1 (S1); M to supply the text 1 (S2–S4, K3). Closed since (ad): the USDC canary buy (AF-18, M 2026-10-17: `canary-trade-usdc`) and G4 (ruled 2026-10-15, AF-01 / AF-70). With the register's 7 open entries (Potato 5, the dev team 2; DR-OPS-01 is now Potato's input, the three services' addresses, no longer M's review): **25 open in all** (M 5, the dev team 4, Potato 14, owner per G9 1, M to supply 1). Before (run A3), **§6 counts** (recounted 2026-10-12, session (ad)): 28 rows, 20 open: M 5 (the branch chain, the config-hash approval, `[rpc_endpoints]`, G9, G10); M + the dev team 1 (the USDC canary buy); the dev team 2 (the keeper re-inventory; the keeper's protocol-fee alert and scan); Potato 10; owner per G9 1 (S1); M to supply the text 1 (S2–S4, K3). Closed in (ad): the reserved-address sweep (built), `check-reqs`' comment rule (tightened), the regeneration window (local half done), `pymutate`'s baseline (green; the full run passed). With the register's 7 open entries (M 1, Potato 4, the dev team 2): **27 open in all** (M 6, M + the dev team 1, the dev team 4, Potato 14, owner per G9 1, M to supply 1). Before (ad), **§6 counts** (recounted 2026-10-12, session (ac)): 28 rows, 24 open: M 7 (the branch chain, the config-hash approval, `[rpc_endpoints]`, G9, G10, the reserved-address sweep's text, `check-reqs`' comment rule); M + the dev team 1 (the USDC canary buy); the dev team 4 (the regeneration window, then M approves; `pymutate`'s baseline; the keeper re-inventory; the keeper's protocol-fee alert and scan); Potato 10; owner per G9 1 (S1); M to supply the text 1 (S2–S4, K3). Decided in (ac): G5, the live v4 protocol fee, the bond-read margin; one decided before (G11 / I7). With the register's 8 open entries (M 2, Potato 4, the dev team 2): **32 open in all** (M 9, M + the dev team 1, the dev team 6, Potato 14, owner per G9 1, M to supply 1). Before (ac), **§6 counts** (recounted 2026-10-12, 10-08 backlog window): 25 rows, 24 open: M 8 (the branch chain, the config-hash approval, `[rpc_endpoints]`, G5, G9, G10, the live v4 protocol fee, the bond-read margin); M + the dev team 1 (the USDC canary buy); the dev team 3 (the regeneration window, then M approves; `pymutate` (its stale entries closed 2026-10-12, its baseline still red until the regeneration window); the keeper); Potato 10 (Safe owners and threshold, CI billing, the QuickNode probe, the external auditor, G4, G6, G7, G8 / SITE-3, P1, K2); owner per G9 1 (S1); M to supply the text 1 (S2–S4, K3). One decided (G11 / I7). With the register's 10 open entries: **34 open in all** (M 12, M + the dev team 1, the dev team 5, Potato 14, owner per G9 1, M to supply 1). (After (aa): 19 rows, 18 open; with the register's 15, 33.)
