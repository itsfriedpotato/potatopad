# Portal 9 · round 9 · the re-test round

Run 2026-11-08 on Linux, for round 8's rule (T1): "Any code change from this page gets a re-test round before mainnet
use." Evidence only: nothing here signed, tagged or deployed, and nothing reached a real network but read-only calls.

**Final head: `2b9afc076009fac886e7ed30f4771b1f8eebeb86`** (`arc-chain`: round 8's fixes, #157, round 8's Migrate fixes,
`fix/r8-leftovers`). `contracts-portal9/src` is tree `1d6915f47453d1771aa2f73c0d3de6ca67608b45` there, as at every head
before it. The record's own commit on `retest/round9` adds only F1's test fix (keeper test files) and this file.

**Verdict: no defect in a contract, a deploy script, a deploy tool or the keeper.** At the final head `make ci` passes
under the CI profile, the line's 214 fork tests pass, the add-on's 196 unit and 15 fork tests pass, the deploy rehearsal
reproduces every recorded line figure plain and native through 12.11b with the add-on after it (M1 and M3, a launch on
each), the add-on mutation kills 255 of 256 (one recorded equivalent), and the keeper suite passes on its pinned Node
with F1's fix. Six findings, all in tests, harnesses or text (section 3): F2 to F6 are fixed at the final head and
re-tested; F1 is fixed by this branch's first commit. **`2b9afc07` is ready to tag as `$AUDIT`**:
`tools/portal9-deploy`'s own binding check accepts `AUDIT=2b9afc07`. F1's commit touches only `keeper/test`, outside
`AUDITED_PATHS`, so merging it later does not move the binding; until it is merged the keeper CI job stays red on its
own Node pin. Later on 2026-11-08 `arc-chain` moved to `903aa7d9` (`2b9afc07` plus F1's commit, `keeper/test` only); the
binding check accepts `AUDIT=903aa7d9` as well, and every row here holds for it (the keeper suite ran with F1's fix).

## 1. Box and tools

| Item | Value |
|---|---|
| Machine | Ubuntu 24.04.4 under WSL2, 32 cores, 7.9 GB RAM (the host's `.wslconfig` cap); swap 2 GB plus a 40 GB swapfile added for this run |
| Foundry | forge, cast, anvil 1.7.1 (`4072e487`, 2026-05-08), `foundryup -i v1.7.1` (sigstore attestation and binaries verified); the workflows pin v1.7.1 |
| Arc Foundry | circlefin/arc-foundry v0.8.0-2 (forge, anvil 1.7.1-dev `d497beea`); archive sha256 `088bdb96…79556`, equal to `portal9.yml`'s pin and the release's `.sha256` |
| Node | 24.11.0 (nodejs.org tarball, SHASUMS256 checked), npm 11.6.1: what `keeper.yml` and both keeper Dockerfiles pin (24.21 is pinned nowhere). 24.22.2 only as F1's control |
| Python | 3.12.3, stdlib only; jq 1.7 (the rehearsal needs it) |
| RPC | the official keyless `https://rpc.mainnet.arc.io` only, read-only: anvil forks (its own `--fork-url`, keyless, as (A21)), forge forks, `rpc_pacer.py` and the tests' relays; no paid URL |

One clean clone per kind of work (suites, mutation, two rehearsal trees, the add-on fork suite), so no run edited a file
another run read. Generated files were copied out and each tree restored to HEAD after each run (`git status` empty).

**The line's build on 8 GB.** R2 measured 31.5 GB resident for one cold `forge build`. Here it ran as one
`forge build <dir> -D warnings` per directory: `src` and `script` (157 files, 275 s, peak RSS 5.5 GB), then each
`test/<dir>` (3,602 s; peak 7.2 GB, `test/ia`). At the final head only the 20 files that import the moved `script`
recompiled (18 with `test/deploy`, 1,052 s, 6.5 GB; 2 with `test/ia`, 835 s, 6.8 GB). Each time a last `forge build -D warnings` had nothing left to
compile. No warning.

## 2. Results

Heads: **F** = the final head `2b9afc07`; `675734cb` and `d9d77e3c` rows hold at F for the reasons in section 6.

| Suite | Head | Command | Result | Time |
|---|---|---|---|---|
| Line, the CI gate | F | `FOUNDRY_PROFILE=ci make -k ci` | **all targets pass**: session-log; build `-D warnings`; sizes; test 72 suites **705 / 705**, 0 skipped (full-line invariants 512 × 500, the three VV invariants passed); reqs-strict PASS; audit-index 919 rows, 91 files; addon-build; pytests 614, 82, 6, 18, 17; addon-lint (256 mutants valid); addon-test **196 / 196** | 1,302 s |
| Line, extra | F | `make mutate-check`; `arc_constants.py --check-sol`; `check-reqs --report`; `check-sizes 24000` | 41 lists, 480 mutants valid; `Portal9ArcConstants.sol` matches; OK; OK. `make fmt-check`: 75 files (O1) | |
| Line, fork suites | F | `forge test --match-path 'test/*/fork/*' --threads 1`, `ARC_RPC_URL` a loopback anvil fork of each pin (23,926,200; 28,173,121 for `a18`) | 30 suites, 214 tests, **214 pass**, each where its block is served: 200 on the pin anvil and 4 on the second; `ToolingD1GateFork` **14 / 14** directly on the official host (through the pin anvil its DEPLOY12 reads `ARC_RPC_URL`'s own shape and its I6 and new R8 T2 tests need block 24,430,000), its 5 receipt-reading tests 5 / 5 again through `rpc_pacer.py`; the D1 prototype suite **5 / 5** on the add-on fork anvil (it needs `ADDON_FORK_RPC`) | about 4 min |
| Add-on, fork suite | F | `ADDON_FORK_RPC=<loopback> make addon-test-fork` (section 4) | **15 / 15** (cases a to i; never run in round 8) | 2 min with the line's deploy |
| Add-on, mutation | `675734cb`; F | `make addon-mutate JOBS=2`; the deployscript list again at F through the fixed `mutate.py` | **255 killed, 1 equivalent (S10, as recorded), 0 survived** of 256: recordedreader 34 / 34, recorder 152 / 152, safefeed 28 / 28, safereader 18 / 18 + S10; deployscript 23 / 23 (at `675734cb` through a scratch wrapper, F6; at F unwrapped, the runner fixed) | 9,012 s; 565 s |
| Line mutation, deploygates | F | `mutate.py --target deploygates --only G64,G65,G66,G67` (the four the leftovers added) | **4 / 4 killed**: G64, G65 by `test_R8_T2_checkFifteenReadsEachVersionFacet`; G66 by it and `test_IAF3_refusesASafeShapedContractThatIsNotAProxy`; G67 by `test_R8_T2_creationByTheV150FactoryIsRefused` (the leftovers' hand-applied result, now through the runner). G7, G11, G12 (the older mutants whose only recorded killers are IA3 tests the leftovers adjusted): **3 / 3 killed**, by the adjusted tests themselves (`test_IAF3b_refusesASafeThatHasExecutedATransaction` and `test_IAF3b_requiresExactlyTheExpectedCount`; `test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty`; `test_PH6_refusesABuybackWalletOwner`) | 2,977 s; 2,980 s |
| Python mutation | F | `pymutate.py --check`; `--only` the 8 round 8 lists, D3-8, D3-73, D3-77, and every list whose mutants or tests the leftovers moved (35 mutants) | 30 lists, 505 valid; **35 / 35 killed** (R8-40 too: F2's fix gave its list a green baseline; at `675734cb` it was killed by hand) | 2,703 s |
| `tools/mutate` self-tests | F | `unittest discover tools/mutate` | **17 / 17** (round 8's WinError 1314 does not arise) | 0.7 s |
| deploy-config | F | `ARC_RPC_URL=<official> unittest discover -v -s tools/deploy-config` | 614: **613 pass**, 0 skip, 1 fail: `AF110RehearsalFork` (O2: the official host's -32014 makes anvil panic; through `rpc_pacer.py` the test **passes**, 53 s). 0 build skips: EndToEnd 11, Gates 5, Verify 5, `test_price_pools` 18, `test_verify_batch` 34 (`T2ConfigPinned` included), `test_addon_*` 107, `test_acceptance` 12 | 154 s |
| eventscan, p4b, check-reqs | F | `unittest discover` each | **82**, **6**, **18**, all pass | 15 s |
| Keeper | `d9d77e3c` + F1 | `npm ci --ignore-scripts`; `npm run typecheck`; `npm test`; `npm run test:a6` | typecheck clean; **902: 900 pass, 0 fail**, 2 skip (root reads everything; the external ledger snapshot is absent, as `keeper.yml` notes); a6 **1 / 1** (10,000 sends). Without F1's fix: 896 pass, **4 fail** (F1) | 92 s; 561 s |
| Keeper soak | `675734cb` | `soak/soak.ts --mode soak --duration 2h --burst-at 30m --burst-size 300 --reorgs-per-hour 2` (O3) | **0 failures, 0 harness errors**; 1,872 sends: 1,871 included (none reverted, none without its proof logs), 1 in flight at the end; 0 duplicates, 0 lost (created = settled 7,794,588); burst of 300 drained in 85 s; 4 reorgs; 0 restarts, 0 OOM; peak RSS 390 MB | 2 h |
| Migrate, forge | `d9d77e3c` | `forge test --no-match-path 'test/fork/*'`, `ARC_PORTAL` unset | 8 suites, **194 / 194** (unit, fuzz, invariant, late) | 11 s |
| Migrate tools | `d9d77e3c` | `npm ci`; `typecheck`; `npm test` in `migrate-checks`, `migrate-snapshot` | typecheck clean; **141 / 141**, **20 / 20**. No `prove:*` run | 4 s |
| Deploy rehearsal | F | `tools/portal9-rehearsal --fresh` every step, plain and native, then the add-on (section 4) | every line figure as recorded; generated files as recorded | 12 min each |
| T5 | `675734cb` | the keeper's P8 module and sender on a fork at 30,213,447 (section 5) | head: stalls `plan-error`, preflight exit 2; pre-fix: says stoppable | |
| T6 | F | `rehearse-p9.ts --addon` on the plain rehearsal fork; 7 days of real swaps (section 5) | 20 pokes, 22 proved; 9 / 20 defers 0.008% of WETH blocks | |
| `$AUDIT` binding | F | `tools/portal9-deploy`'s `audit_problems()` | `AUDIT=2b9afc07`: none; `AUDIT=cd2da081`: the audited paths differ, as they must | |
| Add-on predictions | F | `tools/portal9-addon-deploy predict` | `addon-predicted-addresses.anvil.json` rewritten byte for byte (sha256 `683e11b2…7e34`) | |

## 3. Findings

None is in a contract, a deploy script's logic, a deploy tool's logic or the keeper's code.

- **F1. Four keeper tests failed on the keeper's own pinned Node (test-only; fixed on this branch).** On Node 24.11.0,
  the version `keeper.yml` and both Dockerfiles pin, `node:sqlite` prints an ExperimentalWarning on stderr (24.22.2 does
  not). Four tests spawn `scripts/handoff-check.ts` without `NODE_NO_WARNINGS` and match stderr exactly:
  `audit-final-b14.test.ts` items 1, 2 and 3 (spawns at `:418`, `:421`, `:554`, `:585`) and `handoff-check.test.ts` Run
  B8 item 1 (`:304`). Every other spawn in the suite already sets it (AF-86). The keeper CI job would fail on its own
  pin; round 8's green came from a newer Node. This branch's first commit adds `NODE_NO_WARNINGS` to the five spawns.
- **F2. `make ci`'s `pytests` failed on `test_rpc.NoKeysCommitted` (test-only false positive; fixed at F).** #157
  committed two `package-lock.json` files whose `registry.npmjs.org` URLs matched the keyed-URL pattern. `0476148e`
  exempts that exact host; at F the test passes and `make ci` is green.
- **F3. The T18 relay test could not run against the official host (test-only; fixed at F).** Its relay sent urllib's
  default User-Agent, which `rpc.mainnet.arc.io` answers with 403; the test then reported skipped, not failed. At F the
  relay sends `rpc.py`'s agent and the test fails, not skips, when `ARC_RPC_URL` is set and the fork does not start (O2).
- **F4. `make ci`'s first gate, `session-log`, failed at `675734cb` (docs; fixed in `d9d77e3c`).** #157 had added 95
  lines to the frozen root `SESSION_LOG.md`; `7a01986a` restored the blob `90ece721`.
- **F5. The add-on deploy's gas in the runbook predated round 8 (docs; fixed at F).** 4 transactions, **3,914,857** gas
  (2,233,261; 906,940; 445,066; 329,590), signed limits **5,733,068** (3,245,573; 1,327,486; 665,422; 494,587), the same
  plain and native, at `675734cb` and at F. Runbook §1 row 5 and §6.8 A now carry them.
- **F6. `make addon-mutate` skipped the deployscript list on Linux (mutation tooling; fixed at F).** `mutate.py`'s
  workdir linked `docs`; forge resolved the link and refused `DeployAddon.t.sol`'s `vm.writeFile`, so the list's
  baseline failed and its 23 mutants, D4 included, never ran: a full run covered 233. At F `make_workdir` copies
  `docs/portal9`, and the list ran unwrapped: 23 / 23 killed.

Observations, not findings:

- **O1.** `make fmt-check` (no CI job runs it; `addon-lint` checks the add-on and passes) fails under forge 1.7.1 on 75
  files of `contracts-portal9`, frozen `src` included: the formatter changed (`string.concat` and ternary wrapping), not
  the code. Reformatting `src` would move every metadata hash and address; do not.
- **O2.** The official host is the weak link for fork work. Forge's own forks of it gave up on 429s and -32014s. The
  keeper's driver timed out once at 12.7 on Arc Foundry at `675734cb` (re-run on the same fork, as (A23) item 11 records;
  at F it did not recur). `ToolingD1GateFork`'s I6 refuse case met five failed receipt reads once and passed alone. And at
  F, `AF110RehearsalFork` fails three times out of three on the host: anvil panics ("pre-execution changes failed ...
  GetAccount(0x0000F90827F1C53a10cb7A02335B175320002935) ... -32014 internal error", the EIP-2935 history account) because
  the relay passes the host's -32014 straight to anvil; with `rpc_pacer.py` (which resends -32014s) as its upstream it
  passes. No CI job runs that test with `ARC_RPC_URL` set (the gate job has no RPC; the fork job runs forge only), so it
  fails only when the Python suites are run against the official host, as here; a relay that resends -32014 as
  `rpc_pacer.py` does would make it pass there too. CI's paid `ARC_RPC_URL` should spare the forge forks the rest.
- **O3.** The soak's local runtime is macOS-only (`hdiutil`). It ran here with a 15-line `hdiutil` stand-in that makes a
  size-limited ext4 loop image (ENOSPC stays real); the keeper and the harness were not changed. Round 8's soak sent
  3,005 at its own rates; this one's count is for this box's 2 hours.

## 4. The deploy rehearsal and the add-on, against the runbook

Plain anvil 1.7.1 (stand-in USDC) and Arc Foundry's anvil (native USDC), each a fresh fork of the pin 23,926,200 from the
official host (`--compute-units-per-second 25 --retries 20 --fork-retry-backoff 2000`), the keeper at the same commit
for 12.7, then `compare_deploy_day.py`, then the add-on: `addon_main` (through `rehearse_a23.py addon-deploy`) before the
12.13 record, `acceptance.py record` and `check`, `addon_main` again, an `evm_snapshot`; M1 on COOL
(`0xeb64987643db71c76b2a2be7e723decc995e5b37`, $0.0123456789, as (A23)) through `rehearsal_addon.py`, a launch,
`addoncheck`; `evm_revert`; M3 on the real hookless WETH/USDC v4 pool (fee 2,500, spacing 25; 340 half-hourly samples,
then the defaults and 25 samples at 30 s), a launch, `addoncheck`, and the keeper's add-on duty. Figures at F; the trial
at `675734cb` gave the same except where a row says the figure moves run to run.

| Step | Plain | Native | Runbook |
|---|---|---|---|
| stage A / stage B | 17 tx 38,232,544 / 9 tx 5,386,836 | the same | the same (A21, A23) |
| pre-wire / `check` (nonce 3) | 36 / 0; **231** / 0 | the same | 36 / 0; 230 / 0: one more check, the leftovers' check 15 (v1.4.1) |
| bundle 1 / bundle 2 / signers | 1,937,890 / 2,877,645 / 238,241 | 1,942,693 / 2,904,003 / 238,241 | bundle 1 and signers equal; bundle 2 moves run to run (2,767,003 to 2,903,971 recorded; 2,877,613 and 2,903,971 in the trial) |
| canaries USDC, EURC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS | 11,211,643; 11,747,686; 11,364,702; 11,215,316; 11,277,731; 11,442,258; 11,453,485 | 11,201,096; 11,747,686; 11,364,679; 11,215,316; 11,277,731; 11,427,532; 11,437,839 | USDC, EURC, XAUM equal; the rest move with the fork's wall-clock TWAP, inside the recorded spread |
| fund / converge | 278,680 / 7/7 at 23,926,615 | 265,755 / 7/7 at 23,926,722 | equal (A21) |
| 12.7, keeper | 7 expected = 7 discovered (manifest), 30 passes, 62 sends, 62 proved, 0 refused | the same | A21: 62 sends, 0 refused |
| claims / unpause | 741,957 / 60,544 | 737,359 / 60,544 | equal |
| 12.11a `addDexFactory` | 79,036; SafeTx `0x94d557bee896155c8037f948860b1203db23faf9945fa023353cd86f2857694f` | the same | equal |
| 12.11b `setPriceVenue` | 104,623; SafeTx `0x2c657100e46ff65c3d4e736eb10b6679f9e92583083eb9707ef128a6db433599` | the same | equal |
| post-unpause check, scan | **234** / 0; `--stage post-unpause --after 12.11b` CLEAN | the same | 233 / 0 (check 15), CLEAN |
| Deploy-day compare | predicted file, `configure`, `baskets`, `canary-claims` byte-identical; manifest equal but `fund.sha256`; canaries and fund differ in time and price words only | the same | as (A23) |
| Add-on before the 12.13 record | refused: "never on deploy day ... no 12.13 sign-off" (T9) | the same | new in round 8 |
| Add-on deploy | 4 tx 3,914,857 (F5) | the same | 3,674,598 before round 8 |
| A batch at nonce 14 | refused (inside the plan) | the same | equal |
| M1: set-reader, venue, set-reader, venue, keeper | 105,009; 104,647; 104,941; 104,623; 78,931 | the same | 105,009; 104,635; 104,941; 104,623; 78,853 (the add-on's addresses moved) |
| M1: set-price, price pools, launch | 102,970 (C2's baseline write; 80,299 before); 361,736; 11,130,366 | the same; launch 11,130,378 | |
| M3: add-feed, set-feed-params, set-band, price pools, launch | 237,018; 69,337; 87,037; 435,883; 11,228,867; `priceUsd` 2,663.80 | the same; launch 11,230,277 | a band of 4.0000 refused at the hookless ceiling |
| check / scan `--after addon` | **252** / 0, CLEAN, after M1 and after M3 | the same | 251 / 0 (check 15), CLEAN |

**Safe nonces** after each step, both runs: bundle 1 → 1, bundle 2 → 2, signers → 3, the canaries → 4 to 10, fund → 11,
claims → 12, unpause → 13, 12.11a → 14, 12.11b → 15, as (A21); the add-on's steps → 16 to 22 (M1) and 16 to 24 (M3), as
(A23)'s M1. The add-on's SafeTx hashes differ from (A23)'s because its addresses moved in round 8; plain and native, trial
and F, they are equal, except `set-price COOL`, whose expiry follows the fork's clock.

**The add-on fork suite** (ADDON_CONTRACTS.md §8's method): plain anvil at 28,876,000, the anvil config's
`measuredAtBlock` set to it locally (restored after), the empty holders topped up (USDC natively, EURC and ARGUS by
`anvil_dealERC20`), the line deployed by `tools/portal9-rehearsal` node to check (Safe nonce 3), then
`make addon-test-fork`: 15 / 15, round 8's case (h) included (the P7, P8 and plain real hooks refused); on the same fork
the line's D1 prototype suite, 5 / 5. Run at `675734cb` and again at F.

## 5. Round 8, item by item

| Item | Re-tested by | Verdict |
|---|---|---|
| C1 gap rule, `minSamples` 15 | `OutageGap` 6 and the ring model in 196; R131 to R152 killed; the fork suite at `MIN_SAMPLES` 15; `DEFAULT_MIN_SAMPLES` 15 in `test_addon_batch` | holds |
| C2 Safe feed baseline | `SafePriceFeed` 22; F23 to F28 killed; `addon_batch`'s `baselineOf` and one-change-per-block tests; set-price 102,970 on the forks | holds |
| C3 procedure | `correct-price` and `stop-price` build, anchor, verify and simulate in `EndToEnd` (both builds present) | holds; not on a fork |
| C4 named hook pin | `NamedHookPin` 11, `RealPoolManager` 5; fork case (h) on the real hooks | holds |
| C5 Migrate dividend share | accepted by round 8's Migrate fixes (`535e60b7`), no contract change | outside this round |
| T1 `$AUDIT` | the tools' own `audit_problems()`: none for `AUDIT=2b9afc07` | a tag at F binds |
| T2 v1.4.1 only | Python: `test_safe_creation`, `test_preflight`, R8-20 to R8-23 killed. Forge gate (leftovers): `IA3DeployChecks` in the 705, the four edited fork suites in the 214 (`SafeVersionsFork`, `SafeProxyCodeFork`, `SafeSetupDelegatecallFork`, `ToolingD1GateFork` with `test_R8_T2_gateRefusesAV150Creation`), G64 to G67 and G7, G11, G12 killed (section 2); check 15 counted on both rehearsals | holds |
| T4 cutover with P9 live | `cutover.test.ts` round 8 T4 in the keeper suite | holds |
| T5 P8 plan errors | keeper suite; on a fork (below) | holds |
| T6 median reference | keeper suite; the duty on the rehearsal fork; real swaps (below) | holds |
| T7, T8 | `audit-round8.test.ts` in the keeper suite | hold |
| T9 never on deploy day | `test_acceptance` 12; R8-1 to R8-11 killed; refused before the record on both forks, deployed after | holds |
| T10 economic pin | `R8T10EconomicPin` 6; R8-30 to R8-33 killed | holds |
| T11 scan and verify | every add-on batch anchored and verified with the canary manifest on both forks; scans CLEAN; `R8T11AddonCommandsRun` | holds |
| T12 a to d | `R8T12*` tests (d: `R8T12AddonRoutes`); R8-40, R8-50, R8-60 killed; the 12.11a / 12.11b hashes from the tool equal the Safe's own on both forks | holds; (d) not on a fork |
| T13 to T15 (Migrate) | Migrate unit and tool suites; no `prove:*` (T13 is another agent's) | outside this round |
| T18 | D4 killed; the lists hold 256; the relay test now runs and fails loudly (F3, O2) | holds |
| T3, T16, T17, T19, W1 to W3 | text | not a test item (T17's figure: F5) |

**T5 on real Portal 8 state.** A loopback anvil fork at 30,213,447 (chain id 31337), four real Portal 8 launches with
due duties (`0xf32e5af5…`, `0x8dc7b0ad…`, `0xb38f4685…`, `0x9a48c54a…`), the census scoped to them (the fork's
`launchCount` set to the sample), the keeper's own P8 module, lane, journal and pass record, driven by a copy of
`crank.ts`'s P8 job body (`:275-314`) inside a harness (not the crank process), then the real `cutover-compare.ts
preflight` on the store. (a) Due duties planned, sent, proved
(`claimTreasury` 85,259 twice, `buyAndAdd` 509,588): preflight exit 0, stoppable. (b) Every due duty made to fail
simulation (each escrow's reentrancy guard set to entered on the fork): stall `plan-error` on every planning tick,
preflight exit 2 naming the first error. (b) on the pre-fix keeper (`2f08a612` reverted in a scratch copy): stoppable
with nothing sent, round 8's defect reproduced. (d) Executors that always revert a sizing error: no plan error,
stoppable after the real sends, as designed. (u) A USDC floor that makes some duties revert on the fork only (the same
calls pass read-only on the host): the head is not stoppable, the pre-fix keeper is.

**T6.** The duty (`rehearse-p9.ts --addon`, `refBlocks` default 9) on the plain rehearsal fork after M3, at
`675734cb` and at F: 20 samples, 22 pokes proved (63,403 each, signed limit 99,785), a stale tick refused by the contract
(`TickMoved(-197445,-196425,20)`, nonce unmoved), `consult(600)` answered, `Stale(151,150)` past `maxAge`, recovered. The
measurement: Swap logs of seven hookless and hooked v4 pools over 1,200,000 blocks (29,010,701 to 30,210,700, 2026-11-01
to 11-08; 617 requests, none refused; each pool's reconstructed end tick equals its `slot0`). At `refBlocks` 9 and
`maxDevTicks` 20 a poke at a random block is deferred: WETH/USDC 0.008% (longest 4 blocks, about 2 s), cirBTC 0.012%,
EURC 0%, ARGUS 0.15%, ASTOCK 0.57% (longest 14), the two busiest Portal 8 hooked pools 2.3% and 2.5% (longest 12 blocks,
about 6 s). No run reached 20 blocks at 9 / 20, so a deferral never approaches `maxAge` 150 s; at 15 / 20 the busiest pool
reaches 23.

## 6. Why the `675734cb` and `d9d77e3c` rows hold at F

`git diff 675734cb 2b9afc07` touches no file under `contracts-portal9/src`, `contracts-portal9-addon`, `keeper`,
`lib` or the committed configs and predicted files. It touches `contracts-portal9/script` and five line tests (the
leftovers), `tools/deploy-config/rpc.py` and three of its tests, `tools/mutate`, `contracts-migrate`,
`tools/migrate-*`, the root `SESSION_LOG.md` and text. So:

- Every row that reads a moved path ran again at F: the rebuild, `make ci`, every fork suite, the deploy-config,
  eventscan, p4b, check-reqs and `tools/mutate` suites, the Python mutants of the moved files, the deployscript mutants
  through the moved runner, the rehearsals, the add-on fork suite, the binding and prediction checks.
- The add-on mutation's other 233 verdicts read only add-on sources and tests, the line's `src` and `lib`, and the
  `docs/portal9` JSON the add-on tests load: none moved. The runner's change (F6) is the workdir's `docs` copy, which
  the deployscript re-run exercised.
- The keeper and its soak read `keeper/` only (unchanged since `675734cb`); T5 reads the keeper and the chain.
- The Migrate rows ran at `d9d77e3c`; `d9d77e3c..2b9afc07` changes `tools/migrate-snapshot/README.md` only there.

## 7. Not run, and limits

- The line's other mutation lists (476 at `675734cb`, untouched by round 8) and Slither: not asked.
- 60 of deploygates' older mutants (G1 to G63 but G7, G11, G12) were not re-run at F, though the leftovers edited both
  their source (`Portal9DeployBase.sol`) and their test file (`IA3DeployChecks.t.sol`): each has a recorded killer
  (`RESULTS_EXECUTOR_DEPLOYGATES.md`, 2026-10-13) outside the tests `FIXES_LEFTOVERS.md` names as renamed or adjusted. One mutant costs about
  12 minutes here (a cold via-IR compile of the test's graph, 6.4 GB), so all 60 would take about 12 hours: a run for a
  bigger box (`make mutate TARGET=deploygates`).
- Rehearsals are local forks: real Safe owners, the real wallet and approval gates on `addon-deploy`, real block
  production and a real week of samples are not shown (as (A23) lists).
- T5 is scoped to four launches; the full-pass rule over all 11,978 Portal 8 launches is shown by unit tests only.
- No paid RPC: the fork suites ran through loopback anvil forks and `rpc_pacer.py`, not as CI's `make ci-fork` runs
  them (one forge run against `ARC_RPC_URL`). CI's one green hosted run per job at the deploy head (RV1 I12) is still to do.
