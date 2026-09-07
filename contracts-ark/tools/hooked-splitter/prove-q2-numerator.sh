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

# 🔴 A BUILD FAILURE IS NOT A RED TEST, AND THIS SCRIPT USED TO REPORT IT AS ONE.
#    It greps only for PASS, FAIL and the liqBps rows, so a baseline tree that
#    does not COMPILE produces no matching line, `PRE_GREEN` reads 0, and the
#    verdict below prints "NOT PROVEN: rework-2 green=0" - which reads as "the
#    corrected numerator flips the verdict on rework 2" when what happened is
#    that the test never ran at all. That is the same instrument defect both
#    rounds kept finding in the tests themselves.
#
#    It is REACHABLE, and on `arc-chain` it is the normal case: line 45 copies
#    the CURRENT `ArgusV4HookedLine.t.sol` into a worktree of `$PRE`, and that
#    file has moved forward with the Portal - `V4TokenMeta` gained a fifth field
#    `description` and the hooked Portal's constructor gained arguments - none of
#    which exists in `$PRE`'s `src/`. So it cannot compile there, and no copy of
#    a newer test file into an older tree can fix that.
if echo "$OUT" | grep -qE 'Compiler run failed|^Error( |:)|error\[[0-9]+\]'; then
  echo
  echo "INCONCLUSIVE: the \$PRE tree did not COMPILE, so nothing was measured."
  echo "              This is NOT a red test and must not be read as one."
  echo
  echo "$OUT" | grep -E 'Compiler run failed|^Error( |:)|error\[[0-9]+\]|-->' | head -20
  echo
  echo "              The usual cause: test/fork/ArgusV4HookedLine.t.sol has moved"
  echo "              forward with the Portal's API and \$PRE predates it. The claim"
  echo "              this script proves - that rework 3's test_Q2 numerator is"
  echo "              verdict-preserving - was measured before that drift and is"
  echo "              recorded in VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md section 5."
  echo "              Re-running it needs a \$PRE tree carrying the current Portal,"
  echo "              which no longer exists as a commit."
  exit 2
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
