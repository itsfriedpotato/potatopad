#!/usr/bin/env bash
# Regenerates contracts-migrate/test/fixtures/portal9/ from the pinned Portal 9 commit: creation bytecode only, compiled
# by Portal 9's own foundry.toml (via-IR) from a git archive of that commit with its own pinned submodule commits. Nothing
# here touches another branch or worktree: `git archive` reads objects, and the build happens in a temp directory.
#
#   tools/migrate-checks/scripts/build-portal9-fixture.sh        # writes the fixture
#   tools/migrate-checks/scripts/build-portal9-fixture.sh --check # rebuilds, and fails if the committed fixture differs
#
# The result has to be byte-reproducible, or the pin means nothing, so --check is the proof.
set -euo pipefail

PIN=da459cd130e0a6a9d356b2676fbcfae370a5104e
EXPECTED_SRC_TREE=1d6915f47453d1771aa2f73c0d3de6ca67608b45
CONTRACTS=(ArgusV6LineControl ArgusV6QuoteRegistry ArgusV6FeeRouter ArgusV6VestingVault ArgusV6LaneExecutor ArgusV6IdentityClaims
  ArgusV6CreatorRegistry ArgusV6TakeoverDesk ArgusV6TokenFactory ArgusV6PartsFactory ArgusV6HookFactory ArgusV6BasketFactory
  ArgusV6Zap ArgusV6LaunchMath ArgusV6Portal)

root="$(git rev-parse --show-toplevel)"
out="$root/contracts-migrate/test/fixtures/portal9"
tree="$(git rev-parse "$PIN:contracts-portal9/src")"
[ "$tree" = "$EXPECTED_SRC_TREE" ] || { echo "src tree at $PIN is $tree, expected $EXPECTED_SRC_TREE" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git archive "$PIN" contracts-portal9 | tar -x -C "$work"
cd "$work/contracts-portal9"

fetch() { # path url
  local sha; sha="$(git -C "$root" rev-parse "$PIN:contracts-portal9/$1")"
  rmdir "$1" 2>/dev/null || true
  git init -q "$1"; git -C "$1" remote add origin "$2"; git -C "$1" fetch -q --depth 1 origin "$sha"; git -C "$1" checkout -q FETCH_HEAD
}
fetch lib/forge-std https://github.com/foundry-rs/forge-std
fetch lib/openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts
fetch lib/permit2 https://github.com/Uniswap/permit2
fetch lib/v4-core https://github.com/Uniswap/v4-core
fetch lib/v4-periphery https://github.com/Uniswap/v4-periphery
solmate="$(git -C lib/v4-core ls-tree HEAD lib/solmate | awk '{print $3}')"
rm -rf lib/v4-core/lib/solmate
git init -q lib/v4-core/lib/solmate; git -C lib/v4-core/lib/solmate remote add origin https://github.com/transmissions11/solmate
git -C lib/v4-core/lib/solmate fetch -q --depth 1 origin "$solmate"; git -C lib/v4-core/lib/solmate checkout -q FETCH_HEAD

forge build --skip test --skip script >/dev/null

gen="$work/gen"; mkdir -p "$gen"
python3 -I - "$gen" "$PIN" "$tree" "$(forge --version | head -1)" "${CONTRACTS[@]}" <<'PY'
import hashlib, json, os, re, sys
gen, pin, tree, forge_version, *names = sys.argv[1:]
manifest = {"portal9Commit": pin, "srcTree": tree, "forge": forge_version, "contracts": {}}
for n in names:
    a = json.load(open(f"out/{n}.sol/{n}.json"))
    hex_ = a["bytecode"]["object"]
    open(os.path.join(gen, f"{n}.hex"), "w").write(hex_)
    entry = {"bytes": (len(hex_) - 2) // 2, "sha256": hashlib.sha256(hex_.encode()).hexdigest()}
    m = re.search(r"__\$[0-9a-f]{34}\$__", hex_)
    if m:
        entry["linkPlaceholder"] = m.group(0)
    manifest["contracts"][n] = entry
open(os.path.join(gen, "manifest.json"), "w").write(json.dumps(manifest, indent=2) + "\n")
PY

if [ "${1:-}" = "--check" ]; then
  diff -r "$gen" "$out" && echo "fixture reproduced byte for byte from $PIN (src tree $tree)"
else
  rm -rf "$out"; mkdir -p "$out"; cp "$gen"/* "$out"/
  echo "wrote $out from $PIN (src tree $tree)"
fi
