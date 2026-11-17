# Argus Migrate M1.8 report

Session of 2026-11-16, branch `feat/argus-migrate-m18` from `origin/arc-chain` at `3e8d060c`. M's rulings of 2026-11-15: DD1 to DD5. Nothing was pushed, deployed or broadcast to any real chain. No private key was used: every Safe transaction ran on a local arc-anvil fork with owners impersonated. Mainnet was read only, through `ARC_RPC_URL`, and the URL is in no file, commit or log.

**Verdict: NOT READY.** The reasons are in section 10.

## 1. The arc-chain commits read

| Commit | What it did |
|---|---|
| `675734cb` (2026-11-08) | Merged PR #157: the Argus Migrate contract, the snapshot tool and the pre-signing checks, into arc-chain. |
| `535e60b7` | Round 8 fixes (T13, T14, T15, T18); C5 accepted. |
| `52281140` | M1.7, M's rulings of 2026-11-04 (Q2, Q4, Q5, Q6). |
| `28c55f31` | open-check: with `include`, re-derive every LP credit from the chain. |
| `7a01986a`, `39259408`, `9bff032e` | The root `SESSION_LOG.md` frozen again; the Migrate log moved to `docs/migrate/SESSION_LOG.md`. |
| `8efc1531` | prove:audit-fixes L-5 accepts plan-step10's Q2 refusal. |
| `cd9b8d71` | PRD v1.8, with a change list from v1.7. |
| `5597fc5d`, `8f672f99` | O13 ruled by the owner on 2026-11-08: `include` the other LPs' KAIRO. |
| `bbf79882`, `5b100e37`, `0912eb0f`, `a1aeb00e` (Portal 9, round 10) | The deploy tools honour a pinned owner Safe; the owner Safe is `0xf5A0…eeEB`. Owner ruling of 2026-11-10 (`a1aeb00e`, `docs/portal9/deploy/DEPLOY_RUNBOOK.md:93-95`): keep both modules, with their current keys, through the deploy, and rotate or remove them after Portal 9. |
| `3e8d060c` | Round 10 record, tag `portal9-audit-2026-11-11`. The base of this branch. |

The previous session's three local commits on `feat/argus-migrate` are untouched:
- `ac548e08`, PRD v1.8: taken as given.
- `ef5a913f`, CC8 pins: ported in Step 2.
- `8a0735d5`, CC5: only its `MockLineControl` mock was taken. Its change to `contracts-migrate/src` was not taken (DD1).

## 2. Hashes

- `contracts-migrate/src` has one file, `ArgusMigration.sol`.
  - sha256 at the start: `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb`.
  - sha256 at the end: `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb`.
  - `git diff origin/arc-chain -- contracts-migrate/src` is empty.
- PRD v1.9 began as a cmp-identical copy of v1.8 (sha256 `2b8891fc…5a18`), committed alone (`5a526724`).
- Portal 9's runtime is `contracts-portal9` at `da459cd1`. `test/fork/LivePortal9.fork.t.sol` checks the live Portal `0x4B3E…50EB` byte for byte:
  - it links the fixture's creation code to the live LaunchMath `0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916`;
  - it constructs it with the live Portal's own arguments;
  - 0 bytes differ outside the 53-byte CBOR metadata.
- Safe v1.4.1's `ModuleManager.sol` comes from tag `v1.4.1` of safe-global/safe-smart-account (sha256 `58defca0…`). The module read cites lines 144 to 175.

## 3. DD2: what was already pinned and what Step 2 added

**Already pinned on arc-chain:**
- The tools pinned the Portal only through the deploy record and the runtime pin.
- `ExpectedAddressNotPinned` in the deploy script.
- Portal 9's own deploy tools pin the owner Safe (`safePin`, round 10).
- No Migrate tool and no script refused another Safe on 5042.

**Added in the deploy script** (`contracts-migrate/script/DeployArgusMigration.s.sol`):
- `ARC_PORTAL` and `ARC_OWNER_SAFE`.
- On 5042 it refuses `OwnerSafeNotPinned(safe, pinned)` unless `MIGRATE_OWNER_SAFE` is the pinned Safe.
- It refuses `LineSafeMismatch(lineSafe, pinned)` unless the live line's `lineControl().safe()` is the pinned Safe.

**Tests:**
- Both refusals: `test/DeployScript.t.sol`.
- The unmodified script's 5042 path on the live line, at block 31,489,000: `test/fork/LivePortal9.fork.t.sol`, four tests.
- The tools' pin equals the script's: `tools/migrate-checks/src/migration-code.test.ts`.

**Added in the tools:** on 5042 every tool that runs the deployment checks refuses, before anything else, `SAFE_NOT_PINNED`, `PORTAL_NOT_PINNED`, then `LINE_SAFE_NOT_PINNED`.

**Every fork proof moved onto the live line,** with the real owner Safe. This changed one test's floor: `Portal9Migration.fork.t.sol`'s supply floor went from 940M to 900M, because the live pool measured 92.37%.

**The `safe()` getters.** The prompt expected 9 contracts with `safe()`; the live line has **8**.
- **How measured:** the 14 contracts named in the line's `Wired` event (block 30,794,328) were each probed for `safe()`.
- **The 8:** LineControl, QuoteRegistry, FeeRouter, CreatorRegistry, TakeoverDesk, IdentityClaims, BasketFactory and Zap.
- **Each one's answer:** the pinned Safe.
- **Where the 9 came from:** `CheckPortal9.s.sol:401-413` declares an `address[9]` that holds 8 entries.
- **Decision:** you accepted 8 and I continued.

## 4. The Safe and module reads

**The Safe**, read at block 31,489,067 (2026-11-15) and again by every rehearsal run up to block 31,612,399:
- Version 1.4.1, 2 of 3.
- Owners: `0x7d613c63…beE4`, `0x80e550d9…5C02`, `0x9d8E7171…44a7`.
- Nonce 23. It was 16 on 2026-11-10 when the owner ruled.
- Singleton `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`.
- Fallback handler: the canonical CompatibilityFallbackHandler 1.4.1, `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99`, code hash checked.
- Guard 0, module guard 0.
- It holds 30 USDC (30,000,000 raw) and 0 KAIRO.

**Modules (DD3)**, read with `getModulesPaginated` from the sentinel, page by page (ModuleManager.sol:144-175):

| Module | Code | Note |
|---|---|---|
| `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` | 6,257 bytes | Portal 9's identity attest module |
| `0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca` | 24,176 bytes | Portal 9's quote admission module |

These are the two modules whose keys round 10 records as leaked on 2026-10-21 (`contracts-portal9/test/deploy/fork/R10PinnedSafeFork.t.sol:52-53`, `DEPLOY_RUNBOOK.md:93-95`). The owner kept them, with those keys, through the Portal 9 deploy.

**What DD3 does and doesn't do:**
- Every Safe-transaction tool refuses `MODULES_NOT_STATED` unless the plan's `allowedModules` equals this set exactly, at the read block and at the head. No flag skips it.
- The check makes the signers state the two modules. It does not make them safe. A module executes from the Safe without a signature. **Between the deposits and the new tokens leaving the Safe, the Safe holds the depositors' value:** the KAIRO, then the sale's USDC, then the new tokens. Anyone holding one of those leaked keys could move it, if the module allows that. What each module can actually do was not reviewed in this session (question Q1 in section 9).

## 5. The rehearsal (DD4)

