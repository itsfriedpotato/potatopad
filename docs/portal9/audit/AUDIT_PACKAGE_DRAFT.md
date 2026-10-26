# Portal 9 (V6 line): audit package, DRAFT (R15a)

**Status: draft for P6.** The code to audit does not yet exist on one branch. The P5 full-line merge
(`portal9/p5-full-line`, W2) brings `origin/portal9/main` (P1–P3), `portal9/p4c-bucket-split` (P4) and
`portal9/p2b-baskets` (P2b baskets) together. This draft is written against those three refs, measured 2026-10-03, and
is updated when the merge lands. Spec: `ARGUS_PORTAL9_PRD_FINAL_v2.17_2026-10-03.md` (SHA-256
`d7dc65fa645f90a7db7daadf12af8b3f5a3b8bb92c8640ebbc95146b940301a0`).

**Audit gate (§9.3).** No mainnet deploy until an independent audit of the V6 line reports zero open Critical/High
findings. Every Medium is fixed or accepted in writing by M. After deploy, every contract is byte-matched to the audited
source. **The auditor is not yet named** (§0.1 item 2; Andrew Seb is not re-auditing).

## 1. What to tag

| Ref | SHA | Content |
|---|---|---|
| `origin/portal9/main` | f6e56e65 | P0–P1d-2, P2a CreatorRegistry, P2 TakeoverDesk, P3 IdentityClaims, P2/P3 integration (R11c) |
| `portal9/p4c-bucket-split` | f69791a2 | P4a/P4b/P4c LaneExecutor + P4 integration (R10c); not merged into main |
| `portal9/p2b-baskets` | f9b47bd8 (origin: 97d9ea3a + local docs commit) | P2b Basket, BasketFactory, Zap; QuoteRegistry/FeeRouter/Portal basket changes; not merged |
| `portal9/deploy-config` | d712c4b5 | p2b-baskets + the deploy-config proposal (no `src/` change) |

**Proposed tag:** `portal9-audit-1` on the P5 full-line commit that passes `make ci` with every gate green, plus the
lock-vault source, once R-LV-1 is frozen (§6). The auditor receives that commit hash, this file, and the standard-JSON
inputs from `make stdjson` (`out/build-info/*.json`).

## 2. Scope

Paths are under `contracts-portal9/src/`. Runtime is the via-IR runtime size, measured in R15a with
`forge build --sizes --skip test --skip script` on clean copies of each ref. Every figure matches the phase reports.
Margin is against the project gate of **24,000 bytes** (`MAX_RUNTIME_BYTES`). Add 576 to get the EIP-170 margin. LOC is
raw `wc -l` / SLOC (no blanks, comments or NatSpec). Branch: M = main, C = p4c, B = p2b-baskets; MCB = byte-identical on all three.

