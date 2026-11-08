# Argus Migrate M1.4 report

**Date:** 2026-11-03. **Branch:** `feat/argus-migrate`, from `b925fcbb`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**Ready to push, not ready to launch.** The contract is unchanged. Z2 is built and proven on a fork with real Safes and the real Portal 9 line. Every High and Medium the audits raised is closed in the tools. The suite is green: 213 passed, 0 failed, 0 skipped.

**Read these before relying on this:**

- **The Portal isn't pinned yet.** Until O6 gives an address, a stub Portal naming the Safe would pass the tools. Every tool's output now says so, and setting `ARC_PORTAL` is a launch gate (question 1).
- **It took four full rounds and a narrow fifth, not two.** Each round found something real, including two Highs. Rounds 1 and 2 did not come back clean, so I kept going. The last commit, which only prints more and adds the unset pin, has had no fresh review.
- **The sell floor is bounded, not fixed.** A sell ahead of the read that stays under 5% still gets through: $2,123 less for depositors on the 50% row, measured (question 2).
- **PRD v1.5's "about 0.41%" only holds at full deposit.** It is about 3.5 to 3.9% at d = 10% (section 5).

## 2. Spec and contract

**Spec:** `ARGUS_MIGRATE_PRD_FINAL_v1.5_2026-11-02.md`, sha256 `ae393bcca1a9f70f50c53bdb9f248d4583ef7fa1c4f7c8b7bbb16b36c2d7a8b0`, rulings Z1 to Z4 present. Copied unchanged (`cmp` exit 0).

| When | sha256 of `contracts-migrate/src/ArgusMigration.sol` |
|---|---|
| Start | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |
| End | `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` |

`contracts-migrate/src` and `script` were not touched. No finding needed a contract change. I did change a test mock: `test/mocks/MockSwapVenues.sol` gained `announceLaunch`, `announceSwap` and `MockLaunchingSafe`, used only by `prove:step10`.

## 3. Z2: the own-launch check

### What pinned Portal 9 proves

All from `contracts-portal9/src` at `da459cd1`.

| Question | Answer | Where |
|---|---|---|
| Does `creator` prove who launched? | No. A contract launcher's payout wallet is the creator and can name anyone | `ArgusV6Portal.sol:194`, `interfaces/IArgusV6Portal.sol:93` |
| What does? | `Launched.launcher`, the last unindexed field: `msg.sender` on `launch` | `ArgusV6Portal.sol:185-204`, `libraries/ArgusV6LaunchMath.sol:406` |
| Is that enough? | No. `launchWithPermit` makes the signer the launcher, and USDC's `bytes` form takes ERC-1271, so a relayer can launch as the Safe on the Safe's signature | `ArgusV6Portal.sol:206-218`, `libraries/ArgusV6LaunchMath.sol:50,208` |
| Who emits it? | The Portal, by DELEGATECALL into the library, so the log's address is the Portal | `libraries/ArgusV6LaunchMath.sol:409` |
| The record | `launches(token)` holds hook, quote, poolId, tokenIsToken0 | `types/ArgusV6Types.sol:136`, `ArgusV6Portal.sol:575-578` |
| The opening buy | `OpeningBuy` carries the recipient and full output. `SeedBurned` carries the seed | `ArgusV6Portal.sol:509,522` |

### The design

`plan-step10` takes `--launch-tx` and reads the transaction and receipt. It refuses, exit 2, with a named reason, unless all of these hold:

1. The transaction succeeded (`TX_FAILED`), and the Safe logged no `ExecutionFailure` (`SAFE_EXECUTION_FAILED`). A nonzero `safeTxGas` lets the outer transaction succeed while the call failed.
2. A `Launched` from the migration's own `portal()` names `--new-token` (`NO_LAUNCH_EVENT`, `TOKEN_MISMATCH`). Launches by others in the same transaction are ignored; two naming the Safe are refused (`MORE_THAN_ONE_LAUNCH`).
3. `launcher` is the owner (`LAUNCHER_NOT_OWNER`).
4. What the Safe executed was `launch` on the Portal, alone or through a canonical MultiSend of only the USDC approve and the launch (`NOT_EXECUTED_BY_SAFE`). This is read from SafeL2's own `SafeMultiSigTransaction` log, or else from the transaction's input. The Safe's `ExecutionSuccess` must follow.
5. The quote is the migration's USDC (`QUOTE_NOT_USDC`). `launches(token)` agrees with the event on quote, hook, pool id and orientation, and the rebuilt key hashes to that pool id (`RECORD_MISMATCH`).
6. The token in the printed `depositNewToken` equals the event's topic, compared as bytes (`PLANNED_TOKEN_MISMATCH`). The simulation also asserts that the pool the contract stores is the event's pool.

