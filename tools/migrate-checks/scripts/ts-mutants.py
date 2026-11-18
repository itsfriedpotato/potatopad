#!/usr/bin/env python3
"""Mutation pass over one TypeScript source file, on a scratch copy. Nothing in the working tree is touched (M1.10, R9-32/R9-33).

    python3 -I tools/migrate-checks/scripts/ts-mutants.py --file tools/migrate-checks/src/v3-math.ts \
        --cwd tools/migrate-checks --test "npx tsx --test src/*.test.ts scripts/*.test.ts" \
        --scratch <empty scratch dir> [--jobs 4] [--timeout 300] [--json out.json] [--list]

Paths are relative to the repo root. The runner copies tools/migrate-checks, tools/migrate-snapshot and migrate-web (each
package's node_modules symlinked, not copied) and links contracts-migrate/out into the scratch dir, once per job, then for each
mutant writes ONE textual change into the scratch copy of --file, runs --test from --cwd inside the scratch copy, and restores
the file before the next mutant. ARC_RPC_URL is removed from the test environment: unit tests only.

Operators (one per mutant, each a single in-place change on one line; comment lines, import lines and text inside quotes are
skipped): relational (< <= > >=, each to its neighbour), equality (=== !==, == !=), logical (&& ||), arithmetic (+ - * / %),
numeric and bigint literals (n -> n+1), booleans (true false), a refusal's condition forced false (`if (` -> `if (false && `
on a line that returns or throws), and `return null` -> a non-null value.

Verdicts: KILLED (the tests failed or timed out), SURVIVED (they passed). A mutant that fails to load also counts as killed;
the runner does not typecheck. A surviving mutant needs a killing test or a stated reason it is equivalent.
"""
import argparse, concurrent.futures, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REPO = ROOT  # node_modules and contracts-migrate/out always come from this checkout
PACKAGES = ["tools/migrate-checks", "tools/migrate-snapshot", "migrate-web"]
SKIP_DIRS = {"node_modules", "dist", "test-results", "playwright-report", ".vite"}

REL = [(" <= ", " < "), (" < ", " <= "), (" >= ", " > "), (" > ", " >= ")]
EQ = [(" === ", " !== "), (" !== ", " === "), (" == ", " != "), (" != ", " == ")]
LOG = [(" && ", " || "), (" || ", " && ")]
ARITH = [(" + ", " - "), (" - ", " + "), (" * ", " / "), (" / ", " * "), (" % ", " * ")]
BOOL = [(r"\btrue\b", "false"), (r"\bfalse\b", "true")]


def in_quotes(line: str, col: int) -> bool:
    """True when col is inside a '...', "..." or `...` on this line (a rough scan, escapes honoured)."""
    q, i = None, 0
    while i < col:
        c = line[i]
        if c == "\\":
            i += 2
            continue
        if q is None and c in "'\"`":
            q = c
        elif q == c:
            q = None
        i += 1
    return q is not None


def generate(text: str):
    out = []
    in_block = False
    for n, line in enumerate(text.split("\n")):
        s = line.strip()
        if in_block:
            if "*/" in s:
                in_block = False
            continue
        if s.startswith("/*"):
            if "*/" not in s:
                in_block = True
            continue
        if s.startswith("//") or s.startswith("*") or s.startswith("import ") or s.startswith("export {") or not s:
            continue
        code = line.split(" //")[0]

        def add(col, old, new, op):
            if not in_quotes(line, col):
                out.append({"line": n + 1, "col": col, "old": old, "new": new, "op": op})

        for group, op in ((REL, "relational"), (EQ, "equality"), (LOG, "logical"), (ARITH, "arithmetic")):
            for old, new in group:
                start = 0
                while True:
                    col = code.find(old, start)
                    if col < 0:
                        break
                    # " < " inside " <= " is not a "<": the list holds the longer forms first and find() is exact on spaces.
                    add(col, old, new, op)
                    start = col + 1
        for pat, new in BOOL:
            for m in re.finditer(pat, code):
                add(m.start(), m.group(0), new, "boolean")
        for m in re.finditer(r"(?<![\w.$])(\d[\d_]*)(n?)\b", code):
            if code[max(0, m.start() - 2):m.start()].lower().endswith("0x") or m.group(0).startswith("0x"):
                continue
            prev = code[: m.start()]
            if re.search(r"0x[0-9a-fA-F]*$", prev):
                continue
            v = int(m.group(1).replace("_", ""))
            add(m.start(), m.group(0), f"{v + 1}{m.group(2)}", "literal")
        if ("return " in code or "throw " in code) and re.search(r"\bif \(", code):
            m = re.search(r"\bif \(", code)
            add(m.start(), "if (", "if (false && ", "refusal-off")
        for m in re.finditer(r"\breturn null\b", code):
            add(m.start(), "return null", 'return "MUTANT"', "return-null")
    return out


