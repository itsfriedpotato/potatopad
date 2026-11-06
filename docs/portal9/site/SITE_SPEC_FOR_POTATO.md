# Portal 9 site spec for Potato (the Argus site port)

- **Date:** 2026-10-12. **Written on:** `portal9/site-spec`, cut from `dfbe2b19` (the vault line). Not pushed.
  **Corrected 2026-10-13** for audit round 2 (R2-S-1 … R2-S-13, and the contracts audit's R2-C-1 / R2-C-4): §6.3.
  **Corrected again 2026-10-13** for the re-audit (RA-S-1 … RA-S-5) and M's ruling DR-C-95 (option D: the reserve stays
  204,000; every Zap sell sent with at least 2,300,000 gas; Universal Router routes at most two hops): §6.4.
  **Corrected 2026-10-14** for M's ruling on Zap buys (DR-C-95, M 2026-10-14, final): the 2,300,000 floor applies to
  **every Zap call, buys included**; the named value is renamed `PORTAL9_ZAP_MIN_GAS` (was `PORTAL9_ZAP_SELL_MIN_GAS`):
  §0, §1.7, §5, §6.1, §6.2 O3, §6.4, §7 X8, Appendix B.
  **Corrected 2026-10-16** for the audit-final changes (scope final, M 2026-10-16; `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`
  on `portal9/audit-final-changes`), rows AF-30 … AF-39, AF-62, AF-63, AF-94, AF-95 and AF-97: §6.5.
  **Corrected 2026-10-17** for M's rulings of 2026-10-17 (recorded in `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md`
  §3.2 row 10 on `portal9/audit-final-1`, `2e9e5ad3`): the fresh-recipient burst is 3 identities (AF-34 (d), §3.3);
  the explorer is `arc.etherscan.io` (§5, §6.2 O19); AF-97 extended to five bearer tokens, one per surface (§3.7,
  §6.2 O17).
  **Corrected 2026-10-17 (run C3)** for the independent review of this branch at `38f03c10` (AF-86): the Transfer and
  Swap queries (§3.5); the opening-buy quote by `eth_simulateV1` (§2.1); USDC's equality at send and the launch
  steps' order (§3.1); the alert channel, identity alert severities and the severity scale (§3.3); the token rules
  (§3.7); CSP and HSTS (§3.6); the Portal address source and the RPC host allowlist (§5); Appendix B; §6.5.
  **Corrected 2026-10-17 (run C4)** for the last citations: AF-86 is cited to its row,
  `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.9 on `portal9/audit-final-1` (`cbcd0e7d`), wherever it appears;
  the keeper's `p9:identity-burst:<firstTs>` alert is cited at its commit, `portal9/audit-final-1-keeper` `849dc8d1`
  (run B4) (§3.3, §8); the dev team's ruling of 2026-10-17 that every high anomaly, `cold-key-claim` included, pages
  the webhook as critical (§3.3, §6.1).
  **Corrected 2026-10-17 (run C4 follow-up)** for the burst window: the port's `fresh-recipient-burst` is the keeper's
  rule since `849dc8d1`, any 3,600 s window with fresh claims from 3 or more identities, looked for both ways around
  each fresh claim (§3.3 (d) and rules table, §6.1, Appendix B; AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9).
  **Corrected 2026-10-19 (run C5)** for audit round 3 (Andrew's heavy pass, "R3"; M confirmed on 2026-10-19: take every
  R3 recommendation): AF-117, the spec source bound to v2.32 (run A5, `portal9/audit-final-1`) and J3's restated latch
  rule (§0, §1.7); AF-118, dRPC retired (M, 2026-10-16): the RPC allowlist is `rpc.mainnet.arc.io` plus the pinned
  paid-node host (§5, §6.1, §6.2 O13); AF-119 (a), J10: the opening buy may cross the bond (§1.2, §1.7, §2.1); AF-119
  (b), J11: a contract on `launch` names the creator-fee recipient, the creator of record (§2.1, §3.1); AF-119 (c), the
  takeover fee kept on a rejection, refunded on expiry or cancellation, the deposit always returned, told before paying
  (§2.5); §6.6. Behaviour only: the selectors, errors and addresses of run A5's build are synced in run C6.
  **Corrected 2026-10-19 (run C6)**: synced to the final contract build, `portal9/audit-final-1` at `45f3f996` (runs
  A5, A5b, A5c; P9 audit final changes §4.10, AF-100…AF-122): `Launched`'s topic0 and `launcher`,
  `ContractLauncherWithoutWallet`, `BundleCrossedTheBond` removed (§1.1, §1.5, §5, Appendix A); J10's latch (§1.2,
  §1.7, §2.1); predictions on the address key, never the payout wallet (§2.1, §3.1); "Launched by" vs the creator of
  record (§1.9); the same entry point simulated as sent (§2.1, §3.1); the takeover fee on a rejection (§2.5); the spec
  file name (§0); §5's addresses against the deploy-scripts report §12; §6.7, §8.
  **Corrected 2026-10-21 (run C7)**, the stale lines before the hand-off, against `portal9/audit-final-1` at
  `3fe7f7b7` (`src/` = `45f3f996`'s): every ABI from the deployed commit's build (header, §5, §6.1, Appendix A);
  DR-S-06 decided (§3.5); every shortened value in full (§1.1, §1.3, §3.2, §5, §6.1, §6.7, §7, §8, Appendix B); chain
  ID 5042 and the Universal Router (§5, Appendix B.7); every unnamed input named (§5, §3.3, §3.7, §6, §7 X15,
  Appendix B.6); the DR-S-02 second endpoint and the `.anvil` set (§5, §6.2 O13, §6.6); §6.8, §8.
  **Corrected 2026-10-31 (run C8)** for Andrew's round-6 site findings (run 2026-10-24…26 at this spec's `8d47e8f3`,
  frozen site code `b3fdee41`; not taken in by run C7) and his round-7 site items (2026-10-28, at `f7618e8d`), each
  verified at `[SITE]` `b3fdee41` and `portal9/audit-final-1` `3fe7f7b7`: the trade quote's transport (§7 X20); the
  DefiLlama adapter at the tag (X11); the opening-buy quote taken on the server through the paid node, and the relay
  (§2.1 item 3, §3.1, X21); the old endpoints and domain, the takeover page, the latch's gas, a finite seed bound (§1.7,
  X5, X22…X26); the claim service's gas cap (§6.1); an approved takeover's return is sent, not credited (§2.5); the
  hand-off tag `portal9-audit-2026-10-30` (§6); §6.1, §6.2 O6, §6.9, §8.
  **Added 2026-11-02 (run C9)**: the v4 quote add-on (M, 2026-11-01/02), §2.6, from branch **`portal9/v4-quote-addon` at
  `da459cd1`** (not audited, nothing deployed) and the keeper's run B18 (`portal9/audit-final-1-keeper` at `ca2af9d2`). **The
  line's ABIs, addresses and selectors are unchanged:** `contracts-portal9/src` is untouched by the add-on (`git diff 3fe7f7b7
  da459cd1 -- contracts-portal9/src` is empty), and `recompute-selectors-c6.py` still gives 79 checked, 0 not matching. The
  Safe enables the add-on after deploy day (after 12.11b). §2.6, §5, §6.1, §6.2 O20…O27, §6.10, §7 X27…X33, §8.
- **Why it exists.** M's ruling **G5** (2026-10-12): the ark-web UI is frozen, and the site becomes a spec that Potato
  ports into the Argus site Potato runs. G5 was OPEN with M until then (`POTATO_HANDOFF.md` (0.5) row 13; spec v2.30
  §0.22 D, C8). The recommendation on record there is what this file carries out: ship the portable logic (launch
  authorization, the getLogs split SITE-30/31, the claim-monitor rules SITE-50/51/53, signer-log reconciliation) and
  the lane-removal and dev-lock changes as a spec. **The G5 ruling is recorded** in the PRD v2.30 on
  `portal9/vesting-vault` (table A row G5, line 745, and §0.22, line 833; since `7a047eeb`). It is not at this
  branch's base `dfbe2b19`, which predates it (R2-S-11).
- **What it is not.** It is not code, an ABI or an address list. Every ABI comes from the build of the contracts
  commit that is deployed (today `portal9/audit-final-1` at `3fe7f7b7`, whose `contracts-portal9/src/` is identical
  to `45f3f996`'s, the build this spec was synced to), never from the set vendored at `e8faa2af`, which predates run
  A5 (§5 "The ABIs after run C6"). The keeper's vendored set is at `45f3f996` too since keeper run B7 (`d0c40dff`,
  `keeper/abi/p9/` on `portal9/audit-final-1-keeper`). Production addresses come from the mainnet manifest (§5).
- **Appendices.** [`APPENDIX_A_ERRORS.md`](APPENDIX_A_ERRORS.md) lists every new error with its selector and a draft
  message. [`APPENDIX_B_PR144_LOGIC.md`](APPENDIX_B_PR144_LOGIC.md) gives the PR #144 locations for §3, file by file.

## 0. How to read this

**Truth rule.** Every behavior, number, selector, event, error or address below is taken from one of these sources,
and the source is cited next to it:
- **Spec**: the current spec, **v2.32**, the file
  **`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md` on `portal9/audit-final-1`** (read at `45f3f996`; last
  changed in `64008ba9`, run A5c; unchanged at `3fe7f7b7`, run C7; it is not on this branch, whose newest spec file is v2.30), cited by section (§5,
  §6.13, §8, §15, §0.22, §0.24) (AF-117; file name bound in run C6). A bare "spec §…" or "spec v2.32 …" is to that
  file. A citation that names an earlier version ("spec v2.30 §…", "spec v2.31 …") is to that version, with its line
  numbers, and stays as written; none of them is the current spec.
- **Register**: `docs/portal9/DECISIONS_REGISTER.md`, cited by ID (DR-S-nn, DR-OPS-nn, DR-C-nn).
- **Source**: `contracts-portal9/src/` at `dfbe2b19`, cited as `src/<file>:<line>`. The 2026-10-13 corrections cite
  `origin/portal9/vesting-vault` at `59143672` (its `contracts-portal9/` is identical to `96fb5094`, where the keeper's
  ABIs were vendored) as `59143672:src/<file>:<line>`; line numbers can differ from `dfbe2b19`. The 2026-10-16
  corrections cite the audit tag `portal9-audit-2026-10-14` = `e1fac943` as `e1fac943:src/<file>:<line>`, the line
  numbers of the audit-final changelog.
- **[SITE]**: PR #144's branch `origin/codex/argus-portal9-site` at `b3fdee41` (2026-10-07), cited as
  `[SITE] <path>:<line>`. Read it with `git show origin/codex/argus-portal9-site:<path>`. Its head **predates** Delta
  D1 (2026-10-09), the lane removal (2026-10-10) and the vault (2026-10-11/12). Everything in §1 is new to it.

- **[ADDON], [KEEPER]** (run C9, §2.6 only): the add-on at `da459cd1` on `portal9/v4-quote-addon`, cited as `[ADDON]
  src/<file>:<line>`; the keeper at `ca2af9d2` on `portal9/audit-final-1-keeper`, cited as `[KEEPER] keeper/…`.

Anything no source decides is marked **OPEN**, with its owner. Draft UI copy is marked **draft**.

**R2-C-2 ruled 2026-10-13 (M, final), commit `b41aa913`** (`portal9/vesting-vault`, "Vesting vault: bond-read
reserve 204,000 (R2-C-2, M 2026-10-13)"; register DR-C-94 and spec v2.30 §0.22 A / D (C10), I-16, §15 on that branch,
read at `e8faa2af`). History: C10 (2026-10-12, `3339d39f`, DR-C-90) had set 187,000 (headroom 787,000, threshold
~525,000); R2-C-2 superseded it. The re-measures landed after this branch was cut, so `src/ArgusV6TaxHook.sol:101`
**at this commit (`dfbe2b19`) still reads 186,000**. The figures below are the ruled ones, from
`e8faa2af:contracts-portal9/src/ArgusV6TaxHook.sol:105`. Keep them as named values:

**DR-C-95 ruled 2026-10-13 (M, final), option D** (re-audit RA-C-1; the measurement is
`6981aef7:docs/portal9/audit/round2/RA-C-1_first_party_tail_measurement.md` on `portal9/vesting-vault`, the register
entry DR-C-95 at that commit; the vesting branch's own records of the ruling are written in a later window).
`BOND_READ_RESERVE` **stays 204,000**. What it guarantees and what it does not:
- **Guaranteed** (the reserve covers the tail after the bond read by ≥ 20%, I-16): Universal Router routes of **one and
  two hops** through a Portal 9 pool.
- **Accepted limits** (when the price registry uses its whole stipend, that swap reverts; never a loss of funds):
  Universal Router routes of **three or more hops**, and **every Zap sell** (the worst, a three-leg sell paying USDC,
  needs 841,554 of reserve when the read fails; at 204,000 it fails at 40 of the 71 gas limits measured from its
  estimate, 1,250,000–2,225,000).
- **Zap buys** (measured need 198,995, three legs): covered at 204,000 but **without** the 20% margin, a thin-margin
  case (M, 2026-10-14, final; register DR-C-95 on `portal9/vesting-vault`).
- **The site's rule:** **every Zap call, buys included,** is sent with a gas limit of **at least 2,300,000** (the
  measured level at which the worst Zap sell, three legs, completes against a registry that burns everything; M
  2026-10-14 extended it to buys), and Universal Router routes through a Portal 9 pool use **at most two hops** (§1.7).

| Name | Today's figure | Where it comes from | Status |
|---|---|---|---|
| `BOND_READ_RESERVE` | **204,000** gas (was 187,000 at C10, 186,000 at Delta D1 I14) | `e8faa2af:contracts-portal9/src/ArgusV6TaxHook.sol:105` | **R2-C-2 ruled 2026-10-13, commit `b41aa913`**: worst two-hop tail 169,752 (the Portal 9 pool first, a sell, token = currency1) × 1.2 = 203,703, rounded up to the next 1,000; the single-hop worst over C10's 24 layouts stays 155,214 (register DR-C-94 on `portal9/vesting-vault`) |
| `PORTAL9_BOND_READ_HEADROOM` (the site's) | **804,000** gas = `BOND_READ_GAS` 600,000 (`e8faa2af:contracts-portal9/src/ArgusV6TaxHook.sol:96`) + `BOND_READ_RESERVE` 204,000 | register DR-C-94 ("headroom `BOND_READ_GAS + BOND_READ_RESERVE` = **804,000** (was 787,000)") on `portal9/vesting-vault`; formula spec §6.15 | **R2-C-2 ruled 2026-10-13, commit `b41aa913`** (derived) |
| The read threshold (a swap that can run the bond read when the shared price is stale) | about **542,500** gas, buy and sell, for a single hop (was ~525,000 at 187,000); a two-hop route's threshold is higher by the first hop's gas, which the headroom rule covers (RA-S-5). It is **not** a latch threshold: any swap latches while the shared price is fresh (J3, AF-73; §1.7) | register DR-C-94 on `portal9/vesting-vault`: "Read threshold (2,500 grid) ~542,500 buy and sell (was ~525,000)" | **R2-C-2 ruled 2026-10-13, commit `b41aa913`** (derived) |
| The route rule | Universal Router routes through a Portal 9 pool go over **at most two hops** (the Portal 9 pool first or last) | register DR-C-94: the ≥ 20% margin (I-16) covers single-hop and two-hop routes; three or more hops are an accepted limit (measured three-hop tail 223,732, above the reserve); DR-C-95 (M, 2026-10-13, option D) keeps it | **R2-C-2 ruled 2026-10-13**; **DR-C-95 ruled 2026-10-13** (§1.7) |
| `PORTAL9_ZAP_MIN_GAS` (the site's; was `PORTAL9_ZAP_SELL_MIN_GAS`) | **2,300,000** gas: the floor of **every Zap call's** gas limit, buys included | DR-C-95, option D (M, 2026-10-13): the level at which the worst Zap sell (three legs, paying USDC) completes against a registry that burns its whole stipend; RA-C-1 measurement at `6981aef7`. Extended to Zap buys by M, 2026-10-14 (buys need 198,995: covered at 204,000 without the 20% margin) | **DR-C-95 ruled 2026-10-13; buys 2026-10-14** (§1.7). Every Zap sell is otherwise an accepted limit (a revert, no loss) |

## 1. What changed in the contracts the site talks to since PR #144

### 1.1 The four-share allocation (lane removal, 2026-10-10)

- **`alloc` is `uint16[4]`** in the order creator, burn, dividends, liquidity (`src/types/ArgusV6Types.sol:104`; the
  `Lane` enum `:21-26`). The fifth share, LOCK, is gone: there is no buyback-and-lock (spec §0.22 A1;
  `docs/portal9/LANE_REMOVAL.md` §1). It still sums to 10,000, with an **exact** dividend share:
  `(10,000 − treasuryBps) · div` divisible by 10,000 (spec §5 step 3; errors `AllocationSum`, `DividendShareNotExact`).
- **The launch form** shows four shares. Nothing shows or decodes a lock lane.
- **`previewTerms(address,uint16,uint16,uint16[4])`** is `0x78a639da`. It returns `(hash, seedAmountNow, treasuryBps,
  launchFee, priceUsed)` (`src/interfaces/IArgusV6Portal.sol:149-152`).
- **`Launched`** carries `uint16[4] alloc`, and since run A5c (AF-121; spec v2.32 R-POR-9) it ends with **`address
  launcher`**, last and **unindexed** (`token`, `creator`, `quote` hold the three indexed slots). Its topic0 is
  **`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`**, its data **20 words** (`uint16[4]` inline),
  the first 19 at the offsets they had before; what the site shows from `launcher` and `creator`: §1.9
  (`45f3f996:contracts-portal9/src/interfaces/IArgusV6Portal.sol:98-119`;
  recomputed in run C6 with `cast sig-event` from `contracts-portal9/out` at `45f3f996`, §5). It was
  `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` from the lane removal until AF-121
  (`LANE_REMOVAL.md` §6), and an index keyed on that value sees no Portal 9 launch. `OpeningBuy` is unchanged: `0xb695ac4af2b34c8481e16007ca9268230c5943047ca4f2a9267803c5657a8b69` (recomputed, run C6).
- **The lane executor.** `bucketState` returns a **4-tuple** `(levelBuy, levelLiq, bucketBlock, cap)` (spec §0.22 A,
  E16). The executor's `Locked`, `LockDeferred`, `retryLock`, `lockPending` and `InsufficientGasForVault` are deleted
  (`LANE_REMOVAL.md` §6). An index that decodes them must drop them. The BUY group only burns (spec §0.22 B "Lane
  removal").
- **The `launchDigest` builder** encodes `p`, so only the `uint16[4]` type changes for it (`LANE_REMOVAL.md` §6). The
  new `devLock` field changes it again (§1.2).

### 1.2 The dev lock (`LaunchParams.devLock`; spec §5 steps 3 and 12, R-VV-13)

**The struct** (`src/types/ArgusV6Types.sol:88-93`):

```solidity
struct DevLock {
    uint16 lockBps;          // share of the opening-buy output locked, [1, 10,000]; 0 when count == 0
    uint32 firstUnlockAfter; // seconds from inclusion to the first tranche (type a: to the unlock)
    uint32 interval;         // seconds between tranches; 0 for type (a)
    uint16 count;            // tranches; 0 = no lock, 1 = type (a), 2..260 = type (b)
}
```

It is the 15th field of `LaunchParams`, between `minTokensOut` and `maxSeedQuote` (`src/types/ArgusV6Types.sol:96-116`).
The site's encoder must put it exactly there.

**Validation, §5 step 3** (`src/ArgusV6Portal.sol:374-380`):
- `count == 0` (no lock): `lockBps`, `firstUnlockAfter` and `interval` must all be 0. Otherwise the launch reverts with
  **`BadDevLock`**.
- `count != 0` (a lock): `lockBps` must be in [1, 10,000]. Otherwise **`BadDevLock`**.
- A lock needs an opening buy: `count != 0` with `openingBuyQuote == 0` reverts with **`DevLockWithoutBuy`**.
- **The Portal does not check the schedule** (E9, variant 1c). A bad schedule reverts the whole launch at step 12, after
  the deploys and swaps. That costs the sender gas, never funds (spec §15 "Late schedule refusal"). **So the site must
  pre-check it with `checkSchedule`** (§2.1).

**Execution, §5 step 12** (`src/ArgusV6Portal.sol:499-506`; `src/libraries/ArgusV6LaunchMath.sol:463-469`):
1. The opening buy's output comes to the Portal. `minTokensOut` runs on the **full** output. **The opening buy may
   cross the bond** (J10, AF-119 (a); spec v2.32 §5 step 12): the Portal no longer refuses a bundle that ends at or
   past the bond tick (it reverted `BundleCrossedTheBond` at `e1fac943:src/ArgusV6Portal.sol:502`; the error is gone
   from the build, §1.5). **An opening buy past the bond does not latch it.** The bond never latches inside the
   launch block: not on the launch itself (the seed and the opening buy are not public-class swaps, R-HOOK-7), and
   not on a public swap later in that block (the latch compares the block-opening tick, R-MCAP-7, and the launch
   block opened at the start tick). **The next block's first public-class swap latches it** (spec v2.32 §5 step 12,
   R-HOOK-7; register DR-C-101; measured by run A5,
   `test_J10_openingBuyPastTheBondLatchesOnTheNextBlocksFirstPublicSwap`).
2. `locked = floor(out × lockBps / 10,000)` is approved to the vault, and `vault.lock(token, locked,
   openingBuyRecipient, firstUnlockAfter, interval, count)` runs. The depositor is the Portal and the beneficiary is the
   recipient.
3. `out − locked`, if any, goes to `openingBuyRecipient`, liquid.
4. Any vault refusal reverts the whole launch, and nothing is stranded (R-VV-13).

**Events** (E12, amended):
- **`OpeningBuy` is unchanged**: `recipient` = `openingBuyRecipient`, `tokensOut` = the **full** output
  (`src/interfaces/IArgusV6Portal.sol:112-115`).
- **The vault's `Locked`**, in the same transaction, carries the locked part, with depositor = the Portal (§1.3).
- So **the liquid amount the recipient received is `OpeningBuy.tokensOut − Locked.amount`**. Never read `tokensOut` as
  "liquid to the creator" when a `Locked` is present.

**What the signature covers.**
- `devLock` is signed through `launchDigest`, because the digest hashes the full `abi.encode(p)`
  (`src/libraries/ArgusV6LaunchMath.sol:189-195`, `:258-265`).
- It is **not** in `termsHash` (R-POR-4, R-VV-13).
- A third-party submitter cannot change any `devLock` field (design §F.2 V2).

**The beneficiary is the opening-buy recipient.** There is no separate beneficiary field in `LaunchParams` (E3). The
recipient is already checked: non-zero and not reserved (`_checkPayee`, `src/ArgusV6Portal.sol:373`, `:390`). With a lock, the
same address gets the liquid part and is the lock's fixed beneficiary.

**Gas.** A launch with a dev lock measured up to 13,277,446 gas (permit, worst case, 100% lock). All the dev-lock
figures are ≤ 15,000,000 (spec §0.22 C; R-VV-13). Every figure the UI shows before inclusion is an **estimate**
(DR-S-16, spec §8.1).

### 1.3 The vesting vault (`ArgusV6VestingVault`; spec §6.13 R-VV-1…R-VV-13)

**What it is.**
- One immutable singleton (R-VV-1). It has no owner, admin or proxy.
- It holds any ERC-20 under per-lock schedules.
- Its only privileged address is `sweeper` (the Portal 9 Safe), whose only power is the surplus above `lockedTotal`.
- The site never calls `sweep`.

**Entry points the site calls** (selectors: `cast sig` of `src/interfaces/IArgusV6VestingVault.sol`, this window):

| Call | Selector | Rule |
|---|---|---|
| `lock(address token, uint256 amount, address beneficiary, uint32 firstUnlockAfter, uint32 interval, uint16 count) → uint256 id` | `0x657f2413` | **Permissionless** (R-VV-2). It checks the token (non-zero) and the schedule **before** pulling anything. It pulls with `safeTransferFrom`, so approve first, and credits the **measured** balance delta (fee-on-transfer tokens are credited what arrived). Beneficiary 0 = `msg.sender`, and the vault itself is refused. **Every call is a new id: no top-up (E5), no extend (E6)** |
| `release(uint256 id) → uint256 amount` | `0x37bdc99b` | **Anyone** (E7). It pays everything vested and unpaid to **the lock's beneficiary, never the caller**. If that is 0 (an unknown id included), it reverts `NothingToRelease(id)` (R-VV-5) |
| `releaseMany(uint256[] ids) → uint256 total` | `0x0715139b` | Anyone. It **skips** an id with nothing to release, an unknown id, or an id already paid in the batch. A batch that pays nothing transfers and emits nothing (R-VV-6). **It is all-or-nothing against a token that reverts on transfer out:** such a lock is not skipped, so one of them reverts the whole batch, and anyone can plant one naming any beneficiary (R-VV-2; contracts audit round 2, R2-C-1, proven; `59143672:src/ArgusV6VestingVault.sol:143-147`). **The site does not use it** (§2.3) |
| `checkSchedule(uint256 firstUnlockAfter, uint256 interval, uint256 count)` | `0xcbf22138` | `pure`. It applies the **schedule** limits below (count, interval, first unlock, end) and reverts with the vault's error. It takes no amount, so it does **not** check amount ≥ count: `lock` checks the **measured** `received ≥ count` after the pull (`59143672:src/ArgusV6VestingVault.sol:111`; `checkSchedule` `:196-210`). A passing `checkSchedule` therefore does not mean `lock` succeeds (a fee-on-transfer token can deliver less); the amount is §2.1 item 4's separate pre-check (R2-S-7). `lock` calls it, and **the site calls it before signing** (R-VV-3, E9) |

**Views** (R-VV-9). None of them reverts for an unknown id.

| View | Selector | Returns |
|---|---|---|
| `getLock(uint256 id)` | `0xd68f4dd1` | `Lock {token, firstUnlock (uint64, absolute), interval, beneficiary, lockedAt, count, amount (uint128), released (uint128)}` (`src/interfaces/IArgusV6VestingVault.sol:16-28`); zeros for an unknown id |
| `releasable(uint256 id)` | `0xe4bf01a8` | `vested(now) − released`; 0 if unknown. These tokens have vested: they are **not locked**, only not yet sent; any `release(id)` pays them to the beneficiary (`59143672:src/ArgusV6VestingVault.sol:236-240`, `:137-140`) |
| `vestedAt(uint256 id, uint256 t)` | `0xccc42e26` | `vested(t)` (for a chart); 0 if unknown |
| `lockedTotal(address token)` | `0x0e4ac0b8` | Σ (amount − released) over that token's locks, **every depositor's, vested-but-unreleased included** (`59143672:src/ArgusV6VestingVault.sol:84`, `:129`, `:164`). It is "held by the vault", never "locked" (§2.2, R2-S-1) |
| `locksOf(address beneficiary, uint256 offset, uint256 limit)` | `0xe991d21d` | `(ids, records, total)`, paginated; it includes fully released locks (`src/ArgusV6VestingVault.sol`, `_byBeneficiary` NatSpec) |
| `lockCountOf(address)` / `lockCount()` | `0x15e7c79d` / `0x9b10b6f5` | counts; ids run 1…`lockCount`, and id 0 never exists |
| `sweepable(address token)` | `0xf62c6cc3` | balance − `lockedTotal`, saturating at 0 |
| `exclusionStatus(address token)` | `0x2ac53358` | `(excluded, known)`, advisory: whether the token excludes the vault from dividends. A token without `isExcluded`, or an address with no code, answers `(false, false)` |
| `sweeper()` | `0x9189a59e` | the Safe |
| `MIN_FIRST_UNLOCK()`, `MIN_END()`, `MAX_END()`, `MIN_INTERVAL()`, `MAX_INTERVAL()`, `MAX_COUNT()` | (ABI) | the limits below |

**There is no on-chain list of locks per token** (E13). A launch's dev lock is found from its transaction's `Locked`
event (R-VV-9; §2.2).

**The limits** (E8, R-VV-3; constants, the same for every user; `src/ArgusV6VestingVault.sol`):

| Constant | Value | Rule |
|---|---|---|
| `MIN_FIRST_UNLOCK` | 1 day (86,400 s) | `firstUnlockAfter ≥` it |
| `MIN_END` | 7 days | last tranche `firstUnlockAfter + (count − 1) × interval ≥` it |
| `MAX_END` | 1,825 days (5 years) | `firstUnlockAfter ≤` it and the last tranche `≤` it |
| `MIN_INTERVAL` / `MAX_INTERVAL` | 1 day / 365 days | type (b) only |
| `MAX_COUNT` | 260 | `count` in 1…260 |
| (shape) | | `count == 1` ⇔ `interval == 0`; amount ≥ count (each tranche ≥ 1 raw unit), checked by `lock` on the measured amount, not by `checkSchedule` (R2-S-7) |

**The vesting math** (R-VV-4; `_vested` in `src/ArgusV6VestingVault.sol`). The site needs it for previews and for
"next unlock":
- `vested(t) = 0` for `t < firstUnlock`.
- Otherwise `n = (count == 1) ? 1 : 1 + (t − firstUnlock) / interval`.
- `vested = amount` when `n ≥ count`, else `floor(amount × n / count)`.
- So the last tranche pays the exact remainder.

**The beneficiary is fixed forever** (A3, G3c, R-VV-2):
- There is no setter, transfer, redirect or admin path.
- A later, separate lock may name anyone.
- If the beneficiary becomes unusable (lost keys, or a token that blocklists it), the tokens can never be released to
  anyone. This risk is **accepted, and disclosed on the site before signing** (E4; spec §15 "Fixed beneficiary").

**Events** (R-VV-10; topic0 from spec §0.22 C, recomputed in this window):

| Event | topic0 |
|---|---|
| `Locked(uint256 indexed id, address indexed token, address indexed beneficiary, address depositor, uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count)` | `0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043` |
| `Released(uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount, uint256 releasedTotal)` | `0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01` |
| `SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256 lockedTotal)` | `0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd` |

These topic0s differ from Portal 8's `ArgusV5LockVault.Locked(address,address,uint256,uint256)` and from the removed
executor `Locked`. **Key the decoder on topic0 and the vault's address**, and a vesting lock is never read as a
permanent sink (R-VV-10).

**Portal 9 tokens in the vault** (E2, R-VV-12):
- The vault is in every launch's exclusion set (wiring slot 7, `PortalWiring.vestingVault`).
- Locked tokens earn no dividends, and they leave `eligibleSupply`, which raises every other holder's share.
- `lock`, `release` and `sweep` are plain ERC-20 transfers, untaxed.
- Released tokens earn dividends from the **next** transaction (IA-F2; spec §15 "Permissionless release"). Design §C.12
  says that this is "worth one line in the site's copy".

**Address.** The vault is a CREATE2 singleton deployed in stage A, with constructor `(Safe)` (E15). Its salt is
`keccak256("argus.portal9.v1:VestingVault")` = `0xeb6fe444a546b08c048fa9870fae9a8dab0796980b8e20bbbb585ea7d8710604` (spec §0.22 C). The address comes from the manifest's
`.line.VestingVault`, where the deploy script also reads it (`59143672:contracts-portal9/script/Portal9DeployBase.sol:1292`; it was `:1247` at
`dfbe2b19`). The committed `docs/portal9/deploy/portal9-predicted-addresses.anvil.json` was regenerated (`91e262cc`): at
`59143672` it names `VestingVault` (lines 19, 40) and no `lockVault`. It is the local rehearsal's; the production
address comes from the mainnet manifest, which exists only after deploy (§5; R2-S-11). Of the line, only the vault's
predicted address is unchanged by the final builds (deploy-scripts report §12, run C6; §5).

### 1.4 Selectors

Verified in this window with `cast sig` over the canonical signatures built from `src/types/ArgusV6Types.sol` (enum
`PayoutMode` = `uint8`). That is a hash; no build was run. **Re-verified 2026-10-13 with viem against the vendored ABIs
(§5, "How the selectors were computed"): all current and historical values in this table are right.** **Re-verified
2026-10-19 (run C6) with `cast sig` from the finished build of `portal9/audit-final-1` at `45f3f996`
(`contracts-portal9/out`, each function also against the artifact's `methodIdentifiers`): unchanged.** AF-100…AF-103
and AF-120…AF-122 change no function signature the site calls; `LaunchParams` keeps its shape (AF-122 edits its
comments only).

```
LaunchParams = (string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[4],address,
                (uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,
                (uint16,uint32,uint32,uint16),uint256,bytes32,uint256,uint256)
PermitData   = (address,uint256,bytes)
```

| Function | Now | Was | Record |
|---|---|---|---|
| `launch(LaunchParams)` | **`0x5c093a86`** | `0xe4bb3709` (lane removal); `0x59a8d3e5` (before it) | spec §0.22 C; `LANE_REMOVAL.md` §6 |
| `launchWithPermit(LaunchParams, PermitData)` | **`0x4ec8cc7f`** | `0xad996317` (lane removal); `0xe1616dda` (before it) | as above |
| `previewTerms(address,uint16,uint16,uint16[4])` | `0x78a639da` (unchanged by the vault) | `0x81c219cc` | as above |

PR #144 was written before both changes, so it uses the oldest of these values (§7).

### 1.5 New errors

**Run C6 (2026-10-19), from the build at `45f3f996`:** the Portal gains **`ContractLauncherWithoutWallet()`
(`0x2be2bdbd`)** (AF-101, J11: a contract sending `launch` with a WALLET payout whose wallet is zero, or with a SPLIT
payout; `45f3f996:contracts-portal9/src/ArgusV6Portal.sol:193-196`, checked before the launch fee moves), and loses
**`BundleCrossedTheBond()`** (AF-100, J10): it is in no ABI of the build, so the decoder drops it and no copy names it.
The Zap's launch leg now reverts `SafeCastOverflowedUintToInt` (`0x24775e06`, the selector the Portal already raises)
where it reverted `ZeroAmount` (AF-103). Appendix A carries all three.

There are new errors in the Portal (`BadDevLock`, `DevLockWithoutBuy`), in `ArgusV6LaunchMath`
(`DevLockTransferFailed`), in the vault (15 declared in `59143672:src/interfaces/IArgusV6VestingVault.sol:53-72`; the
vendored ABI has 17, adding OpenZeppelin's `ReentrancyGuardReentrantCall()` and `SafeERC20FailedOperation(address)`;
R2-S-8) and from Delta D1 (`IdentityLaunchNotTakeoverEligible`,
`DuplicateWiredAddress`, `SafeCastOverflowedUintToInt`). Each is listed **in Appendix A** with its selector, its
condition and a draft message. The launch decoder needs the Portal's, `ArgusV6LaunchMath`'s and the vault's error ABIs,
because a vault refusal bubbles up through the launch (Appendix A, "Where the revert surfaces").

**A blocklisted recipient (round 8 T16).** Arc's USDC refuses a transfer to a blocklisted recipient with
`Error("Blocked address")`, not FiatToken's `"Blacklistable: account is blacklisted"`. An escrow payout bubbles it raw
(the escrow pays with `safeTransfer`, `src/ArgusV6Escrow.sol:570`); when v4's PoolManager moves the token to that recipient (a `take`), v4 wraps it in `WrappedError` (`0x90bfb865`) with the token as the first argument and `transfer` as the selector
(`WrappedError(address,bytes4,bytes,bytes)`; P5a's blocklisted-escrow case, `PORTAL9_P5A_REPORT.md` Q1). So the
decoder unwraps `WrappedError` and matches both shapes. Message:
disclosure D-2 (`docs/portal9/DISCLOSURES.md`). Appendix A §A.3 carries it.

### 1.6 Identity launches are not takeover-eligible (Delta D1 I11)

- `TakeoverDesk.applyForTakeover(token, tweetId, contact)` reverts **`IdentityLaunchNotTakeoverEligible(token)`** when
  `CreatorRegistry.identityKeyOf(token) != 0`. The test is the launch's **current** payout mode
  (`src/ArgusV6TakeoverDesk.sol:161-166`; spec §0.21 item 1g; R-CTO-3).
- A launch reassigned to WALLET or SPLIT is eligible again (`src/interfaces/IArgusV6TakeoverDesk.sol:37-44`).
- **Site rule:** read `identityKeyOf(token)` on every render of the token page. While it is non-zero, **hide "apply for
  takeover"** (`DELTA_D1.md` "Follow-ups", I11; spec §0.21 "Not done by this branch").

### 1.7 The bond headroom, the route rule and the Zap gas floor (R2-C-2 ruled 2026-10-13, commit `b41aa913`; DR-C-95 ruled 2026-10-13, buys 2026-10-14)

- The site's trade gas limit is `estimate × 12/10 + PORTAL9_BOND_READ_HEADROOM` (`[SITE]
  ark-web/lib/portal9Trade.ts:393`, as cited in spec §6.15).
- `PORTAL9_BOND_READ_HEADROOM = BOND_READ_GAS + BOND_READ_RESERVE` = 600,000 + 204,000 = **804,000 (R2-C-2 ruled 2026-10-13,
  commit `b41aa913`; register DR-C-94; was 787,000 under C10, DR-C-90)**. PR #144 still has 660,000, the pre-D1 reserve (`DELTA_D1.md` "Follow-ups", I14).
- PR #144 adds the headroom only where the hook can read the oracle: an unbonded launch on a non-USD quote, which
  includes every basket (`[SITE] ark-web/lib/portal9Trade.ts:395-398`). Keep that rule.
- **Make it a named value, derived from the two contract constants, and never a literal.** C10 changed
  `BOND_READ_RESERVE` twice already (186,000 → 187,000 at C10, 187,000 → 204,000 at R2-C-2, §0); the contracts at the
  deployed commit decide.
- Why it matters: **when the bond latches** (J3 restated, refresh off; `P9_AUDIT_FINAL_CHANGES.md` AF-73 on
  `portal9/audit-final-1`; spec v2.32 I-15, §15). The earlier rule here, that a swap under about 542,500 gas skips
  the read and never latches, is withdrawn: the code latches whenever the shared price is fresh.
  - **Any swap latches while the shared price is fresh**, if it carries the gas for the confirming read (run C8,
    Andrew round 6, R6-4): the read is a bounded call given `gasleft() − BOND_READ_RESERVE`, capped at
    `BOND_READ_GAS`, and too little gas reads as "no price" without reverting the swap
    (`3fe7f7b7:contracts-portal9/src/ArgusV6TaxHook.sol:399-400`, `:422-441`). `eth_estimateGas` finds the lowest
    limit that succeeds, which is the starved path (`[SITE] ark-web/lib/portal9Trade.ts:391`), so a swap sent at its
    bare estimate may not latch: Andrew puts the need at **about 100,000 gas above its estimate** (round 6; not
    re-measured here). Every Argus-site trade carries the headroom below, so it latches. Otherwise only a
    **read-capable** swap latches: one of
    about **542,500** gas or more, buy or sell (single hop; the route rule's headroom covers the two-hop case, whose
    estimate includes the first hop's gas; RA-S-5; R2-C-2 ruled 2026-10-13, commit `b41aa913`; DR-C-94).
  - With the keeper's bond refresh **off** (M, 2026-10-16), about **11.4%** of swaps are read-capable. The median gap
    between read-capable swaps on an active pool is **35 s**, and **266 s** in the worst tenth of pools.
  - So the bonded badge latches on the **next read-capable swap**, which includes **every Argus-site trade** (the
    headroom above makes each one read-capable). That lag is an accepted risk (I7, no `confirmBond()`; spec §15
    "Live-USD bond"). "The Argus site's swaps carry enough gas to latch" (§15) holds only with the headroom above.
- **Route rule (R2-C-2, DR-C-94; kept by DR-C-95, M 2026-10-13, option D).** The site, and any router it uses, sends a
  Universal Router route through a Portal 9 pool over **at most two hops**, the Portal 9 pool first or last. The reserve
  covers the tail after the bond read by ≥ 20% (I-16) only for single-hop and two-hop routes (two-hop worst 169,752,
  margin 20.17%; RA-C-1 re-measured 160,038 with the completion method). A route of three or more hops is an accepted
  limit: when the registry uses its whole stipend it may revert for gas unless it carries extra gas above the estimate
  (no funds lost; measured three-hop tail 223,732, 19,732 above the reserve). Spec §15 "routes of three or more hops".
  PR #144 already sends single-hop swaps only (`SWAP_EXACT_IN_SINGLE`, `[SITE] ark-web/lib/portal9Trade.ts:18`).
- **The two-hop rule cannot be enforced on aggregators, so the site routes launch-pool trades itself** (AF-37,
  `R2 J6`; ruled, a fix). An aggregator chooses its own route and gas, so neither the hop count nor the gas limit of
  DR-C-95 can be guaranteed on its routes. So:
  - every trade on a Portal 9 launch pool that the site sends is routed by the site itself: Universal Router, **one or
    two hops**, the Portal 9 pool first or last (Appendix B.7). It is never handed to an aggregator or a third-party
    router API;
  - every Zap call carries the floor below (`PORTAL9_ZAP_MIN_GAS`, 2,300,000), buys and sells alike;
  - the site does not promise the latch or the gas guarantee for a trade sent through an aggregator elsewhere. If the
    site links out to one, the link says that such a route may skip the bond read or revert for gas (no loss of funds;
    spec §15 "routes of three or more hops").
- **Every Zap call: a gas floor of 2,300,000 (DR-C-95, M 2026-10-13, option D; buys included, M 2026-10-14).** Every Zap sell is an accepted limit of the
  204,000 reserve: the Zap's legs run after the hook's bond read, on cold pools when the read fails, so the worst sell
  (three legs, paying USDC) needs 841,554 of reserve, and at 204,000 it reverts at 40 of the 71 gas limits measured
  between its estimate (1,245,155) and 3,000,000 (1,250,000–2,225,000) when the registry burns its stipend (a revert,
  never a loss of funds; RA-C-1 at `6981aef7`). The site therefore sends **every Zap call, buys included** (a sell to
  USDC, to a constituent or to the constituents themselves, and every buy) with gas = `max(estimate × 12/10 + headroom,
  PORTAL9_ZAP_MIN_GAS)`, `PORTAL9_ZAP_MIN_GAS` = **2,300,000**, the measured level at which that worst sell completes against a registry
  that burns everything. Keep it a named value. If the launch gas ceiling (`min(15,000,000, block gas limit / 2)`,
  Appendix B) were ever below it, refuse the Zap call rather than send it lower. PR #144 sets the Zap's limit with the
  ordinary formula (`[SITE] ark-web/lib/portal9Zap.ts:455`, `portal9GasLimit(…, portal9BondGasHeadroom(market))`): the
  port adds the floor to every Zap call. Zap **buys**: their measured need (198,995) is under the reserve but without
  the 20% margin, a thin-margin case; M ruled on 2026-10-14 (final) that the same 2,300,000 floor applies to them
  (register DR-C-95 on `portal9/vesting-vault`).
- "Bonded" is shown only while it is true (spec §8.1), read from the hook's `bonded`, never inferred from the price.
  A launch whose opening buy crossed the bond (J10, AF-119 (a); §1.2 step 1, §2.1 item 3) is **never bonded inside
  its launch block**, not by the launch and not by a later public swap in that block; **the next block's first
  public-class swap latches it** (R-HOOK-7, DR-C-101; §1.2 step 1). The token page shows it as not bonded until then,
  and bonded from that swap on, like any other launch.

### 1.8 Other Delta D1 changes the site sees

- **LineControl is paused from construction** (Delta D1 I9). No launch runs until the Safe's `unpause` (spec §5 step 0;
  error `LaunchesPaused`). The launch page reads `LineControl.launchesPaused()`
  (`src/interfaces/IArgusV6LineControl.sol:42`) and says that launches are paused.
- **The event set changed.** It gained `DexFactoryKindCorrected` (`src/interfaces/IArgusV6LineControl.sol:38`;
  `DELTA_D1.md` "Follow-ups", I8d) and a first `LaunchesPausedSet` by the deployer at construction (`DELTA_D1.md`). The
  lane removal deleted two executor events, and the vault adds three. **Regenerate the event catalogue from the new
  ABIs** (DR-S-06, §3.5). Do not carry over the count "106".

### 1.9 `Launched` names who launched (AF-121; spec v2.32 R-POR-9, R-CR-1b; register DR-C-106)

Since J11 (§2.1 "Creator of record and address key") a contract's WALLET launch makes its `payout.wallet` the creator
of record, and a contract can name **any** address there: a victim, or a famous address that never launched. So
`Launched` now carries both roles (`45f3f996:contracts-portal9/src/interfaces/IArgusV6Portal.sol:98-119`; emitted by
`ArgusV6LaunchMath.emitLaunched` with `c.creator` and `c.launcher`, `45f3f996:contracts-portal9/src/ArgusV6Portal.sol:591-594`):
- **`launcher`** (the 20th field, last, unindexed): who launched, the address key: `msg.sender` on `launch`, the
  signer on `launchWithPermit`. **The site shows it as "Launched by".** It is the only field that proves who launched.
- **`creator`** (indexed, topic2): the **creator of record** (R-CR-1b): the launcher, or a contract's WALLET-launch
  `payout.wallet`. It decides whose claims count as activity, and nothing else (it never receives fees). **The site
  shows it as "Creator of record"**, never as "launched by", "deployer" or "created by".
- `launcher == creator` on every EOA launch, every `launchWithPermit` and every IDENTITY launch; they differ only when
  a contract sent `launch` with a WALLET payout naming another address.

**Where each one is used.**
- **"Launched by"** (the token page header, the launches list, the launch receipt panel): `Launched.launcher`, read
  from the indexed event by its data offset (word 19, after `launchFee`). Never infer it from `tx.from` (wrong for a
  contract driven by an EOA, and for a relayed permit launch; DR-C-106 "Alternatives").
- **The creator pages and every CreatorRegistry view** (a creator's profile, "launches by this creator", the claim and
  activity panels, the CTO activity rules, `creatorOfRecord` reads): the **creator of record**, i.e. the indexed
  `Launched.creator` at launch and the registry's live value after (the creator of record follows `recoverLeg`, an
  approved payout request, a CTO and an identity reassign, R-CR-1b). An index query "launches by creator X" filters
  on topic2 = X.
- **A launcher's own history** ("launched by this address"), if the site offers one, filters the indexed launches on
  `launcher`; it is a separate list from the creator page.

**When the two differ, the site shows both, and says so.** On the token page and in any list row: "Launched by
{launcher}" and, on its own line, "Creator of record: {creator}", with a marker on the creator line; draft (OPEN:
Potato): "Named as creator of record by the launcher, a contract. This does not show that {creator} launched this
token." On the creator page of `{creator}`, such a launch is listed with the same marker and "Launched by {launcher}",
so an address named by someone else is never presented as having launched it. When they are equal, one line is
enough: "Launched by {launcher} (creator of record)". A name, avatar or verified badge attached to the creator is
never carried over to "Launched by".

## 2. The UI M ruled (E19; register DR-S-30)

E19 (spec §0.22 A; design §E row 19) has four parts: (a) the launch form, (b) the token page badge, (c) the
beneficiary's locks and Release, and (d) "lock tokens" for any token. §2.5 adds the takeover rule from §1.6.

### 2.1 Launch form: the dev lock (E19 (a))

**Controls.**

| Control | Encodes | Rule (source) |
|---|---|---|
| **"Lock my opening buy"** toggle (E19's name) | off: `devLock = (0, 0, 0, 0)` | Off: all four fields 0, or the launch reverts `BadDevLock` (§1.2). **On only with an opening buy > 0**, or the launch reverts `DevLockWithoutBuy`. Disable the toggle while the opening buy is 0 |
| **Share slider** | `lockBps` | 1…10,000 (0.01%…100%) (R-VV-13). The default position is **OPEN (Potato)**: no ruling |
| **Schedule type** | `count` | Type (a), "all at once": `count = 1`. Type (b), "equal tranches": `count` 2…260 (R-VV-2) |
| Type (a): **the unlock** | `firstUnlockAfter`; `interval = 0` | Seconds **from the block that includes the launch** (E11). Because `count = 1`, the end is `firstUnlockAfter`, so in practice 7 days…1,825 days (`MIN_END`, `MAX_END`). E19 says "date". If the form takes a date, the encoded value is `date − now` and the real unlock is later by the inclusion delay. Show it as "≈" and label it as counted from inclusion. Date or duration input: **OPEN (Potato)** |
| Type (b): **cliff, interval, count** | `firstUnlockAfter = cliff + interval`; `interval`; `count` | The vault's NatSpec defines type (b) as "`firstUnlock` = lock time + cliff + I" (`src/interfaces/IArgusV6VestingVault.sol:13-15`), so the first tranche is one interval after the cliff. Interval 1…365 days; first unlock ≥ 1 day; last tranche `firstUnlockAfter + (count − 1) × interval` within 7…1,825 days (§1.3) |
| **Beneficiary** | `openingBuyRecipient` | Pre-filled with the connected wallet and editable before signing (E3). There is no separate field: it is the opening-buy recipient, which then gets the liquid part and is the lock's beneficiary (§1.2). Refuse a reserved address before signing (spec §8.1 "Refuse reserved payees"; `Portal.isReserved(token, addr)`; error `ReservedAddress`) |
| **"Fixed forever" warning** | — | Shown next to the beneficiary and acknowledged before signing (E4; spec §15 "Fixed beneficiary"). It must say: the beneficiary can never be changed, by anyone, Argus included; if that wallet's keys are lost, the locked tokens can never be released to anyone. Final wording: **OPEN (Potato; M if it counts as a disclosure)** |

**Creator of record and address key** (J11, AF-119 (b); AF-101, AF-120; spec v2.32 R-CR-1b, R-POR-10). Since run
A5b the Portal separates two roles (`45f3f996:contracts-portal9/src/ArgusV6Portal.sol:129-132`):
- **The address key** decides the token's, escrow's, locker's and hook's CREATE2 addresses: `_predict(p, launcher)`,
  i.e. `predictToken(launcher, …)`, `predictEscrow(launcher, …)`, `predictLocker(launcher, …)` (`:319-326`; the
  deploys `:416-419`) and `hookInitCodeHash(launcher, …)` (`:641-655`). It is **always the caller of `launch`**
  (`msg.sender`, an EOA or a contract, whatever its payout) **or the signer of `launchWithPermit`** (`:199`,
  `:211`), **never the payout wallet** and never the relayer.
- **The creator of record** is what `CreatorRegistry.bind` (`:246-248`) and `Launched.creator` record (§1.9). It is
  the address key, except for a contract's WALLET launch through `launch`, where it is `payout.wallet` (`:193-196`).

| Who sends what | Address key (every prediction) | Creator of record |
|---|---|---|
| An EOA sends `launch` | the EOA | the EOA |
| `launchWithPermit` (any sender) | the signer (an ERC-1271 wallet included) | the signer |
| A contract sends `launch`, WALLET payout | **the contract** | `payout.wallet` (zero refused, `ContractLauncherWithoutWallet`) |
| A contract sends `launch`, SPLIT payout | — | refused, `ContractLauncherWithoutWallet` (no single wallet) |
| A contract sends `launch`, IDENTITY payout | the contract | the contract (the directed-launch rule) |

"A contract" is `msg.sender` with code or `msg.sender != tx.origin` (`:193`): a smart wallet, a Safe, an EIP-7702
wallet, a migrator, or a call from a constructor.
- **The form.** It tells the cases apart before the preflight: the sending wallet has code (`eth_getCode` non-empty
  at the latest block; an EIP-7702 wallet's code is its delegation designator, `0xef0100` followed by an address, and
  counts as code). For such a wallet on `launch`:
  - WALLET payout: the payout wallet (`payout.wallet`, `PayoutConfig.wallet`) is **required** (no default from the
    sending wallet that would hide the rule; refuse before signing when it is empty, zero or reserved, `isReserved`),
    and labelled as the launch's creator of record: draft: "Launching from a contract wallet: this address becomes
    the launch's creator of record and receives the creator fees. The token's address still comes from your wallet.";
  - SPLIT payout: **not offered**; the form says why (Appendix A.1's message for `ContractLauncherWithoutWallet`);
  - IDENTITY payout: unchanged.
- **Every prediction uses the address key of the call actually sent** (AF-120): the preflight's `predictToken`, the
  escrow and locker predictions and `hookInitCodeHash` (§3.1 item 1), the hook salt mined against them
  (`tools/mine-hook-salt --launcher <address key>`; it refuses the payout-wallet flags, AF-120), and the token the
  simulation must return (§3.1 item 5). **Never the payout wallet**, even for a contract whose payout wallet is its
  creator of record, and never the creator of record when the two differ. Example: a Safe `S` sends `launch` with a
  WALLET payout naming `W`: the token is `predictToken(S, tokenSalt, name, symbol)`, the escrow
  `predictEscrow(S, partsSalt)`, the creator of record `W`. Another contract naming the same `W` with the same salts
  gets other addresses, so nobody can take `S`'s announced addresses by naming its wallet. On `launchWithPermit` the
  key is the signer, whichever wallet sends.
- The `minTokensOut` quote's simulation ("Live preview" item 3 below) runs from the same address key as the send, so
  it builds the same token, pool and hook (§3.1 item 5, "the same entry point").

**Live preview** (E19: "from `checkSchedule` / `vestedAt`").
1. On every change, `eth_call` **`vault.checkSchedule(firstUnlockAfter, interval, count)`**. A revert is decoded to its
   message (Appendix A.2) and blocks the signature (E9, spec §15 "Late schedule refusal").
2. The tranche table and chart are computed **in the browser with the R-VV-4 formula** (§1.3). `vestedAt(id, t)`
   needs an existing lock id and answers 0 for an unknown one (R-VV-9), so before the launch there is nothing to call
   it on. After the launch, use `vestedAt` on the real id (§2.2).
3. The amount shown is an **estimate**. The output is known only at inclusion. Lower bound:
   `floor(minTokensOut × lockBps / 10,000)`; estimate: the same with the simulated output (DR-S-16).
   **`minTokensOut` is never 0 when there is an opening buy** (`openingBuyQuote > 0`; AF-36, CONFIRMED by M
   2026-10-16; DR-S-27 Funds L2 fixed, AF-95). With no opening buy it is 0 and unused: the Portal returns before the
   check (`if (q == 0) return;`, `e1fac943:src/ArgusV6Portal.sol:498`). The opening buy's
   `minTokensOut` is its quote less the site's slippage, **with or without a dev lock**: `floor(quote × (10,000 −
   slippageBps) / 10,000)`, the trade panel's rule and setting (0.1–10%, default 1%, DR-S-17; `[SITE]
   ark-web/lib/portal9Trade.ts:52-54`, `:278`). A zero minimum on a creator's own opening buy is a free sandwich. PR
   #144 defaults it to "0" (`[SITE] ark-web/app/create/portal9/Portal9LaunchForm.tsx:80`).
   - **The quote** is the opening buy's output in a simulation of the same launch at the current block, taken before
     the typed-data signature, because `minTokensOut` is signed inside `p` (§1.2). **The method: a server-side
     simulation through the paid node, with the pool math as the fallback** (run C8, Andrew round 6, R6-3; it
     replaces run C3's browser `eth_simulateV1`). The opening buy's minimum-output quote has **no official
     endpoint**: Andrew found `eth_simulateV1` and `debug_traceCall` answer "not supported" on
     `https://rpc.mainnet.arc.io`, the only official RPC (§5 "Endpoints"), and PR #144's relay refuses both (they are
     not on its allowlist, `[SITE] ark-web/app/api/rpc/route.ts:37-56`, `:96-97`); his probe of the official RPC is
     not re-run here (no network calls in run C8). So the site's **server** takes the draft `p` and the creator's
     address, builds the calls below itself, to the pinned Portal (§5) and its quote token and USDC only, and runs
     them as one `eth_simulateV1` (viem `simulateCalls`) **on the paid node** (`PORTAL9_INDEX_RPC_URL`, server-only,
     §5), from the creator, at the current block, one simulated block holding these calls in order. Whether the paid
     node serves `eth_simulateV1` is not known here: check it at startup (OPEN: Potato, §6.2 O6). The browser never
     sends `eth_simulateV1`, `debug_traceCall` or a state override; the relay keeps refusing them (§7 X21):
     1. `approve(Portal, seed + openingBuyQuote)` on the quote token;
     2. when a launch fee is due, `approve(Portal, fee)` on USDC. When the quote **is** USDC, steps 1 and 2 are one
        call, `approve(Portal, seed + openingBuyQuote + fee)`: an `approve` sets the allowance, so a second one on the
        same token would replace the first;
     3. the plain `launch(p)` (`e1fac943:src/ArgusV6Portal.sol:184`) with `minTokensOut = 0`. It pulls the fee in USDC
        from the caller (`:187`) and the seed and opening buy by `transferFrom` from the caller (`:189`, `c.payer =
        msg.sender`), which is why the approvals come first;
     4. read `OpeningBuy.tokensOut` from the simulated logs (`e1fac943:src/interfaces/IArgusV6Portal.sol:115`).

     **The entry point** (run C6; §3.1 item 5). For a `launch` send, step 3 is that send's `launch(p)`, from the
     sending wallet (a contract wallet included: its WALLET payout and `payout.wallet` exactly as they will be sent),
     so the quote runs the send's own code path. For a `launchWithPermit` send it is a quote only: the signature does
     not exist yet, so it runs `launch(p)` **from the signer**, the same address key, so the same token, pool, hook
     and swaps, and the same `tokensOut`. It never gates the send; the signed `launchWithPermit` is simulated before
     sending (§3.1 item 5). One case differs: for a **contract signer** (ERC-1271) with a **SPLIT** payout, the plain
     `launch` from it reverts `ContractLauncherWithoutWallet` (J11 applies to `launch` only), while the permit send
     is allowed; take that quote by the fallback below, never by changing `p`'s payout for the simulation.

     **Why not `eth_call`.** A plain `eth_call` of `launch(p)` returns only the token address (`returns (address)`,
     `:184`) and no logs, so it cannot give `tokensOut`; and state overrides for the quote's balance and allowance
     miss the fee leg, which is a second token (USDC). **Fallback: the pool math** (run C8, R6-3; `debug_traceCall`
     is withdrawn as a fallback, the official RPC and the relay refuse it), when the paid node lacks `eth_simulateV1`
     or the simulation cannot run (the ERC-1271 SPLIT case above): the opening buy's output computed, on the server
     or in the browser, from the pool the launch will create (its terms from `previewTerms`, §1.4) and the opening
     buy's tax, as the pool and hook would; shown as a computed quote. Its exact method is Potato's (OPEN, §6.2 O6).
     The simulation needs the creator to hold the seed, the opening buy and the fee; otherwise it reverts, and the
     form says so before any signature.
   - Re-quote whenever the seed, the opening buy or the taxes change. `minTokensOut` runs on the **full** output
     (§1.2 step 1), so the lock share does not change the minimum.
   - **No cap at the bond** (J10, AF-119 (a)). The opening buy may cross the bond, so the form neither caps the
     opening buy at the amount that reaches the bond nor warns that it would revert there. The bond does **not**
     latch in the launch block: the launch itself never latches it, nor does a public swap later in that block; the
     next block's first public-class swap does (§1.2 step 1, §1.7; R-HOOK-7, DR-C-101). The form may say so, as a
     fact, not a refusal (draft: "This opening buy takes the price past the bond. The launch shows as bonded from the
     first public trade in a later block, not in its launch block.").
   - **A non-USD quote can pass the seed check and still revert `Slippage`.** A 1–2% move of the quote's price
     between the quote and the send stays within `seed <= maxSeedQuote` (2% headroom, §3.1 item 3), yet moves the
     opening buy's output past the 1% default slippage, so the launch reverts `Slippage`
     (`e1fac943:src/ArgusV6Portal.sol:503`). The simulation of the signed launch before sending (§3.1 item 5) catches
     it, so no funds are at risk; the creator re-quotes and signs again.
4. Pre-check `locked ≥ count` on the estimate. Otherwise the vault reverts `AmountBelowCount`, or `NothingReceived` at
   0 (R-VV-2).
5. Show both parts: "locked for {beneficiary}: X" and "liquid to {beneficiary}: out − X".

**Before the signature.**
- **The decoded launch preview must show the dev lock.** It shows the share, the schedule (absolute ≈ dates) and the
  beneficiary, because `devLock` is signed inside the opaque digest (DR-S-21: the site shows the decoded launch
  details before a `launchWithPermit` signature; §1.2).
- **Simulate the whole launch** before asking for any signature (spec §8.1), **through the entry point that will be
  sent** (run C6; §3.1 item 5 "The same entry point"): for a `launch` send, `launch(p)` itself, from the sending
  wallet, with the same `p`; for a `launchWithPermit` send, which cannot be simulated before its signature exists,
  the pre-signature check is the server-side simulation of item 3 above (run C8; with the pool-math fallback there is
  none), and the gate is the simulation of the signed
  `launchWithPermit` (§3.1 item 5). A vault refusal shows up there. The migrated-identity check stays (spec §8.1).
- **Build the digest with the new struct.** Either call `ArgusV6LaunchMath.launchDigest(p, portal, signer, seed, fee)`
  (a `view`, callable directly: `src/libraries/ArgusV6LaunchMath.sol:181-195`), or re-encode `p` with the
  `(uint16,uint32,uint32,uint16)` tuple at field 15 (§1.4). Which one PR #144 does: §3.1.

**After inclusion** the receipt holds `OpeningBuy` (full output) and, with a lock, exactly one vault `Locked` with
`token` = the launch token and `depositor` = the Portal. V5's canary expects exactly one (`docs/portal9/V5.md` §2.6).
Show the lock id and link to §2.3.

### 2.2 Token page: the "Dev supply locked" badge (E19 (b))

**Finding the lock** (E13: no per-token list on chain).
1. Take the launch transaction from the `Launched` event (the index).
2. In its receipt, take the log with address = the vault, topic0 = `Locked` (§1.3), topic2 (`token`) = this token and
   `depositor` = the Portal. Its `id` is the dev lock.
3. No such log means no dev lock, so show no badge.
4. Cache the id: it never changes (V-4).
5. **Only that lock is the dev lock** (contracts audit round 2, R2-C-4). Anyone can lock any amount of any token for any
   beneficiary, the launch's creator included (R-VV-2), and `depositor` (in the event only, not in the record) is the one
   field that tells the Portal's lock apart. So: never key the badge on `locksOf(creator)` or `lockedTotal(token)`; any
   other lock of this token (depositor ≠ the Portal, or not in the launch transaction) is a **third-party lock**. If the
   page lists such locks, label each one "third-party lock: not the launch's dev lock; anyone can create one" (draft,
   OPEN: Potato) and keep them out of every dev-lock figure.

**Reads.**
- `getLock(id)`: `amount`, `released`, `firstUnlock`, `interval`, `count`, `beneficiary`.
- `releasable(id)`.
- `vestedAt(id, now)`, with `now` = the latest block's timestamp, for "still vesting"; `vestedAt(id, t)` for the chart.

**What the badge shows** (E19):

| Item | How |
|---|---|
| **Locked at launch** | `amount` |
| **Still vesting** (the only figure called "locked") | `amount − vestedAt(id, now)`. Every "locked" figure and every "% locked" uses this one (R2-S-1) |
| **Available to release now** | `releasable(id)` = vested − released. These tokens have **vested and are not locked**: they wait in the vault only until someone sends `release(id)`, and then they reach the beneficiary at once, liquid (`59143672:src/ArgusV6VestingVault.sol:236-240`, `:137-140`). Shown separately, never counted as locked |
| **Released so far** | `released` |
| **% of supply** | still vesting ÷ the fixed supply 1,000,000,000 × 10^18 (spec §5 step 4; `src/types/ArgusV6Types.sol:95` "fixed 1B"); label it "% of supply still vesting". Never `amount − released`: that includes the releasable part (R2-S-1) |
| **Next unlock** | From the record: before `firstUnlock` it is `firstUnlock`. Otherwise, for `count ≥ 2`, `k = 1 + (now − firstUnlock) / interval`; while `k < count`, the next is `firstUnlock + k × interval`. Otherwise none (fully vested). Tranche `n` pays `floor(amount·n/count) − floor(amount·(n−1)/count)`, and the last one pays the remainder (R-VV-4). **Next to it, say that an unlock is not a payment** (R2-S-13): an unlocked tranche stays in the vault, shown as "available to release now", until someone sends a `release` transaction; anyone may send it (permissionless), and the tokens always go to the beneficiary. Draft copy (OPEN: Potato): "Unlocked tokens stay in the vault until a release transaction is sent. Anyone can send it; the tokens always go to {beneficiary}." |
| **Schedule** | type (a): one unlock at `firstUnlock`. Type (b): `count` tranches every `interval` from `firstUnlock` to `firstUnlock + (count − 1) × interval` |
| Beneficiary | `beneficiary`, marked "fixed forever" |

**Copy rules.**
- **Never call it a burn** (E19). These tokens are locked and then released to a wallet. The seed burn to
  `0x…dEaD` (spec §5 step 11) is a separate item.
- Released tokens are liquid in the beneficiary's wallet. They earn dividends from the next transaction (§1.3).
- **Release is a transaction, never automatic.** Nothing pays a tranche when it unlocks; a `release(id)` that someone
  sends does (E7, R-VV-5). "Available to release now" tokens can therefore become liquid at any moment.

**OPEN (M):**
- Whether the badge also shows `lockedTotal(token)`, which includes other people's later locks of the same token. The
  design suggests it for "X% of supply locked" (design §C.10), but E19 names the dev lock only. **If it is ever shown,
  it is labelled "held by the vault for this token (vested or not, every depositor)", never "locked"**: it is
  Σ(amount − released), vested-but-unreleased and third-party locks included (R2-S-1, R2-C-4).
- What the badge says once the lock is fully released.
- Whether the token page offers Release to any visitor. Anyone may release (E7); E19 places the button with the
  beneficiary (§2.3).

### 2.3 The beneficiary's locks, with Release (E19 (c))

**Reads.**
- `lockCountOf(wallet)`, then `locksOf(wallet, offset, limit)` in pages. The list includes fully released locks.
- Per lock: `releasable(id)`, and the token's symbol and decimals.
- The default wallet is the connected one. Any address can be viewed read-only, since the data is public.

**Per lock, show:**
- token, amount, released, still vesting (`amount − vestedAt(id, now)`), and "available to release now"
  (`releasable(id)`), as in §2.2;
- the schedule and next unlock (§2.2);
- the beneficiary ("fixed forever");
- whether it is a launch dev lock: `depositor` = the Portal in its `Locked` event, emitted in that launch's transaction
  (§2.2). `depositor` is in the event only, not in the record (R-VV-2). Every other lock is labelled **third-party lock**
  (R2-C-4): anyone can create locks naming this wallet, with any token.

**Release.**
- **The site releases lock by lock.** **Release** sends `release(id)` for one lock. It is enabled only when
  `releasable(id) > 0`, because 0 reverts `NothingToRelease`.
- **There is no `releaseMany` over a beneficiary's locks** (contracts audit round 2, R2-C-1; M, 2026-10-13, decision 3).
  A stranger can plant a lock naming this wallet with a token that reverts on transfer out; `releaseMany` does not skip
  it, so the whole batch reverts, every time. A "Release all" control, if offered, sends one `release(id)` per lock with
  `releasable > 0`, each simulated, and a lock whose simulation fails is shown as failed without stopping the others.
- Simulate each first (spec §8.1); the gas shown is an estimate (DR-S-16).
- The receipt's `Released` events give the amounts.

**Copy.** The tokens always go to the lock's beneficiary, whoever presses the button (R-VV-5, E7). Anyone may release,
so a beneficiary can receive a tranche at a time they did not choose (spec §15 "Permissionless release").

**Spam.** Anyone can create locks naming any beneficiary, so the list can hold spam. It is paginated for that reason
(R-VV-9). Any filtering beyond pagination (hide unknown tokens, and so on) is **OPEN (Potato)**.

### 2.4 "Lock tokens" for any token (E19 (d))

**Flow.**
1. **Token.** Read its symbol and decimals, the wallet's balance and **`vault.exclusionStatus(token)`**.
2. **Amount, beneficiary and schedule.**
   - The beneficiary is pre-filled with the connected wallet (E3; in `lock`, 0 = `msg.sender`).
   - The schedule controls and live `checkSchedule` preview are the same as in §2.1.
   - Show the "fixed forever" warning (E4).
   - The vault is refused as beneficiary (`BeneficiaryIsVault`).
3. **Approve exactly `amount`** to the vault (PR #144 uses exact approvals only: DR-S-19). Then simulate and send
   `lock(token, amount, beneficiary, firstUnlockAfter, interval, count)`.
4. **Show the credited amount from `Locked.amount`.** It is the measured delta and may be less than requested for a
   fee-on-transfer token (R-VV-2).

**The `exclusionStatus` warning** (E19 (d); spec §15 "Non-Portal-9 tokens' dividends become surplus"). The wording
below is draft (**OPEN: Potato**):

| `(excluded, known)` | Meaning | Warning |
|---|---|---|
| `(true, true)` | The token excludes the vault (every Portal 9 token, E2) | None needed. Info: "locked tokens earn no dividends while locked" (R-VV-12) |
| `(false, true)` | The token has dividends and does **not** exclude the vault (for example a Portal 8 token) | **Warn before signing**: dividends this token pays on the locked amount accrue to the vault as surplus. Only the Argus Safe can sweep that surplus; it never reaches the beneficiary (§15) |
| `(false, false)` | Unknown: the token has no `isExcluded`, or the address has no code | Advisory: the vault cannot tell. Add the §15 "Outside the vault's isolation guarantee" note: for rebasing, fee-on-transfer-out and blocklisting tokens, a release can revert. Argus launch tokens have none of these |

**Two more warnings, shown for every token other than a Portal 9 launch token** (AF-62, AF-63; `R2 J8`; accepted as
Info and documented, CONFIRMED by M 2026-10-16). Both are true of any third-party token, and the vault cannot detect
either, so they do not depend on `exclusionStatus`. Wording is draft (**OPEN: Potato**; M where it counts as a
disclosure):
- **Double-entry-point tokens (AF-62).** The vault counts what is locked per token *address*
  (`lockedTotal`, `e1fac943:src/ArgusV6VestingVault.sol:84`), but a token with two entry points has one balance behind
  both. The Safe's `sweep` through the second address sees that whole balance as surplus (`:183-189`), so it can take
  locked tokens. Draft: "If this token can be moved through a second contract address (a 'double-entry-point' token),
  the Argus Safe can sweep the locked amount through that address. Only the Safe can do this. Argus launch tokens have
  one address."
- **Rebase and reflection yield (AF-63).** Tokens the vault receives on top of the locked amount (a rebase, a
  reflection or any other yield paid to holders) are surplus: they never reach the beneficiary, and only the Safe can
  sweep them. Draft: "If this token rebases or pays reflections, what the locked amount earns goes to the vault as
  surplus, not to {beneficiary}. Only the Argus Safe can sweep it."
- Launch tokens are Portal 9 ERC-20s with one entry point, which the vault excludes from dividends (`(true, true)`
  above), so neither warning applies to them. **A Portal 9 launch token is detected with
  `Portal.isPortal9Launch(token)`** (`e1fac943:src/ArgusV6Portal.sol:644`; on the Portal's ABI, §5), never with
  `exclusionStatus`, a symbol or a name: a `(true, true)` answer only says the token excludes the vault.

### 2.5 "Apply for takeover"

Hide it while `CreatorRegistry.identityKeyOf(token) != 0` (§1.6). Applications are made at `cto.argus.world` (spec
§8.1). The CTO monitor is a separate follow-up (DR-S-22, DR-S-23). It is not part of this spec.

**What an applicant pays, and what comes back** (AF-119 (c), R3; spec v2.32 R-CTO-5). `applyForTakeover` pulls a
**deposit** of `holdBps` (1,000, i.e. 10%) of the supply in the launch token and the **fee**, 250 USDC, both from the
parameters snapshotted into the application (`e1fac943:src/interfaces/IArgusV6TakeoverDesk.sol:9-10`, `:38-44`).
Read both from the desk's current parameters for the copy; never hard-code 250. The outcomes (run C6, against the
final build: `45f3f996:contracts-portal9/src/ArgusV6TakeoverDesk.sol:330-337`, `_refund`: the deposit is credited to
the applicant on every outcome it handles, and the fee too unless the status is REJECTED, when `routerFeesOwed +=
fee`; register DR-C-103; spec v2.32 R-CTO-5). **Approval is not one of them** (run C8, Andrew round 7, R7-1; read
at `3fe7f7b7`, whose `src/` is `45f3f996`'s): `approve` does not call `_refund`. It computes `burned = burnBps ×
totalSupply / 10,000` and `returned = deposit − burned`, credits the fee to the router (`routerFeesOwed += fee`),
then **transfers** `burned` to `0x000000000000000000000000000000000000dEaD` and **sends `returned` straight to the
applicant** (`IERC20(token).safeTransfer(applicant, returned)`), and emits `Approved(token, appId, applicant, burned,
returned, fee)` (`3fe7f7b7:contracts-portal9/src/ArgusV6TakeoverDesk.sol:194-218`, the transfers `:215-216`). The
deposit is in the launch token, so only the launch token moves; no USDC moves inside `approve` (`:28-32`). The other
outcomes (`reject`, `rejectAll`, `expire`, `cancelAll`: `:221-257`) go through `_refund` and push nothing:

| Outcome | The 250 USDC fee | The deposit |
|---|---|---|
| **Approved** by the team | **not refunded**: credited to the router (`routerFeesOwed`) | `burnBps` (500, 5% of the supply) burned, the rest **sent to the applicant in the approval transaction** (not credited; nothing to withdraw) |
| **Rejected** by the team (`reject`, `rejectAll`) | **not refunded**: credited to the router (`routerFeesOwed`, paid out by `withdrawRouterFees`); new in R3 (AF-102) | **refunded** |
| **Expired** (14 days, `lapse`; `expire`) | refunded | refunded |
| **Cancelled** (the registry's recovery, reassign or migrate, `cancelAll`) | refunded | refunded |

Refunds are never pushed: on a rejection, an expiry or a cancellation they are credited (`refundOf`, `RefundCredited`)
and the applicant withdraws them (`withdrawRefund`, or `withdrawRefundToken(asset)` one asset at a time; R-CTO-5;
`3fe7f7b7:contracts-portal9/src/ArgusV6TakeoverDesk.sol:262-274`, `:330-355`). **An approval is the exception**: the
rest of the deposit is pushed to the applicant in the approval itself (above). An expiry needs a transaction:
`expire(appId)` is permissionless once `now ≥ appliedAt + snap.lapse` (`:239-246`); until someone sends it the
application stays pending, uncredited. The fee that goes to the router is never shown as "kept by the team" or
"refundable"; it is the router's, like an approved application's.

**What the takeover page shows** (run C8; §7 X24): each application's own `snap.fee` and deposit
(`applicationOf(appId)`), never the desk's current fee in their place; after an **approval**, the `Approved` event's
`burned` (burned), `returned` (sent to the applicant) and `fee` (to the fee router), with no withdraw control for it;
after a **rejection**, an **expiry** or a **cancellation**, the credited amounts (`RefundCredited`) and the applicant's
balances (`refundOf(applicant, asset)` over `refundAssetsOf(applicant)`) with **Withdraw**; for a lapsed application
still pending, **Expire**.

**The copy is shown before the applicant pays**, next to the "Apply for takeover" action and again on the
application step at `cto.argus.world`, before the `applyForTakeover` transaction (and before any USDC or token
approval for it). Draft (OPEN: Potato; M if it counts as a disclosure): "Applying costs a {fee} USDC fee and a
deposit of {deposit} {symbol} (10% of the supply). If the team rejects your application, your deposit is refunded
but the {fee} USDC fee is not: it goes to the Argus fee router. If your application expires after 14 days or is
cancelled, the fee and the deposit are both refunded; these refunds are not sent automatically: withdraw them from
this page. If it is approved, the fee goes to the fee router, {burned} {symbol} (5% of the supply) are burned and the
rest of the deposit is sent back to you in the approval transaction." (run C8, R7-1: the approval's return is sent,
not withdrawn.) Any refund text after the fact states the same split: on a rejection, "Deposit refunded. The {fee}
USDC fee is not refunded (it went to the fee router)."; on an expiry or a cancellation, "Fee and deposit refunded.";
both followed by "Withdraw it from this page."; on an approval, "{returned} {symbol} sent to you; {burned} {symbol}
burned; the {fee} USDC fee went to the fee router.", from the `Approved` event; never "refunded in full" for a
rejection.

### 2.6 Add-on quotes (v4 tokens) (run C9; M, 2026-11-01/02)

Uniswap v4 tokens become Portal 9 quote assets through an **add-on the Safe enables after deploy day (after 12.11b)**,
with no change to the line: `contracts-portal9/src` is untouched, and the registry takes the add-on through its open
venue kinds (`setPriceReader`, `setPriceVenue`, `setPricePools`; `3fe7f7b7:contracts-portal9/src/ArgusV6QuoteRegistry.sol:301-307`,
`:313-326`, `:331-373`). **Two models** (`ADDON_CONTRACTS.md`, intro and §1):
- **M3, `V4_RECORDED_TWAP`:** a keeper-fed recorder, read as a mean over the route's window (at least 600 s) and
  accepted only inside a band the Safe sets. For real assets (tokenized stocks, WETH-like tokens on hookless v4 USDC
  pools); later, opt-in, for Argus tokens.
- **M1, `SAFE_SET_PRICE`:** a USD price the Safe sets, with an expiry. For Argus-launched tokens, Portal 7/8 tokens
  included, which are **M1-only** (M, 2026-11-01; `ADDON_CONTRACTS.md` §1 item 1).

A quote can stop pricing (stale feed, out of band, expired), which refuses new launches on it (`PriceUnavailable`)
while existing launches keep trading. **The add-on is not audited and nothing is deployed** (`ADDON_CONTRACTS.md`,
intro). The site must work before it is enabled, after, and with it enabled for no quote at all.

**Sources** (read only, with `git show`; no RPC). `[ADDON]` is branch `portal9/v4-quote-addon` at **`da459cd1`**:
`[ADDON] src/<file>:<line>` means `da459cd1:contracts-portal9-addon/src/<file>:<line>`, and `ADDON_CONTRACTS.md` and
`V4_QUOTE_READER_DESIGN.md` are under `docs/portal9/addon/` there. `[KEEPER]` is `portal9/audit-final-1-keeper` at
**`ca2af9d2`**: `keeper/HANDOFF.md`, "Run B18". A bare `src/` here means `3fe7f7b7:contracts-portal9/src/`, the line.
`[SITE]` is as in §0.

#### 2.6.1 The quote list and each quote's price source

**The list still comes from the QuoteRegistry, and the registry has no list view.** It has no enumerator
(`src/ArgusV6QuoteRegistry.sol:113-184`), so the set of quotes is the index's: `QuoteAdmitted`, `QuoteRevokedSet` and
`PricePoolsSet`, which PR #144's catalogue already holds (`[SITE] ark-web/lib/portal9EventCatalog.ts:78-82`; §3.5). Each
row is then confirmed live: `admitted(quote)`, `revoked(quote)`, `kind(quote)`, `isUsd(quote)`, and shown only if
admitted. A revoked quote is disabled with the §2.6.2 copy. **An add-on quote needs no new list logic**: `admitQuote`
and `setPricePools` are the same two calls and events (`ADDON_CONTRACTS.md` §5).

**The price source: `pricePools(quote)`.** It returns `(PricePool[] pools, uint16 maxDeviationBps)`
(`src/ArgusV6QuoteRegistry.sol:159-161`), each entry `(address reader, bool currentPriceOnly, bytes32 kind, address pool,
bytes32 poolId, bool quoteIsToken0, uint8 usdDecimals, uint32 twapWindow, uint128 minLiquidity)`
(`src/types/ArgusV6Types.sol:169-179`). **`kind` picks the row's text**, entry by entry, because a route can hold up to
three pools of mixed kinds (`:338`, `:349`; a mixed route shows each pool and says how they combine, `:424-452`). The
entry's `pool` is the venue: the recorder or the feed. It is never the PoolManager and never the asset for these kinds
([ADDON] `src/ArgusV6V4RecordedTwapReader.sol:71`, `src/ArgusV6SafePriceReader.sol:65`).

| `kind` (bytes32 ASCII, left-aligned) | Value | The row shows (draft) | Reads |
|---|---|---|---|
| `V4_RECORDED_TWAP` | `0x56345f5245434f524445445f5457415000000000000000000000000000000000` | **"Recorded Uniswap v4 price, {window} average"**, with `{window}` from the entry's `twapWindow`: "10-minute" at 600. The window is the entry's, never a constant: the reader takes any value of at least 600 ([ADDON] `src/ArgusV6V4RecordedTwapReader.sol:38`, `:60`, `:75`). **"Allowed range ${bandLo}–${bandHi}"**. **"Last sample {age} ago"** | below |
| `SAFE_SET_PRICE` | `0x534146455f5345545f5052494345000000000000000000000000000000000000` | **"Price set by the Argus Safe: ${price}, valid until {expiry}"**, the expiry as a local date and time and its UTC form; a price is valid through its expiry second ([ADDON] `src/ArgusV6SafePriceFeed.sol:19`, `src/ArgusV6SafePriceReader.sol:73`) | below |
| `UNI_V3_TWAP`, `AERO_LITE_TWAP` | `0x554e495f56335f54574150000000000000000000000000000000000000000000`, `0x4145524f5f4c4954455f54574150000000000000000000000000000000000000` | As today: the venue and the window | `pool`, `twapWindow` |
| `UNI_V4_SPOT` | `0x554e495f56345f53504f54000000000000000000000000000000000000000000` | As today: a current-price cross-check, never primary and never alone (`src/ArgusV6QuoteRegistry.sol:356`, `:440`) | `pool`, `poolId` |
| any other | | "Unrecognised price source": shown, and the quote disabled for new launches. A kind is open to the Safe (`:313-326`), so the site names only those it knows | none |

**M3: the reads, for each entry of kind `V4_RECORDED_TWAP`** (`[ADDON] src/ArgusV6V4PriceRecorder.sol`):
1. `recorder.assetOfPool(entry.poolId)` must equal the quote (`:148`). Otherwise the row reads "Unrecognised price
   source".
2. `recorder.feed(quote)` (`:341-343`) returns the struct `(bytes32 poolId, uint32 minSpacing, uint32 maxAge, uint32
   minSamples, uint16 index, uint16 card, int24 lastTick, bool nativeCounter, uint128 minLiquidity, uint128 bandLo,
   uint128 bandHi)` (`:125-137`). The band is USD 1e18 per whole token, inclusive (`:135`, reader `:91`). `poolId` must
   equal the entry's. `bandHi == 0` means no band, and a band can be moved but never cleared (`:280-287`).
3. `recorder.observation(quote, feed.index)` (`:350-352`) returns `(uint32 ts, int56 tickCum, uint32 n, uint128 liq,
   uint256 secPerLiqCum)` (`:117-123`). **The last sample's age = the latest block's timestamp − `ts`**, shown against
   `maxAge`.

**M1: the read, for each entry of kind `SAFE_SET_PRICE`.** `feed.priceOf(quote)` returns `(uint192 price, uint64 expiry)`,
USD 1e18 per whole token (`[ADDON] src/ArgusV6SafePriceFeed.sol:17-20`, `:26`). `address(uint160(uint256(entry.poolId)))`
must equal the quote: M1's pool id carries the asset (`[ADDON] src/ArgusV6SafePriceReader.sol:65`, `:70`;
`ADDON_CONTRACTS.md` §1 item 2). Otherwise "Unrecognised price source". `price == 0` means never set, or cleared.

**The price shown** is `priceUsd(quote)` = `(price1e18, updatedAt, ok)` (`src/ArgusV6QuoteRegistry.sol:387-397`) at one
pinned block with the reads above. Label it as what it is: for M3 "10-minute average", never "current price"; it can
differ from the pool's spot, and the reader never looks at the live pool ([ADDON]
`src/ArgusV6V4RecordedTwapReader.sol:26-27`).

**Every call and event this section adds.** All computed from the ABIs of the two builds, not typed by hand:
[`recompute-selectors-c9.py`](recompute-selectors-c9.py) (§2.6.7). The registry's, the Portal's, the Zap's and the
basket's rows are the line's and unchanged; they are listed because the add-on's views cannot be used without them. The
recorder's and the feed's `usdc()` and `safe()`, and the two readers' `read`, `venueKind()` and `currentPriceOnly()`,
have the same selector on each contract: the address decides which is called. Solidity names: `read` takes the tuple
`PriceRead` (`src/types/ArgusV6Types.sol:182-190`); `keyOf` returns a `PoolKey`; `launches` returns `LaunchRecord`
(`:136-146`).

| Contract | Kind | Signature | Selector / topic0 | Returns | Why the site needs it |
|---|---|---|---|---|---|
| `ArgusV6QuoteRegistry` | function | `admitted(address)` | `0x0020d939` | `(bool)` | the quote list |
| `ArgusV6QuoteRegistry` | function | `revoked(address)` | `0xfa01dc06` | `(bool)` | the quote list |
| `ArgusV6QuoteRegistry` | function | `kind(address)` | `0x291c9c1b` | `(uint8)` | TOKEN or BASKET |
| `ArgusV6QuoteRegistry` | function | `isUsd(address)` | `0x699bd26e` | `(bool)` | a USD quote has no pools |
| `ArgusV6QuoteRegistry` | function | `decimals(address)` | `0xd449a832` | `(uint8)` | PriceRead.quoteDecimals |
| `ArgusV6QuoteRegistry` | function | `pricePools(address)` | `0xa563cf15` | `((address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16)` | the price source |
| `ArgusV6QuoteRegistry` | function | `priceUsd(address)` | `0xb5184459` | `(uint256,uint256,bool)` | pricing or not |
| `ArgusV6QuoteRegistry` | function | `priceSourceHash(address)` | `0x73593e20` | `(bytes32)` | the launch preview |
| `ArgusV6QuoteRegistry` | function | `priceVenues(address)` | `0xc595eb7e` | `(bool,bytes32)` | the address check |
| `ArgusV6QuoteRegistry` | function | `priceReader(bytes32)` | `0xe9c860e3` | `(address)` | the address check |
| `ArgusV6QuoteRegistry` | function | `isPriceReader(address)` | `0x2089432d` | `(bool)` | a replaced reader |
| `ArgusV6QuoteRegistry` | function | `basketParts(address)` | `0xe9001be4` | `(address[],uint256[])` | a basket, by constituent |
| `ArgusV6QuoteRegistry` | event | `QuoteAdmitted(address,uint8,bool,uint8,bytes32,uint256,uint8)` | `0x76d1028eb3a32f9babff269f544a544569eacfaa3174d0d7d321d14beb8982f5` |  | the quote list |
| `ArgusV6QuoteRegistry` | event | `QuoteRevokedSet(address,bool,bool)` | `0x821c3990768f75196fde9ec040392b79909f3f722d3bcae4f836eda1b0095465` |  | the quote list |
| `ArgusV6QuoteRegistry` | event | `PricePoolsSet(address,(address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16,bytes32,(address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16,bytes32)` | `0x6c093067471a1699bb58c6414fe20817489bd3331707e4ac93796bfbab79fe01` |  | a re-point: old and new hash |
| `ArgusV6QuoteRegistry` | event | `PriceReaderSet(bytes32,address,address,bool)` | `0xc5acc20adad5331342e923b0472695208cd2e50558a89f628ae92542f51d9c58` |  | the add-on enabled |
| `ArgusV6QuoteRegistry` | event | `PriceVenueSet(address,bool,bytes32,bool,bytes32)` | `0x1b018a86596f2f3299490de0385759d25c6cf116df8d1dbe3ad1287dbb1eb347` |  | the add-on enabled |
| `ArgusV6Portal` | function | `previewTerms(address,uint16,uint16,uint16[4])` | `0x78a639da` | `(bytes32,uint256,uint16,uint256,uint256)` | the price used, the terms hash |
| `ArgusV6Portal` | function | `quoteRegistry()` | `0xa0e5a3e2` | `(address)` | the registry |
| `ArgusV6Portal` | function | `launches(address)` | `0x1f2d8550` | `((address,address,address,address,bytes32,uint256,int24,int24,bool))` | a Portal 9 quote: its hook and pool |
| `ArgusV6Portal` | function | `isPortal9Launch(address)` | `0x63f2e218` | `(bool)` | an Argus token |
| `ArgusV6Portal` | error | `PriceUnavailable()` | `0xcb08be81` |  | launch refused |
| `ArgusV6Portal` | error | `TermsChanged(bytes32,bytes32)` | `0xedc2f1c3` |  | preview out of date |
| `ArgusV6Portal` | error | `QuoteNotAdmitted()` | `0x7c009c7f` |  | launch refused |
| `ArgusV6Portal` | error | `QuoteRevoked()` | `0x9cdfb6fa` |  | launch refused |
| `ArgusV6Portal` | error | `SeedTooExpensive()` | `0x61f517dd` |  | seed above the bound |
| `ArgusV6Zap` | function | `isWhitelisted(address)` | `0x3af32abf` | `(bool)` | a Zap leg |
| `ArgusV6Basket` | function | `mint(uint256,address)` | `0x94bf804d` |  | mint |
| `ArgusV6Basket` | function | `redeem(uint256,address)` | `0x7bde82f2` |  | redeem |
| `ArgusV6Basket` | function | `amountsFor(uint256,bool)` | `0xf8e7032f` | `(uint256[])` | what mint pulls, what redeem pays |
| `ArgusV6Basket` | function | `constituents()` | `0x6ebad4eb` | `(address[])` | the composition |
| `ArgusV6Basket` | function | `unitAmounts()` | `0x43f3b30e` | `(uint256[])` | the composition |
| `ArgusV6Basket` | error | `Undercollateralised(address)` | `0x46ca440f` |  | a mint refused |
| `ArgusV6V4PriceRecorder` | function | `feed(address)` | `0xc6a5877a` | `((bytes32,uint32,uint32,uint32,uint16,uint16,int24,bool,uint128,uint128,uint128))` | band, maxAge, index, nativeCounter |
| `ArgusV6V4PriceRecorder` | function | `observation(address,uint256)` | `0xc9d163d1` | `((uint32,int56,uint32,uint128,uint256))` | the last sample: ts, liq |
| `ArgusV6V4PriceRecorder` | function | `keyOf(address)` | `0xfa073d76` | `((address,address,uint24,int24,address))` | the pool key: the route |
| `ArgusV6V4PriceRecorder` | function | `assetOfPool(bytes32)` | `0xec0ef0d6` | `(address)` | pool id to asset |
| `ArgusV6V4PriceRecorder` | function | `consult(address,uint32)` | `0x82413489` | `(int24,uint128,uint128,uint128,uint128,bool)` | tooling; the reader calls it |
| `ArgusV6V4PriceRecorder` | function | `isKeeper(address)` | `0x6ba42aaa` | `(bool)` | operators |
| `ArgusV6V4PriceRecorder` | function | `portal()` | `0x6425666b` | `(address)` | the address check |
| `ArgusV6V4PriceRecorder` | function | `poolManager()` | `0xdc4c90d3` | `(address)` | the address check |
| `ArgusV6V4PriceRecorder` | function | `usdc()` | `0x3e413bee` | `(address)` | the address check |
| `ArgusV6V4PriceRecorder` | function | `safe()` | `0x186f0354` | `(address)` | the address check |
| `ArgusV6V4PriceRecorder` | error | `UnknownFeed(address)` | `0x8baa010d` |  | no feed |
| `ArgusV6V4PriceRecorder` | error | `WindowTooThin(uint32,uint32,uint32)` | `0xa3764032` |  | bad feed setting |
| `ArgusV6V4PriceRecorder` | error | `ShortHistory(uint32,uint32)` | `0x937acaa4` |  | history short |
| `ArgusV6V4PriceRecorder` | error | `Stale(uint32,uint32)` | `0x2147b2c0` |  | feed stale |
| `ArgusV6V4PriceRecorder` | error | `TooFewSamples(uint32,uint32)` | `0xc70dfb52` |  | too few samples |
| `ArgusV6V4PriceRecorder` | error | `LiquidityBelowFloor(uint128,uint128)` | `0xea3eda6f` |  | latest liquidity |
| `ArgusV6V4PriceRecorder` | error | `WindowLiquidityBelowFloor(uint128,uint128)` | `0x2a19bc36` |  | window liquidity |
| `ArgusV6V4PriceRecorder` | event | `FeedAdded(address,bytes32,address,bool,uint32,uint32,uint32,uint128)` | `0x63a0a25c2557a561c1d4266910d3aaf3967f0149f0cc0798b919ac1475022414` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `FeedParamsSet(address,uint32,uint32,uint32,uint128,uint32,uint32,uint32,uint128)` | `0xfa3c9fb25607cfb17ac95fce9ad5125dc62e97baa2bc40e84f44461742a48758` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `BandSet(address,uint128,uint128,uint128,uint128)` | `0x0a2e0f082b1f193cece76295a82afbb879b079d1b76278b7cb282a399f3d061b` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `FeedRemoved(address,bytes32)` | `0x45490635347820e9bd52ff88a1bf09bbd1de935a92a5ad2d4e0e6dd5ea08f462` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `KeeperSet(address,bool,bool)` | `0x4bb3e32aefe09c19a17e2a9d26f93de8837147f56f66b3d171d77b8a48eaa932` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `NamedHookSet(address,bool,bool)` | `0x05532f3f5ce58258c508eb38dee427f19209648e3ad749381023bfbe41ccc74b` |  | indexed |
| `ArgusV6V4PriceRecorder` | event | `Sampled(address,int24,uint128,uint32)` | `0x2d18b15a2fd98aafa51fc9a8f436413a866e388b5caceebffb22e6e4ae3cd6ec` |  | NOT indexed |
| `ArgusV6V4RecordedTwapReader` | function | `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | `0x53fb0120` | `(uint256)` | the refusal |
| `ArgusV6V4RecordedTwapReader` | function | `venueKind()` | `0x5f78d30b` | `(bytes32)` | the address check |
| `ArgusV6V4RecordedTwapReader` | function | `currentPriceOnly()` | `0x9ff8fbc7` | `(bool)` | the address check |
| `ArgusV6V4RecordedTwapReader` | error | `BandNotSet()` | `0x3d83cef9` |  | no band |
| `ArgusV6V4RecordedTwapReader` | error | `OutsideBand(uint256,uint128,uint128)` | `0x43d507d1` |  | outside the band |
| `ArgusV6V4RecordedTwapReader` | error | `LiquidityTooLow(uint256,uint256)` | `0x005f990f` |  | route floor |
| `ArgusV6V4RecordedTwapReader` | error | `NoPrice()` | `0xc149905d` |  | no price |
| `ArgusV6V4RecordedTwapReader` | error | `BadWindow()` | `0x5419376a` |  | bad window |
| `ArgusV6V4RecordedTwapReader` | error | `PoolNotConfirmed()` | `0x4fb2a7b2` |  | no pool |
| `ArgusV6SafePriceFeed` | function | `priceOf(address)` | `0xb95ed06f` | `(uint192,uint64)` | value and expiry |
| `ArgusV6SafePriceFeed` | function | `usdc()` | `0x3e413bee` | `(address)` | the address check |
| `ArgusV6SafePriceFeed` | function | `safe()` | `0x186f0354` | `(address)` | the address check |
| `ArgusV6SafePriceFeed` | function | `maxExpirySpan()` | `0x89070246` | `(uint256)` | operators |
| `ArgusV6SafePriceFeed` | event | `PriceSet(address,uint256,uint64,uint256,uint64,bool)` | `0xc936fd81c3fe61777d2826551a8ddee8ff651f7bbf7f58280e7187697afa1e56` |  | indexed |
| `ArgusV6SafePriceFeed` | event | `PriceCleared(address,uint256,uint64)` | `0x156db62f484959c86ecd34b60a8565cfed07a730587f52b9330dd6f7fcd0769f` |  | indexed |
| `ArgusV6SafePriceReader` | function | `read((address,bytes32,bool,uint8,uint8,uint32,uint128))` | `0x53fb0120` | `(uint256)` | the refusal |
| `ArgusV6SafePriceReader` | function | `venueKind()` | `0x5f78d30b` | `(bytes32)` | the address check |
| `ArgusV6SafePriceReader` | function | `currentPriceOnly()` | `0x9ff8fbc7` | `(bool)` | the address check |
| `ArgusV6SafePriceReader` | error | `Expired(uint64)` | `0x95693653` |  | expired |
| `Universal Router` | function | `execute(bytes,bytes[],uint256)` | `0x3593564c` |  | the send, and the quote under an impossible floor |
| `Universal Router` | error | `V4TooLittleReceived(uint256,uint256)` | `0x8b063d73` |  | the quote and the floor |

The hook's `portal()` read (§2.6.5, Portal 7/8 pools) is the same `portal()` selector as the recorder's.

#### 2.6.2 "Price unavailable"

**`priceUsd` says whether, never why.** A failed read is left out and the answer is `(0, 0, false)` with no reason
(`src/ArgusV6QuoteRegistry.sol:396`, `:433`, `:549`). So the reason comes from **calling the reader directly**, at the
same pinned block:

1. Pin a block. `priceUsd(quote)`. `ok` true: the quote is enabled.
2. `ok` false: `revoked(quote)` true gives that row of the table. Otherwise, for a TOKEN quote, `pricePools(quote)`; none
   gives "no route yet". For each entry, `eth_call` **`entry.reader.read(PriceRead{pool: entry.pool, poolId:
   entry.poolId, quoteIsToken0: entry.quoteIsToken0, quoteDecimals: decimals(quote), usdDecimals: entry.usdDecimals,
   twapWindow: entry.twapWindow, minLiquidity: entry.minLiquidity})`**, the same struct the registry builds
   (`:523-536`). Use the entry's `reader`, which is the snapshot that prices this route, never `priceReader(kind)`
   (`src/types/ArgusV6Types.sol:165-168`). The recorder's errors reach the caller unchanged through the reader
   ([ADDON] `src/ArgusV6V4RecordedTwapReader.sol:79-80`), so the decoder merges the recorder's ABI and the reader's.
3. A **basket**: `basketParts(basket)`, and steps 1 and 2 for each constituent that is not USD. Name the constituent:
   one failure fails the basket (`:406-411`).
4. Every read passed, yet `ok` was false: the registry's own rule refused, usually two pools that disagree (`:444`).
5. **A decoded refusal only.** Reading the revert needs the transport to keep `data` (§7 X20): this is one more path
   that fails without that fix. An RPC failure (429, timeout, a node error) is no refusal, as in the keeper
   (`[KEEPER] keeper/HANDOFF.md`, the `p9:addon-unreadable` row): show "could not check; try again" and leave the quote
   as last known, never "price unavailable". Revert data the ABIs do not explain reads "unknown reason", never a guess.

**In the launch form** the quote is shown, disabled, with the reason. The form re-reads on selection and before any
signature (§2.6.4); while a quote is listed, no faster than the feed's own cadence (`minSpacing`, 30 s proposed;
`ADDON_CONTRACTS.md` §3): a proposal, each reader call counts against the relay's limit (§7 X21). A quote that stops
pricing between the preview and the send refuses `PriceUnavailable` in the simulation (§3.1 item 5), with the same
decode. The Portal reads it at `src/ArgusV6Portal.sol:278-279`.

**Draft copy** (draft; OPEN: Potato, M where it is a disclosure, §6.2 O20). Each row is followed by the sentence **"New
launches on {Q} are paused. Existing launches on {Q} keep trading."**, except the last four rows, where it does not
apply as written.

| Decoded (selectors: §2.6.1) | Source | When | Draft |
|---|---|---|---|
| `Stale(age, maxAge)` | recorder `:411-412` | latest sample older than `maxAge` (150 s proposed) | "{Q}'s price feed last updated {age} ago, and the limit is {maxAge}." |
| `TooFewSamples(samples, required)` | recorder `:413-414` | too few samples in the window | "{Q}'s price feed has only {samples} of the {required} samples it needs in the last {window}." |
| `ShortHistory(oldest, target)` | recorder `:484` | the ring does not reach back over the window | "{Q}'s price feed does not yet cover the last {window}." |
| `LiquidityBelowFloor(liquidity, floor)` | recorder `:416` | latest sampled liquidity under the feed's floor; refuses at once | "{Q}'s pool has too little liquidity for its price to be used." |
| `WindowLiquidityBelowFloor(mean, floor)` | recorder `:421` | the window's harmonic mean under the floor. **Recovery lags on purpose:** nearly a whole window (`ADDON_CONTRACTS.md` §1 item 4) | "{Q}'s pool has been too thin over the last {window} for its price to be used. This can last up to {window} after liquidity returns." |
| `LiquidityTooLow(liquidity, minLiquidity)` | reader `:82-83` | the latest or the mean under the **route's** floor | As `LiquidityBelowFloor` |
| `OutsideBand(price, lo, hi)` | reader `:91` | the mean outside the Safe's band, edges inclusive. It carries the price | "{Q}'s recorded price, ${price}, is outside its allowed range, ${lo}–${hi}. It resumes when the price returns to the range or the Argus Safe moves the range." |
| `BandNotSet()` | reader `:81` | the feed has no band | "{Q}'s allowed price range has not been set." |
| `Expired(expiry)` | Safe reader `:73` | M1, past its expiry | "The price the Argus Safe set for {Q} expired on {expiry}. It resumes when the Safe sets a new one." |
| `NoPrice()`, M1 | Safe reader `:71` | never set, or cleared. **The index tells them apart:** a `PriceCleared` as the last feed event for the asset (§2.6.8) | Cleared: "The Argus Safe has withdrawn its price for {Q}." Otherwise: "The Argus Safe has not set a price for {Q}." |
| `NoPrice()`, M3 | reader `:90` | the mean computes to no price | "{Q}'s recorded price could not be computed." |
| `WindowTooThin(window, minSamples, minSpacing)`, `BadWindow()`, `PoolNotConfirmed()`, `UnknownFeed(asset)` | recorder `:382`, `:434`; readers `:75`, `:78`, `:69` | a feed or route out of step. Keeper alert `p9:addon-unreadable` (critical) | "{Q}'s price source is not set up correctly." |
| Every read passed; `ok` false | registry `:444` | two sources disagree beyond `maxDeviationBps` | "{Q}'s price sources disagree by more than the allowed {maxDeviationBps / 100}%." |
| No pools | registry `:425-440`; `ADDON_CONTRACTS.md` §5 (`admitQuote` before `setPricePools`) | admitted, with no route yet | "{Q} has no price source yet." |
| `revoked(quote)` | registry `:283-288`, Portal `:271` | the Safe stopped new launches on it | "Argus has stopped new launches on {Q}. Existing launches keep trading." |
| A basket | registry `:406-411` | a constituent failed, or is revoked | "This basket is paused because {constituent}: {that constituent's reason}" |

A quote's existing kinds can also refuse with the reader's `LiquidityTooLow` or `CardinalityTooLow`; decode them the same
way (`src/interfaces/IArgusV6PriceReader.sol:18`, `:20`). "Window" in the copy is the entry's `twapWindow`, "10 minutes" at 600.

**Existing launches keep their trade panel: never gate it on `priceUsd`.** Verified:
- a swap never needs the quote's price. The hook's bond read is a bounded call, and "a revert, bad data, `ok = false`, a
  zero price or too little gas all read as 'no price' and never revert the swap" (`src/ArgusV6TaxHook.sol:420-441`), and
  the registry's bond path writes nothing on a failed read (`src/ArgusV6QuoteRegistry.sol:498-510`);
- PR #144's market load reads no price, only `kind` and `isUsd` (`[SITE] ark-web/lib/portal9Trade.ts:153-159`). Keep that;
- so on the token page: quote-unit figures stay, the USD figures read **"USD price unavailable"** (no last-known price
  presented as current), and the badge stays what the hook's `bonded` says (§1.7).

**A stored bond price can outlive the pause.** The hook accepts a shared price up to 119 or 1,199 blocks old without
calling the reader (`src/ArgusV6TaxHook.sol:90-91`, `:399`, `:411`; `src/ArgusV6QuoteRegistry.sol:464-468`). So after a
feed stops, or after `clearPrice`, a launch can still latch `bonded` at the last successful price for up to 119 blocks
(about 1 minute; the latch, `:399`), and its bond level can keep using that price for up to 1,199 blocks (about 10
minutes; `:411`). **Corrected in round 8 (W3, C3):** this paragraph said "latch for up to about 10 minutes";
`ADDON_CONTRACTS.md` §2.3 still does. A `setPricePools` clears the stored price at once
(`src/ArgusV6QuoteRegistry.sol:371`); `clearPrice` and a band move do not, so the Safe purges a wrong price by
procedure (runbook §6.8 H, round 8 C3): to correct it, `setPrice(corrected)` and `refreshBondPrice(Q)` in one batch; to
stop it, `setPricePools(Q, same spec)` then `clearPrice` in one batch. So never write "bonding is paused" as a
certainty: §2.6.3 W3's wording allows for it.

#### 2.6.3 Warnings (**draft; each needs M's sign-off as a disclosure**, §6.2 O20)

These state risks to creators and traders, so none is final until M signs it, and none is M's words yet. Whether a
creator must tick an acknowledgement before signing, as the "fixed forever" warning does (§2.1), is M's call too.

**Who gets which.** "An Argus token" is a Portal 9 launch (`Portal.isPortal9Launch(quote)`) or a Portal 7/8 token (the configured route's hook family, §2.6.5). "Own pool" is M3 with
`keyOf(quote).hooks` non-zero, or an Argus token. Show them in the quote list's detail, in the launch preview (§2.6.4)
and on the page of every launch on that quote.

| # | When | Draft | Facts it rests on |
|---|---|---|---|
| W1 | Any M1 quote | "{Q}'s USD price on Argus is set by the Argus Safe, not by a market. It is ${price}, valid until {expiry}. The Safe can change or withdraw it at any time. A single change of more than 50% from the last price set, even after the price was withdrawn, needs an explicit override flag. Without the flag the price can change at most once per block; changes in later blocks can add up to more. Every change is recorded on chain." | [ADDON] `src/ArgusV6SafePriceFeed.sol:7-9`, `:15`, `:55-58`, `:65-69`. **Round 8 (C2, W1):** the old text ("a change of more than 50% needs an explicit override") was false, because `clearPrice` deleted the baseline (`:148-150`, `:158-162`). This text is true once C2's fix (branch `fix/r8-addon`: `clearPrice` keeps the baseline) is merged. **If C2 is not merged, use round 8's W1:** "A single change of more than 50% from the last price set needs an explicit override flag. Clearing the price first, or making several smaller changes, avoids the flag. Every change is recorded on chain." (`audit/round8/FIXES_DOCS.md`) |
| W1a | M1 on an Argus token (added to W1) | "{Q} is an Argus-launched token. Its own pool is not read for this price, so the two can differ." | `ADDON_CONTRACTS.md` §1 item 1; keeper's divergence warning, `p9:addon-m1-divergence` |
| W2 | M3, own pool | "{Q}'s USD price comes from {Q}'s own Uniswap pool: a {window} average, used only inside a range the Argus Safe sets (${lo}–${hi}). No other market keeps this pool in line, so trading can move the price cheaply, and it can sit at either edge of the range. Buying a launch on {Q} with USDC also buys {Q}, which can raise this price. The Safe can move this range at any time." | design §5.2, §6.1, §8; `ADDON_CONTRACTS.md` §1 item 3 (a price should be expected at the band's edge). **Round 8 (W2):** the band, the feed's settings and the M1 price are outside `priceSourceHash`, so the Safe can move the range with no `TermsChanged` |
| W2a | M3, hookless (not in the brief; proposed) | "{Q}'s USD price is a {window} average of a Uniswap pool, used only inside a range the Argus Safe sets (${lo}–${hi}). A thin pool can be moved by trading, within that range. The Safe can move this range at any time." | design §8. Round 8's W2 sentence, added here too: W2a's range is the same Safe-set band, outside `priceSourceHash` |
| W3 | Any add-on quote | "This quote can pause: if its price feed stops, its price leaves the allowed range, its set price expires, the Safe withdraws it or changes the feed's settings or range, or its pool's liquidity falls below the floor (this can last about one window after liquidity returns). While it is paused no new launch can use it. Launches already on {Q} keep trading, and their USD figures wait until it returns. For up to about 1 minute after the last successful price read, a launch can still be marked bonded at that price; its bond level can keep using it for up to about 10 minutes." | §2.6.2; `src/ArgusV6TaxHook.sol:399` (the latch, 119 blocks), `:90-91`, `:411` (the bond level, 1,199 blocks). **Round 8 (W3):** the old last sentence ("a price up to about 10 minutes old") overstated the latch; the liquidity floor and the Safe's settings were missing as pause causes |
| W4 | Launch preview, any add-on quote | "This price sets your launch's seed, its starting price and its first bond level. The starting price is fixed for good when the launch is made; if this price is wrong at that moment, your launch starts at the wrong price." | `src/ArgusV6Portal.sol:283` (seed), `:476-482` (`anchorTicks` from `t.price`, then the pool's `initialize`), `:250` (`bindBond`); the bond level is re-read later (`src/ArgusV6TaxHook.sol:410-418`) |

**W4 goes further than the design's summary, which M should see.** The design says "no funds move on a quote price"
(`V4_QUOTE_READER_DESIGN.md` §8). That holds for existing launches. For a **new** launch the price at launch fixes the seed
and the pool's start tick, so a wrong M1 or M3 price is a wrong starting market cap for good, bounded for M3 by the band.
W1, W2 and W3 alone do not say so.

#### 2.6.4 The launch preview: the price used and `priceSourceHash`

**What it shows**, all at one pinned block (additions to the decoded preview, §2.1, §3.1):

| Row | Read | Note |
|---|---|---|
| **Price used** | `previewTerms(quote, buyTaxBps, sellTaxBps, alloc)` → `(hash, seedAmountNow, treasuryBps, launchFee, priceUsed)`, the last value, USD 1e18 per whole quote (`src/ArgusV6Portal.sol:309-316`) | With the source row of §2.6.1 and, for M1, the expiry; for M3, the band and "{window} average, not the current price" |
| **Seed** | `seedAmountNow` (`:283`) | As §3.1; the creator must hold it, and the opening buy, **in {Q}**. The opening buy has no USDC route: it pulls the quote from the caller (§2.1 item 3, `:201`). The quote simulation of §2.1 item 3 is unchanged by the add-on |
| **Price source hash** | `priceSourceHash(quote)` (`src/ArgusV6QuoteRegistry.sol:135-145`) | In full, copyable. A basket's is live: its composition and each constituent's hash, so a re-point of **any constituent** changes it (`:137-144`) |
| **Terms hash** | `hash`, which is signed as `p.expectedTermsHash` | Already shown (`[SITE] ark-web/app/create/portal9/Portal9LaunchForm.tsx:475`) |
| W1…W4 | §2.6.3 | Before the signature |

**Why a re-point refuses.** The terms hash covers `priceSourceHash(quote)` (`src/ArgusV6Portal.sol:288-305`, `:295`), which
is the keccak of the route's entries and band (`src/ArgusV6QuoteRegistry.sol:362`), and the Portal compares it with the
signed value (`:235`, `TermsChanged(expected, actual)`). So when the Safe re-points a quote's route with `setPricePools`,
M1 to M3 and back included (`ADDON_CONTRACTS.md` §5, "To move a quote"), every preview and every signature made against
the old hash refuses. Nothing moves: the check runs before any deploy or pull (`:233-238`, §3.1 item 5 catches it in the
simulation).

**What does not change the hash, so a signed launch survives it:** M1's `setPrice` ("does not touch the registry",
[ADDON] `src/ArgusV6SafePriceReader.sol:34`), M3's `setBand` and `setFeedParams`, and every new sample. Those move the
price, and so the seed, without touching the hash, so they are caught by the seed bound instead. A `setPrice` can move
the price by up to 50% in one step, far past the 2% of `maxSeedQuote` (§3.1 item 3).

**Telling them apart.** On `TermsChanged`, read `priceSourceHash(quote)` again and compare it with the one the preview
stored; `PricePoolsSet` in the index gives the old and new hash and the block.

| Refusal | Draft copy (draft; OPEN: Potato) |
|---|---|
| `TermsChanged`, `priceSourceHash` differs | "The Argus Safe changed {Q}'s price source after this preview, so this launch would be refused. Nothing has been spent. Review the new price source and sign again." Then re-preview: the new source, price, seed and terms hash, and every §2.6.3 warning for the new kind (a move from M1 to M3 changes which apply) |
| `TermsChanged`, `priceSourceHash` the same | "The launch terms changed after this preview (the launch fee, the treasury share or the minimum crank), so this launch would be refused. Nothing has been spent. Review the new terms and sign again." The other terms-hash fields that can change (`src/ArgusV6Portal.sol:291-296`) |
| `SeedTooExpensive()` | "{Q}'s price moved after this preview, so the seed is now above the maximum you signed. Nothing has been spent. Review the new seed and sign again." (`:404`) |
| `PriceUnavailable()` | §2.6.2's copy for the decoded reason, and: "Nothing has been spent." |
| M1, the expiry before the launch's deadline (a warning, not a refusal) | "The price the Argus Safe set for {Q} expires before this launch's deadline. If it is not renewed, the launch will be refused after {expiry}." Compare `priceOf(quote).expiry` with `p.deadline` |

The form holds no signature across a change: on any of these it discards the unsent permit and starts the preview again
(§3.1). A permit signed elsewhere with the old hash is refused the same way by the simulation before sending (§3.1 item 5).

#### 2.6.5 Trading a launch whose quote is a v4 token

**What the site sends is new to PR #144**, which sends one exact-in hop in the launch's quote (`[SITE]
ark-web/lib/portal9Trade.ts:17-21`, `:310-322`; `lib/swap.ts:576-578`). It stays: **a holder of Q trades Q ↔ L on one
hop, exactly as today**. The add-on's addition is the USDC buyer and seller of launch **L** on quote **Q**:

- **Buy:** USDC → Q → L. **Sell:** L → Q → USDC. Two hops, L's Portal 9 pool last on a buy and first on a sell: within
  the route rule (§1.7), and the site routes it itself (AF-37, never an aggregator).
- **What it never does:** a third hop; so a Q with no direct USDC pool has no USDC route (below).

**Which pool is Q's leg.** The route needs Q's full `PoolKey`, and the source depends on the model:

| Q is | Source of the key | Checks, all before quoting |
|---|---|---|
| Priced by M3 | `recorder.keyOf(Q)` ([ADDON] `src/ArgusV6V4PriceRecorder.sol:345-347`). The recorder holds it because the registry cannot ([ADDON] `src/ArgusV6V4RecordedTwapReader.sol:17-19`) | The key's id (`keccak256(abi.encode(key))`) equals `feed(Q).poolId` and the entry's `poolId`. The recorder's hook rule already held at `addFeed` (`:241-243`) |
| A Portal 9 launch, M1 | `Portal.launches(Q)`: `hook`, `quote`, `poolId`, `tokenIsToken0` (`src/types/ArgusV6Types.sol:136-146`), and the key as `[SITE] ark-web/lib/portal9Trade.ts:108-113` builds it (dynamic fee, spacing 200) | `launches(Q).quote` is the USDC token, and the built key's id equals `poolId`. Otherwise no route: a Portal 9 Q on EURC or a basket has no USDC pool, and USDC → EURC → Q → L is three hops |
| A Portal 7/8 token, M1 (M1-only) | **A config file**: the chain holds no key for it. M1's feed has no pool, and the keeper's `m1Pools` is by hand for the same reason (`[KEEPER] keeper/HANDOFF.md:1539`, found item 11). Proposed `PORTAL9_ADDON_ROUTES_FILE`, server-only: asset → PoolKey, in the keeper's shape (`:1425`); OPEN: Potato, §6.2 O21 | One currency is Q and the other the USDC token; the pool initialized (`StateView.getSlot0`, §5); the hook's permission bits are Portal 7's `0x2044` or Portal 8's `0x20CC`, and `hook.portal()` is Portal 7 `0xb021be536808f551b31789422fd28a6c9c6e97da` or Portal 8 `0xeed7559b8a6abf64427dc41cb5cc6400109c5d93`, matching the bits (`ADDON_CONTRACTS.md` §1 item 1; `[SITE] ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:23`, `:55`) |
| Any other M1 token | The same file; hook 0 only | As above, with `hooks` = 0. A hook not in this table refuses |

**A native-counter leg is refused.** The recorder allows a Q priced from a native USDC pool (`nativeCounter`, [ADDON]
`src/ArgusV6V4PriceRecorder.sol:446-453`), and the design's survey found 15,096 tokens with only such a pool
(`V4_QUOTE_READER_DESIGN.md` §4). As a **price** that works. As a **route** it would send `value`, in 18 decimals, and the
trade path's rule is `value: 0` (`[SITE] ark-web/lib/portal9Trade.ts:385`; `lib/swap.ts:674-675`). So
`keyOf(Q).currency0 == 0` means no USDC route: OPEN (Potato, §6.2 O21) if M wants it later, with its own tests.

**The hooked legs: exact-in, and why.** Q's pool may be hookless, or a hooked pool: Portal 9 (`0x28EC`), Portal 8
(`0x20CC`), Portal 7 (`0x2044`). **The site sends exact-in only, with no price limit, on every leg.** The reasons, as the
source gives them:
- `PartialFill` reverts a swap that does not fill completely, in **all four** orientations, exact-in and exact-out alike
  (`src/libraries/ArgusV6SwapCases.sol:19-22`, `:88-114`), and it says to use "a minimum output at the router" for
  slippage, not a price limit. So PartialFill does not by itself rule out exact-out. It rules out a **price limit**:
  `sqrtPriceLimitX96` stays 0, or the route stops early and reverts (`[SITE] ark-web/lib/swap.ts:632-634`);
- exact-out **is** refused for L's first 3 seconds (`ExactOutputInSnipeWindow`, `src/ArgusV6TaxHook.sol:312`);
- only exact-in gives one floor over a two-hop route that the site can quote without an allowance (below), and chaining
  it is what the fork proved (`3fe7f7b7:contracts-portal9/test/fullline/fork/BondLatchGasSweep.t.sol:238-259`).
- **Portal 7/8 sources are not at any ref read here.** Portal 8's swap cases are the line's ancestor
  (`src/libraries/ArgusV6SwapCases.sol:27`); Portal 7's are not read. The probe below is what decides, leg by leg.

A `PartialFill` on either leg refuses the whole route: nothing moves, and no partial route is ever left holding Q, because
Q only passes through the PoolManager as a delta within one `unlock`.

**The Universal Router path.** Same command and actions as #144 but the path action, as the line's own fork test builds
it on Arc's real router and pool, with the swap asserted to pay out
(`3fe7f7b7:contracts-portal9/test/fullline/fork/BondLatchGasSweep.t.sol:236-259`, `:162-166`, `BondReadMultiHop.t.sol:63-83`):

```
execute(commands = 0x10 /* V4_SWAP */, inputs = [abi.encode(actions, params)], deadline)   // value 0
actions = 0x07 0x0c 0x0f   // SWAP_EXACT_IN, SETTLE_ALL, TAKE_ALL
params[0] = abi.encode(ExactInputParams(currencyIn, path, minHopPriceX36 = [], amountIn, amountOutMinimum))
params[1] = abi.encode(currencyIn, amountIn)            // SETTLE_ALL's ceiling
params[2] = abi.encode(currencyOut, amountOutMinimum)   // TAKE_ALL's floor

Buy:  currencyIn = USDC, currencyOut = L
      path = [(Q, keyQ.fee, keyQ.tickSpacing, keyQ.hooks, ""), (L, 0x800000, 200, hookL, "")]
Sell: currencyIn = L, currencyOut = USDC
      path = [(Q, 0x800000, 200, hookL, ""), (USDC, keyQ.fee, keyQ.tickSpacing, keyQ.hooks, "")]
```

Each hop is `PathKey(intermediateCurrency, fee, tickSpacing, hooks, hookData)`. The USDC token is
`0x3600000000000000000000000000000000000000`, never native. **`ExactInputParams` has five fields, `minHopPriceX36`
third**, as an empty array: the shape of the line's `v4-periphery` (`03b2d093`, `src/interfaces/IV4Router.sol:38-44`) and the
one the fork test paid out with. Per-hop floors stay unused: the route has one floor, and the empty array is what was
proved. (`[SITE] ark-web/lib/swap.ts:568-574` explains its six-field single-hop struct by a `sqrtPriceLimitX96`; in this
`v4-periphery` that word is `minHopPriceX36`, 0 either way, so #144's single hop is unaffected.) Approvals as #144: the
exact amount of `currencyIn` to Permit2, then Permit2 to the router, expiring in 1,800 s (Appendix B.7). A sell's L is
pulled by `SETTLE_ALL` after the swaps, as on one hop.

**The quote: the same method as a single hop, through the real transport (X20).** `eth_call` from the trader at a pinned
fresh head block (`[SITE] ark-web/lib/portal9Trade.ts:92-99`), the exact `execute` above with **`amountOutMinimum =
2^128 − 1`**, and the net output read from the router's `V4TooLittleReceived(minimum, received)`
(`0x8b063d73`):
- it is raised in the swap action itself, before `SETTLE_ALL` (`v4-periphery` `src/V4Router.sol:130`), so **no balance or
  allowance is needed** to quote, and a hooked leg's tax is already out of `received` (`:118`, `:126`);
- accept it only when `minimum` is exactly `2^128 − 1` and it is not wrapped in `WrappedError`, as #144 does
  (`[SITE] ark-web/lib/portal9Trade.ts:336`). That check also catches a wrong path shape, which would decode to another
  number or nothing: no quote, no trade;
- any other revert refuses the quote with its decoded message (`describePortal9Revert`, `:224-254`), `PartialFill` and
  `InvalidAmount` included. Name the leg: `WrappedError`'s first argument is the hook;
- **consistent with X20 and X21:** it is a plain `eth_call` on the relay's allowlist (`[SITE]
  ark-web/app/api/rpc/route.ts:37-56`), with no state override, no `eth_simulateV1`, no `debug_traceCall` and no server
  path. It needs what X20 fixes, the transport keeping a revert's `data`, and **it is tested through the real transport**
  (`arcTransport`, `/api/rpc`, a node), on hookless and hooked legs, buy and sell;
- **why not §2.1 item 3's method:** the opening buy has no route and no revert to read (`launch` returns only an address,
  and its logs need a simulation). This swap reverts with the number, so it needs no paid node;
- **Not measured:** the two-hop revert on Arc itself. The fork test sends with floor 0; #144's measurement of the revert is
  one hop (`[SITE] ark-web/lib/portal9Trade.ts:29-30`). `V4Router.sol:130` is from the periphery the line builds against,
  not the deployed bytecode. Potato's transport test proves it (§6.2 O22).

**What the preview shows:** the net output (the binding figure); the route; for each leg, its net output, from a second
`eth_call` of the first leg alone, a display only; the tax of each Portal 9 leg as #144 computes it (`portal9BuyFee`,
`portal9SellFee`, `currentSurchargeBps`, `:282-308`); a Portal 7/8 or hookless leg's cost as "included in the output";
impact per pool. Draft: "Route: USDC → {Q} → {L}. Your trade pays each pool's own tax and moves both prices." With W2's
last sentence when Q prices from its own pool.

**Slippage:** one floor, on the final output, by the trade panel's rule: `floor(quote × (10,000 − slippageBps) / 10,000)`,
0.1–10%, default 1% (DR-S-17; `:52-54`, `:278-280`; §2.1 item 3), as both `amountOutMinimum` and `TAKE_ALL`'s floor. It
covers both pools. A floor rounding to 0 refuses (`:373`). The 60 s preview age and the re-quote at a fresh block before the
wallet prompt stay (`:51`; Appendix B.7), and a re-quote under the floor refuses.

**Gas.** `estimate × 12/10 + PORTAL9_BOND_READ_HEADROOM` while L is unbonded (§1.7): L's quote is not USD, so the hook can
read the price. At most **one** leg reads the registry: a Portal 9 Q on this route has USDC as its own quote, so its hook takes
1e18 without a call (`src/ArgusV6TaxHook.sol:384`, `:399`). The 204,000 reserve's ≥ 20% margin was measured with a
**hookless** second hop (USDC/EURC; `BondReadMultiHop.t.sol:10-12`), so on a sell through a **hooked** Q leg, whose tail is
longer, that margin is **not measured**. The site's own sends do not rest on it. With B the gas before L's read and T the gas
after, a read using its whole 600,000 still leaves `1.2(B + T) + 804,000 − B − 600,000 = 0.2B + 1.2T + 204,000`, more than T.
That is arithmetic on the formula, not a measurement (§6.2 O22), and the promise is for site sends only (§1.7). Portal 7/8
hooks' gas is whatever the estimate finds.

**After the receipt:** #144's confirmation holds per pool. Exactly one PoolManager `Swap` for L's pool id, one `FeeBooked`
from L's hook, delivery measured from the output token's own `Transfer`s (`:567-576`). Add: exactly one `Swap` for Q's
pool id, and one `FeeBooked` when Q's leg is a Portal 9 hook (Portal 7/8 hooks emit their own).

**What the site refuses**, each before any wallet prompt:

| Case | Draft copy (draft; OPEN: Potato) |
|---|---|
| No direct USDC pool for Q (would be three or more hops; §1.7) | "There is no direct USDC route to {Q}. Hold {Q} to trade {L}." |
| A native-counter Q pool | The same |
| M1 Q with no configured route; a hook outside the table above | The same |
| A key whose id does not match the feed, the launch record or the entry | "This route could not be verified." |
| Exact-out, a price limit, a per-hop floor, `value` ≠ 0, an aggregator | Never built (AF-37) |
| The probe gives no `V4TooLittleReceived(2^128 − 1, x)`, or x = 0 | "No quote is available for this amount." (a quote is required) |
| Q is USD | Not a two-hop case: one hop, as today |
| Q is a basket | The Zap, or §2.6.6. Never a two-hop route through a basket |

**A paused quote does not touch any of this.** A trade needs no USD price (§2.6.2); the route keeps working while Q does
not price, and even after `removeFeed`, for a key the site already holds, since the pool still exists. Reading `keyOf` then
returns nothing, so a fresh load falls to "no route". Holders of Q keep one hop.

#### 2.6.6 Baskets with a v4-only constituent

**The rule (M):** a basket with a v4-only constituent is not bought or sold through the Zap. The site offers **mint and
redeem only** for it, and says so.

**Why.** The Zap's constituent legs are Uniswap-v3-style pools only: "a v4 constituent leg is not supported in P2b"
(`src/ArgusV6Zap.sol:48-51`; `_swapLeg`, `:226-254`, calls `IV3SwapPool.swap` on a whitelisted pool). The design carries it
as an integration item (`V4_QUOTE_READER_DESIGN.md` §7 item 5): a Zap that can do it is a new contract outside the line.

**"v4-only", exactly, as the site tells.** PR #144 already finds legs this way, and the port keeps it: candidates are the
**registered TWAP pools** of each constituent's `pricePools`, those with a zero `poolId` (`[SITE]
ark-web/lib/portal9Zap.ts:129-139`, `:134`), that `isWhitelisted` answers true for (`:143`). M3's and M1's entries have a
non-zero `poolId` (§2.6.1), so they are never candidates. **A constituent is v4-only when it has no such pool.** So:
- a constituent priced by M3 or M1 **beside** a whitelisted v3 pool keeps its Zap leg, on that pool;
- the test is by constituent, not by the basket's USD price, which may be paused or not.

**What the site offers** for such a basket, and for each launch quoted in it:

| Action | How | Source |
|---|---|---|
| **Mint** | Exact `approve(basket, need[i])` for each constituent, `need = amountsFor(amount, true)`, then `mint(amount, to)`. Not Permit2: `mint` pulls from `msg.sender` directly. The creator or trader holds every constituent first | `src/ArgusV6Basket.sol:83-90`, `:95-106` |
| **Redeem** | `redeem(amount, to)`, showing `amountsFor(amount, false)`. All or nothing; a rounded-down amount of 0 is skipped | `:110-120` |
| **Trade L** | One hop, basket ↔ L, through the Universal Router (§1.7), for a holder of the basket. It is a v4 swap on L's own pool and needs no Zap | `[SITE] ark-web/app/portal9/token/[address]/TradeControls.tsx:80-87` falls back to this route today |
| **Launch on it** | §3.1 item 3's "zap first" has no Zap: the form lists the constituents and amounts to hold, then Mint | §3.1 item 3 |

Mint and redeem read no price and are not gated on `priceUsd`: both work while the basket's price is paused. The Zap's gas
floor (§1.7) applies to Zap calls only, so not here; an L swap still carries §1.7's headroom, since a basket quote is
non-USD. A mint or a redeem of constituents with a hook or a tax is the token's own affair: a constituent is an admitted
quote, and `admitQuote` refuses a fee-on-transfer token but ARGUS (`src/ArgusV6QuoteRegistry.sol:221-225`).

**Draft copy** (draft; OPEN: Potato): "{Constituent} trades only on Uniswap v4, which the Argus Zap cannot route. To buy this
basket, get its constituents and mint it. To exit, redeem it for its constituents. Holders of the basket can trade {L}
directly." On the launch form: "This basket has a constituent the Zap cannot buy. Before launching, hold {list} and mint
{amount} of the basket."

**Decide (M; §6.2 O23): the Zap's sell to the constituents still works on chain.** "Cannot be sold through the Zap" is
right for a sell ending in USDC or one constituent, whose legs need pools. It is not right for `sell` with `outToken = 0`,
which swaps L to the basket, redeems and delivers the constituents, with no leg at all (`src/ArgusV6Zap.sol:136-152`), and
#144 keeps it as the fallback (`[SITE] ark-web/lib/portal9Zap.ts:28-31`). **This spec follows M's rule as given: the panel
does not offer it.** The same exit is two transactions without it (L → basket, then redeem). Offering it would save the
seller a step and carries the Zap's gas floor. A buy has no such case: its legs need a pool from the pay token to every
other constituent (`src/ArgusV6Zap.sol:94-102`), and a basket has at least two (`[SITE] ark-web/lib/portal9Zap.ts:108`).

**#144 today:** `portal9ZapBuyLegs` throws "No whitelisted Zap pool pairs…" (`[SITE] ark-web/lib/portal9Zap.ts:256`) if a
route is forced; the `routable` filter hides the pay token first (`:182-185`), leaving the panel with no end token and no
reason given; and there is no mint or redeem control (§7 X31).

#### 2.6.7 Addresses, config, ABIs and the selector script

**The file.** The add-on deploys after the line, from its own predicted file: `tools/portal9-addon-deploy predict
--production` writes `addon-config.json` and `addon-predicted-addresses.json` once the Safe exists, and `tools/portal9-broadcast
addon-deploy` deploys at them, refusing before stage B (`ADDON_CONTRACTS.md` §9.1). Each contract's row holds `address`,
`constructorArgs`, `initCodeHash`, `runtimeCodeHash` and `salt`; `salt` = `keccak256("argus.portal9.addon.v1:<Name>")`, through
the CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C` (`ADDON_CONTRACTS.md` §6).

**No production address exists yet.** These are the **rehearsal's**, from `addon-predicted-addresses.anvil.json` at
round 8's add-on fixes (C1, C2, C4; `docs/portal9/audit/round8/FIXES_ADDON.md`), keyed on the rehearsal Safe and Portal, for
the local rehearsal only. "Any contract edit moves these" (`ADDON_CONTRACTS.md` §6), and the round 8 changes await the next
review round:

| Contract | Rehearsal prediction (never a production value) | Constructor |
|---|---|---|
| `ArgusV6V4PriceRecorder` | `0x8Ed6313e29635B58aC91a4cd46574e80EdD6668c` | Safe, Portal, PoolManager, USDC |
| `ArgusV6V4RecordedTwapReader` | `0xb8DDFA584f2c106F493309dc8C4099F3D6F4Dc2d` | none |
| `ArgusV6SafePriceFeed` | `0xd3045Ec0102FEBC199F882E8edD845C65046e402` | Safe, USDC, `maxExpirySpan` |
| `ArgusV6SafePriceReader` | `0x9B9150671beF54476CB6c52E571bd8409806C2d4` | none |

**The inputs** (all **proposed**, §5's rule: Potato may rename, the rules follow the input; §6.2 O21). They are also in §5's table.

| Input | Variable | Rules |
|---|---|---|
| The recorder | `NEXT_PUBLIC_PORTAL9_ADDON_RECORDER` | The checks below. All four set, or none: a partial set is refused |
| The feed | `NEXT_PUBLIC_PORTAL9_ADDON_PRICE_FEED` | |
| M3's reader | `NEXT_PUBLIC_PORTAL9_ADDON_RECORDED_READER` | |
| M1's reader | `NEXT_PUBLIC_PORTAL9_ADDON_SAFE_READER` | |
| The add-on's predicted file | `PORTAL9_ADDON_PREDICTED_FILE` | Server-only, a path; the production file, never `.anvil`; its `safe` and `portal` equal the manifest's |
| Routes for M1 quotes (§2.6.5) | `PORTAL9_ADDON_ROUTES_FILE` | Server-only, a path; optional |

The browser gets the four addresses as it gets the Portal's, only from the checked source (§5, AF-86).

**The check, like §5's manifest and code-hash check** (the rule is §5's; the brief's "§3.5" is that one). At startup, at
build and on every config reload, in this order, with one pinned block:

| # | Read | Must be | If not |
|---|---|---|---|
| 1 | The four variables, and the predicted file's four `address` values | Equal, and the file's `chainId` 5042, `portal` = the checked `.portal.address`, `safe` = the manifest's | Refuse |
| 2 | `priceReader(kind)` for `V4_RECORDED_TWAP` and `SAFE_SET_PRICE` (their bytes32 values: §2.6.1); `priceVenues(recorder)`, `priceVenues(feed)` | Zero, or `(false, 0)`: **not enabled yet** (the Safe enables one transaction at a time, `ADDON_CONTRACTS.md` §5, §9.3): the add-on stays off, quietly. Otherwise the reader = the variable, and the venue's stored `kind` = its kind | A value that **differs** is refused. `(false, kind)` with the right kind is a withdrawn venue: its live routes keep pricing (`src/ArgusV6QuoteRegistry.sol:298-300`): warn, do not refuse |
| 3 | `venueKind()`, `currentPriceOnly()` on each reader | The kind; `false` | Refuse |
| 4 | `recorder.portal()`, `poolManager()`, `usdc()`, `safe()`; `feed.usdc()`, `feed.safe()` | The checked Portal, Arc's PoolManager and USDC (§5), the manifest's Safe | Refuse |
| 5 | `keccak256(eth_getCode(a))` for each | The predicted file's `runtimeCodeHash` | Refuse. Once enabled; code absent before the deploy reads as "not enabled yet" |
| 6 | **Per quote, at render:** each entry's `pool` and `reader` | For the add-on's kinds, the configured venue and reader | "Unrecognised price source" (§2.6.1), disabled for new launches. It is not a site-wide refusal: a second recorder is a legitimate later venue (`V4_QUOTE_READER_DESIGN.md` §6.3, §6.4), and needs a config change here first |

**"Refuse" at startup is §5's: the site does not start.** A mismatch first seen on a running site, on a reload, disables
add-on quotes for new launches and raises an operator alert. It never touches a trade panel, since a trade needs no price
(§2.6.2). With no variables set, the add-on is off: a quote whose route has one of the two kinds shows "Unrecognised price
source", and trading its launches is unaffected.

**ABIs.** From the add-on's build at the deployed commit, `contracts-portal9-addon/out`, today `da459cd1` (as the keeper's
Run B18 read it, `[KEEPER] keeper/HANDOFF.md:1396-1397`), never hand-written. The line's ABIs, addresses and selectors do
not change: the add-on's own copy of the registry in its `out/` is the line's source, built there to compile against, and
the line's build stays the source for the line (§5). The decoder merges the recorder's errors with the readers'.

**The script.** [`recompute-selectors-c9.py`](recompute-selectors-c9.py), a sibling of `recompute-selectors-c6.py`, which keeps
checking the line's values. It reads the two builds (`ADDON_REPO`, `ADDON_REF`, `LINE_OUT`, `LINE_REF`; nothing is built or
sent). First the **provenance**: each of the add-on's four contracts' source keccak in the artifact's metadata against that
file at `da459cd1`, and the same for the registry, Portal, Zap and basket at `3fe7f7b7`. Then each row of §2.6.1 by `cast sig` /
`cast sig-event` over the signature from the ABI, each function also against the artifact's `methodIdentifiers`, and required in
full in this file; the venue kinds; the v4 actions and `ExactInputParams`' shape from the line's `v4-periphery`; and the
predicted file's addresses and salts. `--table` prints §2.6.1's table. **Result, run C9: 83 values checked (105 checks with the provenance, the actions, the kinds' sources and the
predicted file), 0 not matching; `recompute-selectors-c6.py` 79 checked, 0 not matching.** Re-run it when the add-on's commit moves.

#### 2.6.8 Indexing, and the DefiLlama adapter

**What is read live and what is indexed.** The page's truth is **always the live views** of §2.6.1: price, band, age, expiry.
The index holds what a live view cannot say: the list of feeds and what changed, when.

| Event (topic0: §2.6.1) | From | Indexed | Why |
|---|---|---|---|
| `FeedAdded` | recorder | **Yes** | The recorder has no list: this is the only source of its assets, for the keeper too (`[KEEPER] keeper/HANDOFF.md:1533`, `:1542`, M: no `assets()` view). It tells a Q with a feed gathering history, unrouted, from one with none |
| `BandSet` | recorder | **Yes** | A band's history, shown beside the current band ("range moved {when}, old → new"): the band is the whole bound on a wrong M3 price (`ADDON_CONTRACTS.md` §1 item 3) |
| `FeedParamsSet`, `FeedRemoved` | recorder | **Yes** | A change to what §2.6.2's copy reports; a removal ends the §2.6.5 route source. Not in the brief; proposed |
| `KeeperSet`, `NamedHookSet` | recorder | **Yes** | Who may write samples, and which hooks a feed may use: a change of trust, for operators |
| `PriceSet` | feed | **Yes** | M1's history, and `overrideUsed`: a change above 50% the signers said they meant ([ADDON] `src/ArgusV6SafePriceFeed.sol:34-36`, `:55-59`) |
| `PriceCleared` | feed | **Yes** | The one fact the live read cannot give: `NoPrice` for "cleared" against "never set" (§2.6.2) |
| **`Sampled`** | recorder | **No** | One per feed per `minSpacing`: **2,880 a day per feed at 30 s** (`[KEEPER] keeper/HANDOFF.md:1443`). Nothing needs it: the last sample is `observation(asset, feed(asset).index)`. The keeper's alerts watch the gaps. A page chart would read it from a separate store, if ever |
| `PricePoolsSet`, `PriceReaderSet`, `PriceVenueSet`, `QuoteAdmitted`, `QuoteRevokedSet` | registry | Already | The line's, in the singleton query (§3.5; `[SITE] ark-web/lib/portal9EventCatalog.ts:78-82`). `PricePoolsSet`'s old and new hash serve §2.6.4 |

**The query.** The add-on's own, per page: `address = [recorder, feed]`, `topic0 =` the eight topics above. **Not the singleton
query:** an `eth_getLogs` topic filter applies to every address in the query (§3.5), so filtering out `Sampled` there would drop
every other singleton event, and without the filter `Sampled` floods it. Same page, cap and halt rules as the rest (§3.2).
**Proposed: its own cursor and its own halt**, so a failure on this query stops the add-on's rows (they read as out of date) and
never the line's index, since the add-on enables after deploy day and its first block is the recorder's deployment block.
The catalogue keeps the add-on's events as a separate group, so §3.5's recount of the line's events does not move with it.

**Alerts stay the keeper's** (no second copy, §3.3): `p9:addon-feed-stale`, `-unreadable`, `-band-edge`, `-m1-expiring`,
`-m1-divergence`, `-keeper-mismatch`, `-unknown-feed`, `-poke-skip-run` (`[KEEPER] keeper/HANDOFF.md:2014-2021`).

**DefiLlama: the adapter leaves the USD value to DefiLlama's own prices.** It reports raw amounts per asset and does no USD
arithmetic: `portal9Fees.ts` gives `label -> asset -> raw amount`, keyed by the launch's quote (`[SITE]
ark-web/integrations/defillama/portal9Fees.ts:81-82`), and the adapter adds each to its balances (`[SITE]
ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:634-638`). So a launch on Q books `dailyFees.add(Q,
raw)`, in Q, as on any quote; a basket is unwrapped into its constituents (`portal9Fees.ts:26-29`), a v4-only one included. **The
add-on needs no change to the adapter** beyond X11's fix.
- **It must not take USD from the add-on.** `priceUsd` answers for the current block and may answer not ok, so it does not
  price a past window. A Safe-set price is not a market price, and M3's own-pool price is the one the warnings say can be
  pushed. Publishing fees valued by either would present them as market figures.
- **What follows:** a Q DefiLlama has no price for is worth nothing in its totals, or is dropped. That is an understatement,
  not a wrong number. **Not verified here** (DefiLlama's own behaviour, and which Arc v4 tokens it prices; no network in this
  run). Portal 7/8 and thin v4 tokens are the likely gap. OPEN (M, §6.2 O26): accept it, or ask DefiLlama to list them.
- **Two-hop trades do not double count:** each hook books its own launch's fee in its own quote, and the adapter authenticates each
  emitter (`portal9Fees.ts:147-168`).
- **The integrator notes** tell integrators to price with `priceUsd(basket)` (`[SITE] ark-web/integrations/INTEGRATOR_NOTES.md:62`,
  `ark-web/integrations/geckoterminal/README.md:27`). With add-on constituents that can answer not ok: they must handle it (§7 X32).

#### 2.6.9 Optional: operator health (proposed, not required)

The keeper's `/status` has an `addon` block: `feeds[]` (`minSpacing`, `lastSample`, `dueAt`, `due`, `keeperOk`, `sending`,
`lastRefusal`) and `reads[]` (`mode`, `ageS`, `priceUsd`, `refused`, the band or the expiry, `divergence`) (`[KEEPER]
keeper/src/core/api/status.ts:164-167`; `keeper/HANDOFF.md:1514-1516`), behind the keeper's bearer token (`:1790-1797`).

**Proposal: do not put it on a public page, and do not make anything depend on it.**
- **Everything a user needs is on chain and already read by §2.6.1:** a feed's age, the band, how near an edge, an expiry. A
  band-edge hint, if Potato wants one, is the same arithmetic as the keeper's: within 20% of the band's width of an edge
  (`[KEEPER] keeper/HANDOFF.md:2016`). The chain cannot be out of date the way a keeper's status can.
- **What only the keeper knows** is for operators: whether a poke is due or refused, whether the keeper's wallet is on, the M1
  divergence. If there is an operator page (§3.7), it may show the block, server-side, through a server-only URL and a token
  read from a file (proposed `PORTAL9_KEEPER_STATUS_URL`, `PORTAL9_KEEPER_API_TOKEN_FILE`; never `NEXT_PUBLIC_`, never in logs).
  It proxies these fields, not all of `/status`.
- **If it cannot be reached, it says "keeper status unavailable"**, never "price unavailable". §2.6.2 comes from the chain alone.

The keeper's alerts already page the operators (§2.6.8), so without this page nothing is lost but a view. OPEN (Potato, §6.2 O27).

## 3. The portable logic to carry over from PR #144

G5's recommendation names four pieces of portable logic, and this window adds three register items. The
item IDs **SITE-30/31 and SITE-50/51/53 are not defined anywhere in the repo**. They appear only in the G5 line
(`POTATO_HANDOFF.md` (0.5) row 13), whose source is M's 2026-10-11 handoff, which did not reach the repo. The mapping
below (getLogs split → §3.2, claim-monitor rules → §3.3) is this window's reading of that line. **OPEN (M): confirm
the mapping, or supply the SITE-nn texts.** The file-by-file locations are in Appendix B.

### 3.1 Launch authorization (Appendix B.1)

There is no server signature, allowlist or permit service. The creator's own wallet signs and sends (DR-S-15). What
the port must do:
1. **Preflight** (spec §8.1), from `[SITE] ark-web/lib/portal9Preflight.ts`:
   - wiring;
   - `launchesPaused` (§1.8);
   - a fresh `previewTerms` (new selector);
   - `predictToken`, `isReserved` (snipes, payees, recipient). The first argument of `predictToken` (and of
     `predictEscrow`, `predictLocker` and `hookInitCodeHash`) is the **address key** (§2.1 "Creator of record and
     address key"; AF-120, spec v2.32 R-POR-10): the signer on `launchWithPermit`, and `msg.sender` on `launch`, an
     EOA or a contract alike. It is **never the payout wallet**, even when a contract's payout wallet is the creator
     of record;
   - the quote-symbol check;
   - for IDENTITY payouts, `isProvider` and **`migratedTo(key)`**. A launch on a migrated-away key reverts at step 9
     after ~10.3M gas (spec §8.1, §15).
   - **New:** the dev-lock checks of §2.1 (`BadDevLock` / `DevLockWithoutBuy` locally, `checkSchedule` on the vault).
2. **The fingerprint check** (`[SITE] ark-web/lib/portal9Authorization.ts:66-100`). The digest from
   `ArgusV6LaunchMath.launchDigest` (library selector `0xcd922998`, unchanged) must equal a local recompute. The local
   one is `keccak256(abi.encode(LAUNCH_TYPEHASH, chainId, portal, keccak256(abi.encode(p)), signer, totalAmount,
   deadline))` (`src/libraries/ArgusV6LaunchMath.sol:99-101`, `:258-265`), where `totalAmount` is:
   - for USDC, `seed + openingBuyQuote + fee`;
   - otherwise, `maxSeedQuote + openingBuyQuote` (`:254-256`).

   **Change:** `p` is encoded with `uint16[4]` and the `DevLock` tuple at field 15 (§1.4).

   **Change: the seed check is `seed <= maxSeedQuote`, never the exact seed** (AF-30, `R2 J6`; ruled, a fix).
   - **What the contract needs.** For any quote but USDC, the signed amount is `maxSeedQuote + openingBuyQuote` and
     never the seed itself, because "the seed moves every block" (`e1fac943:src/libraries/ArgusV6LaunchMath.sol:187-188`,
     `:254-256`). The Portal refuses only a seed above the bound, `if (t.seed > p.maxSeedQuote) revert
     SeedTooExpensive()` (`e1fac943:src/ArgusV6Portal.sol:387`), and a fee above its bound, `LaunchFeeTooHigh`
     (`:213`).
   - **What PR #144 does.** Its fingerprint re-reads `previewTerms` and refuses unless the fresh seed and fee equal
     the prepared ones exactly (`[SITE] ark-web/lib/portal9Authorization.ts:83-85`), and it runs that check again at
     send (`[SITE] ark-web/lib/portal9LaunchSubmit.ts:145`). An EURC, WETH or basket seed moves with its price, so
     those launches are refused at send even when the contract would take them.
   - **The port's rule.** For a quote other than USDC, the fresh read must satisfy `seed <= p.maxSeedQuote` and
     `fee <= p.maxLaunchFee`, with the terms hash still equal (`TermsChanged` otherwise). A seed that moved within the
     bound is not a reason to refuse. Over the bound, refuse with "prepare again". (`[SITE]
     ark-web/lib/portal9Preflight.ts:59-60` already checks the preflight this way.)
   - **USDC keeps PR #144's equality at send.** The EIP-3009 `value` is `seed + openingBuyQuote + fee` (`:255`), so
     the signed authorization covers one exact seed and fee. For USDC the port keeps PR #144's check that the fresh
     seed and fee equal the signed ones (`[SITE] ark-web/lib/portal9Authorization.ts:83-85`), at preparation and again
     at send. A seed or fee that differs from the signed one means the authorization no longer matches the amount the
     launch needs: refuse with "prepare again", and never send it for USDC to refuse on chain.
   - **The fee leg's shape.** The Permit2 batch form exists only while the fee is non-zero (item 3). If the fee moves
     between 0 and non-zero after signing, the signed shape no longer matches; refuse and prepare again.
3. **The authorization.**
   - USDC: EIP-3009 `ReceiveWithAuthorization` to the Portal, with `nonce` = the digest and `validBefore` = the
     deadline.
   - Other quotes: a Permit2 witness transfer (the batch form when a fee is due), witness
     `ArgusV6LaunchWitness(bytes32 launchDigest)` (`src/libraries/ArgusV6LaunchMath.sol:102-104`, `:198-252`).

   **The steps PR #144 leaves out, and the defaults (AF-35, S4; text ruled, a fix; defaults CONFIRMED by M,
   2026-10-16).** PR #144's launch form requests no approval ("This page does not request approvals", `[SITE]
   ark-web/app/create/portal9/Portal9LaunchForm.tsx:376-378`); it only reports the Permit2 allowance. The port runs
   these steps **in this order** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9): **the defaults → "zap first" → the Permit2 approvals → the `minTokensOut`
   quote → the decoded preview → the typed-data signature**. Each step needs the one before it: the approvals and
   the basket amount are sized by the defaults, and the quote's simulation needs the creator to hold the quote.
   1. **Defaults** (CONFIRMED, M, 2026-10-16):
      - `maxSeedQuote` = the live seed from `previewTerms` × **1.02**, rounded up to the quote's raw unit. That is 2%
        headroom for the seed's price movement between signing and sending; item 2's check is `seed <= maxSeedQuote`
        (AF-30).
      - `maxLaunchFee` = **the on-chain launch fee at signing, exactly** (`LineControl.launchFee()`, the same value
        `previewTerms` returns). A fee raised after signing then refuses (`LaunchFeeTooHigh`) instead of being paid.
   2. **"Zap first" for a basket seed.** For a basket quote, the creator must hold the basket token for
      `maxSeedQuote + openingBuyQuote` before signing. If the wallet holds less, the form offers to get the basket
      first: buy the missing constituents, then `Basket.mint(amount, creator)`. `mint` is permissionless and pulls
      `ceil(unitAmounts_i × amount / 1e18)` of each constituent (`e1fac943:src/ArgusV6Basket.sol:93-95`). Read the
      constituent amounts with **`Basket.amountsFor(amount, true)`** (rounding up, the same amounts `mint` pulls;
      `e1fac943:src/ArgusV6Basket.sol:83`), and approve each constituent to the basket for exactly that amount
      (DR-S-19). The Zap cannot do this step itself: its `buy` always ends in a swap on a launch pool
      (`e1fac943:src/ArgusV6Zap.sol:29-31`). Re-read the balance after the step, then go on.
   3. **The Permit2 approvals.** Permit2 pulls through an ordinary ERC-20 allowance to Permit2
      (`0x000000000022D473030F116dDEE9F6B43aC78BA3`, Appendix B.6). For a quote other than USDC, approve the quote to
      Permit2 for exactly `maxSeedQuote + openingBuyQuote`. When a launch fee is due (the batch form), also approve
      USDC to Permit2 for exactly `maxLaunchFee`. The approvals are exact, never unlimited (DR-S-19). Skip a step
      when the allowance already covers it. USDC's own leg needs no approval: EIP-3009 takes the authorization itself.
   4. **The `minTokensOut` quote** (§2.1 item 3): the server's `eth_simulateV1` of the plain `launch(p)` on the paid
      node, or the pool math (run C8, R6-3). Its approvals to the Portal exist only inside the simulation; nothing is
      sent.
   5. **The decoded preview** (item 4 below), then 6. **the typed-data signature** (the authorization above).

   **The trade path** the port carries over (buy, sell, the Zap) is mapped in Appendix B.7, with what changes.
4. **The decoded preview gate** (DR-S-21). It is shown before the typed-data signature and must show every field,
   **the dev lock included** (§2.1).
5. **The estimate after the typed-data signature** (DR-S-16). A pre-signature estimate cannot reach step 9.
   - **The same entry point** (run C6). Every simulation that gates a send (`eth_estimateGas`, then `eth_call`) is
     the exact call that will be sent: the same function, the same arguments (`p`, and for a permit the same
     `PermitData` with its signature), from the same wallet, to the same Portal, with the gas limit derived from that
     estimate; the sent calldata is byte-equal to the simulated calldata. `launch` and `launchWithPermit` are never
     simulated one for the other: they differ in who the creator of record is (J11 applies to `launch` only), in who
     pays (the caller, or the Portal from the signer's authorization) and in their reverts
     (`ContractLauncherWithoutWallet` on `launch`; the signature checks on `launchWithPermit`). The same holds for
     every Zap call (a buy, a sell, the "zap first" constituent buys) and for `Basket.mint`: each is simulated
     through the exact function, arguments and gas floor (§1.7) that will be sent.
   - Simulate the **signed** `launchWithPermit` from the sending wallet, under `min(15,000,000, block gas limit / 2)`;
     for a contract wallet's `launch` (§2.1), simulate that `launch(p)` from the wallet, under the same ceiling, after
     its approvals to the Portal are in place.
   - The simulation must return the predicted token (`[SITE] ark-web/lib/portal9Execution.ts:8-44`), predicted for
     the address key (item 1; AF-120): the signer here, the sending wallet for a `launch`.
   - Every figure shown is an estimate (spec §8.1).

### 3.2 The getLogs split (Appendix B.2; reading of SITE-30/31, OPEN: M)

What it must do (spec §8.5: the official RPC's limits are 10,000 blocks and 20,000 results per call):
- **Pages** of at most 9,000 blocks (default 2,000), up to **latest − 32**: the head is the `latest` block number,
  less a 32-block reorg margin (AF-39, `R2 J6`, `J9`; ruled, a fix). It is not a "finalized" head: PR #144 reads
  `getBlockNumber()` and stops at `head − REORG_MARGIN`, `REORG_MARGIN = 32n` (`[SITE]
  ark-web/lib/portal9EventIndexer.ts:30`, `:171-174`), and the event indexer reads no `finalized` tag. The port
  keeps latest − 32; call it that in its own docs and status output. (The identity owed batch's pin to the
  `finalized` block, `[SITE] ark-web/lib/portal9IdentityOwedBatch.ts:61`, is a single live read, not an index page,
  and is unchanged.)
- **Two queries per page:**
  1. the singletons by address, the **vault included** (it is a singleton, §1.3);
  2. the per-launch parts and baskets **by topic only**.
- **The cap fallback.** When query 2 reaches 20,000 results or is refused as too large, retry the same topics filtered
  by address, in chunks of 500. Look-alike spam from a contract nobody indexes would otherwise stall the index for good
  (audit IX-M4, IX-R2-4). A capped answer from Argus's own emitters refuses the page.
- **No automatic bisection.** A range refusal or a capped page stops with "lower `PORTAL9_EVENTS_PAGE_BLOCKS`".
- **The range-limit classifier** (`portal9IsLogRangeLimit`), as in Appendix B.2.
- **The halt rules.** DR-S-01 (halt-clear tool only), DR-S-02 (optional second endpoint, `PORTAL9_INDEX_CONFIRM_RPC_URL`, which Potato should set), DR-S-04
  (readers refuse an index older than 900 s) and DR-S-05 (a reorg behind the checkpoint halts; no rewind).
- **Arc USDC logs `Transfer` twice** (from `0x3600000000000000000000000000000000000000`, 6 decimals, and
  `0xfffffffffffffffffffffffffffffffffffffffe`, 18 decimals; a native-value transfer logs only the second): read both and de-duplicate (spec §8.5).
- **An index-RPC caveat.** The first live read of 2026-10-12 (session (ab)) got HTTP 403 from `rpc.mainnet.arc.io` for
  `eth_getLogs`; the later read (session (ad), the same day) covered blocks 24,730,314 → 25,673,989 on the same endpoint
  in 944 ranges of 1,000 blocks, with 31 waits of 60 s on HTTP 429 (DISCLOSURES D-1 facts at `59143672`). The free
  endpoints work only slowly. **`PORTAL9_INDEX_RPC_URL` is the paid node** (AF-32; DR-OPS-28 said "paid or keyed"),
  and every other endpoint is an official Arc one (§5 "Endpoints").

### 3.3 The claim-monitor rules (Appendix B.3; reading of SITE-50/51/53, OPEN: M)

**The alerting path (AF-34, S1; CONFIRMED by M, 2026-10-16).** These are the three off-chain monitors.
- **(a) The keeper's existing alerts are the alerting path** for what the keeper already watches (`keeper/HANDOFF.md`,
  the alert catalogue, on `portal9/keeper-followup` at `f2c99fbc`). For the first two below, the port relies on them
  and does not build a second copy:
  - low pool liquidity: `p9:price-liquidity:<quote>:<pool>` and `p9:deeper-pool:<quote>:<pool>`, warn (`:508`);
  - CTO inactivity: `p9:cto-inactive:<token>`, warn, no recent buy for 3 days (`:498`);
  - every identity claim: `p9:identity:<tx>:<logIndex>` (`:494`), with `recipientChanged`, `large`, `freshRecipient`
    and, in a burst, `burst` in the payload. **Since keeper `8cf5f409` its severity is info, warn or critical**, no
    longer always warn (`8cf5f409:keeper/src/modules/p9/monitor.ts:326`): **info** when the claim is small (under the
    quote's large threshold; with no threshold set for the quote it is never info), its recipient unchanged and
    already paid by an earlier claim; **warn** when it is large or unpriced, its recipient changed, or
    the recipient is fresh; **critical** in a burst (3 identities within 3,600 s, (d) below). The keeper's run B4
    (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9) adds a dedicated critical `p9:identity-burst:<firstTs>` alert, one per burst beside the per-claim alerts
    (`849dc8d1:keeper/src/modules/p9/monitor.ts:364-380`, `burstAlert`; on `portal9/audit-final-1-keeper`): an
    event whose payload is `identities`, `claims` (the claims' `tx:logIndex`), `firstTs` (the burst's first claim's
    block time, the key's suffix), `windowSeconds` (3,600) and `note`; a burst overlapping an earlier burst alert's
    claims reuses its key, the claims merged. Each burst claim's own `p9:identity:*` payload names it in
    `burst.alert` (`:347-352`).
- **One claim can alert twice.** The identity claim is watched on both sides: the keeper's `p9:identity:*` above and
  the port's claim monitor (§3.3 rules, (b)) each raise their own alert for the same claim, on the same shared channel.
  (a)'s "no second copy" covers **pool liquidity and CTO inactivity only**. The two claim alerts are not de-duplicated
  against each other: their keys and rules differ, and each side counts fresh recipients its own way (below).
- **(b) The claim monitor alerts through the keeper's webhook.** It no longer "sends no alerts" (DR-S-09, superseded
  on this point). The keeper half is done: every `p9:identity:*` alert, info included, is delivered through that
  webhook (`portal9/audit-final-1-keeper` `8cf5f409`). Every anomaly the port's claim monitor raises is posted to the webhook the keeper uses (`webhook.json`, named by
  `operations.json` `webhookFile`: `keeper/HANDOFF.md:183`, `:224`, `:228`), with its rule, severity, token, claim
  transaction and recipient. The anomalies JSON stays, for the external poller, which still advances to `judged.throughBlock` (DR-S-12, with its own
  token: §3.7).

  **The site's copy of the channel** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9). The site holds its own copy of the keeper's webhook file, a **server-only
  secret** (a deploy input, §6.2 O18), at the path in `PORTAL9_ALERT_WEBHOOK_FILE` (a proposed name, §5 "The inputs
  this spec describes, by name"). The channel is **shared with the keeper**: the same chat receives both, and a
  leak of either copy exposes it. Rules:
  - It is never a `NEXT_PUBLIC_` variable and never reaches the browser bundle, a log line or an error text. A parse
    error never quotes the file (it holds the bot token), as in the keeper (`6ef4bfaf:keeper/src/core/supervisor/config.ts`,
    `webhook()`).
  - **The same shape and checks as the keeper's `validateWebhook`** (`6ef4bfaf:keeper/src/core/supervisor/config.ts:124`),
    at startup: a JSON object; `kind` `"telegram"` or `"discord"`, no other field (Telegram: `kind`, `url`, `chatId`;
    Discord: `kind`, `url`); `url` https, with no credentials before the host; Telegram's `url` the full
    `…/bot<token>/sendMessage` URL and `chatId` a numeric chat id or `@channelname`; Discord's `url` the full
    `…/api/webhooks/<id>/<token>` URL. A file that fails refuses the claim monitor's start, with a message that names
    no URL or token.
  - **Delivery as the keeper's** (`6ef4bfaf:keeper/src/core/alerts/engine.ts:76`, `:156-160`): `POST` over https with
    `redirect: "error"` and a 10 s timeout (`AbortSignal.timeout(10_000)`); the body is the keeper's format, the JSON
    `{service, alert, severity, data}` (with `service` naming the port, not "Argus Keeper") cut to 1,900 characters,
    sent as Discord `{content, allowed_mentions: {parse: []}}` or Telegram `{chat_id, text}`.
  - **Each anomaly is sent once**, keyed by its rule and the claim's `tx:logIndex`, and **retried on failure** until
    delivered. A 429 stops the batch and is honoured: the next try waits for its `retry_after` (the body's
    `parameters.retry_after` or `retry_after`, else the `Retry-After` header; the keeper caps it at 3,600 s,
    `engine.ts:165-170`).
- **(c) Owners.** The cold-key flag below (DR-S-29) and signer-log reconciliation (§3.4) are owned by **whoever runs the
  three independent signing services** (AF-01; `R2 J1` I4, M 2026-10-15, confirmed 2026-10-16). Those services hold the
  signer logs, and they are the only party who can tell a signature they made from one they did not.
- **(d) Fresh recipients.** A first claim to a fresh recipient is **medium** (warn on the webhook). **3 or more identities claiming to
  fresh recipients within one hour of block time are critical** (M, 2026-10-17: the burst count is 3). An identity
  drain looks exactly like a burst of first claims to fresh recipients (RV1 D3). The keeper half is done on
  `portal9/audit-final-1-keeper` `8cf5f409`: `keeper/src/modules/p9/monitor.ts` marks a claim to a recipient no
  earlier claim paid as `freshRecipient` (a warning), and when `IDENTITY_BURST_IDENTITIES = 3` distinct identities
  have such claims within `IDENTITY_BURST_WINDOW_S = 3_600` of block time, raises the claim critical with a `burst`
  payload (`identities`, `claims`, `windowSeconds`, `note`). **The port's rule is the keeper's, as of keeper
  `849dc8d1`** (run B4, AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9; on `portal9/audit-final-1-keeper`): the same
  `IDENTITY_BURST_IDENTITIES = 3` and `IDENTITY_BURST_WINDOW_S = 3_600`
  (`849dc8d1:keeper/src/modules/p9/monitor.ts:106`) and the same window. **A burst is any 3,600 s window of block
  time, both ends inclusive, that holds fresh claims from 3 or more distinct identities, whichever order the claims
  are recorded in.** When a fresh claim at block time `t` is recorded, the port **looks both ways**: it reads the
  fresh claims with block times in **[t − 3,600, t + 3,600]**, slides a 3,600 s window over them (one starting at
  each claim's block time `s`, covering [s, s + 3,600]), and raises the burst for any such window that contains `t`
  and qualifies; of several, the one with the most distinct identities, the earliest on a tie (the keeper's
  `identityBurst`, `:108-128`, called on the evidence `BETWEEN ts − 3600 AND ts + 3600`, `:342-346`). Looking
  forward matters because a claim can be recorded after a later one (a history backfill, a re-index): the last
  claim of a burst to be recorded always sees the others, so the burst is raised whatever the order. The window used
  until run B4, [t − 3,600, t] (`8cf5f409:keeper/src/modules/p9/monitor.ts:321-323`), missed a burst whose later
  claims were recorded first; it is replaced.
  **An accepted freshness difference** (the dev team, 2026-10-17; `portal9/audit-final-1` (`2e9e5ad3`)
  `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §3.2 row 11): the keeper counts a recipient as fresh against **only
  the claims it recorded** (`:303-304`), while the port counts it against **every indexed `Claimed` and
  `IdentityPaid`**. A keeper that started late, or missed claims, can call a recipient fresh that the port does not;
  the two may disagree on `fresh` and on a burst, and that is accepted as is.

The rules (an external poller reads `GET /api/portal9/claims/anomalies` behind a bearer token of ≥ 32 characters,
DR-S-12, `PORTAL9_CLAIM_ANOMALIES_TOKEN`, that gates this JSON only: §3.7, AF-97):

| Rule | Severity | Fires when |
|---|---|---|
| `claim-without-signer-setup` | high | the indexed signer policy before the claim was not `wired && !paused && threshold ≥ 2 && signers ≥ threshold` |
| `claim-without-identity-setup` | high (low at amount 0) | the key was not the token's identity, or was migrated away |
| `amount-mismatch` | high | Σ `IdentityPaid` ≠ `Claimed.amount`, or it was not paid from that token's escrow to the signed recipient, for a held key, in the launch's quote |
| `payment-without-claim` | high | an `IdentityPaid` with no `Claimed` |
| `duplicate-claim` | medium | a duplicate `Claimed` |
| `change-near-claim` | medium | a registry or signer change within 600,000 blocks before the claim (DR-S-11; cap 1,000,000) |
| `large-claim` | medium | `amount ≥ PORTAL9_CLAIM_LARGE_THRESHOLD_QUOTE_<quote>` (raw quote units; off unless set; DR-S-10) |
| `signer-log-unmatched` | high | disabled (§3.4) |
| `fresh-recipient-claim` (**new**, AF-34 (d)) | **medium** | the first claim paid to a recipient that no earlier indexed `Claimed` or `IdentityPaid` paid |
| `fresh-recipient-burst` (**new**, AF-34 (d)) | **critical** | any 3,600 s window of block time (both ends inclusive) holds `fresh-recipient-claim`s from **3 or more** distinct identity keys (M, 2026-10-17), whichever order the claims are recorded in: when a fresh claim at block time `t` is recorded, look both ways (the fresh claims in [t − 3,600, t + 3,600]) and raise the burst for any qualifying window that contains it ((d) above). The same rule as the keeper's: keep the count and the window named values, equal to `IDENTITY_BURST_IDENTITIES = 3` and `IDENTITY_BURST_WINDOW_S = 3_600` (`849dc8d1:keeper/src/modules/p9/monitor.ts:106`, `:108-128`, `:342-346`) (the rule names here are the port's) |
| `cold-key-claim` (**new to the port**, DR-S-29) | high, paged as **critical** on the webhook: a claim signed with the cold key is treated as a likely compromise (the dev team, 2026-10-17; DR-S-29 itself says only "an anomaly") | the claim's signers, recovered from its calldata against `claimDigest(c)`, include the cold identity key (below) |

**The severity scale** (the dev team's ruling, 2026-10-17; AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)): **low < medium < high < critical**, and critical
is used by `fresh-recipient-burst` only. `fresh-recipient-claim` is medium. On the webhook (§3.3 (b)), which has the
keeper's three levels: **low → `info`, medium → `warn`, high and critical → `critical`**.

**Every high anomaly pages as critical** (the dev team's ruling, 2026-10-17): each rule of severity high above
(`claim-without-signer-setup`, `claim-without-identity-setup` above amount 0, `amount-mismatch`,
`payment-without-claim`, `signer-log-unmatched` when enabled, and `cold-key-claim`) is posted to the webhook as
`critical`, never downgraded to `warn`. **`cold-key-claim` included:** a claim signed with the cold identity key is
treated as a likely compromise of that key, not a routine anomaly.

States (DR-S-07, DR-S-14): Claimable is the live `owedTo`; Claimed is the contract's `claimedFrom`; also Dust claim
and Never claimed.

**Not built in #144, and required by the register:** flag any claim signed with the cold identity key, by recovering
the signers from each claim's calldata against `claimDigest(c)` (DR-S-29; R-ID-11). **Owner: whoever runs the three
independent signing services** (AF-34 (c)). The signer arrangement is settled: three independent services, 2-of-3
(AF-01; G4 closed). Which key is the cold one, and the three addresses, are deploy inputs (AF-01 is INPUT: Potato).
A cold-key claim is high and **pages the webhook as critical**: it is treated as a likely compromise of the cold key
(the dev team, 2026-10-17; the severity scale above).

### 3.4 Signer-log reconciliation (Appendix B.4)

- Built, but **off** (`PORTAL9_SIGNER_LOG_SOURCE = null`; DR-S-08). R-ID-11 is unmet until the signers exist.
- What it must do: each `Claimed` is covered by ≥ threshold (≥ 2) distinct signer **addresses** whose log entries
  recompute to a valid claim digest and match its provider, subject, recipient and token. Otherwise a high
  `signer-log-unmatched`.
- **Before enabling it**, close the two limits the code states itself (`[SITE] ark-web/lib/portal9SignerLogs.ts:60-66`):
  - the digest is a public hash, not a signature, so the logs' integrity must come from the services;
  - `Claimed` has no nonce, so one logged signature vouches for later identical claims.
- **Owner: whoever runs the three independent signing services** (AF-34 (c)). G4 is settled: three independent
  services, 2-of-3, not option A (AF-01; `R2 J1` I4). The services supply the logs (`PORTAL9_SIGNER_LOG_SOURCE`) and
  close the two limits above; the signer addresses are deploy inputs (AF-01, INPUT).
- A `signer-log-unmatched` alerts through the keeper's webhook, like every anomaly (§3.3 (b)).

### 3.5 DR-S-06: "every Portal 9 event" (Appendix B.5)

- **Decided (M, 2026-10-16; §6.2 O10).** Register DR-S-06 on `portal9/audit-final-1` (read at `3fe7f7b7`,
  `docs/portal9/DECISIONS_REGISTER.md:1812-1822`): its update of session (al), 2026-10-16, records AF-39 and AF-94 as
  CONFIRMED (the site indexes ERC-20 `Transfer` and PoolManager `Swap` for launch tokens and pools, DR-S-37, graded
  **M✓B, CONFIRMED 2026-10-16**), and its update of session (al-2), 2026-10-17, records it done in this spec (`f16dec3f`; §3.5,
  §3.2). History: the entry began as a builder reading, not confirmed by M (its grade line still reads **B**):
  spec §8.5's "every Portal 9 event" = the contracts' own 106 events, with `Transfer` and `Swap` unindexed. M's
  confirmation replaced that reading; it is not open.
- **Change: index ERC-20 `Transfer` and PoolManager `Swap` for launch tokens and pools** (AF-39 and AF-94, CONFIRMED by
  M 2026-10-16; DR-S-06 amended, DR-S-37). The CTO payee-buy rule (R-CTO-7: a buy delivered to a payee proves the launch is not
  abandoned, spec v2.30 §3) needs them, and PR #144 does not index them: today the CTO monitor reads them itself
  (DR-S-23's two array filters). In the port:
  - `Transfer(address,address,uint256)` from every Portal 9 launch token (the launch's `token`, known from
    `Launched`), queried **by address only**, the launch tokens in chunks of 500 (`PORTAL9_EVENT_ADDRESS_CHUNK`,
    Appendix B.2), with topic0 = `Transfer`. **Never by topic alone**: `Transfer`'s topic0 is every ERC-20's, so a
    topic-only query returns the whole chain's transfers. A capped chunk (20,000 results) refuses the page with "lower
    `PORTAL9_EVENTS_PAGE_BLOCKS`" (§3.2);
  - `Swap` from Arc's PoolManager (`0x8366a39CC670B4001A1121B8F6A443A643e40951`, §4), for every Portal 9 pool, in
    **its own query per page**: address = the PoolManager, topic0 = `Swap`, topic1 = the launches' pool ids in chunks
    of 500. **It is never added to the singleton query**: an `eth_getLogs` topic filter applies to every address in the
    query, so a topic0 / topic1 filter there would drop every other singleton event. A capped answer refuses the page
    (§3.2);
  - both under the same page, cap and halt rules as the rest of the index (§3.2), and the CTO monitor reads the index
    instead of its own filters.
  - ERC-20 `Approval` and PoolManager `Initialize` stay unindexed.
  - Arc USDC's double `Transfer` (§3.2) concerns USDC, not launch tokens; it is unaffected.
- **Change:** the catalogue is "106 pairs over 18 contracts" at a pre-lane-removal source. Regenerate it from the new
  ABIs:
  - the vault's `Locked`, `Released` and `SurplusSwept` in;
  - the executor's `Locked` and `LockDeferred` out;
  - `DexFactoryKindCorrected` in;
  - the new topics for `Launched` (`uint16[4]` and `launcher` last, 20 data words, AF-121; §1.1) and the escrow's
    `Bound` (`uint16[4]`).
- Recount the number. The vault's `Locked` must never be confused with Portal 8's or the old executor's (§1.3).

### 3.6 DR-S-27: residual site Lows (Appendix B.5)

Builder-logged, not shown to M one by one. **Four are now fixed in the port, not inherited** (AF-95, CONFIRMED by M
2026-10-16: "the site is Potato's port, so it starts clean rather than inheriting known Lows"):
- **The opening buy's minimum** (Funds L2): `minTokensOut` = its quote less the site's slippage, with or without a dev
  lock (§2.1 item 3; AF-36).
- **CSP without `'unsafe-inline'`**: `script-src` uses a per-response nonce (`'nonce-…'`) and no `'unsafe-inline'`. PR #144 keeps `'unsafe-inline'` because of its inline scripts and
  says a nonce "would force every page dynamic" (`[SITE] ark-web/next.config.js:3-8`, `:18`). The port accepts that
  cost. How (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9):
  - the CSP is set **per request in middleware**, with a **fresh random nonce of at least 128 bits** for each
    response, on `script-src 'self' 'nonce-…'` plus GA's origin (`https://www.googletagmanager.com`, as #144's
    `next.config.js:14`). **Never in `next.config.js` `headers()`**, which is static: a nonce there would be the same
    on every response, which is no nonce at all;
  - **every inline script carries the nonce** (the theme script, GA's init, page scripts, and Next's own, which
    take it from the request's CSP header);
  - `style-src` is unchanged (`'self' 'unsafe-inline'`, #144's `:19`).
- **HSTS on**: every response carries `Strict-Transport-Security` with **`max-age=31536000` at least** (one year).
  `includeSubDomains` only if every subdomain serves HTTPS. **No `preload`** without M (M's ruling, 2026-10-17): the
  preload list is hard to leave. PR #144 sets none (`[SITE] ark-web/next.config.js`, no such header).
- **The unwired WalletConnect dependency removed**: `@rainbow-me/rainbowkit` and `wagmi` (`[SITE]
  ark-web/package.json:23`, `:30`) are unwired (wallets are injected, `next.config.js:9-10`), and they carry the `ws`
  that `npm audit` reports as High. The port does not install them, nor `@tanstack/react-query` (`:24`), wagmi's
  companion, which no file in `ark-web/` imports. Its `npm audit` shows no High.

These carry over as known issues:
- USDC trades reserve no gas (L3);
- the creator signs an opaque digest (I1; resolved by DR-S-21's preview);
- public index routes have no rate limit (API-L3).

Potato's own audit of the port decides which of these three apply there (**OPEN: Potato**).

### 3.7 DR-OPS-27: supervisor and Railway defaults (Appendix B.5)

These are builder defaults:
- pass interval 60 s (5–3,600 s, at most a third of the max age);
- backoff 5 s doubling to 300 s;
- run timeout 600 s; shutdown grace 10 s; 100 pages per pass;
- a malformed indexer setting starts the site alone and reports `configError`;
- Railway's healthcheck stays `/`;
- `GET /api/portal9/service-health` returns 200 only when every index is healthy (its bearer: below);
- `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`.

They apply only if the port keeps the in-process indexer design (DR-OPS-26). **Alert on the health route**:
otherwise the indexes can stop silently (the DR-OPS-27 risk).

**One bearer token per surface, five in all** (AF-97, CONFIRMED by M 2026-10-16, **extended by M 2026-10-17** to
every surface that shares the token; DR-OPS-27 amended). In PR #144 one token, `PORTAL9_CLAIM_MONITOR_TOKEN`, gates
five surfaces, so one leaked token exposes all five:
- the anomalies JSON (`[SITE] ark-web/lib/portal9ClaimApi.ts:16`);
- the operator page, whose browser login exchanges the token for a session cookie MACed with it
  (`[SITE] ark-web/lib/portal9ClaimSession.ts:8-13`; `app/portal9/claims/monitor/page.tsx`);
- service health (`[SITE] ark-web/app/api/portal9/service-health/route.ts:10-16`);
- the caller-key debug route (DR-OPS-29: "the operator bearer (the claim monitor token)", `[SITE]
  ark-web/app/api/portal9/caller-key/route.ts:9`);
- the CTO monitor's JSON (DR-S-23, the follow-up PR, not built in #144: "behind the same `PORTAL9_CLAIM_MONITOR_TOKEN`
  gate", `[SITE] ark-web/tools/portal9-cto-monitor/README.md:10`).

In the port each surface has its own token variable:

| Surface | Token variable | Access |
|---|---|---|
| The anomalies JSON (`GET /api/portal9/claims/anomalies`, §3.3) | `PORTAL9_CLAIM_ANOMALIES_TOKEN` | bearer only, ≥ 32 characters (DR-S-12); the operator page's session cookie is refused here, as in #144 (M, 2026-10-06 (h)) |
| The operator page (the claim-monitor page, `/portal9/claims/monitor`) | `PORTAL9_CLAIM_OPERATOR_TOKEN` | the browser login and the session cookie's MAC key use this token only |
| Service health (`GET /api/portal9/service-health`) | `PORTAL9_SERVICE_HEALTH_TOKEN` | the detailed answer only. **The status code is public**: 200 or 503, with no body that names an index, a block, an error or a config value, answered **with or without the token** (a request with no `Authorization` header gets it, and so does an uptime probe). Only the detailed answer needs the token. The public answer is rate-limited or cached for a few seconds, so it cannot be used to drive the index reads |
| The caller-key debug route (`GET /api/portal9/caller-key`, DR-OPS-29) | `PORTAL9_CALLER_KEY_DEBUG_TOKEN` | bearer only, and still off unless `PORTAL9_DEBUG_CALLER_KEY=1` |
| The CTO monitor's JSON (DR-S-23; the follow-up PR, §6.2 O11) | `PORTAL9_CTO_MONITOR_TOKEN` | bearer only, when the CTO monitor is built |

The five are distinct secrets, none derived from another, each ≥ 32 characters (#144's
`PORTAL9_CLAIM_MONITOR_TOKEN_MIN_LENGTH`, `[SITE] ark-web/lib/portal9ClaimSession.ts:30`) and each rotated on its own.
A surface whose token is unset or too short answers 503, as in #144; it never falls back to another surface's token.
`PORTAL9_CLAIM_MONITOR_TOKEN` is retired: the port does not read it (§6.2 O17).

**The CTO operator page.** PR #144 also plans an operator page for the CTO monitor, beside its JSON (`[SITE]
ark-web/tools/portal9-cto-monitor/README.md:10`: "an operator page and a JSON endpoint behind the same
`PORTAL9_CLAIM_MONITOR_TOKEN` gate"). When the CTO monitor is built (§6.2 O11), that page gets **its own token**, a
sixth secret under the rules here: `PORTAL9_CTO_OPERATOR_TOKEN` (a proposed name, §5 "The inputs this spec describes,
by name"). It never reuses `PORTAL9_CTO_MONITOR_TOKEN` (the JSON's) or
`PORTAL9_CLAIM_OPERATOR_TOKEN` (the claim monitor's page).

**How every surface compares its token** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9; as PR #144 does: `[SITE] ark-web/lib/portal9ClaimSession.ts:31`,
`:41-45`; `[SITE] ark-web/lib/portal9ClaimApi.ts:16-19`):
- the configured token and the presented one are **printable non-space ASCII only** (`/^[\x21-\x7e]+$/`); a configured
  token of any other shape counts as unset;
- **both sides are SHA-256-hashed, then compared with `timingSafeEqual`**, so the time taken does not depend on the
  presented value's length or content;
- the check runs **before anything else** (no index read, no parsing of the request beyond the header);
- a token that is **unset or shorter than 32 → 503**; a **wrong or missing** one **→ 401** (service health: the table
  above; its public status code needs none);
- both answers are **`Cache-Control: no-store`**.

**The site refuses to start if any two of the five tokens are equal** (and the CTO operator page's, `PORTAL9_CTO_OPERATOR_TOKEN`, once it
exists), so one leaked value can never open two surfaces.

### 3.8 The product name is "Argus" (AF-33, S3)

The product is called **"Argus"** everywhere: the site, its copy, and the staged integration texts (`R2 J6`; the
standing rule). "ArgusPad" is not used. PR #144's staged DefiLlama and GeckoTerminal texts still say "ArgusPad", so the
port must rename every one it takes or submits (`[SITE]` at `b3fdee41`, under `ark-web/integrations/`):

| Text | "ArgusPad" occurs at |
|---|---|
| GeckoTerminal request | `geckoterminal/README.md:21`, `:29`, `:30` |
| DefiLlama fees adapter, user-facing methodology | `defillama/upstream/dimension-adapters/fees/arguspad/index.ts:649-651` (`Fees`, `Revenue`, `ProtocolRevenue`) |
| DefiLlama fees adapter, header and comments | the same file `:6` (also `arguspad.io`), `:17`, `:64`, `:155`, `:689` |
| DefiLlama TVL adapter, user-facing methodology and comments | `defillama/upstream/DefiLlama-Adapters/projects/arguspad/index.js:259` (`methodology`, twice); comments `:6`, `:67`, `:238` |
| Fee arithmetic and staging script | `defillama/portal9Fees.ts:1`; `defillama/stage.sh:2` |
| Integrator notes | `INTEGRATOR_NOTES.md:1`, `:7`, `:13`, `:81` |

The lowercase `arguspad` in the adapters' folder names (`fees/arguspad`, `projects/arguspad`), in their cache key and
in their error prefixes is DefiLlama's existing listing identifier for Portals 3–8, not text a user reads as the name.
Renaming it is a listing change on DefiLlama's side, and nothing here rules it (§6.2 O16).

## 4. The Uniswap v4 protocol fee disclosure (C9; spec §15)

**The facts** (spec §0.22 D, C9; DISCLOSURES D-1's facts table at `59143672`; read live 2026-10-12; owner M):
- Arc's PoolManager is `0x8366a39CC670B4001A1121B8F6A443A643e40951`
  (`docs/portal9/deploy/portal9-deploy-config.json:142`).
- It had no protocol-fee controller at the fork pin 23,926,200. Its owner set one at block **24,430,314**
  (2026-10-05 18:10 UTC): **`0x2f2bd3F43880b9644211f16d861b0672aaB23782`**, a contract of 3,481 bytes.
- **That controller is not Argus's**, and Argus cannot prevent it (spec §15 "Uniswap v4 protocol fee").
- Between blocks 24,430,314 and 24,730,313 it emitted 19 `ProtocolFeeUpdated` on Arc pools, at 125 to 1,000 pips per
  direction (1,000 = 0.1%, the v4 maximum). Which pools those 19 were is not established.
- Blocks 24,730,314 → 25,673,989 were **verified on 2026-10-12** (session (ad)): 3 more `ProtocolFeeUpdated`, 22 in
  all, at 400–500 pips, **none on a Portal 9 or Portal 8 pool** (all three are hookless static-fee pools; Portal 9 is
  not deployed). The keeper's read of 2026-10-12 found **all 6,227 Portal 8 pools at protocol fee 0**, and among all
  221,828 v4 pools on Arc 22 with a non-zero fee, all unhooked (keeper `docs/p8-protocol-fee-2026-10-12.json` and
  `docs/FOLLOWUP_2026-10-12.md` Part C, on `portal9/keeper-followup`). (D-1's own line 38, "the range 24,730,314 → head
  is unverified", predates that row; R2-S-10. AF-38 restates it in `DISCLOSURES.md` as 25,673,990 → head, which is
  the range still unverified; that edit is on the vesting-vault line, not here.)
- It can set a fee on any pool, a Portal 9 pool included, at any time.

**What it does to a Portal 9 trade.** This was measured on a Portal 9 EURC pool with a 1,000 / 1,000 fee
(`contracts-portal9/test/p1d/fork/ArgusV6P1dFork.t.sol:687-700`, `test_fork_v4ProtocolFee`):
- **On a buy, the fee is paid on top of the creator's tax.** The tax is unchanged and the buyer gets fewer tokens
  (≈ 0.096% fewer in the measured case).
- **On a sell, it shrinks the creator's tax base.** The fee is taken in the launch token, so the quote leg is smaller,
  and with it the tax (2,476,288 → 2,471,340) and the seller's proceeds.
- The hook owns only the LP fee, which stays 0 (R-HOOK-1). A protocol fee is outside its control (spec §15, v2.29
  note).

**The disclosure.** §15 said "Monitor it, and disclose it if it is ever enabled on Arc", and it is now enabled. M ruled
on 2026-10-12 (C9) that the site discloses it ("disclose and monitor"). **The wording below is final**: D-1 of
`docs/portal9/DISCLOSURES.md` on `portal9/vesting-vault` (added in `7a047eeb`, read at `256b3821`; re-read 2026-10-13 at
`59143672`: the 11 quoted lines are byte-identical, the 2026-10-12 update `96fb5094` changed only the facts table). It is
not at this commit. Quoted verbatim;
DISCLOSURES.md lets the site shorten a text but it "must keep its facts". Do not write your own wording.

**D-1. Uniswap's protocol fee is switched on for Arc** (final text, verbatim):

> Portal 9 pools run on Uniswap v4. Uniswap v4 has its own "protocol fee", which Argus does not control and cannot
> turn off. On Arc it is switched on: since 5 October 2026 a fee controller can charge up to 0.1% of each swap, per
> direction, on any Uniswap v4 pool on Arc, including Argus pools. It has already set fees between 0.0125% and 0.1% on
> some Arc pools. If it sets one on a Portal 9 pool:
> - **when you buy**, the protocol fee is charged on top of the token's buy tax: you receive slightly fewer tokens
>   (about 0.1% fewer at the maximum), and the creator's tax is unchanged;
> - **when you sell**, the protocol fee is taken from the tokens you sell before the swap, so you receive slightly
>   less, and the tax paid to the creator and holders is slightly smaller.
>
> The protocol fee is collected by that fee controller, not by Argus, the creator or holders. Argus monitors Arc for
> protocol-fee changes on Portal 9 and Portal 8 pools.

**What the last sentence rests on** (R2-S-5): the keeper's C9 watch as fixed after audit round 2 (PR #152,
`portal9/keeper-followup`, commit `fd0ed239`; `keeper/HANDOFF.md` row C and the alert catalogue). It:
- watches **Portal 9 pools** (every recorded or quarantined launch) **and Portal 8 pools whatever the P8 crank mode**:
  with the P8 module OFF a read-only watcher discovers the Portal 8 launches from `p8.yaml`'s `portal` / `fromBlock`;
  without those the critical `c9:p8-unwatched` fires. It runs before the first Portal 9 launch exists;
- **checks every pool when the keeper first learns it**: the pool's current protocol fee is read from the PoolManager's
  slot0 and a non-zero fee is a critical alert; an update seen before its pool was recorded is kept and announced once
  the pool is recorded;
- raises a critical alert on every `ProtocolFeeUpdated` for those pools (a reset to 0 included) and on every
  `ProtocolFeeControllerUpdated` (D-1's monitoring line);
- states at startup and on its `/status` (`c9`) which pool sets it watches and how many pools.

It runs inside the keeper's Portal 9 monitor, so it watches only while the keeper runs with the P9 module on, and its
Portal 8 half holds only with a `p8.yaml` whose params find the Portal 8 launches. **The site publishes D-1's last
sentence only while the keeper's `/status` `c9` shows all four of** (re-audit RA-S-2, M 2026-10-13; audit R2-S-5):
- `c9.watching: true` (the P9 module is on; with it off the keeper raises the critical `c9:not-watching`, re-audit
  RA-K-2);
- a Portal 8 source: `c9.p8.source` is `p8-module` or `p8-read-only-discovery`, not `none` (otherwise the critical
  `c9:p8-unwatched`, which since re-audit RA-K-5 also fires when the params name no Portal 8 contract or find no
  launch);
- a complete census: `c9.p8.census.complete: true` (seen = `launchCount`);
- **every known pool fee-read: `c9.feeRead.pending == 0`** (AF-38, `R2 J6`; ruled, a fix). This condition was in
  the re-audit's recommendation (RA-S-2: "`feeRead.pending: 0`", `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md:213`
  on `portal9/keeper-followup`) and was dropped when the gate was written. The keeper reads newly known pools' fees
  1,000 per monitor pass, and `c9.feeRead.pending` counts the ones not yet read (`keeper/HANDOFF.md:63-64` at
  `f2c99fbc`). Until it is 0, a pool already carrying a fee may not have been checked.

Check it before publishing, and again whenever the keeper's P9 or P8 configuration changes (a redeploy, a module
mode switch, a `p8.yaml` edit). The keeper build that has these states is `portal9/keeper-followup` from `0aa8924c`
(PR #152).

**Where the site shows it** (each place is tied to the spec item it extends). The final placement is set with the text
in DISCLOSURES.md, which gives the text for "the site and the launch docs" but names no page. The places below are
this spec's proposal (**OPEN: M / Potato**):

| Place | Why there | Content (final text: D-1 above) |
|---|---|---|
| **Trade panel, buy and sell** | Spec §8.1 "Trading UI": the panel "shows the trade's tax and the surcharge schedule". The protocol fee is part of a trade's cost | buy: may be charged on top of the tax; sell: may reduce what the seller receives and the creator's tax |
| **Launch form, at the tax settings** | The creator sets the taxes (spec §8.1 "Launch UI"), and a sell-side protocol fee shrinks the creator's tax base | the creator-side effect |
| **Token page fee details** | Where the taxes are shown to holders | the same two lines |

**Optional live read** (**OPEN: Potato / M**). The monitoring itself is the keeper's (above; DISCLOSURES.md D-1
"Monitoring (owner: the keeper)"). The site could read the pool's current fee with the periphery
**`StateView.getSlot0(poolId)`** (Arc `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b`, as PR #144 already does: `[SITE]
ark-web/lib/v4.ts:52`, `ark-web/lib/portal9Trade.ts:135`, `:362`), which returns `(sqrtPriceX96, tick, protocolFee,
lpFee)` with `protocolFee` packed as `oneForZero << 12 | zeroForOne` in pips; or with
`PoolManager.extsload(keccak256(abi.encode(poolId, 6)))`, protocolFee = bits 184..207 of the word (as the keeper does:
`keeper/src/modules/p9/monitor.ts` `slot0Slot` / `protocolFeeOfSlot0`). **There is no `PoolManager.getSlot0`**:
v4-core's `getSlot0` is the `StateLibrary` over `extsload`, and the fork test uses it through `using StateLibrary for
IPoolManager` (`contracts-portal9/test/p1d/fork/ArgusV6P1dFork.t.sol:12`, `:95`, `:714`); a call to the PoolManager
reverts (R2-S-6). `PoolManager.protocolFeeController()` is a real view (`:708`, `:726`). The disclosure must not depend
on the read: a fee can be set at any time.

## 5. ABIs and addresses

**The regeneration window (C1) has run** (stale-list items 1–2 of audit round 2):
- **ABIs: vendored.** The 12 ABIs the keeper speaks (Portal, LaneExecutor, Escrow, Token, FeeRouter, TakeoverDesk,
  TaxHook, QuoteRegistry, CreatorRegistry, IdentityClaims, LineControl, VestingVault) are vendored at `e8faa2af` in
  `keeper/abi/p9/` on `portal9/keeper-followup` (first at `96fb5094`; re-vendored at `e8faa2af`, the R2-C-2 reserve,
  every ABI and `PINS.json` byte-identical), with `PINS.json` (486 pins: 386 function selectors and 100 event
  topics, **no errors**) and `SOURCES.json` (per-file sha256 and first-party source hashes). `59143672` has the same
  `contracts-portal9/` as `96fb5094`; `e8faa2af`'s `src/` differs from both only in the TaxHook's reserve constant. That
  was the source until run A5; since run C6 it is not (it predates AF-121): take every ABI from the build of the
  deployed commit, as below ("The ABIs after run C6"), and never from PR #144.
- **Predicted addresses:** the local `.anvil` file is regenerated (`91e262cc`): at `59143672` it names `VestingVault`
  (lines 19, 40) and no `lockVault`. It was regenerated again for the 204,000 reserve (`7735dfd6` on
  `portal9/vesting-vault`: the HookFactory's predicted address moved). It serves the local rehearsal only.
- **Production addresses** come from the mainnet manifest, which exists only after deploy. That is what remains.

**The build changed after the regeneration (run C6, 2026-10-19; the deploy-scripts report
`docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §10-§12 on `portal9/audit-final-1`, read at `45f3f996`).** Runs A5
(AF-100…AF-103), A5b (AF-120) and A5c (AF-121, AF-122) changed the Portal, LaunchMath, the TakeoverDesk, the Zap,
the factories' parameter names and the comments of `ArgusV6Types.sol`; with `bytecode_hash = "ipfs"` that moves the
metadata, and so the CREATE2 address, of every contract importing them. Report §12's predictions (the **rehearsal**
config, its Safe `0xA9BF19e95cD5a03ab4E7D8aa0b7f4F7e357395c5`; `tools/portal9-deploy predict`, run A5c) move **every contract but the
VestingVault**, whose address is unchanged (it imports neither file). So:
- **No Argus line address in this spec is a production value** (Arc's own, which are, are listed below: "The chain
  and Arc's fixed addresses"), and this spec quotes none of report §10-§12's rehearsal predictions: they are keyed on
  the rehearsal Safe and are not the mainnet's. The `.anvil` set was regenerated by run A6 on `portal9/audit-final-1`
  (`3135b845`, from a full rehearsal of `45f3f996`'s build; AF-112 DONE): at `3fe7f7b7` its `.line.VestingVault` is
  unchanged and its `.line.LaunchMath` is `0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`, the production prediction
  below (LaunchMath has no constructor arguments, so its address does not depend on the Safe). It is still the local
  rehearsal's only. This branch's own copy (above, and §1.3 "Address") is older (AF-132: replaced at the merge).
- **Production addresses stay "filled at deploy"**: every `.line.<Name>` and `.portal.address` from the mainnet
  manifest, checked as below. The one production value report §12 gives is **LaunchMath**'s,
  **`0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`** (the production salt and deployer, run A5c's build; run A5 had
  `0xf7051538CcCB7225048c97A5aDBDC08733c84497` and run A5b `0x4D6BdAcCC1FdcD5C8626367E4F2C62fD0Edf96b9`, both superseded). It is a prediction from the build at
  `45f3f996`: it holds only if that is the deployed build, and the manifest's `.line.LaunchMath` remains the
  source; a manifest value that differs from it means another build was deployed, which the code-hash and wiring
  checks below must then confirm.
- **Code hashes.** None changes this spec's rule: the Portal's code hash is recorded from the chain after the deploy
  checker passes (it carries constructor immutables and moved with every build, so no value is given here); the
  checker pins the vault's runtime code against a local build (DEPLOY-16), and the VestingVault's bytecode is
  unchanged by runs A5-A5c (its predicted address did not move).

**The chain and Arc's fixed addresses** (run C7; read at `3fe7f7b7`, the deploy config
`docs/portal9/deploy/portal9-deploy-config.json` and `contracts-portal9/script/Portal9ArcConstants.sol`):
- **Chain ID `5042`** (Arc mainnet): the config's `chainId` (`:5`), pinned as `CHAIN_ID` (`Portal9ArcConstants.sol:13`);
  the deploy scripts refuse any other (`script/Portal9DeployBase.sol:253`, `:829-834`). Every digest and EIP-712 domain the
  site builds names it: the launch digest's `chainId`, the USDC EIP-3009 domain and the Permit2 domain (§3.1;
  Appendix B.1, where PR #144's fingerprint already requires chain 5042).
- **Universal Router `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1`**: the config's `addresses.universalRouter`
  (`:144`), pinned as `UNIVERSAL_ROUTER` (`Portal9ArcConstants.sol:22`) and required equal to it by the deploy scripts
  (`Portal9DeployBase.sol:837`); the Portal's immutable `universalRouter()` (`src/ArgusV6Portal.sol:103`, set in the
  constructor). The site's router is this address, and the trade path refuses a market whose Portal's
  `universalRouter()` differs (Appendix B.7).
- **PoolManager `0x8366a39CC670B4001A1121B8F6A443A643e40951`**: `addresses.poolManager`, `POOL_MANAGER`
  (`Portal9ArcConstants.sol:20`); §3.5, §4.
- USDC `0x3600000000000000000000000000000000000000` and Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3` are
  constants of the contracts (`src/ArgusV6Portal.sol:93`, `src/libraries/ArgusV6LaunchMath.sol:96-97`; Appendix B.6).

**Addresses.**
- Take each one from the manifest, `.line.<Name>`, with the names of `deploy.order`
  (`59143672:docs/portal9/deploy/portal9-deploy-config.json:808-827`): LineControl, QuoteRegistry, FeeRouter,
  **VestingVault**, LaneExecutor, IdentityClaims, CreatorRegistry, TakeoverDesk, TokenFactory, PartsFactory,
  HookFactory, the three readers, BasketFactory, Zap, **LaunchMath**, and Portal (`.portal.address`).
- The Zap's address is taken only from `.line.Zap` (spec §0.18 item 7; DR-S-18). Treat every line address the same
  way: a copy of the manifest, checked against the Portal's wiring. Every Zap call, buys included, carries a gas limit of at
  least `PORTAL9_ZAP_MIN_GAS` = 2,300,000 (DR-C-95, §1.7).
- The mainnet manifest exists only after deploy (`POTATO_HANDOFF.md`, "Mainnet deployment manifest").

**The Portal is pinned by address and code hash, checked at startup** (AF-31, `R2 J6`; ruled, a fix).
- Today an environment copy of the Portal's address (`NEXT_PUBLIC_PORTAL9_ADDRESS`, Appendix B.6) is checked only
  against the Portal's own wiring. A wrong Portal passes that check, because it vouches for itself.
- **The rule.** The Portal's address is the manifest's **`.portal.address`**, the key the deploy scripts read
  (`e1fac943:contracts-portal9/script/CheckPortal9.s.sol:492`, `CanaryPortal9.s.sol:227`,
  `DeployPortal9Portal.s.sol:67`) and PR #144's parser reads (Appendix B.6). At startup, and again whenever the config
  is reloaded, the site reads `eth_getCode` at that address and refuses to start unless `keccak256` of that code
  equals the pinned Portal code hash. Every other line address is then checked against that Portal's wiring, as
  above.
- **The pinned hash is a deploy input.** It is recorded **from the chain** once the deploy checker has passed, and it
  is approved with the rest of the site's config. This spec gives no value. The Portal's runtime code carries its
  constructor's immutables, so the hash is taken from the deployed code, not from a build alone. (The checker pins
  the **vault's** runtime code hash differently: against a local build of `ArgusV6VestingVault` with the same
  constructor argument, the Safe, DEPLOY-16: `e1fac943:contracts-portal9/script/CheckPortal9.s.sol:184-188`. The
  Portal's hash is recorded only after that checker has passed.)
- An environment address that differs from the manifest's is refused. It is never preferred.
- **The browser gets the Portal's address only from the checked source** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9): either the server serves it after
  the code-hash check above, or the build reads the same manifest and runs the same check at build time. A bundle
  whose inlined address (`NEXT_PUBLIC_PORTAL9_ADDRESS`) differs from the checked `.portal.address` is refused: the
  server compares them at startup and does not serve such a bundle.

**Endpoints: official Arc only** (AF-32, `R2 J1`, `J6`; the standing rule; ruled).
- **RPC.** The browser and the site's reads use the official Arc RPC, `https://rpc.mainnet.arc.io`. It is the only
  official RPC: the dRPC endpoint that spec v2.30 §0.21 item 2c and register DR-D-11 (u) list as I9a's second official
  RPC is **retired** (M, 2026-10-16; AF-118), and the site names or uses it nowhere. The DR-S-02 second endpoint
  (`PORTAL9_INDEX_CONFIRM_RPC_URL`), when set, is **`rpc.mainnet.arc.io` or the pinned paid node, whichever the
  primary is not** (register DR-S-02, its (am) update, on `portal9/audit-final-1` at `3fe7f7b7`): the index primary,
  `PORTAL9_INDEX_RPC_URL`, is the paid node (below), so the second endpoint is `https://rpc.mainnet.arc.io`. #144
  refuses a second endpoint equal to the primary (`[SITE] ark-web/tools/portal9-indexer/endpoints.ts:29`). (Run C5
  wrote "is the pinned paid node"; corrected in run C7. §6.2 O13.)
- **The index RPC is the paid node** (`PORTAL9_INDEX_RPC_URL`; DR-OPS-28 said "paid or keyed"). Free endpoints refuse
  or rate-limit the 9,000-block pages (§3.2). The paid node's URL is a deploy input (Potato), held in the server's
  environment, and never printed or sent to the browser.
- **Explorer.** Transaction, token and address links go to `https://arc.etherscan.io`, the explorer where the line is
  verified (spec v2.30 §8.4c, "Etherscan (arc.etherscan.io)"). **Decided (M, 2026-10-17; recorded in
  `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §3.2 row 10 on `portal9/audit-final-1`; §6.2 O19):** it matches the
  I11 verification ruling, under which the Etherscan team verifies the contracts after a one-time handover
  (`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md:234` on `portal9/audit-final-changes`; AF-75).
- **Dropped everywhere: `rpc.arc-scan.org` / `arc-scan.org` and `arc.drpc.org`.** This spec names them only to say
  that they are dropped. **The port must drop them from every PR #144 file it takes.** At `b3fdee41` they occur in 41
  files under `ark-web/`, among them `lib/arc.ts:16-17` (the chain's default RPC and its "Arcscan" explorer),
  `lib/rpcEndpoints.ts:39`, the `app/api/{candles,holders,live-prices,trades}/route.ts` fallbacks, the explorer links in
  `app/create/portal9/Portal9LaunchForm.tsx:396`, `:405` and `app/portal9/token/[address]/*.tsx`, and `DEPLOYING.md:154`,
  `:299`, `:325` (list them with `git grep -l -e 'arc-scan\.org' -e 'arc\.drpc\.org' origin/codex/argus-portal9-site --
  ark-web`). A copied file with no endpoint of its own falls back to nothing, never to a public default.
- **The host allowlist, enforced at startup and at build** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9; matching the keeper's AF-26b,
  `6ef4bfaf:keeper/HANDOFF.md:235`, `f989f13d`). The site refuses any RPC URL whose host is not
  `rpc.mainnet.arc.io` or the pinned paid-node host (a deploy input, §6.2 O18; host only, like the keeper's
  `operations.json` `rpc.paidNodeHosts`; held in `PORTAL9_RPC_PAID_NODE_HOSTS`, a proposed name, below). That covers every URL it is given, **the overrides
  included**: PR #144's `NEXT_PUBLIC_ARC_RPC_URL` (`[SITE] ark-web/lib/arc.ts:16`, inlined into the browser bundle,
  so it is checked at build) and `ARC_RPC_URL` (`[SITE] ark-web/lib/rpc.ts:42`, `lib/rpcEndpoints.ts:38`), as well
  as `PORTAL9_INDEX_RPC_URL` and the DR-S-02 second endpoint, `PORTAL9_INDEX_CONFIRM_RPC_URL`. The refusal names the
  variable and the host, never the URL (a paid node's URL carries its key).

**The inputs this spec describes, by name** (run C7). Where PR #144 has a variable, the port keeps its name. Where it
has none, the name below is **proposed**: Potato may rename it, and the spec's rules follow the input, not the name.

| Input | Variable | Name from | Rules |
|---|---|---|---|
| The vesting vault's address (§1.3; §7 X15) | `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS` | **proposed**, in #144's pattern (`NEXT_PUBLIC_PORTAL9_CREATOR_REGISTRY_ADDRESS`, `…_EXECUTOR_ADDRESS`, `…_TAKEOVER_DESK_ADDRESS`, `…_ZAP_ADDRESS`; Appendix B.6) | read per request on the server, as #144 reads the others; must equal the manifest's `.line.VestingVault` and the Portal's wiring slot 7 (`PortalWiring.vestingVault`), checked as every line address (above) |
| The paid-node host allowlist (above) | `PORTAL9_RPC_PAID_NODE_HOSTS` | **proposed** (the keeper's key is `operations.json` `rpc.paidNodeHosts`) | server-only; host names only (no scheme, port, path or key), comma-separated, lower-cased and trimmed; empty = only `rpc.mainnet.arc.io`; checked at startup and at build |
| The DR-S-02 second endpoint (§3.2; §6.2 O13) | `PORTAL9_INDEX_CONFIRM_RPC_URL` | **#144's**, not proposed: `[SITE] ark-web/DEPLOYING.md:249`, `ark-web/tools/portal9-indexer/endpoints.ts:25-29`, `ark-web/lib/serverRpcEnv.ts:15`; register DR-S-02 | server-only; off by default; must differ from `PORTAL9_INDEX_RPC_URL` (#144 refuses an equal one, `endpoints.ts:29`); with the paid node as the primary, it is `https://rpc.mainnet.arc.io` (register DR-S-02 (am), "Endpoints" above); under the host allowlist |
| The site's copy of the keeper's webhook file (§3.3 (b)) | `PORTAL9_ALERT_WEBHOOK_FILE` | **proposed** (the keeper's key is `operations.json` `webhookFile`) | server-only, never `NEXT_PUBLIC_`; the **path** of a JSON file in the keeper's webhook shape, never the JSON or URL inline; validated as the keeper's `validateWebhook` at startup (§3.3) |
| The add-on's four addresses (§2.6.7; not set until the Safe enables it) | `NEXT_PUBLIC_PORTAL9_ADDON_RECORDER`, `NEXT_PUBLIC_PORTAL9_ADDON_PRICE_FEED`, `NEXT_PUBLIC_PORTAL9_ADDON_RECORDED_READER`, `NEXT_PUBLIC_PORTAL9_ADDON_SAFE_READER` | **proposed** (#144's pattern ends in `_ADDRESS`; Potato may keep that) | all four or none; each checked against the registry's `priceVenues` and `priceReader`, its own wiring and its code hash (§2.6.7) |
| The add-on's predicted file and M1 routes (§2.6.5, §2.6.7) | `PORTAL9_ADDON_PREDICTED_FILE`, `PORTAL9_ADDON_ROUTES_FILE` | **proposed** | server-only paths; the production file, never `.anvil` |
| The CTO operator page's token, the sixth (§3.7) | `PORTAL9_CTO_OPERATOR_TOKEN` | **proposed** | as the five (§3.7): ≥ 32 characters, distinct from every other token, never `PORTAL9_CTO_MONITOR_TOKEN` or `PORTAL9_CLAIM_OPERATOR_TOKEN`; only once the CTO operator page is built |

**ABIs the site needs** (contract-side: what §1–§4 call or decode):

| Contract | Why | New since PR #144 |
|---|---|---|
| `ArgusV6Portal` | `launch`, `launchWithPermit`, `previewTerms`, `isReserved`, `launches`, `isPortal9Launch`, `Launched`, `OpeningBuy`, `Wired`, errors | new selectors, `DevLock`, `uint16[4]`, new errors; **run C6:** `Launched` with `launcher` (20 data words, topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`), `ContractLauncherWithoutWallet` in, `BundleCrossedTheBond` out (§1.1, §1.5): take this ABI from the build at `45f3f996`, not from the vendored set at `e8faa2af`, which predates both. **The Portal ABI carries no `DevLockTransferFailed` and no vault error**: the launch decoder merges the Portal ABI, the vault ABI and LaunchMath's error (Appendix A) |
| `ArgusV6LaunchMath` | `launchDigest` (view), `DevLockTransferFailed` (`0x5f0c9684`) | the error; `launchDigest` over the new `p`. **Not vendored**: from the contracts build |
| **`ArgusV6VestingVault`** | §1.3 in full | **new** |
| `ArgusV6LineControl` | `launchesPaused`, `launchFee`, events | `DexFactoryKindCorrected` |
| `ArgusV6CreatorRegistry` | `identityKeyOf`, `payeesOf`, `configOf` | vendored |
| `ArgusV6TakeoverDesk` | `IdentityLaunchNotTakeoverEligible` | the error |
| `ArgusV6TaxHook` | `bonded`, the bond events, `BOND_READ_GAS` | vendored (`BOND_READ_RESERVE` is `internal`, so it is not in the ABI: use the named value, §0) |
| `ArgusV6LaneExecutor` | the index | vendored; lock-lane items removed. `bucketState`'s outputs are **unnamed** in the vendored ABI (`(uint32,uint32,uint32,uint64)`, the implementation's `returns`); the names `(levelBuy, levelLiq, bucketBlock, cap)` come from `IArgusV6LaneExecutor`: read by position. `laneBudget` is on the **Escrow** ABI, not the executor's |
| `ArgusV6Escrow`, `ArgusV6IdentityClaims`, `ArgusV6QuoteRegistry`, `ArgusV6FeeRouter`, `ArgusV6Token` | as PR #144 uses them (§3, Appendix B) | vendored: `alloc` arity, `Bound` topic |
| `ArgusV6Zap`, `ArgusV6Basket`, `ArgusV6BasketFactory`, the token / parts / hook factories, the three readers | as PR #144 uses them | **not vendored**: from the contracts build at the deployed commit |
| **The add-on:** `ArgusV6V4PriceRecorder`, `ArgusV6V4RecordedTwapReader`, `ArgusV6SafePriceFeed`, `ArgusV6SafePriceReader` | §2.6 | **new**, not in the line: from the add-on's build at the deployed commit (`contracts-portal9-addon/out`, today `da459cd1`); selectors §2.6.1, checked by `recompute-selectors-c9.py` |
| Uniswap v4 periphery `StateView` | `getSlot0` (§4, optional) | — |
| Uniswap v4 `PoolManager` | `protocolFeeController`, `extsload` (§4, optional). It has **no** `getSlot0` (R2-S-6) | — |

**Pin them.** The site must refuse to start when an ABI's selectors or topics do not match the pins in §1.4 and §1.3.
Every §1.3 / §1.4 value matches `keeper/abi/p9/PINS.json`. **`PINS.json` pins no errors**, so Appendix A's selectors are
pinned nowhere upstream: the site pins them itself, computed from the ABIs of the deployed commit's build (below),
never typed by hand.
PR #144's own pinning is in §3 and Appendix B.

**How the selectors were computed** (audit round 2, R2-S-2; 2026-10-13). Every selector and topic in this file and in
Appendices A and B (54 distinct values, the historical "was" values included; 55 checks, since the Portal's
`ZeroAddress` and the vault's share `0xd92e233d`; corrected by re-audit RA-S-4, the earlier "52 values, 54 checks" was
wrong) was recomputed with viem 2.56.0
(`toFunctionSelector`, `toEventSelector`, `keccak256`):
- ABI items from the vendored ABIs at `origin/portal9/keeper-followup` (`keeper/abi/p9/*.json`, read with `git show`);
- items that are not vendored from the Solidity text at `origin/portal9/vesting-vault` `59143672`: LaunchMath's
  `DevLockTransferFailed()` (`src/libraries/ArgusV6LaunchMath.sol:94`) and library `launchDigest` (`:189`; library
  selectors name a file-level struct by its name, `LaunchParams`), the tuple shapes of `LaunchParams` before the dev
  lock and before the lane removal, and the vault salt string.

Script: [`recompute-selectors.mjs`](recompute-selectors.mjs) (prints one line per value; nothing is built).
**Result: 52 values checked, 2 wrong, 1 missing, all fixed here**: Appendix A.3 `IdentityLaunchNotTakeoverEligible(address)` is
`0x6500431a` (`0xda817e19` was the no-argument form); Appendix B.1's plain-tuple `launchDigest` selector for the current
struct is `0xada931b5` (`0xd757df6e` was the pre-lane-removal struct's); Appendix A.2 lacked
`SafeERC20FailedOperation(address)` `0x5274afe7`. The other 50 were right.

**Re-run 2026-10-13 (re-audit window)**, against the local `portal9/keeper-followup` at `13e75aa9` (vendored ABIs
unchanged since `e8faa2af`): `{"checked":55,"wrong":0,"missing":[],"vaultErrorsInVendoredAbi":17,"pins":{"functions":386,"events":100,"other":0}}`.
Command: `ARGUS_REPO=. KEEPER_REF=portal9/keeper-followup VIEM=$PWD/keeper/node_modules/viem/_esm/index.js node
<path>/recompute-selectors.mjs` from a checkout of the repository (`VIEM` must be an absolute path: it is loaded with
a dynamic `import`). Ruling DR-C-95 adds a gas figure, not a selector: nothing new to recompute.

**Re-run 2026-10-19 (run C6), against the final contract build.** Source: `portal9/audit-final-1` at **`45f3f996`**,
its finished build `contracts-portal9/out` (each `src/` file's keccak in the Portal artifact's metadata equals that
commit's file; nothing built in this run). Every value was recomputed with **`cast sig`** (functions, errors) and
**`cast sig-event`** (events) over the canonical signature read from the `out/` ABI, each function also checked
against the artifact's `methodIdentifiers`; the historical "was" values and the vault salt from their text. Script:
[`recompute-selectors-c6.py`](recompute-selectors-c6.py) (`OUT=<…>/contracts-portal9/out python3 …`), which
supersedes `recompute-selectors.mjs` (its vendored ABIs predate AF-121, so its `Launched` row no longer holds).
**Result: 60 checked, 0 not matching after this run's edits; one value changed, one added, one removed:**
- `Launched` topic0 `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` →
  **`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`** (AF-121; §1.1, §6.1, §7 X6);
- new: `ContractLauncherWithoutWallet()` **`0x2be2bdbd`** (AF-101; §1.5, Appendix A.1);
- removed: `BundleCrossedTheBond()` (AF-100), absent from every ABI of the build;
- unchanged: `launch` `0x5c093a86`, `launchWithPermit` `0x4ec8cc7f`, `previewTerms` `0x78a639da`, `OpeningBuy`,
  library `launchDigest` `0xcd922998` (and the tuple form `0xada931b5`), the vault's 14 calls and views, 3 events and
  17 errors, the Portal's `BadDevLock`, `DevLockWithoutBuy`, `SafeCastOverflowedUintToInt`, `ZeroAddress`,
  `DuplicateWiredAddress`, LaunchMath's `DevLockTransferFailed`, the desk's `IdentityLaunchNotTakeoverEligible`, and
  every historical value.

**The ABIs after run C6.** The vendored set at `e8faa2af` (`keeper/abi/p9/`) predates run A5's build: its Portal ABI
has the old `Launched` and `BundleCrossedTheBond` and lacks `ContractLauncherWithoutWallet`, and its `PINS.json` pins
the old topic0. Take every ABI from the build of the contracts commit that is deployed (today `3fe7f7b7`, whose
`contracts-portal9/src/` is identical to `45f3f996`'s: `git diff 45f3f996 3fe7f7b7 -- contracts-portal9/src` is
empty), never from `e8faa2af`. **Run C7:** the keeper has re-vendored that build: keeper run B7, `d0c40dff` on
`portal9/audit-final-1-keeper` (`keeper/abi/p9/SOURCES.json` `"commit": "45f3f996070da561dccc3e6bba324cb7a66d2c42"`; its `PINS.json` pins the
20-word `Launched` and still no errors). It is a copy of the same build, not a second source: where the two differ,
the build rules.

## 6. Checklist for Potato, and the OPEN items that touch the site

**The contracts at the hand-off** (run C8, 2026-10-31). Since `f7618e8d` the hand-off tag is
**`portal9-audit-2026-10-30`** (commit `8cabeeb5` on `portal9/audit-final-1`; run A21). Its `contracts-portal9/src/` is
**identical** to `3fe7f7b7`'s (`git diff 3fe7f7b7 8cabeeb5 -- contracts-portal9/src` is empty), so nothing the site
reads changed: no ABI, address, selector, event or error. The ABIs were not regenerated in run C8; every `3fe7f7b7`
citation in this file holds at the tag. The commits between are runbook, rehearsal, test, register and audit-record
changes (runs A20, A21).

### 6.1 Checklist

Contracts and ABIs:
- [ ] Every ABI taken from the contracts build at the deployed commit (today `3fe7f7b7`, `src/` identical to
  `45f3f996`'s; the keeper's copy at `d0c40dff`, run B7, is the same build), never from the set vendored at
  `e8faa2af`, PR #144 or this commit's stale `.anvil` files (§5).
- [ ] Selectors pinned: `launch` `0x5c093a86`, `launchWithPermit` `0x4ec8cc7f`, `previewTerms` `0x78a639da` (§1.4).
- [ ] `Launched` topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (20 data words,
  `launcher` last, unindexed; AF-121; was `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c`); vault `Locked` / `Released` / `SurplusSwept` topic0s
  (§1.1, §1.3).
- [ ] `ContractLauncherWithoutWallet()` (`0x2be2bdbd`) decoded with its message; `BundleCrossedTheBond` dropped from the
  decoder and shown nowhere (§1.5, Appendix A.1).
- [ ] The event catalogue regenerated: executor `Locked`/`LockDeferred` out, vault events and
  `DexFactoryKindCorrected` in; DR-S-06's count recomputed (§1.8, §3.5).
- [ ] Every address from `.line.<Name>` of the mainnet manifest, `VestingVault` and `LaunchMath` included (§5); no
  rehearsal prediction (deploy-scripts report §10-§12) used as a production address; LaunchMath's predicted production
  address for the build at `45f3f996` is `0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`, the manifest's value rules
  (§5; run C6).
- [ ] The Portal pinned by the manifest's `.portal.address` plus its code hash (recorded from the chain after the
  checker passes), checked at startup and on every config reload; the site refuses to start on a mismatch, and an
  environment address that differs is refused; the browser gets the address only from the checked source, and a
  bundle whose inlined address differs is refused (§5; AF-31, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] Endpoints official only: RPC `https://rpc.mainnet.arc.io` (the only official RPC; dRPC retired, AF-118),
  `PORTAL9_INDEX_RPC_URL` the paid node, explorer links to `https://arc.etherscan.io`; `rpc.arc-scan.org`,
  `arc-scan.org` and `arc.drpc.org` dropped from every PR #144 file taken (§5 "Endpoints"; AF-32). At startup and
  at build, any RPC URL (`NEXT_PUBLIC_ARC_RPC_URL` and `ARC_RPC_URL` included) whose host is not
  `rpc.mainnet.arc.io` or the pinned paid-node host is refused, as the keeper's AF-26b (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9).
  No built-in `rpc.arc-scan.org` fallback, and none of the token page's six address links or the panels' transaction
  links on `arc-scan.org` (§7 X22; Andrew R6-4).
- [ ] The sign-in message names `argus.world`, and every signed-action route refuses an `Origin` other than
  `https://argus.world` (§7 X23; Andrew R6-4).
- [ ] The name is "Argus" everywhere, the staged GeckoTerminal and DefiLlama texts included (§3.8; AF-33).
- [ ] The DefiLlama adapter's Portal 9 branch reads four lanes (`alloc()` is `uint16[4]`), decodes the 20-word
  `Launched` for the launch fee, and is isolated, so a Portal 9 failure cannot blank Portals 3–8 (§7 X11; Andrew
  R6-2, Medium).
- [ ] Appendix A's error selectors pinned by the site itself, computed from the ABIs of the deployed commit's build,
  never from the set vendored at `e8faa2af` (`PINS.json` has no errors; §5 "How the selectors were computed").

Launch form:
- [ ] Four-share allocation with the exact dividend rule (§1.1).
- [ ] The `LaunchParams` encoder has `devLock` as field 15; the digest is rebuilt over it (§1.2, §2.1).
- [ ] The dev-lock toggle is disabled without an opening buy; off = `(0,0,0,0)` (§2.1).
- [ ] Share slider 1…10,000 bps; type (a) / type (b) controls; type (b) `firstUnlockAfter = cliff + interval` (§2.1).
- [ ] `checkSchedule` is called live and its revert blocks the signature (§2.1).
- [ ] The tranche preview uses R-VV-4 in the browser; amounts are labelled estimates (§2.1).
- [ ] The beneficiary = `openingBuyRecipient`, pre-filled, editable, reserved addresses refused (§2.1).
- [ ] The "fixed forever" warning is shown and acknowledged before signing (E4).
- [ ] The decoded permit preview shows the dev lock (DR-S-21).
- [ ] The whole launch is simulated before any signature (§8.1), and every simulation that gates a send uses the
  entry point that will be sent: `launch` for `launch`, the signed `launchWithPermit` for `launchWithPermit`, the
  exact Zap function for a Zap call, with the same arguments, sender and calldata; never one for the other (§2.1,
  §3.1 item 5; run C6).
- [ ] A `launchesPaused()` banner (§1.8).
- [ ] The form signs a **finite** `maxSeedQuote` (live seed × 1.02, or lower), never a larger typed value or
  `2^256 − 1` (§3.1 item 3; §7 X26; Andrew R6-4).
- [ ] The seed check is `seed <= maxSeedQuote` (and `fee <= maxLaunchFee`), at preparation and at send, for every quote
  but USDC; never the exact seed (§3.1 item 2; AF-30). For USDC, PR #144's equality is kept at send: a seed or fee
  that differs from the signed one refuses with "prepare again" (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9).
- [ ] Basket seeds: the "zap first" step (constituents, `Basket.mint`) before signing; then the exact Permit2
  approvals: the quote for `maxSeedQuote + openingBuyQuote`, USDC for `maxLaunchFee` when a fee is due (§3.1 item 3;
  AF-35).
- [ ] Defaults: `maxSeedQuote` = live seed × 1.02; `maxLaunchFee` = the on-chain launch fee at signing, exactly (§3.1
  item 3; AF-35).
- [ ] The opening buy's `minTokensOut` = its quote less the site's slippage, with or without a dev lock; never 0 when
  there is an opening buy (`openingBuyQuote > 0`); with no opening buy it is 0 and unused (`ArgusV6Portal.sol:498`).
  The quote taken **on the server through the paid node** by `eth_simulateV1` (the approvals, then the plain
  `launch(p)` with `minTokensOut = 0`, reading `OpeningBuy.tokensOut`), the pool math as the fallback; never a plain
  `eth_call`, never `eth_simulateV1` or `debug_traceCall` from the browser or through the relay (§2.1 item 3; AF-36,
  AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9); Andrew R6-3, run C8).
- [ ] A contract wallet (code at its address, an EIP-7702 delegation included) sending `launch` with a WALLET payout
  must give `payout.wallet`, which is the creator of record; SPLIT is not offered to it; IDENTITY unchanged (§2.1;
  J11, AF-119 (b), AF-101).
- [ ] Every address prediction (`predictToken`, `predictEscrow`, `predictLocker`, `hookInitCodeHash`, the mined hook
  salt, the token the simulation must return) uses the **address key**: the caller of `launch` or the permit signer,
  **never the payout wallet** (§2.1 "Creator of record and address key", §3.1 items 1 and 5; AF-120).

Token page and vault:
- [ ] "Dev supply locked" badge from the launch receipt's `Locked` (depositor = Portal) + `getLock` / `releasable` /
  `vestedAt`: locked at launch, **still vesting = `amount − vestedAt(id, now)`** (the only "locked" figure, and the
  % of 1B), **"available to release now" = `releasable`** shown apart, released; next unlock with the line that a
  release is a transaction anyone may send, never automatic; schedule; never "burn" (§2.2; R2-S-1, R2-S-13).
- [ ] Only the Portal-deposited lock of the launch transaction is the "dev lock"; any other lock of the token is
  labelled "third-party lock" and kept out of the badge (§2.2, §2.3; R2-C-4).
- [ ] The beneficiary's locks view: `locksOf` paginated; **release lock by lock** (`release(id)`), never `releaseMany`
  over a beneficiary's locks; simulate first (§2.3; R2-C-1).
- [ ] "Lock tokens" for any token: exact approve, `lock`, the `exclusionStatus` warning, the credited amount shown
  from `Locked.amount` (§2.4).
- [ ] "Lock tokens" warns, for any token but a Portal 9 launch token, that the Safe can sweep the locked amount of a
  double-entry-point token, and that rebase or reflection yield is surplus only the Safe can sweep; a launch
  token is detected with `Portal.isPortal9Launch(token)` (§2.4; AF-62, AF-63, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] "Launched by" = `Launched.launcher` (never `tx.from`, never `creator`); "Creator of record" = `Launched.creator`
  / the registry; the creator pages and CreatorRegistry views use the creator of record; a launch whose two differ
  shows both, the creator line marked as named by the launcher (§1.9; AF-121).
- [ ] "Apply for takeover" hidden while `identityKeyOf(token) != 0` (§1.6, §2.5).
- [ ] The takeover page shows each application's own fee and deposit (`applicationOf(appId).snap`), never only the
  desk's current fee, and its outcome; it has **Expire** (`expire(appId)`, anyone, after `appliedAt + snap.lapse`)
  and **Withdraw** (`withdrawRefund`, `withdrawRefundToken`, from `refundOf` / `refundAssetsOf`) (§2.5; §7 X24;
  Andrew R6-4).
- [ ] Before an applicant pays, and again after the fact: on a rejection the deposit is refunded and the fee (250
  USDC) is not (it goes to the router, `routerFeesOwed`); on expiry or cancellation both are refunded; those refunds
  are credited and withdrawn, not pushed; on an **approval** the rest of the deposit is **sent** to the applicant in
  the approval transaction (`ArgusV6TakeoverDesk.sol:215-216`), shown from `Approved`'s `burned` / `returned` /
  `fee`, with nothing to withdraw (§2.5; AF-119 (c), AF-102, DR-C-103; Andrew R7-1).

Trading and disclosures:
- [ ] `PORTAL9_BOND_READ_HEADROOM` = `BOND_READ_GAS + BOND_READ_RESERVE`, a named value, 804,000 (R2-C-2 ruled 2026-10-13, commit `b41aa913`) (§1.7).
- [ ] Universal Router routes through a Portal 9 pool use at most two hops (the Portal 9 pool first or last); a longer
  route is an accepted limit: it carries extra gas above the estimate or may revert, no loss (R2-C-2; DR-C-95, §1.7).
- [ ] Every Zap call, buys included, sent with gas = `max(estimate × 12/10 + headroom, PORTAL9_ZAP_MIN_GAS)`, a named
  value, 2,300,000 (DR-C-95, M 2026-10-13, option D; buys M 2026-10-14; §1.7); refused, never sent lower, if the launch
  gas ceiling is below it.
- [ ] Every launch-pool trade routed by the site itself (Universal Router, one or two hops), never through an
  aggregator (§1.7, Appendix B.7; AF-37).
- [ ] The protocol-fee disclosure in the trade panel, launch form and token page, with the final D-1 text
  (§4), published only while the keeper's `/status` `c9` shows `watching: true`, a Portal 8 source, a complete
  census and `feeRead.pending == 0`, re-checked on every keeper P9 / P8 config change (§4; R2-S-5, RA-S-2, AF-38).
- [ ] No "no base or pool fee" claim (X16) and no full opening-buy output shown as the recipient's (X17), the launch
  companion indexer reading the vault's `Locked` log from the launch receipt (X17, RA-S-1) (§7).
- [ ] The lanes panel reads four lanes; no lock-lane leftover (§7 X1, X5, X10; Andrew R6-4).
- [ ] The bond copy says a public swap latches only with the gas for the bond check, about 100,000 above its estimate;
  every Argus-site trade carries it (§1.7; §7 X25; Andrew R6-4).
- [ ] `NothingToRelease` worded from `getLock` (fully released, or nothing more until the next unlock) (Appendix A.2,
  RA-S-3).
- [ ] A live protocol-fee read, if any, through `StateView.getSlot0` or `PoolManager.extsload`, never
  `PoolManager.getSlot0` (§4).
- [ ] Every error in Appendix A decoded to a message.
- [ ] The RPC transport keeps a JSON-RPC error's `code` **and `data`** (and a `trace_call` revert's output as its
  `data`), so the router-floor quote (`V4TooLittleReceived`) and every revert in Appendix A decode in the browser; the
  quote tested through the real transport (`arcTransport`, `/api/rpc`, a node), never only through a scripted one
  (§7 X20; Andrew R6-1, High).
- [ ] The RPC relay counts **calls**, not requests, requires an `address` in every `eth_getLogs` filter, refuses state
  and block overrides, and keeps refusing `eth_simulateV1` and `debug_traceCall`; the opening-buy quote is taken on
  the server through the paid node (§2.1 item 3; §7 X21; Andrew R6-3, Medium).

Add-on quotes (§2.6; run C9; none of it before the Safe enables the add-on, and all of it harmless with the add-on off):
- [ ] The quote list from the index, confirmed by the registry's live views; each route entry's source by its `kind`: M3 "recorded
  Uniswap v4 price, {window} average", the band, the last sample's age; M1 "price set by the Argus Safe", its value and expiry; the
  TWAP kinds as today; an unknown kind or venue "Unrecognised price source" and disabled (§2.6.1, §2.6.7).
- [ ] `priceUsd` not ok: the quote disabled with the reason, decoded from each entry's own `read` at the same block; an RPC
  failure is never "price unavailable" (§2.6.2; needs X20).
- [ ] Existing launches keep their trade panel with no `priceUsd` gate; USD figures read "USD price unavailable" (§2.6.2).
- [ ] W1…W4 shown only after M's sign-off (§2.6.3; §6.2 O20).
- [ ] The preview shows the price used and `priceSourceHash`; `TermsChanged` told apart by re-reading the hash, with re-preview
  copy; `SeedTooExpensive` for a moved price; M1's expiry against the deadline (§2.6.4).
- [ ] A holder of Q trades on one hop; USDC ↔ Q ↔ L goes two exact-in hops, `SWAP_EXACT_IN` (`0x07`), `minHopPriceX36` empty, no
  price limit, `value` 0, one floor (§2.6.5).
- [ ] Q's key from `keyOf`, `launches` or the checked routes file; three hops, a native-counter leg and an unverified key refused
  (§2.6.5).
- [ ] The two-hop quote read from `V4TooLittleReceived(2^128 − 1, received)` by `eth_call`, tested through the real transport on
  hookless and hooked legs, buy and sell (§2.6.5; X20, X21).
- [ ] A basket with a v4-only constituent: no Zap; mint, redeem and one hop for holders, and the panel says so (§2.6.6).
- [ ] The four add-on addresses checked against `priceVenues`, `priceReader`, their wiring and code hash; a mismatch refused, "not
  enabled yet" tolerated; ABIs from the add-on's build; `recompute-selectors-c9.py` re-run when its commit moves (§2.6.7).
- [ ] The add-on's events in their own query, with its own cursor; `Sampled` not indexed; the adapter takes no USD from the add-on
  (§2.6.8).

Portable logic (§3):
- [ ] Launch authorization ported, with the new `p` encoding (§3.1).
- [ ] The getLogs split ported; the vault in the singleton query; pages up to latest − 32, not a "finalized" head
  (§3.2; AF-39).
- [ ] ERC-20 `Transfer` for launch tokens and PoolManager `Swap` for launch pools indexed, for R-CTO-7: `Transfer` by
  the launch tokens' addresses in chunks of 500, never by topic alone; `Swap` in its own query (the PoolManager,
  topic1 = pool ids in chunks of 500), never in the singleton query; a capped answer refuses the page (§3.5; AF-39,
  AF-94, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] The claim-monitor rules and the access rules ported; anomalies posted to the keeper's webhook, through the
  site's own server-only copy of the webhook file (`PORTAL9_ALERT_WEBHOOK_FILE`, proposed; never `NEXT_PUBLIC_`, never in the bundle, logs or errors),
  validated as the keeper's `validateWebhook`, sent as the keeper sends (https, `redirect: "error"`, 10 s, 1,900
  characters), each anomaly once by rule and claim `tx:logIndex`, retried, a 429's `retry_after` honoured; a first claim to
  a fresh recipient medium, 3 or more identities claiming to fresh recipients within any 3,600 s window critical,
  whichever order the claims are recorded in (on each fresh claim at `t`, look both ways over [t − 3,600, t + 3,600]
  and raise the burst for any qualifying window that contains it: the keeper's rule and `IDENTITY_BURST_*`
  constants, `849dc8d1:keeper/src/modules/p9/monitor.ts`); the severity scale low < medium < high < critical mapped to the webhook as info, warn,
  critical, critical, every high anomaly (`cold-key-claim` included) paged as critical (the dev team, 2026-10-17);
  the keeper's existing alerts relied on for pool liquidity and CTO inactivity (no second copy),
  while a claim may alert from both the keeper and the port (§3.3; AF-34, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] The cold-key flag and signer-log reconciliation owned by whoever runs the three independent signing services;
  reconciliation off until those services supply the logs and its two stated limits are closed (§3.3, §3.4; AF-34).
- [ ] **An input to the claim signing service** (Andrew, round 6, R6-5; run C8). This spec does not specify that
  service (it is run with the three independent signing services, §3.3, §3.4, §6.2 O8, O9); this is for its owner.
  `IdentityClaims.claim` takes up to `MAX_TOKENS_PER_CLAIM` = 50 tokens, and one identity inherits at most
  `MAX_CARRIED_FROM` = 4 keys through migrations, five keys in all, each adding an escrow read per token
  (`3fe7f7b7:contracts-portal9/src/ArgusV6IdentityClaims.sol:69-76`, `:188`). Arc caps a transaction at
  **16,777,216 gas** (`docs/portal9/POTATO_HANDOFF.md:89`, `:107`, AF-247, at `8cabeeb5`). Andrew's measurements
  (round 6; not re-measured here): a claim of more than about **36 tokens with five keys owed on every token** needs
  more than one transaction allows (40 tokens 18.0M, 50 tokens 22.5M); the common shape, 50 tokens on one key, needs
  10.0M and is fine. So the service **splits such a claim into two transactions** (two claims, each with its own
  nonce and signatures) and **simulates each, with a gas estimate under 16,777,216, before signing**. #144's relay
  preflight accepts 1–50 tokens and simulates, but checks no gas against the cap (`[SITE]
  ark-web/lib/portal9IdentityClaim.ts:36-39`, `:107-125`): the port's preflight adds that check.
- [ ] DR-S-27's four fixed Lows done in the port: the opening-buy minimum, CSP with nonces and no `'unsafe-inline'`
  (set per request in middleware, a fresh nonce of ≥ 128 bits, never in `next.config.js` `headers()`; every inline
  script nonced), HSTS on (`max-age` ≥ 31,536,000; `includeSubDomains` only if every subdomain is HTTPS; no
  `preload` without M), no WalletConnect dependency and no `@tanstack/react-query` (so no `ws` High); the other three
  triaged (§3.6; AF-95, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] Five bearer tokens, one per surface, distinct, each ≥ 32 characters, none falling back to another (§3.7; AF-97,
  M 2026-10-16, extended 2026-10-17):
  - [ ] the anomalies JSON: `PORTAL9_CLAIM_ANOMALIES_TOKEN`, bearer only;
  - [ ] the operator page: `PORTAL9_CLAIM_OPERATOR_TOKEN` (login and session MAC key);
  - [ ] service health: `PORTAL9_SERVICE_HEALTH_TOKEN` for detail only; the status code (200 or 503) answered with or
    without the token, rate-limited or cached for a few seconds;
  - [ ] the caller-key debug route (DR-OPS-29): `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, and still off unless
    `PORTAL9_DEBUG_CALLER_KEY=1`;
  - [ ] the CTO monitor's JSON (DR-S-23), when built: `PORTAL9_CTO_MONITOR_TOKEN`;
  - [ ] `PORTAL9_CLAIM_MONITOR_TOKEN` not read by the port;
  - [ ] the CTO operator page, when built, has its own token (`PORTAL9_CTO_OPERATOR_TOKEN`, proposed), never `PORTAL9_CTO_MONITOR_TOKEN` or
    `PORTAL9_CLAIM_OPERATOR_TOKEN`;
  - [ ] every surface compares as PR #144 does: printable non-space ASCII, both sides SHA-256 then `timingSafeEqual`,
    checked first, unset or short 503, wrong or missing 401, both no-store; the site refuses to start if two tokens
    are equal (§3.7; AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)).
- [ ] DR-OPS-27's other defaults kept or replaced, with alerting on the health route (§3.7).
- [ ] Every item in §7 fixed in the port, not inherited from #144.

### 6.2 OPEN items that touch the site

Each item is open at this commit unless struck through. The 2026-10-16 audit-final rows closed or narrowed O6, O8,
O9, O10, O13 and O14, and added O16–O18. M's rulings of 2026-10-17 closed O17 and record O19 (closed).

| # | Item | Owner | Source |
|---|---|---|---|
| ~~O1~~ | ~~Record the G5 ruling (the site becomes a spec for Potato). Its text is not in the repo~~ **CLOSED: recorded** in the PRD v2.30 table A row G5 (line 745) and §0.22 (line 833) on `portal9/vesting-vault` (`7a047eeb`; R2-S-11) | M (recorded) | this window's brief; `POTATO_HANDOFF.md` (0.5) row 13 |
| O2 | The texts of SITE-30/31 and SITE-50/51/53, or a confirmation of the mapping in §3.2 / §3.3 | M | `POTATO_HANDOFF.md` (0.5) row 13 |
| ~~O3~~ | ~~**C10**: `BOND_READ_RESERVE` and everything derived from it~~ **CLOSED: C10 ruled 2026-10-12, commit `3339d39f`** (reserve 187,000, history); **R2-C-2 ruled 2026-10-13, commit `b41aa913`**: reserve 204,000, headroom 804,000, read threshold ~542,500 (not a latch threshold: J3 restated, AF-73, §1.7), at most two hops (§0, §1.7); **DR-C-95 ruled 2026-10-13 (option D)**: reserve stays 204,000; UR one and two hops guaranteed; three or more hops and every Zap sell accepted limits; Zap sells sent with ≥ 2,300,000 gas (§0, §1.7); **Zap buys ruled 2026-10-14 (M, final)**: covered without the 20% margin, and the 2,300,000 floor applies to every Zap call, buys included (§0, §1.7) | M (ruled) | `portal9/vesting-vault` `b41aa913`; register DR-C-94 (and DR-C-90) there; DR-C-95 and the RA-C-1 measurement at `6981aef7` |
| O4 | **C1**: ~~the regenerated ABIs and predicted addresses~~ (done: vendored at `e8faa2af` (first `96fb5094`), superseded by the build at the deployed commit since run C6 and re-vendored at `45f3f996` by keeper run B7 (`d0c40dff`); `.anvil` regenerated `91e262cc`, again `7735dfd6`, §5); still open: the mainnet manifest (`.line.VestingVault`, `.line.LaunchMath`, …) and M's approval of the config hash (DEPLOY-15) | the dev team, then M | spec §0.22 D, C1; `docs/portal9/V5.md` §8 |
| O5 | **C9**: ~~the disclosure text~~ (final: D-1, §4) and ~~who monitors~~ (the keeper, D-1; fixed after audit round 2, §4); still open: the placement (§4 proposes three places) and whether the site reads the live fee | M / Potato | spec §0.22 D, C9; DISCLOSURES.md D-1 on `portal9/vesting-vault` |
| O6 | The E19 details no ruling covers: the share slider's default; date or duration input for type (a); ~~requiring a real `minTokensOut` with a dev lock~~ (ruled: AF-36, every opening buy, §2.1 item 3); ~~the method of the opening-buy quote~~ (specified: `eth_simulateV1`, §2.1 item 3; **re-specified in run C8** (R6-3): on the server through the paid node, the pool math as the fallback; still open: whether the paid node serves `eth_simulateV1`, and the pool math's exact method (Potato); AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)); whether the badge shows `lockedTotal`; the fully-released badge wording; Release on the token page for any visitor; spam-lock filtering beyond pagination | Potato (the badge items with M) | §2.1–§2.3 |
| O7 | The wording of the "fixed forever" warning, and of every message in Appendix A (all draft) | Potato; M where it is a disclosure (E4) | §2.1; Appendix A |
| ~~O8~~ | ~~**G4**: the identity signer arrangement~~ **CLOSED: three independent signing services, 2-of-3, not option A** (AF-01; `R2 J1` I4, M 2026-10-15, confirmed 2026-10-16). Still an input: the three service addresses and which is the cold key (AF-01 INPUT) | Potato (the addresses) | spec §0.22 D, C8; `POTATO_HANDOFF.md` (0.5) row 6; audit-final AF-01 |
| O9 | Who runs the claim-monitor service itself (spec §13 ID1). ~~The three off-chain monitors (S1); who builds the cold-key rule (DR-S-29)~~ **decided (AF-34)**: the keeper's alerts are the alerting path, the claim monitor posts to the keeper's webhook, and the cold-key flag and signer-log reconciliation belong to whoever runs the three signing services (§3.3, §3.4) | owner per G9 (M) | spec §8.2; `POTATO_HANDOFF.md` (0.5) rows 12, 14; AF-34 |
| O10 | **G9**: who "the dev team" is. ~~That covers the builder defaults DR-S-06, DR-S-27 and DR-OPS-27, which M has not reviewed~~ **Those three are decided** (M, 2026-10-16): DR-S-06 indexes Transfer and Swap (AF-94; §3.5), DR-S-27's four Lows are fixed (AF-95), DR-OPS-27 takes one token per surface, five in all (AF-97; extended by M 2026-10-17, O17) | M | `POTATO_HANDOFF.md` (0.5) row 14; AF-94, AF-95, AF-97; register DR-S-06 (its 2026-10-16 and 2026-10-17 updates), DR-S-37, on `portal9/audit-final-1` at `3fe7f7b7` |
| O11 | The CTO monitor (deferred; M's three questions: the inactivity window, who sends the 3-day notice, IDENTITY launches; D1 has since made IDENTITY launches ineligible) | M | DR-S-22, DR-S-23 |
| O12 | **G8 / SITE-3**: are the `argus-keeper` writes on? Deploying #144's `railway.json` changes every service that uses it | Potato | `POTATO_HANDOFF.md` (0.5) row 9; DR-OPS-31 |
| O13 | DR-S-02's second endpoint, `PORTAL9_INDEX_CONFIRM_RPC_URL` (#144's name; recommended in production; on the allowlist, and the endpoint the primary is not: with the paid node as `PORTAL9_INDEX_RPC_URL`, it is `rpc.mainnet.arc.io` (register DR-S-02 (am); run C7 corrected run C5's "the pinned paid node"), §5 "Endpoints", AF-32, AF-118); DR-OPS-29's staging probe (not run) | Potato | DR-S-02, DR-OPS-29 |
| O14 | The port's triage of DR-S-27's three remaining Lows (L3, I1, API-L3); the other four are fixed (AF-95) | Potato | §3.6 |
| O15 | The repo record `LANE_REMOVAL.md` §6 says `ark-web` has "no Portal 9 code on any local branch". That is stale against PR #144 (§7). It is not fixed here: this window adds files only | the dev team | `docs/portal9/LANE_REMOVAL.md` §6 |
| O16 | DefiLlama's existing `arguspad` listing slug (`fees/arguspad`, `projects/arguspad`, cache key, error prefixes): keep it as an identifier, or rename the listing to Argus on DefiLlama's side. AF-33 renames the text, not the slug | M | §3.8 |
| ~~O17~~ | ~~The token for the two other surfaces PR #144 puts behind `PORTAL9_CLAIM_MONITOR_TOKEN`: the caller-key debug route (DR-OPS-29) and the CTO monitor's JSON (DR-S-23). AF-97 names three surfaces only~~ **CLOSED (M, 2026-10-17): AF-97 extended to all five surfaces, one token each**: `PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN` (service health may be public, status code only), `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN`; `PORTAL9_CLAIM_MONITOR_TOKEN` retired | M (ruled) | §3.7 |
| O18 | Deploy inputs this spec needs and does not invent: the Portal's code hash (AF-31), the paid index node's URL (`PORTAL9_INDEX_RPC_URL`, AF-32) and its host (`PORTAL9_RPC_PAID_NODE_HOSTS`, proposed), the signing services' addresses (AF-01), the site's server-only copy of the keeper's webhook file (`PORTAL9_ALERT_WEBHOOK_FILE`, proposed; the alert channel, shared with the keeper; AF-34 (b), AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)), the five bearer tokens (`PORTAL9_CLAIM_ANOMALIES_TOKEN`, `PORTAL9_CLAIM_OPERATOR_TOKEN`, `PORTAL9_SERVICE_HEALTH_TOKEN`, `PORTAL9_CALLER_KEY_DEBUG_TOKEN`, `PORTAL9_CTO_MONITOR_TOKEN`; distinct, each ≥ 32 characters; AF-97) | Potato (the hash after deploy) | §5, §3.3, §3.7 |
| ~~O19~~ | ~~The explorer the site links to~~ **CLOSED: `https://arc.etherscan.io`** (M, 2026-10-17). It matches the I11 verification ruling: the Etherscan team verifies the contracts (AF-75). PR #144's "Arcscan" explorer and `arc-scan.org` links are dropped (AF-32) | M (ruled) | §5 "Endpoints"; the ruling: `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §3.2 row 10 on `portal9/audit-final-1`; I11: `:234` on `portal9/audit-final-changes` |

| O20 | **Run C9.** The disclosures W1, W1a, W2, W2a, W3, W4 (§2.6.3, all draft; W1, W2, W2a and W3 corrected to round 8's wording, 2026-11-06), whether a creator must acknowledge them before signing, and their placement. W4 goes further than the design's "no funds move on a quote price". The other §2.6 copy is draft for Potato | M (the disclosures); Potato (the rest) | §2.6.2–§2.6.6 |
| O21 | **Run C9.** The proposed names (`NEXT_PUBLIC_PORTAL9_ADDON_RECORDER`, `…_ADDON_PRICE_FEED`, `…_ADDON_RECORDED_READER`, `…_ADDON_SAFE_READER`, `PORTAL9_ADDON_PREDICTED_FILE`, `PORTAL9_ADDON_ROUTES_FILE`); who keeps the routes file (one per M1 asset, as the keeper's `m1Pools`); whether a native-counter leg is ever offered | Potato (M for native) | §2.6.5, §2.6.7; `[KEEPER] keeper/HANDOFF.md:1425`, `:1539` |
| O22 | **Run C9, not measured:** the two-hop revert quote on Arc itself (the fork test sends with floor 0; `V4Router.sol:130` is the build's periphery, not the deployed bytecode); the reserve's margin with a **hooked** second hop on a sell, on a Portal 9 and a Portal 7/8 Q leg (`BondReadMultiHop.t.sol` uses hookless USDC/EURC); Portal 7's fill rule. The site's gas formula covers one read by arithmetic only (§2.6.5) | Potato (the transport test); the dev team (a fork measure) | §2.6.5 |
| O23 | **Run C9.** The Zap's `sell` with `outToken = 0` works on a v4-only basket, needing no leg (`src/ArgusV6Zap.sol:136-152`). §2.6.6 follows M's rule and does not offer it: confirm, or allow it | M | §2.6.6 |
| O24 | **Run C9.** Whether Argus tokens may use M3 at all ~~waits on the external audit~~ (AF-350, and Portal 7/8 hook families for M3; `V4_QUOTE_READER_DESIGN.md` §7 item 7). §2.6 supports it; W2 is unused until then. **Round 8 (2026-11-06):** there is no external audit (owner ruling, 2026-11-05: the internal review rounds are the audit; AF-48 CLOSED), and round 8 answered AF-350: the hook allowlist sidesteps `V4PoolHasHook` safely; circular pricing is real but bounded by the band (under M3, pushing Q's own pool to the band's edge costs only the two taxes on the push: at a $1M Q with 1% / 1% taxes, about $188 for a √2 move, $412 for 2×); Portal 7/8 hook families could be M3 sources only through a recorder exception keyed by `hook.portal()` with a pinned runtime code hash. Opting an Argus token into M3 is now M's per-token call (AF-390) | M | §2.6.3 |
| O25 | **Run C9; updated in round 8 (2026-11-06).** The add-on was reviewed in round 8; its fixes C1, C2, C4 (branch `fix/r8-addon`) are contract edits: a contract edit moves its addresses and may move its ABIs. Re-sync §2.6 and re-run `recompute-selectors-c9.py` at the audited commit. The band ceilings W2's copy leans on are "for M to confirm" (`ADDON_CONTRACTS.md` §9.2) | the dev team; M (the ceilings) | §2.6.7 |
| O26 | **Run C9.** A Q DefiLlama does not price understates the fees page (not verified here). Accept it, or ask DefiLlama to list the tokens | M | §2.6.8 |
| O27 | **Run C9.** Whether an operator page shows the keeper's `/status` `addon` block (a proposal; nothing depends on it) | Potato | §2.6.9 |

### 6.3 Audit round 2 (2026-10-13)

Audit round 2 audited this spec at `ab08ddde`: `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` on
`portal9/keeper-followup` (13 site findings, R2-S-1 … R2-S-13, and a "stale in the site spec" list). **Its Disposition
column records what was done with each one**; M's triage of 2026-10-13 is final. The contracts audit's R2-C-1 and R2-C-4
(`CONTRACTS_TOOLING_FINDINGS.md`, commit `c8def38f`) bear on the site (M, decision 3). Where each landed in this file:

| Finding | Where |
|---|---|
| R2-S-1 still vesting vs releasable; R2-S-13 release is a transaction | §1.3 (`releasable`, `lockedTotal`), §2.2 badge and copy rules, §2.3, §6.1 |
| R2-S-2 selectors; the stale list items 6–7 | §1.4, §5 "How the selectors were computed", Appendix A.3, B.1 |
| R2-S-3, R2-S-4 | §7 X16, X17 |
| R2-S-5 monitoring | §4 "What the last sentence rests on" |
| R2-S-6 `getSlot0` | §4 "Optional live read", §5 table |
| R2-S-7 `checkSchedule` | §1.3 table and limits |
| R2-S-8 vault errors | §1.5, Appendix A.2 |
| R2-S-9 tuple selector | Appendix B.1 |
| R2-S-10 C9 facts | §3.2 caveat, §4 facts and D-1 source line |
| R2-S-11 overtaken statements | header, §1.3 address, §5, §6.2 O1, §8 |
| R2-S-12 §7 citations | §7 X1, X5, X7 note |
| Stale list items 1–5 | §5 |
| R2-C-1 lock-by-lock release; R2-C-4 dev lock vs third-party lock | §1.3 `releaseMany`, §2.2 step 5, §2.3, §6.1 |

### 6.4 Re-audit (2026-10-13)

The re-audit of round 2's fixes (`docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` on `portal9/keeper-followup`,
RA-S-1 … RA-S-5; **its Disposition column records each one**) and M's rulings of 2026-10-13 (final), including
DR-C-95 option D (re-audit RA-C-1, contracts). Where each landed in this file:

| Finding / ruling | Where |
|---|---|
| RA-S-1 X17 needs the companion indexer | §7 X17 (Where and Fix), §6.1 |
| RA-S-2 the D-1 publication gate | §4 "What the last sentence rests on", §6.1 |
| RA-S-3 `NothingToRelease` wording | Appendix A.2, §6.1 |
| RA-S-4 the check count | §5 "How the selectors were computed" (and the re-run) |
| RA-S-5 the ~542,500 sentence and two hops | §1.7 "Why it matters" |
| DR-C-95 (M, option D): reserve stays 204,000; guaranteed UR one and two hops; accepted UR three or more hops and every Zap sell; Zap sells ≥ 2,300,000 gas; UR routes ≤ 2 hops | §0 (paragraph and table), §1.7, §5 (the Zap), §6.1, §6.2 O3, §7 X8, Appendix B (the Zap address) |
| DR-C-95, Zap buys (M, 2026-10-14, final): buys (198,995) covered at 204,000 without the 20% margin; the 2,300,000 floor applies to every Zap call, buys included (`PORTAL9_ZAP_MIN_GAS`) | §0 (paragraph and table), §1.7, §5 (the Zap), §6.1, §6.2 O3, §7 X8, Appendix B (B.1, B.6) |

### 6.5 Audit final changes (2026-10-16)

`docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` on `portal9/audit-final-changes` (scope final, M 2026-10-16; every row
below is RULED or CONFIRMED there). M's rulings of 2026-10-17 (the burst count, the explorer, AF-97 extended) are
recorded in the same file's §3.2 row 10 on `portal9/audit-final-1` (`2e9e5ad3`), and the dev team's of 2026-10-17 in
row 11 there. AF-86 is the same file's §4.9 on `portal9/audit-final-1` (`cbcd0e7d`): its rows (1)…(15) are run A3's
fixes; the site's (run C3) and the keeper's (run B4) are cited there by section, on their branches. The dev team's
ruling of 2026-10-17 that every high anomaly, `cold-key-claim` included, pages the webhook as critical is recorded
here (§3.3), from run C4's brief; the changes file at `cbcd0e7d` does not carry it. Where each landed in this file:

| Row | Change | Where |
|---|---|---|
| AF-30 | The seed check is `seed <= maxSeedQuote`, not the exact seed | §3.1 item 2, Appendix B.1 |
| AF-31 | The Portal pinned by the manifest address plus its code hash, at startup | §5 |
| AF-32 | Official Arc RPC and explorer pinned; the index RPC is the paid node; `rpc.arc-scan.org` and `arc.drpc.org` dropped, and dropped by the port from PR #144's files; the explorer `arc.etherscan.io` decided (M, 2026-10-17) | §5 "Endpoints", §3.2, §6.2 O19 |
| AF-33 | "ArgusPad" → "Argus", the staged DefiLlama and GeckoTerminal texts included | §3.8; header, §3.6, §3.7, §6, Appendix B |
| AF-34 | The keeper's alerts as the alerting path; the claim monitor through the keeper's webhook; owners of the cold-key flag and reconciliation; fresh-recipient severities, the burst at 3 identities (M, 2026-10-17; keeper half `8cf5f409`) | §3.3, §3.4 |
| AF-35 | "Zap first" for basket seeds; the Permit2 approval; defaults `maxSeedQuote` × 1.02 and `maxLaunchFee` exact; the trade path | §3.1 item 3, Appendix B.7 |
| AF-36 | The opening buy's `minTokensOut` = quote less slippage, with or without a dev lock | §2.1 item 3, §3.6 |
| AF-37 | Two hops can't be enforced on aggregators; the site routes launch-pool trades itself; the Zap floor on every Zap call | §1.7, Appendix B.7 |
| AF-38 (site side) | D-1's publication gate restores `feeRead.pending == 0` | §4 |
| AF-39, AF-94 | latest − 32, not "finalized head"; Transfer and Swap indexed for R-CTO-7 | §3.2, §3.5 |
| AF-62, AF-63 | "Lock tokens" copy: double entry points; rebase and reflection yield | §2.4 |
| AF-95 | DR-S-27: the minimum out, CSP nonces, HSTS, no WalletConnect / `ws` | §3.6, Appendix B.5 |
| AF-97 | One bearer token per surface, five in all (extended by M 2026-10-17 to the caller-key route and the CTO monitor's JSON); service health may be public with no detail | §3.7, §3.3, §6.2 O17 |
| AF-86 (site) | `P9_AUDIT_FINAL_CHANGES.md` §4.9 (`cbcd0e7d`). The independent review of `portal9/audit-final-1-site` at `38f03c10` (run C3): `Swap` in its own query and `Transfer` by address only; the opening-buy quote by `eth_simulateV1`, `minTokensOut` 0 only with no opening buy; USDC's equality at send; the launch steps' order and `Basket.amountsFor`; the site's server-only copy of the alert channel, the `p9:identity:*` severities, the claim that alerts twice, the severity scale and the freshness difference; service health's public status code, the CTO operator page's token, the token comparison rules; CSP per request with a fresh nonce, HSTS; `.portal.address` and the browser's Portal address; the RPC host allowlist; Appendix B; citations | §2.1, §2.4, §3.1, §3.2, §3.3, §3.5, §3.6, §3.7, §5, §6.1, §6.2 O6 and O18, Appendix B |

### 6.6 Audit round 3 (2026-10-19)

Andrew's heavy pass, round 3 (`R3`); M confirmed on 2026-10-19: take every R3 recommendation. The contracts change in
parallel (run A5, `portal9/audit-final-1`). This file carries the **behaviour** now; the selectors, errors and
addresses of A5's build are synced in run C6.

| Row | Change | Where |
|---|---|---|
| AF-117 | The spec source is v2.32 (run A5, `portal9/audit-final-1`; run C6 bound the file name: `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md`, §0). J3 restated with refresh off (`P9_AUDIT_FINAL_CHANGES.md` AF-73): any swap latches while the shared price is fresh, otherwise only a read-capable swap of about 542,500 gas or more; 11.4% of swaps read-capable; median gap 35 s on an active pool, 266 s in the worst tenth; the badge latches on the next read-capable swap, every Argus-site trade included. The withdrawn rule "under 542,500 gas skips the read" is removed | §0 (truth rule, named values), §1.7, §6.2 O3 |
| AF-118 | dRPC retired (M, 2026-10-16): no dRPC endpoint anywhere; the RPC allowlist is `rpc.mainnet.arc.io` plus the pinned paid-node host; the DR-S-02 second endpoint is ~~the paid node~~ the allowlisted endpoint the primary is not, so `rpc.mainnet.arc.io` while the paid node is the primary (register DR-S-02 (am); corrected in run C7) | §5 "Endpoints", §6.1, §6.2 O13 |
| AF-119 (a) | J10: the opening buy may cross the bond; no site cap or warning at the bond. Run C5's "may show as bonded from its first block" is withdrawn in run C6 (item 2): the badge never latches inside the launch block; the next block's first public-class swap latches it (R-HOOK-7, DR-C-101) | §1.2, §2.1 item 3, §1.7 |
| AF-119 (b) | J11: a contract launching through `launch` (smart wallet, Safe, EIP-7702 wallet, migrator) must name the creator-fee recipient, which becomes the creator of record; the form requires it for those wallets. Run C5's "the token, escrow and locker predictions use it as the creator" is withdrawn in run C6 (item 3; AF-120): every prediction uses the address key, the caller or the permit signer, never the payout wallet; EOAs and `launchWithPermit` unchanged | §2.1 "Creator of record", §3.1 items 1 and 5 |
| AF-119 (c) | The takeover fee: 250 USDC kept when the team rejects, refunded on expiry or cancellation; the deposit always returned on a rejection; the applicant told before paying, and refund text to match | §2.5, §6.1 |

### 6.7 Run C6: the final contract build (2026-10-19)

The site half of the P9 audit final changes, phase 2 (`P9_AUDIT_FINAL_CHANGES.md` §4.10, AF-117…AF-119 "pending (run
C6)", and AF-120…AF-122), from `portal9/audit-final-1` at **`45f3f996`**: its finished build `contracts-portal9/out`,
the deploy-scripts report §12, spec v2.32 (§0.24, §5 step 13, R-POR-9, R-CR-1b, Appendix A) and register DR-C-101…
DR-C-106. One commit per item:

| Item | Change | Where | Commit |
|---|---|---|---|
| 1 | Selectors and topics recomputed with `cast` from `out/`: `Launched` `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` → `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` (20 data words, `launcher` last, unindexed); `ContractLauncherWithoutWallet()` `0x2be2bdbd` new, with its message; `BundleCrossedTheBond` removed; the Zap's `SafeCastOverflowedUintToInt`; every other value unchanged | §1.1, §1.4, §1.5, §5, §6.1, §7 X6, Appendix A, `recompute-selectors-c6.py` | `7b4b7ff3` |
| 2 | J10: the bond never latches inside the launch block; the next block's first public-class swap latches it; run C5's "bonded from its first block" withdrawn | §1.2, §1.7, §2.1 item 3, §6.6 | `d512b766` |
| 3 | Every prediction keyed on the address key (the caller of `launch`, or the permit signer), never the payout wallet (AF-120); a contract's SPLIT not offered | §2.1, §3.1 items 1 and 5, §6.1, §6.6, Appendix B.1 | `6bd0be01` |
| 4 | "Launched by" = `Launched.launcher`; the indexed `creator` is the creator of record; creator pages and CreatorRegistry views use the creator; both shown when they differ (AF-121) | §1.9, §6.1, §7 X18, X19 | `63a98a72` |
| 5 | Each send simulated through its own entry point (`launch`, the signed `launchWithPermit`, the exact Zap call) | §2.1, §3.1 item 5, §6.1, Appendix B.1, B.7 | `14ad86d0` |
| 6 | A rejected takeover: the deposit refunded, the fee not (to `routerFeesOwed`); expiry and cancellation refund both; the copy fixed | §2.5, §6.1 | `79df35c1` |
| 7 | The spec bound to `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md` | §0, §6.6 | `a1889bbc` |
| 8 | §5 against report §12: every prediction moved but the VestingVault's; no rehearsal address used; LaunchMath's predicted production address `0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`; the code-hash rules unchanged | §1.3, §5, §6.1 | `91634b36` |
| 9 | The grep for `0xbeab4017`, `BundleCrossedTheBond`, `v2.31`, every hit fixed or justified | §8 | `9bc748db` |

### 6.8 Run C7: the stale lines before the hand-off (2026-10-21)

Before the hand-off to Potato, against `portal9/audit-final-1` at **`3fe7f7b7`** (whose `contracts-portal9/src/` is
`45f3f996`'s), its build `contracts-portal9/out`, keeper run B7 (`d0c40dff`), the register and spec v2.32 (unchanged
since `45f3f996`), and `[SITE]` `b3fdee41`; read with `git show` and `cast`, no RPC and no build. One commit per item:

| Item | Change | Where | Commit |
|---|---|---|---|
| 1 | Every ABI from the build of the deployed commit (today `3fe7f7b7`, `src/` = `45f3f996`'s), never the set vendored at `e8faa2af`; the keeper's re-vendoring at `45f3f996` (run B7, `d0c40dff`) named as a copy of the same build; error selectors computed from the build | header, §5, §6.1, §6.2 O4, Appendix A | `feaa3a96` |
| 2 | DR-S-06 decided (M, 2026-10-16; AF-39, AF-94 CONFIRMED; DR-S-37 M✓B), agreeing with O10; the builder reading kept as history | §3.5, §6.2 O10 | `2d0d2841` |
| 3 | Every shortened value in full (the `OpeningBuy` and `Launched` topic0s, the vault's `Locked` topic0, the vault salt, USDC and Arc's 18-decimal USDC log address, the rehearsal Safe, LaunchMath's three predictions); `recompute-selectors-c6.py` checks each, and that no hex value in the three spec files is shortened | §1.1, §1.3, §3.2, §5, §6.1, §6.7, §7 X6, X17, §8, Appendix B.1, B.6, the script | `7eb1232b` |
| 4 | Chain ID `5042` and the Universal Router `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1` (`addresses.universalRouter`; the Portal's `universalRouter()`), with the PoolManager, USDC and Permit2, in the main spec; the router in B.7's `universalRouter()` check; both in the script | §5 "The chain and Arc's fixed addresses", Appendix B.7, the script | `4cc89d26` |
| 5 | Every unnamed input named: `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS`, `PORTAL9_RPC_PAID_NODE_HOSTS`, `PORTAL9_ALERT_WEBHOOK_FILE`, `PORTAL9_CTO_OPERATOR_TOKEN` (proposed; Potato may rename); the DR-S-02 second endpoint is #144's `PORTAL9_INDEX_CONFIRM_RPC_URL`; #144's ten address variables in full | §5 "The inputs this spec describes, by name", §3.2, §3.3, §3.7, §6.1, §6.2 O13, O18, §7 X15, Appendix B.6 | `60d05ad3` |
| 6 | The folder against `3fe7f7b7` and v2.32: the DR-S-02 second endpoint is `rpc.mainnet.arc.io` while the paid node is the primary (register DR-S-02 (am)), not "the paid node"; §3.5's `Launched` with `launcher`; the `.anvil` set regenerated in run A6 (`3135b845`); Arc's own addresses are production values; v2.32 unchanged at `3fe7f7b7`; run C6's grep redone, every hit fixed or justified | §0, §3.5, §5, §6.2 O13, §6.6, §8 | `a55e0c02` |
| 7 | This table and the session log (s14) | header, §6.8, `SESSION_LOG_SITE.md` | this commit |

The residual rows of `P9_AUDIT_FINAL_CHANGES.md` §4.11 (run A6, at `3fe7f7b7`) that name this spec stay OPEN with
their owners and need no change here: AF-132 (this branch's pre-A5 copies, replaced at the merge; §8), AF-133 (the
hook-salt miner's `creator`; §7 X19), AF-134 (an ERC-1271 signer with a SPLIT payout takes the fallback quote; §2.1),
AF-135 (the draft copy needs Potato's approval, M's for disclosures; §0, §6.2 O7). The audit tag is now
`portal9-audit-2026-10-19` = `3fe7f7b7` (run A6b); this spec's `e1fac943` citations are to the 2026-10-14 tag, as written.

### 6.9 Run C8: Andrew's rounds 6 and 7 (2026-10-31)

Andrew's round-6 site findings (run 2026-10-24…26 at this spec's `8d47e8f3`, frozen site code `b3fdee41`; run C7 did
not take them in) and his round-7 site items (2026-10-28, at `f7618e8d`). His reports are not in the repo; the
findings were given to this run as he wrote them. Each was read at `[SITE]` `b3fdee41` (PR #144's branch
`origin/codex/argus-portal9-site`, which is still at `b3fdee41`) and every contract claim at `portal9/audit-final-1`
`3fe7f7b7` (`src/` unchanged at the tag `portal9-audit-2026-10-30`, `8cabeeb5`), with `git show`; no RPC and no
network call, so Andrew's live measurements (the official RPC's answers, the 64 MB response, the gas figures, the
quote filling exactly) are cited as his and not re-run. None was found wrong. One commit per group:

| Finding | Verified (file:line) | Where it went | Commit |
|---|---|---|---|
| R6-1 (High) the trade quote cannot work | `[SITE] ark-web/lib/rpc.ts:85-88`, `:116-124`, `:148-150` (`data` dropped; `code` is already kept, `:149`); `ark-web/lib/portal9Trade.ts:189-200`, `:324-344` (the quote read from `V4TooLittleReceived`); `ark-web/lib/swap.ts:147`; `ark-web/lib/portal9Zap.ts:286`, `:312`; the scripted test transport `ark-web/lib/portal9Trade.test.ts:367` | §7 X20; §6.1 | `7c6371bf` |
| R6-2 (Medium) the DefiLlama adapter at the tag | `[SITE] ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:74`, `:326-330`, `:613-643`; `ark-web/integrations/defillama/portal9Fees.ts:106`; `3fe7f7b7:contracts-portal9/src/ArgusV6Escrow.sol:205`, `src/interfaces/IArgusV6Portal.sol:98-119`. The old `Launched` matches no log (the launch fee reads nothing); the throw that blanks Portals 3–8 is `alloc()`'s, uncaught in the one `fetch` | §7 X11 (folded: the same five-lane defect); §6.1 | `f83d04fe` |
| R6-3 (Medium) no official endpoint for the opening-buy quote; the relay too open | `[SITE] ark-web/app/api/rpc/route.ts:37-56` (neither method allowed), `:66-67`, `:75`, `:90-99`, `:112-117`. The official RPC's "not supported" and the 64 MB are Andrew's, not re-run | §2.1 item 3 (server-side through the paid node, the pool math as the fallback; `debug_traceCall` withdrawn), §3.1 item 3 step 4, §6.2 O6; §7 X21; §6.1 | `07682241` |
| R6-4 (Low, several) | `[SITE] ark-web/lib/rpcEndpoints.ts:37-40`, `ark-web/lib/rpc.ts:42`, `ark-web/lib/arc.ts:16-17`, `ark-web/app/portal9/token/[address]/page.tsx:24`, `:141-145`, `:162` (six links, to the explorer `arc-scan.org`); `ark-web/lib/auth/message.ts:56`, `ark-web/app/api/profile/session/route.ts:116-160` (no `Origin` read); `page.tsx:250-261`, `ark-web/lib/portal9CtoStatus.ts:22-38`, and no `expire` / `withdrawRefund` anywhere in `ark-web`; `ark-web/lib/portal9LaneBudgets.ts:4`, `:14-16` (X5); `ark-web/lib/portal9TradeCopy.ts:19-20` and `3fe7f7b7:contracts-portal9/src/ArgusV6TaxHook.sol:422-441` (the gas-gated read; the 100,000 is Andrew's); `ark-web/lib/portal9Draft.ts:53-55`, `:99` and `3fe7f7b7:contracts-portal9/src/ArgusV6Portal.sol:404` | §7 X22 (endpoints and links), X23 (sign-in domain and origin), X24 (the takeover page), X5 (the lock-lane leftovers: the same defect, folded), X25 and §1.7 (the latch's gas), X26 (a finite seed bound); §6.1 | `d0ad91c8` |
| R6-5 the claim signing service's gas | `3fe7f7b7:contracts-portal9/src/ArgusV6IdentityClaims.sol:69-76`, `:188` (50 tokens, 4 carried keys); the cap 16,777,216 at `8cabeeb5:docs/portal9/POTATO_HANDOFF.md:89`, `:107` (AF-247); `[SITE] ark-web/lib/portal9IdentityClaim.ts:36-39`, `:107-125`. The gas figures are Andrew's | §6.1, as an input to that service (this spec does not specify the service) | `4f6aaec9` |
| R7-1 an approved takeover sends the rest of the deposit | `3fe7f7b7:contracts-portal9/src/ArgusV6TakeoverDesk.sol:194-218` (`:215-216` the transfers; `Approved` with `burned`, `returned`, `fee`); `_refund` `:330-337` and `_credit` `:339-347` (reject, rejectAll, expire, cancelAll credit, never push; the fee to the router on a rejection); `expire` `:239-246`; `withdrawRefund` / `withdrawRefundToken` `:262-274`. The spec's old "approval `:205-212`" citation corrected | §2.5 (the outcomes, the table, "never pushed" limited to `_refund`'s outcomes, what the takeover page shows, the copy); §6.1; §7 X24 | `e996e5d6` |
| R7-2 R6-1, R6-3 (both methods and the relay) and R6-2 still open | Each has its place: R6-1 X20; R6-3 §2.1 item 3 and X21; R6-2 X11 | (a check; no new row) | this commit |
| Header facts | The hand-off tag `portal9-audit-2026-10-30` = `8cabeeb5`, `src/` identical to `3fe7f7b7`'s | header, §6 | this commit |

### 6.10 Run C9: the v4 quote add-on (2026-11-02)

M's decision of 2026-11-01/02: v4 tokens as quote assets through an add-on the Safe enables after deploy day, with no change to the
line. Read with `git show` at the add-on's `da459cd1`, the line's `3fe7f7b7`, `[SITE]` `b3fdee41` and the keeper's `ca2af9d2`, and
from the two finished builds (`contracts-portal9-addon/out`, `contracts-portal9/out`, each checked by source keccak). No RPC, no
network call, no build, no change to another worktree. One commit per item:

| Item | Verified (file:line) | Where it went | Commit |
|---|---|---|---|
| 1 The quote list and price source | `src/ArgusV6QuoteRegistry.sol:113-184` (no enumerator), `:159-161`, `:387-397`; `src/types/ArgusV6Types.sol:169-179`; [ADDON] `src/ArgusV6V4PriceRecorder.sol:117-137`, `:148`, `:341-352`; `src/ArgusV6SafePriceFeed.sol:17-26`; `src/ArgusV6SafePriceReader.sol:65`, `:70` | §2.6, §2.6.1 | `133f61e8` |
| 2 "Price unavailable" | Registry `:396`, `:433`, `:444`, `:523-536`, `:549`; [ADDON] recorder `:382`, `:411-421`, `:434`, `:484`; readers `:75-91`, `:69-73`; `src/ArgusV6TaxHook.sol:420-441`; `[SITE] ark-web/lib/portal9Trade.ts:153-159` | §2.6.2 | `e8e8b6af` |
| 3 Warnings (draft) | [ADDON] feed `:7-9`, `:15`, `:55-58`, `:65-69`; `src/ArgusV6Portal.sol:283`, `:476-482`, `:250`; design §5.2, §6.1, §8 | §2.6.3; §6.2 O20 | `3b329a4c` |
| 4 Preview | Portal `:233-238`, `:288-305`, `:309-316`, `:404`; registry `:135-145`, `:362`; [ADDON] Safe reader `:34` | §2.6.4 | `b3f6d0b0` |
| 5 Trading | `src/libraries/ArgusV6SwapCases.sol:19-22`, `:88-114`; TaxHook `:312`, `:384`, `:399`; `test/fullline/fork/BondLatchGasSweep.t.sol:162-166`, `:236-259`; `BondReadMultiHop.t.sol:10-12`, `:63-83`; `v4-periphery` `03b2d093` `src/V4Router.sol:101-130`, `src/interfaces/IV4Router.sol:38-44`; `[SITE] ark-web/lib/swap.ts:568-578`, `:632-634`; `lib/portal9Trade.ts:326-344` | §2.6.5; §6.2 O21, O22 | `49ec7b1c` |
| 6 Baskets | `src/ArgusV6Zap.sol:48-51`, `:94-102`, `:136-152`, `:226-254`; `src/ArgusV6Basket.sol:83-120`; `[SITE] ark-web/lib/portal9Zap.ts:28-31`, `:129-143`, `:182-185`, `:256` | §2.6.6; §6.2 O23 | `8f2a5133` |
| 7 Addresses, config, script | `addon-predicted-addresses.anvil.json` at `da459cd1`; `ADDON_CONTRACTS.md` §5, §6, §9.1; registry `:298-300`, `:173-180` | §2.6.7, §5; `recompute-selectors-c9.py` | `e88dd66f` |
| 8 Indexing, DefiLlama | [ADDON] events, recorder `:174-199`, feed `:34-37`; `[KEEPER] keeper/HANDOFF.md:1443`, `:1533`, `:2014-2021`; `[SITE] ark-web/integrations/defillama/portal9Fees.ts:26-29`, `:81-82`, `:147-168`; `…/fees/arguspad/index.ts:634-638` | §2.6.8; §6.2 O26 | `db5d1888` |
| 9 Optional health | `[KEEPER] keeper/src/core/api/status.ts:164-167`; `keeper/HANDOFF.md:1514-1516`, `:1790-1797` | §2.6.9; §6.2 O27 | `58418875` |
| §7, §6, header, log | The rows' own citations | §7 X27…X33; §6.1; §6.2; §0; header; §8; Appendix A, B.7 | this commit |

**Selectors:** `recompute-selectors-c9.py` 83 values, 105 checks, 0 not matching; a wrong selector and a wrong address, planted in a
copy of the spec, each failed it. `recompute-selectors-c6.py` 79 checked, 0 not matching.

**Where the brief and the source differ** (each followed as the source says, or flagged):
- **`PartialFill` binds all four orientations**, not exact-in alone, so it is not what makes a leg exact-in. The site still sends only
  exact-in, for the three reasons §2.6.5 gives.
- **"Can't be sold through the Zap" is too broad:** `sell` with `outToken = 0` needs no leg. M's rule is kept and the case flagged (O23).
- **The reason is not in `priceUsd`:** it comes from each entry's own reader (§2.6.2).
- **The registry has no list view** (§2.6.1), and **the manifest check is in §5**, not §3.5 (§2.6.7).
- **W4** goes further than the design's "no funds move on a quote price" (§2.6.3).

**Not verifiable here:** everything live: whether the two-hop revert quote behaves on Arc (O22), whether a stored bond price's roughly
10 minutes holds at Arc's block time, what DefiLlama prices (O26), Portal 7's hook source (O22). No production address exists.

## 7. Where PR #144 contradicts the current spec (listed, not fixed)

These are read from `[SITE]` at `b3fdee41`. They are listed, not fixed (the ark-web UI is frozen, G5). Each is
something the port must **not** inherit.

| # | PR #144 does | The spec / source now says | Where in #144 |
|---|---|---|---|
| X1 | A **five-share allocation** with a "Lock" lane (state, defaults 20 × 5, labels, validation message "…liquidity and lock allocations must sum to 100%") | Four shares, with no lock lane (§1.1; spec §0.22 A1) | `ark-web/lib/portal9Draft.ts:17`, `:90` (the message); `ark-web/app/create/portal9/Portal9LaunchForm.tsx:70`, `:301`, `:452` (the "Lock" labels); `ark-web/lib/portal9LaunchReview.ts:42` |
| X2 | The Portal ABI has `uint16[5] alloc` and **no `devLock`**, so `launch` = `0x59a8d3e5`, `launchWithPermit` = `0xe1616dda`, `previewTerms` = `0x81c219cc` | `0x5c093a86`, `0x4ec8cc7f`, `0x78a639da`; `DevLock` at field 15 (§1.4) | `ark-web/lib/fixtures/ArgusV6Portal.site.abi.json` |
| X3 | The manifest parser **requires `.lockVault`**; the deployment check reads `LaneExecutor.lockVault()`; the deployment identity hashes `lockVault=`; `Wired` is decoded with a `lockVault` field | The executor has no `lockVault` (lane removal); slot 7 is `vestingVault` (E18); the manifest has `.line.VestingVault`, and a manifest naming `lockVault` is refused (`docs/portal9/V5.md` §2.3). The `Wired` topic0 is the same (same types), but its field name changed | `ark-web/lib/portal9EventIndexer.ts:59`, `:87-88`; `ark-web/lib/portal9EventIndexStore.ts:48`; `ark-web/lib/portal9EventCatalog.ts:64` |
| X4 | Catalogues and decodes the executor's `Locked(address,uint256,uint256,address)` and `LockDeferred`; the buybacks page shows "lane activity" from them | Both are deleted (§1.1). `Locked` now belongs to the vault, with a different signature (§1.3) | `ark-web/lib/portal9EventCatalog.ts:101-102`; `ark-web/lib/portal9ExecutorIndexer.ts:9`, `:12`, `:34`; `ark-web/app/portal9/buybacks/page.tsx:32` |
| X5 | Reads `laneBudget(4)` ("Lock") on the token page. All five lanes are read in one `Promise.all`, so `laneBudget(4)` reverting (the new escrow's enum decode) fails the **whole** lane panel, not only the Lock row; the page's `allSettled` hides it. Andrew's round 6 (R6-4, run C8) found the same: the lock-lane leftovers hide the lanes panel (`laneBudget(Lane lane)`, `3fe7f7b7:contracts-portal9/src/ArgusV6Escrow.sol:258`, takes the four-value `Lane`) | No fifth lane (`src/types/ArgusV6Types.sol:21-26`) | `ark-web/lib/portal9LaneBudgets.ts:4`, `:14-16`; `ark-web/app/portal9/token/[address]/page.tsx:55`, `:67` |
| X6 | `Launched` and the escrow's `Bound` with `uint16[5]`: wrong topic0s | `Launched` `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` since AF-121 (run C6; `uint16[4]` and `launcher` last; `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` between the lane removal and AF-121); `Bound` changed too (`LANE_REMOVAL.md` §6) | `ark-web/lib/portal9EventCatalog.ts:61`, `:181`; `ark-web/lib/portal9Indexer.ts:6`; `ark-web/lib/portal9LaunchCompanions.ts:7` |
| X7 | The catalogue is "106 pairs over 18 contracts" and has no vault, and no `DexFactoryKindCorrected` (its LineControl list); its test pins it to the ref's pre-lane-removal `contracts-portal9/src` | The vault's three events and `DexFactoryKindCorrected` are new; the count changes (§1.8, §3.5) | `ark-web/lib/portal9EventIndexer.ts:10`; `ark-web/lib/portal9EventCatalog.test.ts:21`; `ark-web/lib/portal9EventCatalog.ts:66-72` |
| X8 | `PORTAL9_BOND_READ_HEADROOM = 660_000n` (the comment says reserve 60k); the Zap's sends use the same formula with no floor | 804,000 = 600,000 + 204,000 (**R2-C-2 ruled 2026-10-13, commit `b41aa913`**; §1.7). **Every Zap call, buys included,** additionally carries at least 2,300,000 gas (`PORTAL9_ZAP_MIN_GAS`, **DR-C-95 ruled 2026-10-13**, option D; buys 2026-10-14; §1.7) | `ark-web/lib/portal9Trade.ts:389-393`; the Zap's limit `ark-web/lib/portal9Zap.ts:455` |
| X9 | The protocol-fee line is shown **only when the pool's live `protocolFee` ≠ 0**, with the pre-C9 text | Enabled on Arc since block 24,430,314, and settable on any pool at any time; M ruled a disclosure, final text D-1 (§4) | `ark-web/lib/portal9TradeCopy.ts:31-39`; `ark-web/app/portal9/token/[address]/TradeControls.tsx:244` |
| X10 | The trade copy says the allocation is "creator / burn / dividends / liquidity / lock" | Four shares | `ark-web/lib/portal9TradeCopy.ts:15-16` |
| X11 | The DefiLlama adapter and integrator notes assume five lanes and buy-and-lock (`uint16[5]`, `FEES_TO_LAUNCHED_TOKEN_LOCK`). **It breaks at the tag** (Andrew, round 6, R6-2, Medium; run C8): it reads each escrow's `alloc()` as `uint16[5]` with failures not permitted, while the escrow returns `uint16[4]` (`3fe7f7b7:contracts-portal9/src/ArgusV6Escrow.sol:205`), so the read throws, and `portal9Fees.ts` refuses any `alloc` that is not five lanes; it keys the launch fee on the pre-lane-removal `Launched` (19 fields, `uint16[5]`, no `launcher`), whose topic0 matches no log at the tag, so the launch-fee line would read nothing. The Portal 9 branch runs inside the adapter's one `fetch`, uncaught, so filling in `PORTAL_9` (null today) would make that throw blank the **whole** Argus fees page, Portals 3 to 8 included | Four shares; the BUY group only burns. **Fix (R6-2):** read four lanes (`alloc()` returns `uint16[4]`: creator, burn, dividends, liquidity, the `Lane` order, `3fe7f7b7:contracts-portal9/src/types/ArgusV6Types.sol:21-26`), with no lock line; decode `Launched` with its 20 data words, `launcher` last (topic0 `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`, `3fe7f7b7:contracts-portal9/src/interfaces/IArgusV6Portal.sol:98-119`; §1.1, §1.9), `launchFee` from it; and **isolate the Portal 9 branch**, so its failure cannot blank Portals 3–8 (how a window with a failed Portal 9 part is reported is DefiLlama's convention: OPEN, Potato). The Portal's `launches(token)` layout the adapter reads (`hook, escrow, locker, quote, poolId, positionId, tickStart, tickBond, tokenIsToken0`) matches `LaunchRecord` at the tag (`3fe7f7b7:contracts-portal9/src/types/ArgusV6Types.sol:136-146`) | `ark-web/integrations/defillama/portal9Fees.ts:18-19`, `:65-66`, `:106` (five lanes or throw), `:187-193`, `:209`; `ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:70` (`PORTAL_9` null), `:74` (the old `Launched`), `:326-330` (`alloc()` as `uint16[5]`), `:613-643` (the Portal 9 branch inside `fetch`), `:676`; `ark-web/integrations/INTEGRATOR_NOTES.md:76` |
| X12 | No dev-lock UI: no toggle, schedule, beneficiary warning or `checkSchedule` preview; no badge, locks view, Release or "lock tokens" | E19 / DR-S-30 (§2) | `ark-web/app/create/portal9/Portal9LaunchForm.tsx` (absent) |
| X13 | Does not decode the new errors (`BadDevLock`, `DevLockWithoutBuy`, the vault's errors, `IdentityLaunchNotTakeoverEligible`, …) | Appendix A | grep over `ark-web` at the ref: none found |
| X14 | The read-only "CTO desk" panel shows on every launch, IDENTITY launches included. There is no "apply" action, so this does not break the I11 rule, but the panel describes a desk the launch cannot use | IDENTITY launches cannot be taken over (§1.6) | `ark-web/app/portal9/token/[address]/page.tsx:86-93`, `:250-261` |
| X15 | No address variable for the vault | The vault is a line contract the site calls (§1.3, §5). Add `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS` (a proposed name, §5 "The inputs this spec describes, by name"), equal to `.line.VestingVault` and the Portal's wiring slot 7 | `ark-web/DEPLOYING.md:171-199` |
| X16 | An **always-shown** trade line: "A trader pays exactly the configured tax, 1–10% per leg, in the quote asset, plus only the documented 3-second anti-snipe surcharge. **No base or pool fee.**" (`when: "always"`). Fixing X9 alone leaves this line contradicting D-1 on the same panel | With Uniswap's protocol fee on (D-1, §4) a trade may also pay up to 0.1% per direction to the fee controller, taken in the launch token on a sell. **Fix:** the line defers to D-1, e.g. "…plus only the documented 3-second anti-snipe surcharge. Argus charges no base or pool fee; Uniswap's protocol fee, which Argus does not control, may apply (see the disclosure)" (draft; D-1's facts are final). Related, lower risk (Argus's own fees): `ark-web/integrations/defillama/portal9Fees.ts:14`, `ark-web/integrations/defillama/upstream/dimension-adapters/fees/arguspad/index.ts:649` (R2-S-3) | `ark-web/lib/portal9TradeCopy.ts:11-12` |
| X17 | The token page's "Launch transactions" panel shows "Opening buy recipient" and "**Opening tokens out**" = `OpeningBuy.tokensOut`, i.e. the full output as received by the recipient | With a dev lock, `tokensOut` is the **full** output and the locked part went to the vault (`src/interfaces/IArgusV6Portal.sol:112-115`; `src/ArgusV6Portal.sol:504-506`). **Fix:** show "tokens out (total)", "locked in the vault: `Locked.amount` (lock #id)" and "received liquid by the recipient: `tokensOut − Locked.amount`" (§1.2, §2.1 "After inclusion") (R2-S-4). **The data must be indexed first (RA-S-1):** the panel's `companion.record.opening` comes from the launch companion indexer, which decodes only the Portal's launch events and skips every receipt log whose address is not the Portal, so `Locked` is never seen. The companion must also take, from the same launch receipt, the log with address = the vault (`.line.VestingVault`), topic0 = `Locked` (`0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043`, §1.3), topic2 = the launched token and `depositor` = the Portal (§2.2 steps 1-5), and store its `id` and `amount` with the opening buy | `ark-web/app/portal9/token/[address]/page.tsx:269-271`; the companion indexer `ark-web/lib/portal9LaunchCompanions.ts:9-12` (`PORTAL_LAUNCH_EVENTS`), `:93-94` (the Portal-only log filter) |
| X18 | Decodes `Launched` with 19 fields (no `launcher`) and shows the indexed `creator` as the launch's creator ("Creator {row.creator}" in the launches list) | `Launched` has 20 data words since AF-121, `launcher` last; "Launched by" is `launcher`, `creator` is the creator of record only, and a launch whose two differ shows both (§1.1, §1.9) | `ark-web/lib/portal9Indexer.ts:6`, `:37`, `:48`; `ark-web/lib/portal9EventCatalog.ts:61`; `ark-web/lib/portal9LaunchCompanions.ts:7`; `ark-web/app/portal9/launches/page.tsx:42` |
| X19 | The hook-salt miner's input is named `creator` ("the wallet that will send `launch()`") | It is the **address key**: the sender of `launch` or the permit signer, never the payout wallet (§2.1; AF-120); `tools/mine-hook-salt --launcher` | `ark-web/lib/hookSalt/hook-salt-miner.mjs:219` |
| X20 | **The trade quote cannot work in the browser** (Andrew, round 6, R6-1, High). The one RPC transport drops a JSON-RPC error's `data`: on an error it throws `new Error("<method>: <message>")` carrying `code` only (its response type has no `data`), and its `trace_call` fallback throws on a revert without the trace's output. The quote is read **from a deliberate revert**: `probePortal9Swap` simulates the exact Universal Router `execute` under an impossible floor (`amountOutMinimum` = `MAX_UINT128`) and reads the net output from the router's `V4TooLittleReceived(minimum, received)` in the revert data, which `portal9RevertData` looks for in `.data` along the error's `cause` chain. With the data dropped nothing decodes, so every browser quote (buy, sell, and the Zap's two probes) is refused on every node, and every other refusal reads as an unknown revert. The relay returns the upstream's body unchanged, so the data reaches the browser and is lost in `lib/rpc.ts`. The tests did not catch it: they run on a scripted `custom` transport (`lib/fixtures/portal9TradeRpc.ts`), never through `arcTransport` | **Fix:** keep the error's `code` **and `data`** on what the transport throws, and on a `trace_call` revert keep the trace's output as the error's `data`, so viem and `portal9RevertData` find the revert bytes. Andrew's result with both kept: a buy then fills exactly at its quote (round 6; not re-run here, no RPC in run C8). **Test the quote through the real transport:** `arcTransport` → `/api/rpc` → a node (a fork), not a scripted transport. The same fix serves every revert the site decodes (Appendix A, §6.1) | `ark-web/lib/rpc.ts:85-88` (the response type), `:116-124` (the `trace_call` revert), `:148-150` (the throw); `ark-web/lib/portal9Trade.ts:189-200` (`portal9RevertData`), `:324-344` (`probePortal9Swap`); `ark-web/lib/portal9Zap.ts:286`, `:312`; `ark-web/lib/swap.ts:147` (`publicClient()` on `arcTransport`); `ark-web/app/api/rpc/route.ts:135-138` (the body passed through); the scripted transport `ark-web/lib/portal9Trade.test.ts:367` |
| X21 | **The browser's RPC relay (`/api/rpc`) is too open** (Andrew, round 6, R6-3, Medium), and it refuses the two methods run C3's quote needed. (a) It limits **requests**, not calls: the limiter counts one POST (600 per caller, 30,000 site-wide, per window), and one POST may carry a batch of up to 50 calls; (b) `eth_getLogs` is allowed with any filter: the relay reads only each call's `method`, never its params, so no address is required, and Andrew's one request carrying 50 unscoped log queries returned 64 MB (round 6; not re-run here); (c) the body is forwarded to the keyed upstream as sent, so an `eth_call` or `eth_estimateGas` carrying a state override runs there. `eth_simulateV1` and `debug_traceCall` are not on its allowlist, which is right | **Fix:** count **calls**, not requests (each call of a batch counts against both limits); **require an `address`** in every `eth_getLogs` filter (the site's own queries always name one: §3.2, §3.5); **refuse state and block overrides** (any `eth_call` or `eth_estimateGas` param after the block tag). Keep refusing `eth_simulateV1` and `debug_traceCall`: the opening-buy quote is taken on the server through the paid node, the pool math as the fallback (§2.1 item 3) | `ark-web/app/api/rpc/route.ts:37-56` (the allowlist), `:66-67` (the limits), `:75` (the limiter, once per POST), `:90-99` (the batch of up to 50, `method` only), `:112-117` (the body forwarded as sent) |
| X22 | **The retired `rpc.arc-scan.org` is still a built-in fallback, and the explorer links go to `arc-scan.org`** (Andrew, round 6, R6-4, Low): the relay's upstreams are `ARC_RPC_URL` then `https://rpc.arc-scan.org`; the server transport, the chain's default RPC and the price series fall back to it when no URL is set; the chain's explorer is "Arcscan" `https://arc-scan.org`; each token page links six addresses there (token, quote, tax hook, escrow, locker, creator of record), and the trade and claim panels link their transactions there | §5 "Endpoints" (AF-32, AF-118): RPC `https://rpc.mainnet.arc.io` and the pinned paid node only, no other built-in fallback; explorer links to `https://arc.etherscan.io` (`/address/…`, `/tx/…`; §6.2 O19). **Fix:** drop the fallback and repoint every link (§6.1 "Endpoints official only") | `ark-web/lib/rpcEndpoints.ts:37-40` (via `ark-web/app/api/rpc/route.ts:33`); `ark-web/lib/rpc.ts:42`; `ark-web/lib/arc.ts:16-17`; `ark-web/lib/priceSeries.ts:53`; `ark-web/app/portal9/token/[address]/page.tsx:24`, `:283-285` (`Pair`), used at `:141-145`, `:162`; `ark-web/app/portal9/token/[address]/TradeControls.tsx:325`; `ark-web/app/portal9/token/[address]/ClaimControls.tsx:138` |
| X23 | **The sign-in message names the old domain and the route accepts a foreign origin** (Andrew, round 6, R6-4, Low): the signed message's `Domain:` line is the literal `arguspad.io`, and `POST /api/profile/session` (and the other signed-action routes) read no `Origin` header, so a page on any origin can post a signature to it | The product is Argus (§3.8, AF-33) at `argus.world` (spec v2.32 names `cto.argus.world` for applications). **Fix:** the message names `argus.world` (Andrew: use `https://argus.world`), and every signed-action route refuses a request whose `Origin` is not exactly `https://argus.world`, as #144's own claim-operator check does with its expected origin pinned (`ark-web/lib/portal9ClaimSession.ts:89-102`) | `ark-web/lib/auth/message.ts:56`, `:390`; `ark-web/app/api/profile/session/route.ts:116-160`; `ark-web/app/api/profile/route.ts`, `ark-web/app/api/profile/nonce/route.ts` (no `Origin` read in either) |
| X24 | **The takeover page shows the current fee, not the one kept, and has no expire or withdraw controls** (Andrew, round 6, R6-4, Low): the read-only "CTO desk" panel shows the desk's **current** `params().fee` ("Current application fee") and current hold, burn and windows; nothing reads an application's own snapshot, its outcome or the applicant's refund balance, and nothing calls `expire`, `withdrawRefund` or `withdrawRefundToken` | Each application keeps the parameters of the day it applied (`snap`, `applicationOf(appId)`); a later `setFee` does not change what that applicant paid or gets back. **Fix:** show, per application, `applicationOf(appId).snap.fee` and its deposit, and its outcome from the desk's events: on **approval**, `Approved(token, appId, applicant, burned, returned, fee)`: `burned` sent to `0x000000000000000000000000000000000000dEaD` (`DEAD`, `3fe7f7b7:contracts-portal9/src/ArgusV6TakeoverDesk.sol:42`), `returned` **sent to the applicant in the same transaction** (nothing to withdraw), `fee` to the router; on a **rejection** the deposit credited and the fee to the router; on an **expiry** or a **cancellation** both credited (§2.5, R7-1). Add the two controls: **Expire** (`expire(appId)`, permissionless, once `now ≥ appliedAt + snap.lapse`) and **Withdraw** (`withdrawRefund()`, or `withdrawRefundToken(asset)` one asset at a time when one cannot be paid), showing `refundOf(applicant, asset)` over `refundAssetsOf(applicant)` (`3fe7f7b7:contracts-portal9/src/ArgusV6TakeoverDesk.sol:239-246`, `:262-274`, `:316-319`, `:330-347`) | `ark-web/app/portal9/token/[address]/page.tsx:86-93`, `:250-261` (`:257` the current fee); `ark-web/lib/portal9CtoStatus.ts:9`, `:22-38` |
| X25 | **The bond copy does not say what a swap needs to latch** (Andrew, round 6, R6-4, Low): the bonded line says only "A launch can be marked bonded by the quote asset rising, not just by buying. The latch is permanent."; the token page shows "Bonded" / "Not bonded" | A public swap latches only if it carries the gas for the confirming read: about **100,000 gas above its estimate** (Andrew; §1.7). **Fix:** the copy says so (draft: "A later public trade marks the launch bonded once the price is past the bond, if it carries enough gas for the bond check: about 100,000 above its estimate. Every trade sent from this site does; a wallet that sends at its bare estimate may not."), next to the badge and the bonded line | `ark-web/lib/portal9TradeCopy.ts:19-20`; `ark-web/app/portal9/token/[address]/page.tsx:137` |
| X26 | **The launch form can sign an unbounded seed limit** (Andrew, round 6, R6-4, Low): `maxSeedQuote` is whatever the creator types ("Maximum seed", default "0.10" quote units), and any value up to `2^256 − 1` passes the draft check; the authorization then covers `maxSeedQuote + openingBuyQuote` for a quote other than USDC | The Portal's only seed guard is `t.seed > p.maxSeedQuote` → `SeedTooExpensive` (`3fe7f7b7:contracts-portal9/src/ArgusV6Portal.sol:404`), so an unbounded limit removes it, and the Permit2 approval is sized from it (§3.1 item 3). **Fix:** sign a **finite** bound: `maxSeedQuote` = the live seed × 1.02, rounded up (§3.1 item 3; AF-35), or a lower value the creator types; a larger value, `2^256 − 1` included, is refused, never signed | `ark-web/app/create/portal9/Portal9LaunchForm.tsx:81`, `:336`; `ark-web/lib/portal9Draft.ts:53-55`, `:99`; `ark-web/lib/portal9Authorization.ts:74-78` |
| X27 | **No quote list** (run C9; #144 predates the add-on, so X27…X33 are mostly "absent"): "Quote token address" is a free-text field defaulting to USDC, with no source shown and no state | The list and each source (§2.6.1) | `ark-web/app/create/portal9/Portal9LaunchForm.tsx:67`, `:293` |
| X28 | **No "price unavailable" state and no warnings:** `previewTerms` reverting shows as a failed preflight; `PriceUnavailable` and `TermsChanged` are decoded nowhere (grep over `ark-web/lib`, `ark-web/app` at the ref: none); no reader is ever called | §2.6.2, §2.6.3 | `ark-web/lib/portal9Preflight.ts:55-58` |
| X29 | **The preview hides the price:** `priceUsed` is read and kept, never shown; no `priceSourceHash`; a changed hash reads "Terms changed before…" with no reason | §2.6.4 | `ark-web/lib/portal9Preflight.ts:17`, `:55`, `:87`; `ark-web/lib/portal9Authorization.ts:73` |
| X30 | **One hop only:** the only v4 encoder is `0x060c0f` (`SWAP_EXACT_IN_SINGLE`); a USDC buyer on a v4 quote has no route. Its one-hop path is right for a holder of Q, and stays. Its receipt check filters by pool id, so it holds for the launch's leg of a route. Its comment on `sqrtPriceLimitX96` names that word differently from the periphery the line builds against, where it is `minHopPriceX36`; 0 either way | §2.6.5 | `ark-web/lib/swap.ts:568-578`, `:583-672`; `ark-web/lib/portal9Trade.ts:310-322`, `:567-576` |
| X31 | **A v4-only basket has no explanation, and nothing to mint with:** the Zap's end tokens are filtered with no reason given, a forced route throws "No whitelisted Zap pool pairs…", and there is no mint or redeem control anywhere (grep at the ref: no `functionName` of either) | §2.6.6 | `ark-web/lib/portal9Zap.ts:134`, `:182-185`, `:256`; `ark-web/app/portal9/token/[address]/TradeControls.tsx:80-87` |
| X32 | **No add-on events; the integrator notes assume a price:** the catalogue has none of the add-on's events. The notes offer `priceUsd(basket)` with no mention that it can answer not ok for an add-on constituent. The adapter's money path needs nothing beyond X11 | §2.6.8 | `ark-web/lib/portal9EventCatalog.ts:78-82`; `ark-web/integrations/INTEGRATOR_NOTES.md:62`; `ark-web/integrations/geckoterminal/README.md:27` |
| X33 | **No add-on config:** no address variables, ABIs, checks or routes file | §2.6.7, §5 | `ark-web/DEPLOYING.md:171-199` (absent) |

Not a contradiction, but noted: #144's launch gas ceiling `min(15,000,000, block gas limit / 2)`
(`ark-web/lib/portal9Execution.ts:8-14`) still covers the dev-lock launch (≤ 13,277,446; spec §0.22 C).

## 8. Link check

Re-run 2026-10-12 (s2) over every path cited in the four files of `docs/portal9/site/` (the three spec files and
`SESSION_LOG_SITE.md`).

**Method.** Each backticked or linked path, minus its `:line` suffix, was resolved with `git cat-file -e`:
- at `HEAD` (`dfbe2b19`), as written or under `contracts-portal9/`, `docs/portal9/` or `docs/portal9/site/`;
- for `[SITE]` paths, at `origin/codex/argus-portal9-site` (`b3fdee41`), as written or under `ark-web/`;
- the new files, in the working tree.

Citations to `portal9/vesting-vault` were checked in `~/argus/p9-vesting`:
- `e8faa2af:contracts-portal9/src/ArgusV6TaxHook.sol:96`, `:105` (`BOND_READ_GAS`, `BOND_READ_RESERVE = 204_000`;
  2026-10-13; at `3339d39f` `:103` read `187_000`, history);
- `docs/portal9/DISCLOSURES.md`, present at `256b3821`;
- register DR-C-90, DR-C-94 and spec v2.30 §0.22 A row C10, all present (DR-C-94 at `e8faa2af`).

**Result: 89 paths, 87 found.** The two not found are expected:
- `docs/portal9/DISCLOSURES.md` is not at this commit; it exists on `portal9/vesting-vault` (`7a047eeb`, read at
  `256b3821`), and its D-1 is quoted in §4.
- `portal9-predicted-addresses.json`, the mainnet manifest, does not exist until the deploy (§5). (At `dfbe2b19` the
  committed `.anvil` file was stale; it was regenerated in `91e262cc`, §5.)

**Line numbers** are not checked by the script. Each `src/`, test, script and config line was re-read in this window.
Each `[SITE]` line in §7 and Appendix B was read on the ref with `git show`.

**Selectors and topics** (§1.3, §1.4, Appendix A) were recomputed with `cast sig` / `cast keccak` (hashes of the
signature text; no build). **2026-10-13:** all of them, and Appendix B's, recomputed again with viem from the vendored
ABIs (§5, "How the selectors were computed"); three corrections.

**2026-10-13 corrections (§6.3).** The link check was not re-run over the whole file. Each citation added or changed for
audit round 2 was read at its ref: `59143672` (`origin/portal9/vesting-vault`), `origin/portal9/keeper-followup`, and
`[SITE]` `b3fdee41`.

**Re-run 2026-10-16 (the audit-final changes, §6.5)** over every path in the four files of `docs/portal9/site/`.
- **Method.** As above, extended. Each backticked or linked path, minus its `:line` suffix (and a `<sha>:` prefix,
  resolved at that commit), was resolved with `git cat-file -e`, the first hit winning, at:
  - `HEAD`, as written or under `contracts-portal9/`, `docs/portal9/` or `docs/portal9/site/`;
  - `[SITE]` `origin/codex/argus-portal9-site`, as written or under `ark-web/` or `ark-web/integrations/`;
  - `origin/portal9/keeper-followup` (`f2c99fbc`), `origin/portal9/vesting-vault` (`cfd928f6`), the audit tag
    `e1fac943`, and `origin/portal9/audit-final-changes`.
- **Result: 143 paths, 135 found as written.** Of the 8 not found that way:
  - 4 are bare file names whose full path the same sentence gives, found there: `PINS.json`, `SOURCES.json`
    (`keeper/abi/p9/` on `portal9/keeper-followup`), `CONTRACTS_TOOLING_FINDINGS.md`
    (`docs/portal9/audit/round2/` on `portal9/vesting-vault` and at `e1fac943`), `portal9LaunchCompanions.ts`
    (`[SITE] ark-web/lib/`);
  - 4 are expected, because they are not repo files: `webhook.json` and `operations.json` (the keeper's runtime files
    under `/state`, `keeper/HANDOFF.md:224-228`), `p8.yaml` (the keeper's runtime module config), and
    `portal9-predicted-addresses.json` (the mainnet manifest, which exists only after deploy, §5).
- **Line numbers** are still not checked by the script. Each line cited in the 2026-10-16 corrections was re-read at
  its ref with `git show`: `e1fac943:src/libraries/ArgusV6LaunchMath.sol:186-188`, `:254-256`;
  `e1fac943:src/ArgusV6Portal.sol:184`, `:213`, `:387`; `e1fac943:src/ArgusV6VestingVault.sol:84`, `:183-189`;
  `e1fac943:src/ArgusV6Basket.sol:93-95`; `e1fac943:src/ArgusV6Zap.sol:29-31`;
  `e1fac943:script/CheckPortal9.s.sol:184-186`; `keeper/HANDOFF.md` at `f2c99fbc`; and `[SITE]` `b3fdee41`.
- **Selectors and topics.** The 2026-10-16 corrections add none, so `recompute-selectors.mjs` was not re-run.

**Re-run 2026-10-17 (M's rulings of 2026-10-17: AF-34 (d) burst count, the explorer, AF-97 extended)** over every path
in the four files of `docs/portal9/site/`.
- **Method.** As on 2026-10-16, with one more ref: `origin/portal9/audit-final-1-keeper` (`8cf5f409`, the keeper half
  of AF-34). The paths were extracted by a fresh script, so the count is not comparable with 2026-10-16's: each
  distinct backticked or linked token that looks like a file path (it has a `/` or a file extension), minus a
  `[SITE] ` or `<sha>:` prefix and its `:line` suffix, URLs and globs skipped.
- **Result: 125 distinct paths, 115 found as written.** Of the 10 not found that way:
  - 6 are found by the full path the same sentence gives: the 4 of 2026-10-16 (`PINS.json`, `SOURCES.json`,
    `CONTRACTS_TOOLING_FINDINGS.md`, `portal9LaunchCompanions.ts`) and §4's `docs/p8-protocol-fee-2026-10-12.json` and
    `docs/FOLLOWUP_2026-10-12.md`, cited as the keeper's (`keeper/docs/` on `portal9/keeper-followup`);
  - 4 are expected, because they are not repo files: `webhook.json`, `operations.json`, `p8.yaml` and
    `portal9-predicted-addresses.json` (as on 2026-10-16).
- **Line numbers** are still not checked by the script. Each line cited in the 2026-10-17 changes was re-read at its
  ref with `git show`: `8cf5f409:keeper/src/modules/p9/monitor.ts` (`IDENTITY_BURST_IDENTITIES = 3`,
  `IDENTITY_BURST_WINDOW_S = 3_600`, the `burst` payload); `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md:234` on
  `origin/portal9/audit-final-changes`; and `[SITE]` `b3fdee41`: `lib/portal9ClaimApi.ts:16`,
  `lib/portal9ClaimSession.ts:8-13`, `:30`, `app/api/portal9/service-health/route.ts:10-16`,
  `app/api/portal9/caller-key/route.ts:9`, `tools/portal9-cto-monitor/README.md:10`.
- **Selectors and topics.** The 2026-10-17 changes add none, so `recompute-selectors.mjs` was not re-run.

**Re-run 2026-10-17 (run C3: the independent review's fixes, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9))** over every path in the four files of
`docs/portal9/site/`.
- **Method.** As on 2026-10-17 (run C2), with a rewritten script (not committed; the count is not comparable with
  C2's 125): each distinct backticked or linked token that looks like a file path (a `/` or a file extension), minus a
  `[SITE] ` or `<sha>:` prefix and its `:line` suffix, URLs, globs and `0x` values skipped, resolved with `git cat-file
  --batch-check` (no lazy fetch), the first hit winning, at a token's own `<sha>:` and then at `HEAD`, `[SITE]`
  `b3fdee41`, `origin/portal9/keeper-followup`, `origin/portal9/vesting-vault`, `e1fac943`,
  `origin/portal9/audit-final-changes`, `portal9/audit-final-1-keeper` (`6ef4bfaf`) and `portal9/audit-final-1`
  (`2e9e5ad3`), under the prefixes of 2026-10-16.
- **Result: 173 distinct tokens** (this paragraph's own citations included). 12 are branch names, not paths
  (`portal9/audit-final-1`, `origin/portal9/…` and the like); each resolves as a ref. Of the **161 paths, 145 were
  found as written.** Of the 16 not found that way:
  - 12 are found by the full path the same sentence gives: the 6 of run C2 less the two keeper docs (now found
    under `keeper/`), so `PINS.json`, `SOURCES.json`, `CONTRACTS_TOOLING_FINDINGS.md` and
    `portal9LaunchCompanions.ts`; §3.8's `fees/arguspad` and `projects/arguspad` (directories under
    `ark-web/integrations/defillama/upstream/`); `DISCLOSURES.md` (`docs/portal9/` on `portal9/vesting-vault`); and
    this run's `ArgusV6Portal.sol` (§6.1), `CanaryPortal9.s.sol` and `DeployPortal9Portal.s.sol` (§5, under
    `e1fac943:contracts-portal9/script/`), `engine.ts` (§3.3, `6ef4bfaf:keeper/src/core/alerts/`) and `monitor.ts`
    (below, `keeper/src/modules/p9/`);
  - 4 are expected, because they are not repo files: `webhook.json`, `operations.json`, `p8.yaml` and
    `portal9-predicted-addresses.json` (as before).
- **Line numbers** are still not checked by the script. Each line cited in run C3 was re-read at its ref with `git
  show`: `e1fac943:contracts-portal9/src/ArgusV6Portal.sol:184`, `:187`, `:189`, `:498`, `:503`, `:644`;
  `src/interfaces/IArgusV6Portal.sol:115`; `src/libraries/ArgusV6LaunchMath.sol:187-188`; `src/ArgusV6Basket.sol:83`;
  `script/CheckPortal9.s.sol:184-188`, `:492`; `script/CanaryPortal9.s.sol:227`;
  `script/DeployPortal9Portal.s.sol:67`; `8cf5f409:keeper/src/modules/p9/monitor.ts:303-304`, `:321-323`, `:326`;
  `6ef4bfaf:keeper/src/core/supervisor/config.ts:124`; `6ef4bfaf:keeper/src/core/alerts/engine.ts:76`, `:156-160`,
  `:165-170`; `6ef4bfaf:keeper/HANDOFF.md:235`; `monitor.ts:364-377` as read in the keeper worktree (committed since
  as `849dc8d1`; re-read there in run C4, below);
  `portal9/audit-final-1:docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §3.2 rows 10, 11; and `[SITE]` `b3fdee41`:
  `lib/portal9Authorization.ts:83-85`, `lib/portal9ClaimSession.ts:31`, `:41-45`, `lib/portal9ClaimApi.ts:16-19`,
  `lib/portal9IdentityOwedBatch.ts:61`, `tools/portal9-cto-monitor/README.md:10`, `package.json:23-24`, `:30`,
  `next.config.js:14`, `:18-19`, `lib/arc.ts:16`, `lib/rpc.ts:42`, `lib/rpcEndpoints.ts:38`.
- **Selectors and topics.** Run C3 adds none, so `recompute-selectors.mjs` was not re-run.

**Re-run 2026-10-17 (run C4: the last citations)** over every path in the four files of `docs/portal9/site/`.
- **Method.** As in run C3, with a rewritten script (not committed; the count is not comparable with C3's 173): the
  refs are those of run C3 with `portal9/audit-final-1-keeper` now at `594e6212`, plus `849dc8d1` and
  `portal9/audit-final-1` at `cbcd0e7d`; the prefixes add `keeper/`; tokens that start with `/`, `@`, `~` or `^`
  (routes, packages, home paths, a regular expression) are skipped as not paths. `GIT_NO_LAZY_FETCH=1`.
- **Result: 171 distinct tokens.** 12 are branch names, not paths; each resolves as a ref. Of the **159 paths, 141
  were found as written.** Of the 18 not found that way:
  - 13 are found by the full path the same sentence gives: run C3's eleven (`PINS.json`, `SOURCES.json`,
    `CONTRACTS_TOOLING_FINDINGS.md`, `portal9LaunchCompanions.ts`, `fees/arguspad`, `projects/arguspad`,
    `ArgusV6Portal.sol`, `CanaryPortal9.s.sol`, `DeployPortal9Portal.s.sol`, `engine.ts`, `monitor.ts`); this run's
    bare `P9_AUDIT_FINAL_CHANGES.md` (`docs/portal9/audit/` at `cbcd0e7d`, as the header and §6.5 give it); and
    Appendix B's `../../contracts-portal9/src`, relative to `[SITE]` `ark-web/lib/` (the tree `contracts-portal9/src`
    at `b3fdee41`);
  - 1 is not a path: `vault.lock`, the vault's `lock` call (Appendix A, §1), matched by its extension;
  - 4 are expected, because they are not repo files: `webhook.json`, `operations.json`, `p8.yaml` and
    `portal9-predicted-addresses.json` (as before).
- **Line numbers** are still not checked by the script. Each line cited in run C4 was re-read at its ref with `git
  show`: `849dc8d1:keeper/src/modules/p9/monitor.ts:364-380` (`burstAlert`: the key `p9:identity-burst:<firstTs>`,
  critical, `{ event: true }`, the payload `identities`, `claims`, `firstTs`, `windowSeconds`, `note`) and `:347-352`
  (the claim's `burst.alert`); the file is unchanged at the keeper branch head `594e6212`; and
  `cbcd0e7d:docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` §4.9 (`:409-428`, the AF-86 row and its items (1)…(15)).
- **Selectors and topics.** Run C4 adds none, so `recompute-selectors.mjs` was not re-run.

**Re-run 2026-10-17 (run C4 follow-up: the burst window)** over every path in the four files of `docs/portal9/site/`.
- **Method.** Run C4's script, unchanged, with the same refs (`portal9/audit-final-1-keeper` is now at `c10cc6c6`).
- **Result: 172 distinct tokens.** 12 are branch names, not paths; each resolves as a ref. Of the **160 paths, 142
  were found as written.** The 18 not found that way are run C4's 18: 13 found by the full path the same sentence
  gives, 1 not a path (`vault.lock`) and 4 expected misses (not repo files). The script gives the same 172, 160 and
  142 on the files as committed at `020b0a25`, before this follow-up, so the one more path and the one more found
  than run C4 records are not this follow-up's.
- **Line numbers** are still not checked by the script. Each line cited in this follow-up was re-read at its ref with
  `git show`: `849dc8d1:keeper/src/modules/p9/monitor.ts:106` (`IDENTITY_BURST_IDENTITIES = 3,
  IDENTITY_BURST_WINDOW_S = 3_600`), `:108-128` (`identityBurst`: the fresh evidence sorted by block time, a window
  `[s, s + 3,600]` from each claim, those containing `ts`, the most identities and the earliest on a tie, at least 3)
  and `:342-346` (the claim recorded first, then the evidence `BETWEEN ts − 3600 AND ts + 3600`). At the keeper
  branch head `c10cc6c6` the constants, `identityBurst` and that query are unchanged; the file is not: `48ca3524`
  (run B5, AF-86 item 4) adds a rollback that recomputes a `p9:identity-burst` alert naming orphaned claims, which
  moves run C4's `:347-352` and `:364-380` down by 17 lines there. This spec cites `849dc8d1`, where they hold.
- **Selectors and topics.** This follow-up adds none, so `recompute-selectors.mjs` was not re-run.

**Re-run 2026-10-19 (run C5: audit round 3, AF-117 … AF-119)** over every path in the four files of `docs/portal9/site/`.
- **Method.** A new script (not committed; its counts are not comparable with run C4's): every backticked or linked
  token that looks like a path, each `:line` variant counted on its own; a `<sha>:path` token resolved at that commit,
  any other at `HEAD`, `[SITE]` `b3fdee41`, `portal9/vesting-vault`, `portal9/audit-final-1` (`5a2a0f3c`),
  `portal9/audit-final-1-keeper` (`c10cc6c6`), `portal9/audit-final-changes`, `portal9/keeper-followup`, `849dc8d1`,
  `e1fac943` and `cbcd0e7d`, as written or under `contracts-portal9/`, `contracts-portal9/src/`, `docs/portal9/`,
  `docs/portal9/site/`, `keeper/` or `ark-web/`. `GIT_NO_LAZY_FETCH=1`. Run on the files at `6750c798` (before this
  run) and as committed now.
- **Result.** Before: 301 tokens, 12 branch names, 289 paths, 248 found. Now: **303 tokens, 12 branch names, 291
  paths, 250 found.** The 41 not found are the **same 41** both times, so this run adds none: run C4's 13 found by
  the full path the same sentence gives and its 4 expected misses (not repo files), with their `:line` variants;
  `vault.lock`'s kind of token (URLs, `src/<file>:<line>` templates, globs, `origin/portal9/…`, webhook URL shapes),
  which are not paths; and `[SITE]` integration files cited below `ark-web/integrations/` (found there). The change:
  `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.30_2026-10-12.md` is no longer cited as a path (§0 binds the spec to v2.32,
  which run A5 writes; run C6 checks its file name, so it is not cited as a path yet), and three are added, all found:
  `e1fac943:src/ArgusV6Portal.sol` (`:304-309`, `:502`) and `e1fac943:src/interfaces/IArgusV6TakeoverDesk.sol`.
- **Line numbers** re-read at `e1fac943` with `git show`: `contracts-portal9/src/ArgusV6Portal.sol:502` (`revert
  BundleCrossedTheBond()`), `:304-309` (`_predict`: `predictToken`, `predictEscrow`, `predictLocker` for `creator`),
  `:232-233` (step 9, `bind(c.token, p.payout, c.creator)`); `src/interfaces/IArgusV6TakeoverDesk.sol:9-10` (holdBps
  1,000, burnBps 500, fee 250 USDC, lapse 14 days) and `:38-44` (`applyForTakeover` pulls the deposit and the fee).
  `P9_AUDIT_FINAL_CHANGES.md` AF-73 read at `5a2a0f3c` (`:375`).
- **Selectors and topics.** This run adds none (behaviour only; A5's are synced in run C6), so
  `recompute-selectors.mjs` was not re-run.

**Run C6 (2026-10-19): the grep for the old values, over the whole site branch** (`git grep -I -e beab4017 -e
BundleCrossedTheBond -e 'v2\.31'`, at this run's item-8 commit `91634b36`). Every hit is fixed or justified:
- **This directory, fixed or kept on purpose.** `0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c` remains only where it is named as the old topic0
  (§1.1 "It was …", §5 run C6's change list, §6.1 "was …", §7 X6, the superseded `recompute-selectors.mjs` row with
  its new header note, and `recompute-selectors-c6.py`'s history check). `BundleCrossedTheBond` remains only as
  removed (§1.2 step 1's citation of `e1fac943:src/ArgusV6Portal.sol:502`, §1.5, §5, §6.1, Appendix A, the C6 script's
  absence check) and in run C5's §8 record above (a line read at `e1fac943`, history). `v2.31` remains only in §0's
  rule that an earlier-version citation is to that version. The root `SESSION_LOG.md` has no hit and is
  byte-identical to `975360975f3c`.
- **Outside this directory, not edited (docs only, site spec only).** `contracts-portal9/src/ArgusV6Portal.sol:52`,
  `:502`, `src/interfaces/IArgusV6Portal.sol:54`, `test/p1d/ArgusV6Portal.t.sol:278`, `:475`, `:487`,
  `tools/mutate/mutants/portal.json:158`: this branch's copy of the contracts, from before run A5 (last changed here in
  `81ff8416`); the final code is `portal9/audit-final-1` (`45f3f996`), where the error is gone, and the copy is
  replaced when the branches meet. `tools/portal9-eventscan/README.md:180`, `tests/fixtures/clean_logs.json` (4),
  `tests/test_eventscan.py:607`: the same, the eventscan as before AF-121 (`24f0c12d` updates it on the contracts
  branch). `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.8…v2.30` (one each), `LANE_REMOVAL.md:208`,
  `PORTAL9_P1D1_REPORT.md` (2), `PORTAL9_P1D2_REPORT.md:501`, `VAULT_AND_LANE_REMOVAL_DESIGN.md:329`: dated records
  of earlier versions, true when written. `portal8-baseline/ArgusV5Portal/ArgusV5Portal.std.json`: Portal 8's own
  source, a different contract.
- **Line numbers** cited by run C6 were re-read at `45f3f996` with `git show`: `contracts-portal9/src/ArgusV6Portal.sol`
  `:129-132` (`launcher`, `creator` in `Ctx`), `:193-196` (the contract-launcher rule and `ContractLauncherWithoutWallet`),
  `:199`, `:211` (`_prepare` with `msg.sender`, with `d.signer`), `:248` (`bind(…, c.creator)`), `:319-326`
  (`_predict(p, launcher)`), `:416-419` (the deploys on `c.launcher`), `:591-594` (`emitLaunched` with `c.creator`,
  `c.launcher`), `:641-655` (`hookInitCodeHash(launcher, …)`); `src/interfaces/IArgusV6Portal.sol:98-119` (`Launched`,
  `launcher` at `:118`); `src/ArgusV6TakeoverDesk.sol:205-212` (approval: `routerFeesOwed += fee`), `:330-337`
  (`_refund`: REJECTED credits the fee to `routerFeesOwed`). The `[SITE]` paths added (§7 X18, X19; Appendix B) were
  found at `b3fdee41`; every other path run C6 adds resolves at its ref.

**Run C7 (2026-10-21): the site folder against the final contracts and spec v2.32.** The contracts branch
`portal9/audit-final-1` at **`3fe7f7b7`** (its `contracts-portal9/src/` identical to `45f3f996`'s; spec v2.32,
the deploy-scripts report and the register unchanged since `45f3f996`; `P9_AUDIT_FINAL_CHANGES.md` reconciled in run
A6, residuals AF-123…AF-137; the `.anvil` set regenerated in `3135b845`), read with `git show` and `cast`; no RPC, no
build.
- **Contradictions found and fixed** (§6.8): the ABI source (`e8faa2af` → the deployed commit's build; item 1);
  DR-S-06's status (item 2); the DR-S-02 second endpoint, which run C5 called "the pinned paid node" while the
  register (DR-S-02 (am)) makes it the allowlisted endpoint the primary is not, `rpc.mainnet.arc.io`, and #144
  refuses one equal to the primary (§5, §6.2 O13, §6.6 AF-118); §3.5's catalogue line for `Launched` (now with
  `launcher`); §5's "the next full rehearsal (run A6) regenerates" the `.anvil` set (done, `3135b845`) and "no address
  in this spec is a production value" (Arc's own addresses are now listed). The selectors, errors, topics and the
  values made full: `recompute-selectors-c6.py`, 79 checked, 0 not matching.
- **The grep, redone** (`git grep -I -e beab4017 -e BundleCrossedTheBond -e 'v2\.31'`, on the files as committed
  with this paragraph, run C7's item 6): **73 hits in 40 files**. In this directory, 31 (this paragraph's own two
  included): each names the old topic0 or the removed error as old
  or removed, or is a record (run C6's §6.7 row and (s13) log entry, this section's C5, C6 and C7 paragraphs, the
  superseded `recompute-selectors.mjs`, `recompute-selectors-c6.py`'s history and absence checks); `v2.31` only in
  §0's earlier-version rule. Outside it, 42, the same files and lines run C6 listed (this branch's pre-A5 contracts
  and eventscan copies, AF-132; the dated PRDs v2.8…v2.30, `LANE_REMOVAL.md:208`, `PORTAL9_P1D1_REPORT.md:56`, `:58`,
  `PORTAL9_P1D2_REPORT.md:501`, `VAULT_AND_LANE_REMOVAL_DESIGN.md:329`; Portal 8's baseline); not edited (docs only,
  site folder only). The root `SESSION_LOG.md` has no hit and is byte-identical to `975360975f3c`.
- **Line numbers** cited by run C7 were re-read at their refs with `git show`: `3fe7f7b7:`
  `docs/portal9/deploy/portal9-deploy-config.json:5`, `:144`; `contracts-portal9/script/Portal9ArcConstants.sol:13`,
  `:20`, `:22`; `script/Portal9DeployBase.sol:253`, `:829-834`, `:837`; `src/ArgusV6Portal.sol:93`, `:103`;
  `src/libraries/ArgusV6LaunchMath.sol:96-97`; `docs/portal9/DECISIONS_REGISTER.md:1812-1822` (DR-S-06) and `:1779-1789` (DR-S-02, its (am)
  update); `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md:2667-2670` (Arc USDC's two `Transfer` logs);
  keeper `d0c40dff:keeper/abi/p9/SOURCES.json`, `PINS.json`; and `[SITE]` `b3fdee41`: `ark-web/DEPLOYING.md:180-189`,
  `:249`, `ark-web/tools/portal9-indexer/endpoints.ts:25-29`, `ark-web/lib/serverRpcEnv.ts:15`.

**Run C8 (2026-10-31): Andrew's rounds 6 and 7.** Each `[SITE]` line cited in §6.9 and in §7 X5, X11, X20…X26 was
read at `b3fdee41` with `git show`, and each contract line at `3fe7f7b7` (`git -C ~/argus/p9-af-contracts show
3fe7f7b7:<path>`; `src/` unchanged at the tag `8cabeeb5`). No RPC, no network call, no build. The whole-file link
check was not re-run. `recompute-selectors-c6.py`: 79 checked, 0 not matching (no value it checks changed).

**Run C9 (2026-11-02): the v4 quote add-on.** Each of the 116 citations in §2.6, §6.10 and X27…X33 that names a path was resolved at its ref with `git show`,
and its line range checked against that file's length by a script (bare `:line` citations are outside that check) (`[ADDON]` at `da459cd1`, `src/` at `3fe7f7b7`, `[SITE]` at
`b3fdee41`, `[KEEPER]` at `ca2af9d2`); the lines themselves were read at those refs. `git diff 3fe7f7b7 da459cd1 --
contracts-portal9/src` is empty. No RPC, no network call, no build. The whole-file link check was not re-run.
`recompute-selectors-c6.py`: 79 checked, 0 not matching. `recompute-selectors-c9.py`: 83 values, 105 checks, 0 not matching.
