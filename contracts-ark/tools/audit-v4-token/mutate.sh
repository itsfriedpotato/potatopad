#!/bin/bash
# Transient src/ mutation with an UNCONDITIONAL restore.
# usage: mutate.sh <file> <python-patch-script> <test-args...>
set -uo pipefail
F="$1"; PATCHER="$2"; shift 2
BAK="${F}.audit-bak"
[ -e "$BAK" ] && { echo "REFUSE: $BAK already exists - a previous run did not restore"; exit 2; }
cp "$F" "$BAK"
trap 'cp "$BAK" "$F"; rm -f "$BAK"; echo "--- src restored ---"' EXIT
python3 "$PATCHER" "$F" || { echo "PATCH FAILED"; exit 2; }
forge test "$@" 2>&1 | tail -"${MUTATE_TAIL:-6}"
