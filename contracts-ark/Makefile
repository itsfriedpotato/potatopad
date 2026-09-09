.PHONY: setup build test test-fork fmt clean census prove prove-hooked verify verify-full anchors keeper frozen

# Dependencies are gitignored (see .gitignore). Versions are pinned so both
# toolchains in this monorepo agree on bytecode: OZ 5.6.1 is the same version
# contracts/package.json uses.
# 🔴 forge-std IS NOW PINNED TOO, AND THE REASON IT WAS NOT IS WORTH KEEPING.
# The audit measured what an unpinned forge-std can actually move: of the 51
# contracts under src/ and script/, FOUR carry it in their compiled metadata and
# all four are under script/ - ZERO under src/. So it cannot move a deployed
# contract's bytecode or a hook address, which is why this went unnoticed. What
# it CAN move is what `make test` means between two machines, and that is enough:
# a cheatcode whose behaviour changed between releases is a green suite here and
# a red one on the reviewer's clone with no diff to point at. v1.16.2 is the
# version this tree was measured against - the tag was checked to exist and
# resolve before it was written down, not assumed from the installed
# package.json.
setup:
	forge install foundry-rs/forge-std@v1.16.2 --no-git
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
#
# 🔴 THE LIBRARY PIN WENT 7 -> 8 ON THIS BRANCH, AND THE REASON FIRST RECORDED
# FOR IT NAMED THE WRONG LIBRARY. c438f8f said the eighth was `ArgusV4HookFlags`
# (declared inside `src/ArgusV4TaxHook.sol`) and dated it to 7dbed1b. Measured
# instead, by running this census either side of the transition:
#
#   19f8142   7 libraries   161 paths   43 untested   pin 7 -> exit 0   GREEN
#   e5ab247   8 libraries   161 paths   43 untested   pin 7 -> exit 2   RED
#
# `ArgusV4HookFlags` is in BOTH of those and was already the SEVENTH - af9fa26,
# the commit that wrote `--expect-libraries 7`, counted it and exited 0. The
# EIGHTH is `ArgusV4Curve`, added by e5ab247 as `src/libraries/ArgusV4Curve.sol`
# to buy EIP-170 headroom back off the Portal. That commit did not touch this
# file, so `make census` has been RED on arc-chain since 2026-09-07 and every
# branch cut after it inherits the red. This branch is not where the 8th library
# arrived; it is only where someone read the failure.
#
# BUMPING IS CORRECT ONLY BECAUSE THE EXTRACTION BLINDED NOTHING, AND THAT IS
# THE MEASUREMENT THE PIN EXISTS TO FORCE. `ArgusV4Curve` is `public pure`
# arithmetic containing no send: paths 161 -> 161 and untested 43 -> 43 across
# e5ab247, where the `ArgusV4DevBuy` extraction described above deleted NINE
# paths in one commit and said nothing. A library ARRIVING is the mirror of the
# event this pin was built for, and the answer to it is to look first and
# re-state the number second - in that order, which c438f8f did not do.
#
# 🔴 `--expect-untested` IS 41, AND IT IS 41 FOR **TWO** ROWS, ONLY ONE OF
# WHICH IS THIS BRANCH'S. An earlier revision of this comment said "43 -> 42 FOR
# ONE ROW AND ONE ROW ONLY" and it was right about the merge-base it was written
# against (3526a8c) and wrong the moment PR #32 landed and this branch was
# rebased onto 7a0cf93. The number is written here as a SET so that the next
# person can tell which departure was whose:
#
#   3526a8c   merge-base            8 lib   162 paths   43 untested
#   7a0cf93   arc-chain (post #32)  8 lib   161 paths   42 untested
#   HEAD      this branch           8 lib   160 paths   41 untested
#
#   43 -> 42  `ArgusV4HookedSplitter._net (via:_pushToken)` LEAVES. NOT OURS -
#             daaa586 pays the treasury in USDC and never in the launched token,
#             so the token-side push to the treasury no longer exists. arc-chain
#             did not restate its own pin, and could not have noticed: its
#             library pin exits FIRST, so its `--expect-untested 43` has not
#             executed once since 2026-09-07.
#   42 -> 41  `ArgusV4HookedSplitter._allocate (via:_pushQuote)` LEAVES. OURS -
#             `_pushQuote(creator, ...)` became `_accrueQuote`.
#
# NOTHING ARRIVES in either step, and that is checked at the level that matters.
# A COUNT CANNOT TELL A REMOVED SEND FROM A BLINDED ONE - that is exactly how
# `ArgusV4DevBuy` deleted nine paths while this number went DOWN - so both
# transitions were diffed over the FULL 162/161/160-row path table, not over the
# untested count. Each removes EXACTLY ONE row, it is the same row that left the
# untested list, and no other row changed verdict. A blinding shows up as paths
# falling faster than untested; here they fall together, one for one.
#
# 🔴 AND THE ROW THE PRIOR PASS NAMED WAS THE WRONG ONE.
# `ArgusV4Portal.launch (via:_devBuy)` was reported as "the 42nd path, added when
# the dev buy landed". It is neither. It is present in ALL FIVE censuses run for
# this question - 19f8142, e5ab247, 3526a8c, 7a0cf93 and HEAD - so it never
# arrived and has never left; the same grep that returns 0 for it returns the two
# rows above, which is the control that makes that absence-of-movement a
# measurement. It is UNEXAMINED rather than a gap: the send behind it REVERTS
# (`RefundFailed`), the census rates that send itself SAFE ("failure reverts; the
# EVM rolls the writes back"), and the `via:` row is the CALLER's view, where the
# failure branch sits inside the callee and there is no commit block to compare.
# All three `RefundFailed` sites - ArgusV4Portal.sol:1217, ArgusV4DevBuy.sol:113,
# ArgusPortal.sol:787 - carry a test.
#
# 🔴 WHAT THIS EPISODE SAYS ABOUT THE PIN'S SHAPE, WHICH IS THE PART THAT
# WILL RECUR. Two branches removed one untested path each, independently, and
# neither could see the other's. Whichever merged last would have restated this
# number over the other's undeclared change and printed green. The count is the
# wrong shape for this gate; the census should assert the SET of untested rows
# against a checked-in list, so that a removal has to be named to pass and an
# arrival cannot be cancelled out by a departure. Recorded, not built here.
census:
	forge build --ast --force --skip 'test/**'
	node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-libraries 8 --expect-untested 41