| Contract | Kind | Branch | LOC raw / SLOC | Runtime (bytes) | Margin |
|---|---|---|---|---|---|
| `ArgusV6Portal` | singleton | M, C (identical); B differs (basket `termsHash`) | 790 / 590 | 22,191 (B: 22,259) | 1,809 (B: **1,741**) |
| `factories/ArgusV6PartsFactory` | singleton | MCB | 83 / 54 | 22,376 | **1,624** |
| `ArgusV6LaneExecutor` | singleton | C | 722 / 515 | 19,898 | 4,102 |
| `factories/ArgusV6HookFactory` | singleton | MCB | 37 / 20 | 18,251 | 5,749 |
| `ArgusV6TaxHook` | per launch | MCB | 627 / 433 | 15,326 | 8,674 |
| `ArgusV6Escrow` | per launch | MCB | 621 / 436 | 14,953 | 9,047 |
| `ArgusV6QuoteRegistry` | singleton | M, C; B differs | 447 / 329 (B: 594 / 443) | 9,838 (B: 13,623) | 14,162 (B: 10,377) |
| `ArgusV6IdentityClaims` | singleton | M | 440 / 300 | 12,051 | 11,949 |
| `ArgusV6CreatorRegistry` | singleton | M | 500 / 348 | 11,884 | 12,116 |
| `ArgusV6TakeoverDesk` | singleton (permanent) | M | 355 / 242 | 9,643 | 14,357 |
| `factories/ArgusV6TokenFactory` | singleton | MCB | 46 / 30 | 9,534 | 14,466 |
| `ArgusV6BasketFactory` | singleton | B | 88 / 63 | 9,209 | 14,791 |
| `libraries/ArgusV6LaunchMath` | **deployed, linked library** | MCB | 212 / 151 | 8,264 | 15,736 |
| `ArgusV6Zap` | singleton | B | 285 / 210 | 7,890 | 16,110 |
| `ArgusV6Token` | per launch | MCB | 287 / 194 | 6,426 | 17,574 |
| `ArgusV6Locker` | per launch | MCB | 156 / 113 | 5,032 | 18,968 |
| `ArgusV6FeeRouter` | singleton | M, C; B differs | 134 / 98 (B: 171 / 124) | 3,661 (B: 4,696) | 20,339 (B: 19,304) |
| `ArgusV6Basket` | per basket | B | 128 / 94 | 4,383 | 19,617 |
| `readers/ArgusV6UniV3TwapReader` | singleton | MCB | 27 / 20 | 3,917 | 20,083 |
| `readers/ArgusV6AeroLiteTwapReader` | singleton | MCB | 29 / 20 | 3,913 | 20,087 |
| `readers/ArgusV6UniV4SpotReader` | singleton | MCB | 57 / 43 | 1,966 | 22,034 |
| `ArgusV6LineControl` | singleton | MCB | 78 / 55 | 1,878 | 22,122 |
| `readers/ArgusV6TwapReaderBase`, `base/ArgusV6FactoryBase`, `base/ArgusV6SafeOwned` | abstract | MCB | 88/61, 54/38, 25/14 | — | — |
| `libraries/` internal: `ArgusV6FeeMath` 73/36, `ArgusV6Fees` 36/10, `ArgusV6RewardAccounting` 140/96, `ArgusV6SwapCases` 116/74, `ArgusV6SwapHandshake` 86/60, `ArgusV6PriceMath` 33/21, `ArgusV6PriceVenueKinds` 16/6 | internal (inlined) | MCB | as listed | — | — |
| `types/ArgusV6Types` | types | MCB | 222 / 144 | — | — |
| `interfaces/*` (18 files) | interfaces | varies | 1,747 / 824 | — | — |
| **Lock vault** (Redbullish, DEC-4) | singleton | **not written** | — | — | — |

**Totals (union of the three refs, 50 files, largest variant of each):** 5,058 SLOC outside interfaces, plus 824 in
interfaces. `src/` raw lines per ref: main 7,344 (46 files), p4c 6,615 (44), p2b 6,646 (46).

**The merged line has not been measured.** The Portal on the merge is expected to be p2b's 22,259 bytes (margin
1,741), because main's and p4c's Portal sources are identical and p2b adds one `termsHash` line. That is an inference,
not a measurement. R-POR-12 requires ≥ 1,500 bytes of margin.

**Also in scope:** `script/HookSaltMiner.sol` (the off-chain miner whose output the Portal checks; mutation-tested in
P1d-2). **Out of scope:** `test/**`, mocks, `tools/**`, `contracts-ark/**`, `portal8-baseline/**`.

## 3. Architecture summary

Portal 9 is an immutable launchpad line on Arc (chain 5042) over Uniswap v4 (PoolManager
`0x8366a39cc670b4001a1121b8f6a443a643e40951`, PositionManager `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b`). It replaces
Portal 8 for new launches. There are no proxies, no delegatecall upgrades and no selfdestruct. The only delegatecall is
the Portal into its linked `ArgusV6LaunchMath` library.

- **One-transaction launch** (`ArgusV6Portal.launch` / `launchWithPermit`; §5): the pause and deadline check, a USDC
  launch fee, quote admission plus a fresh price, the `termsHash` check, then CREATE2 deploys of the token, escrow +
  locker and hook (each salt folds in the Portal and the caller). The token's exclusions are frozen, the pool is opened
  at a USD-anchored start tick and the whole 1B supply is seeded single-sided into the locker. The creator is bound in
  the CreatorRegistry, a mandatory one-cent seed buy is burned to `0x…dEaD`, and an optional taxed opening buy runs.
