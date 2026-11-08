# All targets run from contracts-migrate/. Nothing here broadcasts or needs a key.
.PHONY: build test fork-test gas

build:
	forge build

# Every suite except the fork lane. No RPC needed.
test:
	forge test --no-match-path 'test/fork/*'

# Needs ARC_RPC_URL in the environment. The URL is never written to a file. Without it the
# test skips itself and says so, which is NOT a pass: read the skip count.
fork-test:
	forge test --match-path 'test/fork/*' -vv

# Gas for every external function, measured over the unit and fuzz suites.
gas:
	forge test --match-path 'test/ArgusMigration.*' --gas-report