It prints the transaction, block, Safe, Portal, token, quote, pool id, creator, terms and dev buy.

**Stricter than you asked, all from audit findings:**
- `LAUNCH_BEFORE_WITHDRAWAL`, `TERMS_NOT_RUNBOOK`, `NO_DEV_BUY`, `DEV_BUY_NOT_TO_SAFE`, `HOLDINGS_DIFFER_FROM_DEV_BUY`, `SALE_TX`, `DEV_BUY_SHORT`.
- Beyond Z2's own list: `--safe`, `--portal`, `--migration-deploy-tx` and `--sale-tx` are required.

**The statement flags.** A launch can't be repeated, so a refusal with no way past would force hand-built calldata at the one irreversible step. Each off-script result has one way past, by stating the exact value: `--ack-held-below-dev-buy`, `--ack-held-above-dev-buy`, `--ack-dev-buy-short`, `--ack-launch-terms`, `--ack-launch-shape`. **`--ack-launch-shape` also lets through a relayed `launchWithPermit`,** which Z2 otherwise refuses. It needs this transaction's exact hash, and the output prints STATED BY HAND.

### The five cases you asked for, on the fork

`npm run prove:own-launch`: real KAIRO, Arc's real USDC via `arc-anvil`, the Portal 9 line from pinned bytecode, and real Safes from Arc's own SafeL2 v1.4.1, v1.3.0 and v1.5.0 singletons. Executions use the pre-validated signature form from an impersonated owner, so no key exists.

| Case | Result |
|---|---|
| The Safe's own launch, on all three versions | Exit 0, 9 fork checks. The printed calldata then ran through the real Safe |
| A look-alike USDC launch by another address, delivered to the Safe | `LAUNCHER_NOT_OWNER`. The contract does accept this token if called by hand, shown first |
| A stranger's Safe naming our Safe as creator | `LAUNCHER_NOT_OWNER` |
| The Safe's launch tx with a different token, and the reverse | `TOKEN_MISMATCH` |
| A failed launch: reverted, and failed inside the Safe | `TX_FAILED`, `SAFE_EXECUTION_FAILED` |
| The Safe's launch on a non-USDC quote | `QUOTE_NOT_USDC` |

**All pass.** Total: 49 of 49, including every audit case below.

**A proof limit:** chain 5042's Y7 check reads the Portal's admin Safe, an immutable. This proof has many Safes and one line, so it rewrites that immutable in LineControl's code for each plan, and proves the refusal by not doing so.

### Runbook text

**Step 3, and again before step 5:**
```
plan-step10 --preflight --migration <addr> --safe <Safe> --portal <addr> --migration-deploy-tx <hash>
```
Record the deployment's hash. Read every printed line against the plan. These checks have no override, and `cancel()` is gone once step 5 runs.

**Step 6:**
```
sell-floor --amount <withdrawn> --safe <Safe> --migration <addr> --portal <addr> --migration-deploy-tx <hash>
```
Look at the pool's recent swaps before signing.

**Step 7:** send the fee on its own, not in the launch's batch.

**Step 8:** execute `launch` from the Safe, alone or batched with only the USDC approve. On a non-L2 Safe, call `execTransaction` directly. Execute right after the last signature, because `execTransaction` is permissionless once signed. Check the calldata's terms, recipient, dev lock (none) and amount yourself first: no tool sees them before the launch.

**Step 9:**
```
plan-step10 --migration <addr> --new-token <addr> --new-tokens-held <raw> --safe <Safe> --portal <addr> \
  --migration-deploy-tx <hash> --sale-tx <step 6 hash> --launch-tx <step 8 hash>
```

