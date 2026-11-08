#!/usr/bin/env python3
"""Portal 9 mutation runner (spec v2.19 §9.2, §0.11 Q7). The phases' throwaway runner, formalised.

Each mutant is ONE exact, single-occurrence text replacement in one source file, listed in a committed JSON file under
tools/mutate/mutants/. The runner never edits the repo: it clones contracts-portal9 into a scratch work directory
($TMPDIR/argus-mutate/<run>/w<N>/, APFS clones of out/ and cache/ for a warm start, lib/ symlinked, docs/portal9 copied), applies
the mutant there, runs the target's test set with `forge test --match-path <glob>`, and restores the file (checked
byte-for-byte) before the next mutant. Compiler settings are the repo's own foundry.toml: nothing here overrides them.

Verdicts:
  KILLED      the test set failed (a test caught the mutant)
  SURVIVED    the test set passed: needs a killing test, or an equivalence argument in the list ("equivalent")
  EQUIVALENT  survived, and the list records why no test can kill it
  STILLBORN   the mutant did not compile (not counted in the score)
  TIMEOUT     the test set ran past --timeout (counted as killed, flagged)
  UNDECIDED   --no-fork only: the non-fork tests passed, and the list's fork suites, the only tests left that could
              kill it, were skipped; never called SURVIVED (AF-123). Re-run the list with ARC_RPC_URL to decide it

Score per target = killed / (generated - stillborn - equivalent - undecided).

A kill by fuzz / invariant tests only is seed-dependent: results.json and the summary record every killing test, the
flag `fuzzOnly` and the run's fuzz seed (IA-R3c 6). A list whose test set includes a fork suite (a `/fork/` path) needs
ARC_RPC_URL: without it the runner refuses before cloning anything.

--no-fork (AF-123, run A7) runs each list against its non-fork suites only, with ARC_RPC_URL removed from forge's
environment (so the result is the same whether or not the shell has it): the log, results.json (`skippedForkSuites`),
the summary and the final lines name every skipped suite, a mutant the non-fork tests do not kill is UNDECIDED (above),
and a list whose suites are all fork suites is reported as not run. Without --no-fork nothing changes.

Usage (from contracts-portal9/, or via `make mutate [TARGET=feerouter] [JOBS=2]`):
  python3 ../tools/mutate/mutate.py --all [--jobs 2] [--summary ../docs/portal9/audit/mutation/SUMMARY.md]
  python3 ../tools/mutate/mutate.py --target feerouter --only R1,R7
  python3 ../tools/mutate/mutate.py --target portal --only P21f,P21g --no-fork   # no ARC_RPC_URL needed
  python3 ../tools/mutate/mutate.py --check        # validate every list against the sources (no forge run)
  python3 ../tools/mutate/mutate.py --project addon --all --jobs 3   # the v4 quote add-on (run D2)

--project addon points the runner at contracts-portal9-addon and the lists under tools/mutate/mutants-addon/. Without it
nothing changes: --all and --check see the line's lists only. An add-on scratch clone links ../contracts-portal9, whose
sources it reads through the add-on's remappings; a mutant only ever edits the add-on's clone.

Invariant suites run at --invariant-runs / --invariant-depth (default 32 / 100) through FOUNDRY_INVARIANT_RUNS and
FOUNDRY_INVARIANT_DEPTH, for speed; this is a tooling override for mutation runs only and is printed in every log and
summary. Pass --invariant-runs 256 --invariant-depth 500 for a full-depth run.
"""
import argparse, concurrent.futures as cf, datetime, json, os, re, shutil, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
PROJ = os.path.join(REPO, "contracts-portal9")
LISTS = os.path.join(HERE, "mutants")


def die(msg):
    sys.exit(f"mutate: {msg}")


def load_lists(names):
    out = []
    for fn in sorted(os.listdir(LISTS)):
        if not fn.endswith(".json"):
            continue
        key = fn[:-5]
        if names and key not in names:
            continue
        with open(os.path.join(LISTS, fn)) as f:
            spec = json.load(f)
        spec["key"] = key
        out.append(spec)
    if names:
        missing = set(names) - {s["key"] for s in out}
        if missing:
            die(f"unknown target(s): {', '.join(sorted(missing))}; lists are in {LISTS}")
    return out


