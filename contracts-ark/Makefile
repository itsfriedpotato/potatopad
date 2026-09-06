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
census:
	forge build --ast --force --skip 'test/**'
	node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 10

# PROVE THE INSTRUMENTS, NOT THE CODE. Seven mutations against the census and
# six against the test suite, each asserting the verdict it must produce.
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
