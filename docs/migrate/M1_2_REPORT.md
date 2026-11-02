# Argus Migrate M1.2 report

**Date:** 2026-11-02. **Branch:** `feat/argus-migrate`, from `f553b311`. Nothing was deployed, broadcast or pushed. No key was used. Mainnet was only read, through `ARC_RPC_URL`.

## 1. Status

**Ready to push, with one runbook gap M should close before launch day.**

- **Contract:** unchanged, same sha256 at the start and end of this session.
- **Tests:** 163 passed, 0 failed, 0 skipped, including 12 fork tests.
- **F-1:** closed by process, as W2 ruled. The planner passes 25 proof cases. It narrows the problem but doesn't remove it (section 4).
- **Holders:** all 36 classified, zero ambiguous, and the "NOT YET COMPLETE" note is gone.

**The gap:** runbook step 9 has the operator EOA buy the remainder, and no step moves those tokens to the Safe. Followed literally, step 10's rate comes out too low, permanently. The first tool audit found this. The planner now refuses tokens left on the operator, but the PRD needs the step (section 10, question 1).

**Your prompt ended mid-sentence** at "Unidentified holders (O5) and O1". I read it as "do not block the verdict", which matches W8 for O1 and your three listed conditions. Tell me if it said something else.

## 2. Spec verification

| File | sha256 | Rulings | `cmp` with `outputs/` |
|---|---|---|---|
| `ARGUS_MIGRATE_PRD_FINAL_v1.1_2026-11-02.md` | `d64583d4360860ca4fe105c5ad07972bfb074286baccce80b0f4a808cf5bc74b` | V1 to V7 present | exit 0 |
| `ARGUS_MIGRATE_PRD_FINAL_v1.2_2026-11-02.md` | `300ce942a66aad89147b1b090343a48a44cdca4833e062fce1a661be9ef2f2ad` | W1 to W9 present | exit 0 |

The v1.1 committed in M1.1 was confirmed byte-identical to v1.0 before it was replaced.

## 3. Rulings audit

| Ruling | Satisfied? | Proof |
|---|---|---|
| V1 | Superseded by W1 | |
| V2 | Yes, no code change | Disclosed as AR-8 in the PRD. The planner keeps the reserve visible |
| V3 | Yes | `contracts-migrate/script/DeployArgusMigration.s.sol:23` and `:53`; `test/DeployScript.t.sol:47` |
| V4 | Yes, accepted risk | AR-9. No code |
| V5 | Yes | `test/fork/ArgusMigration.fork.t.sol:204` |
| V6 | Yes | `src/ArgusMigration.sol:257`; `test/ArgusMigration.unit.t.sol:731` |
| V7 | Yes | `tools/migrate-checks/src/g2-pool-check.ts:121`; recorded in `M1_1_REPORT.md` section 3 |
| W1 | Yes | `src/ArgusMigration.sol:42`; `test/ArgusMigration.unit.t.sol:570`, `:579`, `:608` |
| W2 | Yes, as of this session | `tools/migrate-checks/src/plan-step10.ts`, `scripts/prove-step10.ts` |
| W3 | Yes, as of this session | `tools/migrate-checks/src/sell-floor.ts`, `test/fork/SellFloor.fork.t.sol` |
| W4 | Partly checked | Recovered, fee, net and above-cap columns match `g2-recovery` at the pin, re-run this session with identical numbers. The rate column follows from the buy-in share over 1B supply. **The buy-in columns use the Portal 9 curve, which nothing in this repo recomputes.** The PRD's 832,412,141 is now 832,244,334 (section 6) |
| W5 | Yes | KAIRO: fork test above. Portal 9: `contracts-portal9/src/ArgusV6Portal.sol:601` on `portal9/audit-prep` sends the seed buy to dEaD |
| W6 | Yes, as of this session | Section 6 |
| W7 | Yes, process only | PRD runbook step 3. No tool does it. Commands in section 10, question 7 |
| W8 | Yes | `M1_1_REPORT.md` section 5. O1 stays open |
| W9 | Yes | No announcement exists in this repo, and the false wording appears only in reports describing it |

**Gaps fixed (tooling and docs):**
- `g2-recovery.ts` still described the TWAP floor W3 removed, and cited a section 4.3 that doesn't exist.
- `tools/migrate-checks` had no unit tests. It now has 15.

**Gaps needing a contract change:** none. The header at `src/ArgusMigration.sol:15` still cites PRD v1.0. It's only a comment, so I left it, because any `src` change reopens the audit gate.

