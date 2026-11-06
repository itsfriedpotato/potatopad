# Portal 9 CI gates (P0 Step 5). Every target is read-only on chain; nothing broadcasts.
#   make ci      -> session-log + build (no warnings) + sizes + test (no fork suites) + reqs-strict + audit-index,
#                   addon-build, pytests, then the v4 quote add-on's other non-fork gates (addon-lint + addon-test; run D2).
#                   Deterministic, no network (v2.20 R15b Q5).
#   make ci-fork -> build (no warnings) + the fork suites only (test/*/fork/*); refuses to run without ARC_RPC_URL.
#                   One test thread by default (FORK_THREADS=<n> overrides it).
#   make fullline-invariants -> build (no warnings) + the full-line invariant suite alone (the GitHub `invariants` job).
# Every run reports both (v2.20 §0.12 R15b Q5).
SHELL := /bin/bash
MAX_RUNTIME_BYTES ?= 24000   # PRD R-POR-12 / §9.2: every contract < 24,000 bytes (stricter than EIP-170's 24,576)

.PHONY: addon-build addon-lint addon-test addon-test-fork addon-predict addon-mutate session-log ci ci-fork fork-env build sizes test test-fork fullline-invariants reqs reqs-strict audit-index pytests stdjson stdjson-bundle fmt-check clean mutate mutate-check

# addon-build before pytests (run D3): the add-on's batch tools read its artifacts, and their tests skip without them.
ci: session-log build sizes test reqs-strict audit-index addon-build pytests addon-lint addon-test

# M, 2026-10-06 (i): the root SESSION_LOG.md is frozen at its content in 975360975f3c (blob below). Every edit to it
# made PR #144 conflict, and GitHub then runs no CI there. Sessions log in docs/portal9/SESSION_LOG.md. Round-1 review
# H1: the check pins CONTENT, not history, so it holds on GitHub's pull_request merge ref (first parent = the base),
# for merges (incl. an edit inside a merge), squash / rebase merges and shallow clones. It fails (first, in seconds)
# when HEAD's or the working tree's root SESSION_LOG.md differs from the frozen blob, or is gone. A branch that
# carries other root-log content (the site branch's own pre-rule entries) fails here until it restores the frozen file.
# Read-only git, no network.
SESSION_LOG_BLOB := 90ece72130cb2e55ec4ca6aa4ce684462024320e
session-log:
	@h=$$(git --no-optional-locks rev-parse --verify --quiet HEAD:SESSION_LOG.md); \
	w=$$(git --no-optional-locks hash-object ../SESSION_LOG.md 2>/dev/null); \
	if [ "$$h" != "$(SESSION_LOG_BLOB)" ] || [ "$$w" != "$(SESSION_LOG_BLOB)" ]; then \
		echo "session-log: the root SESSION_LOG.md is frozen (blob $(SESSION_LOG_BLOB)); HEAD has $${h:-none}," \
			"the working tree $${w:-none}. Do not delete history: MOVE every entry the frozen file lacks" \
			"(git diff 975360975f3c -- :/SESSION_LOG.md) into docs/portal9/SESSION_LOG.md, then restore the" \
			"root file (git checkout 975360975f3c -- :/SESSION_LOG.md) and COMMIT both (HEAD is checked)." \
			"See AGENTS.md." >&2; exit 1; \
	fi; echo "session-log: root SESSION_LOG.md is the frozen blob $(SESSION_LOG_BLOB)"

# `forge build` with no warnings: -D warnings turns any solc/forge warning into a failure.
build:
	forge build -D warnings

# Every contract under src/ must have runtime < MAX_RUNTIME_BYTES. Interfaces (0 bytes) pass trivially.
sizes:
	forge build --sizes --json -D warnings > out/.sizes.json
	python3 ../tools/check-sizes out/.sizes.json $(MAX_RUNTIME_BYTES)