# PROVE THE INSTRUMENTS, NOT THE CODE. ELEVEN cases against the census (ten
# transient mutations plus the committed tree as a green baseline) and SEVENTEEN
# against the test suite, each asserting the verdict it must produce. The
# provers print their own totals - read those, not this comment. This sentence
# said "six" against a suite that had ten, which was the count-drift class
# written into the very change that fixed the previous instance of it; it then
# said "seven" against a suite that had eleven, which is the SAME sentence
# drifting a SECOND time. It is corrected again here and it will drift again,
# which is why the provers print it and why the pins the census prover uses are
# now parsed out of THIS FILE rather than retyped in that one.
#
# TWELVE -> SEVENTEEN is the FOURTH revision of that number and the first one
# whose author put the five new cases there. `claim(address)` on the hooked
# splitter added CF1-CF5, one per line the change added or moved: who gets paid,
# revert-not-park, the shared reentrancy guard, full gas, and the accounting
# release. Read the prover's own total, not this sentence.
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
#
# 🔴 `prove-blob-mutants.mjs` IS THE FOURTH ENTRY AND IT WAS IN NO TARGET AT ALL.
# AUDIT F-2: it was not in `prove`, not in `verify`, not in `anchors`, and this
# repository has no CI runner - so the only instrument covering the hook store's
# two constructor guards was run by nobody. Twelve cases, ONE MINUTE AND TWENTY
# SECONDS measured on this tree, no fork and no RPC.
#
# WHY IT IS HERE AND NOT IN `verify`, since the cost would allow either: it
# EDITS `src/ArgusV4HookedPortal.sol` transiently, and `verify` is the target a
# reviewer runs while a change is being written. That is the same reason the
# census prover sits here rather than there, and it is a convention worth
# keeping rather than an accident. The guards themselves ARE inside `verify`,
# by a different route: `test/PortalHookStoreGuards.t.sol` runs in `make test`
# and its MA1-MA5 anchors are checked by `make anchors`.
#
# 🔴 `prove-nonce-mutants.mjs` IS THE FIFTH ENTRY AND IT IS HERE BECAUSE ITS
# EVIDENCE EXISTED IN A COMMIT MESSAGE AND NOWHERE ELSE. The two F-3 instruments
# - `test/VerifyNonceLedger.t.sol` and `test/fork/VerifyLockerNonce.t.sol` - were
# shown to go red under mutation from a THROWAWAY harness. Prose about a
# measurement is not a measurement anybody else can make, and this is the exact
# shape `make anchors` exists to refuse one level down.
#
# ONLY ITS UNIT LANE RUNS HERE, AND THAT IS DELIBERATE. U1-U5 score against
# `VerifyNonceLedgerTest`, which needs no RPC and no fork. F1-F8 score against
# `VerifyLockerNonceTest`, which needs a live Arc fork and a full launch per
# case; they are behind `--fork` and are NOT in `verify` or `verify-full`, which
# is how `prove-hooked-mutants.mjs` is treated for the same reason - it has its
# own `prove-hooked` target below and is in neither gate. The extra reason
# here is measured rather than inherited: `rpc.arc-scan.org` answers
# `edge_rate_limited` under repeated fork instantiation, every test in the suite
# then fails on fork setup, AND THAT IS INDISTINGUISHABLE FROM A MUTANT NOTHING
# CATCHES unless something looks for it. The prover refuses on that signature
# rather than scoring it - but a make target should not be one endpoint's bad
# minute away from red either way.
#
# 🔴 `prove-pointer-mutants.mjs` IS THE SIXTH ENTRY AND IT ARRIVED WITH THE
# PORTAL'S ADMIN. Fifteen cases, every one of them a REFUSAL on the authority
# surface - the admin gate, the twelve-hour delay, the ratchet, the candidate
# checks and the hook-blob submission path. A refusal suite is the easiest kind
# to write vacuously, so this is the instrument that says the twenty-eight greens
# in `PortalSettablePointersTest` are about the gates rather than about a Portal
# that reverts one line later for a different reason.
#
# IT IS IN THIS LANE AND NOT IN `verify` FOR THE REASON EVERY ENTRY HERE IS: it
# EDITS `src/ArgusV4HookedPortal.sol` transiently. No fork and no RPC; it runs
# fifteen unit suites, which is seconds rather than the several hours
# `prove-hooked-mutants.mjs` costs.
#
# 🔴 TWO OF ITS CASES ARE THERE BECAUSE THE FIRST DRAFT OF EACH SURVIVED, and
# both survivals are recorded in the manifest's own `note` rather than deleted:
# MS9's zero-address deletion is caught only because the test names a SELECTOR
# (the F-5 code check throws a different error one line down), and MS13's
# empty-blob deletion needed a second edit because two independent guards refuse
# that condition. A mutant that does not kill is evidence about the code, not a
# case to quietly drop.
#
#   node tools/nonce-ledger/prove-nonce-mutants.mjs --fork    # the other lane
prove:
	node tools/lib/prove-private-artifacts.mjs
	node tools/remediate-v4-token/prove-ordering-census.mjs
	node tools/remediate-v4-token/prove-tests-go-red.mjs
	node tools/blob-extraction/prove-blob-mutants.mjs
	node tools/nonce-ledger/prove-nonce-mutants.mjs
	node tools/settable-pointers/prove-pointer-mutants.mjs