**Gaps in the PRD itself,** which I may not edit (section 10):
- R-5 in section 2.3 still says 50%. W1 supersedes it, and the contract has 20%.
- Runbook step 10 says `lateReserve()` "equals the planned reserve". At KAIRO's size it never does exactly: rounding the rate down adds to the reserve, up to `ceil(totalDeposited / 1e18)`, or 832,244,335 base units (under 1e-9 of a token at 18 decimals). Your prompt's `lateReserve() == amount - outstanding` is the exact form, and the planner asserts that and prints the rounding.
- Step 9's missing transfer, above.

## 4. Step-10 planner (`plan-step10`)

**Simulation: an anvil fork, not `eth_call` with state overrides.** The plan is two dependent calls and then reads. Overrides would need the token's allowance slot and a batching contract, and would prove less. The fork runs the same calls the Safe will send, from the owner, at the block just read. It forks through a local relay that only passes reads, so the RPC URL stays off anvil's argv and out of Foundry's cache.

**Beyond what you specified:** `--operator` (required), `--ack-total-reserve-bps`, `--ack-safe-supply-bps` and `--accept-existing-balance`. Each one comes from an audit finding or from a griefing path shown below. There is still no rate option.

**A correct plan,** at a real-sized `totalDeposited` of 832,412,140.94, holding 1B, reserve 5%:

| Value | Result |
|---|---|
| `rateWad` | 1141261585790256785 |
| `outstanding` | 949999999999999999889462860, equal to `floor(totalDeposited * rateWad / 1e18)` |
| `lateReserve()` | 50000000000000000110537140, equal to `amount - outstanding` |
| Rounding added to the reserve | 110,537,140 base units |
| Fork checks | 9 of 9 |

The printed calldata, then sent from the owner on the local anvil, gave those same values.

**`npm run prove:step10`: 25 of 25.** The 25th repeats the happy path with the base anvil forked from Arc (chain 5042).

| Case | Result |
|---|---|
| Correct plan | Exit 0, and the chain it read did not move |
| Reserve one base unit above 20% | Refused, exit 2 |
| Reserve at exactly 20% | Refused, because rounding would trip the contract's bound. The contract reverts on those numbers too |
| `topUpLater` carrying a 55% reserve | Refused until stated, then 12 of 12 checks including the `topUp` |
| **Mistyped rate:** F-1 by hand | A rate 3x too low with an amount worked out from it **passes the contract**, which is why this tool exists |
| Mistyped rate: `--rate`, `--rate-wad`, `--rateWad`, `--rate_wad`, `--amount` | All refused as unknown options, exit 1 |
| Mistyped rate: holdings worked out from that rate | Refused: not what the Safe holds |
| Mistyped rate: the same rate via `topUpLater` | Refused unless the share is worked out by hand. Then it passes and prints that depositors get about 32% |
| Tokens left on the operator | Refused |
| `--operator` typed wrong, 2/3 of the tokens elsewhere | Refused on the 70% supply floor |
| 1 base unit on the operator, or donated to the contract | Can't block a plan or silently change the reserve |
| Fee-on-transfer new token | Simulation fails, exit 3 |
| Bound of 5000 patched in, wrong phase, no deposits, `5e25`, no RPC, dead endpoint | All refused. No URL printed |

**So can the tool produce the mistyped rate? Not from a typo in one field. It can if someone states the wrong plan twice.** Your brief asked me to show it can't, and that is only true in this narrower form. `amount` is holdings minus `topUpLater`, as W2 specifies, so a large `topUpLater` lowers the rate by any factor. The acknowledgement makes that a deliberate act and not a typo.

**Wrong rates that can still pass, all in the README:**

| Route | How far | Guard |
|---|---|---|
| `--reserve-in-deposit` | Up to 1.25x low | By design (W1) |
| `--top-up-later` | Any factor low | Share worked out by hand above 20% |
| Tokens outside the Safe, `--operator` wrong | About 26% low at the 70% floor, about 41% with a reserve just under 20% on top | Blocks below 70%. The "READ THESE" line prints the share |
| Tokens in the Safe not meant for depositors | Too high | None: only the signers know |

**Not proven:** the planner has only run against mock new tokens. I read `ArgusV6Token._update` on `portal9/audit-prep`, and its comments say there is no transfer tax (`ArgusV6Token.sol:45`), so a plain transfer should simulate. That won't be shown until a real launch exists.

## 5. Step-6 sell floor (`sell-floor`)

