.PHONY: setup build test test-fork fmt clean census prove verify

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
test-fork:
	forge test --match-path 'test/fork/*'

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
census:
	forge build --ast --force --skip 'test/**'
	node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-untested 41

# PROVE THE INSTRUMENTS, NOT THE CODE. Seven cases against the census (six
# transient mutations plus the committed tree as a green baseline) and TWELVE
# against the test suite, each asserting the verdict it must produce. The
# provers print their own totals - read those, not this comment. This sentence
# said "six" against a suite that had ten, which was the count-drift class
# written into the very change that fixed the previous instance of it; it is
# corrected here and the number will drift again the next time a case is added,
# which is why the provers print it.
# Mutates src/ transiently - DO NOT run anything else against the tree while
# this is running.
prove:
	node tools/remediate-v4-token/prove-ordering-census.mjs
	node tools/remediate-v4-token/prove-tests-go-red.mjs

# What a reviewer should run. NOTE: this repo has NO CI RUNNER - there is not a
# single workflow file outside vendored lib/ - so nothing runs this
# automatically. "It runs in CI" means "it runs here, when someone types it".
verify: census test

fmt:
	forge fmt

clean:
	forge clean
