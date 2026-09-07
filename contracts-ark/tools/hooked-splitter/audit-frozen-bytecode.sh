#!/usr/bin/env bash
# INDEPENDENT bytecode identity check, written for AUDIT_V4_HOOKED_SPLIT_LOCKER.md.
#
# Deliberately NOT prove-frozen-bytecode.sh: that script compares the hook
# against HEAD, so on the rework commit itself its control compares the splitter
# to itself and it exits 1 (finding F-7). It also reads the CURRENT out/ without
# building it. This one builds every side it compares, including this one.
# Builds each baseline in its OWN worktree with its OWN out/, hashes creation
# bytecode, and fires a positive control that MOVES the bytecode.
#
# 🔴 ADOPTED BY `ARGUS_V4_HOOKED_SPLITTER_REWORK_2.md` AS THE ANSWER TO F-7, AND
#    CORRECTED IN ONE PLACE. As shipped by the audit this script said, four
#    lines up, "This one builds every side it compares, including this one" -
#    and it built the three worktrees and NOT the current side. So it read the
#    current `out/` without building it, which is precisely the second half of
#    F-7 and precisely the poisoned-artifact exposure the audit's own §1.3
#    measured: `out/` can hold a mutant artifact after a source restore with
#    `git status` clean. The `forge build` below closes it. The header was true
#    of the intent and false of the code, which is the class this engagement
#    keeps finding.
#
#    `prove-frozen-bytecode.sh` is REPLACED BY THIS FILE rather than repaired:
#    its hook half is structurally wrong (it compares against HEAD, so it can
#    only work from a branch whose HEAD predates the rework - a check that has
#    to be run from the wrong commit to pass is not a check), and its ten-frozen
#    half is a subset of what this does.
#
# 🔴 THE BASELINE IS PINNED TO A COMMIT, AND IT USED TO BE `origin/arc-chain`.
#    A gate whose baseline is a moving ref has a verdict that is a function of
#    WHEN it was run, and it is reported as a property of the branch. That is
#    not hypothetical: the independent verification of rework 3 ran this script
#    and got 9/10 and exit 1 on `ArgusV4Portal`, against a report that printed
#    10/10, because arc-chain had gained four dev-buy commits touching that file
#    on the same day the branch was cut. Nothing on the branch had moved. An
#    auditor reading that transcript cannot tell "the branch broke a frozen
#    contract" from "the baseline moved underneath it", which is the only
#    question the gate exists to answer.
#
#    Override with FROZEN_BASE=<ref> when the baseline is deliberately advanced,
#    and change the default here when it is advanced for good. The ref this
#    prints is the ref it used.
set -u
cd "$(dirname "$0")/../.."          # contracts-ark
ARK="$PWD"
REPO=$(git rev-parse --show-toplevel)
FROZEN_BASE="${FROZEN_BASE:-c43d848ae2c84c395af1ccee5405b8a28b5f9534}"
WT=$(mktemp -d "${TMPDIR:-/tmp}/argus-audit-bytecode.XXXXXX")
cleanup() {
  for d in arcchain taxhook prerework; do
    # 🔴 UNLINK BEFORE REMOVING. `mkbase` links this repo's real `lib/` into the
    #    worktree, and `git worktree remove --force` is an `rm -rf` that on a
    #    platform where the link is a directory junction rather than a symlink
    #    DELETES THROUGH IT - taking the forge deps every other tool here needs.
    rm -f "$WT/$d/contracts-ark/lib" 2>/dev/null || true
    rmdir "$WT/$d/contracts-ark/lib" 2>/dev/null || true
    git -C "$REPO" worktree remove --force "$WT/$d" >/dev/null 2>&1 || true
  done
  git -C "$REPO" worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

h() { node -e 'const c=require("crypto"),f=require("fs");const p=process.argv[1];if(!f.existsSync(p)){process.stdout.write("MISSING");process.exit(0)}process.stdout.write(c.createHash("sha256").update(JSON.parse(f.readFileSync(p)).bytecode.object).digest("hex"))' "$1"; }

mkbase() { # $1=name $2=ref
  git -C "$REPO" worktree add --detach "$WT/$1" "$2" >/dev/null 2>&1 || { echo "*** worktree $1 @ $2 failed"; exit 1; }
  ln -s "$ARK/lib" "$WT/$1/contracts-ark/lib"
  cp "$ARK/remappings.txt" "$WT/$1/contracts-ark/remappings.txt"
  ( cd "$WT/$1/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 ) || { echo "*** build $1 failed"; exit 1; }
  echo "built $1 @ $2 (own out/: $WT/$1/contracts-ark/out)"
}

# 🔴 BUILD THE CURRENT SIDE TOO. Every hash below that is not from a worktree is
# read out of `$ARK/out`, and an artifact there can post-date its source: foundry
# keys on content hash, so a restored source with a stale artifact compares
# `git status` clean while `out/` still holds the mutant. Building first is the
# whole of F-7's second half.
echo "== building the CURRENT tree (F-7: never hash an out/ you did not build) =="
( cd "$ARK" && forge build --skip 'test/**' >/dev/null 2>&1 ) || { echo "*** the current tree did not build"; exit 1; }
echo "built current @ $(git -C "$REPO" rev-parse --short HEAD)$(git -C "$REPO" diff --quiet -- "$ARK/src" || echo ' +dirty src/')"
echo

mkbase arcchain  "$FROZEN_BASE"
mkbase taxhook   df5ddbb
mkbase prerework 7dbed1b
echo

FROZEN="ArgusV4Portal ArgusV4FeeLocker ArgusV4LaunchToken ArgusV4RewardTracker ArgusV4LaunchConfig ArgusTaxToken ArgusPortal ArgusTaxProcessor ArgusDividendTracker ArgusFeeLocker"
rc=0
echo "== TEN FROZEN CONTRACTS: $(git -C "$REPO" rev-parse --short HEAD) vs $(git -C "$REPO" rev-parse --short "$FROZEN_BASE") (pinned) =="
n=0
for c in $FROZEN; do
  a=$(h "$WT/arcchain/contracts-ark/out/$c.sol/$c.json")
  b=$(h "$ARK/out/$c.sol/$c.json")
  if [ "$a" = "MISSING" ] || [ "$b" = "MISSING" ]; then printf '%-24s *** ARTIFACT MISSING\n' "$c"; rc=1; continue; fi
  if [ "$a" = "$b" ]; then printf 'IDENTICAL  %-24s %s\n' "$c" "${a:0:24}"; n=$((n+1))
  else printf '*** MOVED  %-24s %s -> %s\n' "$c" "${a:0:24}" "${b:0:24}"; rc=1; fi
done
echo "  $n/10 identical"
echo
echo "== ArgusV4TaxHook vs its audited build (df5ddbb) and vs pre-rework (7dbed1b) =="
for base in taxhook prerework; do
  a=$(h "$WT/$base/contracts-ark/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
  b=$(h "$ARK/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
  if [ "$a" = "$b" ]; then printf 'IDENTICAL  ArgusV4TaxHook vs %-10s %s\n' "$base" "${a:0:24}"
  else printf '*** MOVED  ArgusV4TaxHook vs %-10s %s -> %s\n' "$base" "${a:0:24}" "${b:0:24}"; rc=1; fi
done
echo
echo "== POSITIVE CONTROL: perturb a frozen source in the baseline tree and require a MOVE =="
printf '\n// audit positive control\n' >> "$WT/arcchain/contracts-ark/src/ArgusFeeLocker.sol"
( cd "$WT/arcchain/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
a=$(h "$WT/arcchain/contracts-ark/out/ArgusFeeLocker.sol/ArgusFeeLocker.json")
b=$(h "$ARK/out/ArgusFeeLocker.sol/ArgusFeeLocker.json")
if [ "$a" = "$b" ]; then echo "  *** CONTROL FAILED: perturbed ArgusFeeLocker still IDENTICAL - the check is blind"; rc=1
else echo "  CONTROL FIRES: perturbed ArgusFeeLocker ${a:0:20} != ${b:0:20}"; fi

echo "== POSITIVE CONTROL 2: the hook, perturbed in the df5ddbb tree, must MOVE =="
printf '\n// audit positive control\n' >> "$WT/taxhook/contracts-ark/src/ArgusV4TaxHook.sol"
( cd "$WT/taxhook/contracts-ark" && forge build --skip 'test/**' >/dev/null 2>&1 )
a=$(h "$WT/taxhook/contracts-ark/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
b=$(h "$ARK/out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json")
if [ "$a" = "$b" ]; then echo "  *** CONTROL FAILED: perturbed hook still IDENTICAL"; rc=1
else echo "  CONTROL FIRES: perturbed ArgusV4TaxHook ${a:0:20} != ${b:0:20}"; fi
exit $rc
