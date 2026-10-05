# Argus Global Keeper (`keeper/`)

GK-1: workspace, config, logger, SQLite store, RPC pool. No keys, no sends.
Plan: `outputs/ARGUS_GLOBAL_KEEPER_GK0_PLAN_2026-10-05.md` §3, §5. Run report: `docs/GK-1_REPORT.md`.

Node 22 LTS (≥ 22.18, for built-in TypeScript type stripping; no build step).

```sh
npm ci
npm run typecheck
npm test
node scripts/probe.ts > docs/probe-$(date -u +%F).json   # read-only mainnet probe
```

| Path | What |
|---|---|
| `src/core/config` | env + per-module YAML, validated, fail closed; `KEEPER_SEND` defaults off |
| `src/core/log` | JSON-line logger; `Secret`, secret-named fields and registered values are redacted |
| `src/core/store` | `node:sqlite`, WAL, `synchronous=FULL`, hashed migrations |
| `src/core/rpc` | endpoint pool: startup probe, health scoring, R-RPC-3 error classes, windowed getLogs, chain id per endpoint |
| `migrations/001.sql` | GK-PRD §8 tables |
| `test/fakes/arc.ts` | fake endpoints replaying measured refusals |
