# Portal 8 baseline (READ-ONLY reference)

This folder holds the byte-matched deployed Portal 8 sources: the PRD v2.8 "Code baseline" and §0 item 4. It is **reference only**:

- never compiled into Portal 9: `contracts-portal9/` has its own `src/`, and nothing there imports from here;
- never edited by hand.

Regenerate it with the tool below. It needs read-only network access and solc 0.8.24 installed via svm.

```
python3 tools/portal8-baseline/fetch_and_match.py            # cached Sourcify responses go to .cache/ (or $P8_BASELINE_CACHE)
python3 tools/portal8-baseline/fetch_and_match.py --refetch  # re-download
```

Each `<Contract>/` folder contains:

| File | Contents |
|---|---|
| `<Contract>.std.json` | The verified solc standard-JSON input, exactly as fetched |
| `meta.json` | Address, where the address came from, source URL, compiler, settings, Sourcify/Etherscan match status, fetch time, SHA-256 of the std-JSON |
| `match.json` | The byte-match result |

The full table is in `MATCH_REPORT.md`, with raw rows in `match_summary.json`.

The baseline is **not** `integ/portal8 0ffe5475`. The PRD header says that branch is older than the deployed line.