- **Per launch:** `ArgusV6Token` (1B fixed supply, O(1) per-swap dividend ledger), `ArgusV6TaxHook` (quote-only fee
  machine: exactly the creator's 1–10% per leg plus a 3-second anti-snipe surcharge; fees **booked as ERC-6909 mints**,
  never transfers; rate-limited reference tick `MAX_STEP` 10; outside-liquidity gate; USD bond latch), `ArgusV6Escrow`
  (treasury share off the top, then creator / burn / dividends / liquidity / lock lanes; balance-derived over ERC-20 +
  6909), `ArgusV6Locker` (add-only LP custody).
- **Money flow (§4.2):** hook → 6909 to escrow (fee − reclassified) and router (surcharge + reclassified). The escrow
  pushes the treasury share to `ArgusV6FeeRouter` (80/20 buyback/team, independent legs). The creator lane goes to a
  WALLET, up to 10 SPLIT legs, or an IDENTITY bucket (pulled through `ArgusV6IdentityClaims` under 2-of-3 server
  signatures). Burn / lock / liquidity budgets are spent by the permissionless `ArgusV6LaneExecutor` (BUY group = burn +
  lock in one swap; LIQUIDITY group; shared anchor; per-group, quote-metered buyback bucket `CAP` = θ/2 per 1,200 blocks).
- **Governance singletons:** `ArgusV6LineControl` (pause, `treasuryBps`, launch fee, DEX factories for `markPool`, pauser),
  `ArgusV6QuoteRegistry` (pricing only: quote admission, 1–3 price pools on approved venues via three readers, a shared bond
  price per quote), `ArgusV6CreatorRegistry` (payout config, payee set, `lastActive`, recovery, payout-change requests),
  `ArgusV6TakeoverDesk` (CTO applications, deposits, Safe approval), `ArgusV6IdentityClaims` (provider allowlist, claims,
  Safe identity powers).
- **Baskets (§6.16):** `ArgusV6BasketFactory` creates fixed-quantity, fully collateralised `ArgusV6Basket` tokens (≤ 3
  constituents) admitted as quotes. `ArgusV6Zap` buys or sells a basket-quoted launch with USDC or a constituent.
- **Address cycles** are broken with deployer-only one-shot setters. `wire` runs the R-POR-11 cross-check, and launches
  stay paused until it passes.

## 4. Trust model and admin powers (§7, complete)

Every role belongs to a **new Safe** with no modules (or a module guard), without the hot deployer EOA as an owner, with a
stated threshold. The **pauser** is a separate key that can only pause launches. The lane executor has **no pause** (§15).

