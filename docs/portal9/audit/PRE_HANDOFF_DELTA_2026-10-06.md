# Pre-handoff delta audit, 2026-10-06 (h)

Branch `codex/argus-portal9-integration` (PR #143, base `arc-chain`), from `9da470ef`. The question: everything that
changed since G-IA was declared (`f6989e76`) gets the scrutiny the internal audit gave the contracts, and the deploy and
verification tooling Potato will run against Arc mainnet gets an adversarial review of its own. Nothing was pushed,
merged, signed or broadcast; only read-only `eth_call` / `eth_getCode` reached mainnet.

## 1. Delta since G-IA (`git diff --name-status f6989e76..9da470ef`, 14 files)

| File | Class | Change |
|---|---|---|
| `.github/scripts/portal9-ci.sh` | CI | comment: memory exhaustion proven (run 37481904241) |
| `.github/workflows/portal9.yml` | CI | `runs-on: ${{ vars.PORTAL9_RUNNER \|\| 'ubuntu-24.04' }}` on 3 jobs, header |
| `SESSION_LOG.md` | docs | entries |
| `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md` | docs | spec v2.26 (new) |
| `docs/portal9/README.md` | docs | index |
| `docs/portal9/audit/AUDIT_CHANGELOG.md`, `AUDIT_TEST_INDEX.md` | docs | entries (e)–(g) |
| `docs/portal9/deploy/DEPLOY_RUNBOOK.md` | docs (deploy procedure) | new |
| `tools/deploy-config/preflight.py` + `test_preflight.py` | deploy/verify tool + test | new |
| `tools/deploy-config/launch_verify.py` + `test_launch_verify.py` + `fixtures/launch-verify-usdc-canary.json` | deploy/verify tool + test | new |
| `tools/portal9-deploy` | deploy/verify tool | `etherscan-launch` subcommand (+121 lines) |

**On-chain code: none. Deploy scripts: none.** `git diff --quiet f6989e76..9da470ef -- contracts-portal9/src` exit 0, and
the same for all of `contracts-portal9/` (so `foundry.toml`, `script/`, `lib/` too). No stop.

The review scope was wider than the delta, as asked: the whole toolchain Potato runs (`tools/portal9-deploy` predict /
bundle / check / etherscan / etherscan-launch / safe-creation; `tools/deploy-config` preflight / measure /
safe_creation / launch_verify / rpc; `script/Portal9DeployBase.sol`, stage A and B, `Portal9PortalStage.sol`, the Safe
bundles, the canary scripts, the checkers) and the runbook against them.

## 2. Portal 8 (runbook §7, §1 row 18): read live, block 24,639,000

Both free RPCs (`5042.rpc.thirdweb.com`, `arc.drpc.org`; `eth_chainId` 5042) returned identical values.

- **PoolManager: equal.** `poolManager()` on `ArgusV5Portal` `0xeed7…5D93` (`ArgusV5Portal.sol:119`), the sample hook
  `ArgusV5TaxHook` `0xa41f…60Cc` (`ArgusV5TaxHook.sol:136`) and `ArgusV5HookFactory` `0xA7a0…aD97`
  (`ArgusV5Factories.sol:83`, which builds every hook with it, `:104-108`): all `0x8366a39CC670B4001A1121B8F6A443A643e40951`,
  the FeeRouter's (`addresses.poolManager`). **So forwarded 6909 claims are redeemable** by `FeeRouter.redeem(token)`.
  Portal 8's escrow has no getter (reverts).
- **Treasury Safe `0x1D79…767f`:** `VERSION()` 1.5.0, threshold **3**, 4 owners `0xb06656Ed…6419`,
  `0xd366C84A…ad90`, `0x8684BFB6…d393`, `0xf2C56290…FB6b` (full addresses in the runbook §7), nonce 0, no module, no
  guard; 77,381.696544 USDC (ERC-20), 0 USDC 6909 claim. Who holds which key stays a Potato input.

## 3. Review: three rounds, fresh reviewers

Round 1: three independent reviewers by surface (A: `tools/portal9-deploy` + `launch_verify.py`; B: the forge scripts;
C: `tools/deploy-config` + the runbook). Round 2: two (one verified every fix, one swept fresh). Round 2 found a new
Medium, so a third (targeted) round ran; it found only Lows. **No High in any round.** All fixes are in `428a9dfb`. Process note: reviewers were
read-only and offline; one round-1 reviewer's repro sent a single read-only `web3_clientVersion` POST to a dummy host
(`https://a.example`, a default argument it could not monkeypatch). Nothing else left the machine.

### Fixed (Medium)

| ID | Found | What could go wrong on mainnet | Fix | Regression |
|---|---|---|---|---|
| PH-1 | R1-A | `FOUNDRY_VIA_IR`, `_OPTIMIZER_RUNS`, `_EVM_VERSION`, `_BYTECODE_HASH`, `_SOLC`, `_OUT` or a global foundry.toml changes the build; predict, stage A, check and `etherscan --verify` all agree, so every check is green on unaudited bytecode (measured: each variable changes `forge config --json`) | `FROZEN_BUILD` pin of every bytecode-relevant resolved key; `FROZEN_REMAPPINGS`; `require_frozen_metadata` on every artifact read | `test_portal9_deploy.py` BuildSettings (captured forge 1.7.1 config fixture) |
| PH-2 | R1-A, R1-C | the runbook's `git diff --quiet "$AUDIT" -- foundry.toml` is cwd-relative: from the repo root it names no file and exits 0 (measured: 0 from the root, 1 from `contracts-portal9/` over the same range) | pathspec `':/contracts-portal9/foundry.toml'` in the runbook and §5.3; the tool refuses a non-rehearsal config unless `AUDIT` (40 hex) is set and the checkout equals it in `contracts-portal9/{foundry.toml,src,script,lib}`, the tool and `tools/deploy-config` | AuditBinding, SubmoduleBinding |
| PH-3 | R1-B | `_addr` decoded a malformed config address (41 / 39 hex digits, `"TBD"`, a number) to a wrong non-null address; no gate catches it for pauser, teamWallet, buybackWallet, universalRouter, usdc, canaryTrader, keeper (the 20% leg or the pause key silently lost) | `_addr`: exactly 32 bytes, and a non-null value must be a `0x` + 40-hex string naming that address | `IA3DeployChecks.t.sol::test_PH3_addrRefusesMalformedAddresses` |
| PH-4 | R1-C | preflight PASSED, exit 0, when an input key was deleted instead of nulled; every live Safe check and `safe_creation` skipped silently | absent keys are problems; a non-address Safe is a problem, not a return | `test_preflight.py` PreHandoff |
| PH-5 | R1-C | the runbook's own `measure.py --no-head --write` writes `headCheck: null`, which preflight refused (a deploy-day push to hand-edit the file) | exactly `headCheck: null` is by design | PreHandoff |
| PH-6 | R1-C | the hot ARGUS dev wallet (`buybackWallet`) was never refused as a Safe owner, though runbook §1 row 2 said so | preflight live check, and gate check 12 (the checker reuses it) | PreHandoff; `IA3DeployChecks.t.sol::test_PH6_refusesABuybackWalletOwner` |
| PH-7 | R1-C | the canonical Safe factory / singleton / handler / proxy hashes were taken from the config being checked: one hand-added factory admits a non-canonical Safe through preflight, safe-creation and the gate | `safe_creation.canonical_problems`: every `safeChecks` row must be one of `measure.py`'s compiled-in `SAFE_*` deployments; run offline by the preflight and first in `verify_config` | PreHandoff; `test_safe_creation.py` |
| N1 | R2 | git config (`diff.ignoreSubmodules`, `submodule.<p>.ignore`, `GIT_CONFIG_*`) or `GIT_DIR` silenced PH-2 for an edited `lib/` source | `git()` strips `GIT_*`, no system/global config, forces submodule-ignore / fsmonitor / untracked-cache off; per-submodule recursive status; assume-unchanged / skip-worktree bits refused (R3) | SubmoduleBinding (scratch repo with a nested submodule) |

### Fixed (Low / Info)

Second RPC: chain id checked, endpoints normalised, loopback refused (parsed as an address; a LAN node stays allowed for
§5.3's "M's own node"). Preflight refuses while `PORTAL9_CONFIG` / `PORTAL9_PREDICTED` are set. `measuredAtBlock` must
be an integer after the R12b pin. Every `assert` gate in `tools/portal9-deploy` is an explicit exit (`python3 -O`).
Rehearsal decided by content (`_standIns`), not file name; variant names restricted. `AUDIT` must be a full hash.
Offline forge runs drop `ETH_RPC_URL`. The resolved paths and the bound commit are printed. Runbook: §6.1 "STOP" now
stops before `cast send`; the return loop keeps a USDC gas reserve (Arc: gas and `0x3600` are one balance); §7 `cast
code` has `--rpc-url`; §8 says stage B does not resume after a partial broadcast and how to finish it; row 15 says to
re-measure before filling the signers. `pymutate.py` keeps a backup and says so loudly if a mutant is left in place.

### Logged, not fixed (Low / Info; each is fail-closed today, or bounded, or needs deliberate local action)

1. Stage B wires the one-shot setters from predicted-file addresses checked only for code (swapped factories would be
   caught by the checker afterwards, not before). 2. A partial stage B is finished by hand (now documented). 3. The forge
   gate does not itself refuse `_standIns` / anvil accounts (the preflight does; the anvil config also has no real
   key or vault). 4. Token / hook init-code proofs in `etherscan-launch` cover the creation code, not the args (args
   covered by the getters). 5. Bundle files are not bound to the predicted file's hash. 6. `--from-block` trusts the
   broadcast record (fails safe). 7. The `.md` shows selectors, not decoded args. 8. `rpc.py` cache key has no chain id.
   9. The checker accepts zero baskets and does not detect extra registry entries (the event scan does). 10. Canary buys
   have `amountOutMinimum` 0 (bounded, ~$2,800). 11. The preflight does not pin infrastructure addresses
   (`universalRouter`, `poolManager`, `deploy.usdc`, quote addresses) to `measure.py`'s constants. 12. `check` /
   `bundle --rpc-url` do not run the local-node test themselves. 13. No EIP-55 checksum validation. 14. Role rules
   narrower than the runbook (signer = hot key, keeper = deployer, teamWallet = Safe). 15. `measuredAtBlock` not checked
   against a real recent block; `headCheck.proposedValuesHold` not read. 16. `by_design_null` breadth. 17. `measure.py`
   asserts; `--write` resets the signer list (fails closed). 18. The audit binding is a guard against accidents, not
   against someone with write access (the tool checks itself); files git ignores and `core.worktree` are residuals.
   19. `require_frozen_metadata` compares 7 fields (the config pin covers the rest). 20. Loopback short / octal forms
   (`127.1`) are not parsed (the client-version check is the second layer).

## 4. Mutation of the deploy-tool guards

No earlier campaign covered the deploy tools (IA-M2's 245 and C2's 46 target `src/`). Two new lists:

- **Python** (`tools/mutate/pymutate.py`, `tools/mutate/py-mutants/deploytools.json`): one guard per mutant across
  `preflight.py`, `safe_creation.py`, `launch_verify.py` and `tools/portal9-deploy`, killed by `tools/deploy-config/test_*.py`.
  The first run found 4 survivors (two weak `main()` tests, and three never-tested pre-existing guards: the creation's
  `value`, `token.portal()`, `verify_config`'s own pin); each got a killing test.
- **Solidity** (`tools/mutate/mutants/deploygates.json`, runner `tools/mutate/mutate.py`): 20 mutants of the gates in
  `Portal9DeployBase.sol` (checks 1–14, chain id, creation tx, `_addr`), killed by `test/ia/IA3DeployChecks.t.sol`.

## 5. Evidence (sequential, this window only)

| Run | Commit | Result | Baseline | Log |
|---|---|---|---|---|
| `env -u ARC_RPC_URL make ci` | `428a9dfb` | exit 0, **562 / 562**, 61 suites, 189.5 s test wall; size gate OK; R-IDs 107 on-chain MUSTs; audit-index 353 / 0 misses; pytests `tools/deploy-config` **114**, eventscan 33 | 559 / 559; pytests 72 + 33 (g). +3 forge tests, +42 Python | `ci.log` |
| `ARC_RPC_URL=https://arc.drpc.org make ci-fork FORK_THREADS=1` | `9da470ef`, then `428a9dfb` | **146 / 146**, 23 suites, 26.1 s / 26.2 s, 0 HTTP 429 (fork cache) | 146 / 146 (e) | `ci-fork-head.log`, `ci-fork.log` |
| `FOUNDRY_PROFILE=ci make fullline-invariants TEST_ARGS='--threads 4 -vv'` | `9da470ef` (same `src/` and tests as `428a9dfb`'s full-line suite) | **18 / 18**, 512 runs × 256,000 calls each, **0 reverts**, 1,648.99 s | 18 / 18, 0 reverts, 1,532.64 s (IA-V-C3) | `invariants-ci.log` |
| `forge test --match-path test/ia/IA3DeployChecks.t.sol` | `428a9dfb` | 41 / 41 (38 + PH-3, PH-6, PH-G) | 38 / 38 | `ia3deploychecks.log` |
| `bash test/ia/IA3_003_build_env.sh` | `428a9dfb` | exit 0: 17 contracts A == B == C, control D differs; case E1–E3 refused, control passes, `docs/portal9/deploy` unchanged | exit 0 (IA-F3) | `ia3_003_build_env.log` |
| `python3 tools/mutate/pymutate.py` | `428a9dfb` tree | 53 generated, **51 killed, 0 survived, 2 equivalent** (D13, F21); first run 37 / 41 with 4 survivors, each then given a killing test | new (no earlier deploy-tool campaign) | `pymutate.log`, `pymutate/results.json` |
| `mutate.py --target deploygates` | `428a9dfb` tree | 20 generated, **19 killed, 0 survived, 1 equivalent** (G19); first run 15 / 20, G14 / G16 / G18 / G20 then killed by new tests | new | `deploygates.log`, `deploygates-rerun.log` |
| `preflight.py`, committed config | `428a9dfb` | REFUSED, 12 offline and 12 with both public RPCs; anvil config 19 | 12 / 11 / 19 (f) | — |
| Portal 8 reads (§2) | block 24,639,000 | identical on both RPCs | — | this report §2 |

Raw logs: `~/Desktop/"Agent Mac"/outputs/argus/PRE_HANDOFF_2026-10-06/`.
