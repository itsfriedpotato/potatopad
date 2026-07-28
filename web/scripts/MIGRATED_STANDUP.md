# Migrated set — stand-up

The sticky "ever-migrated" set makes a curve token show **Migrated** the instant
it has ever crossed its bond tick, permanently and retroactively — no hand-kept
list. It replaces the manual `MIGRATED_OVERRIDES` (which stays only as a
Supabase-down fallback seed).

Two moving parts, both idempotent and both writing to `migrated_tokens` (migration
`0007`, applied automatically by `scripts/migrate.mjs` on deploy):

- **`web/scripts/backfill-migrated.mjs`** — one-shot. Seeds history NOW so every
  already-crossed token (Blue Chip, $egg, and any other retraced miss) is marked
  before the cron ever runs.
- **`web/app/api/bond-cron/route.ts`** — keeps it current for FUTURE tokens.

## Display path degrades gracefully — this note is NOT a prerequisite for the badge

The UI reads the DB set once via `/api/migrated` (`useMigratedTokens`) and ORs it
into every row. If Supabase is down or unconfigured, `/api/migrated` returns
`{ tokens: [] }` and the UI falls back to the on-chain `bonded` flag +
`MIGRATED_OVERRIDES`. So the site never breaks if the cron isn't wired — the cron
only adds NEW auto-detected tokens over time.

## 1. Backfill (run once, now)

```bash
cd web
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-migrated.mjs
```

Requires the service-role key (bypasses RLS). Optional: `RPC_URL` (defaults to the
Robinhood public RPC), `FEED_URL` (defaults to the live `/api/tokens?chain=all`).
Re-running is safe — `ON CONFLICT DO NOTHING`, never unmarks. Expect it to print
`MIGRATED 0x0f41… (maxtick)` and `0xda54… (maxtick)`: detection rediscovers both
overrides from Swap history on its own (the overrides are also seeded directly).

## 2. Cron endpoint

No self-scheduling. Point an EXTERNAL scheduler (Railway cron, GitHub Actions,
cron-job.org) at it every few hours, reusing the **same `CRON_SECRET`** the
feedback cron already uses (no new variable):

```bash
curl -X POST https://<host>/api/bond-cron -H "Authorization: Bearer $CRON_SECRET"
```

GET works too, with `?secret=` or the bearer header. Without `CRON_SECRET` set the
route returns 503 and does nothing. It never 500s: detection is best-effort and
returns zeroed results on failure. Response: `{ ok, seeded, marked, chains: [...] }`.

## Detection (both share the same geometry)

Cheapest-first, each read routed to the token's OWN pad:
1. `curves(token).bonded == true` — already latched.
2. `bondable(token) == true` — price above the bond tick right now.
3. Retroactive: the pool's extreme tick ever crossed the bond tick, from Swap logs
   (`Swap.tick` is the post-swap tick `_priceCrossedBond` reads), respecting the
   token0/token1 inversion — token0 crosses when max tick `>= tickCeil`, token1
   when min tick `<= -tickCeil`. `tickCeil` is read per-pad (pads differ).

`web/lib/migrated/detect.ts` (the cron's engine) and the self-contained
`backfill-migrated.mjs` implement the SAME algorithm — change one, change both.

## On-chain bond() is optional and NOT required

The DB flag is the UI source of truth. A best-effort on-chain `bond()` latch is
still handled by the separate `bond-keeper.mjs` when a token is currently bondable;
if it misses the window the DB flag covers the display regardless.