def check(spec, root=None):
    """Every mutant's `find` occurs exactly once in its file, `replace` differs, ids are unique."""
    root = root or PROJ
    errs, seen = [], set()
    for m in spec["mutants"]:
        if m["id"] in seen:
            errs.append(f"{spec['key']}:{m['id']}: duplicate id")
        seen.add(m["id"])
        path = os.path.join(root, m.get("file", spec["file"]))
        if not os.path.isfile(path):
            errs.append(f"{spec['key']}:{m['id']}: no file {path}")
            continue
        n = open(path, encoding="utf-8").read().count(m["find"])
        if n != 1:
            errs.append(f"{spec['key']}:{m['id']}: `find` occurs {n} times in {m.get('file', spec['file'])}")
        if m["find"] == m["replace"]:
            errs.append(f"{spec['key']}:{m['id']}: replace == find")
    return errs


def use_project(name):
    """--project addon: the add-on's project and its own lists (the line's defaults otherwise)."""
    global PROJ, LISTS
    if name == "addon":
        PROJ = os.path.join(REPO, "contracts-portal9-addon")
        LISTS = os.path.join(HERE, "mutants-addon")


def make_workdir(base, n):
    """A scratch clone of the project: sources copied, out/ and cache/ cloned (APFS), lib/ linked, docs/portal9 copied.
    The add-on has no lib/ of its own: its clone links ../contracts-portal9 instead (read-only sources, the lib/
    submodules). Round 8 leftovers (F6): docs/portal9 is COPIED, never linked. forge resolves a symlink, so through a
    linked docs/ the add-on's read-write fs_permissions path (../docs/portal9/addon) resolved outside the clone and was
    refused (`DeployAddon.t.sol` `test_check_refusesALineFileThatDoesNotHold18`), the deployscript list's baseline failed
    and none of its mutants ran. A copy also keeps a run's writes out of the repo and needs no symlink right on Windows
    (WinError 1314) for that folder. Both projects read nothing else under docs/ (their fs_permissions)."""
    w = os.path.join(base, f"w{n}")
    proj = os.path.join(w, os.path.basename(PROJ))
    os.makedirs(proj)
    for d in ("src", "test", "script"):
        shutil.copytree(os.path.join(PROJ, d), os.path.join(proj, d))
    shutil.copy2(os.path.join(PROJ, "foundry.toml"), proj)
    if os.path.isdir(os.path.join(PROJ, "lib")):
        os.symlink(os.path.join(PROJ, "lib"), os.path.join(proj, "lib"))
    else:
        os.symlink(os.path.join(REPO, "contracts-portal9"), os.path.join(w, "contracts-portal9"))
    shutil.copytree(os.path.join(REPO, "docs", "portal9"), os.path.join(w, "docs", "portal9"))
    for d in ("out", "cache"):
        src = os.path.join(PROJ, d)
        if os.path.isdir(src):
            # -c: copy-on-write clone on APFS (instant); falls back to a plain copy elsewhere.
            if subprocess.run(["cp", "-cR", src, os.path.join(proj, d)], capture_output=True).returncode != 0:
                shutil.copytree(src, os.path.join(proj, d))
    return proj


def run_tests(proj, glob, args, log):
    env = dict(os.environ)
    env["FOUNDRY_INVARIANT_RUNS"] = str(args.invariant_runs)
    env["FOUNDRY_INVARIANT_DEPTH"] = str(args.invariant_depth)
    env.pop("FOUNDRY_PROFILE", None)
    if args.no_fork:  # AF-123: the non-fork run never depends on the shell's RPC
        env.pop("ARC_RPC_URL", None)
    cmd = ["forge", "test", "--match-path", glob]
    t0 = time.time()
    try:
        p = subprocess.run(cmd, cwd=proj, env=env, capture_output=True, text=True, timeout=args.timeout)
        out, rc = p.stdout + p.stderr, p.returncode
    except subprocess.TimeoutExpired as e:
        out, rc = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or ""), None
    dt = time.time() - t0
    log.write(f"$ {' '.join(cmd)}  ({dt:.0f}s, rc={rc})\n")
    # Preserve actual test counts and failure reasons, not only parsed killer names.
    log.write(out)
    if not out.endswith("\n"):
        log.write("\n")
    return rc, out, dt