`tools/migrate-checks/scripts/rehearse-live.ts`, run with `npm run rehearse:live`. The steps it takes:
- Forks Arc at the head less 5, or `--block N`.
- Re-measures PRD section 4.
- Snapshots KAIRO with arc-chain's exclusions and `--other-lp include`.
- Deploys through the script's 5042 path. The broadcast goes to the local fork only, and the real broadcast record is set aside and restored.
- Runs every runbook step through the tools.
- Sends every Safe transaction through the Safe's real `execTransaction`, with its owners approving by impersonation.
- Finally checks that owners, threshold, modules, fallback handler, guards and singleton are unchanged.

**The Step 7 clean run passed at Arc block 31,612,399** (2026-11-16T22:29:18Z): REHEARSAL PASSED, exit 0, with nothing stated by hand.
- **Two earlier clean runs** (blocks 31,600,535 and 31,606,411) stopped at the snapshot, which refused as it should. The endpoint answered "receipt not found" four times within about 2 seconds for a mined Mint transaction (`0xb29ef23c…` at block 22,465,357, then `0x48af604f…` at block 28,629,690). Asked again on their own, both receipts came back at once.
- **The fix,** `7f7df218`, gives receipt reads 8 attempts over about 2 minutes. The run still stops if a receipt never comes. The third run then passed.

**Step 2, the snapshot.**
- `--other-lp maybe` refused, as it should.
- The snapshot itself:
  - 1,342 holders.
  - 808,138,434.248882623962752803 KAIRO depositable; 191,861,565.751117376037247197 excluded across 12 addresses with a balance; supply 1,000,000,000.
  - Root `0x5e069407871afbef7fd31941e545f40a7553d8dfcc85eb3c74201a269e4371ce`.
  - 52,819,355.450660668506738778 KAIRO of other LPs' positions credited to 18 owners (O13 `include`).
  - The pool's account balanced without any ack.
  - 418 included holders have code (`holder-contracts.csv`) and are to be reviewed before a real root is published.

**Step 1, PRD section 4 re-measured** at block 31,612,399. Each row is a real sale and a real launch on the live line, on a throwaway fork state. Each row's late quote is held to a real late claim, sent and undone, and paid exactly the quote.

| d (of 808,138,434) | Recovered (USDC) | 2.5% fee | Net into the dev buy | New supply to depositors | Paper market cap | Rate (new per KAIRO) | Late claim of 1M KAIRO, % of the on-time rate |
|---|---|---|---|---|---|---|---|
| 10% | 14,198.712828 | 354.96782 | 13,843.745008 | 84.41% | $104,000 | 10.4452 | 7.39% |
| 25% | 22,685.606485 | 567.140162 | 22,118.466323 | 89.63% | $235,000 | 4.4368 | 3.16% |
| 50% | 28,329.598876 | 708.239971 | 27,621.358905 | 91.52% | $352,000 | 2.2651 | 1.62% |
| 75% | 30,891.374942 | 772.284373 | 30,119.090569 | 92.17% | $413,000 | 1.5207 | 1.09% |
| 100% | 32,354.217469 | 808.855436 | 31,545.362033 | 92.50% | $450,000 | 1.1446 | 0.82% |

**The late-claim payout range is 0.82% to 7.39% of the on-time rate,** for 1M KAIRO with 100 bps margins.
- **Cross-check:** `measure:z3` at block 31,600,140 measured, over d of 832.4M, 7.38% at d = 10%, 1.61% at 50% and 0.82% at 100% for 1M KAIRO. Every one of its quotes matched the real late claim to the raw unit.
- **Change to the PRD's range:** PRD section 4's "about 0.4-3.9%" (M1.4) is now 0.8-7.4%.

**Step 3, deploy, preflight and open.**
- The deploy script's 5042 path:
  - `MIGRATE_OWNER_SAFE` set to another Safe was refused with `OwnerSafeNotPinned(0x29fc…C762, 0xf5A0…eeEB)`.
  - The real path deployed ArgusMigration `0xe7043B8095D51285734643E7a7811aDE60eF5F1D` (deployment `0xd665f78c…`, block 31,612,401) to the local fork, owned by the pinned Safe, Portal the pinned one.
- `plan-step10 --preflight`: PREFLIGHT OK, and SAFE_NOT_PINNED for another `--safe`.
- `open-check`:
  - `--expected` printed the transaction to propose.
  - `--tx` for two signers: OPEN-CHECK OK.
  - Refused: CALLDATA_URI for a URI one character off, and MODULES_NOT_STATED for a plan stating `[]`.
- `openDeposits` ran through `execTransaction`: deposits close 2026-11-30T23:29:22Z, and `cancelStale` opens 2026-12-30T23:29:22Z.

**Step 4, deposits.**
- Five real snapshot holders (EOAs), impersonated, each deposited its whole leaf with its proof. That is 164,477,833.682 KAIRO, 20.35% of the depositable.
- `late-quote` while deposits were open: refused (phase 1).

**Steps 5 and 6, the sale.**
- `plan-step10 --preflight`, again: OK.
- `bundle-sell`: the proposer's run and two co-signers' `--verify-tx` printed the same safeTxHash, `0x41eea872…` at nonce 24.
- Refused: a batch with `minOut` one raw unit lower (FLOOR_TOO_WIDE), and a plan stating `[]` (MODULES_NOT_STATED).
- `sell-floor` printed its pass line, on a fork branch where the Safe withdrew alone through `execTransaction`. The branch was then undone.
- The batch sold the 164,477,833.682 KAIRO for 20,793.70157 USDC, exactly bundle-sell's math (minOut 20,585.764554).
- `sell-floor` with one raw unit less than was withdrawn: refused.

