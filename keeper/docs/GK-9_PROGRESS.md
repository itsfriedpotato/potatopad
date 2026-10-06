# GK9 recovery and historical-state import — in progress

Measured sources: the Phase0 kit ledger-state-v2.json is20,325,016 bytes,47,411 emitter rows,33 daily aggregates and1,231 time anchors; its stored head is24,444,062 and its historical event counter is1,894,362. Those counters are source metadata, not a new chain census. SHA256:12c4b23adb626665d36121bbd7e2144599660b064662584e44e7c89017c7c874. The kit contains zero JSONL files; JSONL migration acceptance remains open pending an actual source.

Migration009 and scripts/import-ledger.ts retain an exact historical v2 snapshot in SQLite, with content hash, byte count and emitter count. Replaying the same bytes is idempotent; a different snapshot refuses. Unsupported v1 USD totals are not silently treated as v2 quote-unit totals. Import does not create signing jobs, launch bindings, holder shares or canonical event cursors. The old crawler's anchors are timestamps, not block hashes. The future ledger worker can resume from this historical state after its own source/chain checks; that worker is GK11 and is not implemented by this import.

The full real Phase0 snapshot imported into a disposable local SQLite file and replayed unchanged: first imported=true, second=false, same hash/count/head. Two import regression tests and eleven store tests pass, including25 actual SIGKILL-mid-transaction/reopen repetitions. These do not by themselves certify complete-daemon startup under two minutes.

The outage-drill test drives the production RPC pool, signer, gas planner, wallet lease and journal against a simulated chain/transport. The short run passed360/360 proved sends with63 injected530 responses and3,241 fallback requests. The extended wall-clock-hour run is in progress. Neither run is a deployed-host or real-provider acceptance claim. The seven-day A1/A6 runtime gates remain operational acceptance.

Remaining GK9 work: independent reviews, complete-process restart measurement with persisted populations, JSONL source import if available, and final extended outage result. No host is deployed and the existing laptop processes remain untouched.
