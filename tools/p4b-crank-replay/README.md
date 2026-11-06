# Portal 8 crank history under the Portal 9 crank rules (R10, R10b, E1h)

Read-only. Nothing here broadcasts or needs a key. Results are in `docs/portal9/PORTAL9_P4B_REPORT.md` §4–§6 (v2.13) and `docs/portal9/PORTAL9_P4C_REPORT.md` §5 (v2.14, one bucket level per group).

## 1. Rebuild the logs from Arc (`fetch/`, Python 3 standard library)

Output and cache go to `$TMPDIR/r10/p8logs/` (`rpc.OUT`).

- **RPC:** `ARC_RPC_URL`, else `https://rpc.mainnet.arc.io`, then `https://rpc.drpc.mainnet.arc.io` (Tooling D1 I9a: official endpoints only). Only `eth_chainId`, `eth_blockNumber`, `eth_getLogs`, `eth_call` and `eth_getBlockByNumber` are allowed.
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

## 2. Replay (`replay_v213.py`; the file name is kept from R10, the default rules are v2.14)

```
python3 replay_v213.py $TMPDIR/r10/p8logs --sim --pin 23046572         # the 1,038 cranks the v2 figures came from
python3 replay_v213.py $TMPDIR/r10/p8logs --sim --pin 23926200         # everything to the R10 fork block
python3 replay_v213.py $TMPDIR/r10/p8logs --rules v2 --pin 23046572    # calibration against the audit's v2 rules
python3 replay_v213.py ... --step 5|20 --move 50 --minfill 2500|7500 --window 600|2400   # constants (report §6)
python3 replay_v213.py $TMPDIR/r10/p8logs --sim --pin 23926200 --rules v2.13   # R10's shared level, for comparison
```

- `--rules v2.14` (default): one bucket level per group (P4b F-1). `--rules v2.13`: one shared level. `--rules v2`: the audit's v2 rules.
- With `--sim`, a `CEILING|` line checks the skip ceiling (§6.14, v2.14 Q-B3 as amended by v2.15 Q-C3): all skips ≤ 12%, DUST + RATE + BUCKET ≤ 1%, launches with a bucket wait longer than 10 minutes ≤ 5% of launches with lane income. It also prints every slowed launch (`slowed any`).

The method and its limits are in the module docstring.