At block 29,194,401, spot 0.000579263 USDC per KAIRO. **Each swap sent the tool's printed calldata unchanged, through the real router into the real pool**, from the Safe's address. KAIRO, router and pool are real. USDC moves through the repo's measured shim, because Arc's precompile can't run under forge.

| Sold (KAIRO) | Exact output (USDC) | `minOut` | Average price | Below spot | Printed swap | `minOut` + 2% |
|---|---:|---:|---:|---:|---|---|
| 83,241,214.1 | 25,304.101549 | 25,051.060533 | 0.000303985 | 47.52% | Paid exactly the output | Reverted, "Too little received" |
| 416,206,070.5 | 43,935.615221 | 43,496.259068 | 0.000105562 | 81.78% | Paid exactly the output | Reverted |
| 832,412,141 | 48,389.267188 | 47,905.374516 | 0.0000581314 | 89.96% | Paid exactly the output | Reverted |

Every run sold the full amount and left no allowance.

**Recommended path: `SwapRouter02.exactInputSingle` at `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77`, not `pool.swap`.** The tool checks that the router's factory is the pool's and that `getPool` returns this pool. `pool.swap` has no minimum-out and collects payment through a callback, and a fork test shows it reverts from an account with no callback. The Safe signs an exact `approve`, then the swap.

**`sqrtPriceLimitX96 = 0`, meaning no limit.** `amountOutMinimum` is the protection. A real limit adds a quiet failure: a fork test with a limit 5% up in sqrt price sold 4.7M of 832.4M KAIRO, returned 2,564 USDC and left 827.7M unsold without reverting, because that test's minimum was low. In step 6, a limit could likewise leave KAIRO in the Safe and force a second sale.

**This router has no deadline field.** A signed, unexecuted transaction keeps its floor indefinitely. Don't leave one sitting, because the floor is only right at the block it was read.

`scripts/prove-sell-floor.ts`, 14 of 14, covers the refusals: a wrong amount against `--safe`, a wrong pool, a router or zero recipient, and a stale block flagged.

## 6. Holder classification (W6)

**Population:** 401 contract holders at block 29,194,401, including the launcher. Probes were controlled: the KAIRO pool, second pool, locker and SwapRouter02 all read correctly through the same code before any holder.

| Kind | Holders | KAIRO | Class |
|---|---:|---:|---|
| EIP-7702 wallets (14 hold LP NFTs in their own name) | 363 | 167,449,058.72 | Include |
| ERC-4337 accounts | 8 | 895,804.95 | Include |
| Safe | 1 | 165.25 | Include |
| Other contracts, identified (21 below, plus the launcher) | 22 | 13,916,479.80 | Include |
| Proven pools | 7 | 167,806.89 | **Exclude** |
| Ambiguous | **0** | | |

**How to read "proven":** none of these contracts has verified source I could read, and `arc-scan.org` was down (Cloudflare 1033). Identities come from selectors in bytecode, names from a public signature database (349 of 499 resolved), live calls, and summed KAIRO flows from 36,317 Transfer logs. A selector scan also finds what a contract *calls*, so a pool-shaped selector was never taken as proof without a live answer. Evidence for each row is in `tools/migrate-checks/holder-review.kairo.csv`.

**Creators:** this endpoint has no traces. `internal` below means the creation happened inside a call, so the block is known and the creator isn't. Candidate transactions are in the classifier's output.

