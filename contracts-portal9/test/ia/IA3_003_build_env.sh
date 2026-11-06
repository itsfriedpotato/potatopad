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
# IA-F3 (IA-V-A V-A-07 / A10): ALL 17 DEPLOYED CONTRACTS, as tools/portal9-deploy builds them: the 16 of stage A from
# the plain build, and the Portal (stage B) from the build linked to that variant's own ArgusV6LaunchMath CREATE2
# address (committed config salt and create2Deployer, as `tools/portal9-deploy launchmath` computes it). For each of
# the 17: A == B == C byte for byte, D != A, and A's metadata embeds exactly foundry.toml's remappings (the Portal's
# also its one library). It also prints LineControl's CREATE2 address (anvil config salt and args) beside the committed
# rehearsal's, which the fix moves (stale evidence, regenerated at the P7-prep re-run; v2.24 §0.16).
#   E  IA-F3 (V-A-07): tools/portal9-deploy REFUSES, before building or writing anything, when forge resolves other
#      remapping settings than foundry.toml's: (E1) FOUNDRY_AUTO_DETECT_REMAPPINGS=true exported around `predict`;
#      (E2) FOUNDRY_REMAPPINGS with an extra entry; (E3) a contracts-portal9/remappings.txt (in a copy: a tool copy whose
#      contracts-portal9 is copy B). Control: in this environment the same check passes. docs/portal9/deploy is unchanged.
#
# Exit 0: the fix holds. Exit 1: the build depends on the nested submodules again (or the control did not bite), or
# the tool ran under a remapping setting it must refuse.
# Run from contracts-portal9/:  bash test/ia/IA3_003_build_env.sh       (four plain and four linked builds of the
# deployed sources: ~70 s here, IA-F3; the three-contract version took ~15 s)
set -euo pipefail
cd "$(dirname "$0")/../.."
W="${TMPDIR:-/tmp}/ia3-003"
rm -rf "$W" && mkdir -p "$W"
# The 16 stage-A contracts (tools/portal9-deploy CONTRACTS, minus the Portal), plain build.
SRCS=(src/ArgusV6LineControl.sol src/ArgusV6QuoteRegistry.sol src/ArgusV6FeeRouter.sol src/ArgusV6LaneExecutor.sol
  src/ArgusV6IdentityClaims.sol src/ArgusV6CreatorRegistry.sol src/ArgusV6TakeoverDesk.sol
  src/factories/ArgusV6TokenFactory.sol src/factories/ArgusV6PartsFactory.sol src/factories/ArgusV6HookFactory.sol
  src/readers/ArgusV6UniV3TwapReader.sol src/readers/ArgusV6AeroLiteTwapReader.sol
  src/readers/ArgusV6UniV4SpotReader.sol src/factories/ArgusV6BasketFactory.sol src/ArgusV6Zap.sol
  src/libraries/ArgusV6LaunchMath.sol)
NAMES=()
for f in "${SRCS[@]}"; do NAMES+=("$(basename "$f" .sol)"); done
[ "${#NAMES[@]}" -eq 16 ] || { echo "expected 16 stage-A sources, got ${#NAMES[@]}"; exit 1; }
LIB_ID=src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath
CONFIG=../docs/portal9/deploy/portal9-deploy-config.json

copy() { # dir: the project without build outputs
  mkdir -p "$1"
  rsync -a --exclude out --exclude cache --exclude broadcast ./ "$1/"
}

launchmath() { # plain-out-dir: ArgusV6LaunchMath's CREATE2 address from that build (as tools/portal9-deploy computes it)
  python3 - "$1" "$CONFIG" <<'PY'
import json, sys
sys.path.insert(0, "../tools/deploy-config")
from rpc import keccak256
code = bytes.fromhex(json.load(open(sys.argv[1] + "/ArgusV6LaunchMath.sol/ArgusV6LaunchMath.json"))["bytecode"]["object"][2:])
cfg = json.load(open(sys.argv[2]))
salt = bytes.fromhex(cfg["deploy"]["salts"]["LaunchMath"][2:])
c2 = bytes.fromhex(cfg["addresses"]["create2Deployer"][2:])
print("0x" + keccak256(b"\xff" + c2 + salt + keccak256(code))[12:].hex())
PY
}

