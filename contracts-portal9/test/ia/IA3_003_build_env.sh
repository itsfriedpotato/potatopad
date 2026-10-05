#!/usr/bin/env bash
# IA3-003 REGRESSION (was the IA-3 PoC; IA_SCOPE §9.2, a reproducible script under test/ia/). OFFLINE: no RPC, no
# broadcast, no key. Fixed in IA-R3 (v2.24 §0.16, M's sign-off): foundry.toml sets `auto_detect_remappings = false` and
# declares every remapping the build needs, so the bytecode (CBOR metadata included) depends on foundry.toml only.
#
# Claim tested: the same sources build to the SAME creation bytecode whatever the nested lib/ submodules carry.
# What it does, with every build into $TMPDIR (nothing in the checkout is written):
#   A  this checkout as it is;
#   B  a copy with every lib/**/remappings.txt deleted (a machine whose nested submodules lack them);
#   C  a copy whose nested submodules carry EXTRA remapping files pointing at directories that do not exist (the
#      IA-3 checkout's three phantom entries, e.g. lib/v4-core/node_modules/@ensdomains, and a bogus solmate);
#   D  CONTROL: copy C with auto-detection forced back on (FOUNDRY_AUTO_DETECT_REMAPPINGS=true): the IA-3 failure mode,
#      which must still change the bytecode, so the comparison is shown to be sensitive.
# For each of ArgusV6LineControl, ArgusV6UniV4SpotReader (v4-core) and ArgusV6LaneExecutor (v4-core, v4-periphery,
# permit2, OpenZeppelin): A == B == C byte for byte, D != A, and A's metadata embeds exactly foundry.toml's remappings.
# It also prints LineControl's CREATE2 address (anvil config salt and args) beside the committed rehearsal's, which the
# fix moves (stale evidence, regenerated at the P7-prep re-run; v2.24 §0.16).
#
# Exit 0: the fix holds. Exit 1: the build depends on the nested submodules again (or the control did not bite).
# Run from contracts-portal9/:  bash test/ia/IA3_003_build_env.sh       (~15 s here: four builds of three contracts)
set -euo pipefail
cd "$(dirname "$0")/../.."
W="${TMPDIR:-/tmp}/ia3-003"
rm -rf "$W" && mkdir -p "$W"
SRCS=(src/ArgusV6LineControl.sol src/readers/ArgusV6UniV4SpotReader.sol src/ArgusV6LaneExecutor.sol)
NAMES=(ArgusV6LineControl ArgusV6UniV4SpotReader ArgusV6LaneExecutor)

copy() { # dir: the project without build outputs
  mkdir -p "$1"
  rsync -a --exclude out --exclude cache --exclude broadcast ./ "$1/"
}

build() { # project-dir out-dir [env...]
  local proj=$1 out=$2; shift 2
  (cd "$proj" && env "$@" forge build "${SRCS[@]}" --out "$out" --cache-path "$out-cache" >/dev/null)
}

build . "$W/A"

copy "$W/copyB"
n_removed=$(find "$W/copyB/lib" -name remappings.txt | wc -l | tr -d ' ')
find "$W/copyB/lib" -name remappings.txt -delete
build "$W/copyB" "$W/B"

copy "$W/copyC"
printf 'solmate/=lib/does-not-exist/\n@ensdomains/=node_modules/@ensdomains/\nhardhat/=node_modules/hardhat/\n' \
  >>"$W/copyC/lib/v4-core/remappings.txt"
printf 'forge-std/=lib/forge-std/src/\nds-test/=lib/forge-std/lib/ds-test/src/\n' >"$W/copyC/lib/forge-std/remappings.txt"
build "$W/copyC" "$W/C"
build "$W/copyC" "$W/D" FOUNDRY_AUTO_DETECT_REMAPPINGS=true

python3 - "$W" "$n_removed" "${NAMES[@]}" <<'EOF'
import json, os, re, sys
sys.path.insert(0, "../tools/deploy-config")
from rpc import keccak256
w, n_removed, names = sys.argv[1], sys.argv[2], sys.argv[3:]
sol = {"ArgusV6LineControl": "ArgusV6LineControl.sol", "ArgusV6UniV4SpotReader": "ArgusV6UniV4SpotReader.sol",
       "ArgusV6LaneExecutor": "ArgusV6LaneExecutor.sol"}
toml = open("foundry.toml").read()
declared = re.findall(r'^\s*"([^"]+=[^"]+)",', toml.split("remappings = [", 1)[1].split("]", 1)[0], re.M)
assert re.search(r"^auto_detect_remappings\s*=\s*false\s*$", toml, re.M), "foundry.toml: auto_detect_remappings = false"
ok = True
print(f"remapping files deleted in B: {n_removed}; foundry.toml declares {len(declared)} remappings")
for n in names:
    art = {k: json.load(open(os.path.join(w, k, sol[n], n + ".json"))) for k in "ABCD"}
    code = {k: a["bytecode"]["object"] for k, a in art.items()}
    rem = {k: json.loads(a["rawMetadata"])["settings"]["remappings"] for k, a in art.items()}
    same = code["A"] == code["B"] == code["C"]
    bites = code["D"] != code["A"]
    exact = sorted(r.lstrip(":") for r in rem["A"]) == sorted(declared)
    print(f"{n}: A==B==C {same}; control D differs {bites} (remappings A {len(rem['A'])}, D {len(rem['D'])}); "
          f"A embeds exactly foundry.toml's {exact}; creation code {len(code['A']) // 2 - 1} bytes, "
          f"keccak {keccak256(bytes.fromhex(code['A'][2:])).hex()[:16]}")
    ok &= same and bites and exact
cfg = json.load(open("../docs/portal9/deploy/portal9-deploy-config.anvil.json"))
pred = json.load(open("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json"))
code = bytes.fromhex(json.load(open(os.path.join(w, "A", sol[names[0]], names[0] + ".json")))["bytecode"]["object"][2:])
args = bytes.fromhex(pred["constructorArgs"]["LineControl"][2:])
salt = bytes.fromhex(cfg["deploy"]["salts"]["LineControl"][2:])
c2 = bytes.fromhex(cfg["addresses"]["create2Deployer"][2:])
a = "0x" + keccak256(b"\xff" + c2 + salt + keccak256(code + args))[12:].hex()
print(f"LineControl CREATE2 (anvil salt and args): this build {a}; committed rehearsal "
      f"{pred['line']['LineControl'].lower()} (stale since IA-R3; regenerated at the P7-prep re-run)")
print("REGRESSION PASSES: the bytecode no longer depends on the nested submodules (IA3-003 fixed)." if ok else
      "REGRESSION FAILS: the bytecode depends on the build machine's nested submodules (IA3-003).")
sys.exit(0 if ok else 1)
EOF
