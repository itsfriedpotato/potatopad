# Portal 9 v4 quote add-on: session log

This branch's own log (`portal9/v4-quote-addon`), kept apart from `docs/portal9/SESSION_LOG.md` so that this branch
never conflicts with `portal9/audit-final-1`. The root `SESSION_LOG.md` is frozen and is not touched (AGENTS.md).

## 2026-10-31 — run D1: Uniswap v4 tokens as quote assets, design and proof (no `src` change)

**Branch and starting point**

- `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`), from `portal9/audit-final-1` at `fc966d42`. HEAD
  confirmed `fc966d42` at the start.
- The tag `portal9-audit-2026-10-30` → `8cabeeb5` confirmed.
- Five submodules initialised (forge-std v1.17.0, openzeppelin `5fd1781b`, permit2 `cc56ad0f`, v4-core `59d3ecf5`,
  v4-periphery `03b2d093`).
- Read: AGENTS.md, CLAUDE.md, DR-C-60, DR-C-110, DR-C-113, DR-C-114, and AF-349 / AF-350 (§4.24).

**Goal (M, 2026-10-31).** v4 tokens as Portal 9 quotes through a Safe-registered add-on, no `src` change.
**Deliverable:** `V4_QUOTE_READER_DESIGN.md` (this folder).

**The brief's claims, checked (design doc §1).**

- All correct except two line numbers: `_validatePool` ends at `:587`, not `:590`; the Portal's registry immutable
  is `:105`, not `:107` (already noted in DR-C-114).
- Newly recorded constraint: the Zap has no v4 constituent legs (`ArgusV6Zap.sol:48-51`).

**Fork**

- Plain anvil 1.7.1 forked from Arc at **28,876,000** (head 28,876,190). The official host from
  `rpc.OFFICIAL_ENDPOINTS`, on anvil's argv only; 25 CU/s; port 8590.
- The line deployed by `tools/portal9-rehearsal` (node … check, `RUN_LABEL=D1`):
  - stage A 17 tx, 38,232,544 gas;
  - stage B 9 tx, 5,386,836 gas;
  - bundle 1 / bundle 2 / signers: 1,937,890 / 2,766,875 / 238,241 gas, `nonce()` 3;
  - **CheckPortal9 230 / 0**.
- **Local-only departures** (restored with `git checkout` after; nothing committed under `docs/portal9/deploy/`):
  - the anvil config's top-level `measuredAtBlock` set to the fork block. Stage A refused 23,926,200 as 4,949,808
    blocks old (Tooling D1 I9b), and a head re-measure is about 5 h;
  - three 2026-10 holders topped up with `anvil_setBalance` / `anvil_dealERC20`.
- The first attempt ran past the refused stage A (bundles executed against empty addresses). That anvil was
  discarded and the run repeated on a fresh fork.

**Proof.** `contracts-portal9/test/addon-proto/` (test-only, NOT AUDITED). **5 / 5 pass** on the fork; skipped
without `ADDON_FORK_RPC`. Cold gas against `priceReadGasCap` 150,000:

| Case | Price | Portal path | Bond path | Largest read |
|---|---|---|---|---|
| (a) WETH/USDC hookless v4, only pool | $2,488.94 | 56,583 | 79,523 | 38,039 |
| (b) a Portal 9 launch token's own hooked pool, only pool | $0.000324 | 56,686 | 79,598 | 38,208 |
| (c) a three-part basket [EURC, WETH, Q] | — | 153,995 | 185,001 | 40,330 |
| M1 Safe price | — | 20,759 | 43,705 | 4,204 |

- **(d)** A launch on Q: terms at `priceUsd(Q)`; keeper refresh 62,695 gas; an in-swap `BondLevelUpdated`; then
  `Bonded` at $49,989.
- **(e)** Staleness: `Stale(122, 120)` gives not ok on both paths; new launches on Q and on the basket refuse
  `PriceUnavailable`; existing launches on Q trade both ways with their level untouched; recovery after 10 samples;
  the M3 band refuses outside and passes inside.
- **M2 checks:** no sample inside an unlock; keeper-only; the checked poke refuses a 2% sandwich. Permissionless
  slot-taking moved WETH's 600-s TWAP +10.3% for **$838** in fees.
- **Keeper receipts:** `addFeed` 195,271 gas; storing poke 68,748; no-store poke 42,101.

**Survey**