| Address | KAIRO | Code bytes | Creation | Other holdings | Identity | Class |
|---|---:|---:|---|---|---|---|
| `0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7` | 165,964.46 | 12,235 | `0xf1fa63ea…` by `0xdaf97c…`, block 21005903 | - | prediction-market AMM | **EXCLUDE** |
| `0x22dd64c418410f726CCBd9fb63C29f6D412F67Ea` | 751.48 | 45 | internal, block 23842033 | - | fixed-product market maker | **EXCLUDE** |
| `0x152db6379e2ee6041c4d5b5162a200c2067C0d7C` | 601.96 | 45 | internal, block 24435345 | - | fixed-product market maker | **EXCLUDE** |
| `0x7bA4D11C87885Df6958f423FE5dA35031123Bb74` | 272.45 | 45 | internal, block 21337960 | - | fixed-product market maker | **EXCLUDE** |
| `0x2a1402ECD940a3bAF498f8ba29B58345f0A53681` | 203.04 | 45 | internal, block 23593818 | - | fixed-product market maker | **EXCLUDE** |
| `0x238a358808379702088667322f80aC48bAd5e6c4` | 13.49 | 9,260 | internal, block 21197514 | 594 USDC | singleton DEX vault | **EXCLUDE** |
| `0x3f0fa3bA79e1E58D831cD2d8D0FADeca7cC9aaC1` | 0.02 | 45 | internal, block 21007477 | - | fixed-product market maker | **EXCLUDE** |
| `0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c` | 13,265,084.33 | 1,978 | internal, block 20245065 | 1,438 USDC | owner-run trading contract | include |
| `0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E` | 625,217.08 | 15,007 | `0x817cc441…` by `0xdaf97c…`, block 19591102 | 620 USDC | conditional tokens (ERC-1155 collateral escrow) | include |
| `0x1C58119e70db8aD43208CD4672c88CeAD64E2701` | 418,356.85 | 93 | internal, block 23056481 | - | 4337 smart account | include |
| `0x7C238030638505C3fc885F80618c78b0950d41c4` | 304,027.42 | 93 | internal, block 25003110 | - | 4337 smart account | include |
| `0xf35900DE298bDf7EB2b45F3a342B6246570f039b` | 68,854.66 | 93 | internal, block 26696684 | - | 4337 smart account | include |
| `0xd22F6a50D63B450Fca8CC58ECa8cC1D3eB26cD23` | 50,045.96 | 93 | internal, block 24345697 | - | 4337 smart account | include |
| `0xFF223b6e320f38652dAA30ee23115F73EB6b7f80` | 19,011.33 | 93 | internal, block 27822195 | - | 4337 smart account | include |
| `0xBAa9D95c73E4a68a5bBAF68F6900a1fcCaaBddE2` | 18,629.85 | 93 | internal, block 23831447 | - | 4337 smart account | include |
| `0x6F937A71E116B108545Bb5e9e9B306E539468727` | 11,660.92 | 93 | internal, block 27786857 | - | 4337 smart account | include |
| `0x13041baE3da3616E432314D3e0F562b87aF66E55` | 8,078.53 | 6,164 | `0x8fef06d4…` by `0x359d5f…`, block 22254988 | - | reward distributor | include |
| `0xfF456Ec7BDb8670d3cfe07A58d57CaeAE8CC4265` | 6,644.70 | 442 | internal, block 18825909 | 1,225 USDC | operator wallet behind a beacon | include |
| `0x101C8B3C4Bb5F0ddD568272CC4cF32C4500D633e` | 5,217.95 | 93 | internal, block 25274547 | - | 4337 smart account | include |
| `0x70a058915cbb8BC9c1bC074e03812e75c00dA2F0` | 5,134.42 | 1,167 | internal, block 18826486 | 73,923 USDC | market-maker wallet | include |
| `0x07964f135f276412b3182a3B2407b8dd45000000` | 3,944.36 | 20,178 | `0xf6fa14fa…` by `0x7f21c9…`, block 21099716 | 814 USDC | DEX aggregator router | include |
| `0x20F6ee51340aDEed01A59B0e65cB3703f3dc860c` | 1,696.16 | 8,679 | `0x3724fd34…` by `0x9f2efc…`, block 2877337 | 1,195 USDC | signature-gated swap router | include |
| `0xc0283C495B70401f94B05bA278842EfF09B8D72d` | 656.71 | 1,167 | internal, block 18826305 | 3,178 USDC | market-maker wallet | include |
| `0x57a9EaEad7C87A22360A23321667ddfF64E04E7a` | 7.60 | 6,374 | `0xdc4cb527…` by `0x6219d8…`, block 21012903 | 29 USDC | router wrapper | include |
| `0x4df41c95A089dc71C8eBE3330244Eb544b7936D7` | 6.37 | 12,536 | `0x36077eb3…` by `0xe71a69…`, block 22686388 | - | trading bot | include |
| `0x72f1e4B3e9344A90D941975a0DDd2c595f462248` | 5.62 | 45 | internal, block 22509563 | 27 LP NFTs | one owner's LP vault | include |
| `0x7cD0372FFE453D89D23BCF1bEbBEA74a4230CB87` | 2.55 | 5,174 | internal, block 21153750 | - | aggregator fee collector | include |
| `0x4F9fE131AB6d029441A0f38d7b80ce34ec8D2c9C` | 1.00 | 4,212 | `0x50abf596…` by `0xdaf97c…`, block 21005907 | - | market resolution adapter | include |
| `0x4aC58C108f5d932455bE6C4C35a9b8eEd4572F2a` | 0.35 | 7,614 | `0x7168f674…` by `0xbcb909…`, block 21125939 | - | filler contract | include |
| `0xEE9F0dBb0b91358a967442CfD2c6202232C3c1Eb` | 0.00 | 6,374 | `0x615b77ce…` by `0x6219d8…`, block 21012917 | - | router wrapper | include |
| `0x864476DF14C0A7B469BE2a8F1E67A21311E8562C` | 0.00 | 8,419 | `0xe788bd2d…` by `0xdaf97c…`, block 21005898 | - | prediction-market factory | include |
| `0x2f6530360D5B8bD30a93E537c8D2F5152fFAff45` | 0.00 | 45 | internal, block 22733442 | 12 LP NFTs | one owner's LP vault | include |
| `0x4AFcB40d082A1BFd861De6553BAC16bb152E326A` | 0.00 | 24,519 | `0x53c5ff05…` by `0x14cd16…`, block 22233253 | - | multi-venue swap executor | include |
| `0x7906320f8247E36dD9b7B005C8DC740ED4EcC29D` | 0.00 | 20,486 | `0xc342cf16…` by `0x6219d8…`, block 21056976 | - | route-processing router | include |
| `0x8F10B468b06c6FD214B65F87778827F7D113f996` | 0.00 | 13,529 | internal, block 20765303 | - | bridge or router executor | include |
| `0x8fF92C5e25C1a6DA3EeE96D103F5e82654420607` | 0.00 | 4,824 | internal, block 27929615 | - | taker contract | include |

