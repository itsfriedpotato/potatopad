#!/usr/bin/env bash
# THE TEN FROZEN CONTRACTS AND THE AUDITED HOOK, HASHED ON BOTH SIDES OF THIS
# ROUND'S CHANGE.
#
# Not a diff. Clean worktrees are checked out at origin/arc-chain and at this
# branch's BASE COMMIT, built with the SAME lib/ and the SAME remappings.txt,
# and every contract's CREATION bytecode is hashed there and here. A diff can be
# empty while a compiler setting moved underneath it; a hash cannot.
#
# 🔴 THIS IS A SEPARATE SCRIPT FROM `tools/hooked-splitter/prove-frozen-bytecode.sh`
# AND IT IS NOT A COPY THAT DRIFTED. That one belongs to the SPLITTER rework
# round: its two negative controls REQUIRE `ArgusV4HookedSplitter` to have moved.
# This round does not touch the splitter - it is being reworked on another branch
# and a merge conflict there is the thing being avoided - so running that script
# here would report failure for a contract that is correct. The controls are
# inverted deliberately: here the splitter must be IDENTICAL and the PORTAL must
# have moved.
#
# The worktrees are created under the scratch dir and removed on exit, including
# on crash and signal.
set -u
cd "$(dirname "$0")/../.."          # contracts-ark
REPO=$(git rev-parse --show-toplevel)
BASE=${BASE_REF:-5ee4e36f67290a0864e40990f209dc6dd7defc0e}
WT=$(mktemp -d "${TMPDIR:-/tmp}/argus-ceiling.XXXXXX")
cleanup() {
  git -C "$REPO" worktree remove --force "$WT/arc"  >/dev/null 2>&1 || true
  git -C "$REPO" worktree remove --force "$WT/base" >/dev/null 2>&1 || true
  rm -rf "$WT"
  git -C "$REPO" worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

hash_of() {
  node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$1"
}

build_at() {  # build_at <ref> <dir>
  git -C "$REPO" worktree add --detach "$2/repo" "$1" >/dev/null 2>&1 || {
    echo "*** could not create a worktree at $1"; return 1; }
  # The SAME lib/ and the SAME remappings. Dependencies are gitignored, so the
  # baseline tree has none; symlinking rather than re-installing is what makes
  # "built with the same lib/" a fact rather than a hope.
  ln -s "$PWD/lib" "$2/repo/contracts-ark/lib"
  cp remappings.txt "$2/repo/contracts-ark/remappings.txt"
  ( cd "$2/repo/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 ) || {
    echo "*** the tree at $1 did not build"; return 1; }
}

FROZEN="ArgusV4Portal ArgusV4FeeLocker ArgusV4LaunchToken ArgusV4RewardTracker ArgusV4LaunchConfig ArgusTaxToken ArgusPortal ArgusTaxProcessor ArgusDividendTracker ArgusFeeLocker"

forge build --skip 'test/**' >/dev/null 2>&1 || { echo "*** the working tree did not build"; exit 1; }

rc=0

# ---------------------------------------------------------------- arc-chain --
# THE TEN FROZEN CONTRACTS, against the merged deploy branch. This is the
# inherited claim: they were frozen before this line existed and are still frozen.
echo "=== the ten frozen contracts, vs origin/arc-chain ==="
build_at origin/arc-chain "$WT/arc" || exit 1
for c in $FROZEN; do
  a="$WT/arc/repo/contracts-ark/out/$c.sol/$c.json"
  b="out/$c.sol/$c.json"
  [ -f "$a" ] && [ -f "$b" ] || { printf '%-26s *** ARTIFACT MISSING\n' "$c"; rc=1; continue; }
  ha=$(hash_of "$a"); hb=$(hash_of "$b")
  if [ "$ha" = "$hb" ]; then printf 'IDENTICAL  %-24s %s\n' "$c" "${ha:0:20}"
  else printf '*** MOVED  %-24s %s -> %s\n' "$c" "${ha:0:20}" "${hb:0:20}"; rc=1; fi
done

# CONTROL. If this comparison cannot tell a moved contract from a frozen one,
# the ten IDENTICALs mean nothing. Perturb ONE frozen source in the baseline
# tree and require the comparison to notice.
printf '\n// control\n' >> "$WT/arc/repo/contracts-ark/src/ArgusV4LaunchConfig.sol"
( cd "$WT/arc/repo/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
ha=$(hash_of "$WT/arc/repo/contracts-ark/out/ArgusV4LaunchConfig.sol/ArgusV4LaunchConfig.json")
hb=$(hash_of "out/ArgusV4LaunchConfig.sol/ArgusV4LaunchConfig.json")
if [ "$ha" = "$hb" ]; then
  echo "  CONTROL FAILED: a perturbed ArgusV4LaunchConfig still hashed IDENTICAL. The check is blind."
  rc=1
else
  echo "  control: a one-comment edit to ArgusV4LaunchConfig hashes DIFFERENT, so the ten mean something"
fi

# --------------------------------------------------------------- base commit --
# THIS ROUND'S CLAIM, and it is the stronger one: against the commit this branch
# was cut from, EVERY contract on the hooked line must be byte-identical except
# the one file this round is allowed to touch.
echo
echo "=== the hooked line, vs the branch base ${BASE:0:7} ==="
build_at "$BASE" "$WT/base" || exit 1

for c in ArgusV4TaxHook ArgusV4HookedSplitter ArgusV4HookedLocker; do
  a="$WT/base/repo/contracts-ark/out/$c.sol/$c.json"
  b="out/$c.sol/$c.json"
  [ -f "$a" ] && [ -f "$b" ] || { printf '%-26s *** ARTIFACT MISSING\n' "$c"; rc=1; continue; }
  ha=$(hash_of "$a"); hb=$(hash_of "$b")
  if [ "$ha" = "$hb" ]; then printf 'IDENTICAL  %-24s %s\n' "$c" "${ha:0:20}"
  else printf '*** MOVED  %-24s %s -> %s   THIS ROUND MAY NOT MOVE IT\n' "$c" "${ha:0:20}" "${hb:0:20}"; rc=1; fi
done

# THE NEGATIVE CONTROL, and it is the one that fires. `ArgusV4HookedPortal` is
# the ONE contract this round changes; against the same baseline it must NOT
# hash equal. Without this, every IDENTICAL above is consistent with a
# comparison that cannot see anything at all.
a="$WT/base/repo/contracts-ark/out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json"
ha=$(hash_of "$a"); hb=$(hash_of "out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json")
if [ "$ha" = "$hb" ]; then
  echo "  CONTROL FAILED: ArgusV4HookedPortal hashes the SAME as the base. Nothing changed, or the check is blind."
  rc=1
else
  echo "  control: ArgusV4HookedPortal hashes DIFFERENT from the base (${ha:0:12} -> ${hb:0:12}),"
  echo "           so the IDENTICALs above are a comparison and not a constant"
fi

exit $rc
