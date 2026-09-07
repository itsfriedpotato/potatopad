.PHONY: setup build test test-fork fmt clean census prove verify anchors

# Dependencies are gitignored (see .gitignore). Versions are pinned so both
# toolchains in this monorepo agree on bytecode: OZ 5.6.1 is the same version
# contracts/package.json uses.
setup:
	forge install foundry-rs/forge-std --no-git
	forge install OpenZeppelin/openzeppelin-contracts@v5.6.1 --no-git
	forge remappings > remappings.txt

build:
	forge build

# Unit tests only. No RPC needed.
test:
	forge test --no-match-path 'test/fork/*'

# Fork tests against live Arc mainnet. Needs ARC_RPC_URL (see .env.example).
#
# ---------------------------------------------------------------------------
# WHY `-j 4` IS HERE. IT DOES NOTHING ON A WARM CACHE AND IT IS NEARLY THE WHOLE
# DIFFERENCE ON A COLD ONE. READ BOTH HALVES BEFORE DELETING IT.
# ---------------------------------------------------------------------------
# THE FAILURE IT IS AIMED AT IS THE ENDPOINT, NOT THIS REPO. Under load
# `rpc.arc-scan.org` answers with Cloudflare's
#   HTTP 429 ... "reason":"edge_rate_limited","retry_after_seconds":1,"scope":"client"
# which foundry surfaces as `[FAIL: EVM error; database error: failed to get
# account for 0x...]` or as a `vm.createSelectFork` that cannot instantiate.
# `scope: client` is the endpoint saying it is throttling US, by request rate.
# `-j` is the only knob here that bounds how many forks are instantiated at once,
# so it is the only one that bounds that rate.
#
# MEASURED 2026-09-06 on this tree (macOS, 10 logical cores). Cache state means
# `~/.foundry/cache/rpc/5042`; the cold rows were produced with
# `--no-storage-caching`, which forces every SLOAD to the network:
#
#   WARM, default parallelism   6 runs, ALL GREEN,           15-28 s
#   WARM, -j 4                  3 runs, all green,           21-38 s
#   COLD, default parallelism   218 rate-limit responses, 204 passed / 110 FAILED,
#                               and 147 of 462 tests NEVER RAN (suite died in setUp)
#   COLD, -j 4                  9 rate-limit responses, 459 passed / 3 failed,
#                               all 462 ran
#
# So: on a warm cache the default is NOT flaky and `-j 4` is about 50% SLOWER, and
# on a cold cache `-j 4` turns 110 failures into 3 and 68% coverage into 100%. It
# is here for the fresh clone, the new machine and the runner with no cache - not
# for the developer who runs this every day, who pays for it and gets nothing.
#
# 🔴 WHAT WAS INHERITED WITH THIS FLAG AND IS *NOT* MEASURED HERE: "at default
# parallelism three runs gave 495/506/509 of 516 with 8/11/2 failures; -j 4 is
# 516/516 and also the fastest configuration, 50 s against 65-101 s." Neither half
# of that reproduced on this branch. Do not re-derive it and treat it as measured;
# the table above is what this repository can show.
#
# LIMITS, so the table is not over-read: the cold rows are ONE summary-bearing run
# each, and a second cold `-j 4` run produced 109 rate-limit responses against this
# one's 9 - the rate-limit COUNT varies a great deal at fixed settings. And `-j`
# cannot help at all against a SECOND `forge` process: `scope: client` is per
# client, across processes, so two clones running fork tests at once will still
# rate-limit each other however this is set. Deleting this flag is a supported
# decision if the warm-cache cost matters more than the cold-cache coverage.
test-fork:
	forge test --match-path 'test/fork/*' -j 4