def classify(rc, out):
    if rc is None:
        return "TIMEOUT"
    if rc == 0:
        return "SURVIVED"
    if re.search(r"Compiler run failed|^Error \(\d+\)|Error: Compil", out, re.M):
        return "STILLBORN"
    return "KILLED"


# A test's result line ends with its signature and a trailer: `name(types) (gas: N)` for a unit test, `name(types)
# (runs: ...)` for a fuzz or invariant test. Measured on forge 1.7.1 (IA-R3c 6): a unit FAIL is one line,
# `[FAIL: reason] name() (gas: N)`; a fuzz FAIL is one line whose reason carries `counterexample: ... args=[...]`, so it
# holds `]` before the name (the old `^\[FAIL[^\]]*\] (\w+)\(` matched none of them); an invariant FAIL puts
# `[Sequence]` lines between `[FAIL: reason]` and ` name() (runs: ...)`. So: from a `[FAIL` line on, the first line that
# ends in a trailer names the test; the name is the LAST `] name(` (or indented `name(`) on that line whose remainder is
# the signature and trailer, so a custom error or a string in the reason cannot pose as the name.
_NAME = re.compile(r"(?:^\s+|\] )(\w+)\(")
_TRAILER = re.compile(r"\) \((runs|gas): [^()]*\)\s*$")


def failing_tests(out):
    """{name: "unit" | "fuzz"} for every failing test in `out` ("fuzz" = fuzz or invariant: a `runs:` trailer)."""
    found, in_fail = {}, False
    for line in out.splitlines():
        if line.startswith("[FAIL"):
            in_fail = True
        elif line.startswith("[PASS"):
            in_fail = False
        if not in_fail:
            continue
        for m in reversed(list(_NAME.finditer(line))):
            t = _TRAILER.search(line, m.end())
            if t:
                found[m.group(1)] = "fuzz" if t.group(1) == "runs" else "unit"
                in_fail = False
                break
    return found


def fuzz_seed(out):
    m = re.search(r"^Fuzz seed: (0x[0-9a-fA-F]+)", out, re.M)
    return m.group(1) if m else ""


def fork_globs(spec):
    """The list's test paths that are fork suites (they read Arc through ARC_RPC_URL; test/arc/ArcForkRpc.sol)."""
    tests = [spec["tests"]] if isinstance(spec["tests"], str) else spec["tests"]
    return [t for t in tests if "/fork/" in t]


def test_glob(spec, no_fork=False):
    """(the --match-path glob, the fork suites skipped). Without --no-fork: the list's whole test set, as always."""
    if not no_fork:
        return (spec["tests"] if isinstance(spec["tests"], str) else "{" + ",".join(spec["tests"]) + "}"), []
    skipped = fork_globs(spec)
    tests = [t for t in ([spec["tests"]] if isinstance(spec["tests"], str) else spec["tests"]) if t not in skipped]
    if not tests:
        return None, skipped
    return (tests[0] if len(tests) == 1 else "{" + ",".join(tests) + "}"), skipped