**Step 7, the fee.**
- `check-launch --fee-expected` and `--step7` (two signers, with the Safe's own 30 USDC stated by `--ack-usdc-left 30000000`) gave safeTxHash `0x8c550a02…` at nonce 25.
- Refused: FEE_WRONG_RECIPIENT against a plan naming another wallet, and SAFE_USDC_NOT_SALE without the 30 USDC stated.
- 519.842539 USDC (2.5%) went to the test fee wallet `0x…fee01` through `execTransaction`.

**Step 8, the launch.**
- The live launch fee is 0 raw and the seed 10,000 raw.
- The approval was exact, then `check-launch --tx` gave safeTxHash `0xe908b97b…` at nonce 27.
- Refused: PAYOUT_NOT_TEAM for a stranger as creator, and MODULES_NOT_STATED.
- The launch on the live Portal, through `execTransaction`, produced token `0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD`. The Safe holds 888,021,067.71 (88.80% of supply), exactly the curve, and its own 30 USDC is untouched.
- Step 9b doesn't exist: v1.4 Y4 and X1 removed it.

**Step 9, the rate and the deposit.**
- `plan-step10`: PLAN OK, 11 of 11.
- Refused: `--new-tokens-held` one raw unit short, and MODULES_NOT_STATED.
- The printed safeTxHashes equal the Safe's own `getTransactionHash` at nonces 28 and 29.
- `approve` and `depositNewToken` ran through `execTransaction`: rateWad 5.399031880641632519 new per KAIRO.

**Step 10, claims and the end.**
- Five on-time claims, each deposited × rate, floored.
- `late-quote` passed. A late claim asking one raw unit more than the quote reverted.
- The real late claim of 22,007,746.30 KAIRO paid 4,068,908.703265694986155909 new tokens, exactly the quote.
- A late claim after day 90 reverted, and `late-quote` refused past day 90.
- `burnAll` by a stranger burned 1,356,302.901088565069396642.

**The money, to the raw unit:**
- KAIRO deposited 164,477,833,682,482,523,513,698,748 = KAIRO withdrawn and sold.
- USDC from the sale 20,793,701,570 = fee 519,842,539 + seed 10,000 + launch fee 0 + dev buy 20,273,849,031. 0 left from the sale.
- The Safe's own USDC: 30,000,000 before and after.
- New tokens: 888,021,067,710,595,268,812,674,801 deposited + 5,425,211,604,354,259,981,541,213 bought late = 888,021,067,710,595,268,738,663,463 claimed + 4,068,908,703,265,694,986,155,909 paid late + 1,356,302,901,088,565,069,396,642 burned.
- Dust: 74,011,337 raw of the rate's rounding, plus 1 raw from the claims' floors, all taken by the burn. Nothing reached any other address.

**The Safe executed 7 transactions (nonce 23 to 30).** Its owners, threshold, modules, fallback handler, guards and singleton are unchanged.

Full output: `scratchpad/final/rehearse-live-3.log` (the session's scratchpad, not committed).

## 6. The page (DD5)

`migrate-web/`: Vite, React 19.1.10, TypeScript, viem 2.57.13 and wagmi 3.7.11, exact pins and a lockfile. It is a reference for Potato to port into arguspad, and `migrate-web/README.md` is written for him.

**Design:**
- Arc only.
- The RPC comes from `VITE_ARC_RPC_URL`. The migration, its deployment transaction, the snapshot URL and the required announcement texts are build-time config.
- No URL is in any file, and there is no analytics.
- There are two views: the holder view (`/`) and `/team`, which is read-only.

**What it verifies before offering any action** (`src/lib/safety.ts`):
1. The wallet is on chain 5042. Otherwise it refuses.
2. The migration contract passes the tools' own `contractProblem`, imported, not copied: the code against the pinned runtime, provenance from the deployment transaction, the Portal pin, every Arc immutable, and the V3 bounds. Any failure is a hard refusal.
3. The deployment's initial owner is the pinned Safe (`SAFE_NOT_PINNED`). A later owner change that fails the tools' `migrationProblem` is shown as a warning. The claim and the refund stay available, and the late claim is withheld.
4. The snapshot file:
   - it is parsed by the tools' `parseSnapshot`;
   - the root is rebuilt from every leaf and must equal the contract's on-chain root;
   - a zero entry is refused;
   - the wallet's leaf and proof must verify against the on-chain root.
5. Names and messages are plain text, filtered and capped.

**Holder view:**
- **Phases:** Created, Open, Withdrawn, Claiming, Burned, Cancelled.
- **Actions:** exact approvals, deposit, refund, claim, and the late claim. The late claim's quote comes from `late-quote-lib`, the CLI's own code, with its `minOut` and slippage visible.
- **Decoded errors:** every ArgusMigration error (44) and 59 external ones.
- **Required warnings:** the burn date, the late-claim range (`VITE_LATE_RANGE_TEXT`) and the carry-over (`VITE_CARRY_OVER_TEXT`).
- A claim, refund or `cancelStale` needs no proof, so it stays available when the snapshot file is missing or refused (page round 2, M-1).

**Screenshot index** (`docs/migrate/ui/`, rebuilt by Step 7's e2e run):

| File | What it shows |
|---|---|
| 01, 02 | Open: before and after a deposit with an exact approval |
| 03 | A wallet that isn't in the snapshot |
| 04 | A tampered `proofs.json`: refused, no deposit offered |
| 05 | Wrong chain: refused |
| 06 | A migration not owned by the pinned Safe: refused (`SAFE_NOT_PINNED`) |
| 07, 08 | Cancelled: before and after the refund |
| 09, 10 | Claiming: before and after the claim, with the burn warning |
| 11, 12 | The late quote (parity with the CLI) and the late claim |
| 13 | Burned |
| 14 | Claiming with the snapshot file unreachable: the claim is still offered |
| 15 | A pending owner set through the Safe: a warning, the claim kept, no late claim |
| 20 to 25 | `/team` in each phase: phase, Safe, modules and the runbook, read on chain, nothing to sign |

## 7. Audit rounds

Each round went to a fresh, independent subagent that was given the code and the rulings, not my conclusions. Every High and Medium was fixed with a test that failed before the fix and passes after.

### The page (`migrate-web/`)

| Round | Findings | Fixes |
|---|---|---|
| 1 | 2 Medium, 4 Low | **M-1:** the deployment transaction is required, and the tools' checks always run; the pinned runtime behind forged init code had passed without them. **M-2:** the root is rebuilt from every leaf, and zero entries are refused. L-1 to L-4 fixed. Each fix has a unit test that failed before and passes after (`591019b4`). |
| 2 | 1 Medium, 4 Low | **M-1:** claim, refund and `cancelStale` no longer depend on the snapshot file. A new e2e case failed on the previous `Holder.tsx` at the claim button and passes after. Lows fixed (`3813650f`). |
| 3 | 1 Medium | **M-1:** an owner change hid the claim. The verdict now separates a hard refusal from an owner-only problem. |
| 4 | 1 Medium, 3 Low, 2 Info | **M-1:** round 3's fix didn't load the migration's state when the problem was owner-only. Fixed in `dc7453d7`. **This fix is unreviewed: no round 5 was run.** L-1 is a README note; L-2 and L-3 are fixed. Not addressed: I-1 (a test-only `migrationPinProblem`) and I-2 (`/team` is hidden when the problem is owner-only). |

### The tools (`tools/migrate-checks`, `tools/migrate-snapshot`)

| Round | Findings | Fixes |
|---|---|---|
| 1 | 1 Medium, 4 Low | **M-1:** a fallback handler or guard can move the Safe's funds without a signature. The tools now require both guards empty and the handler to be none or the canonical 1.4.1 handler, code hash checked (`SAFE_CONFIG_NOT_CANONICAL`). The unit tests and a prove-open-check case passed after. L-1 to L-4 fixed. |
| 2 | 1 Medium, 4 Low, 3 Info | **M-1:** open-check couldn't see a holder missing from `proofs.json`. The snapshot now writes its exclusions, open-check holds each to `balanceOf`, and KAIRO on Arc must be `include`. Test: 1 pass / 4 fail before, 5/5 after. **L-1:** a JSON-RPC -32603 was still read as "burned" (test failed before, passes after). **L-2:** repeated keys written with `\u` escapes (failed before, passes after). **L-3:** the rehearsal claimed more than it proved. **L-4:** late-quote's stale-head check was skipped with `--block` (failed before, passes after). Info items handled or reported here. |
| 3 | 1 Medium, 3 Low, 5 Info | **M-1:** under `include`, an LP position could be dropped from the file and its KAIRO folded back into the pool's excluded row. open-check now re-derives every listed position and rebuilds the pool's account (balance = positions + protocol fees, within 1e12 raw). Test: 1 pass / 3 fail before, 4/4 after. **L-1:** repeated keys in Safe-transaction files and `proofs.json`, fixed (failed before, passes after). **L-3:** covered by M-1. **L-2 not fixed:** `sell-floor --rehearsal` at head−1 on Arc still prints calldata, marked NOT FOR SIGNING. |
| 4 | 1 Medium, 2 Low, 1 Info | **M-1:** the LP pool could be made a leaf at its full balance while holders worth exactly the credits were dropped. open-check now refuses a leaf for the pool and, under `include`, requires the pool to be excluded. The auditor's forgery passed before (the test failed) and is refused after. **L-1:** repeated keys in bundle-sell's builder files. **L-2:** wording when the pool figure was stated by hand. Both Lows fixed without dedicated before/after tests. **These fixes are unreviewed: round 4 was the last round** (`a691c611`). |

**After round 4,** `7f7df218` gives the snapshot's receipt reads 8 attempts over about 2 minutes; see section 5. It is unreviewed.

**Also found and fixed outside the rounds, by running the code:**
- **The snapshot dropped LP positions** (`21c001f3`).
  - **Symptom:** two snapshots at the same block disagreed on the pool by 143.71 KAIRO and then by 52,848,320.54 KAIRO.
  - **Cause:** `scanPool` read any failure of `ownerOf` (and of `positions`) as "burned", so a transient RPC error dropped a live position.
  - **Test:** 2 pass / 4 fail before, 6/6 after.
  - **The prompt's 143.7 KAIRO question is answered:**
    - It is **position #49399**, owned by `0x2f6530360D5B8bD30a93E537c8D2F5152fFAff45`, holding 143,714,275,564,567,065,561 raw. Run 1 had dropped exactly this position.
    - It is not a direct transfer. `scripts/explain-pool-inflow.ts`, one bounded log query over blocks 19,609,920 to 31,500,310 (5,793 `getLogs` calls, 7,365 transfers into the pool in 7,331 transactions, 18,394 Mint/Swap/Flash events), found **0 raw** sent to the pool beyond what its events required.
    - With the fix, the pool's account balanced to 6,683 raw without any ack: 103 live positions, 20 of them with non-excluded owners holding 52,848,320.54 KAIRO, credited to 18 owners.
  - **Launch day needs no `--ack-pool-unexplained-raw`.** The ack you authorised was not used: it would have stated as a transfer something that wasn't one.
- **The rehearsal script's own bugs:**
  - a 4-field `LaunchRecord` ABI, where the real record has 9 fields;
  - anvil's `evm_revert` consumes its snapshot, so each table row ran on top of the previous row's sale;
  - a cached block number;
  - the fork's clock was 12 hours old for the tools' 600-second head check;
  - the table's late quote fell inside the launch's anti-snipe window, where the surcharge takes up to 98%. That is why its 10% row first read 0.08% where measure:z3 reads 7.4%.
- **Proof expectations broken by these changes** (prove-sell-floor, prove-open-check), and **prove:local's timing assertion** (one 2-second interval stretched to 3 s on a loaded machine).

## 8. Test and proof counts (Step 7, from clean)

| Check | Result |
|---|---|
| `forge test`, fork lane included (`ARC_RPC_URL` set) | 13 suites, **218 passed, 0 failed, 0 skipped** |
| `tsc --noEmit`: migrate-checks, migrate-snapshot, migrate-web (in its build) | clean, clean, clean |
| migrate-checks unit tests | **172 / 172**, 0 skipped |
| migrate-snapshot unit tests | **28 / 28**, 0 skipped (also after `7f7df218`) |
| migrate-web build / unit / Playwright e2e | build OK; **29 / 29** (5 files); **17 / 17** (holder 11, team 6), including quote parity with the CLI at 3 sizes (4,211, 42,111 and 140,370 KAIRO, to the raw unit) |
| prove:local | Failed once on a timing assertion (99 + 1 two-second intervals); passed after `6b3c8f26` |
| prove:step10 | 34 cases passed |
| prove:sell-floor | 39 passed |
| prove:late-quote | 13 passed |
| prove:own-launch | 50 passed |
| prove:check-launch | 59 / 59 |
| prove:bundle-sell | 19 / 19 |
| prove:audit-fixes | 20 / 20 |
| prove:fee | 25 / 25 |
| prove:open-check | 61 passed |
| measure:z3 | exit 0; every quote matched its real late claim to the raw unit (9 of 9) |
| rehearse:live, from clean | 3rd run **PASSED** (block 31,612,399); runs 1 and 2 stopped at the snapshot on the endpoint's missing receipts, before `7f7df218` |
| Contract sha256 | unchanged: `d2aa158d…fcbb` at the start, before Step 7, and after |

**Ordering:** the proofs ran before `7f7df218`, which changes only the snapshot tool's receipt retries. Only the rehearsal and migrate-snapshot's unit tests use that tool, and both ran after the change.

## 9. What is still not proven, and open questions

**Not proven:**
- The fixes from page round 4 M-1 and tools round 4 (M-1, L-1, L-2), and `7f7df218`, have had no independent review.
- What the two enabled modules can do with the Safe's funds, and whether their leaked keys can still use them.
- The real `proofs.json` for launch day. The rehearsal's snapshot used arc-chain's exclusions as they stand; `holder-contracts.csv` lists 417 included holders that have code, and these were not classified this session.
- The page against a real wallet (the e2e suite drives an injected test provider), and Potato's port into arguspad.
- O3's real fee wallet. The rehearsal used a test fee wallet, `0x…fee01`, and the team payout wallet is the placeholder `0x…7eA0`.
- Tools round 3 L-2 (`sell-floor --rehearsal` at head−1), and the Info items:
  - the Safe's singleton is not pinned by the tools;
  - exclusions are not held to a committed list, only printed for signers;
  - the page skips `staleHeadProblem`.
- The commit history: the page commits (`66e240d1` to `3813650f`) come before the tools commits whose modules they import, so those intermediate commits don't build on their own. Rebasing was not allowed.

**Questions for M:**
1. The two modules `0xb4f1…204b` and `0x09F3…d7Ca`, with keys recorded as leaked, stay enabled on the Safe that will hold the depositors' KAIRO, then their USDC, then their new tokens. The ruling of 2026-11-10 kept them "through the deploy" of Portal 9, and that deploy is done. Remove them, or rotate their keys, before `openDeposits`? Until then, `allowedModules` will have to state both.
2. The Safe's 30 USDC (step 7 and 8 need `--ack-usdc-left 30000000`): move it out first, or state it?
3. O3, the fee wallet; and the team's payout wallet.
4. Round 4's Medium fixes, on both scopes, are unreviewed. Run a fifth round, or accept them?

**Questions for Potato:**
1. arguspad's route for the Safe transactions (BB4, O12), so that bundle-sell's MultiSend matches what the Safe app shows.
2. Where arguspad will publish `proofs.json`. The page needs the URL at build time, and `parseSnapshot` now requires the `excluded` list (M1.8 format).
3. Porting the page: keep the imports from `tools/migrate-checks/src` rather than copying them, so the page's checks and the CLI's stay the same code.

## 10. Verdict

**Updated after round 5 (M1.8b, section 11): still NOT READY, for one reason.**
- **Round 5 found no High and no Medium:** 1 Low and 2 Info, logged, not fixed. All three unreviewed changes now have an independent review: tools round 4, page rounds 3 and 4, and the snapshot's receipt retries. Each closes the finding it names.
- **What blocks it:** the Playwright e2e suite is not green. One test, "Claiming: late quote parity … then a late claim with minOut" (`migrate-web/e2e/holder.spec.ts:185-186`), failed on both runs.
  - The cause is a race in the test, not in the page. The test reads `new-balance` once, with no retry, right after "Late claim done.". The page sets that message and then refreshes asynchronously (`src/views/Holder.tsx:589-592`).
  - One failure snapshot shows the refresh already done: 42,111 KAIRO late-deposited and 2,058,732.017234 KAIRON2 in the wallet. The other was caught before the refresh.
  - The test was not changed: this round's scope allowed fixes only for High or Medium findings.
  - The likely fix is a retrying assertion, `await expect(page.getByTestId("new-balance")).not.toHaveText(/^0 /)`. That is for M to authorise.
- **Everything else is green, with 0 skipped:**
  - unit tests: 172, 28, 29
  - tsc: clean in all three packages
  - prove:open-check: 61 of 61
  - rehearse:live: passed at block 31,633,549

**The verdict before round 5, kept as written: NOT READY.** Four of the five criteria hold:
- **The contract is unchanged:** sha256 `d2aa158d…fcbb` at the start and the end, and no diff against origin/arc-chain.
- **The rehearsal ran end to end** at block 31,612,399, with every pass line and every refusal as expected, and nothing stated by hand.
- **Every suite is green with 0 skipped:** forge 218/0/0 with the fork lane; unit 172 + 28 + 29; e2e 17/17; every proof.

**What blocks it: the final audit round in each scope found a Medium.**
- **Page round 4, M-1:** the owner-only state wasn't loaded.
- **Tools round 4, M-1:** the LP pool could be made a leaf.
- Both are fixed with tests that failed before and pass after. Under the stop rule there was no round 5, so the fixes are unreviewed.
- `7f7df218`, the snapshot's receipt retries, also came after the last round.

**Before launch, apart from the audit:** the two leaked-key modules on the owner Safe (Q1 for M) should be decided before any deposit, whatever the audit outcome.

### M1.8c (2026-11-16): the late-claim race fixed. READY TO PUSH.

- **The change, authorised by M, `683bbb4b`:** `migrate-web/e2e/holder.spec.ts:185-186` read `new-balance` once with `innerText()`. It is now one line, `await expect(page.getByTestId("new-balance")).not.toHaveText(/^0 /)`, the same form line 145 already uses. The `minNew` check after it is unchanged. Nothing else changed: no page, tool, contract or other test.
- **The old line, run alone first** (`-g "late claim with minOut"`, HEAD's file put back temporarily, then restored): **failed**, `Received string: "0 KAIRON2"` at line 186. That is the race as described in 11.3.
- **The full e2e suite, twice in a row from the same install:** run 1 **17 of 17**, 0 failed, 0 skipped (4.8 min). Run 2 **17 of 17**, 0 failed, 0 skipped (4.9 min). The `open` scenario served normally in both runs; the blank page from M1.8b's first run did not recur.
- **migrate-web:** `tsc --noEmit` clean; unit **29 of 29** (5 files), 0 skipped.
- **Contract:** `contracts-migrate/src` sha256 `d2aa158d…fcbb` at the start and the end.
- The screenshots the e2e runs rewrote were restored to HEAD.
- **Verdict: READY TO PUSH.** The e2e suite, the only blocker after round 5, is green. Q1 (the two leaked-key modules) is still open. It does not block the push, but it must be decided before any deposit.

## 11. Round 5 (M1.8b, 2026-11-16)

This is one narrow round, with a stop rule: a High is fixed and the verdict is NOT READY; a Medium is fixed and listed for review; a Low is logged and not fixed; there is no round 6.
- **Start:** HEAD `96e2d811`, tree clean, `contracts-migrate/src` sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb`.
- **End:** the same sha256. No code changed in this round.

### 11.1 The audit

**The auditor:** one fresh subagent that had seen no earlier session, report or reasoning.

**What it was given:**
- PRD v1.9;
- the diffs of `a691c611`, `dc7453d7` and `7f7df218`, without the PNGs;
- the full current source of the 14 text files those diffs touch;
- the ArgusMigration ABI, 111 entries, from `contracts-migrate/out`.

**What it was allowed:** read other source files under `tools/`, `migrate-web/` and `contracts-migrate/src` for imported definitions. It was barred from `docs/`, reports, session logs and other commits' messages. It ran `open-check-lp-account.test.ts`: 5 passed.

**The three findings:**

| Finding | Closed? | The auditor's grounds (lines checked at `96e2d811` where noted) |
|---|---|---|
| Tools round 4, M-1: a forged `proofs.json` lists the LP pool as a leaf and drops holders worth the credits | **Yes** | Checked lines: `open-check-lib.ts:280-281`. Every address in the file is checksummed by `getAddress` in `parseSnapshot`, so another casing can't slip past. A duplicate leaf, a duplicate exclusion and an address that is both leaf and excluded were already refused. Under `include`, the pool is tied to the migration's `sourcePool()`, which `arcImmutablesProblem` pins on Arc. So the listed `balanceOf` values must add up to `totalSupply`, and no holder can be dropped. |
| Page round 4, M-1: the migration's state wasn't loaded when the only problem was the owner | **Yes** | Checked lines: `safety.ts:59-71`, `Holder.tsx:57-75`. Wrong chain, `contractProblem` and the initial owner stay hard refusals. Only owner-type reasons (`OWNER_NOT_SAFE`, `PENDING_OWNER`, `LINE_SAFE_NOT_PINNED`, `OWNER_NOT_LINE_SAFE`) reach `ownerOnly`. State is loaded only after `contractProblem` has passed. `send()` lets only claim, refund and `cancelStale` through under `ownerOnly`; approve, deposit and the late claim are refused. Page round 3, M-1 is closed by the same code. |
| `7f7df218`: the snapshot's receipt retries must never let a run continue without a receipt | **Yes** | `withRetry(…, 8, 1_000)` either returns viem's receipt or throws after 8 attempts, which is 127 s of backoff. viem throws `TransactionReceiptNotFoundError` rather than returning null. A timeout or any other error is retried, then thrown. `inBatches` uses `Promise.all`, so one rejection stops the run. `tokenIdsForMints` throws again on a missing receipt or a Mint with no IncreaseLiquidity. |

Also closed:
- Tools round 4, L-1, repeated JSON keys: `repeatedJsonKey` runs on the whole builder file and on each leg.
- Tools round 4, L-2, the wording: fine.

**Round 5's findings: no High, no Medium.** Under the stop rule, none of these is fixed.

| ID | Severity | Where | What |
|---|---|---|---|
| R5 L-a | Low | `migrate-web/src/views/Holder.tsx:45` | **A regression in the new owner-only mode.** The rule that keeps the verdict on screen through a transient read failure (page round 2, L-1) checks only `prev?.ok`. A page in owner-only mode, showing the claim, that hits one failed RPC read on a 15 s refresh drops to "This page refuses this migration" until the next good read. The claim button disappears and returns, and an in-flight message is lost. The module-level lock `pendingByAccount` prevents a double send. No value is lost or misdirected. Fix: also keep `prev` when `prev.ownerOnly && v.transient`. Confirmed by reading line 45. |
| R5 I-a | Info | `safety.ts:70` with `migration-checks.ts:72-73` | `migrationProblem` reads the deployment again. A lagging backend that misses it on that second read is shown as owner-only, not transient. Benign: `contractProblem` passed at the same block, and owner-only offers only the proof-free actions. |
| R5 I-b | Info | `Holder.tsx:153` | The warning heading always reads "ownership is moving away from the pinned Safe". That is wrong for `OWNER_NOT_SAFE`, where ownership has already moved, and for `LINE_SAFE_NOT_PINNED`. The reason text under it is correct. Cosmetic. |

**For Potato and Andrew's review and the external audit list:**
- Round 5 adds no fix, because it found nothing above Low.
- R5 L-a is a small change Potato can make while porting.
- The unreviewed fixes from earlier rounds are now reviewed: tools round 4 M-1, L-1 and L-2; page rounds 3 and 4 M-1; `7f7df218`.

### 11.2 The owner Safe's two modules (read-only)

**What was read:** the Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, at Arc head block **31,629,713**.
- `isModuleEnabled` is true for both modules.
- `getModulesPaginated(SENTINEL, 50)` returns exactly `[0xb4f1…204b, 0x09F3…d7Ca]`, and next is the sentinel, so there is no third module.
- Owners and threshold are unchanged: 3 owners, 2 of 3. The nonce is 23.

| | Identity attest `0xb4f1f596EBa7014634dE2CD2581175D46f28204b` | Quote admission `0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca` |
|---|---|---|
| Runtime | 6,257 bytes; code hash `0xe1ae07d1…888e`, which equals round 10's pin | 24,176 bytes; code hash `0x455e0058…96bc`, which equals round 10's pin |
| Source | `origin/arc-chain:portal8-baseline/ArgusIdentityAttestModule/ArgusIdentityAttestModule.std.json`, `src/ArgusIdentityAttestModule.sol` (346 lines) | **Not on `origin/arc-chain`**: the repo there only names it. Found in this repo's history at `32c14368:contracts-ark/src/ArgusQuoteAdmissionModule.sol` (1,432 lines), which is on `origin/feat/admission-portal7`, `origin/codex/retrospective-admission` and `origin/fix/pr64-blockers`. |
| CBOR match | Rebuilt with solc 0.8.24 from the std-json: the 53-byte CBOR tail is identical (ipfs `d9ba7a20…`) and the length is equal. The 519 bytes that differ are immutables; `match.json` masks 928. | Rebuilt all 4 historical versions with solc 0.8.24 (optimizer 200, cancun, forge's auto remappings). Only `32c14368` matches: CBOR ipfs `e9250daa…`, length 24,176. `b27746f5`, `5374034b` and `db69f4a4` don't match. |
| Opcodes in the runtime (outside push data and CBOR) | CALL 3, STATICCALL 9, DELEGATECALL 0, CALLCODE 0, CREATE/CREATE2 0, SELFDESTRUCT 0 | CALL 1, STATICCALL 8, DELEGATECALL 0, CALLCODE 0, CREATE/CREATE2 0, SELFDESTRUCT 0 |
| Live state | `safe` = the owner Safe. `identityEscrow` = `0x10634798…e97d`, Portal 8's ArgusV5IdentityEscrow, whose `attestor()` is this Safe. `signMessageLib` = `0xd53cd0aB…12c9`, code hash `0x525c754a…7528`, which equals `SIGN_MESSAGE_LIB_CODEHASH`. **`signer` = `0xC5050347…2968`, the key recorded as leaked. `paused` = false.** | `SAFE` = the owner Safe. `PORTAL` = `0xA5628A11…49d6`, **ARK Portal #6** (`ark-web/lib/arc.ts:248`), not Portal 9. **`keeper` = `0x4e2afb33…2053`, the key recorded as leaked. `halted` = false.** |

**The attest module: what can its key make the Safe do?**
- **Paths into the Safe.** Exactly two `execTransactionFromModule` calls, both inside `attest` (lines 218-245, through `_attestThroughSafe` at 266-290):
  1. `SAFE.execTransactionFromModule(signMessageLib, 0, signMessage(abi.encode(escrowDigest)), 1)`, lines 272-277: a **DELEGATECALL** into SignMessageLib 1.4.1. It sets one entry, `signedMessages[messageHash] = 1`.
  2. `SAFE.execTransactionFromModule(self, 0, clearSignedMessage(messageHash), 1)`, lines 285-287: a **DELEGATECALL** into the module's own `clearSignedMessage` (298-304). It writes zero to one slot, `keccak256(messageHash, 7)`, the same `signedMessages` entry, and reverts unless it runs inside the Safe on the module's own call.
- **The checks:**
  - Both targets are immutable.
  - `signMessageLib`'s code hash was checked at construction (line 201).
  - Value is 0 and the selectors are fixed.
  - `escrowDigest` is the escrow's own `attestationDigest(provider, subject, payout)` (line 267). That is an EIP-712 hash in the escrow's domain: `ArgusV5IdentityEscrow.sol:289-305`.
  - Both return values are checked, and `signedMessages` is read back after each call (lines 279 and 288).
  - The only other outbound CALL is `identityEscrow.attestPayout(…, "")` (line 282). That is a call from the module, not the Safe. The escrow's `attestPayout` (`ArgusV5IdentityEscrow.sol:324-338`) staticcalls the Safe's `isValidSignature` and writes its own storage. Nothing outside the Safe and the escrow runs while the temporary signature exists.
- **What the leaked signer key can do** (lines 99-109 state the same):
  - It can sign `Attest(provider, subject, payout, deadline)`.
  - Anyone can then submit it.
  - So it can make the Safe attest an attacker's payout for any **unbound** GitHub or X identity on Portal 8's identity escrow. That diverts the fees escrowed for those identities, which is value outside the Safe.
- **What the key can't do:**
  - It cannot move any Safe asset.
  - It cannot change owners, threshold, modules, guard or fallback handler.
  - It cannot sign any message other than that escrow digest.
  - It cannot leave a signature standing.
- **Who can stop it:** only the Safe, through `setSigner`, `setPaused` (337-345) or `disableModule`.

**The admission module: what can its key make the Safe do?**
- **Paths into the Safe.** Exactly one: `SAFE.execTransactionFromModule(PORTAL, 0, abi.encodeWithSelector(0xa8f24a5f /* approveQuote(address) */, token), 0)`, at `32c14368:contracts-ark/src/ArgusQuoteAdmissionModule.sol:612-614`, inside `admit` (574-618).
  - It is a plain **CALL**.
  - `PORTAL` is immutable (316), set at construction (424-453).
  - Value is 0, and the selector and operation are literals.
  - The return value is checked, and `quoteApproved(token)` is read back.
- **Every other outbound call is a STATICCALL** (`_read` and `_readUpTo`, 1334-1371).
- **What the module has no way to do:** no owner, no proxy, no generic exec, no DELEGATECALL.
- **What `admit` needs:**
  - the module not halted;
  - a nomination whose 6-hour window has passed;
  - no lapse;
  - not already approved;
  - and an on-chain evaluation that passes.
- **What the leaked keeper key can do:**
  - `sample` and `cancel`: it chooses when samples are taken, and it can cancel nominations.
  - It cannot assert a value: the module reads chain state itself.
  - With nominations anyone can open, the worst it can do is help get an on-chain-qualifying token approved as a quote on **Portal #6**, or block admissions.
- **What the key can't do:**
  - It cannot move any Safe asset.
  - It cannot change owners, threshold, modules, guard or fallback handler.
  - It cannot touch Portal 9 or the migration.
- **The Safe-only setters** (`setKeeper`, `setHalted`, templates, lockers, sources, deny and undeny, 641-725) are gated by `onlySafe` (458-461).

**The answer, per module:**
- **Attest `0xb4f1…204b`: no.** Its key can't move USDC, KAIRO, a new Portal 9 token or anything else out of the Safe. It can't change the Safe's owners, threshold, modules, guard or fallback handler. It can divert unbound identities' fees on Portal 8's escrow, which is outside the Safe.
- **Admission `0x09F3…d7Ca`: no.** Its key can't move any asset out of the Safe or change its configuration. It can only influence `approveQuote(token)` on ARK Portal #6.

**What this does not cover:**
- **The Safe's own ERC-20 approvals to third parties.** No module path creates one, and they were not enumerated.
- **The leaked keys' real-world harm outside the Safe.** That is Q1 for M, which still stands: these are leaked keys on live modules, and neither module is paused or halted.

### 11.3 Tests (Step 3, from clean)

`npm ci` ran in all three packages, and `forge build` ran in `contracts-migrate`.

| Check | Result |
|---|---|
| migrate-checks `tsc --noEmit` / unit | clean / **172 of 172**, 0 skipped |
| migrate-snapshot `tsc --noEmit` / unit | clean / **28 of 28**, 0 skipped |
| migrate-web `tsc --noEmit` / build / unit | clean / OK / **29 of 29** (5 files), 0 skipped |
| migrate-web Playwright e2e, run 1 (cold vite cache after `npm ci`) | **11 passed, 6 failed**, 0 skipped. 5 failures: every test on the `open` scenario's vite server (holder Open ×4, team Open), which served a blank page. 1 failure: the late-claim race below. |
| migrate-web Playwright e2e, run 2 (re-run, nothing else running) | **16 passed, 1 failed**, 0 skipped. The 5 Open tests passed. The late-claim test failed again on the same line. |
| prove:open-check (code changed in `a691c611`) | **61 of 61**, PROOF PASSED |
| rehearse:live (code changed in `a691c611`, and it exercises `7f7df218`) | **PASSED** at Arc block 31,633,549, exit 0. 17 pass lines and 18 refusals, all as expected, 0 skipped. 1,341 holders, root `0xca7e90f0…2769`. Money reconciled to the raw unit. 7 Safe transactions, nonce 23 to 30, with the Safe's configuration unchanged. Log: the session scratchpad, not committed. |
| forge test | not re-run: no Solidity changed in this round, and the contract sha256 is unchanged |

**The two e2e failures:**
- **The blank `open` server in run 1.** It did not recur in run 2. The likely cause is vite's dependency-optimizer cache, cold after `npm ci`, with 7 dev servers starting at once on one `node_modules`. That is a hypothesis: the browser console wasn't captured.
- **The late-claim test** (`e2e/holder.spec.ts:185-186`). It reads `new-balance` with `innerText()`, with no retry, right after "Late claim done.". `Holder.tsx:589-592` sets that message, then calls `onDone()`, and the re-read is asynchronous.
  - Run 2's failure snapshot is mid-refresh: the wallet still holds 421,112.094583 KAIRO and nothing is late-deposited.
  - Run 1's snapshot, taken later, shows the claim landed: 42,111 KAIRO late-deposited and 2,058,732.017234 KAIRON2 in the wallet.
  - The test is wrong, not the page. It was **not** changed, because the round's scope allowed fixes only for High or Medium findings. So the e2e suite is not green.
- The screenshots the e2e runs rewrote were restored to HEAD.

### 11.4 Verdict

**NOT READY.**
- Round 5 found no High and no Medium, so the audit no longer blocks.
- **The only blocker:** the Playwright e2e suite, 16 of 17 on the last run.
  - The failing test is the late-claim test, and the cause is the race above.
  - **To clear it:** M authorises a one-line change at `e2e/holder.spec.ts:185-186` to a retrying assertion, `await expect(page.getByTestId("new-balance")).not.toHaveText(/^0 /)`, then the e2e suite is run again until it passes 17 of 17.
- **Not blockers for push, but before any deposit:** Q1. Both modules are live with their leaked keys, and neither is paused or halted. Neither key can take Safe assets, but the attest key can still divert Portal 8 identity fees.

## 12. M1.9 (2026-11-17): the Argus look, Burn what's left, the demo

On `feat/argus-migrate-m18`, from `b9313275` (PR #158's head; `git ls-remote` read `refs/pull/158/head` = `b9313275` and `arc-chain` = `3e8d060c` at the start). M's rulings of 2026-11-17: **EE1** the page is an Argus-branded add-on outside the Argus site, linked from it, with Argus's look copied from the live site for now; **EE2** Potato runs the tools and the Safe on launch day, the KAIRO team tries it after him, and a try before launch is on a local fork only; **EE3** the fee wallet stays a run-time choice in the plan file; **EE4** a full hand-off for Potato.

### 12.1 Hashes

- `contracts-migrate/src` sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` at the start and at the end. No Solidity changed.
- `tools/` changed only for Step 3 (the deploy script's 5042 path as a shared helper): `tools/migrate-checks/scripts/deploy-script.ts` (new) and `tools/migrate-checks/scripts/rehearse-live.ts` (uses it). Nothing in `tools/*/src` changed.

### 12.2 Branding (EE1)

- **The live site:** `ARGUS_INTEGRATION.md:5` names `https://arguspad.io`, which answered `307` to `https://argus.world`. Its colours (light `:root` and `.dark`), font (Inter for everything) and spacing (radius `.75rem`, gutter `clamp(1rem, 4vw, 2.5rem)`) were read from its stylesheets. `ark-web/` was cross-checked and is **not** what the live site runs (different tokens and three faces); the live site was followed. Full record: `migrate-web/src/theme/SOURCE.md`.
- **One theme module:** `migrate-web/src/theme/theme.css` holds every colour, font and spacing token; `src/styles.css` only consumes them. Dark follows the system setting with the live `.dark` values.
- **Copied files, no CDN at run time:** the Argus mark `src/theme/brand/argus-mark.svg` from `https://argus.world/icon.svg` (sha256 `96b2f988…79fd`, checked for scripts and links first); Inter `src/theme/fonts/inter-variable.woff2` (345,588 bytes, sha256 `8af7bd5b…abc0`) with `OFL.txt`.
- **Header and footer:** `src/ui/Shell.tsx`: the mark, "Argus", "Migrate", and **Back to Argus** (`VITE_ARGUS_SITE_URL`, default `https://argus.world`, https or loopback only, `src/ui/site.ts`).
- **No logic change in the restyle.** `git diff b9313275..HEAD -- migrate-web/src/lib migrate-web/src/views migrate-web/src/App.tsx migrate-web/src/config.ts migrate-web/src/main.tsx` is 110 added and 6 removed lines in 4 files; `App.tsx` and `config.ts` are unchanged. Every one of those lines is listed in 12.3, except `main.tsx`'s three: the `Shell` import, a comment, and `<App />` wrapped in `<Shell>`.

### 12.3 Burn what's left

`burnAll()` is permissionless once `block.timestamp >= burnAt` in Claiming, and pays nobody. The page's lines, all of them:
- `src/lib/gating.ts:35-54` (new): `burnAllGate({phase, now, burnAt})`: null outside Claiming, `open` at or after `burnAt`, `early` before it; `burnAllEarlySentence(whenUtc, afterClick)`: "Nothing can be burned yet: the claim window is open until …, and claims can still be made. After that, anyone can burn what is left.", plus " Nothing was sent." only after a click.
- `src/views/Holder.tsx`: the import (`:12`); the owner-only warning's wording now names burning (`:156`); `<BurnAll/>` after `WalletPanel` for any connected wallet, in the snapshot or not (`:182-186`); `OWNER_ONLY_ALLOWED = claim, refund, cancelStale, burnAll`, now required in `useSend` besides the caller's `proofFree` flag (`:364-365`, `:385-387`; round 1 L-2, a hardening: before it, the flag alone let a send through an owner-only refusal); the `BurnAll` component (`:441-498`): the early sentence and no button before `burnAt`; after it, a destructive button behind a tick (cleared per wallet and per attempt), which re-reads the head's timestamp, refuses with the sentence if it is still early, and otherwise sends through `useSend`, so it is re-verified and simulated like every send.
- Tests: `src/lib/gating.test.ts` (the gate at, before and after `burnAt`, outside Claiming, and both sentences); e2e `holder.spec.ts` "Claiming, before burnAt …" (the sentence, no button, no "Nothing was sent.") and "Past burnAt: a wallet that isn't in the snapshot burns …" (ticks, sends, and checks both burn-address balances and phase Burned).

### 12.4 The demo (EE2) and why it can't ship

- `npm run demo` in `migrate-web` (`demo/run.ts`): forks Arc at the head less 5 with `arc-anvil --auto-impersonate` behind the tools' read-only relay; deploys four migrations through `DeployArgusMigration.s.sol`'s 5042 path with the pinned Portal and Safe (`deploy-script.ts`, the same helper `rehearse:live` uses); builds them into Open (one deposit), Withdrawn, Claiming and Past burnAt with the e2e suite's own fork kit (`e2e/fork-kit.ts`, moved out of `e2e/fixture.ts`, not copied); and serves one dev server per migration in `--mode demo` with a sticky DEMO banner on every screen and a demo wallet (`src/demo/wallet.ts`) that sends as a picked snapshot holder, the owner Safe or a stranger by impersonation. No key exists. The wallet refuses a non-loopback RPC and any node that doesn't say it is anvil. Ctrl-C stops every process (measured: 0 left). Fork runs write forge's broadcast record to a temporary folder (`FOUNDRY_BROADCAST`), so `contracts-migrate/broadcast/` is never touched. Guide: `migrate-web/DEMO.md`.
- **The production build refuses demo code** (`vite.config.ts` `demoGuard`): any module resolved or loaded from `src/demo/` (real, case-folded paths), in the main build and in Web Worker sub-builds; any chunk or asset built from a demo module; any output carrying the marker `ARGUS-MIGRATE-DEMO-ONLY-a91f3c`; demo files are never inlined as `data:` URLs; and a `--mode demo` build. Proven by `src/demo.prod.test.ts`, 9 tests: the real build contains none of it, and eight probes (an import, a miscased import, the marker, a worker, a CSS `@import`, a `new URL` asset, an inlined small file, `--mode demo`) each fail the build. With the guard removed, the original probes failed as they should; each audit fix's probe failed before its fix.

### 12.5 Page audit rounds (Step 5)

Fresh subagents, given the diff, the touched files and the PRD.

| Round | High | Medium | Lows / Infos | Done |
|---|---|---|---|---|
| 1 | 0 | 1: M-1, `demoGuard` matched `src/demo` case-sensitively; a miscased import got through on macOS | L-1 to L-6 | M-1 fixed with a test that failed before and passes after (`c0b7f05d`). L-1 the early sentence said "Nothing was sent." with no click; L-2 owner-only sends limited to a fixed set; L-3 a destructive button behind a tick; L-4, L-5 the tools' broadcast-record handling; L-6 the demo wallet's failed anvil check stuck. All fixed (`95cc90e3`, `b1ba267b`). |
| 2 | 0 | 2: M-1, demo code in a Web Worker escaped the guard; M-2, a CSS `@import`, CSS `url()` or `new URL` asset escaped it | L-1 to L-5 | M-1, M-2 fixed; three probes failed before and pass after (`8abaf29c`). L-1 to L-3 (the broadcast move-aside's races) closed by replacing it with `FOUNDRY_BROADCAST` (`9ca84cab`); L-4 the tick per wallet and attempt; L-5 the early sentence no longer promised late claims (`5ca897ee`). |
| 3 | 0 | 0 | L-1 to L-3, 3 Infos | Fixed after the last round, **so unreviewed** (`22aebef3`): L-1 a small demo file inlined as a `data:` URL escaped the guard (a test failed before, passes after); L-3 the dark-mode burn button's contrast. L-2, forge's `cache/…/5042/run-latest.json` is still overwritten by fork runs (gitignored, read by nothing): documented in `deploy-script.ts`, not fixed. Infos, logged: `burnAll` on the page isn't in PRD §9.3 and should be recorded as M's ruling; the owner-only mode's burn button has no e2e case; the "mono" font is Inter, as on the live site. |

### 12.6 Tests (Step 4, from clean)

| Check | Result |
|---|---|
| migrate-web unit (`vitest`) | **42 of 42** (8 files), 0 skipped |
| migrate-web `tsc --noEmit` / `npm run build` | clean / OK; `dist/` holds no demo string |
| migrate-web Playwright e2e, run 1 and run 2 at `22aebef3` | **19 of 19** each, 0 skipped |
| e2e run 3 (the deliberate screenshot regeneration) and run 4 on the final code | **19 of 19** each, 0 skipped |
| `npm run demo` on the final code | `DEMO READY` at fork block 31,758,476; Ctrl-C left 0 processes. An earlier run (block 31,755,741) burned as the stranger through the demo wallet; the banner showed on `/team`. |
| migrate-checks `tsc --noEmit` / unit | clean / **172 of 172**, 0 skipped |
| `rehearse:live` on the final code | **REHEARSAL PASSED** at Arc block 31,760,497, exit 0; deploys through `deploy-script.ts`; the Safe executed 7 transactions (nonce 23 to 30) and its configuration was unchanged; 418 included holders have code |

The screenshots the e2e runs rewrite were restored after runs 1, 2 and 4. `docs/migrate/ui/` was regenerated once, deliberately, from run 3 (`8b582698`). New: `16-holder-burn-refused-before-burnAt.png`, `17-holder-past-burnAt-burn-offered.png`, `18-holder-burned-by-page.png`.

### 12.7 The hand-off (Step 6)

`~/Desktop/Agent Mac/outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-17.md`, not committed. Its sections 1 to 12 follow the M1.9 prompt. Two doc-audit rounds were run, each by a fresh subagent given only the document and read access to the repo:
- **Round 1** (about 175 claims checked): 1 High, 6 Medium, 6 Low. **H:** step 7's proposer command lacked `--ack-usdc-left` and would be refused. **M:** M1.9 report citations before this section existed; the forge `cache/…/5042` record and `--resume` (now an instruction in steps 3 and 8); relative `cd` lines that broke in sequence; open-check's `--snapshot` path; two deploy-script line numbers; an incomplete KAIRO-specific list. **L:** citation drift and wording. All fixed.
- **Round 2** (about 210 claims checked): 1 High, 3 Medium, 8 Low. **H:** with the Safe's own 30 USDC present, step 8's approval and `openingBuyQuote` must exclude it (the PRD's "whole balance" would leave a standing 30 USDC allowance; the rehearsal and `check-launch` already do it right). **M:** blocks without their own `cd`; no submodule step before `forge build`; the page build needs `contracts-migrate/out/`. **L:** `--ack-safe-supply-bps`, citations, the carry-over's source, `bundle-sell`'s header usage, two missing test files in the KAIRO list, Route B's `operation 1` marked unverified, and `/team`'s Withdrawn commands omitting `--ack-usdc-left` (`Team.tsx:57`; it fails safe, and is logged as a page Low, not fixed). All fixed in the document. **The round 2 fixes were not re-audited.**
- Found in the sources, not changed: `M1_8_REPORT.md:308` says 417 holders have code where `:116` says 418.

### 12.8 Verdict

**READY TO PUSH.** The contract is unchanged (`d2aa158d…fcbb`). Outside burnAll, the restyle changed no logic; the one other logic line, the `OWNER_ONLY_ALLOWED` hardening, is an audit fix. The production build provably excludes demo code (9 tests). Every suite is green with 0 skipped. The last page audit round (3) found no High or Medium. Not reviewed: the round 3 Low fixes (`22aebef3`), the two demo commits after them (`6154eecf`, `20cac10b`), and the hand-off's round 2 fixes. Still before any deposit: Q1 (the leaked-key modules), Q11, O3, O4 and O12.