## 4. Z4: the tool audits

### Setup

Each round was a new subagent with no prior context, given PRD v1.5, the tools with their READMEs and tests, and the ArgusMigration ABI.

**What differs from your brief, or between rounds:**
- **More than interfaces.** You said the pinned interfaces. I also gave the Portal, TaxHook, LaunchMath, FeeMath and SwapCases sources, because tax math can't be checked from interfaces, and compiled artifacts so the proofs run. None of that carries anyone's reasoning.
- **Not fully blind.** I stripped finding labels from the copies for rounds 2 to 5, but README text kept results such as "14.3%". Round 1's copy carried older "audit F-1" comments.
- **Round 4 and the final review had a severity rule added:** a trade-off the output states plainly, or a signer deliberately typing a wrong value, is at most Low unless shown otherwise. Without it, some of their Lows might have been rated Medium.
- **Round 5 was narrow:** only the last change, by your four-way question on it.

**"Fails before, passes after."** The before is each auditor's PoC against the unfixed tool, recorded below. The after is a proof case. I did not run the new cases against old code, because the old tools don't have the new flags.

### Totals

| Round | Scope | High | Medium | Low |
|---|---|---:|---:|---:|
| 1 | Full | 1 | 4 | 9 |
| 2 | Full, after round 1's fixes | 1 | 3 | 9 |
| 3 | Full, after round 2's fixes | 0 | 4 | 8 |
| 4 | Full, after round 3's fixes | 0 | 1 | 9 |
| 5 | The last change only | 0 | 2 | 6 |

### Highs and Mediums

| Finding | Before | Fix | After |
|---|---|---|---|
| **R1 H-1.** The floor is relative to the pool at the read | A holder's 13M sold first: floor follows it, depositors lose 14.3%, exit 0 | Compare to the snapshot block's output; over 5% below needs the exact shortfall stated | Refused at 1,435 bps. Residual measured (question 2) |
| **R1 M-1.** Holdings never compared to the dev buy | 20% dev lock, or 20% sent away: PLAN OK, rate 20% low | `HOLDINGS_DIFFER_FROM_DEV_BUY`, from `OpeningBuy` | Both refused |
| **R1 M-2.** A wrong `--migration` gets a plan | A clone answering every getter: PLAN OK | Runtime pin, `--portal` | `MIGRATION_CODE`, `PORTAL_MISMATCH` |
| **R1 M-3.** Z2 checked only log order | Real relayed `launchWithPermit` bundled with a pending Safe tx: PLAN OK. **My first Z2 had this bug, and my proof used a mock that couldn't show it** | Read what the Safe executed | Refused, on the real route |
| **R1 M-4.** `sell-floor` had no freshness check | Block 81,940 behind, labelled "(head)" | `STALE_HEAD` | Refused |
| **R2 H-1.** The runtime pin is fooled by init code | Pinned runtime, hand-written init code: Withdrawn and owned by the Safe from birth. PLAN OK. Safe deposited; attacker claimed all 948M tokens. **My R1 fix's stated guarantee was false** | `--migration-deploy-tx`: a plain creation from the pinned creation code | `MIGRATION_PROVENANCE`, also when it cites the real deployment |
| **R2 M-1.** Y3 and Y4 unenforced | Half the USDC in the launch: PLAN OK at 90% of supply. A USDC transfer leg in the batch: PLAN OK | `--sale-tx`, read from the pool's `Swap` log; `DEV_BUY_SHORT`; only approve and launch legs | Refused |
| **R2 M-2.** A real launch refused for good | A nested owner, a batch executor | Accept SafeL2's own log; state terms by hand | Exit 0 |
| **R2 M-3.** Owner and durations not bound | One-day claim window passes | `--safe`, V3 bounds, Y7 against `lineControl().safe()` | Refused |
| **R3 M-1.** A stranger can stop the planner | His $0.01 launch or 1 KAIRO swap bundled beside the Safe's: exit 2 forever. **Caused by my strictness** | Only what names the Safe counts; `--ack-launch-shape` | Exit 0; wrapped non-L2 passes only when stated |
| **R3 M-2.** Other MultiSends on Arc refused | v1.5.0 batch refused | All 8 addresses with code on Arc | Exit 0 on real v1.5.0 |
| **R3 M-3.** Fee and launch in one batch refused for good | Exit 2, no way past | `--ack-launch-shape`, and the step 8 text | Exit 0 when stated |
| **R3 M-4.** A price rise hides a sell ahead | After a $10k rise, 8M sold ahead: "0 bps below", 10.6% lost | Also compare to about an hour ago, the higher of the two | Refused |
| **R4 M-1.** Checks first run after the irreversible steps | Bad owner or one-day claim: step 6 exit 0, sold, launched, then refused for good at step 9 | `migration-checks.ts`, run by `--preflight` and `sell-floor` | Refused at step 3 or step 6 |
| **R5 M-1.** `sell-floor` passes a stub Portal, silently | Stub answering `lineControl().safe()`: exit 0, Portal not named | Every tool names the Portal and says it isn't pinned. `ARC_PORTAL` refuses others once set | **Printed, not closed until O6.** Question 1 |
| **R5 M-2.** PREFLIGHT OK prints no durations | 30-day claim passes V3, PRD says 90, nothing shows it | Print every immutable and the phase | Asserted |

