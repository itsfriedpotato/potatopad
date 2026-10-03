# Portal 9 CI gates (P0 Step 5). Every target is read-only on chain; nothing broadcasts.
#   make ci      -> build (no warnings) + sizes + test + reqs
SHELL := /bin/bash
MAX_RUNTIME_BYTES ?= 24000   # PRD R-POR-12 / §9.2: every contract < 24,000 bytes (stricter than EIP-170's 24,576)

.PHONY: ci build sizes test reqs reqs-strict stdjson fmt-check clean mutate mutate-check

ci: build sizes test reqs

# `forge build` with no warnings: -D warnings turns any solc/forge warning into a failure.
build:
	forge build -D warnings

# Every contract under src/ must have runtime < MAX_RUNTIME_BYTES. Interfaces (0 bytes) pass trivially.
sizes:
	forge build --sizes --json -D warnings > out/.sizes.json
	python3 ../tools/check-sizes out/.sizes.json $(MAX_RUNTIME_BYTES)

# TEST_ARGS: extra `forge test` arguments (empty by default). The GitHub workflow passes --no-match-path
# 'test/*/fork/*' for its no-RPC lane (the fork tests fall back to a public Arc RPC when ARC_RPC_URL is unset) and runs
# the fork suites in a separate lane.
TEST_ARGS ?=
test:
	forge test $(TEST_ARGS)

# Requirement coverage. Report only for now (P1a): strict fails on every later-phase row until those contracts exist.
# OFF-CHAIN rows are excluded from both (PRD v2.9 §12).
reqs:
	python3 ../tools/check-reqs --report

reqs-strict:
	python3 ../tools/check-reqs --strict

# DEC-6: publish standard-JSON inputs (from build-info) for every source unit.
stdjson: build
	@ls out/build-info/*.json

# Mutation testing (spec v2.19 §9.2, §0.11 Q7). NOT part of `make ci` (hours, not minutes). The runner clones this
# project into $$TMPDIR/argus-mutate/<run>/ and never edits src/ here. Lists: ../tools/mutate/mutants/*.json.
#   make mutate                         every list; writes ../docs/portal9/audit/mutation/SUMMARY.md
#   make mutate TARGET=feerouter ONLY=R1,R7 JOBS=1   one list (log and results.json in the run directory only)
JOBS ?= 2
mutate:
	python3 ../tools/mutate/mutate.py $(if $(TARGET),--target $(TARGET),--all) $(if $(ONLY),--only $(ONLY)) \
		--jobs $(JOBS) $(if $(TARGET),,--summary ../docs/portal9/audit/mutation/SUMMARY.md)

# Every mutant's text still matches the sources exactly once (seconds; no forge run).
mutate-check:
	python3 ../tools/mutate/mutate.py --check

fmt-check:
	forge fmt --check

clean:
	forge clean
