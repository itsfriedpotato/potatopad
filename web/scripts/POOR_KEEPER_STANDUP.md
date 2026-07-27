# Poor Keeper — stand-up & proof-of-life

The "Give to the Poor" tier keeper (`web/scripts/poor-keeper.mts`) is the **only**
writer to the `PoorRegistry`. It classifies wallets that trade poor-mode tokens and
pushes their tier (and per-token 9x reward weight) on-chain. If it isn't running —
or is running with the wrong key — poor wallets silently earn the 1x default weight
and nobody sees an error. This doc is how you stand it up and **prove** it works.

> Success is **not** "the Railway service is green." Success is a **non-zero keeper
> nonce** plus **at least one on-chain `TierSet` event**. A green service that has
> never sent a transaction is the exact failure this keeper was hardened against.

---

## 1. Railway service

Add a **new service** on this repo (alongside `bond-keeper`), configured as:

| Setting            | Value                                                        |
| ------------------ | ----------------------------------------------------------- |
| Root directory     | `web`                                                       |
| Start command      | `npx tsx scripts/poor-keeper.mts`                           |
| Restart policy     | **Always** (so the dead-man's-switch `exit(1)` recycles it) |
| Persistent volume  | mount one, and point `POOR_DB_PATH` inside it (see §3)       |

### Why the volume is mandatory

`POOR_DB_PATH` is a SQLite file holding the scan **cursors** (`chain_start`,
`launches`, `swaps`) and the **"pushed" / "synced" bookkeeping** that stops the
keeper re-sending work it already did. On Railway's default ephemeral container
storage that file is **wiped on every deploy/restart**. The consequences:

- cursors reset → every wallet re-scans from `POOR_CHAIN_START` each boot (slow), and
- the pushed/synced tables vanish → the keeper either re-sends or, worse, drifts
  out of sync with the chain.

Mount a persistent volume (e.g. at `/data`) and set `POOR_DB_PATH=/data/poor-keeper.sqlite`.

---

## 2. Environment variables

| Var                        | Required | Value / default                                                            |
| -------------------------- | :------: | -------------------------------------------------------------------------- |
| `POOR_KEEPER_PRIVATE_KEY`  |   yes    | **the registry owner's** EOA key. Distinct name so it can't collide with bond-keeper's disposable `KEEPER_PRIVATE_KEY`. |
| `POOR_REGISTRY`            |   yes    | `0x0f2E34b92A7A1B369581E1031Cd685c260df3296`                               |
| `CURVE_PAD`                |   yes    | `0xbE2aCD9044516399aa4C697c299571664fBe9d4B`                               |
| `RPC_URL`                  |   yes    | a **single dedicated node**, NOT the round-robin proxy (nodes disagree on the pending nonce → silently dropped tx bursts) |
| `POOR_CHAIN_START`         |    no    | `14984902` (the "potato-era" history floor the diagnostics use). Default is `14984902` on chain 4663, `0` elsewhere. It is a GLOBAL history/age floor for the per-wallet scan, NOT the pad deploy block — it must sit well below head or old/pre-pad-rich wallets are misclassified. The keeper self-heals a stale-higher persisted floor down to this on boot. |
| `POOR_STALL_MINUTES`       |    no    | `20` — dead-man's-switch window                                            |
| `POOR_STALL_EXIT`          |    no    | `1` — set `0` to alert-only instead of `exit(1)` on stall                  |
| `POOR_GAS_FLOOR_ETH`       |    no    | `0.005` — preflight exits if the signer holds less                        |
| `POOR_DB_PATH`             | yes (mainnet) | put it on the persistent volume, e.g. `/data/poor-keeper.sqlite`. **Required on chain 4663** — the keeper exits if unset there, so it can't silently write cursors to ephemeral container storage under `web/`. |
| `ALCHEMY_URL`              |    no    | fast RPC for the scan's `getLogs` only (not a transfer source)            |
| `CHAIN_ID`                 |    no    | `4663` (default). `31337` for a local Hardhat rehearsal.                  |
| `MIN_TRADES` / `POOR_MAX_ETH` / `MIN_AGE_BLOCKS` | no | SECRET formula knobs — set in Railway env, never commit real values |

The **preflight** (runs once at boot) hard-fails with a clear reason and `exit(1)`
if: the signer is not `registry.owner()`, the balance is under the gas floor, the
`CURVE_PAD` has no bytecode, or `chain_start` is past the chain head. A wrong or
disposable key is caught here — the process crashes loudly instead of no-op'ing.

---

## 3. DRY_RUN rehearsal (do this first)

Run the full loop against mainnet **without sending anything** for ~30–60 min and
read the log. Set `DRY_RUN=1`. In this mode the keeper discovers, classifies, and
logs exactly what it *would* write (`[DRY_RUN] would send …`), but sends no tx and
**writes no pushed/synced state**.

> ⚠️ **Namespace or wipe `POOR_DB_PATH` before the real run.** Even though DRY_RUN
> writes no *pushed/synced* rows, it still records `classified_at` / `pnl_wei`
> (debounce state) for every wallet it scans. Use a **separate** DB path for the
> rehearsal (e.g. `POOR_DB_PATH=/data/poor-keeper.dryrun.sqlite`) or delete the
> file before flipping to the real run — do not let rehearsal debounce state carry
> into production.

What a healthy DRY_RUN log looks like:

- `preflight OK: signer 0x… (owner ✓, … ETH), pad 0xbE2aCD90…, rpc <one node>, chain_start 14984902, head …`
- periodic `classified 0x…: trades=N pnl=… → tier 1`
- `[DRY_RUN] would send setTiers(…) …` when a wallet crosses into POOR
- a `heartbeat {…}` line every tick with advancing `swaps`/`launches` cursors

When the intended writes look right, set `DRY_RUN=0` (and point `POOR_DB_PATH` at
the clean production path) and redeploy.

---

## 4. Prove it works (success criteria)

After the real run has been up long enough to see poor-pool trading, verify **on
chain** — not in the Railway UI.

**a) The keeper has actually sent transactions (non-zero nonce):**