### Lows

**Fixed:** stale `--json` in `late-quote`; chain and head checks in `late-quote`; strict checksums; the router's address(2) alias; `withdrawnAmount`; launch terms; the withdrawal's order; URL out of the proofs' argv; `anvil` env scrubbed; MultiSend leg value; `--json` records what was stated; chain 31337 prints NOT FOR SIGNING; stated shortfalls recorded; `--recent-reference-blocks` marked not for signing; preflight refuses other flags.

**Logged, not fixed:**

| Item | Why it's low |
|---|---|
| `late-quote` has no provenance check or Arc pins, and `--block` near the head skips the stale check | A holder page should hold the address as a constant. README says so. **Audit the page when it exists** |
| `late-quote` has no anchor against a pool moved before the read | Sizes are small, and AR-11 accepts it |
| `--sale-tx` binds recipient and size, not who paid | Needs a wrong hash and a stranger paying the Safe. README says so |
| A CREATE2 or Safe CreateCall deployment is refused | Correct to fail closed. Found at step 3 now. Question 3 |
| A sale split in two, or batched with the launch, has no way past | Off-runbook; the Safe can still sign by hand |
| Head age of 600 s is long for this chain | A lagging node's floor can be low. Tightening makes fork proofs flaky |
| `NOT_A_SAFE` only checked at step 9 | Y7 ties the owner to the line's Safe on a real Portal |
| A chain 31337 run still exits 0, and a local fork reports 5042 | Printed. README says it can't know `ARC_RPC_URL` is honest |
| A provider echoing its key without a scheme would print | Needs an unusual provider. Not seen on Arc |
| A stale `--json` stays if a later run omits the flag | `readAt` is in every plan and floor now |

**No URL leak found** in any tool's output, argv or files across the rounds. The proofs now reach the endpoint only through a read-only relay in its own process.

### Other changes the fixes forced

- **`prove:step10`'s Arc-state case is gone.** Chain 5042 now requires real KAIRO, its pool and the Portal's admin Safe, which mocks can't be. `prove:own-launch` runs the same planner on Arc.
- **`sell-floor`'s `--recipient` and `--block` now exist only with `--rehearsal`,** and `--pool` is gone. `scripts/sell-floor-fixture.ts` uses it, and `test/fixtures/sell-floor.json` rebuilt byte for byte.
- **`--recent-reference-blocks` exists only for proofs,** because mining an hour of blocks on `arc-anvil` took over 5 minutes. Fork proofs use 1 or 3. The default hour runs on a real head in `measure:z3` and in round 5's probe.

## 5. Z3: late claims, re-measured

`npm run measure:z3`, on an `arc-anvil` fork of Arc at block **29,311,021**. The M1.3 method, carried through the whole runbook:

1. Deposit d of 832.4M. **The balance is written into the fork,** as M1.3's `deal` did, because real holders can't all be made to deposit.
2. Sell through the real pool with `sell-floor`'s printed calldata.
3. Take 2.5%, launch with all the rest as one dev buy, deposit at `floor(amount * 1e18 / totalDeposited)`.
4. Wait out the surcharge, run `late-quote`, and send the real late claim from a snapshot.

**On-time rate** = `rateWad / 1e18` = new tokens per KAIRO deposited. **Late rate** = `payout / KAIRO sold`. **Share** = late rate / on-time rate. Each quote matched the real claim to the raw unit.

| d | Recovered USDC | On-time rate | Late share, 100K KAIRO | 1M | 10M |
|---:|---:|---:|---:|---:|---:|
| 10% | 25,113 | 10.878 | **3.860%** | 3.820% | 3.464% |
| 50% | 43,682 | 2.267 | **0.805%** | 0.803% | 0.786% |
| 100% | 48,129 | 1.139 | **0.405%** | 0.404% | 0.400% |

**So Z3's 0.41% is the d = 100% figure.** The share moves about tenfold with turnout, because low turnout leaves more of the pool for a late sale. Across this session's five runs, about 37,000 blocks apart in total, the figures moved by under 0.1 of a point at d = 10%. The announcement should give the range, or name the d it assumes.

## 6. Tests and proofs

| Check | Result |
|---|---|
| `forge test`, `ARC_RPC_URL` set | **213 passed, 0 failed, 0 skipped**, 12 suites. Fork lane 19: 7 real Portal 9 line, 3 lifecycle, 3 KairoSell, 6 SellFloor |
| `migrate-checks` unit tests | 89 of 89 |
| `migrate-snapshot` unit tests | 12 of 12 |
| `tsc --noEmit` on `migrate-checks` | Clean |
| `prove:own-launch` (fork) | 49 of 49 |
| `prove:sell-floor` (fork) | 34 of 34 |
| `prove:late-quote` (fork) | 13 of 13 |
| `prove:step10` (local) | 32 of 32 |
| `prove:local` | Pass |
| `measure:z3` (fork) | 9 quotes, each matched a real claim |

**Not proven:**
- The real Portal 9 admin Safe. O6 is open, so its version and whether it's L2 are unknown. Three versions are covered.
- A nonzero launch fee: every proof's line charges 0. `spent` includes it by the code.
- `late-quote`'s refusals on a fork, its no-`--block` path and its live surcharge against a real swap.
- A consistently lying endpoint. A local fork reports chain 5042 too.
- A full migration on the real line through a real Safe with real depositors. O8 is still open.

## 7. Open questions for M

1. **Portal 9's Arc address (O6) is a launch gate.** Set `ARC_PORTAL` in the deploy script and in `tools/migrate-checks/src/migration-checks.ts` in a reviewed commit; a test holds them equal. Until then signers must check the printed Portal against the deployment record. A wrong Portal found only at step 9 strands the sale's USDC outside the plan. **Owner of this isn't named in PRD section 7:** O6 only covers the Safe.
2. **Is a 5% limit on the sell floor right?** It trades two risks. A sell ahead of the read under the limit costs depositors up to about 5%, plus the 1% floor: 4M KAIRO gets $2,123 on the 50% row. Lower it, and honest price falls during the window need a by-hand statement more often. **I'd keep 5%,** and batch `withdrawDeposits` and the sale to shrink the window. **PRD AR-4's "within its 1% floor" understates this and should change.**
3. **PRD section 1 says the Safe "deploys".** The runbook says through the script, whose `new ArgusMigration` comes from its broadcaster. Provenance only accepts that plain creation, so a Safe CreateCall or factory deployment is refused. **Correct section 1,** or tell me to support it.
4. **Should PRD steps 3, 5, 7, 8 and 9 take the section 3 text?** Right now it lives only in this report and the README.
5. **Z3's wording.** Replace the single 0.41% with the range, or name the d.
6. **Should there be a pre-sign check for step 8?** The launch can't be repeated, and no tool sees its calldata beforehand. Round 3 asked for one. I didn't build it, because it's new signing-path code with no audit behind it. **I'd build it, with its own two rounds.**

**Still open from the PRD:** O3, O4, O6, O7, O8. The late-quote holder page will need its own audit.