# ------------------------------------------------------- prove-hooked --
# THE 82-CASE FORK MUTATION PROVER, WHICH UNTIL NOW HAD NO NAME TO TYPE.
#
# 🔴 THE REASON THIS TARGET EXISTS IS A MEASUREMENT, NOT TIDINESS. Two of its
# mutants - MW5 and MW6, on the anti-snipe hook's rounding boundary and its
# zero-tax early return - DID NOT COMPILE, and had not compiled for their whole
# life. The harness is careful enough to distinguish a non-compiling mutant from
# a weak test, so the information was there in its output the entire time and
# nothing read it, because there was no target to type. `make anchors` cannot
# see it either: it checks that every anchor occurs exactly once and every named
# verdict resolves to a declared test, and both are true of a mutant whose
# REPLACEMENT text does not compile. This is `frozen`'s own comment again -
# "AN UNRUN GATE IS NOT A GATE, AND ITS PIN WILL ALWAYS BE STALE."
#
# 🔴 IT IS DELIBERATELY NOT IN `verify` OR `verify-full`, AND THAT IS NOT AN
# OVERSIGHT TO CORRECT. It needs an ARC_RPC_URL, it mutates tracked sources, and
# it runs for HOURS. `verify-full` promises 97 seconds and no RPC; folding this
# into it would make the pre-PR gate something nobody runs, which is how a gate
# stops being one. Run it deliberately, before a release and after any change to
# the hooked line.
#
# 🔴 `forge build` FIRST, AND IT IS NOT OPTIONAL. Several tests read `out/` by
# LITERAL path while this prover redirects artifacts to `out-mutants/`, so on a
# tree that has never been plainly built those tests revert on a missing file
# and are scored as weak. An audit nearly reported one of them as a regression
# for exactly this reason. `--only=ID[,ID]` runs a subset.
prove-hooked: build
	node tools/hooked-line/prove-hooked-mutants.mjs

