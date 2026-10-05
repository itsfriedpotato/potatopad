#!/usr/bin/env python3
"""Check docs/portal9/audit/AUDIT_TEST_INDEX.md against git.

Every index row names a test as `test/<path>::<function>` (or a script, `test/<path>.sh`, with no function; or, since
IA-M2, a Python unit test of an off-chain tool, `../tools/<path>/test_<x>.py::<Class>.<method>`, found as `def <method>(`)
and, in its "Passes on" column, the commit the source report ran it on (the row's home commit: the first 8-40 hex SHA in that
cell). For each row this checks, read-only, that the file exists and that `function <name>(` appears in it:

  - at REF, when the home commit is REF or an ancestor of REF (the fix is on this line);
  - otherwise at the home commit, and the row is reported as "off-ref" (its fix lives on a branch REF does not contain
    yet, e.g. portal9/ia-fix-2 seen from portal9/ia-fix-1). With --strict an off-ref row is a miss: use it on the merged
    tree (IA-M and later), where every row must resolve at REF.

The index itself is read at REF (`git show REF:docs/portal9/audit/AUDIT_TEST_INDEX.md`), or from --index FILE (a
working-tree file, to check before committing).

Read-only git (cat-file, show, merge-base, rev-parse; all with --no-optional-locks). No network: a home commit that is
not in the local object store is a miss ("run git fetch").

    python3 tools/audit-log/check.py                 # REF = HEAD
    python3 tools/audit-log/check.py --ref origin/portal9/ia-fixed --strict
    python3 tools/audit-log/check.py --index docs/portal9/audit/AUDIT_TEST_INDEX.md
    python3 tools/audit-log/check.py --list-files    # test files the index names at REF (used by snapshot.sh)

Exit 0 when every row resolves; 1 with the list of misses; 2 on a usage or git error.
"""
import argparse
import posixpath
import re
import subprocess
import sys

INDEX = "docs/portal9/audit/AUDIT_TEST_INDEX.md"
TEST_ROOT = "contracts-portal9/"  # index paths are relative to contracts-portal9/, like every forge command
TEST_REF = re.compile(r"`(test/[^`:\s]+?\.(?:t\.)?sol)::(\w+)`|`(test/[^`\s]+?\.sh)`"
                      r"|`(\.\./tools/[^`:\s]+?/test_\w+\.py)::(?:\w+\.)?(\w+)`")
SHA = re.compile(r"\b[0-9a-f]{8,40}\b")


def git(*args, check=True):
    p = subprocess.run(["git", "--no-optional-locks", *args], capture_output=True, text=True)
    if check and p.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {p.stderr.strip()}")
    return p


def resolve(ref):
    p = git("rev-parse", "--verify", "--quiet", ref + "^{commit}", check=False)
    return p.stdout.strip() if p.returncode == 0 else None


def show(commit, path):
    p = git("show", f"{commit}:{posixpath.normpath(path)}", check=False)  # ../tools/ rows: contracts-portal9/../tools
    return p.stdout if p.returncode == 0 else None


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def parse_index(text):
    """Rows of every table whose second column names a test. Returns dicts: line, id, path, name, home."""
    rows = []
    for n, line in enumerate(text.splitlines(), 1):
        if not line.startswith("|") or line.startswith("|---"):
            continue
        c = cells(line)
        if len(c) < 6:
            continue
        m = TEST_REF.search(c[1])
        if not m:
            continue
        if m.group(1):
            path, name = m.group(1), m.group(2)
        elif m.group(3):
            path, name = m.group(3), None
        else:
            path, name = m.group(4), m.group(5)
        shas = SHA.findall(c[5])
        rid = re.sub(r"<[^>]+>", "", c[0]).strip()
        rows.append(dict(line=n, id=rid, path=path, name=name, home=shas[0] if shas else None))
    return rows


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ref", default="HEAD", help="ref to check at (default HEAD)")
    ap.add_argument("--index", help="read the index from this working-tree file instead of REF")
    ap.add_argument("--strict", action="store_true", help="every row must resolve at REF (no off-ref rows)")
    ap.add_argument("--list-files", action="store_true", help="print the test files the index names that exist at REF")
    a = ap.parse_args()

    try:
        top = git("rev-parse", "--show-toplevel").stdout.strip()
    except RuntimeError as e:
        print(f"check: not in a git repository ({e})", file=sys.stderr)
        return 2
    import os
    os.chdir(top)

    ref = resolve(a.ref)
    if not ref:
        print(f"check: unknown ref {a.ref}", file=sys.stderr)
        return 2
    if a.index:
        try:
            text = open(a.index, encoding="utf-8").read()
        except OSError as e:
            print(f"check: {e}", file=sys.stderr)
            return 2
        src = a.index
    else:
        text = show(ref, INDEX)
        if text is None:
            print(f"check: {INDEX} does not exist at {a.ref} ({ref[:8]})", file=sys.stderr)
            return 2
        src = f"{a.ref}:{INDEX}"

    rows = parse_index(text)
    if not rows:
        print(f"check: no test rows parsed from {src} (n = 0 is a stop, not a pass)", file=sys.stderr)
        return 1

    if a.list_files:
        seen = []
        for r in rows:
            f = posixpath.normpath(TEST_ROOT + r["path"])
            if f not in seen and show(ref, f) is not None:
                seen.append(f)
        print("\n".join(seen))
        return 0

    cache, anc, misses, off = {}, {}, [], []
    at_ref = 0
    for r in rows:
        where = ref
        if r["home"] is None:
            misses.append((r, "no commit in the 'Passes on' column"))
            continue
        home = resolve(r["home"])
        if home is None:
            misses.append((r, f"home commit {r['home']} not in the local object store (run git fetch)"))
            continue
        if home not in anc:
            anc[home] = home == ref or git("merge-base", "--is-ancestor", home, ref, check=False).returncode == 0
        if not anc[home]:
            if a.strict:
                misses.append((r, f"home commit {r['home']} is not in {a.ref} (--strict)"))
                continue
            where = home
        key = (where, r["path"])
        if key not in cache:
            cache[key] = show(where, TEST_ROOT + r["path"])
        body = cache[key]
        label = a.ref if where == ref else r["home"]
        if body is None:
            misses.append((r, f"file {TEST_ROOT}{r['path']} missing at {label}"))
            continue
        kw = "def" if r["path"].endswith(".py") else "function"
        if r["name"] and not re.search(r"\b" + kw + r"\s+" + re.escape(r["name"]) + r"\s*\(", body):
            misses.append((r, f"function {r['name']} not in {r['path']} at {label}"))
            continue
        if where == ref:
            at_ref += 1
        else:
            off.append(r)

    files = len({(r["path"]) for r in rows})
    print(f"check: {src}: {len(rows)} test rows, {files} files; REF {a.ref} = {ref[:8]}")
    print(f"  resolved at REF: {at_ref}")
    if off:
        homes = {}
        for r in off:
            homes.setdefault(r["home"], 0)
            homes[r["home"]] += 1
        print(f"  resolved at their home commit (fix not yet in REF): {len(off)} "
              f"({', '.join(f'{h}: {n}' for h, n in homes.items())})")
    if misses:
        print(f"  MISSES: {len(misses)}")
        for r, why in misses:
            print(f"    line {r['line']}: {r['id']}: {r['path']}{'::' + r['name'] if r['name'] else ''}: {why}")
        return 1
    print("  misses: 0")
    return 0


if __name__ == "__main__":
    sys.exit(main())
