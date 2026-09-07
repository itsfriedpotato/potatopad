#!/usr/bin/env bash
# PROVE THE MUTATION HARNESS RESTORES, by ending it the two ways that have
# actually cost this program work. Run this BEFORE trusting a mutation run.
#
# Each mode applies a real mutation to script/DeployArgusV4Hooked.s.sol and then
# dies. The check is not "the script said it restored" - it is the file's own
# sha256, taken here, outside the process being tested.
#
# ---------------------------------------------------------------------------
# THIS SCRIPT IS EXPECTED TO FAIL ON WINDOWS, AND THE FAILURE IS REAL
# ---------------------------------------------------------------------------
# Measured on win32/Git Bash: `crash` and `exit` pass, `signal` FAILS with an
# empty TRAP, and it leaves the mutation and a leaked .mutbak on disk. That is
# not a defect in this script - it is this script doing its job. Windows has no
# POSIX signals, so the `process.kill(self, "SIGINT")` in the prover's self-test
# terminates the process instead of delivering a catchable signal, and no trap
# runs at all.
#
# So on Windows: a Ctrl+C during a real mutation run leaves the deploy script
# mutated. The backstop is defence 2, which refuses the NEXT run on the leaked
# backup rather than comparing a mutant against a mutant, and it was confirmed
# firing on the same machine. After a red `signal` line here, or after any
# Ctrl+C, delete the .mutbak and `git checkout` the script before doing anything
# else - the negative control at the bottom of this file will also report that
# it could not clean up, because the file it compares against was never
# restored.
set -u
cd "$(dirname "$0")/../.."
S=script/DeployArgusV4Hooked.s.sol
before=$(shasum -a 256 "$S" | cut -d' ' -f1)
echo "pristine $S ${before:0:16}"
rc=0
declare -a MODES=(crash signal exit)
declare -a WANT=(uncaughtException SIGINT exit)
for i in 0 1 2; do
  mode=${MODES[$i]}; want=${WANT[$i]}
  out=$(node tools/v4-hooked-deploy/prove-deploy-mutants.mjs "--self-test=$mode" 2>&1)
  code=$?
  # WHICH TRAP FIRED, not merely that something restored. A check that only looks
  # at the file reports the SIGINT path proven while the `exit` trap did the work.
  if ! grep -q "TRAP=$want" <<<"$out"; then
    echo "  $mode: *** WRONG TRAP - expected TRAP=$want, got: $(grep -o 'TRAP=[A-Za-z]*' <<<"$out" | head -1)"
    rc=1
  fi
  after=$(shasum -a 256 "$S" | cut -d' ' -f1)
  if [ "$before" = "$after" ]; then
    echo "  $mode (exit $code): RESTORED"
  else
    echo "  $mode (exit $code): *** NOT RESTORED - ${after:0:16}"
    rc=1
    cp "$S.mutbak" "$S" 2>/dev/null && rm -f "$S.mutbak"
  fi
  if ls script/*.mutbak >/dev/null 2>&1; then
    echo "  $mode: *** LEAKED BACKUP"; rc=1
  fi
done
# NEGATIVE CONTROL. If the check above cannot tell a restored file from an
# unrestored one, its three PASSes mean nothing.
printf '\n// control\n' >> "$S"
ctrl=$(shasum -a 256 "$S" | cut -d' ' -f1)
if [ "$before" = "$ctrl" ]; then
  echo "  CONTROL FAILED: an edited file compared equal. The check is blind."; rc=1
else
  echo "  control: an edited file compares DIFFERENT, so the three above mean something"
fi
python3 - "$S" <<'PY'
import sys
p=sys.argv[1]
s=open(p).read()
assert s.endswith("\n// control\n"), "control marker missing"
open(p,"w").write(s[:-len("\n// control\n")])
PY
final=$(shasum -a 256 "$S" | cut -d' ' -f1)
[ "$before" = "$final" ] || { echo "*** the control did not clean up"; rc=1; }
exit $rc
