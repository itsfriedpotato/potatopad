# Argus Global Keeper (`keeper/`)

GK-1: workspace, config, logger, SQLite store, RPC pool.
GK-2: keystore signer, sender lanes, explicit gas, transaction journal, per-action event verification.
Plan: `outputs/ARGUS_GLOBAL_KEEPER_GK0_PLAN_2026-10-05.md` §3, §5. Run reports: `docs/GK-1_REPORT.md`, `docs/GK-2_REPORT.md`.
Everything Potato fills in at hand-off: `HANDOFF.md`.
Current first-host checklist: `docs/POTATO_HOST_HANDOFF_DRAFT.md`. Before a host start, run
`node scripts/handoff-check.ts --pre-deploy` (before Portal 9 deploys; since AF-24b) or `--post-deploy` (after;
AF-24c) with the service's actual environment; it validates local configuration and mounted-file presence without
RPC, key reads, or writes (`HANDOFF.md` step 3).

Node 24 LTS (≥ 24.11; built-in TypeScript type stripping, no build step; `node:sqlite` without an
ExperimentalWarning, measured on 24.21.0). Same line as `contracts-ark/tools/keeper/service`.
The tests that use anvil need Foundry's `anvil` and `cast` on PATH (no fork, no forge build).

```sh
npm ci
npm run typecheck
npm test                 # includes a 2,000-item fault-injection property run (≈ 10 s)
npm run test:a6          # the 10,000-item acceptance run (≈ 2–3 min)
node scripts/probe.ts > docs/probe-$(date -u +%F).json   # read-only mainnet probe
```

| Path | What |
|---|---|
| `src/core/config` | env + per-module YAML, validated, fail closed; `KEEPER_SEND` defaults off |
| `src/core/log` | JSON-line logger; `Secret`, secret-named fields and registered values are redacted |
| `src/core/store` | `node:sqlite`, WAL, `synchronous=FULL`, hashed migrations |
| `src/core/rpc` | endpoint pool: startup probe, health scoring, R-RPC-3 error classes, windowed getLogs, chain id per endpoint; `broadcast()` to KEEPER_RPC_SEND_URLS only |
| `src/core/signer` | Foundry keystore (scrypt + AES-128-CTR) decrypted in process; password from a file; raw env keys refused; chain id before the first signature |
| `src/core/gas` | simulated gas (eth_createAccessList from the signer) × margin, live price × headroom, ceilings, balance check |
| `src/core/journal` | `tx_journal` state machine: pending / included / dropped / replaced |
| `src/core/sender` | serial lanes (one wallet, one nonce sequence each), wallet lease, resolution of unknown outcomes |
| `src/core/verify` | per-action proving events; "included but no proving event" is its own outcome |
| `src/core/alerts` | alert recording (delivery is GK-5) |
| `migrations/001.sql`, `002.sql` | GK-PRD §8 tables; GK-2 journal rebuild, leases, nonce floor |
| `test/fakes/arc.ts` | fake endpoints replaying measured refusals |
| `test/fakes/chain.ts`, `anvil.ts` | simulated chain with fault injection; local anvil + hand-assembled test contract |
