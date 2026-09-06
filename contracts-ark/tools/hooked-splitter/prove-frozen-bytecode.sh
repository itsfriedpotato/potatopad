#!/usr/bin/env bash
# THE TEN FROZEN CONTRACTS, HASHED ON BOTH SIDES OF THE CHANGE.
#
# Not a diff. A clean worktree is checked out at origin/arc-chain, built with
# the SAME lib/ and the SAME remappings.txt, and every pre-existing contract's
# CREATION bytecode is hashed there and here. A diff can be empty while a
# compiler setting moved underneath it; a hash cannot.
#
# The worktree is created under the scratch dir and removed on exit, including
# on crash and signal - the restore discipline this run's harness already holds.
set -u
cd "$(dirname "$0")/../.."          # contracts-ark
REPO=$(git rev-parse --show-toplevel)
WT=$(mktemp -d "${TMPDIR:-/tmp}/argus-frozen.XXXXXX")
cleanup() {
  git -C "$REPO" worktree remove --force "$WT/repo" >/dev/null 2>&1 || true
  rm -rf "$WT"
  git -C "$REPO" worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

CONTRACTS="ArgusV4Portal ArgusV4FeeLocker ArgusV4LaunchToken ArgusV4RewardTracker ArgusV4LaunchConfig ArgusTaxToken ArgusPortal ArgusTaxProcessor ArgusDividendTracker ArgusFeeLocker"

git -C "$REPO" worktree add --detach "$WT/repo" origin/arc-chain >/dev/null 2>&1 || {
  echo "*** could not create a worktree at origin/arc-chain"; exit 1; }

# The SAME lib/ and the SAME remappings. Dependencies are gitignored, so the
# baseline tree has none; symlinking rather than re-installing is what makes
# "built with the same lib/" a fact rather than a hope.
ln -s "$PWD/lib" "$WT/repo/contracts-ark/lib"
cp remappings.txt "$WT/repo/contracts-ark/remappings.txt"

( cd "$WT/repo/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 ) || {
  echo "*** the baseline tree did not build"; exit 1; }

rc=0
for c in $CONTRACTS; do
  a="$WT/repo/contracts-ark/out/$c.sol/$c.json"
  b="out/$c.sol/$c.json"
  [ -f "$a" ] && [ -f "$b" ] || { printf '%-24s *** ARTIFACT MISSING\n' "$c"; rc=1; continue; }
  ha=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$a")
  hb=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$b")
  if [ "$ha" = "$hb" ]; then printf 'IDENTICAL  %-22s %s\n' "$c" "${ha:0:20}"
  else printf '*** MOVED  %-22s %s -> %s\n' "$c" "${ha:0:20}" "${hb:0:20}"; rc=1; fi
done

# NEGATIVE CONTROL. If this comparison cannot tell a moved contract from a
# frozen one, the ten PASSes above mean nothing. `ArgusV4HookedSplitter` is the
# contract this round rewrites; it must NOT hash equal.
a="$WT/repo/contracts-ark/out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json"
if [ -f "$a" ]; then
  ha=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$a")
  echo "  control: the splitter EXISTS at origin/arc-chain (${ha:0:20}) - it should not"
  rc=1
else
  echo "  control: ArgusV4HookedSplitter does not exist at origin/arc-chain, so a 'no artifact' result"
  echo "           is reachable - which is what makes the ten IDENTICALs above a comparison"
fi

# SECOND CONTROL, and the one that actually fires. Perturb ONE frozen source in
# the baseline tree and require the comparison to notice.
printf '\n// control\n' >> "$WT/repo/contracts-ark/src/ArgusV4LaunchConfig.sol"
( cd "$WT/repo/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
a="$WT/repo/contracts-ark/out/ArgusV4LaunchConfig.sol/ArgusV4LaunchConfig.json"
ha=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$a")
hb=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "out/ArgusV4LaunchConfig.sol/ArgusV4LaunchConfig.json")
if [ "$ha" = "$hb" ]; then
  echo "  CONTROL FAILED: a perturbed ArgusV4LaunchConfig still hashed IDENTICAL. The check is blind."
  rc=1
else
  echo "  control: a one-comment edit to ArgusV4LaunchConfig hashes DIFFERENT, so the ten mean something"
fi

# ---------------------------------------------------------------------------
# THE HOOK. NOT a frozen-for-the-deploy contract - it is THIS LINE's, and it is
# under independent adversarial audit against 7dbed1b right now. The seam is
# frozen for the rework round, so its creation bytecode must be identical to
# HEAD's, and that is checked against HEAD rather than against origin/arc-chain
# (where it does not exist at all).
echo
HWT="$WT/hookbase"
git -C "$REPO" worktree add --detach "$HWT/repo" HEAD >/dev/null 2>&1 || {
  echo "*** could not create a worktree at HEAD"; exit 1; }
ln -s "$PWD/lib" "$HWT/repo/contracts-ark/lib"
cp remappings.txt "$HWT/repo/contracts-ark/remappings.txt"
( cd "$HWT/repo/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 ) || {
  echo "*** the HEAD tree did not build"; exit 1; }

for c in ArgusV4TaxHook; do
  a="$HWT/repo/contracts-ark/out/$c.sol/$c.json"
  ha=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$a")
  hb=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "out/$c.sol/$c.json")
  if [ "$ha" = "$hb" ]; then printf 'IDENTICAL  %-22s %s   (vs HEAD - the audited seam)
' "$c" "${ha:0:20}"
  else printf '*** MOVED  %-22s %s -> %s   THE AUDITED SEAM CHANGED
' "$c" "${ha:0:20}" "${hb:0:20}"; rc=1; fi
done

# CONTROL FOR THAT COMPARISON TOO. The splitter is the contract this round
# rewrites, so against the SAME baseline it must NOT hash equal.
a="$HWT/repo/contracts-ark/out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json"
ha=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "$a")
hb=$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(process.argv[1])).bytecode.object).digest("hex"))' "out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json")
if [ "$ha" = "$hb" ]; then
  echo "  CONTROL FAILED: the splitter hashes the SAME as HEAD. Nothing was reworked, or the check is blind."
  rc=1
else
  echo "  control: ArgusV4HookedSplitter hashes DIFFERENT from HEAD (${ha:0:12} -> ${hb:0:12}), so the hook's IDENTICAL means something"
fi
git -C "$REPO" worktree remove --force "$HWT/repo" >/dev/null 2>&1 || true

exit $rc
