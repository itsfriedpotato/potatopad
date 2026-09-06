#!/usr/bin/env bash
# PROVE THAT THE INVERTED AUDIT ASSERTIONS ARE LOAD-BEARING.
#
# `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` shipped 19 fork tests. Two of them -
# `test_A1` and `test_A3` - are DEFECT REPRODUCTIONS: they assert that a jammed
# crank moves value to the treasury and burns the block's swap budget. Those are
# correct measurements of the PRE-FIX contract and can only ever pass on one, so
# a correct fix MUST make them red. The rework inverted exactly three
# assertions, and an inverted assertion is worth nothing unless it FAILS on the
# source it was inverted against.
#
# This runs the REWORK's audit test file against the PRE-FIX contract and
# asserts both tests go RED. That is the mutation discipline pointed at the
# instrument rather than at the code.
#
# 🔴 IT DOES NOT TOUCH THE WORKING TREE. An earlier version checked the pre-fix
# source in over the top and restored it on a trap; the trapped `git checkout`
# left a stale `.git/index.lock` behind, which is a documented hazard in this
# monorepo. A detached worktree cannot do that: the working tree is never
# written to, so there is no restore to get wrong.
#
# Nothing is broadcast, on any network.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"

PRE_FIX_COMMIT="${PRE_FIX_COMMIT:-d9ebb4f}"
WT="$(mktemp -d)/prefix"
cleanup() { git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true; rm -rf "$(dirname "$WT")"; }
trap cleanup EXIT

echo "== pre-fix worktree at $PRE_FIX_COMMIT =="
git -C "$ROOT" worktree add --detach "$WT" "$PRE_FIX_COMMIT" >/dev/null 2>&1

# Its own out/, its own everything; only the vendored deps and the rework's
# audit test file are shared in.
ln -sfn "$ROOT/lib" "$WT/contracts-ark/lib"
cp "$ROOT/remappings.txt" "$WT/contracts-ark/remappings.txt"
cp "$ROOT/test/fork/AuditV4SplitLocker.t.sol" "$WT/contracts-ark/test/fork/AuditV4SplitLocker.t.sol"

echo "== the REWORK's audit tests, against the PRE-FIX contract =="
OUT=$(cd "$WT/contracts-ark" && forge test --match-test 'test_A1_aJammedCrank|test_A3_aJammedCrank' 2>&1)
echo "$OUT" | grep -E '^\[FAIL|^\[PASS|^Ran [0-9]+ test' || true

A1=$(echo "$OUT" | grep -c '^\[FAIL.*test_A1_aJammedCrank' || true)
A3=$(echo "$OUT" | grep -c '^\[FAIL.*test_A3_aJammedCrank' || true)

# CONTROL: the same file must be GREEN on the fixed tree, or "red" only means
# "this test never passes anywhere".
echo
echo "== CONTROL: the same file against the FIXED contract =="
CTL=$(cd "$ROOT" && forge test --match-test 'test_A1_aJammedCrank|test_A3_aJammedCrank' 2>&1)
echo "$CTL" | grep -E '^\[FAIL|^\[PASS|^Ran [0-9]+ test' || true
GREEN=$(echo "$CTL" | grep -c '^\[PASS.*aJammedCrank' || true)

echo
if [ "$A1" -ge 1 ] && [ "$A3" -ge 1 ] && [ "$GREEN" -ge 2 ]; then
  echo "PROVEN: RED on $PRE_FIX_COMMIT, GREEN on the rework."
  echo "        The inversions are assertions about the fix, not decorations around it."
  exit 0
fi
echo "NOT PROVEN: pre-fix A1 red=$A1 A3 red=$A3 (want >=1 each); fixed green=$GREEN (want 2)."
echo "            An inverted assertion that passes on the pre-fix source is a"
echo "            weakened assertion. Do not ship it."
exit 1
