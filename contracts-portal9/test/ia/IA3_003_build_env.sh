#!/usr/bin/env bash
# IA3-003 PoC (IA_SCOPE §9.2, a reproducible script under test/ia/). OFFLINE: no RPC, no broadcast, no key.
#
# Claim: the bytecode of every Portal 9 contract (and so every CREATE2 address the deploy scripts predict) depends on
# the remappings Foundry AUTO-DETECTS from nested lib/ submodules, not only on foundry.toml. The CBOR metadata embeds
# the full remapping list; foundry.toml declares 9 (an explicit-only build embeds 8), the default build embeds every remapping found in lib/*/remappings.txt and
# nested lib/ folders (15 in the IA-3 checkout, 3 of them pointing at directories that do not exist).
#
# What it does: builds ArgusV6LineControl twice into $TMPDIR (default auto-detection, then
# FOUNDRY_AUTO_DETECT_REMAPPINGS=false), computes its CREATE2 address with the anvil config's salt and constructor
# args, and compares both with the address the committed R18/R17c/R17d rehearsal deployed (portal9-predicted-
# addresses.anvil.json). Exit 0 (PoC passes) while the two builds of the SAME source give different addresses.
#
# Run from contracts-portal9/:  bash test/ia/IA3_003_build_env.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
W="${TMPDIR:-/tmp}/ia3-003"
mkdir -p "$W"

addr() { # artifact json -> CREATE2 address under 0x4e59 with the anvil LineControl salt and args; remapping count
  python3 - "$1" <<'EOF'
import json, sys
sys.path.insert(0, "../tools/deploy-config")
from rpc import keccak256
cfg = json.load(open("../docs/portal9/deploy/portal9-deploy-config.anvil.json"))
pred = json.load(open("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json"))
art = json.load(open(sys.argv[1]))
code = bytes.fromhex(art["bytecode"]["object"][2:])
args = bytes.fromhex(pred["constructorArgs"]["LineControl"][2:])
salt = bytes.fromhex(cfg["deploy"]["salts"]["LineControl"][2:])
c2 = bytes.fromhex(cfg["addresses"]["create2Deployer"][2:])
a = "0x" + keccak256(b"\xff" + c2 + salt + keccak256(code + args))[12:].hex()
print(a, len(json.loads(art["rawMetadata"])["settings"]["remappings"]))
EOF
}

forge build src/ArgusV6LineControl.sol --out "$W/auto" --cache-path "$W/auto-cache" >/dev/null
FOUNDRY_AUTO_DETECT_REMAPPINGS=false forge build src/ArgusV6LineControl.sol --out "$W/explicit" \
  --cache-path "$W/explicit-cache" >/dev/null
read -r a_auto n_auto < <(addr "$W/auto/ArgusV6LineControl.sol/ArgusV6LineControl.json")
read -r a_expl n_expl < <(addr "$W/explicit/ArgusV6LineControl.sol/ArgusV6LineControl.json")
committed=$(python3 -c "import json;print(json.load(open('../docs/portal9/deploy/portal9-predicted-addresses.anvil.json'))['line']['LineControl'].lower())")

echo "LineControl, same source, same args, same salt:"
echo "  auto-detected remappings ($n_auto): $a_auto"
echo "  foundry.toml remappings only ($n_expl): $a_expl"
echo "  committed rehearsal (R18..R17d):  $committed"
if [[ "$a_auto" != "$a_expl" ]]; then
  echo "PoC PASSES: the CREATE2 address depends on the build machine's nested submodules (IA3-003)."
  [[ "$a_auto" != "$committed" && "$a_expl" != "$committed" ]] &&
    echo "  and neither reproduces the committed rehearsal's address from this checkout."
  exit 0
fi
echo "PoC FAILS: the build no longer depends on auto-detected remappings (fixed)."
exit 1