These are the 36 from W6. The locker `0xE20E…D920` holds 0 KAIRO and was already excluded. The second auditor checked 7 rows live and re-read 27 of the 28 reviewed balances at the pin, and they matched.

**Changed from M1.1: the launcher `0xCAD7…8C8B` is back in.** It isn't a pool or locker: it holds 0 LP NFTs against the real locker's 3,082, and its `locker()` returns that other contract. W6 excludes only pools and lockers. It holds 3.3e-10 KAIRO.

**New snapshot at the pin. Self-check PASS.**

| Measure | M1.1 | M1.2 |
|---|---:|---:|
| Holders | 1,358 | **1,352** |
| Included total | 832,412,140.94 | **832,244,334.05** |
| Addresses excluded with a balance | 6 | 12 |
| Measurement root, not for publication | `0xe362b204…` | `0x18b79feb…` |

`exclusions.kairo.txt` now states the W6 rule, and "NOT YET COMPLETE" is removed. **That file is measured at this block, so re-run the classifier at the real snapshot block before publishing a root.**

## 7. Gas

`make gas`. **Deployment 2,254,252 gas, 10,943 bytes.** M1's table predates M1.1's constant change. Views are omitted.

| Function | Min | Avg | Median | Max | Calls |
|---|---:|---:|---:|---:|---:|
| `openDeposits` | 25,129 | 138,785 | 138,934 | 138,934 | 3,099 |
| `deposit` | 30,839 | 101,131 | 112,660 | 180,749 | 5,619 |
| `withdrawDeposits` | 24,024 | 90,953 | 88,762 | 96,458 | 2,318 |
| `cancel` | 23,520 | 30,544 | 30,297 | 47,234 | 263 |
| `cancelStale` | 23,673 | 26,672 | 25,734 | 30,140 | 5 |
| `refund` | 28,923 | 65,270 | 70,377 | 109,377 | 761 |
| `depositNewToken` | 24,454 | 142,914 | 194,230 | 214,032 | 4,552 |
| `topUp` | 29,117 | 68,205 | 68,312 | 68,330 | 700 |
| `claim` | 28,857 | 111,144 | 104,221 | 162,672 | 4,033 |
| `lateDepositAndClaim` | 30,327 | 119,744 | 100,706 | 246,695 | 2,025 |
| `burnAll` | 28,900 | 80,034 | 73,635 | 107,140 | 2,018 |
| `rescue` | 24,538 | 42,773 | 38,643 | 62,425 | 10 |
| `transferOwnership` | 47,809 | 47,809 | 47,809 | 47,809 | 1 |
| `acceptOwnership` | 23,510 | 25,910 | 25,910 | 28,311 | 2 |

## 8. Audit of the new tools, and tests

**Audit.** Your prompt didn't ask for one, but the standing rule covers anything handed to an external party, and a Safe signs what these tools print. Two rounds by different auditors, then a narrow fix check by the second.

