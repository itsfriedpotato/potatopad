// Server-only store for off-chain token descriptions. Mirrors lib/profile/store.
//
// Every row is scoped by chain_id: a token address is unique only WITHIN a
// chain, so the same address on Robinhood and Arc are different tokens with
// different creators. See supabase/migrations/0004_multichain.sql.
import { requireSupabase } from "@/lib/supabase";
import { DEFAULT_FEED_CHAIN_ID } from "@/lib/tokenFeed";

import { DESCRIPTION_MAX } from "@/lib/feedback/message";
export { DESCRIPTION_MAX };

export interface TokenDescription {
  token: string;
  chainId: number;
  creator: string;
  description: string;
}

/** Batch-fetch descriptions for a set of tokens ON ONE CHAIN. Lowercased map. */
export async function getTokenDescriptions(
  tokens: string[],
  chainId: number = DEFAULT_FEED_CHAIN_ID,
): Promise<Record<string, TokenDescription>> {
  const keys = [...new Set(tokens.map((t) => t.toLowerCase()).filter((t) => /^0x[0-9a-f]{40}$/.test(t)))];
  if (keys.length === 0) return {};
  const db = requireSupabase();
  const { data, error } = await db
    .from("token_descriptions")
    .select("token_address, chain_id, creator_address, description")
    .eq("chain_id", chainId)
    .in("token_address", keys);
  if (error) throw new Error(error.message);
  const out: Record<string, TokenDescription> = {};
  for (const row of data ?? []) {
    out[row.token_address] = {
      token: row.token_address,
      chainId: row.chain_id ?? chainId,
      creator: row.creator_address,
      description: row.description ?? "",
    };
  }
  return out;
}

/**
 * Upsert a description. The caller MUST have already verified the signature
 * recovers to `creator` AND that `creator` is the token's on-chain creator
 * ON THE GIVEN CHAIN.
 */
export async function saveTokenDescription(input: {
  token: string;
  chainId?: number;
  creator: string;
  description: string;
}): Promise<{ ok: true; value: TokenDescription } | { ok: false; status: number; error: string }> {
  const token = input.token.toLowerCase();
  const chainId = input.chainId ?? DEFAULT_FEED_CHAIN_ID;
  const creator = input.creator.toLowerCase();
  const description = (input.description || "").trim();
  if (description.length > DESCRIPTION_MAX) {
    return { ok: false, status: 400, error: `description too long (max ${DESCRIPTION_MAX})` };
  }
  const db = requireSupabase();
  const { error } = await db.from("token_descriptions").upsert(
    {
      token_address: token,
      chain_id: chainId,
      creator_address: creator,
      description,
      updated_at: new Date().toISOString(),
    },
    // Must match the composite primary key, or the upsert would target the old
    // single-column key and fail (or overwrite the wrong chain's row).
    { onConflict: "chain_id,token_address" },
  );
  if (error) return { ok: false, status: 500, error: error.message };
  return { ok: true, value: { token, chainId, creator, description } };
}
