// SERVER ONLY. Reads/writes the `token_narratives` table through the service_role
// client, exactly like lib/follow/store.ts. Never import from a client component.
//
// Every token address is lowercased here as a second line of defense; the API
// already normalizes, but normalizing again keeps this module correct on its own
// terms. Narratives are trimmed before persisting so no leading/trailing
// whitespace leaks onto the cards.
import { requireSupabase } from "@/lib/supabase";

/**
 * Every operator narrative, as a token->narrative map (keys lowercased). The
 * public GET reads this to render the Trending cards, so it must stay cheap and
 * never leak internal columns.
 */
export async function listNarratives(): Promise<Record<string, string>> {
  const db = requireSupabase();
  const { data } = await db.from("token_narratives").select("token_address, narrative");
  const out: Record<string, string> = {};
  for (const row of data ?? []) {
    const token = String(row.token_address ?? "").toLowerCase();
    const narrative = String(row.narrative ?? "");
    if (token) out[token] = narrative;
  }
  return out;
}

/** Upsert one token's narrative. Idempotent per token (primary key = token_address). */
export async function upsertNarrative(token: string, narrative: string, admin: string): Promise<void> {
  const db = requireSupabase();
  await db.from("token_narratives").upsert(
    {
      token_address: token.toLowerCase(),
      narrative: narrative.trim(),
      updated_by: admin.toLowerCase(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "token_address" },
  );
}

/** Remove a token's narrative. Idempotent: deleting a missing row is a no-op. */
export async function deleteNarrative(token: string): Promise<void> {
  const db = requireSupabase();
  await db.from("token_narratives").delete().eq("token_address", token.toLowerCase());
}
