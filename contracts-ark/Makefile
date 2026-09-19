# `keeper` was missing from this list and has been since it was written. It is
# added here rather than silently: a phony target that is not declared works
# until the day a file of that name appears, and `keeper/` is a plausible
# directory name in a repo that already has `tools/keeper/`.
#
# The list is the UNION of both sides of the settable-pointer merge: that branch
# added `verify-full` and `frozen`, arc-chain added `fork-preflight` and
# `verify-no-rpc`, and dropping either set would leave a declared-phony gap of
# exactly the kind the paragraph above is about.
.PHONY: setup build test test-fork fork-preflight fmt clean census prove prove-hooked verify \
        verify-no-rpc verify-full anchors keeper keeper-suite keeper-fakes keeper-guards \
        frozen ci-shards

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
#
# THE RETRY IS NOT HERE AND THAT IS DELIBERATE. `.github/workflows/contracts-ark.yml`
# retries this target, at most twice, and ONLY when the output carries the
# endpoint's signature. A retry belongs on the always-cold runner and not in the
# target a developer types, because a target that re-runs itself cannot be told
# apart from one that passed, and the table above says the rate-limit count
# varies 9 against 109 at fixed settings - which is exactly the condition under
# which "run it again" quietly becomes the test strategy.
test-fork: fork-preflight
	forge test --match-path 'test/fork/*' -j 4

