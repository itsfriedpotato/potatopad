#!/usr/bin/env python3
"""Find the commits of a git repo whose files are byte-identical to the sources in a verified std-JSON.

Used to pin lib/v4-core and lib/v4-periphery to the code Arc actually runs (PoolManager 0x8366…0951,
PositionManager 0x6049…f82b). Read-only on the repo (git rev-list / ls-tree / hash-object).

Usage: find_v4_commit.py <std.json> <prefix-in-std-json> <repo-dir> [--exclude <sub-prefix>]
  e.g. find_v4_commit.py pm.std.json src/pkgs/v4-core/ contracts-portal9/lib/v4-core
Prints, newest first, every commit where ALL the std-JSON files under <prefix> exist with identical bytes,
plus the closest non-matching commit for context.
"""
import json, subprocess, sys

std, prefix, repo = sys.argv[1:4]
excl = sys.argv[5] if len(sys.argv) > 5 and sys.argv[4] == "--exclude" else None
src = json.load(open(std))["sources"]
want = {}
for p, v in src.items():
    if not p.startswith(prefix) or (excl and p.startswith(prefix + excl)):
        continue
    rel = p[len(prefix):]
    h = subprocess.run(["git", "-C", repo, "hash-object", "--stdin"], input=v["content"].encode(),
                       capture_output=True).stdout.decode().strip()
    want[rel] = h
if not want:
    sys.exit("no files under prefix")
dirs = sorted({r.split("/")[0] for r in want})
commits = subprocess.run(["git", "-C", repo, "rev-list", "--all", "--", *dirs], capture_output=True, text=True).stdout.split()
best = (len(want) + 1, None, None)
hits = []
for c in commits:
    tree = subprocess.run(["git", "-C", repo, "ls-tree", "-r", c, "--", *dirs], capture_output=True, text=True).stdout
    have = {l.split("\t")[1]: l.split()[2] for l in tree.splitlines()}
    miss = [r for r, h in want.items() if have.get(r) != h]
    if not miss:
        hits.append(c)
    elif len(miss) < best[0]:
        best = (len(miss), c, miss[:5])
info = lambda c: subprocess.run(["git", "-C", repo, "log", "-1", "--format=%H %cs %s", c], capture_output=True, text=True).stdout.strip()
print(json.dumps({"files_compared": len(want), "matching_commits": [info(c) for c in hits],
                  "closest_nonmatching": None if hits else {"commit": info(best[1]) if best[1] else None, "missing_or_different": best[0], "examples": best[2]}}, indent=1))