# ARE THE MUTANTS STILL AIMED? Seconds, no forge, no fork, no RPC. Asserts every
# anchor in all SEVEN mutation manifests occurs EXACTLY ONCE in its target file,
# and - since the blob-extraction remediation - that every test each mutant is
# GRADED AGAINST still exists.
#
# 🔴 THE SECOND HALF WAS ADDED BECAUSE THE FIRST HALF WAS ONLY HALF THE ROT.
# `make anchors` reported four rotted anchors, all aimed at
# `src/ArgusV4HookedPortal.sol`. Measured when the verdict check was written: 20
# of 278 named verdicts across the JSON manifests resolved to no test at all,
# including ALL SEVEN of MN1-MN7 - three of which had live anchors and were
# scored against tests deleted three commits earlier. `--match-test` on a name
# matching nothing runs zero tests and exits 0, so those three were invisible to
# every check in this repository. The count is 270 anchors and 349 verdicts
# across EIGHT manifests - and it read 254/325/SEVEN until
# `tools/settable-pointers/mutants.json` arrived with the Portal's admin surface
# (16 anchors, 24 verdicts). MEASURED on this tree, not carried over from either
# side of any merge; the pair the tool PRINTS is the one to read. THE ANCHOR NUMBER IS THE THIRD DRIFT OF
# THIS SENTENCE AND THE FIRST ONE NEITHER BRANCH COULD HAVE AVOIDED: an earlier
# revision wrote 199/339 against a Makefile that also carried its own
# hooked-line manifest; this branch then measured 198/325 over six manifests
# WITHOUT the keeper's, while #37 measured 243/304 over six WITHOUT the
# nonce-ledger's. Both were true where they were written. The union is
# 198 + 56 = 243 + 11 = 254, which reconciles from either side and is the only
# reason to believe it.
#
# 🔴 AND 325 SURVIVING IS A COINCIDENCE, NOT A CONFIRMATION. The verdict count
# is unchanged from this branch's own figure only because
# `tools/keeper/prove-guards.mjs` declares no structured test names and
# contributes ZERO verdicts - #37's 304 is the number that moved. A figure that
# happens to still be right is not evidence the sentence was, so read the pair
# the tool PRINTS, not this one. Both are zero-tolerance.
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