# ------------------------------------------------------- fork preflight --
# MILLISECONDS, AND IT EXISTS SO THAT A CONFIGURATION MISTAKE DOES NOT ARRIVE
# DRESSED AS 930 CODE FAILURES. With no `ARC_RPC_URL` every fork test dies in
# `setUp` on `vm.envString`, `-j 4` multiplies that into a wall of identical
# reverts, and in `verify` it lands AFTER the census has spent two and a half
# minutes on a forced build to learn nothing.
#
# 🔴 IT CHECKS BOTH PLACES, AND ONE THAT CHECKED ONLY THE SHELL WOULD BE WORSE
# THAN NO PREFLIGHT AT ALL. foundry loads `.env` from the project root itself,
# so a value reaching `vm.envString` does NOT imply it is exported here: on this
# machine the fork lane runs green while `echo $ARC_RPC_URL` prints nothing.
# Refusing that tree would be a false red on a working configuration, which is
# the same class of defect as the green gate this item is closing, pointed the
# other way.
#
# It reads whether the variable is SET, never what it contains, so nothing in
# `.env` is echoed. See `.env.example` for the endpoints.
fork-preflight:
	@if [ -n "$$ARC_RPC_URL" ]; then exit 0; fi; \
	if grep -qE '^[[:space:]]*ARC_RPC_URL[[:space:]]*=[[:space:]]*[^[:space:]#]' .env 2>/dev/null; then exit 0; fi; \
	echo "ARC_RPC_URL is set in neither this shell nor ./.env."; \
	echo ""; \
	echo "  The fork lane is 930 of this repository's 1,565 tests. Without an"; \
	echo "  endpoint the gate cannot see test/fork/* at all, and that hole is"; \
	echo "  what let AuditHookedPortalStrandedCostTest.test_V3 sit red on"; \
	echo "  arc-chain across four recorded readings while 'make verify' exited 0."; \
	echo ""; \
	echo "  export ARC_RPC_URL=...        # endpoints are listed in .env.example"; \
	echo "  make verify-no-rpc            # the gate WITHOUT the fork lane, 635 of 1,565"; \
	exit 1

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
#
# 🔴 14/8/41 -> 24/9/80, AND TWO LINES MOVED IT, NOT ONE. The number is written
# as TWO GROUPS so neither is absorbed into the other. Measured on
# `feat/portal7`, forge 1.5.1-stable, `forge build --ast --force`:
#
#   pins here       14 contracts   8 libraries   41 untested
#   arc-chain       18             9             54     220 paths   0 violations
#   feat/portal7    24             9             80     292 paths   0 violations
#
#   GROUP 1, PORTAL #6, NEVER RESTATED. arc-chain at `8e33272` exits 2 against
#   the pins above: `make census` has been RED there since Portal #6 landed.
#   +4 contracts (ArgusV4HookedSplitter6, ArgusV4Portal6, ArgusV4LaunchToken6,
#   ArgusV4RewardTracker6), +1 library (ArgusV4DevBuyERC20), +13 untested:
#   Splitter6's eleven - distribute via _net/_allocate/_deliverPrincipal,
#   _net via _pushQuote, unlockCallback via _resolve x2, _deliverPrincipal via
#   _approve x4, _transfer lowlevel:call - which are #5 splitter's eleven
#   copied, and Tracker6's withdraw and withdrawFor via _payOrPark, #5
#   tracker's two copied. 41 + 13 = 54 exactly, and no row of the 41 left.
#
#   GROUP 2, PORTAL #7. +6 contracts (ArgusKeeperForwarder,
#   ArgusQuoteRouteRegistry, ArgusUsdcConverter, ArgusV4HookedSplitter7,
#   ArgusV4LaunchToken7, ArgusV4Portal7), +0 libraries, +26 untested, diffed
#   over the full row table against arc-chain rather than inferred from the
#   count, and NONE left. The forwarder, added with the owner's keeper
#   rotation ruling, adds one path (its `convert` call, which bubbles the
#   splitter's revert) and no untested row: 291 paths became 292.
#     ArgusUsdcConverter, 9: convert via _pull, _sellV2, _send x2;
#       uniswapV3SwapCallback via _send; _sellV2 via _send; unlockCallback via
#       _resolve x2; _resolve via _send. Every one of them REVERTS on failure
#       (the converter parks nothing; the splitter's try catches the revert),
#       so these are the via-row limit, not a park the census cannot read.
#     ArgusV4HookedSplitter7, 17: Splitter6's eleven above, the same rows on
#       the copied code; and six that are #7's own - convert via
#       _allocateConverted, _allocateConverted via _fundUsdcDividend and
#       _pushUsdc, _swapThroughConverter via _approve x2, releaseStale via
#       _pushQuote. `_approve` reverts on failure; the three payout helpers
#       park internally with nothing committed ahead of their send. Either
#       way the caller does not branch on the result: the same shape as
#       `_net (via:_pushQuote)` and `_deliverPrincipal (via:_approve)`.
#   REVIEW B'S FIXES CHANGED NO ROW. The forwarder's per-route window (M-1),
#   the registry's supply check on a route ceiling (N-6) and the splitter's
#   minimum conversion (N-2) read every result they take, so none of them is an
#   unexamined path: the table is still 24/9/80 over 292 paths.
#
#   THE KEEPER BRANCH (feat/keeper-nonusdc-quotes, merged into arc-chain at
#   fdedf5f, which this branch is rebased onto) is JavaScript under
#   tools/keeper/ and adds no Solidity, so it moves no census row either.
#
#   TOTAL VIOLATIONS stayed 0 across both groups. Registry and Token7 add no
#   untested row; Portal7 adds none beyond what its launch path already had.
census:
	forge build --ast --force --skip 'test/**'
	node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 24 --expect-libraries 9 --expect-untested 80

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
#
# 🔴 `prove-blob-mutants.mjs` IS THE FOURTH ENTRY AND IT WAS IN NO TARGET AT ALL.
# AUDIT F-2: it was not in `prove`, not in `verify`, not in `anchors`, and this
# repository has no CI runner - so the only instrument covering the hook store's
# two constructor guards was run by nobody. Twelve cases, ONE MINUTE AND TWENTY
# SECONDS measured on this tree, no fork and no RPC.
#
# (HALF OF THAT SENTENCE EXPIRED ON 2026-09-09. There IS a runner now,
# `.github/workflows/contracts-ark.yml`, and it runs `verify-no-rpc` and
# `test-fork`. It does NOT run `prove`, so the clause that matters here is
# still true: `prove` is typed by a human or it does not happen. The reason is
# below - these provers mutate `src/` transiently, and a runner that edits the
# tree it is checking out is a worse idea than an untriggered target.)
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
# case; they are behind `--fork` and are NOT in any make target, which is how
# `prove-hooked-mutants.mjs` is treated for the same reason. The extra reason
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
#
# THREE TARGETS BEHIND ONE NAME, SO CI CAN RUN THEM ON THREE RUNNERS. `make
# keeper` still means all three, in this order. The split exists because the
# `gate` job ran them in series and never finished: measured on the runner,
# `keeper.test.mjs` takes 16 s, `prove-rpc-fakes.mjs` 15.5 min, and
# `prove-guards.mjs` was still running at 13.7 min when the 30-minute timeout
# cut the job - on arc-chain as well as on every branch, so `prove-portal7` and
# `test` had never once executed in CI.
#
# Each depends on `build` because on a runner of its own nothing else has
# produced `out/`, and the suite refuses to run without the artifacts.
keeper: keeper-suite keeper-fakes keeper-guards

