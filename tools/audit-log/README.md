# tools/audit-log

The rolling audit record for Portal 9: `docs/portal9/audit/AUDIT_CHANGELOG.md` (what changed because of each audit) and
`docs/portal9/audit/AUDIT_TEST_INDEX.md` (the test behind every finding and invariant), plus two read-only tools. Run
everything from the repository root. Neither tool writes git state or opens a network connection.

## Append (every audit, remediation or verify run)

1. **Entry.** Add a dated entry at the top of `AUDIT_CHANGELOG.md` → "Entries" (newest first): what ran, branch and head
   commit, findings opened and closed, the checks with their numbers exactly as the run's report states them, and the
   open questions with M's answers where given. A run that has not reported yet is "pending", never guessed.
2. **Master table, same commit.** For each finding the run touched: status (Open / Fixed / Fixed-pending-verify /
   Accepted (§15 ref) / Carried (to a named review)), fix commit(s) and branch, the test count linking to the index, the
   source of the status. New finding → new row with its source ID; a duplicate → one row naming both IDs.
3. **Index, same commit.** One row per new test in `AUDIT_TEST_INDEX.md`:
   `| ID | `test/<path>::<function>` | kind | run command | fails on | passes on | source |`. Paths are relative to
   `contracts-portal9/`. The **first SHA in "Passes on" is the row's home commit**: the commit whose report ran it
   green. Put an `<a id="<id>"></a>` anchor on the first row of a new ID so the master table can link to it. A script
   test is written `` `test/<path>.sh` `` with no function. A Python unit test of an off-chain tool (IA-M2) is written
   `` `../tools/<dir>/test_<x>.py::<Class>.<method>` `` (still relative to `contracts-portal9/`), and the check looks for
   `def <method>(`; `make pytests` runs them. A finding with no test goes in the "no test" list of its
   section, and gets a question in the entry.
4. **Check** (below) before committing, then commit the three changes together.

## Check

```bash
# Machine: M's Mac (cd ~/Desktop/"Agent Mac"/argus-portal9)
python3 tools/audit-log/check.py                                   # the index at HEAD, checked at HEAD
python3 tools/audit-log/check.py --index docs/portal9/audit/AUDIT_TEST_INDEX.md   # the working-tree index, before committing
python3 tools/audit-log/check.py --ref origin/portal9/ia-fixed --strict           # after IA-M: every row at the merged head
```

For every row it checks that the file exists and that `function <name>(` (`def <name>(` for a Python row) is in it. A row whose home commit is in the
checked ref is checked at the ref; a row whose fix is on a branch the ref does not contain yet (e.g. `ia-fix-2` seen from
`ia-fix-1`) is checked at its home commit and counted as "resolved at their home commit". `--strict` turns those into
misses: use it once the fix branches are merged. A home commit missing from the local object store is a miss: run
`git fetch origin` first. Exit 0 = every row resolves; 1 = misses, listed with their index line; 2 = usage or git error.
Zero parsed rows is a failure, not a pass.

## Cut a snapshot at a hand-off (Potato, the external auditor, IA-V)

```bash
# Machine: M's Mac (cd ~/Desktop/"Agent Mac"/argus-portal9)
git fetch origin
python3 tools/audit-log/check.py --ref <ref>
tools/audit-log/snapshot.sh <ref> ~/Desktop/"Agent Mac"/outputs/portal9-audit-log/<handoff-name>
```

`snapshot.sh` archives, as they are at `<ref>`: the two docs, every `docs/portal9/audit/*_FINDINGS.md` and
`*_REPORT.md`, `IA_SCOPE.md`, and every test file the index (at `<ref>`) names that exists at `<ref>`. It writes
`audit-snapshot-<shortsha>.zip` and `MANIFEST.txt` (ref, full SHA, commit date, snapshot time, the zip's size and
sha256, sha256 and size of every file, and the index's test files that are not at `<ref>` with their home commit) into
the out-dir. It refuses an out-dir inside the repository. `MANIFEST.txt` is overwritten on each run, so give each
hand-off its own out-dir. After a hand-off, record the zip name, file count and sha256 in the next changelog entry.

The outputs mirror (`~/Desktop/"Agent Mac"/outputs/portal9-audit-log/`) also holds plain copies of the two docs:

```bash
# Machine: M's Mac (cd ~/Desktop/"Agent Mac"/argus-portal9)
cp docs/portal9/audit/AUDIT_CHANGELOG.md docs/portal9/audit/AUDIT_TEST_INDEX.md ~/Desktop/"Agent Mac"/outputs/portal9-audit-log/
```
