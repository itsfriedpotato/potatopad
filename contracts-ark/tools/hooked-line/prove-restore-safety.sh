#!/usr/bin/env bash
# PROVE THE MUTATION HARNESS RESTORES, by ending it the two ways that have
# actually cost this program work. Run this BEFORE trusting a mutation run.
#
# Each mode applies a real mutation to src/ArgusV4TaxHook.sol and then dies. The
# check is not "the script said it restored" - it is the file's own sha256, taken
# here, outside the process being tested.
set -u
cd "$(dirname "$0")/../.."
HOOK=src/ArgusV4TaxHook.sol
before=$(shasum -a 256 "$HOOK" | cut -d' ' -f1)
echo "pristine $HOOK ${before:0:16}"
rc=0
declare -a MODES=(crash signal exit)
declare -a WANT=(uncaughtException SIGINT exit)
for i in 0 1 2; do
  mode=${MODES[$i]}; want=${WANT[$i]}
  out=$(node tools/hooked-line/prove-hooked-mutants.mjs "--self-test=$mode" 2>&1)
  code=$?
  # WHICH TRAP FIRED, not merely that something restored. The first draft of
  # this script reported the SIGINT path proven while the `exit` trap had done
  # the work, because it only checked the file.
  if ! grep -q "TRAP=$want" <<<"$out"; then
    echo "  $mode: *** WRONG TRAP - expected TRAP=$want, got: $(grep -o 'TRAP=[A-Za-z]*' <<<"$out" | head -1)"
    rc=1
  fi
  after=$(shasum -a 256 "$HOOK" | cut -d' ' -f1)
  if [ "$before" = "$after" ]; then
    echo "  $mode (exit $code): RESTORED"
  else
    echo "  $mode (exit $code): *** NOT RESTORED - ${after:0:16}"
    rc=1
    cp "$HOOK.mutbak" "$HOOK" 2>/dev/null && rm -f "$HOOK.mutbak"
  fi
  if ls src/*.mutbak >/dev/null 2>&1; then
    echo "  $mode: *** LEAKED BACKUP"; rc=1
  fi
done
# NEGATIVE CONTROL. If the check above cannot tell a restored file from an
# unrestored one, its three PASSes mean nothing. Break the file on purpose and
# require the comparison to notice.
printf '\n// control\n' >> "$HOOK"
ctrl=$(shasum -a 256 "$HOOK" | cut -d' ' -f1)
if [ "$before" = "$ctrl" ]; then
  echo "  CONTROL FAILED: an edited file compared equal. The check is blind."; rc=1
else
  echo "  control: an edited file compares DIFFERENT, so the three above mean something"
fi
python3 - "$HOOK" <<'PY'
import sys
p=sys.argv[1]
s=open(p).read()
assert s.endswith("\n// control\n"), "control marker missing"
open(p,"w").write(s[:-len("\n// control\n")])
PY
final=$(shasum -a 256 "$HOOK" | cut -d' ' -f1)
[ "$before" = "$final" ] || { echo "*** the control did not clean up"; rc=1; }
exit $rc
