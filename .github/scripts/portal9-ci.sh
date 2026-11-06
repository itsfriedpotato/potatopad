#!/usr/bin/env bash
# Portal 9 CI helpers for .github/workflows/portal9.yml (gate, invariants, fork). Run from contracts-portal9/.
#
# Why (2026-10-06): every gate/invariants job before this file (10 of 10, runs 37127236072 ... 37443409889) died the same
# way: `forge build -D warnings` on a cold cache, 7.9-12.7 min into "Compiling ... with Solc 0.8.26", then
# "make: *** [build] Terminated", "The runner has received a shutdown signal", exit 143; no test ran, far below the
# 120-min job timeout. A private repository's ubuntu-24.04 runner has 2 CPUs and 8 GB RAM (GitHub docs, "Standard
# GitHub-hosted runners for private repositories"). The same cold build on M's Mac: one solc process, 1,104.6 s wall;
# /usr/bin/time -l gave maxrss 9,480,585,216 bytes but peak footprint 3,400,731,600 bytes, and 10-s samples never
# exceeded 3.35 GB. The compiler settings are frozen (v2.13, R-POR-12), so the runner gets swap, and the build logs
# memory every 30 s so a run that still dies names its killer in the log. It did: run 37481904241 (f6989e76) ended both
# builds at used=7913MB avail=24MB swap_used=12287MB/12287MB, then exit 143. Memory exhaustion is proven and swap does
# not fix it; the workflow takes a bigger runner from vars.PORTAL9_RUNNER (see its header).
#
# AF-46 (P9 audit final changes, 2026-10-16; `R2 J7`): `R2`'s cold build of the audit tag needed 31.5 GB resident plus
# about 19 GB of swap and 1 h 45 min single-threaded, so no 16 GB runner builds it. The runner is M's decision (a
# >= 64 GB larger runner or a self-hosted one, vars.PORTAL9_RUNNER). On such a runner swap is pointless, and a
# self-hosted runner may have no passwordless sudo: `swap` then adds none and says why, instead of failing the job.
#
#   swap   print nproc/free/df, then add up to PORTAL9_SWAP_GB (default 10) GB of swap on the roomier of / and /mnt;
#          none when RAM >= PORTAL9_SWAP_SKIP_GB (default 60) or sudo needs a password
#   build  `make build` (forge build -D warnings, unchanged) with a memory line every 30 s
#   diag   after a failure: free, swap, df, and the kernel log (OOM killer lines first)
set -euo pipefail

case "${1:-}" in
  swap)
    echo "nproc: $(nproc)"
    free -m
    swapon --show || true
    df -h / /mnt 2>/dev/null || df -h /
    ram=$(free -g | awk '/^Mem:/{print $2}')
    if [ "$ram" -ge "${PORTAL9_SWAP_SKIP_GB:-60}" ]; then
      echo "RAM ${ram}G >= ${PORTAL9_SWAP_SKIP_GB:-60}G: no swap added (a large or self-hosted runner, AF-46)"
      exit 0
    fi
    if ! sudo -n true 2>/dev/null; then
      echo "::warning::no passwordless sudo on this runner: no swap added (RAM ${ram}G; the cold via-IR build peaked at 31.5G resident + 19G swap in R2's run)"
      exit 0
    fi
    want="${PORTAL9_SWAP_GB:-10}"
    best=/
    bestfree=$(df --output=avail -BG / | tail -1 | tr -dc 0-9)
    if mountpoint -q /mnt; then
      f=$(df --output=avail -BG /mnt | tail -1 | tr -dc 0-9)
      if [ "$f" -gt "$bestfree" ]; then best=/mnt; bestfree=$f; fi
    fi
    size=$(( bestfree - 4 < want ? bestfree - 4 : want ))   # leave 4 GB for out/, cache/ and the tests
    if [ "$size" -lt 2 ]; then
      echo "::warning::only ${bestfree}G free on ${best}; no swap added (the cold via-IR build may exhaust RAM)"
      exit 0
    fi
    file="${best%/}/portal9.swap"
    sudo fallocate -l "${size}G" "$file"
    sudo chmod 600 "$file"
    sudo mkswap "$file" >/dev/null
    sudo swapon "$file"
    echo "added ${size}G swap at ${file}"
    free -m
    swapon --show
    ;;
  build)
    ( while sleep 30; do
        echo "[mem $(date -u +%H:%M:%S)] $(free -m | awk '/^Mem:/{printf "used=%sMB avail=%sMB ", $3, $7} /^Swap:/{printf "swap_used=%sMB/%sMB", $3, $2}')"
      done ) &
    mon=$!
    rm -f out/.sizes.json   # a restored cache must not let a later `if: always()` sizes step read another commit's sizes
    rc=0
    make build || rc=$?
    kill "$mon" 2>/dev/null || true
    exit "$rc"
    ;;
  diag)
    set +e
    free -m
    swapon --show
    df -h
    echo "--- kernel log: OOM / killed lines"
    sudo -n dmesg -T | grep -iE 'out of memory|oom-kill|killed process' | tail -20
    echo "--- kernel log: last 50 lines"
    sudo -n dmesg -T | tail -50 || echo "(no passwordless sudo: kernel log not readable)"
    exit 0
    ;;
  *)
    echo "usage: $0 swap|build|diag" >&2
    exit 2
    ;;
esac
