# Round 8: the v4 quote add-on's fixes (C1, C2, C4, T18; C3 by procedure)

Branch `fix/r8-addon`, from `arc-chain` `e4a57239`, 2026-11-06. Scope: `contracts-portal9-addon/`, `keeper/abi/addon/`,
`tools/mutate/mutants-addon/`, `docs/portal9/addon/ADDON_CONTRACTS.md`, `docs/portal9/addon/mutation/SUMMARY.md`,
`docs/portal9/audit/MUTATION_COVERAGE.md`. `contracts-portal9/src` is untouched (its tree is still
`1d6915f47453d1771aa2f73c0d3de6ca67608b45`). The add-on is not deployed, so its four predicted addresses moved (§5).

The review's add-on code is the code fixed here: `git diff 21f6c2ba e4a57239 -- contracts-portal9-addon` is empty. The
review's line numbers for `ArgusV6SafePriceFeed.sol` (`:148-150`, `:158-162`) match no version of that 70-line file; the
findings themselves are clear and were fixed as written. The recorder's (`:395-414`, `:219-224`, `:241-243`) match.

**Every change is additive to the ABI.** No function, struct, event or error was changed or removed: the keeper's
`FEED_SIG`, `addon_batch.py`'s `FEED_FIELDS` and `measure.py`'s positional reads of `feed()`, the event scan's topics and
the reader's `priceOf` decode all still hold. New state is in new mappings.

## C1. One held sample weighed 55% of the window (Medium): fixed in the contract, and `minSamples` 15

**Before** (commit `90bf6508`, the test against the unmodified recorder): a full window of samples at one tick, a
20-minute outage while the price falls 30%, then the keeper back every 30 s. The first read `consult` passed came at the
keeper's 10th new sample (270 s) with the old tick holding **55.00%** of the 600-s window, **21.68%** above the fallen
price. At `minSamples` 15 it came at the 15th sample (420 s): **30.03%** held, **11.30%** high. Both figures equal the
review's.

