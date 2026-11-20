# Argus Migrate M1.11: HH1, the configurable fee

Branch `feat/argus-migrate-m18`, from `86d8a10c` (pushed; PR #158 into `arc-chain`). Spec: `docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v2.1_2026-11-19.md` (PRD v2.1), which began as a byte-for-byte copy of v2.0 (`cmp`).

`contracts-migrate/src` sha256 `d2aa158d6c7da35866b72187517a701406c856e6221bcf7b875c75110947fcbb` at the start and the end (`find contracts-migrate/src -type f | sort | xargs cat | shasum -a 256`); `contracts-migrate/script` sha256 `4d46d6ca52f0d71f32d5c0c70aa5a8f5e53a975e081394521f94e2d0e069328f` at the start and the end (same method). Neither directory has a change in `git diff 86d8a10c`. Nothing was deployed or broadcast to a real chain, no key was used, nothing was pushed. Mainnet was read only through `ARC_RPC_URL`, behind the tools' loopback relay; the URL is in no file.

## 1. HH1 (M, 2026-11-19)

The migration fee is configurable per migration. The contract has no fee and does not change; the fee is the Safe's own USDC transfer at runbook step 7. Each plan file carries a required `feeBps`, an integer from 0 to 500 (5%, the cap), with no default; a missing or out-of-range value is refused. 0 waives it: no step 7, no fee wallet, no fee transfer, and all of the sale's proceeds go into the launch. The Safe's signers (Potato and the Argus team) decide `feeBps` before `openDeposits`; it is printed for every signer at step 3, announced, shown on the page, and locked from then on. KAIRO's fee is undecided: PRD v2.1 open item O17, the Argus team's, due before deposits open.

## 2. Every place the fee was fixed (Step 2)

Found with `git grep -n -E "FEE_BPS|250n|\b250\b|2\.5 ?%|feeBps"` and `git grep -i fee` over `tools/`, `migrate-web/` and `contracts-migrate/test`, then each hit read. At `86d8a10c`:

| Place | What |
|---|---|
| `tools/migrate-checks/src/check-launch-lib.ts:290` | `FEE_BPS = 250n`, used at `:350` and in `feeFor` `:405`; messages at `:185`, `:353`, `:432`, `:465` |
| `src/own-launch.ts:386` | `FEE_BPS = 250n` in `checkDevBuySpend` (`:390`, `:392`) |
| `src/g2-recovery.ts:23` | `FEE_BPS = 250n`; header "2.5% fee" `:100` |
| `src/bundle-sell.ts:137` | inline `250n` in the dev-buy projection; "after the 2.5%" `:139`, `:220` |
| `src/check-launch.ts:130`, `:235`, `:236`, `:309` | "floor(proceeds * 250 / 10000)" and "2.5%" printed |
| `src/build-launch.ts:160`, `:210` | `feeFor`; "the 2.5% left in" |
| `src/plan-step10.ts:200`, `:328`, `:343` | `checkDevBuySpend`; "After the 2.5% fee"; the supply share measured at 2.5% |
| `src/open-check.ts`, `src/sell-floor.ts` | no fee; signing tools that now print it |
| `scripts/rehearse-live.ts:20`, `:307`, `:338`, `:466`, `:477`, `:611` | `250n` twice, the table header, step 7 always run |
| `scripts/measure-z3.ts:4`, `:122` | `250n` |
| proofs: `prove-fee.ts:2,184`, `prove-check-launch.ts:3,116`, `prove-build-launch.ts:88`, `prove-own-launch.ts:622`, `prove-audit-fixes.ts:60,151,208`; `arc-rig.ts:123` (plan `{allowedModules}` only) | `250n` |
| unit tests: `check-launch-lib.test.ts:57,276,313`, `own-launch.test.ts:259` | 2.5% assumed |
| `tools/migrate-checks/README.md:74,117,141,142,158` | "2.5%", `floor(proceeds * 250 / 10000)` |
| `migrate-web/e2e/fork-kit.ts:169,177` | `250n` |
| `migrate-web/src/views/Holder.tsx:328`, `src/lib/wording.ts:28,30`, `src/views/Team.tsx:54,66-69` | "2.5%"; step 7 always listed |
| `migrate-web/DEMO.md:16`, `migrate-web/README.md:82` | "2.5% fee" |
| PRD v2.0 §1, §4, §5 steps 4, 7, 8, Y2, BB2, R9-29 | a fixed 2.5% |
| `contracts-migrate/test/fork/Portal9Migration.fork.t.sol:41,109,124` | `FEE_BPS = 250` in a forge fork test of steps 6 and 7 |

`tools/migrate-snapshot`: 0 hits for the migration fee (every "fee" there is a pool fee). The `2_500` hits in the forge tests and the page are `latePenaltyBps`, not the fee.

**Left as it is, by choice:** the forge fork test `Portal9Migration.fork.t.sol` keeps `FEE_BPS = 250` as a test-only example of steps 6 and 7 against the contract, which has no fee; changing it proves nothing about HH1. Its comment at `:109` still says "2.5%".

**The grep at the end** (`git grep -n -E "250n|\b250\b|2\.5 ?%|FEE_BPS = " -- tools/migrate-checks/src migrate-web/src`, excluding tests): 7 hits, every one an example or a record: `MAX_FEE_BPS` itself and three example strings in `src/fee.ts` (`:16`, `:45`, `:55`, `:66`: "like 250 for 2.5%"), v1.0's historical 2.5% column in `g2-recovery.ts:28`, `:105`, and the supply share the rehearsal measured with a 2.5% fee in `plan-step10.ts:361`. No tool or page keeps a fee constant: `src/fee.ts` is the only definition.

## 3. Every change, with its commit and proof

| What | Commits | Proof |
|---|---|---|
| PRD v2.1: the HH1 row, every fixed 2.5% rule replaced by the plan's fee (2.5% kept as a labelled example and in the historical rows), O17, §9's `VITE_FEE_BPS`; later notes for the audit fixes | `b7e46e99`, `9fb292ef`, `07254900`, `5fbde279` | Docs; `cmp` with v2.0 before editing |
| `src/fee.ts`: `MAX_FEE_BPS = 500n`, `feeOf` (rounds down), plan fee terms, `--fee-bps` parsing, the fee line. `FEE_NOT_STATED`, `FEE_ABOVE_CAP`, `FEE_INVALID`, `FEE_WALLET`, `FEE_WAIVED_BUT_STATED`, `FEE_WAIVED`, `FEE_WAIVED_USDC_OUT`. Every tool uses it; `check-launch-lib`, `own-launch`, `g2-recovery` and `bundle-sell` lose their constants. Every plan mode reads `feeBps`; steps 8 and 9 hold the spend to proceeds less `feeOf`; every signing tool prints the fee line; `open-check` adds the step-4 note; `g2-recovery` takes `--fee-bps` | `fee707e8` | `fee.test.ts`; HH1 tests in `check-launch-lib.test.ts` and `own-launch.test.ts`: 3 of 3 fail on `86d8a10c` (with only `fee.ts` added so they load), pass after |
| Proofs and harness: every plan states `feeBps`; `prove:fee` HH1-1 to HH1-5 (0 and 500 end to end to PLAN OK, waived USDC out refused at check-launch and plan-step10, a fee paid under a waived plan refused, bad `feeBps` refused); waived cases in `prove:build-launch`, `prove:open-check`, `prove:step10`; `rehearse:live` and `measure-z3` take `--fee-bps` | `118f0b2c` | The proofs, section 5 |
| Page: required `VITE_FEE_BPS` through the tools' parser; the warnings and `/team` follow it; waived `/team` has no step 7; the fork kit and the demo take the fee; e2e adds `withdrawn-waived` | `aae49aa6` | `config.test.ts`, `wording.test.ts`, `team.test.ts` HH1 tests: 3 of 3 fail on `86d8a10c`, pass after; Playwright holder and team HH1 cases |
| Tools README | `fcc94a86`, `9fb292ef`, `3b60a294` | Docs |
| Audit fixes | section 4 | section 4 |
| Screenshots regenerated once, deliberately (the fee text; `19-…` and `26-…` are the waived scenario) | `7a587023` | Playwright run 1 |
| `rehearse:live`'s waived USDC-out case sends the transfer as the impersonated Safe: through `execTransaction` it used launch.json's nonce, and check-launch stopped on `STALE_NONCE` before the transfer (a harness bug; the tool was right) | `7df53dfd` | rehearse:live run 4 |

## 4. Audits (Step 6)

Fresh subagents, read-only, each given PRD v2.1 and its scope only (the diff from `86d8a10c` plus each changed file in full), and asked for any way a configurable fee could lead a signer or holder to sign something that takes more than the announced fee, sends it to the wrong wallet, strands proceeds, or confuses a waived fee with a paid one.

| Scope | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| Tools (`tools/`) | 0 H, 2 M, 4 L | 0 H, 1 M, 4 L | 0 H, 1 M (conditional), 3 L |
| Page (`migrate-web/`) | 0 H, 1 M, 2 L | 0 H, 1 M, 4 L | 0 H, 1 M, 2 L |

**Every Medium, and its fix (each with a test that fails before and passes after):**
- **Tools R1 M-1:** with the fee waived, any USDC transfer out after the sale blocked steps 8 and 9 for good. Fix (`3851a24e`): each known transfer can be stated exactly (`--ack-usdc-out <tx>:<raw>`), and with the fee waived the launch must spend at least every raw unit the sale paid (`checkWaivedSpend`, no dust, no flag), so a fee paid under a waived plan still can't be stated away. Also closes R1 L-1 (native-value outflows log no Transfer). The auditor's own suggestion, a plain override, was not taken: it would have let exactly that fee pass.
- **Tools R1 M-2:** nothing held steps 5 to 9 to the fee announced at step 3. Fix (`3851a24e`, `6b279624`): `--announced-fee-bps`, required on `bundle-sell`, `sell-floor`, `check-launch`, `build-launch` (not `--mine-salts`) and `plan-step10` (not `--preflight`): `FEE_NOT_ANNOUNCED`, `FEE_CHANGED`.
- **Page R1 M-1:** nothing tied `VITE_FEE_BPS` to the plan. Fix (`7f24913a`): the build stamps it into `index.html`; `npm run check:fee` refuses a build whose fee isn't the plan's.
- **Page R2 M-1:** `/team` filled `--announced-fee-bps` from `VITE_FEE_BPS`, which `check:fee` ties to the plan, so a plan and page both edited after `openDeposits` passed. Fix (`07254900`): `/team` prints a placeholder from the announcement, never its own figure.
- **Tools R2 M-1:** under a paid fee, a second payout after step 7 could pass step 8 with a negative `--ack-usdc-vs-sale`. Fix (`35956a92`): at step 8 the launch never spends less than the sale less exactly the fee, with no dust and no statement. Step 9 keeps its exact `--ack-dev-buy-short`, because by then the launch is irreversible and refusing would strand it.
- **Page R3 M-1 (UNREVIEWED):** `check:fee` held the page only to `plan.json`. Fix (`5fbde279`): it also requires `--announced-fee-bps` and refuses a plan that isn't the announcement.
- **Tools R3 M-1 (UNREVIEWED; conditional on Arc USDC allowing `transferFrom` of 0, as FiatToken does):** zero-value Transfer logs from the Safe, which anyone could emit, would block a waived migration. Fix (`3b60a294`): zero-value Transfers are not outflows; every unstated transfer is listed with the statement it needs.

The two round-3 fixes came after the last round in their scope and have had no audit round.

**Lows fixed:** tools R1 L-3 (`sell-floor` checks the fee wallet against the command line's roles), R1 L-4 (the refusal no longer suggests relabelling a waived fee as paid), R2 L-1 (no dust below the sale less the fee), R2 L-4 (end-to-end announced-fee cases for `build-launch` and `plan-step10`), R3 L-2 (help text and README no longer offer a negative statement), R3 Info (the announcement is checked before `FEE_WAIVED`); page R1 L-1, L-2, R2 L-1, L-3, L-4, R3 L-1.

**Lows left open** (none takes money beyond the announced fee; each fails closed or is liveness or wording):
- Tools: `plan-step10` doesn't read a paid `feeTx` (R1 L-2) and keeps `--ack-dev-buy-short` and the $1 dust at step 9 (R3 L-1), by design, for a launch that is already irreversible; a waived launch that spent less than the sale (signed outside the tools) can't be planned at step 9 (R3 L-1). The fee wallet isn't held to the announcement, only `feeBps` (R2 L-3, R3 L-3): GG7 lets Potato change the wallet at any time. With a waived fee the Safe's own pre-sale USDC can stand in for a stated outflow (R2 L-3). `planFromFile` doesn't refuse unknown keys (R2 I-4).
- Page: the stamp names no migration (R2 L-2); `check:fee` isn't wired into `npm run build` (R3 L-2); no e2e scenario takes a waived fee through Claiming (Info).

## 5. Test counts, from clean (Step 5)

| Suite | Result |
|---|---|
| forge test, `ARC_RPC_URL` set (fork lane) | 222 passed, 0 failed, 0 skipped, 14 suites (no contract or test change) |
| tools/migrate-checks unit | 333 passed, 0 failed, 0 skipped (317 at `86d8a10c`) |
| tools/migrate-snapshot unit | 53 passed, 0 failed, 0 skipped |
| migrate-web unit (vitest, build and demo-guard tests included) | 105 passed, 0 failed, 0 skipped, 20 files (96 at `86d8a10c`) |
| tsc | clean in all three packages |
| prove:fee | 32 of 32 (M1.10: 25) |
| prove:check-launch | 66 of 66 |
| prove:build-launch | 36 of 36 (M1.10: 28) |
| prove:open-check | PASSED, 75 cases (M1.10: 65) |
| prove:step10 | PASSED, 51 cases (M1.10: 41) |
| prove:own-launch | PASSED, 50 cases |
| prove:bundle-sell | 21 of 21 |
| prove:sell-floor | PASSED, 47 cases |
| prove:late-quote | PASSED, 14 cases |
| prove:audit-fixes | 20 of 20 |
| prove:local | PASSED |
| migrate-snapshot prove:local | PASSED (3 must-fail runs, 9 of 9 T15 cases); it rewrote `contracts-migrate/test/fixtures/merkle-parity.json` again (M1.10's known side effect), restored |
| npm run build | passed |
| Playwright run 1 | 23 passed, 0 skipped (21 plus the two HH1 cases); regenerated `docs/migrate/ui/` (`7a587023`) |
| Playwright run 2 | 23 passed, 0 skipped (screenshots to scratch) |
| npm run demo | DEMO READY (the demo's fee 2.5%: 520,533 raw on a 20,821,359 raw sale); SIGINT: 0 processes left |
| rehearse:live --fee-bps 0 | REHEARSAL PASSED at Arc block 32113230 (run 4, fresh folder, at `7df53dfd`): 20 pass lines, 28 wrong inputs refused (FEE_NOT_STATED, FEE_ABOVE_CAP, FEE_WAIVED at `--fee-expected` and `--step7`, FEE_WAIVED_BUT_STATED for feeWallet and feeTx, FEE_WAIVED_USDC_OUT among them); every turnout row fee 0, net = recovered; 423 included holders with code; launch 11,372,288 gas, 67.78% of Arc's cap. Earlier runs, not counted: run 1 timed out on the fork (a deposit receipt after 900 s, no assertion); run 2 failed on the harness bug fixed in `7df53dfd`; run 3 passed every step it ran but re-used run 1's snapshot, so it ended INCOMPLETE by design |

All proofs ran once from clean at `3b60a294` (the last tool or page code commit; `7df53dfd` changes only the rehearsal script, proven by rehearse run 4); every earlier proof run in this session was on intermediate code and is not counted.

## 6. What is not proven

- Everything M1.10 §5 lists, unchanged: no real Safe signature; the hook-salt cross-check not run; `collect` recipient 0 on Arc taken from source; `classify-holders` not at the launch block.
- Whether Arc's USDC allows `transferFrom` of 0 (tools R3 M-1's premise) was not measured; the fix holds either way.
- Whether a native-value transfer out of the Safe logs a USDC `Transfer` on Arc was not measured; `checkWaivedSpend` binds either way.
- `--announced-fee-bps` can only check that the figure typed equals the plan's; nothing can check that it was typed from the announcement.
- The two round-3 fixes (`5fbde279`, `3b60a294`) are unreviewed.
- The waived path on the page after the launch (Claiming with fee 0) has no e2e case; the tools' waived path to Claiming is proven by `prove:fee` HH1-1 and `rehearse:live --fee-bps 0`.

## 7. Open items

- KAIRO's `feeBps` (O17): the Argus team, before `openDeposits`. With `feeBps` > 0, O3 (the fee wallet) is then needed from step 3 on.
- Everything M1.10b listed: Q11, O14, O4, O12 and R9-19's two Safe web-app tests.
- The unreviewed fixes: M1.10b's `565e8699`, and M1.11's `5fbde279` and `3b60a294`.

Hand-off v3.2 for Potato, outside the repo: `outputs/argus/ARGUS_MIGRATE_HANDOFF_2026-11-19_v2.md` (v3.1 at `ARGUS_MIGRATE_HANDOFF_2026-11-19.md` left as it was). One doc-audit round (a fresh subagent given only the changed sections, as a diff, and read access to the repo): it found `M1_11_REPORT.md` cited before it existed (this file), stale line citations on 16 rewritten lines (the code had moved; each corrected to `7a587023`), and one wording slip (the fee line and its note are one line), all fixed. It also listed PRD line numbers kept from v3.1 as off; those are PRD v2.0's, as v3.1's header says, and the banner now says so.
