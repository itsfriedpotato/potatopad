#!/usr/bin/env bash
# Transient mutation harness. Applies ONE python-expressed edit to a file under
# src/, runs a forge command, then restores from a pristine copy and REFUSES to
# exit 0 if the restore did not reproduce the original sha256.
#
#   mutate.sh <file> <python-edit-script> <forge-args...>
set -u
FILE="$1"; shift
EDIT="$1"; shift
PRISTINE="$(mktemp)"
cp "$FILE" "$PRISTINE"
BEFORE="$(shasum -a 256 "$FILE" | awk '{print $1}')"

python3 "$EDIT" "$FILE" || { echo "MUTATION FAILED TO APPLY"; cp "$PRISTINE" "$FILE"; exit 90; }
AFTER_MUT="$(shasum -a 256 "$FILE" | awk '{print $1}')"
if [ "$BEFORE" = "$AFTER_MUT" ]; then
  echo "REFUSING: the mutation was a NO-OP (file unchanged)"; rm -f "$PRISTINE"; exit 91
fi

echo "=== mutant applied: $BEFORE -> $AFTER_MUT ==="
forge "$@" 2>&1 | tail -60
RC=${PIPESTATUS[0]}

cp "$PRISTINE" "$FILE"
RESTORED="$(shasum -a 256 "$FILE" | awk '{print $1}')"
rm -f "$PRISTINE"
if [ "$BEFORE" != "$RESTORED" ]; then
  echo "!!! RESTORE FAILED: $BEFORE != $RESTORED"; exit 92
fi
echo "=== restored, sha256 verified: $RESTORED (forge rc=$RC) ==="