build() { # project-dir out-dir [env...]: the 16 plain, then the Portal linked to this build's LaunchMath address
  local proj=$1 out=$2; shift 2
  (cd "$proj" && env "$@" forge build "${SRCS[@]}" --out "$out" --cache-path "$out-cache" >/dev/null)
  local lib; lib=$(launchmath "$out")
  (cd "$proj" && env "$@" forge build src/ArgusV6Portal.sol --libraries "$LIB_ID:$lib" --out "$out-linked" \
    --cache-path "$out-linked-cache" >/dev/null)
  echo "  built $(basename "$out"): 16 plain + Portal linked to $lib"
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

# E (IA-F3, V-A-07): tools/portal9-deploy refuses before building or writing anything.
deploy_state() { find ../docs/portal9/deploy -type f -exec shasum {} + | sort | shasum; }
before=$(deploy_state)
e_ok=1
refuses() { # label expected-message command...
  local label=$1 want=$2; shift 2
  local out rc=0
  out=$("$@" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ] && grep -q "$want" <<<"$out"; then
    echo "E $label: refused (exit $rc): $(grep -o "REFUSING: forge resolves [^?]*" <<<"$out" | head -1)"
  else
    echo "E $label: NOT REFUSED as expected (exit $rc): ${out:0:300}"; e_ok=0
  fi
}
refuses E1 "auto_detect_remappings = true" env FOUNDRY_AUTO_DETECT_REMAPPINGS=true ../tools/portal9-deploy predict
refuses E2 "remappings, not exactly foundry.toml" env FOUNDRY_REMAPPINGS="solmate/=lib/does-not-exist/" \
  ../tools/portal9-deploy predict
mkdir -p "$W/repo/tools/deploy-config"
cp ../tools/portal9-deploy "$W/repo/tools/"
cp ../tools/deploy-config/rpc.py ../tools/deploy-config/safe_creation.py "$W/repo/tools/deploy-config/"
ln -s "$W/copyB" "$W/repo/contracts-portal9"
printf 'solmate/=lib/does-not-exist/\n' >"$W/copyB/remappings.txt" # after B's build
refuses E3 "remappings, not exactly foundry.toml" python3 "$W/repo/tools/portal9-deploy" predict
if python3 -c 'from importlib.machinery import SourceFileLoader as L
L("pd", "../tools/portal9-deploy").load_module().require_build_settings()'; then
  echo "E control: this environment passes the same check"
else
  echo "E control: FAILED in this environment"; e_ok=0
fi
[ "$(deploy_state)" = "$before" ] && echo "E: docs/portal9/deploy unchanged" || { echo "E: docs/portal9/deploy CHANGED"; e_ok=0; }

python3 - "$W" "$n_removed" "$e_ok" "${NAMES[@]}" <<'EOF'
import json, os, re, sys
sys.path.insert(0, "../tools/deploy-config")
from rpc import keccak256
w, n_removed, e_ok, names = sys.argv[1], sys.argv[2], sys.argv[3] == "1", sys.argv[4:]
# (name, plain or linked): the 16 plain contracts, then the Portal from each variant's linked build
targets = [(n, "") for n in names] + [("ArgusV6Portal", "-linked")]
assert len(targets) == 17, len(targets)
toml = open("foundry.toml").read()
declared = re.findall(r'^\s*"([^"]+=[^"]+)",', toml.split("remappings = [", 1)[1].split("]", 1)[0], re.M)
assert re.search(r"^auto_detect_remappings\s*=\s*false\s*$", toml, re.M), "foundry.toml: auto_detect_remappings = false"
ok = True
print(f"remapping files deleted in B: {n_removed}; foundry.toml declares {len(declared)} remappings")
for n, linked in targets:
    art = {k: json.load(open(os.path.join(w, k + linked, n + ".sol", n + ".json"))) for k in "ABCD"}
    code = {k: a["bytecode"]["object"] for k, a in art.items()}
    meta = {k: json.loads(a["rawMetadata"])["settings"] for k, a in art.items()}
    rem = {k: m["remappings"] for k, m in meta.items()}
    same = code["A"] == code["B"] == code["C"]
    bites = code["D"] != code["A"]
    exact = sorted(r.lstrip(":") for r in rem["A"]) == sorted(declared)
    libs = "" if not linked else f"; libraries {list(meta['A'].get('libraries', {}).values())}"
    exact &= not linked or len(meta["A"].get("libraries", {})) == 1
    print(f"{n}{' (linked)' if linked else ''}: A==B==C {same}; control D differs {bites} (remappings A "
          f"{len(rem['A'])}, D {len(rem['D'])}); A embeds exactly foundry.toml's {exact}{libs}; creation code "
          f"{len(code['A']) // 2 - 1} bytes, keccak {keccak256(bytes.fromhex(code['A'][2:])).hex()[:16]}")
    ok &= same and bites and exact
print(f"{len(targets)} contracts compared; tools/portal9-deploy refusals (E) {'hold' if e_ok else 'FAIL'}")
ok &= e_ok
cfg = json.load(open("../docs/portal9/deploy/portal9-deploy-config.anvil.json"))
pred = json.load(open("../docs/portal9/deploy/portal9-predicted-addresses.anvil.json"))
code = bytes.fromhex(json.load(open(os.path.join(w, "A", names[0] + ".sol", names[0] + ".json")))["bytecode"]["object"][2:])
args = bytes.fromhex(pred["constructorArgs"]["LineControl"][2:])
salt = bytes.fromhex(cfg["deploy"]["salts"]["LineControl"][2:])
c2 = bytes.fromhex(cfg["addresses"]["create2Deployer"][2:])
a = "0x" + keccak256(b"\xff" + c2 + salt + keccak256(code + args))[12:].hex()
print(f"LineControl CREATE2 (anvil salt and args): this build {a}; committed rehearsal "
      f"{pred['line']['LineControl'].lower()} (stale since IA-R3; regenerated at the P7-prep re-run)")
print("REGRESSION PASSES: the bytecode of all 17 no longer depends on the nested submodules, and the deploy tool "
      "refuses other remapping settings (IA3-003, V-A-07)." if ok else
      "REGRESSION FAILS: the bytecode depends on the build machine's nested submodules, or the deploy tool ran under "
      "other remapping settings (IA3-003, V-A-07).")
sys.exit(0 if ok else 1)
EOF