| Power | Contract | Holder | Delay | Reaches existing launches? |
|---|---|---|---|---|
| Pause new launches | LineControl | Safe or pauser | instant | No |
| Unpause | LineControl | Safe | instant | No |
| Set `treasuryBps` (0–7,000) | LineControl | Safe | instant | No (snapshotted) |
| Admit/size a quote, set its price pools (1–3), set `minCrankRaw`, revoke | QuoteRegistry | Safe | instant (clears the shared bond price) | Economics: no. **Price source: yes** (live-USD bond, R-MCAP-7) |
| Approve a price venue or register a pool reader | QuoteRegistry | Safe | instant, event | Yes, via pools set on it |
| Set the price-read gas cap (120,000–500,000) | QuoteRegistry | Safe | instant, event | Yes: price reads for launches and the bond |
| Recover a closed epoch's leg address | CreatorRegistry | Safe | instant, event | That old leg's pull-claimable balance only |
| Approve a DEX factory (+ venue kind) for `markPool` | LineControl | Safe | instant, add-only | Yes: dividend classification |
| Set the launch fee (0–50 USDC) | LineControl | Safe | instant, event | No |
| Set the pauser key | LineControl | Safe | instant, event | No |
| Set the Zap's whitelisted pools | Zap | Safe | instant, event | No |
| Wire the BasketFactory into the QuoteRegistry / FeeRouter | QuoteRegistry, FeeRouter | Safe | one-shot, event | No |
| Set router wallets and ratio | FeeRouter | Safe | instant | Yes: all future distributions |
| Recover one payout wallet (`recoverLeg`) | CreatorRegistry | Safe | instant (verbal notice) | **Yes: that wallet's share, including undrawn** |
| Approve a creator's own payout-change request | CreatorRegistry | Safe (request only from the current payout wallet) | instant | Yes: that wallet, with on-chain consent |
| Approve / reject a CTO | TakeoverDesk | Safe | instant (after `minAge`) | **Yes: that launch's future stream** |
| Set CTO parameters (bounded, Q-P2B-3) | TakeoverDesk | Safe | instant | No (snapshotted) |
| Change the identity signer set / threshold, pause signing | IdentityClaims | Safe | instant | Yes: claim flow |
| Add a provider | IdentityClaims | Safe | instant, add-only | No |
| Reassign an identity launch (never claimed) | IdentityClaims | Safe | instant (3-day verbal notice) | **Yes** |
| Migrate an identity | IdentityClaims | Safe | instant | **Yes** |
| Emergency-sweep identity fees | IdentityClaims | Safe | instant (verbal warning) | **Yes: to any address** |
| Lock vault powers | Lock vault | TBD (Redbullish, DEC-4) | TBD | TBD: listed here before freeze |
| Create a basket and admit it | BasketFactory, QuoteRegistry | Safe | instant | No (composition immutable) |

**No key can** change a hook's taxes, surcharge schedule, bond milestone, `MAX_STEP`, crank parameters or bucket; touch LP
positions or locked tokens; move the treasury, burn, liquidity, lock or dividend lanes; change exclusions (other than
DEX-pool classification); or upgrade anything.

**Off-chain trust:** the 2-of-3 identity signer set authorises identity payouts with no limit (accepted, §15). Owners and
infrastructure for the three signers and the claim monitor are not yet named (§0.1 item 3). **AF-01 / AF-70 (M,
2026-10-15, confirmed 2026-10-16):** the three keys are held by three **independent** signing services, one each.
**GOV-02 stays "reduced and accepted" on an independent 2-of-3 set**; the option-A note drafted for this package
(`POTATO_HANDOFF.md` (d) item 5, 2026-10-06) is **withdrawn** and is not part of it. The site and relayers
simulate every launch (§8.1).

## 5. Accepted risks (§15, signed off by M)

The auditor should treat these as known and accepted. A finding that only restates one is Info.

1. **AR-2** Snipe-listed EOAs may buy from launch block + 1.
2. **AR-3** The opening buy is uncapped below the bond (up to ~76% of supply).
3. **AR-4** The Safe is the final authority on CTOs.
4. **AR-5** Circle may blocklist any address; only the blocked recipient's own payout reverts.
5. **Safe instant powers** (§7): recovery, reassignment, migration, emergency sweep, router wallets and ratio, fee share.
6. **Unbounded identity risk:** claims are immediate and unlimited. A hacked social account drains that identity, and two
   compromised signers drain every identity balance. The only response is the Safe pause.
7. **Buyback pacing:** the bucket caps buybacks at θ/2 of impact per ~10 min. Pump-and-hold for more than ~10 min can
   front-run buybacks for small, bucket-bounded profit (fork: +296 USDC after 2 h at a 16% budget).
