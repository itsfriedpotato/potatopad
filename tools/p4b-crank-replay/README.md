# Portal 8 crank history under the Portal 9 v2.13 crank rules (R10, E1h)

Read-only. Nothing here broadcasts or needs a key. Results are in `docs/portal9/PORTAL9_P4B_REPORT.md` §4–§6.

## 1. Rebuild the logs from Arc (`fetch/`, Python 3 standard library)

Output and cache go to `$TMPDIR/r10/p8logs/` (`rpc.OUT`).

- **RPC:** `ARC_RPC_URL`, else thirdweb, then drpc. Only `eth_chainId`, `eth_blockNumber`, `eth_getLogs`, `eth_call` and `eth_getBlockByNumber` are allowed.
- **Pacing:** 0.55 s between calls, exponential backoff, and every `eth_getLogs` response cached.

```
python3 fetch/fetch.py            # Portal logs + one topic0 filter (executors, hooks, lockers), blocks 22,250,000-23,926,200
python3 fetch/build.py            # decode launched / bundles, split the log sets (cache only, no RPC)
python3 fetch/config.py           # pins + historical eth_call config of the cranked launches
python3 fetch/compare.py          # optional: compare with Andrew's crank_replay_2026-10-01 package unzipped at $TMPDIR/r10/andrew
```

Measured 2026-10-02:

- 5,207 calls, 0 HTTP 429.
- Up to block 23,046,572 every log matches Andrew's package exactly (report §4.4).

## 2. Replay (`replay_v213.py`)

```
python3 replay_v213.py $TMPDIR/r10/p8logs --sim --pin 23046572         # the 1,038 cranks the v2 figures came from
python3 replay_v213.py $TMPDIR/r10/p8logs --sim --pin 23926200         # everything to the R10 fork block
python3 replay_v213.py $TMPDIR/r10/p8logs --rules v2 --pin 23046572    # calibration against the audit's v2 rules
python3 replay_v213.py ... --step 5|20 --move 50 --minfill 2500|7500 --window 600|2400   # constants (report §6)
```

The method and its limits are in the module docstring.
