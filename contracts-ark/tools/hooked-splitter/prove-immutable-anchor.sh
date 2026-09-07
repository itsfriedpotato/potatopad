#!/usr/bin/env bash
# PROVE THAT REWORK 3's TWO NEW ASSERTIONS ARE LOAD-BEARING.
#
# `test_A1` says the locker's harvest is not parked as principal.
# `test_S1` says the buy-side cap does not move when the attacker moves the
# price. `test_R5` says a crank with no in-range liquidity takes NOTHING from
# the pot it cannot net. Both are worth nothing unless they FAIL on the
# contract they were written against - rework 2's, at the tip this branch was
# cut from.
#
# This drops rework 3's test files into a detached worktree of that commit and
# requires both RED there and GREEN here. It is the mutation discipline pointed
# at the instrument rather than at the code, and it is the same shape as
# `prove-audit-tests-inverted.sh` for the same reason.
#
# 🔴 IT DOES NOT TOUCH THE WORKING TREE. An earlier prover in this repo checked
# the old source in over the top and restored on a trap; the trapped `git
# checkout` left a stale `.git/index.lock`, which is a documented hazard here
# and which bit this session too. A detached worktree never writes the working
# tree, so there is no restore to get wrong.
#
# Nothing is broadcast, on any network.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"

# 🔴 PINNED TO A COMMIT, NOT TO A BRANCH NAME. `origin/rework/v4-hooked-splitter-2`
#    is a moving ref and it has already moved: the independent verification of
#    rework 3 found it resolving to `c77accf` rather than to the `f3969f8` the
#    report names, and had to pass `PRE=` by hand to compare against the commit
#    the claim is about. The two trees happened to be src-identical that day.
#    A prover whose baseline can move is a prover whose verdict is a function of
#    when it ran. Override with PRE=<ref> deliberately.
PRE="${PRE:-f3969f87646895a11f665dc6676669165c45fd94}"
WT="$(mktemp -d)/pre"
# 🔴 UNLINK `lib` BEFORE EITHER REMOVAL. Both the `git worktree remove` and the
#    `rm -rf` below are recursive deletes, and the `lib` this script links in is
#    THIS repo's real forge install. On a platform where that link is a directory
#    junction rather than a symlink, a recursive delete walks through it and takes
#    the install with it - which would break every other tool in this directory.
cleanup() {
  rm -f "$WT/contracts-ark/lib" 2>/dev/null || true
  rmdir "$WT/contracts-ark/lib" 2>/dev/null || true
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$(dirname "$WT")"
}
trap cleanup EXIT

echo "== rework-2 worktree at $PRE =="
git -C "$ROOT" worktree add --detach "$WT" "$PRE" >/dev/null 2>&1 || { echo "worktree add failed"; exit 1; }

ln -sfn "$ROOT/lib" "$WT/contracts-ark/lib"
cp "$ROOT/remappings.txt" "$WT/contracts-ark/remappings.txt"
cp "$ROOT/test/fork/ReworkV4Splitter3.t.sol"  "$WT/contracts-ark/test/fork/ReworkV4Splitter3.t.sol"
cp "$ROOT/test/fork/ReworkV4Splitter2.t.sol"  "$WT/contracts-ark/test/fork/ReworkV4Splitter2.t.sol"

echo "== rework 3's assertions, against the REWORK-2 contract =="
OUT=$(cd "$WT/contracts-ark" && forge test --match-test 'test_A1_theLockersHarvestIsNotParked|test_S1_theBuySideCapIsPricedAtAnImmutableTick|test_R5_zeroInRangeLiquidity' -j 4 2>&1)
echo "$OUT" | grep -E '^\[FAIL|^\[PASS|^Ran [0-9]+ test' || true

if echo "$OUT" | grep -q 'edge_rate_limited'; then
  echo
  echo "INCONCLUSIVE: the endpoint rate-limited this run. A 429 is an endpoint"
  echo "              verdict, not a code verdict. Re-run after a backoff."
  exit 2
fi

A1_RED=$(echo "$OUT" | grep -c '^\[FAIL.*test_A1_theLockersHarvestIsNotParked' || true)
S1_RED=$(echo "$OUT" | grep -c '^\[FAIL.*test_S1_theBuySideCapIsPricedAtAnImmutableTick' || true)
R5_RED=$(echo "$OUT" | grep -c '^\[FAIL.*test_R5_zeroInRangeLiquidity' || true)

echo
echo "== CONTROL: the same two tests against the REWORK-3 contract =="
CTL=$(cd "$ROOT" && forge test --match-test 'test_A1_theLockersHarvestIsNotParked|test_S1_theBuySideCapIsPricedAtAnImmutableTick|test_R5_zeroInRangeLiquidity' -j 4 2>&1)
echo "$CTL" | grep -E '^\[FAIL|^\[PASS|^Ran [0-9]+ test' || true
GREEN=$(echo "$CTL" | grep -cE '^\[PASS.*(test_A1_theLockersHarvestIsNotParked|test_S1_theBuySideCapIsPricedAtAnImmutableTick|test_R5_zeroInRangeLiquidity)' || true)

echo
if [ "$A1_RED" -ge 1 ] && [ "$S1_RED" -ge 1 ] && [ "$R5_RED" -ge 1 ] && [ "$GREEN" -ge 3 ]; then
  echo "PROVEN: RED on $PRE, GREEN on rework 3."
  echo "        A-1, the anchor and the refusal are assertions about the fix, not"
  echo "        decorations around it."
  exit 0
fi
echo "NOT PROVEN: pre A1 red=$A1_RED S1 red=$S1_RED R5 red=$R5_RED (want >=1 each); fixed green=$GREEN (want 3)."
exit 1
