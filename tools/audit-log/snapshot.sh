#!/usr/bin/env bash
# Cut an audit hand-off snapshot of the Portal 9 audit record at one commit.
#
#   tools/audit-log/snapshot.sh <ref> <out-dir>
#
# Archives, as they are at <ref> (git archive, nothing from the working tree):
#   - docs/portal9/audit/AUDIT_CHANGELOG.md and AUDIT_TEST_INDEX.md;
#   - every docs/portal9/audit/*_FINDINGS.md and *_REPORT.md, and IA_SCOPE.md;
#   - every test file AUDIT_TEST_INDEX.md (at <ref>) names that exists at <ref>.
# Writes <out-dir>/audit-snapshot-<shortsha>.zip and <out-dir>/MANIFEST.txt: ref, full SHA, commit date, snapshot
# time, the zip's size and sha256, sha256 and size of every archived file, and the index rows whose fix is not in <ref>
# (their file absent at <ref>, or archived only as its pre-fix copy), each with its home commit. MANIFEST.txt is
# overwritten on each run: use one <out-dir> per hand-off. Never writes inside the repository; read-only git; no network.
set -euo pipefail

die() { echo "snapshot: $*" >&2; exit 2; }
[ $# -eq 2 ] || die "usage: $0 <ref> <out-dir>"
REF_IN=$1
OUT_IN=$2

TOP=$(git --no-optional-locks rev-parse --show-toplevel) || die "not in a git repository"
cd "$TOP"
SHA=$(git --no-optional-locks rev-parse --verify --quiet "$REF_IN^{commit}") || die "unknown ref $REF_IN"
SHORT=${SHA:0:8}

# Refuse an out-dir inside the repository (resolved through symlinks, before anything is created).
OUT=$(python3 -c 'import os,sys; print(os.path.realpath(os.path.expanduser(sys.argv[1])))' "$OUT_IN")
REAL_TOP=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$TOP")
case "$OUT/" in
  "$REAL_TOP/"*) die "out-dir $OUT is inside the repository ($REAL_TOP); choose a path outside it" ;;
esac
mkdir -p "$OUT"

AUDIT=docs/portal9/audit
git --no-optional-locks cat-file -e "$SHA:$AUDIT/AUDIT_TEST_INDEX.md" 2>/dev/null \
  || die "$AUDIT/AUDIT_TEST_INDEX.md does not exist at $REF_IN ($SHORT)"

TMP=$(mktemp -d "${TMPDIR:-/tmp}/audit-snapshot.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# Docs at <ref>.
git --no-optional-locks ls-tree --name-only "$SHA" "$AUDIT/" \
  | grep -E "^$AUDIT/(AUDIT_CHANGELOG\.md|AUDIT_TEST_INDEX\.md|IA_SCOPE\.md|[^/]*_FINDINGS\.md|[^/]*_REPORT\.md)$" \
  > "$TMP/docs.txt" || true
# Test files the index names, present at <ref> (check.py reads the index at <ref>).
python3 tools/audit-log/check.py --ref "$SHA" --list-files > "$TMP/tests.txt"
cat "$TMP/docs.txt" "$TMP/tests.txt" > "$TMP/files.txt"
N=$(wc -l < "$TMP/files.txt" | tr -d ' ')
[ "$N" -gt 0 ] || die "no files selected at $SHORT (n = 0 is a stop)"

# Index files absent at <ref>, with the home commit the index gives them.
PYTHONDONTWRITEBYTECODE=1 python3 - "$SHA" > "$TMP/absent.txt" <<'PY'
import subprocess, sys
sys.path.insert(0, "tools/audit-log")
import check
sha = sys.argv[1]
text = subprocess.run(["git", "--no-optional-locks", "show", f"{sha}:docs/portal9/audit/AUDIT_TEST_INDEX.md"],
                      capture_output=True, text=True, check=True).stdout
def ok(*a):
    return subprocess.run(["git", "--no-optional-locks", *a], capture_output=True).returncode == 0
absent, older = {}, {}
for r in check.parse_index(text):
    f = check.posixpath.normpath(check.TEST_ROOT + r["path"])  # IA-M2: ../tools/ rows
    if r["home"] and ok("merge-base", "--is-ancestor", r["home"], sha):
        continue
    (older if ok("cat-file", "-e", f"{sha}:{f}") else absent).setdefault(f, set()).add(r["home"])
for f, h in absent.items():
    print(f"absent\t{f}\thome {', '.join(sorted(map(str, h)))}")
for f, h in older.items():
    print(f"older\t{f}\tfixed copy at {', '.join(sorted(map(str, h)))}")
PY

ZIP="$OUT/audit-snapshot-$SHORT.zip"
# shellcheck disable=SC2046
git --no-optional-locks archive --format=zip --prefix="audit-snapshot-$SHORT/" -o "$ZIP" "$SHA" -- $(cat "$TMP/files.txt")

{
  echo "Portal 9 audit snapshot"
  echo "ref:          $REF_IN"
  echo "sha:          $SHA"
  echo "commit date:  $(git --no-optional-locks log -1 --format=%cI "$SHA")"
  echo "snapshot at:  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "zip:          $(basename "$ZIP")"
  echo "zip bytes:    $(wc -c < "$ZIP" | tr -d ' ')"
  echo "zip sha256:   $(shasum -a 256 "$ZIP" | cut -d' ' -f1)"
  echo "files:        $N"
  echo
  echo "sha256  bytes  path (inside the zip under audit-snapshot-$SHORT/)"
  while IFS= read -r f; do
    git --no-optional-locks show "$SHA:$f" > "$TMP/blob"
    printf '%s  %s  %s\n' "$(shasum -a 256 "$TMP/blob" | cut -d' ' -f1)" "$(wc -c < "$TMP/blob" | tr -d ' ')" "$f"
  done < "$TMP/files.txt"
  echo
  if [ -s "$TMP/absent.txt" ]; then
    echo "Index rows whose home commit is not in $SHORT (their fix is on a branch this ref does not contain):"
    if grep -q '^absent' "$TMP/absent.txt"; then
      echo "  Not at $SHORT, so not in this snapshot (each lives at its home commit):"
      grep '^absent' "$TMP/absent.txt" | cut -f2- | sed 's/^/    /'
    fi
    if grep -q '^older' "$TMP/absent.txt"; then
      echo "  In this snapshot as they are at $SHORT, which predates the fix (the copy the index cites is at the commit named):"
      grep '^older' "$TMP/absent.txt" | cut -f2- | sed 's/^/    /'
    fi
  else
    echo "Every index row's home commit is in $SHORT: every cited test file is in this snapshot as cited."
  fi
} > "$OUT/MANIFEST.txt"

echo "snapshot: $ZIP ($N files, $(wc -c < "$ZIP" | tr -d ' ') bytes); manifest $OUT/MANIFEST.txt"
