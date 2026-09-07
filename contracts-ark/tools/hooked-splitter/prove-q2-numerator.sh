#!/usr/bin/env bash
# PROVE THAT test_Q2's NUMERATOR CORRECTION IS MEASUREMENT-PRESERVING.
#
# `test_Q2` measures how much of one generation's revenue comes back as the
# next. Its numerator used to be "what the crank after the second harvest
# PROCESSED", which is generation 2's arrival PLUS anything generation 1 left
# carried - so the ratio could not tell recursion from carry-forward, the exact
# confusion the test's own header records having had once and fixed on the
# other side of the fraction. Rework 3 measures the ARRIVAL instead.
#
# A changed instrument has to be shown not to have changed the VERDICT, or it
# is a weakened test wearing a correction's clothes. This runs rework 3's test
# file against the REWORK-2 contract and requires it green there too.
#
# Nothing is broadcast, on any network.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"

PRE="${PRE:-origin/rework/v4-hooked-splitter-2}"
WT="$(mktemp -d)/pre"
cleanup() { git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true; rm -rf "$(dirname "$WT")"; }
trap cleanup EXIT

git -C "$ROOT" worktree add --detach "$WT" "$PRE" >/dev/null 2>&1 || { echo "worktree add failed"; exit 1; }
ln -sfn "$ROOT/lib" "$WT/contracts-ark/lib"
cp "$ROOT/remappings.txt" "$WT/contracts-ark/remappings.txt"
cp "$ROOT/test/fork/ArgusV4HookedLine.t.sol" "$WT/contracts-ark/test/fork/ArgusV4HookedLine.t.sol"

echo "== rework 3's test_Q2, against the REWORK-2 contract =="
OUT=$(cd "$WT/contracts-ark" && forge test --match-test 'test_Q2_theLiquidityRecursionIsGone' -j 4 -vv 2>&1)
echo "$OUT" | grep -E '^\[FAIL|^\[PASS|liqBps|^Ran [0-9]+ test' || true

if echo "$OUT" | grep -q 'edge_rate_limited'; then
  echo; echo "INCONCLUSIVE: the endpoint rate-limited this run."; exit 2
fi

PRE_GREEN=$(echo "$OUT" | grep -c '^\[PASS.*test_Q2_theLiquidityRecursionIsGone' || true)

echo
echo "== CONTROL: the same test against the REWORK-3 contract =="
CTL=$(cd "$ROOT" && forge test --match-test 'test_Q2_theLiquidityRecursionIsGone' -j 4 -vv 2>&1)
echo "$CTL" | grep -E '^\[FAIL|^\[PASS|liqBps|^Ran [0-9]+ test' || true
NOW_GREEN=$(echo "$CTL" | grep -c '^\[PASS.*test_Q2_theLiquidityRecursionIsGone' || true)

echo
if [ "$PRE_GREEN" -ge 1 ] && [ "$NOW_GREEN" -ge 1 ]; then
  echo "PROVEN: green on BOTH contracts. The numerator change corrected the"
  echo "        instrument without moving the verdict - compare the liqBps rows."
  exit 0
fi
echo "NOT PROVEN: rework-2 green=$PRE_GREEN, rework-3 green=$NOW_GREEN (want >=1 each)."
echo "            A numerator change that flips the verdict is a different test,"
echo "            not a correction. Do not ship it as one."
exit 1