- **Scan:** 2,437 serial requests on the official host (`rpc.py`: 1 rps, 2,000-block single-address logs, backoff);
  0 refusals.
- **Pools:** 32,140 v4 pools initialised 24,004,121–28,876,000, of which Argus Portal 8 launches 9,553 and Portal 7
  launches 1,739 (one hook each checked by `portal()`), and 15,096 tokens with one hookless pool each against native
  USDC.
- **Top 20 by pool count:** read live at 28,876,000 (about 700 further serial requests, no refusals). Mostly dust;
  `CRCL` $84 and `ASTOCK` are stock-like (issuers unverified, both also on v3).
- **Native counter:** native is USDC on Arc, so a native-counter feed needs a decimals adjustment, not a second hop.

**Manipulation maths** (`manipulation_math.py`, measure.py's `round_cost_usd` copied):

- WETH's v4 pool: a 5% hold for 600 s costs $66–$1,691 (t_arb 600 s to 12 s).
- An Argus token's own pool (no arbitrage, LP fee 0, tax both legs): about notional × taxes. At the fork's $29.3k
  depth with 1% / 1% taxes, doubling the price costs about $243, for any window.

**Recommendation.** M3 (a recorded price inside a Safe band), keeper-only checked pokes. Real assets first; Argus
tokens later, opt-in, with tight bands and the auditor's view on AF-350.

**Commits:** `d2ddc188` (item 1, the prototype), `f4778bd7` (item 2, the evidence and calculators), `6aba39e4`
(item 3, the design doc), `a727d84f` (item 4, lint and fmt; proof re-run 5 / 5), `07fc6d3e` (item 5, the survey),
`2645cedb` (item 6, §7 / §8 from the survey), item 7 (this entry).

**Rules kept**

- **No audited path changed:** `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- No mainnet broadcast.
- `ARC_RPC_URL` was exported from `rpc.OFFICIAL_ENDPOINTS` and never typed; the anvil fork URL on argv was the one
  exception.
- No tag made or moved; not pushed.
- `forge build -D warnings` is clean.
- `make -C contracts-portal9 ci` **passes** (session-log; build -D warnings; sizes; 72 suites, 698 tests, 0 failed (the 5 add-on fork tests are under `test/*/fork/*`, not run); check-reqs strict PASS; audit index 906 / 0 misses; pytests 433 + 70 + 6 + 18 + 12).

## 2026-11-01 — run D2: the add-on's production contracts (M3 and M1), deploy script and tests

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and
`origin/portal9/v4-quote-addon` both `ea529f77`. Read: the design doc, the prototypes, this log.

**M's decision (2026-11-01).** Build both M3 (`V4_RECORDED_TWAP`) and M1 (`SAFE_SET_PRICE`). M2 is not built.
**Deliverable:** `contracts-portal9-addon/`, `tools/portal9-addon-deploy`, `ADDON_CONTRACTS.md`.

**Built**

- `ArgusV6V4PriceRecorder`, `ArgusV6V4RecordedTwapReader`, `ArgusV6SafePriceFeed`, `ArgusV6SafePriceReader`: same compiler
  settings as the line.
- The deploy script: CREATE2, predict, simulate, no broadcast path.
- `tools/mutate --project addon`; without the flag the runner still sees only the line's 41 lists and 467 mutants.
- Makefile: `addon-build`, `addon-lint`, `addon-test`, `addon-test-fork`, `addon-predict`, `addon-mutate`. The first three
  follow the line's targets in `make ci`.

**Found, for M (`ADDON_CONTRACTS.md` §1)**

- **The Safe-named hook rule refuses every Portal 7 and Portal 8 hook.** Bits `0x2044` and `0x20CC` both carry a return-delta
  flag. Real hooks, read from `Initialize` logs and confirmed by `portal()`, are refused in fork case (h). Those tokens have
  only M1 unless M and the auditor change the rule. Design §7 now says so.
- **M1's `confirm` returns the asset in the pool id, not 0:** `PriceRead` has no quote address.
- **`setBand(asset, 1, type(uint128).max)` is accepted,** which is M2 by another name. Proposed: a ceiling in
  `verify_batch.py` in the tooling run.
- **D1's settings (12 s, minSamples 10, window 600 s) now refuse** with `WindowTooThin`, because the contract enforces design
  §6.5's own rule. The proposed defaults are 30 s, 150 s, 10, 600 s.

**Fork**

- Plain anvil 1.7.1 forked from Arc at **28,876,000**, the official host on anvil's argv only, 25 CU/s, port 8590.
- The line deployed by `tools/portal9-rehearsal` (node … check, `RUN_LABEL=D2`; `D2-rehearsal-log.txt`): stage A 17 tx,
  38,232,544 gas; bundle 2 2,766,875 gas; signers 238,241 gas; `nonce()` 3; **CheckPortal9 230 / 0**.
- **Local-only departures** (restored with `git checkout` after; the Safe-state file moved out of the tree): the anvil
  config's `measuredAtBlock` set to the fork block; the short holders topped up.
- **A mistake in this run:** the first top-ups passed `anvil_dealERC20`'s arguments in the wrong order, so the rehearsal stopped
  at `fundsafe` (ARGUS balance 0). I corrected the top-ups and resumed from `fundsafe` on the same anvil.
- **Reads on the official host, beyond anvil's own forking:** four `eth_getLogs` of 2,000 blocks on the PoolManager, about
  1.2 s apart, and about 44 `eth_call`s through anvil, 0.5 s apart per pool. **Those calls were not individually spaced ≥ 1 s;**
  only anvil's 25 CU/s limited them. Anvil's log shows no 429 or refusal.

**Tests**

- **Non-fork: 130 / 130,** in 8 suites, also under `FOUNDRY_PROFILE=ci` (5,000 fuzz runs; 512 x 500 invariants).
- **Fork: 14 / 14** (`D2-fork-output.txt`), cases (a) to (h) at the predicted addresses.
- The ring and TWAP are checked against a reference model that integrates each window directly: 3 fuzz tests, 3 invariants.
- **Via-IR caches `block.timestamp` across `vm.warp` in a test.** A failing assertion showed it, so every add-on test uses
  `vm.getBlockTimestamp()` and `vm.getBlockNumber()`.
- **Band in practice:** with a $5,000 buy into Q's pool before the launch, (d)'s in-swap level refresh did not happen; with $200
  it did. That fits a ±30% band refusing, but I did not isolate the cause.

**Gas.** Largest read 44,375 of 150,000 (30%; full ring, cold). Worst bond path 252,508 of the hook's 396,000 (three recorded
constituents on full rings). Table in `ADDON_CONTRACTS.md` §4.

**Mutants.** 191: 189 killed, 0 survived, 2 not killed and recorded (S10 equivalent; D4 a guard only a corrupted file reaches).
The first run's survivors R18 and R80 were test gaps, now closed; six fuzz-only kills got deterministic tests. Unit suites
only. `mutation/SUMMARY.md`.

**Predicted addresses (anvil config).** Recorder `0x8881…9565`, recorded reader `0x61A6…0905`, feed `0xEB3C…222f`, M1 reader
`0x27A5…49D0`. No collision with the line's 18. Same from a clean build and from another checkout path. An earlier committed
copy was stale (a cached build hid a remapping change); the freshness test caught it.

**Not built.** Tooling, keeper, site, runbook (later runs, by M's brief). The fork still uses the rehearsal's USDC stand-in, and
cases (g) and (h) add test liquidity, because those real pools hold none in range at this block.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- No mainnet broadcast. `ARC_RPC_URL` exported from `rpc.OFFICIAL_ENDPOINTS` and never typed, except anvil's fork URL on argv.
- No tag made or moved; not pushed.

## 2026-11-01 — run D2b: the liquidity floor over the window

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and origin both
`146b746c`. Read: `ADDON_CONTRACTS.md` §1 and §5, the two contracts, D2's entry above.

**M's decisions (2026-11-01).**

1. Portal 7/8 tokens are M1 only. `setNamedHook`'s return-delta refusal stays as built, with no code-hash exception. Whether known
   hook families could later be trusted for M3 is a question for the external auditor, alongside AF-350. Recorded in
   `ADDON_CONTRACTS.md` §1 and design §7/§8.
2. The band-width ceiling goes into `verify_batch.py` in run D3, with no contract change. **My proposal, for M to confirm in D3:**
   `hi / lo` ≤ 4 hookless, ≤ 2 hooked. I did not measure 7-day price ranges; D3 should check the ceilings against them.
3. Fix now: D2's floor read only the latest sample. Built below.

**Built**

- **Recorder.** Each `Observation` gains a Q128 seconds-per-liquidity cumulative, advanced with the tick cumulative using the previous
  sample's liquidity over the elapsed time. It takes a second storage slot. `consult` now returns
  `(meanTick, harmonicMeanLiquidity, latestLiquidity, bandLo, bandHi, nativeCounter)`. It refuses with `LiquidityTooLow` when the latest
  is under the floor, and with the new `WindowLiquidityBelowFloor` when the harmonic mean is.
- **Zero liquidity.** An interval at liquidity 0 adds `dt << 192` in place of dividing by zero. v3's `max(L, 1)` would count it as
  liquidity 1, which is not "below any floor". The scale is what makes it refuse at any floor. The overflow and rounding review is in
  the NatSpec, and the mean is capped at the `uint128` maximum.
- **Reader.** Still a pure view. It applies the route's `minLiquidity` to both the latest and the mean. Applying it to both was my
  choice; the brief named only the feed floor.

**Fork.** The rehearsal line was deployed on anvil at block 28,876,000. Stage A 17 tx, 38,232,544 gas; stage B 9 tx, 5,386,836 gas;
Safe nonce 3; **CheckPortal9 230 / 0** (`D2b-rehearsal-log.txt`). Local-only departures, restored after: the anvil config's
`measuredAtBlock`; the short holders topped up; the Safe-state file moved out of the tree.

**Tests**

- **Non-fork: 164 / 164,** in 9 suites, also under `FOUNDRY_PROFILE=ci`. New: `WindowLiquidity.t.sol` (30), with the one-sample
  spike in a thin window refused, steady liquidity passing, a zero-liquidity sample, and the boundary at exactly the floor. The
  reference model and its invariants now integrate the mean too.
- **Fork: 15 / 15** (`D2b-fork-output.txt`): cases (a) to (h) again, plus (i), liquidity added on the real hookless WETH/USDC pool just
  before a sample and removed after, which the read refuses.
- **Mutants: 216: 214 killed, 0 survived, 2 not killed and recorded** (S10 equivalent; D4 a guard only a corrupted file reaches).
  Unit suites only. `mutation/SUMMARY.md`.

**Gas** (full table with changes: `ADDON_CONTRACTS.md` §4). Worst single read 49,300 of 150,000 (33%, +4,925). `[M3,M3,M3]`:
Portal 199,134 (+14,775), bond path 267,283 (+14,775), which is 67.5% of the hook's 396,000 and leaves 128,717. A storing `pokeChecked`
on fresh slots 71,667 (+24,600), so about 92,600 as a transaction while the ring fills; ring wrapped 38,649, about 60,000 as a
transaction. D2 did not measure the wrapped case.

**Predicted addresses (anvil config), regenerated.** Recorder `0xA3A5e606504b474c735F00f9f0CFFa2Db0C037a2`, recorded reader
`0x78f759D30D942d0707546835268f1E15D29FC893`. Feed `0xEB3C…222f` and M1 reader `0x27A5…49D0` did not move. `addon-config.anvil.json`
holds constructor inputs only, so it did not change. Same file from a clean build and from another path.

**Limits this fix leaves, for M**

- One zero-liquidity interval refuses the whole window at any floor, so the feed pauses for up to the window (600 s or more).
- Recovery lags: after a real drop under the floor, reads refuse for up to nearly a window after depth returns.
- Liquidity spiked at every sample still passes. To do that an attacker must hold the liquidity across each sample, so a mean
  above the floor needs a spiked share of at least `1 − L / floor` of the window. The band still bounds the price.
- A stored bond price still outlives refusals by up to about 10 minutes (D2's note); this run does not change it.

**Mistakes and corrections in this run.** My first rounding note overstated it: below 2^64 a mean within 1 wei under the floor can
pass, and the NatSpec and fuzz test now say so. D2's entry says anvil's 25 CU/s limited its calls; I did not verify how that limit
works and do not rely on it here.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/{foundry.toml,src,script,lib,remappings.txt} tools/portal9-deploy tools/portal9-broadcast tools/deploy-config tools/portal9-eventscan`
  prints nothing.
- The root `SESSION_LOG.md` is untouched, and so is `docs/portal9/SESSION_LOG.md`.
- **Spacing:** every request to the official host went through `rpc_pacer.py`. Its log shows 26 requests, minimum gap 1.051 s, all
  status 200, no refusals, and no `eth_getLogs`. The count is low because anvil's disk cache for this block already held D2's reads.
- `ARC_RPC_URL` came from `rpc.OFFICIAL_ENDPOINTS`, in the pacer's environment only. Anvil's argv held only the loopback pacer.
- No mainnet broadcast. No tag made or moved; not pushed.

## 2026-11-02 — run D3: the deploy tooling for the add-on

**Branch and starting point.** `portal9/v4-quote-addon` (worktree `~/argus/p9-v4-addon`). `git fetch`, then HEAD and origin both
`69613873`. Read: `ADDON_CONTRACTS.md`, design §6.5 and §7, the add-on's sources, `tools/portal9-addon-deploy`, runbook §3.1, §6.4, §6.5, §6.7.

**Built** (one commit per item; each item's tests failed before it, since they name what it adds; details: `ADDON_CONTRACTS.md` §9)

- **T1.** The add-on and its deploy tool in `AUDITED_PATHS`; `tools/portal9-broadcast addon-deploy` under stage A's gates, simulate first, refused before stage B; `BroadcastAddon`; `tools/portal9-addon-deploy predict --production`; the predicted file holds runtime code hashes (the four addresses did not move).
- **T2.** The two kinds and readers; `KNOWN_VENUES` POST_DEPLOY rows from the predicted file; both refused at deploy by the preflight, bundle 1's check and the forge gate.
- **T3.** `addon_batch.py` and `verify_batch.py`'s `addon-<op>` kinds; the floors, the hook rule, the band ceiling, M1's expiry and change limits refused in the tool first; nothing before 12.11b.
- **T4.** `venues.py` for the recorder and feed; `price_pools.py` recorded and M1 routes, with `--admit` for a new asset.
- **T5.** `measure.py --recorded-route`; AF-315 (0.25, 80%); AF-329.
- **T6.** `CheckPortal9` and the event scan's `--after addon`.
- **T7.** The proof below.

**The 7-day ranges and the ceilings (`ADDON_CONTRACTS.md` §9.2; M confirms them).** 633,522 swaps on 6,845 pools, blocks 27,955,031 to 29,147,998 (2026-10-26 to 2026-11-02 UTC). Hi / lo of 600-s means:
WETH's pool 1.139, hookless whole-week pools at most 1.77. **`BAND_CEILING_HOOKLESS` stays 4.** Launch-hook pools with a whole week (no Portal 9 pool exists to measure): median 1.74, 16 of 19 at or under 3,
6 of 19 above 2. **`BAND_CEILING_HOOKED` is 3, not D2b's 2.** I decided this against my own earlier proposal: at 2 a median week has only 1.15 times the room, so a hooked quote would keep pausing. It costs bound: 1.73 times either way instead of 1.41.

**The proof (`ADDON_CONTRACTS.md` §9.5).**

- **The pin, 23,926,200, keeper `3a5500ec`, through 12.11b, then the add-on deployed and M1 for COOL.** Deploy day against the committed `.anvil` set: predicted file, bundles 1 and 2 and claims byte-identical; the manifest equal but `fund.sha256`; 12.11a and 12.11b the same SafeTx hashes. **The seven canary batches and the fund batch are not byte-identical:** they differ in their time- and price-dependent words only, as every earlier run does, and `compare_deploy_day.py` fails on any other word. COOL priced at the Safe's price; `check --after addon` 251 / 0 and 26 / 0; the scan CLEAN.
- **Block 28,876,000, WETH's real pool, 340 half-hourly samples simulated, then the defaults.** Priced at $2,256.15 inside a 3.0 band; `check --after addon` 251 / 0; the scan CLEAN; DR-C-110 passes on `measure.py --recorded-route`. What that cannot show is in §9.5: above all, a still pool, no real week.

**Tests.** 145 new pytest cases: `tools/deploy-config` 567 (from 433), `tools/portal9-eventscan/tests` 81 (from 70). 13 new forge tests. **Mutants:** 169 new, 168 killed, PU7 explained (`mutation/SUMMARY.md`). The nine earlier mutants this run moved were re-pointed and re-run: 9 of 9 killed. **The add-on's fork suite was not re-run:** `contracts-portal9-addon/src` did not change.

**Problems the proof found, fixed before it counted:**

- `venues.py evidence` refused a Safe feed whose planned price was not set yet, which is every first approval. Unit tests with a price set could not see it.
- `CheckPortal9` flagged WETH as "NOT admitted at deploy" after the add-on admitted it. It now allows that at `--after addon` only.
- `measure.py --recorded-route` crashed on its first real call: I had unit-tested its parts and not the whole, so it now has a fake-node test too.
- My first 7-day scan asked for only 40 of the 80 pools' keys per chunk, so most came back without one; `--keys` finds each by a binary search on its price instead.
- `make ci` ran `pytests` before `addon-build`, so on a clean checkout the new tests would have skipped silently. `addon-build` now runs first.
- Mutants found gaps: four predicted-file fields not separately bound (D12-D15), a stale predicted file (D3-10), a second re-add of a feed (D3M-4), the last sample's liquidity (D3M-9), a new asset's address at `verify` (D3-87), the reader's kind in `evidence` (D3-95). Each has a test now.

**Rehearsal departures, local only, restored after:** the pin's anvil runs with the runbook's flags, without D2b's `--gas-limit 30000000` (a Safe transaction with `gas` 30,000,000 stayed pending, with no upstream request and no CPU, under that flag at Prague; I did not find out why). `rehearsal_safe.py` polls by `REHEARSAL_RECEIPT_POLL_S` and `REHEARSAL_RECEIPT_TIMEOUT_S`, defaults as before, because anvil forwards a pending transaction's receipt query to the host and each poll then costs a paced request. The M3 fork: the config's `measuredAtBlock`, topped-up holders, a temp manifest with no canaries.

**Rules kept**

- `git diff --name-only fc966d42 HEAD -- contracts-portal9/src` prints nothing.
- The root `SESSION_LOG.md` and `docs/portal9/SESSION_LOG.md` are untouched.
- No mainnet broadcast. `ARC_RPC_URL` came from `rpc.OFFICIAL_ENDPOINTS`, in the pacer's environment only. Anvil's argv held only the loopback pacer.
- **Spacing:** every request to the official host went through `rpc_pacer.py`: 10,967 requests, minimum gap 1.048 s, `eth_getLogs` of at most 2,000 blocks and one address. 10,966 answered 200. **One answered HTTP 400,** on a body the log could not name a method for; I could not tell which client sent it, and it was passed back as received. The host's `-32014 internal error` stopped three rehearsal starts, on account reads at the pin. I added a resend with a doubling wait to the pacer for that error (logged as `internal-retry`), since rpc.py already treats it so; after that it did not recur (0 resends logged), so the resend is untested on a real error. User-agents untouched.
- No tag made or moved; not pushed.

## 2026-11-06, round 8: the add-on's contract fixes (C1, C2, C4, T18)

**Branch** `fix/r8-addon` from `arc-chain` `e4a57239`. The review's add-on code is this code (`git diff 21f6c2ba e4a57239
-- contracts-portal9-addon` is empty). Everything is in `docs/portal9/audit/round8/FIXES_ADDON.md`.

- **C1:** the recorder's gap rule (`gapEndOf`, `GapInWindow`); proposed `minSamples` 15. The outage case measured before
  the fix (`90bf6508`: 55% held, 21.7% high) and after (0%, one window after the keeper's return).
- **C2:** the Safe feed's baseline (`baselineOf`) survives `clearPrice`; one unflagged change per block.
- **C4:** named hooks refused with swap callbacks or no code, pinned by EXTCODEHASH, re-checked at `addFeed` and
  `pokeChecked`; a dynamic-fee key on a named hook refused. The pin does not catch proxy upgrades (stated).
- **T18:** D4 is killed by a new test; 256 mutants listed (228 before).
- All four predicted addresses moved; the keeper's ABI copies re-vendored (additions only).
- **Rules kept:** `contracts-portal9/src` untouched; root `SESSION_LOG.md` and `docs/portal9/SESSION_LOG.md` untouched; no
  RPC, no broadcast. The fork suite was not run (no `ADDON_FORK_RPC`).
- **Machine notes:** Windows, forge 1.5.1 (CI pins 1.7.1, so `forge build -D warnings` fails here on the unknown lint id
  `block-timestamp`, before and after this branch). Submodules checked out with CRLF by the global `core.autocrlf` move the
  recorder's bytecode; re-checked out with LF. `tools/mutate/mutate.py` needs symlinks, which this machine refuses; it was
  run through a scratch wrapper that copies the two linked folders instead (not committed).