# The Arc fork suites (read-only, pinned block). Every one reads ARC_RPC_URL only, through test/arc/ArcForkRpc.sol (no
# public fallback since R16d, v2.22 R16a Q3; test/deploy/ and test/p8diff/fork/ too since IA-0, v2.23 R17d Q5: unset,
# each fails at setUp), and every one lives under a fork/ directory. `make ci` never runs them (deterministic, no
# network) and `make ci-fork` refuses to run without ARC_RPC_URL.
FORK_TESTS := test/*/fork/*

# The full-line invariant suite (I-1...I-18 on the all-real fixture; 512 x 500 under the `ci` profile, ~30 min).
# v2.23 §0.15 R16d Q1: the GitHub gate runs `make ci TEST_EXCLUDE=$(FULLLINE_INVARIANTS)` and a separate `invariants`
# job runs `make fullline-invariants`, in parallel. Locally `make ci` still runs it (TEST_EXCLUDE is empty).
# Since the vesting-vault test hardening (2026-10-12 (y)) this file also holds the dev-lock invariants (VV, below; they
# were ArgusV6FullLineDevLockInvariant.t.sol, which the gate ran) and the dev-lock actions (the handler's `devRelease`,
# `devReleaseAgain`, `devWarp`, in every campaign of the file). The gate still excludes the file for time, so on
# GitHub the VV invariants run in the `invariants` job only: `fullline-invariants` fails unless each of them ran and
# passed (a renamed or dropped VV invariant cannot leave CI silently).
FULLLINE_INVARIANTS := test/fullline/ArgusV6FullLineInvariant.t.sol
FULLLINE_VV := invariant_VV_lockedDevSupplyExcludedFromDividends invariant_VV_lockedDevSupplyUntaxedInAndOut \
	invariant_VV_lockedDevSupplyReleasedOnlyToBeneficiary

# TEST_ARGS: extra `forge test` arguments for `test` and `test-fork` (empty by default).
# TEST_EXCLUDE: one more path glob `test` skips beside the fork suites (empty by default).
TEST_ARGS ?=
TEST_EXCLUDE ?=
comma := ,
TEST_SKIP = $(if $(TEST_EXCLUDE),{$(FORK_TESTS)$(comma)$(TEST_EXCLUDE)},$(FORK_TESTS))
test:
	forge test --no-match-path '$(TEST_SKIP)' $(TEST_ARGS)

fullline-invariants: build
	set -o pipefail; forge test --match-path '$(FULLLINE_INVARIANTS)' $(TEST_ARGS) | tee out/.fullline-invariants.txt
	@for t in $(FULLLINE_VV); do \
		grep -q "^\[PASS\] $$t() (runs: " out/.fullline-invariants.txt || { \
			echo "fullline-invariants: $$t did not run and pass (the dev-lock invariants run only here on GitHub)" >&2; \
			exit 1; }; \
	done; echo "fullline-invariants: the $(words $(FULLLINE_VV)) dev-lock (VV) invariants ran and passed"

ci-fork: fork-env build test-fork

fork-env:
	@if [ -z "$$ARC_RPC_URL" ]; then \
		echo "make ci-fork: ARC_RPC_URL is not set. The fork suites ($(FORK_TESTS)) read Arc mainnet (chain 5042) at a" >&2; \
		echo "pinned block; export ARC_RPC_URL=<an Arc RPC endpoint> and re-run. (\`make ci\` runs everything else.)" >&2; \
		exit 1; \
	fi

# IA-R3c 5 (W1's Q9): the fork suites run on ONE thread by default: in parallel they share one RPC endpoint, and a
# suite whose setUp fork gets an HTTP 429 fails (IA-R3, IA-R3b measured it; --threads 1 passed). FORK_THREADS=<n>
# overrides it. Forge's --fork-retries / --fork-retry-backoff are NOT added: forge 1.7.1 (the CI pin) has them, but
# they require --rpc-url (a run-wide fork, which these suites do not use) and do not reach vm.createSelectFork forks
# (measured against an always-429 endpoint: 9 attempts ~0.8 s apart with or without them, or FOUNDRY_FORK_RETRIES*).
FORK_THREADS ?= 1
test-fork: fork-env
	forge test --match-path '$(FORK_TESTS)' --threads $(FORK_THREADS) $(TEST_ARGS)

# Requirement coverage. OFF-CHAIN rows are excluded from both (PRD v2.9 §12). `reqs` only reports (it was the gate
# from P1a, when strict failed on every later-phase row). Since the 10-08 backlog window (2026-10-12; implementation
# review of 2026-10-08, item 1) `make ci` gates on `reqs-strict`: every on-chain MUST row cited by at least one test
# (PASS since (aa): 119 / 119).
reqs:
	python3 ../tools/check-reqs --report

reqs-strict:
	python3 ../tools/check-reqs --strict

# The audit test index (IA-M): every row of ../docs/portal9/audit/AUDIT_TEST_INDEX.md names a test file and function
# that exist at HEAD. --strict: a row whose home commit HEAD does not contain is a miss (the fix branches are merged).
# Read-only git, no network (../tools/audit-log/README.md). Checks committed state: commit index edits first.
audit-index:
	python3 ../tools/audit-log/check.py --strict

# IA-F3b Q2 (M's answer, IA-M2): the off-chain tools' unit tests (stdlib only, offline, < 1 s). Each directory is a
# `unittest discover` root (test_*.py); a directory that runs 0 tests fails, so a moved or renamed file cannot pass
# silently. measure.py has no unit tests of its own; any test_*.py added beside it is picked up.
# ../tools/p4b-crank-replay since the 10-08 backlog window (item 6: the replay's exit status); ../tools/check-reqs-tests
# since the regeneration window (M 2026-10-12: a citation is a test function's name or its adjacent comment block).
# ../tools/mutate since run A8 (session (am-6)): test_mutate.py, the runner's --no-fork mode (AF-143).
PYTEST_DIRS := ../tools/deploy-config ../tools/portal9-eventscan/tests ../tools/p4b-crank-replay ../tools/check-reqs-tests \
	../tools/mutate
pytests:
	@set -e; for d in $(PYTEST_DIRS); do \
		out=$$(python3 -m unittest discover -s "$$d" -p 'test_*.py' 2>&1) || { echo "$$out"; echo "pytests: $$d FAILED" >&2; exit 1; }; \
		n=$$(echo "$$out" | sed -n 's/^Ran \([0-9]*\) tests\{0,1\} in .*/\1/p'); \
		if [ -z "$$n" ] || [ "$$n" -eq 0 ]; then echo "$$out"; echo "pytests: $$d ran 0 tests" >&2; exit 1; fi; \
		echo "pytests: $$d: $$n passed"; \
	done