def apply(text: str, mu) -> str:
    lines = text.split("\n")
    l = lines[mu["line"] - 1]
    assert l[mu["col"]:mu["col"] + len(mu["old"])] == mu["old"], mu
    lines[mu["line"] - 1] = l[: mu["col"]] + mu["new"] + l[mu["col"] + len(mu["old"]):]
    return "\n".join(lines)


def make_copy(dest: Path):
    for pkg in PACKAGES:
        src = ROOT / pkg
        if not src.exists():
            continue
        dst = dest / pkg
        dst.mkdir(parents=True, exist_ok=True)
        modules = REPO / pkg / "node_modules"
        if modules.exists():
            os.symlink(modules, dst / "node_modules")
        for item in src.iterdir():
            if item.name in SKIP_DIRS:
                continue
            if item.is_dir():
                shutil.copytree(item, dst / item.name, symlinks=True, ignore=shutil.ignore_patterns(*SKIP_DIRS))
            else:
                shutil.copy2(item, dst / item.name)
    out = REPO / "contracts-migrate" / "out"
    (dest / "contracts-migrate").mkdir(parents=True, exist_ok=True)
    if out.exists():
        os.symlink(out, dest / "contracts-migrate" / "out")
    # The unit tests read fixtures under contracts-migrate/test (the Merkle parity set, the Portal 9 bytecode, the sell floor).
    # and the pin tests read contracts-migrate/src and script. Taken from --root when it has them, so a before-pass sees that commit's.
    for part in ("test", "src", "script"):
        src_dir = ROOT / "contracts-migrate" / part if (ROOT / "contracts-migrate" / part).exists() else REPO / "contracts-migrate" / part
        os.symlink(src_dir, dest / "contracts-migrate" / part)


def run_tests(copy: Path, cwd: str, cmd: str, timeout: int) -> str:
    env = {k: v for k, v in os.environ.items() if k != "ARC_RPC_URL"}
    try:
        r = subprocess.run(cmd, shell=True, cwd=copy / cwd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout)
        return "SURVIVED" if r.returncode == 0 else "KILLED"
    except subprocess.TimeoutExpired:
        return "KILLED"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--file", required=True)
    p.add_argument("--cwd", required=True)
    p.add_argument("--test", required=True)
    p.add_argument("--scratch")
    p.add_argument("--jobs", type=int, default=4)
    p.add_argument("--timeout", type=int, default=300)
    p.add_argument("--json")
    p.add_argument("--list", action="store_true", help="print the mutants and stop")
    p.add_argument("--root", help="measure another checkout (for example `git archive <commit>` unpacked), with this repo's node_modules")
    a = p.parse_args()
    global ROOT
    if a.root:
        ROOT = Path(a.root).resolve()
    target = ROOT / a.file
    text = target.read_text()
    mutants = generate(text)
    for i, m in enumerate(mutants):
        m["id"] = i + 1
    if a.list:
        for m in mutants:
            print(f'#{m["id"]} {a.file}:{m["line"]} {m["op"]}: {m["old"].strip()!r} -> {m["new"].strip()!r}')
        print(f"{len(mutants)} mutants")
        return
    if not a.scratch:
        sys.exit("--scratch is required")
    scratch = Path(a.scratch)
    if scratch.exists() and any(scratch.iterdir()):
        sys.exit(f"{scratch} is not empty")
    copies = []
    for j in range(a.jobs):
        c = scratch / f"w{j}"
        make_copy(c)
        copies.append(c)
    base = run_tests(copies[0], a.cwd, a.test, a.timeout)
    if base != "SURVIVED":
        sys.exit("the tests fail on the unmutated copy: nothing measured")
    queue = list(mutants)
    results = []
    t0 = time.time()

    def worker(c: Path):
        f = c / a.file
        while queue:
            try:
                m = queue.pop(0)
            except IndexError:
                return
            f.write_text(apply(text, m))
            m["verdict"] = run_tests(c, a.cwd, a.test, a.timeout)
            f.write_text(text)
            results.append(m)
            print(f'#{m["id"]} line {m["line"]} {m["op"]} {m["old"].strip()!r}->{m["new"].strip()!r}: {m["verdict"]}', flush=True)

    with concurrent.futures.ThreadPoolExecutor(a.jobs) as ex:
        list(ex.map(worker, copies))
    results.sort(key=lambda m: m["id"])
    killed = sum(m["verdict"] == "KILLED" for m in results)
    survived = [m for m in results if m["verdict"] == "SURVIVED"]
    print(f"\n{a.file}: {len(results)} mutants, {killed} killed, {len(survived)} survived ({time.time() - t0:.0f} s)")
    for m in survived:
        print(f'  SURVIVED #{m["id"]} line {m["line"]} {m["op"]}: {m["old"].strip()!r} -> {m["new"].strip()!r}')
    if a.json:
        Path(a.json).write_text(json.dumps({"file": a.file, "test": a.test, "total": len(results), "killed": killed, "survived": len(survived), "mutants": results}, indent=1))


if __name__ == "__main__":
    main()
