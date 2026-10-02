# Portal 9 CI gates (P0 Step 5). Every target is read-only on chain; nothing broadcasts.
#   make ci      -> build (no warnings) + sizes + test + reqs
SHELL := /bin/bash
MAX_RUNTIME_BYTES ?= 24000   # PRD R-POR-12 / §9.2: every contract < 24,000 bytes (stricter than EIP-170's 24,576)

.PHONY: ci build sizes test reqs reqs-strict stdjson fmt-check clean

ci: build sizes test reqs

# `forge build` with no warnings: -D warnings turns any solc/forge warning into a failure.
build:
	forge build -D warnings

# Every contract under src/ must have runtime < MAX_RUNTIME_BYTES. Interfaces (0 bytes) pass trivially.
sizes:
	forge build --sizes --json -D warnings > out/.sizes.json
	python3 ../tools/check-sizes out/.sizes.json $(MAX_RUNTIME_BYTES)

test:
	forge test

# Requirement coverage. Report only for now (P1a): strict fails on every later-phase row until those contracts exist.
# OFF-CHAIN rows are excluded from both (PRD v2.9 §12).
reqs:
	python3 ../tools/check-reqs --report

reqs-strict:
	python3 ../tools/check-reqs --strict

# DEC-6: publish standard-JSON inputs (from build-info) for every source unit.
stdjson: build
	@ls out/build-info/*.json

fmt-check:
	forge fmt --check

clean:
	forge clean