8. **Crank-safety evidence** rests on fork tests of option C (now reproduced on the real contracts, P4).
9. **80% of revenue to the hot dev wallet** (changeable by the Safe).
10. **No creator-initiated rotation without the Safe** (R-CR-3b; no waiting period on the request).
11. **Revenue** drops ~30% at equal volume (hidden 1% removed).
12. **Directed launches:** `reassign` is blocked once claimed; migration or emergency sweep instead.
13. **Live-USD bond:** the badge follows the quote's oracle; the latch is permanent; an outage delays the badge, never trading.
14. **Uniswap v4 protocol fee** (up to 0.1%, not Argus-controlled).
15. **No launch-price limit** beyond R-QR-3.
16. **Instant price-pool change** (DEC-8): a wrong source can mark every unbonded launch on that quote bonded, permanently.
17. **Creator of record keeps a launch CTO-proof** with a free claim every 3 days (DEC-2).
18. **Gas and seed share one USDC balance.**
19. **The lane executor has no pause.**
20. **`minCrankRaw` fixed in quote units** at launch.
21. **Basket constituent issuer risk** (R-BSK-7), including a FeeRouter blocklisted by a constituent issuer.
22. **A refused launch on a migrated-away identity key burns ~10.3M gas** (no Portal pre-check, v2.17).
23. **Pump-and-hold is delayed, not removed.**
24. **Lock-vault dependency** (DEC-4): a vault bug reaches every launch's locked tokens; the vault is in this audit's scope.
25. **Block time** (DEC-3): every window is a block count; faster blocks shrink them in real time.
26. **HOOK-11 clamp edge** (v2.20, R15b Q4): when `reclassified > fee` the clamped excess stays in the escrow and is also
    counted in `totalReclassifiedRaw`, so `receipts()` over-counts by that excess (whole wei; ~1e11 carry retirements to
    reach). **Evidence:** `test/p1c/ArgusV6TaxHook.t.sol::testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess`
    (R16b): the over-count is exactly the excess and no more, the escrow stays solvent, and `pushTreasury` pays exactly the
    excess to the router as dividend surplus.

## 6. Open items the auditor must know about

