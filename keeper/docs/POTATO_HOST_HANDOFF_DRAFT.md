# Global Keeper host handoff — draft for Potato

Source: `iRedFox/ArgusPad` draft PR #142, including the offline host preflight and this handoff. This is the **Global Keeper**, not the older Phase 0 script kit in `outputs/ARGUS_GK_PHASE0_KIT_2026-10-05/`. Choose one service stack and one wallet set; never run both against the same store or keys. No hosted run or Docker image execution has been proved by this draft.

## What Potato supplies

| Item | Exact destination | Gate |
|---|---|---|
| Railway project with persistent `/state`, or one VPS with persistent state | `KEEPER_DB_PATH=/state/keeper.sqlite` on Railway/Compose | Required before dry run |
| Paid Arc RPC plus an independent read endpoint | `KEEPER_RPC_URLS`; only approved broadcast endpoints in `KEEPER_RPC_SEND_URLS` | Probe before dry run; send endpoints needed only for live sending |
| API bearer token, webhook, and their mounted files | `operations.json` `apiTokenFile` and `webhookFile` | API health and alerts |
| Operations, send control, module YAML, and monitor policies | `KEEPER_OPERATIONS_FILE`, `KEEPER_MODULES_DIR` | All send switches start false |
| Fresh, disjoint crank/holder/hub keystores and password files | Sender env and operations wallet inventory | Needed for live sending; no raw keys in env |
| Portal 9 deployed addresses, deployment block, vault interface/gas floor | `p9.yaml` parameters and monitor policy | Portal 9 live module; leave p9 OFF until supplied |

The exact remaining blanks are in [`HANDOFF.md`](../HANDOFF.md), H1–H22 and P9-H1–H5. Potato owns the host and credentials; M owns the cutover decision and funding. The real vault, audit, and live Portal 9 deployment remain separate gates.

## First host run: read only

1. Check out the reviewed PR head and install Keeper dependencies. Run `npm run typecheck`, `npm test`, and `npm run test:a6` inside `keeper/`. Tests use local Anvil; they do not need Arc keys.
2. Configure `KEEPER_SEND=0`, set each active module to `MONITOR` with `send: false`, and leave p9 `OFF` until its actual deployment addresses and monitor policy exist. `deploy/send.json.example` has every live switch false. Do not configure keystores for this first run; the inventory may be empty.
3. Run `node scripts/handoff-check.ts` with the **same environment that the service will receive**. It reads configuration and file existence only; it makes no RPC call, opens no key, and writes nothing. A successful line reports chain id, endpoint count, active modules, wallet counts, and `send:false`. A failure prints no secret values; inspect the local config and retry.
4. Probe the paid/read endpoints with `node scripts/probe.ts --blocks 1`, and run `node scripts/finality-probe.ts <out.json> <paid-url>` once. On 2026-10-06, 4 of the 5 free public endpoints served `safe` and `finalized` at the head (`docs/ARC_FINALITY_2026-10-06.md`); the paid endpoint is unmeasured. A successful `eth_chainId` and bounded log request against a real Arc endpoint is required; do not infer capability from the URL. Record the probe JSON and endpoint names in the private operations log.
5. Start one supervisor with SEND=0: Railway uses `deploy/Dockerfile.railway` and `src/processes/service.ts`; Compose uses `deploy/compose.yaml` and one shared state volume. Configure the optional `holders` and `ledger` profiles only when their policy files are supplied. Do not also start systemd against these wallets/store.
6. Use the authenticated `/healthz` and `/status` endpoints. Their API token comes from a file and must not be pasted into a command history or a ticket. Healthy heartbeats mean processes are alive; they do not prove targets or backlog parity. Compare the dry plans, registry count, and backlog with the existing swarm at the same block. Log nonzero real opportunity counts for each module.

`docs/RAILWAY.md` and `docs/GK-5_OPERATIONS.md` document process wiring and configuration. `deploy/operations.json.example`, `deploy/send.json.example`, and `config/keeper.env.example` are templates, not production values. The offline checker deliberately refuses `KEEPER_SEND=1` and any module/send-control switch that is true; it is a gate for the first host run, not a live-send permission tool.

## Before any live sending

- Finish the 72-hour SEND=0 comparison required by GK-6, with actual paid RPC and persistent restart state. Verify complete Portal 6/7 enumeration rather than treating the recorded newest-3,000 sample as a full census.
- Generate fresh host-owned keystores, mount password files read-only, and prove crank/holder paths and wallet addresses are disjoint. Keep the hub key separate. Record every address and role in `operations.json`.
- Resolve H11/H12 (live Portal 7 converter and Portal 8 keeper), the legacy-keeper overlap, and send endpoint capabilities H13–H16.
- Know the H17 recovery before sending. A second-sender halt is cleared only with `node scripts/lane-resume.ts --wallet 0x… --ack-nonce N --operator NAME --reason "…"`, using the service's `KEEPER_DB_PATH` and `KEEPER_CHAIN_ID`. First stop the other sender, then read the wallet's `latest` nonce from the chain as N. The owning lane applies the request on its next tick only if the live nonce still equals N and, where the endpoint serves the `pending` tag (H14), nothing foreign is pending; otherwise `--status` shows the refusal and what was observed. `--cancel ID --operator NAME` withdraws a request whose lane is not running. Editing the SQLite alert or nonce floor by hand bypasses the lane's live state and is **not** a recovery procedure. The control path and a restart-between-halt-and-resume test are local tests only; no host run has exercised it.
- Know the H22a recovery. When a reorg replaces, removes or moves a Portal 6/7 launch, the keeper quarantines that one launch and keeps cranking the rest; nothing about it is deleted. A critical `registry-quarantine:p6p7:<token>` alert names it. `node scripts/registry-quarantine.ts --list` shows quarantines; `--token 0x… --operator NAME --reason "…" [--index N]` files a keyless clear request that the next tail pass applies only if the launch is live at that index again, otherwise it is refused with what was observed (`--status`). A launch the chain truly dropped stays quarantined. Local tests only; no host run has exercised it.
- Re-vendor Portal 9 ABIs against the final contract commit; install actual deployed addresses, vault, gas floors, and monitor policy. The local seven-launch Anvil rehearsal with MockLockVault is not a live or real-vault pass.
- Audit the complete PR diff and run the combined Portal 9 + Keeper gates. Independent contract/security audit and live canary are still required. Enabling sends or cutover is an M/Potato action after these checks.

## Evidence and limits of this draft

The local Keeper typecheck and full suite passed on Node 24.21.0: 348 tests, none skipped (2026-10-06b; previously 329). The A6 property run passed (1/1). `.github/workflows/keeper.yml` runs the same suite on every PR into `arc-chain`; it has not yet run on GitHub, and on a runner one test that needs a snapshot from outside the repository is skipped. The combined Portal 9 + Keeper local fork rehearsal proved seven canaries with five keeper duties each using MockLockVault and a local USDC stand-in. Docker is installed on the Mac, but on 2026-10-06, including after M restarted Docker Desktop (13:44Z), the engine still answered HTTP 500 on `/version` in both contexts, so no image build/run result is claimed. This document is an operator draft, not a completed hosted acceptance report.