# ---------------------------------------------------------------- census --
# THE ORDERING AND RESTORATION CENSUS. Decides, from the compiled AST and for
# EVERY contract under src/ (discovered, not listed), whether each marker clear
# sits before or after its external send, and whether every field committed
# before a non-reverting send is restored when that send fails.
#
# `--ast` is not optional and `--force` is not paranoia: a plain `forge build`
# strips the AST out of the artifacts it rewrites, and an incremental build will
# not put it back for a source that has not changed. The census would then see
# fewer contracts than exist, so `--expect-contracts` makes that a hard error
# instead of a green run.
#
# `--expect-untested` is the second pin and it exists because `TOTAL VIOLATIONS:
# 0` was the whole summary while 16 of 76 paths - both permissionless payout
# entry points on each tracker and all four `collect` paths on both fee lockers,
# i.e. the fee harvest - were never compared against a failure path at all and
# printed as `ok`. UNTESTED is a limit of the instrument, not a verdict on the
# code, so it is disclosed and pinned rather than failed on per row. It catches
# a NEW unexamined path; it does NOT catch a defect placed on one of the 16.
# The two pins moved 10 -> 14 and 16 -> 27 when the HOOKED LINE landed
# (`ArgusV4TaxHook`, `ArgusV4HookedSplitter`, `ArgusV4HookedLocker`,
# `ArgusV4HookedPortal`). Both numbers are raised deliberately and the eleven new
# UNEXAMINED paths are enumerated in `ARGUS_V4_HOOKED_LINE_REPORT.md` §11 rather
# than absorbed silently - they are all on the splitter's and hooked locker's
# payout paths, which is the same class the original 16 covers, and UNTESTED is a
# limit of this instrument rather than a verdict on the code. TOTAL VIOLATIONS
# stayed 0 across the change.
#
# 27 -> 41 with the VALUE-MODEL REWORK. 18 paths added, 4 removed
# (`_routeQuote` and `_routeToken` no longer exist), diffed against HEAD rather
# than inferred from the totals, and enumerated in
# `ARGUS_V4_HOOKED_SPLITTER_REWORK.md` §9. They are the netting swap
# (`_net`, `distribute`), the principal delivery (`_deliverPrincipal`,
# `addLiquidity`, `_increase`, `_arm`, `_disarm`, `_pull`) and the reordered
# `_allocate`. TOTAL VIOLATIONS stayed 0, and one violation WAS raised on the
# first draft of `_allocate` and fixed by reordering rather than by moving the
# pin - §9 records it.
#
# 🔴 41 -> 43, AND A THIRD PIN, WITH THE LIBRARY BLIND SPOT. Two separate
# things moved the number and they are recorded separately, because raising the
# pin off the loud one alone is what would have closed the ticket and left the
# hole. Full write-up: `CENSUS_LIBRARY_BLINDSPOT.md`.
#
#   +1  `ArgusV4Portal.launch (via:_devBuy)` - the v4 HOOKLESS Portal's opening
#       buy, added by 5efe9c0, which touched no line in this file. NAMED BY
#       CONTRACT deliberately: `ArgusPortal.launch (via:_devBuy)` is the v3
#       Portal's and has been inside this count since before it was set to 41,
#       so pinning off the phrase "launch via:_devBuy" pins the wrong path.
#       Established from the graph: `ArgusPortal._devBuy` exists at 34458fe,
#       an ancestor of 3ab6929 which set 41; `ArgusV4Portal._devBuy` arrives at
#       5efe9c0, which is not.
#
#   +1  `ArgusV4HookedPortal.launch (via:ArgusV4DevBuy.devBuy)` - the SHIPPING
#       Portal's opening buy, which the census could not see at all. 897df6a
#       moved it into an external library for EIP-170 headroom and NINE PATHS
#       LEFT THE CENSUS (160 -> 151) with nothing to say so. It is UNEXAMINED
#       rather than a violation for the same reason the other 42 are: the
#       failure branch is inside the callee, so there is no branch here to
#       compare a commit block against.
#
# The other EIGHT paths that came back are inside `ArgusV4DevBuy` itself and
# are all SAFE, so they raise `paths total` (152 -> 161) and not this number:
# `devBuy` external:unlock / external:safeTransfer / lowlevel:call,
# `unlockBody` external:sync / external:safeTransfer / external:settle /
# external:take, and `_swap` external:swap.
#
# `--expect-libraries` is a THIRD pin rather than a widening of the first.
# Folding libraries into `--expect-contracts` would let a library appear and a
# contract vanish in the same commit and still print green - and keeping the
# contracts pin at 14 across this change is the cheapest evidence that adding
# library coverage disturbed nothing that already worked. The row-by-row diff
# is in the write-up: 0 verdicts changed, 0 rows removed, 9 rows added.
census:
	forge build --ast --force --skip 'test/**'
	node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-libraries 7 --expect-untested 43