| # | Item | State (2026-10-03) | Effect on the audit |
|---|---|---|---|
| 1 | **Lock vault R-LV-1** (§0.1 #1, DEC-4) | **OPEN.** `src/interfaces/IArgusLockVault.sol` is still the "!!! PLACEHOLDER !!!" file on every branch (`notify` and `deposit` both declared); tested only against `MockLockVault`. Spec required it frozen before **P4 exit**, and P4 has run to R10c without that. R-EX-0's lock leg stays OPEN (v2.17 R10c Q2) | The vault and the executor's lock path cannot be audited until the interface is frozen and the vault exists. A vault change after the audit means a new executor **and** a new Portal (Q-7) |
| 2 | Independent auditor (§0.1 #2) | Not named | Blocks P6 |
| 3 | Identity signers and claim monitor (§0.1 #3) | Owners / infrastructure not named. **2026-10-16:** three independent services, 2-of-3 (AF-01); their addresses are a deploy input (Potato); claim alerts go through the keeper's webhook (AF-34) | Off-chain; GOV-02 reduced and accepted on an independent 2-of-3 set (no option-A note, AF-70) |
| 4 | Deploy config (§0.2 #10b) | Proposed on `portal9/deploy-config`; **Q1–Q5 unanswered** (minLiquidity basis for drained pools; admit or defer XAUM, which fails the $10k test; GBPA cardinality; basket unit $1; 5% reference move). Addresses (Safe, pauser, deployer, wallets, vault) are null | Config, not code; the auditor should review `twapWindow` / `minLiquidity` against R-QR-3 |
| 5 | P5 full-line merge | In progress (W2); p2b-baskets not yet in it. **Merge hazard:** `test/p2b/P2bBase.sol` and `test/p2b/mocks/P2bMocks.sol` exist on main (desk) and on p2b-baskets (baskets) with different contents, and both declare `abstract contract P2bBase` | The audit commit must be the merged line |
| 6 | Signed heartbeat (CTO-C) | Shipped (P2a), §0.2 #11 not ticked | Housekeeping |
| 7 | R11c Q5 (`Scratch.t.sol` / `Smoke.t.sol` names) | M's call, pending | None |
| 8 | Main's docs | `docs/portal9/` on main has specs only up to v2.14, so `tools/check-reqs` checks against v2.14 | Copy v2.17 in during P5 |
| 9 | No CI for Portal 9 | `.github/workflows` covers `contracts-ark` only; every "make ci green" is a local run | Add a Portal 9 workflow before P6 so the auditor's commit has a CI record |
| 10 | No deploy script | Only `script/MineHookSalt.s.sol` / `HookSaltMiner.sol` exist; the deploy order lives only in test fixtures | P7 needs one; the auditor should review it (it fixes the library link) |

## 7. Deploy procedure (§10, summarised)

0. Testnet run first (Arc testnet had no official v3/v4 as of 2026-09-06; the test plan names the stack it deploys).
1. Stand up the new Safe and the pauser key. Remove modules. The hot deployer EOA is not an owner.
2. Deploy key (not the hot EOA), through the canonical CREATE2 deployer `0x4e59b44847b379578588920ca78fbf26c0b4956c`.
   Every contract with a one-shot setter takes `deployer` as a constructor argument (Q-D1). The R-POR-11 cross-check
   runs at the last setter, and launches stay paused until it passes.
3. Order: LineControl → QuoteRegistry → FeeRouter → **lock vault (verified first)** → LaneExecutor → IdentityClaims →
   CreatorRegistry → TakeoverDesk → TokenFactory / PartsFactory / HookFactory → price readers, BasketFactory, Zap →
   **`ArgusV6LaunchMath`, then the Portal linked to it** → one-shot setters and the cross-check.
4. Configure: price venues; ~~the seven quotes (USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA)~~ **six quotes at deploy
   (USDC, EURC, cirBTC, XAUM, ARGUS, GBPA; WETH is admitted later by runbook §6.4: run A12, 2026-10-25, DR-C-107; noted
   2026-10-26, run A14)** with the R-QR-4 routes (EURC on two TWAP pools);
   `launchFee = 0`; `treasuryBps = 3000`; providers `x`, `github`; the identity signer set (3, threshold 2) before unpause;
   router wallets; DEX factories for `markPool`.
5. Reproducible build (below). Verify all sources, byte-match, run the wiring checks. Seed one exact-match verification
   of each per-launch type (token, hook, escrow, locker) on Sourcify and Etherscan.
6. Canary: one internal launch per quote; exercise every lane, a claim, a CTO dry-run and a recovery dry-run. Then unpause.

## 8. Build, test and compiler settings

**Toolchain:** forge 1.7.1 (4072e487); solc **0.8.26+commit.8a97fa7a**. Submodules: forge-std f3dae6e6 (v1.17.0),
openzeppelin-contracts 5fd1781b, permit2 cc56ad0f, v4-core 59d3ecf5, v4-periphery 03b2d093.

**`contracts-portal9/foundry.toml` `[profile.default]`** (byte-identical on main, p4c, p2b, deploy-config; frozen since
P1d-2, v2.13):

```toml
solc_version = "0.8.26"
auto_detect_solc = false
evm_version = "cancun"
optimizer = true
optimizer_runs = 200
via_ir = true
bytecode_hash = "ipfs"
cbor_metadata = true
build_info = true
extra_output = ["storageLayout"]
# no `libraries` key: CI builds stay unlinked (Q-R8-10)
```

**Commands** (run on the machine with the repo). The fork tests read `ARC_RPC_URL` only, through
`test/arc/ArcForkRpc.sol`, with no public fallback (spec v2.22 §0.14 R16a Q3, v2.23 §0.15 R17d Q5): with it unset, a fork
test fails at `setUp` and reaches no network. Every fork test lives under a `fork/` directory, so `make ci` opens no fork
and needs no `ARC_RPC_URL`; `make ci-fork` runs the fork tests, pinned at Arc block 23,926,200, and refuses to start
without it:

```bash
cd contracts-portal9
make ci                       # build -D warnings, sizes (≤ 24,000 bytes), forge test without the fork suites, check-reqs --report
ARC_RPC_URL=<an Arc RPC endpoint> make ci-fork   # build -D warnings, the test/*/fork/* suites only
FOUNDRY_PROFILE=ci make ci    # fuzz runs 5,000
make reqs-strict              # fail on any uncited on-chain MUST
make stdjson                  # list out/build-info/*.json (the standard-JSON inputs)
```

**`ArgusV6LaunchMath` linking (Q-D8, Q-R8-10).** The library is public and deployed. The Portal reaches it by
DELEGATECALL; `collect(bytes,uint256,uint256,address)` is non-view (re-decodes the Portal's own calldata; listed for the
auditor, Q-R8-6). Placeholder `__$16421dfc211c68467cbea310b7fabb832b$__`, at runtime link offsets 637, 14,753, 14,856 and
initcode offsets 1,359, 15,475, 15,578 (measured on main). For deploy:

1. Compute the library's CREATE2 address (deployer `0x4e59…956c`, salt, `keccak256(initcode)`).
2. Build the Portal with the address in `settings.libraries`:
   `forge build --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<address>`.
   **Do not link after compiling.** P1d-2 measured that a post-linked Portal differs only in the 53-byte CBOR tail,
   which breaks Etherscan's exact match (DEC-6).
3. Etherscan standard JSON for the Portal: compiler v0.8.26+commit.8a97fa7a, `optimizer {enabled: true, runs: 200}`,
   `viaIR: true`, `evmVersion: "cancun"`, `metadata.bytecodeHash: "ipfs"`,
   `libraries: {"src/libraries/ArgusV6LaunchMath.sol": {"ArgusV6LaunchMath": "0x<address>"}}`. The library itself is
   verified with the same settings and no `libraries` entry.

No deploy profile, script or `--libraries` invocation is committed yet (open item 10).

## 9. Evidence for the auditor (as of R15a)

- Requirement coverage (`tools/check-reqs --report`): main 94/107 on-chain MUSTs cited (13 uncited: R-BSK-1…7 live on
  p2b, R-EX-0/1/3/4/5 on p4c, R-LV-1). The union of main + p4c + p2b gives 107/107. Checked against spec v2.14, the
  newest spec on main.
- Tests: 517 functions (main 378, p4c +99, p2b +40). Invariants: `INVARIANT_COVERAGE.md` (8 of 18 have no invariant or
  fuzz test).
- Portal 8 findings → V6: `AUDIT_REGRESSION_MAP.md`.
- Mutation: `MUTATION_COVERAGE.md` (manual, uncommitted runners; FeeRouter core, RewardAccounting, Token, Locker,
  readers and factories unmutated).
- Portal 8 harness port: `HARNESS_PORT_PLAN.md` (the harness is not on this machine).
- Differential vs Portal 8: `DIFFERENTIAL_PLAN.md` (none written yet).
- Fork attack suite and Portal 8 replay: P4b/P4c reports on `portal9/p4c-bucket-split`.

## 10. Static analysis: Slither's reentrancy detectors (AF-49, 2026-10-16)

**The gap `R2` reported.** `R2`'s Slither 0.11.6 run (2026-10-15) over the whole build (533 contracts: `src/`, the
tests, the scripts and the libraries) could not run the reentrancy detectors: their analysis exceeded Python's recursion
limit. Its curated run of the 28 other detectors gave 125 results, none a real defect (`P9_AUDIT_FINAL_CHANGES.md` §6).
Row AF-49 (CONFIRMED by M, 2026-10-16): run them alone, with a raised recursion limit or per contract on `src/`.

**Run (session (al), on `portal9/audit-final-1`; `src/` byte-identical to the audit tag `portal9-audit-2026-10-14`).**
Slither 0.11.6 (Python 3.12 venv), crytic-compile on a scratch Foundry project holding only `src/` and `lib/` (symlinks),
with the line's compiler settings (solc 0.8.26, via-IR, optimizer 200, cancun, the eight remappings of
`contracts-portal9/foundry.toml`). The `src/` build alone takes 16 s and 0.44 GB: the full build's 31.5 GB comes from the
tests. Command (from the scratch project, after `forge build`):

```bash
slither . --foundry-ignore-compile --exclude-dependencies \
  --detect reentrancy-eth,reentrancy-no-eth,reentrancy-benign,reentrancy-events,reentrancy-unlimited-gas,reentrancy-balance
```

**Result: the detectors run to completion at Python's DEFAULT recursion limit** once the test tree is out of the build
(154 contracts, 6 detectors, 4.7 s, 0.62 GB). The recursion problem is in the test contracts, which are out of the audit
scope; no raised limit was needed. 27 results, 0 real defects:

| Detector | Impact | n | Where | Why none is a defect |
|---|---|---|---|---|
| `reentrancy-no-eth` | Medium | 5 | `FeeRouter._unwrap`, `LaneExecutor.crank`, `CreatorRegistry.ctoApply`, `CreatorRegistry.reassignIdentity`, `Portal.launchWithPermit` | Three sit under `nonReentrant` (`_unwrap` is reached only from `FeeRouter.redeem` / `distribute`; `crank`; `launchWithPermit`). `ctoApply` is callable only by the TakeoverDesk inside its `onlySafe nonReentrant` `approve`; `reassignIdentity` only by IdentityClaims (the Safe's `reassign`). Every external callee is a line contract (the line's basket, escrow, locker, PoolManager, factories, vault), and the escrow's fund movers are themselves `nonReentrant` (R-ESC-8) |
| `reentrancy-benign` | Low | 10 | `Portal._execute` / `launch`, `FeeRouter._unwrap`, `IdentityClaims.reassign` / `_payAll`, `TaxHook.afterSwap`, `LaneExecutor._executeBuy` / `_executeLiquidity`, `CreatorRegistry.ctoApply`, `Escrow._claimDividends` | State written after a call to a line contract (or, in `launch`, after pulling USDC from the launcher), inside the guarded or single-caller paths above |
| `reentrancy-events` | Low | 12 | `CreatorRegistry` (seven paths), `IdentityClaims._payAll`, `BasketFactory.create`, `Locker.increaseLiquidity`, `TaxHook._book` / `afterSwap` | An event emitted after a call to a line contract; ordering only |

**For the external auditor.** Reentrancy is the one class the static pass had skipped; it is now covered on `src/`. The
dynamic evidence stays as before: the vault's guard is exercised by `R2`'s vault adversarial test ("re-entrant deposit
stopped only by the guard") and by `test/vault/ArgusV6VestingVault.t.sol::test_reentrantToken_lockInsideLockIsRefused`.
The JSON output is not committed (it embeds local paths); the command above regenerates it. A run over the whole build
(tests included) with a raised limit was not attempted here: this machine has 16 GB, and the full build-info is 1.8 GB.

## 11. P9 audit final changes: the four contract Lows of audit round 2's follow-up (`R2 J8`; 2026-10-16)

Each is the dev team's decision with its reason, CONFIRMED by M (2026-10-16); **none is coded** (no `src/` change,
rule 1). A finding that only restates one of these is Info. Source: `P9_AUDIT_FINAL_CHANGES.md` §4.6.

| ID | Low | Decision | Reason |
|---|---|---|---|
| AF-60 | **Zap sell revert band (RA-C-1):** a Zap sell on a refresh-due launch reverts when its gas limit is within about one read's cost below its full cost, even with a working registry. Spec §15 and I-16 said it reverts only when the registry uses its whole stipend | Accept (as ruled, DR-C-95); spec v2.31 §15 and I-16 state the real condition | The site's 2,300,000-gas floor covers every first-party Zap call; `R2`'s `Review2ZapSellBand` did not reproduce the band with a working registry over 241 limits. The text, not the risk, was wrong |
| AF-61 | **`wire` vault slot** not checked against the PoolManager, PositionManager, FeeRouter or Portal (`src/libraries/ArgusV6LaunchMath.sol:325-343`) | Accept on chain; enforced off chain: stage B and the pre-wire check refuse such a vault (`test/deploy/StageBPreWireGates.t.sol::test_AF_61_*`) | The vault is a stage-A CREATE2 contract at a predicted address; a collision can only come from a wrong config, which the gates refuse before `wire` |
| AF-62 | **Double-entry-point token in the vault:** `lockedTotal` per address, balance shared; the Safe could sweep locked tokens through the second address (`src/ArgusV6VestingVault.sol:84`, `:183-189`) | Accept as Info (Safe-gated); documented (vault doc §5.2, spec §15, the site's "Lock tokens" copy) | Only the Safe can sweep; launch tokens have one entry point; the case is third-party tokens |
| AF-63 | **Rebase and reflection yield** on a locked token becomes surplus the Safe can sweep | Accept; documented (vault doc §5.2, §6; spec §15; the "Lock tokens" copy) | The same reach as AF-62 |