# THE FROZEN-BYTECODE GATE. Builds four worktrees and compares compiled code
# regions: ten frozen contracts against a pinned baseline, and `ArgusV4TaxHook`
# against a hard pin on its current intended state. Two positive controls
# perturb a real function - not a comment - and require the comparison to move.
#
# 🔴 THIS TARGET EXISTS BECAUSE THE SCRIPT WAS IN NO TARGET AND WENT RED FOR
# FOUR COMMITS WITH NOBODY LOOKING. `tools/hooked-splitter/audit-frozen-bytecode.sh`
# has printed, on failure, "If this moved deliberately, advance the pin above IN
# THE SAME COMMIT" since it was written. Four deliberate hook changes - e5ab247,
# 6cb6176, 87138d9, 2419510 - each moved the hook, each advanced the OTHER pin
# (`test/HookCreationCodePin.t.sol`, which `make test` runs), and none advanced
# this one. That is not four lapses of attention. `make verify` ran everything
# those authors ran, this file was in none of it, and the only way to see the
# failure text was to type the script path by hand. AN UNRUN GATE IS NOT A GATE,
# AND ITS PIN WILL ALWAYS BE STALE.
#
# WHY IT IS NOT IN `verify`, AND THE COST IS THE WHOLE REASON: it does five
# `forge build`s, four of them in fresh `git worktree`s with their own `out/`.
# MEASURED ON THIS TREE, warm compilation cache, macOS: `make frozen` 21 s
# standalone; `make verify` 79 s; `make verify-full` 97 s - so this costs +18 s
# on top of the loop most days. A COLD CLONE PAYS A FULL BUILD PER WORKTREE and
# that number is not measured here. `verify` is the target a reviewer runs while a
# change is being written, and it must stay in the seconds-to-a-minute band or
# it stops being run - which is how this file got here in the first place.
#
# IT IS NOT LISTED UNDER `prove` EITHER, AND THAT IS A DELIBERATE READING OF
# WHAT `prove` MEANS. `prove` is the tree-MUTATING lane: every entry there edits
# `src/` transiently and its comment says do not run anything else against the
# tree while it runs. This script mutates only its own throwaway worktrees and
# leaves `src/` untouched, so it is safe to run beside anything - it belongs
# with the read-only gates, not with the mutators. It also renders a verdict
# about `src/` rather than about an instrument, which is the other half of what
# separates the two lanes.
frozen:
	bash tools/hooked-splitter/audit-frozen-bytecode.sh

# What a reviewer should run. NOTE: this repo has NO CI RUNNER - there is not a
# single workflow file outside vendored lib/ - so nothing runs this
# automatically. "It runs in CI" means "it runs here, when someone types it".
#
# `anchors` is FIRST and that is deliberate. It is the cheapest thing here by
# three orders of magnitude, and a rotted anchor makes every mutation result
# downstream of it a smaller number that still reads as a pass.
# `keeper` sits between `census` and `test` because it needs neither forge nor a
# fork, so it fails in seconds rather than after the suite.
#
# ---------------------------------------------------------------------------
# WHICH TARGET IS WHICH. `verify` IS THE FAST LOOP. `verify-full` IS THE PRE-PR
# GATE. RUN `verify-full` BEFORE OPENING OR UPDATING A PULL REQUEST.
# ---------------------------------------------------------------------------
# `verify`      - the edit loop. Cheap enough to run on every save. Deliberately
#                 does NOT build worktrees and does NOT need an RPC.
# `verify-full` - everything `verify` does, plus `frozen`. This is the one whose
#                 green a reviewer is entitled to read as "no frozen contract
#                 moved and the hook is the hook we mean". Measured 97 s warm
#                 against `verify`'s 79 s.
#
# NEITHER RUNS FORK TESTS. `test` is `forge test --no-match-path 'test/fork/*'`,
# so `test/fork/` is outside BOTH targets and needs `make test-fork` and an
# `ARC_RPC_URL`. Nor do they run `prove` (tree-mutating, minutes) or the
# `--fork` lanes of the mutant provers. Say "verify-full is green" and mean
# exactly that; it is not "everything is green".
#
# DO NOT RUN `verify-full` UNDER `make -j`. Both halves invoke `forge build`
# against the same `out/`, and make's default sequential ordering is the only
# thing keeping them apart.
verify: anchors census keeper test

verify-full: verify frozen

fmt:
	forge fmt

clean:
	forge clean
