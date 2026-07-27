"use client";

// Client hooks for operator token narratives.
//
// useNarratives() is a PUBLIC read of the whole token->narrative map in one
// request (the Trending cards call it once and look up each token locally, so
// there is no per-card network fan-out). useNarrativeAdmin() signs a governance
// action on the shared signAction rail and POSTs it; only the treasury wallet's
// signature is accepted server-side (the /admin page also gates the UI).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useSignMessage } from "wagmi";
import { signAction } from "@/lib/feedback/sign";

/** Shared query key so the display read and the admin mutation stay in sync:
 *  the mutation writes the fresh map straight into THIS cache entry. */
export const NARRATIVES_KEY = ["admin-narratives"] as const;

type NarrativeMap = Record<string, string>;

/** The whole operator narrative map (token -> narrative, lowercased keys). Cached
 *  ~60s. Degrades to an empty map; never throws, so the cards always render. */
export function useNarratives() {
  const query = useQuery({
    queryKey: NARRATIVES_KEY,
    staleTime: 60_000,
    queryFn: async (): Promise<NarrativeMap> => {
      const res = await fetch("/api/admin/narrative");
      if (!res.ok) return {};
      const json = (await res.json()) as { narratives?: NarrativeMap };
      return json.narratives ?? {};
    },
  });
  return { narratives: query.data ?? {}, isLoading: query.isLoading };
}

/**
 * Admin mutations for the /admin page: save (set) or delete a token's narrative.
 * Each signs a "set-narrative" / "delete-narrative" action whose subject is the
 * token address, POSTs it, and writes the returned fresh map into the shared
 * cache so the Trending cards update without a refetch.
 */
export function useNarrativeAdmin() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const qc = useQueryClient();

  const run = async (
    action: "set-narrative" | "delete-narrative",
    token: string,
    narrative: string,
  ): Promise<NarrativeMap> => {
    if (!address) throw new Error("Connect the admin wallet");
    const tok = token.trim().toLowerCase();
    if (!/^0x[0-9a-fA-F]{40}$/.test(tok)) throw new Error("Enter a valid 0x token address");

    const { nonce, issuedAt, signature } = await signAction(
      address,
      action,
      tok, // subject = token address
      (message) => signMessageAsync({ message }),
    );

    const res = await fetch("/api/admin/narrative", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ admin: address, token: tok, narrative, action, nonce, issuedAt, signature }),
    });
    const json = (await res.json().catch(() => ({}))) as { narratives?: NarrativeMap; error?: string };
    if (!res.ok) throw new Error(json.error ?? "Could not save narrative");
    return json.narratives ?? {};
  };

  const save = useMutation({
    mutationFn: ({ token, narrative }: { token: string; narrative: string }) =>
      run("set-narrative", token, narrative),
    onSuccess: (map) => qc.setQueryData(NARRATIVES_KEY, map),
  });

  const remove = useMutation({
    mutationFn: ({ token }: { token: string }) => run("delete-narrative", token, ""),
    onSuccess: (map) => qc.setQueryData(NARRATIVES_KEY, map),
  });

  return { save, remove };
}
