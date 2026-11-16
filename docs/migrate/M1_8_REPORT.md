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

**NOT READY.** Four of the five criteria hold:
- **The contract is unchanged:** sha256 `d2aa158d…fcbb` at the start and the end, and no diff against origin/arc-chain.
- **The rehearsal ran end to end** at block 31,612,399, with every pass line and every refusal as expected, and nothing stated by hand.
- **Every suite is green with 0 skipped:** forge 218/0/0 with the fork lane; unit 172 + 28 + 29; e2e 17/17; every proof.

**What blocks it: the final audit round in each scope found a Medium.**
- **Page round 4, M-1:** the owner-only state wasn't loaded.
- **Tools round 4, M-1:** the LP pool could be made a leaf.
- Both are fixed with tests that failed before and pass after. Under the stop rule there was no round 5, so the fixes are unreviewed.
- `7f7df218`, the snapshot's receipt retries, also came after the last round.

**Before launch, apart from the audit:** the two leaked-key modules on the owner Safe (Q1 for M) should be decided before any deposit, whatever the audit outcome.