| Round | High | Medium | Low | Main findings |
|---|---:|---:|---:|---|
| 1 | 1 | 3 | 5 | **H-1:** step 9's tokens on the operator gave exit 0 with a rate 3x low. **M:** bound trusted from the contract; `--pool` not tied to the router's pool; amount unchecked. All fixed |
| 2 | 0 | 1 | 13 | **M-1:** `--operator` is typed, so a typo reopened H-1. Fixed with the 70% floor, confirmed by reproduction. Part B found no included contract that is a pool or locker. Its launcher finding is fixed here |
| Fix check | 0 | 0 | 3 | Stale `--json=` form, the larger 41% residual, a duplicate-key relay trick. All fixed. These last three fixes weren't re-audited |

**Open Lows, logged:**
- The planner reads one getter for the bound, not the bytecode. A contract patched elsewhere passes. W7 covers this.
- Doctored local state can report chain 5042.
- Both proof scripts, not the tools, put the URL in argv while running.
- Foundry's cache was grepped for the RPC URL and hostname: 0 files.

**Tests.** `forge test` with `ARC_RPC_URL` set: **163 passed, 0 failed, 0 skipped.**

| Kind | Tests | Depth |
|---|---:|---|
| Unit | 109 | |
| Fuzz | 13 | 1,024 runs each |
| Invariant | 21 | 7 invariants x 3 token configurations, 256 runs x depth 200 |
| Merkle parity | 7 | |
| Deploy script | 1 | |
| Fork | **12** | 6 new sell-floor, 3 G2, 3 lifecycle. Real KAIRO, 0 skipped |

| Other | Result |
|---|---|
| `migrate-checks` unit tests | 15 of 15 |
| `migrate-snapshot` unit tests | 12 of 12 |
| `tsc --noEmit` | Clean on both |
| `migrate-snapshot` local proof | Pass |
| `migrate-checks` local proof | Pass, but **failed once in 5 runs**: "expected 100 intervals of 2 seconds", under heavy load. It reads anvil's wall clock. Code I didn't change |
| `prove:step10` / `prove:sell-floor` | 25 of 25 / 14 of 14 |

## 9. Contract source

| When | sha256 of `contracts-migrate/src/ArgusMigration.sol` |
|---|---|
| Session start | `d6527548f2d7f28c01c9d00a918959793464734f1579ad369c8a72f2e94015a4` |
| Session end | `d6527548f2d7f28c01c9d00a918959793464734f1579ad369c8a72f2e94015a4` |

Equal, and `git log` shows no change to it since the M1.1 round-2 fixes.

## 10. Open questions for M

1. **Add the missing step to the runbook.** After step 9: "the operator sends everything it bought to the Safe." Without it, step 10 refuses. I'd also have step 10 say to pass the real operator address.
2. **Is the 70% supply floor right?** I chose it from PRD section 4: 76.4% at the cap, with step 8 targeting the cap less 3%. It's a constant in `step10-plan.ts`. Tell me if a real launch could legitimately sit lower.
3. **Correct R-5's 50% and step 10's "equals the planned reserve"** (section 3) in the next PRD revision.
4. **`0x00000000Cf1c…031c` holds 13.27M KAIRO, and included is probably not the same as able to deposit.** It's an owner-run trading contract that bought from the pool. I resolved no function on it that could call `deposit`, though one selector (`e1317a3e`) is unresolved. The owner can take the tokens out but can't use the snapshot proof from another address. It's 1.6% of depositable supply. Should the announcement say that contract holders need to be able to call `deposit`?
5. **Judgment call on the conditional tokens contract `0x34Ba…474E`, 625,217 KAIRO.** It holds collateral backing outcome tokens in a KAIRO-denominated prediction market. I included it: it isn't a pool or an LP locker, and W6 says inclusion costs nothing. You could read "locker" more widely, and it's a one-line change. **Those markets also lose their collateral's value when KAIRO's liquidity leaves,** and nothing in the announcement covers them.
6. **O1 still needs deciding before launch day** (W8). O2, O3 and O4 are unchanged.
7. **W7 is a manual step.** Potato, on any machine with Foundry, before `openDeposits`:
   ```
   for f in "oldToken()(address)" "owner()(address)" "depositDuration()(uint64)" "claimDuration()(uint64)" "latePenaltyBps()(uint16)" "cancelGrace()(uint64)" "MAX_INITIAL_SURPLUS_BPS()(uint256)"; do echo "$f: $(cast call <MIGRATION> "$f" --rpc-url "$ARC_RPC_URL")"; done
   ```
   That reads getters only. Comparing the deployed bytecode to the build closes the planner's getter Low as well.
