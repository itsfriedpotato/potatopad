.PHONY: setup build test test-fork fmt clean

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

fmt:
	forge fmt

clean:
	forge clean