def run_target(spec, proj, args, log, only):
    glob, skipped = test_glob(spec, args.no_fork)
    if skipped:
        log.write(f"\n--no-fork: fork suites skipped for {spec['key']}: {', '.join(skipped)}\n")
    if glob is None:
        return {"key": spec["key"], "error": "not run: --no-fork, and every suite of its test set is a fork suite",
                "results": [], "skippedForkSuites": skipped}
    log.write(f"\n=== {spec['key']} ({spec['contract']}) tests: {glob}\n")
    rc, out, dt = run_tests(proj, glob, args, log)
    if rc != 0:
        # Round 8 leftovers (F6): a list whose unmutated baseline fails runs none of its mutants. That is a failed run,
        # named loudly here and in main()'s exit code, never a list quietly missing from the score.
        n = sum(1 for m in spec["mutants"] if not only or m["id"] in only)
        log.write(out[-4000:])
        r = {"key": spec["key"], "error": f"BASELINE FAILED: the unmutated test set is not green (rc={rc}), so none of "
                                          f"its {n} mutants ran", "results": []}
        print(f"[{spec['key']}] {r['error']}; see log-{spec['key']}.txt", file=sys.stderr, flush=True)
        if skipped:
            r["skippedForkSuites"] = skipped
        return r
    log.write(f"baseline green in {dt:.0f}s\n")
    results = []
    for m in spec["mutants"]:
        if only and m["id"] not in only:
            continue
        rel = m.get("file", spec["file"])
        path = os.path.join(proj, rel)
        backup = path + ".mutate-orig"
        shutil.copy2(path, backup)
        orig = open(path, "rb").read()
        src = orig.decode("utf-8")
        if src.count(m["find"]) != 1:
            die(f"{spec['key']}:{m['id']}: `find` is not unique in {rel}")
        open(path, "w", encoding="utf-8").write(src.replace(m["find"], m["replace"], 1))
        try:
            rc, out, dt = run_tests(proj, glob, args, log)
        finally:
            shutil.copy2(backup, path)
            os.remove(backup)
            if open(path, "rb").read() != orig:
                die(f"{rel} was not restored byte-for-byte after {m['id']}")
        v = classify(rc, out)
        if v == "SURVIVED" and m.get("equivalent"):
            v = "EQUIVALENT"
        elif v == "SURVIVED" and skipped:
            # AF-123: the non-fork tests passed, so only the skipped fork suites could still kill it.
            v = "UNDECIDED"
        failed = failing_tests(out) if v in ("KILLED",) else {}
        killers = sorted(failed)
        # IA-R3c 6 (W2's Q8): a kill by fuzz / invariant tests only depends on the run's seed: record every killer's
        # name, that it was fuzz-only, and the seed forge printed (`--fuzz-seed` reproduces it).
        fuzz_only = bool(failed) and all(k == "fuzz" for k in failed.values())
        r = {"id": m["id"], "desc": m["desc"], "file": rel, "verdict": v, "seconds": round(dt),
             "killedBy": killers if fuzz_only else killers[:6], "equivalent": m.get("equivalent", "")}
        if fuzz_only:
            r.update({"fuzzOnly": True, "fuzzSeed": fuzz_seed(out)})
        results.append(r)
        if v == "KILLED" and not failed:
            log.write(f"{m['id']}: KILLED but no failing test name was parsed from forge's output:\n{out[-3000:]}\n")
        tag = f" [fuzz-only, seed {r['fuzzSeed']}]" if fuzz_only else ""
        log.write(f"{m['id']:>6} {v:<10} {dt:5.0f}s  {m['desc']}  {' '.join(killers if fuzz_only else killers[:3])}{tag}\n")
        if v == "STILLBORN":
            log.write("\n".join(l for l in out.splitlines() if "Error" in l)[:2000] + "\n")
        if v == "UNDECIDED":
            log.write(f"{m['id']}: UNDECIDED: not killed by the non-fork tests; skipped: {', '.join(skipped)}\n")
        log.flush()
        print(f"[{spec['key']}] {m['id']} {v} ({dt:.0f}s)", flush=True)
    r = {"key": spec["key"], "results": results}
    if skipped:
        r["skippedForkSuites"] = skipped
    return r


def score(results):
    n = len(results)
    c = {k: sum(1 for r in results if r["verdict"] == k)
         for k in ("KILLED", "SURVIVED", "EQUIVALENT", "STILLBORN", "TIMEOUT", "UNDECIDED")}
    denom = n - c["STILLBORN"] - c["EQUIVALENT"] - c["UNDECIDED"]
    return n, c, denom


def git_head():
    try:
        sha = subprocess.run(["git", "--no-optional-locks", "rev-parse", "--short=8", "HEAD"], cwd=REPO,
                             capture_output=True, text=True).stdout.strip()
        dirty = subprocess.run(["git", "--no-optional-locks", "status", "--porcelain", "--", "contracts-portal9/src",
                                "contracts-portal9/test"], cwd=REPO, capture_output=True, text=True).stdout.strip()
        return sha + (" (+ uncommitted src/test changes)" if dirty else "")
    except OSError:
        return "unknown"


