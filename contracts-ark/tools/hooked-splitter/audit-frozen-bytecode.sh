#!/usr/bin/env bash
# INDEPENDENT bytecode identity check, written for AUDIT_V4_HOOKED_SPLIT_LOCKER.md.
#
# Deliberately NOT prove-frozen-bytecode.sh: that script compares the hook
# against HEAD, so on the rework commit itself its control compares the splitter
# to itself and it exits 1 (finding F-7). It also reads the CURRENT out/ without
# building it. This one builds every side it compares, including this one.
# Builds each baseline in its OWN worktree with its OWN out/, hashes creation
# bytecode, and fires a positive control that MOVES the bytecode.
set -u
cd "$(dirname "$0")/../.."          # contracts-ark
ARK="$PWD"
REPO=$(git rev-parse --show-toplevel)
WT=$(mktemp -d "${TMPDIR:-/tmp}/argus-audit-bytecode.XXXXXX")
cleanup() {
  for d in arcchain taxhook prerework; do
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

mkbase arcchain  origin/arc-chain
mkbase taxhook   df5ddbb
mkbase prerework 7dbed1b
echo

FROZEN="ArgusV4Portal ArgusV4FeeLocker ArgusV4LaunchToken ArgusV4RewardTracker ArgusV4LaunchConfig ArgusTaxToken ArgusPortal ArgusTaxProcessor ArgusDividendTracker ArgusFeeLocker"
rc=0
echo "== TEN FROZEN CONTRACTS: audit branch (3ab6929) vs origin/arc-chain =="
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
