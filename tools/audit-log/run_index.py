#!/usr/bin/env python3
"""Replay indexed Forge commands, refusing zero selected/executed tests.

No shell evaluation: only forge test and the documented environment prefixes are
accepted. Fork placeholder uses the caller's ARC_RPC_URL. Commands run serially.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]


def table_cells(line):
    """Split Markdown cells without treating a pipe inside inline code as a column."""
    cells, cell, in_code = [], [], False
    for char in line:
        if char == "`":
            in_code = not in_code
        if char == "|" and not in_code:
            cells.append("".join(cell))
            cell = []
        else:
            cell.append(char)
    cells.append("".join(cell))
    return cells, in_code


def commands(index, finding_pattern):
    result = {}
    for line_no, line in enumerate(index.read_text().splitlines(), 1):
        if not line.startswith("|"):
            continue
        finding = re.sub(r"<[^>]+>", "", line.split("|", 2)[1]).strip()
        if not re.search(finding_pattern, finding):
            continue
        # Non-Forge rows (Python tests, build scripts, and documentation) are
        # intentionally outside this runner. A malformed Forge row is not.
        if "forge test" not in line:
            continue
        cells, unclosed_code = table_cells(line)
        if unclosed_code or len(cells) < 6:
            raise ValueError(f"malformed selected Forge row at {index}:{line_no}")
        run = re.fullmatch(r"`([^`]+)`", cells[4].strip())
        if not run or "forge test" not in run[1]:
            raise ValueError(f"malformed selected Forge command at {index}:{line_no}")
        cmd = run[1]
        result.setdefault(cmd, {"command": cmd, "rows": []})["rows"].append({"line": line_no, "finding": finding})
    return list(result.values())


def prepare_output(path):
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise ValueError(f"REFUSED: evidence output is not an empty directory: {path}")
    path.mkdir(parents=True, exist_ok=True)


def invocation(command):
    argv = shlex.split(command)
    env = os.environ.copy()
    while argv and "=" in argv[0]:
        name, value = argv.pop(0).split("=", 1)
        if name not in {"ARC_RPC_URL", "FOUNDRY_PROFILE"}:
            raise ValueError("unsupported environment prefix: " + name)
        if value == "…":
            if not env.get(name):
                raise ValueError(name + " is required for fork rows")
        else:
            env[name] = value
    if argv[:2] != ["forge", "test"]:
        raise ValueError("only forge test commands are permitted")
    argv += ["--threads", "1"]
    return argv, env


def executed_count(output):
    # Per-test result lines, not suite aggregate totals (which double count).
    return len(re.findall(r"^\[(?:PASS|FAIL[^\]]*|SKIP[^\]]*)\]", output.split("\nFailing tests:", 1)[0], re.M))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--index", type=Path, default=ROOT / "docs/portal9/audit/AUDIT_TEST_INDEX.md")
    ap.add_argument("--findings", default=r"^(?:IA[123]-|V-A-|N[1-8]\b|IA-F3)")
    ap.add_argument("--output", type=Path, required=True)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()
    rows = commands(args.index, args.findings)
    if args.offline:
        rows = [r for r in rows if "ARC_RPC_URL=" not in r["command"]]
    if args.limit is not None:
        rows = rows[:args.limit]
    print(f"n={len(rows)} unique Forge commands; provenance={args.index}", flush=True)
    if not rows:
        raise SystemExit("REFUSED: no index commands selected")
    if args.list:
        print(json.dumps(rows, indent=2)); return
    prepare_output(args.output)
    results = []
    for i, row in enumerate(rows, 1):
        argv, env = invocation(row["command"])
        print(f"[{i}/{len(rows)}] {row['command']}", flush=True)
        proc = subprocess.run(argv, cwd=ROOT / "contracts-portal9", env=env, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        log = args.output / f"index-{i:03}.log"
        log.write_text(proc.stdout)
        count = executed_count(proc.stdout)
        skipped = bool(re.search(r"^\[SKIP[^\]]*\]", proc.stdout, re.M))
        passed = proc.returncode == 0 and count > 0 and not skipped and "No tests found" not in proc.stdout
        results.append(dict(row, exit=proc.returncode, tests=count, passed=passed, log=str(log)))
        (args.output / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        print(f"  tests={count} exit={proc.returncode} {'PASS' if passed else 'FAIL'}", flush=True)
    failed = sum(not r["passed"] for r in results)
    print(f"{len(results)-failed}/{len(results)} commands passed; failed={failed}")
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