# PROVE THE INSTRUMENTS, NOT THE CODE. ELEVEN cases against the census (ten
# transient mutations plus the committed tree as a green baseline) and TWELVE
# against the test suite, each asserting the verdict it must produce. The
# provers print their own totals - read those, not this comment. This sentence
# said "six" against a suite that had ten, which was the count-drift class
# written into the very change that fixed the previous instance of it; it then
# said "seven" against a suite that had eleven, which is the SAME sentence
# drifting a SECOND time. It is corrected again here and it will drift again,
# which is why the provers print it and why the pins the census prover uses are
# now parsed out of THIS FILE rather than retyped in that one.
#
# 🔴 `make prove` WAS 0/7 ON THE CENSUS UNTIL 2026-09-07 and nothing said so,
# because `prove-ordering-census.mjs` carried its own `EXPECT_CONTRACTS = "10"`
# long after this file moved to 14: every case ran a census that exited 2 before
# reporting anything, and four of the seven FAIL lines read "RED-WRONG-REASON",
# which reads as the census firing and naming the wrong field rather than as it
# never firing at all. The four library cases (L1-L4) were added at the same
# time as library coverage; L1 is the one that matters, because the first draft
# of that coverage PASSED it while printing SAFE over a planted defect.
# Mutates src/ transiently - DO NOT run anything else against the tree while
# this is running.
# `prove-private-artifacts.mjs` is FIRST and is the odd one out: it proves the
# ISOLATION the other two run under, not a verdict about `src/`. Five cases,
# including the two controls that matter - that the refusal branch actually
# refuses, and that the "repo out/ untouched" fingerprint can SEE a write, so its
# green is not vacuous. It builds into `out-prove-lib/`, which `.gitignore`
# covers, and asserts this repo's own `out/` is byte-identical afterwards.
prove:
	node tools/lib/prove-private-artifacts.mjs
	node tools/remediate-v4-token/prove-ordering-census.mjs
	node tools/remediate-v4-token/prove-tests-go-red.mjs

# ARE THE MUTANTS STILL AIMED? Seconds, no forge, no fork, no RPC. Asserts every
# anchor in all three mutation manifests occurs EXACTLY ONCE in its target file.
#
# 🔴 THIS EXISTS BECAUSE THE GUARD FOR IT WAS ALREADY WRITTEN AND NEVER RAN.
# `prove-hooked-mutants.mjs` does `if (n !== 1) throw`, and it has never caught
# an instance, because reaching that line means running a several-hour fork job
# that nobody runs after an ordinary source edit. Four anchors rotted on this
# repo in a single day and every one was found by hand. The assertion is the
# same; what changed is that it now costs nothing, so it can sit in `verify`
# where the several-hour job never can.
#
# Zero occurrences is a mutant that is not applied at all. MORE than one is
# worse: both harnesses mutate with String.replace, which takes the first match,
# so the mutant still runs, still goes red, and is no longer testing what it
# names. It distinguishes both from a CRLF source, which reads exactly like rot
# and has a different fix. `--self-test` plants all three and requires a red.
anchors:
	node tools/hooked-line/prove-mutant-anchors.mjs

# THE KEEPER, AND WHY IT IS IN `verify` RATHER THAN BESIDE IT.
#
# `test` is `forge test`, so until 2026-09-07 the entire keeper was outside the
# gate: 56 tests and two provers that nobody's `make verify` ever ran.
#
# 🔴 THAT IS BACKWARDS, AND MEASURABLY SO. The keeper is the ONE component in
# this program where the test-double defect class actually happened. Its section
# 9 refusal probed `rewardMode()` on a tracker that exposes `mode()`; the probe
# reverted, the keeper took the branch that does NOT refuse, and four tests, one
# mutant and one human review all passed - every one of them against a
# hand-written fake answering a selector the real contract does not have. A
# census of 206 Solidity doubles on the mainline and 219 on the hooked line
# found ZERO such divergences, because a Solidity double reaches production
# through a declared interface and that interface constrains the real contract
# too. The keeper is JavaScript with no compiler in between. There is no
# interface to be wrong.
#
# So the component with the weakest structural guarantee was the one with no
# tests in the gate. `prove-rpc-fakes.mjs` is what replaced the missing compiler:
# every answered selector must exist on the compiled artifact and every declared
# revert must not. `prove-guards.mjs` addresses tests by NAME, which is what
# makes it the proof that a refactor did not quietly change what they mean.
keeper:
	node tools/keeper/keeper.test.mjs
	node tools/keeper/prove-rpc-fakes.mjs
	node tools/keeper/prove-guards.mjs

# What a reviewer should run. NOTE: this repo has NO CI RUNNER - there is not a
# single workflow file outside vendored lib/ - so nothing runs this
# automatically. "It runs in CI" means "it runs here, when someone types it".
#
# `anchors` is FIRST and that is deliberate. It is the cheapest thing here by
# three orders of magnitude, and a rotted anchor makes every mutation result
# downstream of it a smaller number that still reads as a pass.
# `keeper` sits between `census` and `test` because it needs neither forge nor a
# fork, so it fails in seconds rather than after the suite.
verify: anchors census keeper test

fmt:
	forge fmt

clean:
	forge clean