def _shown(path):
    """`path` with the scratch root written as $TMPDIR, so a committed summary carries no machine path."""
    tmp = os.environ.get("TMPDIR") or tempfile.gettempdir()
    return path.replace(tmp.rstrip("/"), "$TMPDIR", 1)


def write_summary(path, specs, reports, args, base):
    by = {r["key"]: r for r in reports}
    L = ["# Portal 9 mutation results", "",
         f"Generated by `tools/mutate/mutate.py` on {datetime.date.today().isoformat()}, sources at `{git_head()}`. "
         f"Invariant suites at runs {args.invariant_runs} / depth {args.invariant_depth} (mutation-run override). "
         f"Run log: `{_shown(base)}/log.txt` (scratch, not committed). Re-run: `make mutate` in `contracts-portal9/`.", "",
         "Score = killed / (generated - stillborn - equivalent). TIMEOUT counts as killed.", ""]
    if args.no_fork:
        L[-2] = "Score = killed / (generated - stillborn - equivalent - undecided). TIMEOUT counts as killed."
        L += ["**`--no-fork` run (AF-123): each list ran against its non-fork suites only, without `ARC_RPC_URL`.** "
              "The fork suites skipped are named per list; a mutant they alone could kill is UNDECIDED, not SURVIVED.",
              ""]
    L += ["| Target | Contract | Generated | Killed | Survived | Equivalent | Stillborn | Score |",
          "|---|---|---|---|---|---|---|---|"]
    for s in specs:
        r = by.get(s["key"])
        if not r or r.get("error"):
            L.append(f"| {s['key']} | {s['contract']} | — | — | — | — | — | {r.get('error') if r else 'not run'} |")
            continue
        n, c, d = score(r["results"])
        k = c["KILLED"] + c["TIMEOUT"]
        u = f" ({c['UNDECIDED']} undecided: fork suites skipped)" if c["UNDECIDED"] else ""
        L.append(f"| {s['key']} | {s['contract']} | {n} | {k} | {c['SURVIVED']} | {c['EQUIVALENT']} | "
                 f"{c['STILLBORN']} | {k}/{d}{u} |")
    for s in specs:
        r = by.get(s["key"])
        if not r:
            continue
        if r.get("skippedForkSuites"):
            skipped = ", ".join(f"`{t}`" for t in r["skippedForkSuites"])
            if r.get("error"):
                L += ["", f"## {s['key']}: {s['contract']}", "", f"{r['error']}. Fork suites skipped: {skipped}"]
                continue
        if r.get("error"):
            continue
        L += ["", f"## {s['key']}: {s['contract']}", "", f"Test set: `{s['tests'] if isinstance(s['tests'], str) else ', '.join(s['tests'])}`", ""]
        if r.get("skippedForkSuites"):
            L += [f"Fork suites skipped (`--no-fork`): {skipped}", ""]
        L += ["| ID | Mutant | Verdict | Killed by (first failing tests) |", "|---|---|---|---|"]
        for x in r["results"]:
            note = x["equivalent"] if x["verdict"] == "EQUIVALENT" else ", ".join(f"`{t}`" for t in x["killedBy"])
            if x["verdict"] == "UNDECIDED":
                note = "not killed by the non-fork tests; only the skipped fork suites could kill it"
            if x.get("fuzzOnly"):
                note += f" (fuzz-only kill, seed `{x.get('fuzzSeed') or 'not printed'}`)"
            L.append(f"| {x['id']} | {x['desc']} (`{os.path.basename(x['file'])}`) | {x['verdict']} | {note} |")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write("\n".join(L) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--all", action="store_true")
    g.add_argument("--target", help="comma-separated list keys (file names under mutants/, without .json)")
    g.add_argument("--check", action="store_true", help="validate every list; run nothing")
    ap.add_argument("--only", help="comma-separated mutant ids (with a single --target)")
    ap.add_argument("--project", choices=["line", "addon"], default="line",
                    help="the project and lists to run (default: the line, as always)")
    ap.add_argument("--jobs", type=int, default=1, help="targets run in parallel, one scratch clone each")
    ap.add_argument("--timeout", type=int, default=1800)
    ap.add_argument("--invariant-runs", type=int, default=32)
    ap.add_argument("--invariant-depth", type=int, default=100)
    ap.add_argument("--summary", help="write the markdown summary here")
    ap.add_argument("--results", help="also write the raw results JSON here")
    ap.add_argument("--no-fork", action="store_true",
                    help="AF-123: run each list against its non-fork suites only, without ARC_RPC_URL (skipped suites "
                         "are reported; a mutant only they could kill is UNDECIDED)")
    args = ap.parse_args()
    use_project(args.project)

    specs = load_lists(None if args.all or args.check else args.target.split(","))
    errs = [e for s in specs for e in check(s)]
    if errs:
        die("mutant lists do not match the sources:\n  " + "\n  ".join(errs))
    if args.check:
        print(f"mutate: {len(specs)} lists, {sum(len(s['mutants']) for s in specs)} mutants, all valid")
        return
    only = set(args.only.split(",")) if args.only else None
    # IA-R3c 6 (W2's Q8): a list whose test set includes a fork suite cannot run without ARC_RPC_URL (every fork suite
    # reads it, with no public fallback: its baseline would fail at setUp, after the scratch clones). Fail fast.
    if not os.environ.get("ARC_RPC_URL") and not args.no_fork:
        forked = [f"{s['key']} ({', '.join(fork_globs(s))})" for s in specs if fork_globs(s)]
        if forked:
            die("ARC_RPC_URL is not set, and these lists' test sets include fork suites (test/*/fork/*), which read Arc "
                "mainnet through it:\n  " + "\n  ".join(forked) + "\nexport ARC_RPC_URL=<an Arc RPC endpoint> and "
                "re-run, pick other targets with --target, or pass --no-fork to run their non-fork suites only "
                "(AF-123).")

    tmp = os.environ.get("TMPDIR") or tempfile.gettempdir()
    base = os.path.join(tmp, "argus-mutate", datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    if os.path.exists(base):  # two runs started in the same second (R16a): keep them apart
        base += f"-{os.getpid()}"
    os.makedirs(base)
    print(f"mutate: run directory {base}", flush=True)

    def job(i_spec):
        i, s = i_spec
        proj = make_workdir(base, i)
        with open(os.path.join(base, f"log-{s['key']}.txt"), "w") as log:
            log.write(f"sources {git_head()}; invariant runs {args.invariant_runs} depth {args.invariant_depth}\n")
            return run_target(s, proj, args, log, only)

    with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as ex:
        reports = list(ex.map(job, enumerate(specs)))

    with open(os.path.join(base, "log.txt"), "w") as log:
        for s in specs:
            with open(os.path.join(base, f"log-{s['key']}.txt")) as f:
                log.write(f.read())
    with open(os.path.join(base, "results.json"), "w") as f:
        json.dump(reports, f, indent=1)
    if args.results:
        shutil.copy2(os.path.join(base, "results.json"), args.results)
    if args.summary:
        write_summary(args.summary, specs, reports, args, base)
    bad = 0
    not_run = []
    for r in reports:
        if r.get("skippedForkSuites"):
            print(f"mutate: {r['key']}: --no-fork skipped {', '.join(r['skippedForkSuites'])}")
        if r.get("error"):
            print(f"mutate: {r['key']}: {r['error']}")
            not_run.append(r["key"])
            bad = 1
            continue
        n, c, d = score(r["results"])
        u = f", undecided {c['UNDECIDED']} (fork suites skipped: re-run with ARC_RPC_URL)" if c["UNDECIDED"] else ""
        print(f"mutate: {r['key']}: {n} mutants, killed {c['KILLED'] + c['TIMEOUT']}/{d}, survived {c['SURVIVED']}, "
              f"equivalent {c['EQUIVALENT']}, stillborn {c['STILLBORN']}{u}")
        bad |= c["SURVIVED"] != 0 or c["UNDECIDED"] != 0
    print(f"mutate: log {base}/log.txt")
    if not_run:  # round 8 leftovers (F6): the last line says it, so a skipped list cannot read as a clean run
        print(f"mutate: FAILED: {len(not_run)} list(s) ran no mutant: {', '.join(not_run)}", file=sys.stderr)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
