#!/usr/bin/env python3
"""Mutation runner for the Python deploy-tool guards (pre-handoff review 2026-10-06 (h)): tools/portal9-deploy and
tools/deploy-config/*.py, the tools Potato runs against Arc mainnet. The Solidity gates (script/Portal9DeployBase.sol)
use tools/mutate/mutate.py with mutants/deploygates.json; this is the same idea for the Python half.

Each mutant is ONE exact, single-occurrence text replacement in one tool file (tools/mutate/py-mutants/*.json; paths
relative to the repository root). For each mutant the runner writes the mutated file, runs the list's test command
(`python3 -m unittest discover -s tools/deploy-config -p 'test_*.py'`: offline, stdlib, no network), and restores the
original, checked byte for byte (SHA-256) before the next mutant; a failed restore aborts the run. Files are edited in
place (the tests import the tools by path and read the git checkout), so run it only in a worktree no other process
is writing, and never concurrently with itself. Each original is first copied to <out>/<id>.orig (removed after a
verified restore); a file that changed under the mutant (a concurrent writer) aborts the run without overwriting it. Verdicts as in mutate.py: KILLED (a test failed), SURVIVED, EQUIVALENT
(survived, with the list's reason), TIMEOUT (counted as killed, flagged); STILLBORN does not arise (no compile step:
a mutant that breaks the module's syntax is KILLED by the import error, and the list says so where it matters).

    python3 tools/mutate/pymutate.py --check                  # every mutant's text matches exactly once (no test run)
    python3 tools/mutate/pymutate.py [--only P1,D3] [--out DIR]
"""
import argparse, datetime, hashlib, json, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
LISTS = os.path.join(HERE, "py-mutants")


def load():
    specs = []
    for fn in sorted(os.listdir(LISTS)):
        if fn.endswith(".json"):
            with open(os.path.join(LISTS, fn)) as f:
                s = json.load(f)
            s["key"] = fn[:-5]
            specs.append(s)
    return specs


def check(specs):
    bad = []
    for s in specs:
        ids = [m["id"] for m in s["mutants"]]
        if len(set(ids)) != len(ids):
            bad.append(f"{s['key']}: duplicate ids")
        for m in s["mutants"]:
            path = os.path.join(REPO, m["file"])
            if "/test_" in m["file"] or not os.path.exists(path):
                bad.append(f"{m['id']}: {m['file']} is a test file or missing")
                continue
            n = open(path).read().count(m["find"])
            if n != 1:
                bad.append(f"{m['id']}: `find` matches {n} times in {m['file']}")
            if m["find"] == m["replace"]:
                bad.append(f"{m['id']}: replace == find")
    return bad


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def run_tests(cmd, timeout):
    t = time.time()
    try:
        p = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, timeout=timeout,
                           env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
        return p.returncode, p.stdout + p.stderr, time.time() - t, False
    except subprocess.TimeoutExpired as e:
        return None, str(e), time.time() - t, True


def failing_tests(log):
    return sorted({ln.split("(")[0].split(":", 1)[1].strip() + " (" + ln.split("(")[1].split(")")[0] + ")"
                   for ln in log.splitlines() if ln.startswith(("FAIL: ", "ERROR: ")) and "(" in ln})


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--only")
    ap.add_argument("--out", default=os.path.join(os.environ.get("TMPDIR", "/tmp"), "argus-pymutate"))
    ap.add_argument("--timeout", type=int, default=300)
    a = ap.parse_args()
    specs = load()
    bad = check(specs)
    n = sum(len(s["mutants"]) for s in specs)
    if bad:
        sys.exit("pymutate: invalid lists:\n  " + "\n  ".join(bad))
    print(f"pymutate --check: {len(specs)} list(s), {n} mutants, all valid")
    if a.check:
        return
    only = set(a.only.split(",")) if a.only else None
    os.makedirs(a.out, exist_ok=True)
    head = subprocess.run(["git", "--no-optional-locks", "-C", REPO, "rev-parse", "HEAD"], capture_output=True,
                          text=True).stdout.strip()
    results = []
    for s in specs:
        if only and not any(m["id"] in only for m in s["mutants"]):  # run D3: no baseline for a list with nothing selected
            continue
        cmd = s["tests"]
        rc, log, secs, _ = run_tests(cmd, a.timeout)
        if rc != 0:
            sys.exit(f"pymutate: {s['key']}: the unmutated test command fails (exit {rc}); fix that first:\n{log[-3000:]}")
        print(f"[{s['key']}] baseline green in {secs:.1f} s: {' '.join(cmd)}")
        for m in s["mutants"]:
            if only and m["id"] not in only:
                continue
            path = os.path.join(REPO, m["file"])
            with open(path, "rb") as f:  # round-2 N9: bytes, so line endings never trip the restore check
                orig = f.read()
            before = hashlib.sha256(orig).hexdigest()
            mutated = orig.replace(m["find"].encode(), m["replace"].encode(), 1)
            backup = os.path.join(a.out, f"{m['id']}.orig")
            with open(backup, "wb") as f:  # a kill -9 mid-run leaves the original here, and the log says where
                f.write(orig)
            try:
                with open(path, "wb") as f:
                    f.write(mutated)
                rc, log, secs, timed_out = run_tests(cmd, a.timeout)
            finally:
                if sha(path) != hashlib.sha256(mutated).hexdigest():  # someone else wrote the file meanwhile
                    with open(path, "rb") as f:
                        still = m["replace"].encode() in f.read()
                    sys.exit(f"pymutate: ABORT: {m['file']} changed during {m['id']} (a concurrent writer, or a failed "
                             f"write); the pre-mutation original is {backup}. Not restoring over another writer's edit."
                             + (f"\n!!! THE MUTANT IS STILL IN {m['file']}: compare `diff {backup} {path}` and restore "
                                "by hand before anything else runs." if still else ""))
                with open(path, "wb") as f:
                    f.write(orig)
                if sha(path) != before:
                    sys.exit(f"pymutate: ABORT: {m['file']} was not restored byte for byte after {m['id']}; the "
                             f"original is {backup}")
            os.remove(backup)
            if timed_out:
                verdict = "TIMEOUT"
            elif rc != 0:
                verdict = "KILLED"
            else:
                verdict = "EQUIVALENT" if m.get("equivalent") else "SURVIVED"
            killers = failing_tests(log) if verdict == "KILLED" else []
            with open(os.path.join(a.out, f"{m['id']}.log"), "w") as f:
                f.write(log)
            results.append({"list": s["key"], "id": m["id"], "file": m["file"], "desc": m["desc"], "verdict": verdict,
                            "seconds": round(secs, 1), "killers": killers})
            print(f"  {m['id']:5} {verdict:10} {secs:5.1f} s  {m['desc']}" + (f"  <- {killers[0]}" if killers else ""))
    counts = {v: sum(r["verdict"] == v for r in results) for v in ("KILLED", "SURVIVED", "EQUIVALENT", "TIMEOUT")}
    scored = len(results) - counts["EQUIVALENT"]
    summary = {"generated": len(results), **counts, "score": f"{counts['KILLED'] + counts['TIMEOUT']}/{scored}",
               "head": head, "finished": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")}
    with open(os.path.join(a.out, "results.json"), "w") as f:
        json.dump({"summary": summary, "results": results}, f, indent=1)
    print(f"pymutate: {json.dumps(summary)}")
    print(f"logs and results.json: {a.out}")
    sys.exit(1 if counts["SURVIVED"] else 0)


if __name__ == "__main__":
    main()
