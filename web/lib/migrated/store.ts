// SERVER ONLY. Reads/writes the `migrated_tokens` table through the service_role
// client, exactly like lib/admin/narratives.ts. Never import from a client
// component.
//
// This table is the durable, sticky-forever memory of which curve tokens have
// EVER crossed their bond tick (see supabase/migrations/0007). A token in here is
// Migrated permanently and is NEVER unmarked — markMigrated only ever inserts.
//
// Every token address is lowercased here as a second line of defense; callers
// already normalize, but normalizing again keeps this module correct on its own.
import { requireSupabase } from "@/lib/supabase";

/** How a crossing was detected. Purely informational (stored in `source`). */
export type MigratedSource =
  | "bonded" // on-chain curves().bonded == true
  | "bondable" // price is above the bond tick right now
  | "bonded-event" // a past Bonded event names it
  | "maxtick" // retroactive: pool's extreme tick ever crossed the bond tick
  | "override" // seeded from MIGRATED_OVERRIDES
  | "manual"; // hand-seeded

/**
 * Every migrated token address (lowercased). The public GET reads this to build
 * the sticky set the UI ORs into each row's migrated flag, so it must stay cheap
 * and MUST NEVER THROW: on any error (Supabase down or unconfigured) it returns
 * [] and the UI falls back to the on-chain flag + MIGRATED_OVERRIDES.
 */
export async function listMigrated(): Promise<string[]> {
  try {
    const db = requireSupabase();
    const { data, error } = await db.from("migrated_tokens").select("token_address");
    if (error) return [];
    const out: string[] = [];
    for (const row of data ?? []) {
      const token = String(row.token_address ?? "").toLowerCase();
      if (token) out.push(token);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Record a token as migrated. Idempotent: once a token is marked it is never
 * unmarked and a second call is a no-op (INSERT ... ON CONFLICT DO NOTHING via
 * upsert + ignoreDuplicates). The FIRST writer's `source`/`crossed_at` win — a
 * later detection never overwrites them, so the recorded provenance is the
 * earliest signal that caught the token.
 *
 * Best-effort: swallows errors and returns false rather than throwing, so a
 * detection sweep can mark the rest even if one write fails.
 */
export async function markMigrated(token: string, source: MigratedSource): Promise<boolean> {
  try {
    const db = requireSupabase();
    const { error } = await db
      .from("migrated_tokens")
      .upsert(
        { token_address: token.toLowerCase(), source },
        { onConflict: "token_address", ignoreDuplicates: true },
      );
    return !error;
  } catch {
    return false;
  }
}