# DEC-6 / R17 3e (10-08 implementation review, item 10: publish the standard JSON for the audited commit): the Etherscan
# standard-JSON input of every published line contract (tools/portal9-deploy CONTRACTS: the 17 line contracts and the
# Portal, whose input comes from the build linked to LaunchMath), each recompiled by solc 0.8.26 and required to
# reproduce the build's creation bytecode, into ../docs/portal9/deploy/etherscan/ (git-ignored: not committed). Run it
# ONLY at the audited commit (and again at P7), from a clean checkout, after `predict` (runbook §3 step 3), so the
# constructor args are filled. It was `ls out/build-info/*.json`, which published nothing. Tests:
# ../tools/deploy-config/test_stdjson.py (offline; `make pytests`).
stdjson:
	python3 ../tools/portal9-deploy etherscan --verify

# AF-46 (P9 audit final changes; RV1 I12 "standard JSON published"): the publishable form of `stdjson` for the commit
# being deployed, attached to its release (and uploaded by the workflow's `stdjson` job, workflow_dispatch). Refuses a
# dirty tree (the inputs must be the commit's); writes out/stdjson/portal9-stdjson-<commit>.tar.gz (the
# docs/portal9/deploy/etherscan/ folder: index.json and every <Name>.standard-input.json) and its .sha256 beside it.
STDJSON_DIR := out/stdjson
stdjson-bundle:
	@test -z "$$(git --no-optional-locks status --porcelain --untracked-files=no -- ..)" || { \
		echo "stdjson-bundle: the tree has uncommitted changes; the standard JSON must be a commit's" >&2; exit 1; }
	$(MAKE) stdjson
	@set -e; c=$$(git --no-optional-locks rev-parse HEAD); mkdir -p $(STDJSON_DIR); \
	f=$(STDJSON_DIR)/portal9-stdjson-$$c.tar.gz; \
	tar -czf $$f -C ../docs/portal9/deploy etherscan; \
	(cd $(STDJSON_DIR) && shasum -a 256 portal9-stdjson-$$c.tar.gz > portal9-stdjson-$$c.tar.gz.sha256); \
	echo "stdjson-bundle: $$f"; cat $$f.sha256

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

# The v4 quote add-on (run D2): its own Foundry project, ../contracts-portal9-addon, same compiler settings as the line.
# It reads the line's types and interfaces and changes nothing here: every line target above is as it was, and the
# add-on's non-fork gates follow them in `make ci`. Nothing here broadcasts.
#   addon-build      forge build with no warnings, and every add-on contract under MAX_RUNTIME_BYTES
#   addon-lint       forge fmt --check, and every add-on mutant's text still matches its source
#   addon-test       the unit, fuzz and invariant suites (no fork suites)
#   addon-test-fork  test/fork/*: needs ADDON_FORK_RPC, a loopback anvil with the line deployed (docs/portal9/addon/ADDON_CONTRACTS.md)
#   addon-predict    the four predicted addresses, written to ../docs/portal9/addon/addon-predicted-addresses.anvil.json
#   addon-mutate     the add-on's mutation lists (tools/mutate/mutants-addon); not part of `make ci`
ADDON := ../contracts-portal9-addon
addon-build:
	cd $(ADDON) && forge build -D warnings
	cd $(ADDON) && forge build --sizes --json -D warnings > out/.sizes.json
	cd $(ADDON) && python3 ../tools/check-sizes out/.sizes.json $(MAX_RUNTIME_BYTES)

addon-lint:
	cd $(ADDON) && forge fmt --check
	python3 ../tools/mutate/mutate.py --project addon --check

addon-test:
	cd $(ADDON) && forge test --no-match-path 'test/fork/*' $(TEST_ARGS)

addon-test-fork:
	@if [ -z "$$ADDON_FORK_RPC" ]; then \
		echo "make addon-test-fork: ADDON_FORK_RPC is not set: it names a loopback anvil with the line deployed by" >&2; \
		echo "tools/portal9-rehearsal (docs/portal9/addon/ADDON_CONTRACTS.md). Without it the suite skips every test." >&2; \
		exit 1; \
	fi
	cd $(ADDON) && forge test --match-path 'test/fork/*' --threads 1 $(TEST_ARGS)

addon-predict:
	python3 ../tools/portal9-addon-deploy predict

addon-mutate:
	python3 ../tools/mutate/mutate.py --project addon --all --jobs $(JOBS) --summary ../docs/portal9/addon/mutation/SUMMARY.md

clean:
	forge clean
