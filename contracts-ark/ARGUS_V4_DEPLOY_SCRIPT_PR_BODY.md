# Independent verification of the v4 deploy path: ship it, with seven documentary findings

Verifies `remediate/v4-deploy-script` @ `d3e6a20` against Arc mainnet 5042, three
days before the client's 8 September deploy. **The remediation's 🟢 SHIP IT
verdict stands. I could not refute a single load-bearing claim, and I tried to.**

**Nothing was broadcast to Arc, or to any public network, at any point.** Every
`--broadcast` went to a local `anvil` forked from Arc at block 19,370,000 on
`127.0.0.1:8545`, with `--rpc-url` explicit on every command. A second local
anvil at chain id 1 was used once, to make the wrong-chain refusal fire. Both
were killed and every artifact deleted.

**No contract changed.** Not "zero lines in the diffstat" — the
`contracts-ark/src` **tree object is the identical hash at the branch base and at
HEAD**. See the integrity block.

---

## What this run actually did

- **Ran the entire runbook, in order, verbatim** — 34 of the 35 executable command
  lines in `DEPLOY_V4.md`, as someone who had read none of the audit documents.
  The deploy broadcast for real to the local fork, a token launched through the
  Portal the script built, and **§7c returned `true` / `0x3600…0000` / `6`**.
- **Measured the realised fee split** instead of reading the arithmetic.
- **Re-derived every instrument** rather than believing it: a second, independently
  written deletion sweep; a control that fires; and a self-test proven able to fail.

## 🟢 The number the client's decision turns on

The client confirmed the intended `ARGUS_V4_LOCKER_TREASURY_BPS` is **1000**, a
10/90 split matching v3. Everything in the engagement so far established that
1000 *arrives*. Nothing measured what it *pays*.

On a rehearsal launch through a Portal this script deployed, with a real 50,000
USDC swap on the **real Arc v4 PoolManager** and `collect()` called by a stranger:

| | |
|---|---|
| quote fees collected | **500.000000 USDC** (1% of the swap, the pool's fee tier) |
| treasury paid | **50.000000 USDC — 10.00%** |
| creator paid | **450.000000 USDC — 90.00%** |

Controls in the same file, so 10.00% is a reading of the configured value rather
than something the path produces anyway: **2500 bps realises 25.00%**, and **0 bps
pays the treasury nothing** — F-4's subject, realised. The guide, the §6 eye-check
and the assertions all support setting exactly 1000.

## The findings

Seven. **None is a blocker, none is in a contract, and none changes what gets
deployed on the 8th.**

| # | where | finding |
|---|---|---|
| V-1 | report §4 | the transcript block's per-suite counts are pre-remediation (sum 31) while its total is post (46) — a transcript no run has produced |
| V-2 | remediation verdict | "Every command in `DEPLOY_V4.md` has now been executed" — **34 of 35**; §3's `cast wallet import --interactive` was not. The pattern's sixth instance, in the paragraph that travels |
| V-3 | remediation verdict | "All 24 contract calls the guide **names**" — the guide *names* 40 and *invokes* 20. 24 reconstructs exactly as the 20 `cast call`/`cast send` contract-function invocations plus the 4 literally-printed selectors |
| V-4 | `test_C21` | a bare `vm.expectRevert()` accepts the very message it is cited as ruling out. **The claim is true** — I read the refusal's returndata and it is empty — but C21 does not measure it. One `bytes("")` |
| V-5 | report §2 | three stale line counts: script **673 → 742**, test ~1,300 → 1,416, prover ~470 → 588 |
| V-6 | guide §8.1 | the over-set `minimumShareBalance` risk is capped at 0.1% of supply by `_effectiveMinShare()`; the guide does not say so. Overstates, so it errs safely |
| V-7 | guide §8.4 | "seven files name the pads" over a table naming **eight** files in seven rows — F-5's miscount corrected with a different miscount |

## What was confirmed

- **F-1** — `"(,,,)"` dies in cast's parser; `'("","","","")'` encodes `0x38af7507`,
  identical to the compiled `methodIdentifiers`, and **launched a real token**.
  All 40 contract calls check out against the ABI of the contract each points at,
  **0 mismatches**, `argusFeeBps()` correctly absent from v4.
- **F-3** — all six §5 troubleshooting rows measured; every message matches.
- **F-4** — eye-check 5 reads back `1000`. `test_C15` (off by one bp) and
  `test_C16` (a real Portal at 0 bps) both fire. The survey is **measured**:
  ten of eleven permanent values refused at zero, `lockerTreasuryBps` accepted at
  zero — and the population of eleven has no hole, since only two of the five
  deployed contracts declare `immutable` at all.
- **`RewardConfig.minimumShareBalance`** — confirmed per-launch and creator-chosen
  by putting **two creators through one deployed set** and reading two different
  permanent floors. The deploy script's whole environment surface is two
  variables. **It does not affect the deploy.**
- **F-12** — both modes run. They differ at the **first line of the log**. And the
  remediation's own correction holds in both directions: a dry run **does** print
  `Transactions saved to:`, and `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` appears
  **zero times** in it. The corrected checkbox cannot be satisfied from a simulation.
- **The instruments** — prover 30/30, 28 distinct messages of 31 `require`s
  (re-counted: 31). All eleven new firing tests re-proved by a **second driver**
  over the whole 46-test file; its no-edit control produces an empty red set.
  **`--self-test` is real**: restoring the pre-F-7 name-only predicate makes it
  reject **0 of 2** and exit 1, where the shipped predicate rejects 2 of 2 and
  exits 0. It is not an eighth instance of the self-test-that-cannot-fail defect.

## The caveat, and six others

**I agree with the reorg call.** Adding an unrehearsed procedure to a runbook
three days before a permanent deploy is a worse trade than flagging it. One line
for the client: decide before the 8th how many blocks constitute settled on Arc,
and do not run §6 or §7 until the §5 block is that deep.

Six *other* fork-vs-mainnet gaps are enumerated in §7.2 of the verification
document. The first is measured, not reasoned: 🔴 **Arc's native-USDC precompile
at `0x1800…0000` is a `0xef` marker that anvil executes as an invalid opcode — a
USDC ERC-20 `transfer` reverts on the fork and works on Arc.** The runbook is
unaffected (§5 and §7 move no USDC, which is why the run succeeded), but every
fee-collection and reward path in §8.2/§8.5 has only ever met a *model* of it.

🟢 **And one thing this closes.** Report §7.1 item 9 says v4 gas is "an inference,
not a measurement". It is now measured: **7,580,522 gas** across the five deploys,
below the v3 line's 13.4M, so `MIN_DEPLOYER_BALANCE = 3e18` errs safely.

## Suite

| | claimed | measured |
|---|---|---|
| unit | 548 / 0 | **548 / 0** (37 suites) |
| fork, as delivered | 426 / 0 | **426 / 0** (82 suites) |
| fork, incl. this PR's verification file | — | **432 / 0** (83 suites) |
| `DeployArgusV4Script.t.sol` | 46 | **46 / 0** |
| `require`s in the deploy script | 31 | **31** |

## What this PR adds

| file | what |
|---|---|
| `ARGUS_V4_DEPLOY_SCRIPT_VERIFICATION.md` | the record: every step run, every finding, the sweep, and what a fork cannot tell you |
| `test/fork/VerifyV4DeployScriptSplit.t.sol` | **6 tests.** The realised split at 1000/2500/0 bps; `test_C21`'s unreachability read from the returndata; the eleven-value zero survey constructed rather than read; two creators through one set |
| `tools/verify-v4/check-integrity.mjs` | the integrity checker below |

**Nothing under `src/`. No existing test or document was edited** — the seven
findings are reported, not silently patched, because the branch under review is
the client's and three days from a permanent deploy.

---

## Integrity

Every value below is read out of **this file** by
`tools/verify-v4/check-integrity.mjs` and compared against git. A block that
drifts from the tree it names fails there rather than being believed.

| field | value |
|---|---|
| `branch tree (minus the PR body)` | `6ca5c1573bd6362532e2d5098de3664c4b04356550621a03707a6b56bf5ec45b` |
| `paths in that tree` | `329` |
| `subject tree (d3e6a20)` | `5795b905fd670bb73051e71bf70a9c318b48771f` |
| `src/ tree at the branch base` | `8f89d798b59d5640e561edd92240794a854a48b4` |
| `src/ tree at HEAD` | `8f89d798b59d5640e561edd92240794a854a48b4` |
| `lines changed under src/` | `0` |
| `require statements in the deploy script` | `31` |

**Why the tree is named "minus the PR body".** A commit cannot name its own tree
hash — writing the hash in changes it. So the named tree is this branch's tree
with `ARGUS_V4_DEPLOY_SCRIPT_PR_BODY.md` excluded and every other path pinned at
its exact blob, hashed as a sorted `mode oid path` manifest. It is stable under
edits to this file and covers everything else the branch delivers, including the
checker itself. **That condition is in the field name, not only in this
paragraph.**

**The checker is proven to fire, not asserted to.** The two plants corrupt one
declared hash and one declared count *after parsing and before comparison*, so
they exercise the comparison rather than a separate code path:

```
node contracts-ark/tools/verify-v4/check-integrity.mjs                    -> 7/7 match, exit 0
node contracts-ark/tools/verify-v4/check-integrity.mjs --plant-wrong-hash -> src/ tree at HEAD  <<< MISMATCH, exit 1
node contracts-ark/tools/verify-v4/check-integrity.mjs --plant-wrong-count-> require statements <<< MISMATCH, exit 1
```

The two identical `src/` tree hashes are the load-bearing row: **the five
contracts that ship on the 8th are byte-identical to the ones the branch base
carried.**

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01EomHpUQ6sXKqzNUGkqvPCH