```bash
KEEPER=0x<the POOR_KEEPER_PRIVATE_KEY's address>
curl -s -X POST https://<your-dedicated-node> \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionCount","params":["'"$KEEPER"'","latest"]}'
# result must be > 0x0
```

**b) At least one `TierSet` event exists** (emitted by `PoorRegistry.setTiers`;
the on-chain event is `TierSet(address indexed account, uint8 tier)`). The call
below filters by `address` only — a non-empty result array is the proof, no
topic hash needed:

```bash
REGISTRY=0x0f2E34b92A7A1B369581E1031Cd685c260df3296
curl -s -X POST https://<your-dedicated-node> \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"address":"'"$REGISTRY"'","fromBlock":"0x1380F27","toBlock":"latest"}]}'
# a non-empty result array == the keeper has written tiers on-chain
```

(`0x1380F27` = block 20461687, the pad deploy block; adjust as needed.) To match
only `TierSet` specifically, add its topic0 — derive it, don't trust a copy:
`cast keccak "TierSet(address,uint8)"`, then pass it as `"topics":["0x…"]`.

Both true ⇒ the keeper is genuinely doing its job. Green-but-nonce-0 ⇒ it is not.

---

## 5. Heartbeat & the dead-man's-switch

Every tick the keeper logs `heartbeat {…}` with the cursor positions, the signer
`nonce`, `stuckOps` (durable count of write ops the chain hasn't accepted yet), how
long since the last successful write, and the consecutive-tick-failure count. Two
conditions raise a LOUD `*** POOR-KEEPER STALL … ***` (and `exit(1)` unless
`POOR_STALL_EXIT=0`):

- **global stall** — a write op **attempted within the last `POOR_STALL_MINUTES`** is
  still failing AND NO on-chain write of any kind has landed in that window. This
  catches a wrong key (every `setTiers`/`syncTier` reverts) and a bad RPC that accepts
  nothing. Because the timer resets on ANY successful send, a single stuck op amid
  healthy work does NOT trip it. And because the gate keys off each stuck op's
  **last-attempt timestamp** (not a bare count), a *moot* marker — an op that is no
  longer even attempted (the wallet sold the token, or was reclassified back to an
  already-pushed tier) — ages out of the window and cannot false-fire on a routine
  quiet stretch of a low-volume launchpad.
- **blind** — too many consecutive whole-tick failures (RPC unreachable), where no
  send is ever even attempted so `stuckOps` would otherwise stay 0.

Crucially, **`stuckOps == 0` is treated as healthy idle, not a stall** — when nobody
qualifies as POOR there is simply nothing to write, and that must never page anyone.
A **per-op stuck** state (`stuckOps > 0` while writes are still landing — e.g. one
bad token whose `syncTier` reverts) is only surfaced in the heartbeat for an external
monitor; it is retried on the next tick / 6h refresh and never `exit(1)`s on its own.
The switch is disabled under `DRY_RUN` (writes never land there by design).

> Tuning note: the "blind" threshold is derived from `POOR_STALL_MINUTES / POLL_MS`
> (min 3 ticks). If you set `POOR_STALL_MINUTES` very low for testing (e.g. `1`),
> that budget shrinks to a handful of ticks and a brief RPC blip can crash-loop the
> service. Keep `POOR_STALL_MINUTES` at a realistic value (default 20) in production.