keeper-suite: build
	node tools/keeper/keeper.test.mjs

keeper-fakes: build
	node tools/keeper/prove-rpc-fakes.mjs

keeper-guards: build
	node tools/keeper/prove-guards.mjs

# 🔴 BOTH PROVERS MUTATE FILES UNDER tools/keeper/ AND READ `out/`. Under
# `make -j` they would run at once on one tree, each grading the other's
# mutant. That has happened by hand in this repo: a `forge build --force` over
# `out/` while `prove-rpc-fakes.mjs` was reading it produced five "failures"
# that were attributed to a branch and were nothing of the kind. On GNU make
# 4.4+ this serialises `keeper`'s prerequisites; older makes serialise the whole
# file, which is also safe. Separate runners in CI are separate trees.
.NOTPARALLEL: keeper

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
# 🔴 RESTORED FROM origin/arc-chain IN THE MERGE, NOT WRITTEN HERE. This
# target only ever existed on the remote. Both sides of the local merge grew a
# Makefile and neither carried it, so a straight "take ours" on that conflict
# would have silently dropped a mutant prover whose script is still in the tree
# (tools/hooked-line/prove-hooked-mutants.mjs) and which would then have been in
# no target at all. That is precisely the failure `frozen` below documents at
# length: AN UNRUN GATE IS NOT A GATE.
#
# IN NEITHER `verify` NOR `verify-full`, for the reason every entry in the
# `prove` lane is out: it EDITS src/ transiently.
prove-hooked: build
	node tools/hooked-line/prove-hooked-mutants.mjs

# THE #7 LINE'S GUARDS, AND THE FIRST MUTATING PROVER THAT IS IN `verify`.
#
# Every other entry in the `prove` lane edits `src/` transiently and costs
# minutes to hours, which is why that lane is out of `verify`. This one edits
# ONE file, runs ONE unit suite per case, and takes seconds, so the reason for
# keeping it out does not apply - and the reason for putting it in is what
# review C found: the guard on `ArgusKeeperForwarder.convert` is the single
# thing between an accepted CONTRACT key and a drained route, and before this
# set no Portal #7 guard had ever been shown red by anything in this repository.
# The five restore defences are the hooked line's, including the closing `git
# status` check, so a killed run cannot leave the tree mutated.
#
# It is NOT also listed under `prove`: running it twice in `verify-full` would
# buy nothing. MK4 expects GREEN by design - it mutates a line no test can kill
# while the guard above it stands - and the manifest says why.
prove-portal7:
	node tools/portal7-line/prove-portal7-mutants.mjs

frozen:
	bash tools/hooked-splitter/audit-frozen-bytecode.sh

# What a reviewer should run. It is now also what a runner runs: as of
# 2026-09-09 there IS a workflow, `.github/workflows/contracts-ark.yml`, and it
# is the first one this repository has ever had outside vendored `lib/`. The
# sentence that used to sit here - "'It runs in CI' means 'it runs here, when
# someone types it'" - was true for the whole life of the hooked line and is
# kept in the record for `prove`, which is still exactly that.