**The fix (the review's second option, the gap rule):**

- `ArgusV6V4PriceRecorder.sol:376-379` (`pokeChecked`): a stored sample more than `maxAge` after the previous one writes
  `gapEndOf[asset] = now` and emits `GapRecorded(asset, lastSample, gapEnd)`. `maxAge` is the feed's value at that poke.
- `:471-472` (`consult`): `GapInWindow(gapEnd, target)` when the window starts before the gap's end. Checked after
  `TooFewSamples`, before the liquidity floors, so earlier refusals keep their order.
- `removeFeed` deletes `gapEndOf`. The NatSpec's THE SAMPLES paragraph (`:60-66`) states the rule and its bound.
- Bound: no passing window holds a gap, so every interval in it is at most `maxAge`, and one held sample weighs at most
  `maxAge / window`: 25% at 150 / 600, the review's figure. After an outage the feed reads again one full window after
  the keeper's first new sample. Cost: one more cold SLOAD in `consult` (the ReadGas budgets pass unchanged), and one
  SSTORE on the rare poke that ends a gap.

**After** (`test/unit/OutageGap.t.sol`, 6 tests): the same outage refuses `GapInWindow` at the 10th sample, and the first
passing read is exactly 600 s after the keeper's return, at the fallen tick (0% held). Also: the boundary (an interval of
exactly `maxAge` is not a gap; one second more is, and a window starting exactly at the gap's end passes), the `maxAge`
in force at the poke, the first sample after `addFeed`, and `removeFeed` clearing it.

**`minSamples` 15.** The proposed default is 15 in `ADDON_CONTRACTS.md` §3 and §5 and in the fork suite
(`test/fork/AddonFork.t.sol:96`). With the gap rule it is no longer what bounds an outage, but it still bounds how thinly
a window may be sampled. **Not changed here, handed off (deploy tools):** `tools/deploy-config/addon_batch.py:54`
`DEFAULT_MIN_SAMPLES = 10` and its test `test_addon_batch.py:144-145`, which asserts `(30, 150, 10, 600)`;
`tools/deploy-config/README.md:222`. The contract accepts both; the feeds' config is the Safe's choice.

**The ring model** (`test/unit/RingAndTwap.t.sol`) models the rule (`Out.Gap`, at `consult`'s precedence, `maxAge` per
poke), and a new invariant checks `gapEndOf` against it. Two overflow tests at the uint32 limit now take one more sample,
since their single long hold is a gap.

## C2. The Safe feed's 50% limit could be bypassed (Medium, disclosure): fixed in the contract

- `ArgusV6SafePriceFeed.sol:24-27`, `:35-36`: a new `Baseline {price, blockNumber}` in `baselineOf(asset)`, written by
  `setPrice` only (`:76`). `clearPrice` (`:79-85`) no longer touches the limit's reference.
- `:66-71`: the limit compares with the baseline (`ChangeTooLarge(baseline, price)`). Only an asset's very first price
  has no limit.
- **Compounding.** Without the flag, a second, different price in the block the baseline was set in is refused
  (`OneChangePerBlock(baseline, price)`, `:70`). So one Safe transaction, a multi-send batch included, moves the price at
  most 50% without the flag. Re-setting the same price (a new expiry only) still passes, and the flag passes always.
  What is left, stated plainly: separate Safe transactions in separate blocks can still compound 50% steps; each is
  signed on its own and recorded on chain. I did not add a time-based anchor (for example "the last price that stood a
  day"): it would make routine daily updates of a moving asset need the flag, and the flag is only a signal, not a limit.
- The `MAX_CHANGE_BPS` NatSpec (`:12-17`) says all of this.

Tests (`test/unit/SafePriceFeed.t.sol`, 22, 3 new, 1 rewritten): clear then set is refused above 50% of the cleared price
and accepted within it; clear then override moves the baseline; one block cannot compound (150 then 225 refused; any
other price refused; the same price passes; the flag passes; the next block passes against the new baseline); the first
price is unlimited and recorded. Four existing tests set two prices in one block and now roll a block between them.

**W1 (warning text, owned by the docs/site text).** "Clearing the price first ... avoids the flag" is no longer true.
Proposed text: "A single change of more than 50% from the last price set needs an explicit override flag, even after the
price was cleared. Without the flag the price can change at most once per block, so one Safe transaction (a batch
included) moves it at most 50%; changes in later blocks can still add up. Every change is recorded on chain."

## C3. A wrong Safe price keeps serving the bond path: procedure only (runbook §6.8 H, not edited here)

Nothing in the add-on can purge the registry's stored bond price; the line is frozen. The procedure, for the runbook's
owner, adjusted for C2:

- **To correct a wrong M1 price:** one Safe batch: `feed.setPrice(Q, corrected, expiry, override)` then
  `registry.refreshBondPrice(Q)`. Since C2 the baseline survives `clearPrice`, so a correction more than 50% away from the
  wrong price needs `overrideMaxChange = true` even if the price was cleared first; and without the flag the price
  changes at most once per block (two separately signed transactions in one block are limited too).
- **To stop Q:** one Safe batch: `registry.setPricePools(Q, the same spec, 0)` then `feed.clearPrice(Q)`. `setPricePools`
  deletes the stored bond price (`ArgusV6QuoteRegistry.sol:371`), but it runs the reader's `confirm` (`:566-567`), which
  refuses an unset or expired price: so it must come **before** `clearPrice`, and it works only while the price is
  unexpired. If the price has already expired: `feed.setPrice(Q, a sane price, a short expiry[, override])` first, then
  `setPricePools`, then `clearPrice`, in the same batch.

## C4. Named hooks were trusted once and not pinned (Low, Safe-gated): fixed in the contract

- `setNamedHook` (`ArgusV6V4PriceRecorder.sol:248-262`): refuses `HookGatesSwaps` for BEFORE_SWAP or AFTER_SWAP
  (`SWAP_FLAGS`, `:129`), and `HookHasNoCode` for an address without code; pins `namedHookCodehash[hook]` and emits
  `NamedHookPinned(hook, codehash)`. Un-naming clears the pin. The return-delta refusal is unchanged and checked first.
- `addFeed` (`:279-285`): a key whose hook is the asset's own launch hook passes as before, unpinned. Otherwise the hook
  must be named; a dynamic-fee key is refused (`NamedHookDynamicFee`); the hook's current code hash must equal the pin
  (`HookCodeChanged(hook, pinned, current)`); the pin is copied to `feedHookCodehash[asset]`. Portal 9 launch keys are
  dynamic-fee by design (`ArgusV6Portal.sol:464`), which is why the fee rule applies to named hooks only; v4 itself refuses
  a dynamic fee without a hook.
- `pokeChecked` (`:359-363`): refuses `HookCodeChanged` while the hook's code hash is not the feed's pin. Reads then go
  `Stale` within `maxAge`; sampling resumes if the code matches again. Re-naming re-pins for new feeds only: moving a live
  feed to new code is `removeFeed` and `addFeed`. `removeFeed` deletes the feed's pin.
- **The pin's limit, written honestly in the NatSpec and `ADDON_CONTRACTS.md` §2.1:** under EIP-6780 deployed code
  cannot change in place on a Cancun chain, so the pin catches an address named before its code existed and a redeploy at
  the same address. It does NOT catch a proxy upgrade: a delegating proxy keeps its own code hash. "Never name a proxy,
  or a hook whose logic lives in another contract" stays a Safe check before `setNamedHook` (now in §5 step 1). The swap
  callback and dynamic-fee refusals are what close the review's "freeze arbitrage" case on chain.
- Effect on the allowlist: a named hook can now carry only non-swap permissions (initialize, liquidity, donate). Portal 7
  and Portal 8 hooks were already refused; the real plain hook fork case (h) used to name (bits `0x20C0`) carries both
  swap callbacks and is now refused too.

Tests: `test/unit/NamedHookPin.t.sol` (11, new): each swap callback refused and un-nameable; every other permission bit
accepted; no code refused; the pin, its event, re-pinning and clearing; the pin copied to a feed; changed code refused at
`addFeed`; a dynamic-fee key refused on a named hook and accepted on a launch hook; a hookless feed unpinned; a poke
refused once the code differs, reads `Stale` after `maxAge`, sampling again when it matches; re-naming does not move a live
feed's pin, remove and re-add does; un-naming leaves a live feed sampling. `test/unit/RealPoolManager.t.sol`: the named
hook on the real PoolManager now has no swap callback, an AFTER_SWAP hook is refused, and a dynamic-fee key on a named
hook (a pool the real PoolManager initializes) is refused while the same hook's static-fee key is accepted.
`Recorder.t.sol` and `RecordedTwapReader.t.sol`: their plain hook is BEFORE_ADD_LIQUIDITY with code.
`test/fork/AddonFork.t.sol` case (h) is now `test_D2_h_namedHook_realHooksRefused`: P7, P8 and the plain real hook
refused. Its old second half (naming and pricing the plain hook's real pool) cannot exist under the new rule; naming and
pricing a non-swap hook is covered on the real PoolManager in the unit suite.

## T18 (add-on part). The mutation records

- **D4 was recorded as equivalent; it is killable.** Run alone on the old tests, D4 SURVIVED (so the review is right that
  only the record was wrong, not a test). New test `DeployAddon.t.sol` `test_check_refusesALineFileThatDoesNotHold18`
  writes a line file one contract short (the right Safe and Portal), checks the guard refuses it and the committed file
  passes. `_linePath()` in `script/AddonDeployBase.sol` is now `virtual` for that test's harness; no script overrides it.
  The `equivalent` note is removed from `tools/mutate/mutants-addon/deployscript.json`.
- **The summary predated D12-D23.** `docs/portal9/addon/mutation/SUMMARY.md` and `ADDON_CONTRACTS.md` §7 said 216.
  The lists held 228 before this branch; they hold 256 now: 22 new recorder mutants (R131-R152: every C1 and C4 check),
  6 new Safe feed mutants (F23-F28: every C2 check, F23 being the review's bypass itself), and 8 re-pointed where the
  lines changed (R15-R17, F14-F18). `MUTATION_COVERAGE.md` gains §8 pointing at the add-on's results.
- **Re-run:** the 38 new, changed or re-decided mutants (D4; F14-F18, F23-F28; R15-R18, R131-R152): **38 / 38 killed**,
  each kill listed in `docs/portal9/addon/mutation/SUMMARY.md`'s round 8 section. `mutate.py` makes symlinks, which this
  Windows machine refuses (WinError 1314), so it ran through a scratch wrapper that copies the two linked folders
  (`contracts-portal9/src`, `lib`, and `docs/portal9`) instead; the runner itself is unchanged. **The full 256 were not
  re-run** (about three hours here at `--jobs 2`); the other 218 mutate lines this branch did not change, but their tests
  did change, so `make addon-mutate` on CI's forge 1.7.1 is the check to run before sign-off.

## Tests run

All on this machine (Windows, forge 1.5.1; CI pins forge 1.7.1), add-on project only:

| Command (in `contracts-portal9-addon/`) | Result |
|---|---|
| `forge test --no-match-path 'test/fork/*'` before any change | 173 tests, 173 passed (after re-checking the submodules out with LF; with CRLF the three predicted-file tests fail) |
| the same at the branch head | **196 passed, 0 failed** (11 suites; 23 new tests) |
| `forge test --match-path test/unit/OutageGap.t.sol` at `90bf6508` (old recorder) | 2 passed: the before figures above |
| `forge test --match-path 'test/fork/*'` | 15 skipped: no `ADDON_FORK_RPC` (and no `ARC_RPC_URL`). Not run |
| `forge fmt --check` | clean |
| `python ../tools/mutate/mutate.py --project addon --check` (from `contracts-portal9/`) | 5 lists, 256 mutants, all valid |
| `forge build --sizes`, then `tools/check-sizes ... 24000` | OK: recorder 10,049 bytes, feed 1,793, readers 3,941 and 1,274 |
| `forge build -D warnings` | fails here, before and after this branch, on forge 1.5.1's unknown lint id `block-timestamp`; CI's forge 1.7.1 knows it. `forge build` is clean |

Outside the add-on, read-only checks of what consumes its ABI and lists (Python's `unittest`; no pytest here):

| Command | Result |
|---|---|
| `tools/portal9-eventscan`: `python -m unittest discover -s tests` | first **failed**: `solevents.SolParseError`, the recorder emits `GapRecorded` and `NamedHookPinned` and `eventscan.py` did not classify them. Fixed (below); then 81 passed |
| `tools/deploy-config`: `python -m unittest test_addon_batch test_addon_routes` | 88 skipped (they need the line's `out/`, not built here, by the memory rule) |
| `tools/mutate`: `python -m unittest test_mutate` | 13 passed, 1 error: `make_workdir`'s symlink (WinError 1314), the same at `e4a57239`; environmental |
| keeper | not run (no `node_modules` here; not installed) |

**One edit outside my folders, because my ABI change broke it:** `tools/portal9-eventscan/eventscan.py`'s
`ADDON_CLASSES` now lists `NamedHookPinned` (class `addon`, folded nowhere: it always comes with a `NamedHookSet`) and
`GapRecorded` (class `activity`, counted as `Sampled` is). Two entries, no logic. The deploy-tools agent may prefer to
fold `NamedHookPinned` into the named-hook state.

## After merging `origin/arc-chain` (`edeed02d`)

Merged clean (one auto-merge in `eventscan.py`, which keeps both rounds' entries). Re-checked against the other branches:

| Check | Result |
|---|---|
| add-on unit suite | 196 passed |
| `tools/deploy-config` `test_addon*.py` (both builds present; the line's `src` built for its ABIs only, peak 2.3 GB) | 107 run: 105 passed, 1 failure, 1 error, both not from this branch (below) |
| `tools/deploy-config` `test_verify_batch.py` | 34 passed |
| `arc_constants.addon_predicted_problems` (T11's recomputation) on the committed add-on predicted file, with the rehearsal Safe | no problems: the tools agree with the re-predicted addresses |
| keeper `tsc -p tsconfig.json` | clean |
| keeper `node --test` on the six test files naming the add-on (b18, round 8, cutover, examples, handoff-check, rehearse-p9) | 110: 108 passed, 2 failed. The same 2 fail with `arc-chain`'s ABI copies in place of mine (B8 item 1, the holder environment; B9 item 1, AF-160): not this branch |

The keeper's T6 change still calls `pokeChecked(asset, tick, maxDevTicks)` with the same signature; the re-vendored ABI
only adds entries. A median tick is still a tick, so the gap rule and the pin re-check change only when a poke stores or
refuses, never its calldata.

**Not this branch, for the tools agent:**
- `test_addon_batch.EndToEnd.test_every_op_builds_anchors_and_verifies` fails: its op list lacks round 8's new
  `correct-price` and `stop-price` (`addon_batch.OPS`). It skips without both builds, which is why it went unseen.
- `test_addon_deploy.AuditedPaths.test_a_change_to_the_addon_breaks_the_binding`: Windows only (a git temp repo under
  `core.autocrlf=true`, then `rmtree` on read-only git objects). With `core.autocrlf=false` only the `rmtree` error is left.
- `addon_batch.py:293` checks the 50% limit against `priceOf`. Since C2 the contract compares with `baselineOf`, which
  survives `clearPrice`, and refuses a second unflagged change in one block. A `correct-price` after a `clear-price`
  that the tool passes unflagged can now revert in simulation: the pre-check should read `baselineOf`.

## Closed later on `fix/r8-addon-tools` (from `arc-chain` `e4f17cd4`)

Every hand-off above except the fork suite:

- **Deploy tools:** `DEFAULT_MIN_SAMPLES` 15 with its test and README; the batches read `baselineOf` and model one change
  per block; `named-hook` and `add-feed` pre-check the C4 refusals; `correct-price` and `stop-price` run end to end. Detail
  in `FIXES_TOOLS.md`, post-merge section.
- **Keeper:** `monitor-addon.ts` has alert text for `GapInWindow` (with `readsAgainAt`, the gap's end plus the window),
  `HookCodeChanged` and `OneChangePerBlock`; `addon.ts` decodes every add-on event by name (`addonEvent`) and finds a
  poke's `GapRecorded` (`pokeGap`). New errors already decoded by name from the re-vendored ABIs. Tests:
  `keeper/test/addon-r8-contracts.test.ts`. `keeper/test/rehearse-p9.test.ts` holds the new addresses and code hashes.
- **Docs:** the site spec's add-on table holds the new addresses; this folder's `ADDON_CONTRACTS.md` gives the review
  status per the owner's ruling of 2026-11-05; `docs/portal9/SESSION_LOG.md` has the entry. Runbook §6.8 H needed one
  sentence for C2 (`FIXES_TOOLS.md`).

## Generated files

- `docs/portal9/addon/addon-predicted-addresses.anvil.json`: regenerated by `python tools/portal9-addon-deploy predict`.
  All four addresses moved (`ADDON_CONTRACTS.md` §6). There is no production `addon-predicted-addresses.json` yet.
- `keeper/abi/addon/*.json`: regenerated from `contracts-portal9-addon/out/<Name>.sol/<Name>.json` `.abi` with the same
  formatting as B18 (`json.dumps(abi, indent=1)` plus a newline: the two readers' files came out byte-identical, which
  checks the method). The recorder's and the feed's files gained entries only. `SOURCE.json` records the commit.

## Left open and handed off

- **Deploy tools:** `addon_batch.py` `DEFAULT_MIN_SAMPLES` 10 to 15 and its test and README (C1). The batch pre-checks do
  not yet mirror the new contract refusals (`--op named-hook`: swap callbacks, no code; `--op add-feed`: a dynamic-fee key
  on a named hook; `--op set-price`: `OneChangePerBlock`, and the limit now against `baselineOf`, not `priceOf`). The
  contract refuses all of them, so a missed pre-check costs a refused simulation, not a wrong state.
- **Keeper:** decode the new errors (`GapInWindow`, `HookCodeChanged`, `OneChangePerBlock`, ...) and events
  (`GapRecorded`, `NamedHookPinned`) in `monitor-addon.ts`; after an outage a feed now reads again one window after the
  keeper's return, not at `minSamples`. `keeper/test/rehearse-p9.test.ts` holds the old predicted addresses.
- **Docs and site text:** W1 (C2, text above). `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` holds the old predicted
  addresses. The runbook's §6.8 H (C3, text above). The root and `docs/portal9/SESSION_LOG.md` were not touched by this
  branch; the coordinator adds the session entry at merge (`SESSION_LOG_ADDON.md` has this branch's own entry).
- **Not run:** the fork suite (`make addon-test-fork` needs `ADDON_FORK_RPC`, a loopback anvil with the line deployed;
  neither it nor `ARC_RPC_URL` was set). Its edits (MIN_SAMPLES 15, case (h)) compile but are unexecuted.
- **Any change on this page needs the re-test round before mainnet use (T1).**