#
# 🔴 `test-fork` IS IN THIS TARGET NOW, AND THE REASON IS A MEASUREMENT RATHER
# THAN A PRINCIPLE. `verify` was `anchors census keeper test`, and `test` is
# `forge test --no-match-path 'test/fork/*'`. The fork lane had its own target
# and that target was in NO aggregate, so 930 of 1,565 tests sat outside every
# gate this repository has. What lived in the gap:
# `AuditHookedPortalStrandedCostTest.test_V3` was RED on arc-chain across four
# recorded readings (2,129,366 / 2,130,139 / 2,123,073 / 2,123,843, see
# `EXTRACTION_REPORT.md:617-645`) and `make verify` exited 0 the entire time.
# MEASURED HERE ON 2026-09-09, BOTH SIDES OF THE CHANGE. Before: this target
# exit 0 and the unit lane 635/635 green, while `test_V3` reproduced red on its
# own in 302ms at 2,123,843. After: `forge test` is 234 suites, 1,565 tests,
# 1,565 passed, 0 failed, exit 0, and this target is exit 0 with `test-fork`
# inside it. A gate that is structurally incapable of seeing a standing red is
# not a gate.
#
# 🔴 THE COUNTS MOVED AND BOTH ARE WRITTEN DOWN, BECAUSE THE OLD ONE IS ALREADY
# QUOTED IN TWO COMMITTED DOCUMENTS. `EXTRACTION_REPORT.md:617-645` and
# `AUDIT_UNION.md:11` say 916 fork and 1,551 union, and they are right about
# `90c1273`. HEAD is 33 commits past it and reads 930 and 1,565. The only file
# dirty under `test/` when this was measured was the one this change edits, so
# the +14 is committed branch movement and not somebody's working tree. Anybody
# quoting 916 is quoting `90c1273`.
#
# ORDER, AND EVERY POSITION IS ARGUED.
# `fork-preflight` is FIRST. It is the only failure in this list that is a
#   configuration mistake rather than a code one, it costs milliseconds, and
#   learning it after the census's forced build costs two and a half minutes to
#   learn nothing.
# `anchors` keeps second place for the reason written above it: cheapest by
#   three orders of magnitude, and a rotted anchor makes every mutation result
#   downstream of it a smaller number that still reads as a pass.
# `keeper` sits between `census` and `test` because it needs neither forge nor a
#   fork, so it fails in seconds rather than after the suite.
# `test-fork` is LAST. It is the slowest, it is the only entry that needs a
#   network, and it is the only one whose failures are not all about this
#   repository - see the `edge_rate_limited` table above `test-fork`, which is
#   why a red here has to be read before it is believed.
#
# ---------------------------------------------------------------------------
# WHICH TARGET IS WHICH, AFTER THE SETTABLE-POINTER MERGE.
# ---------------------------------------------------------------------------
# 🔴 THE TWO BRANCHES DISAGREED ABOUT WHAT `verify` MEANS AND THE MERGE TOOK THE
# STRICTER ONE. The settable-pointer branch defined `verify: anchors census
# keeper test` - no fork lane - and split `verify-full` off to add `frozen`.
# arc-chain had already MEASURED that definition as the hole that let
# `AuditHookedPortalStrandedCostTest.test_V3` stand red across four commits: 930
# of 1,565 tests sat outside every aggregate gate. Resolving this conflict in
# the branch's favour would have silently re-opened it, with both branches green
# alone. So:
#
# `verify`       - anchors census keeper test test-fork. THE fork lane included.
#                  Needs an `ARC_RPC_URL`; `fork-preflight` checks for one first
#                  so a missing endpoint fails in seconds.
# `verify-no-rpc`- the same minus the fork lane, for somebody with no endpoint.
#                  Named for what it cannot see, deliberately.
# `verify-full`  - everything `verify` does, plus `frozen`. The one whose green
#                  a reviewer may read as "no frozen contract moved and the hook
#                  is the hook we mean". RUN THIS BEFORE OPENING OR UPDATING A
#                  PULL REQUEST.
#
# The branch's note that "NEITHER RUNS FORK TESTS" is no longer true of either
# and has been removed rather than left to be believed. Neither runs `prove`
# (tree-mutating, minutes) or the `--fork` lanes of the mutant provers, so
# "verify-full is green" still is not "everything is green".
#
# DO NOT RUN `verify-full` UNDER `make -j`. Both halves invoke `forge build`
# against the same `out/`, and make's default sequential ordering is the only
# thing keeping them apart.
verify: fork-preflight anchors census keeper prove-portal7 test test-fork

# THE OLD `verify`, KEPT AND NAMED FOR WHAT IT CANNOT SEE. Somebody with no Arc
# endpoint has to be able to run something; what they must not be able to do is
# run it and believe they ran the gate. 635 of 1,565 tests, and the 930 it skips
# are the ones that touch a real PoolManager, a real PositionManager and real
# USDC.
#
# 🔴 THE WORKFLOW DOES NOT FALL BACK TO THIS TARGET WHEN THE SECRET IS MISSING.
# It fails the fork job instead. "The gate ran and it was green" is the exact
# sentence that let `test_V3` stand, and a CI that degrades to the smaller lane
# on a missing secret re-creates the hole in a place where nobody is looking.
verify-no-rpc: anchors census keeper prove-portal7 test

# CI runs `verify-no-rpc` split across runners (see the `gate` job). This proves
# the shards in .github/workflows/contracts-ark.yml still add up to exactly the
# line above, and that the check can fail. Edit one, and this says so.
ci-shards:
	node tools/ci/check-gate-shards.mjs --selftest
	node tools/ci/check-gate-shards.mjs

verify-full: verify frozen

fmt:
	forge fmt

clean:
	forge clean
