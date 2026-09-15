export type FeeOverview = {
  capacity: {
    token: string;
    quoteAsset: string;
    state: string;
    remainingQuoteRaw?: string;
    remainingToken18?: string;
    quoteDeltaRaw?: string;
    tokenDelta18?: string;
    seconds?: number;
    note?: string;
  }[];
  capacityTruncated: boolean;
  observedAt: string;
  hasMore: boolean;
  evaluationsTruncated: boolean;
  workers: {
    id: string;
    role: string;
    build_id: string;
    state: string;
    stale: boolean;
    heartbeat_at: string;
    detail: Record<string, unknown>;
  }[];
  jobs: {
    id: string;
    token: string;
    splitter: string;
    action: string;
    state: string;
    reason: string;
    age_seconds: string;
    route_key: string | null;
    retry_count: number;
    tx_hash: string | null;
    nonce: string | null;
    transaction_state: string | null;
    outcome: unknown;
  }[];
  evaluations: {
    token: string;
    decision: string;
    reason: string;
    observed_at: string;
    block_number: string;
    observations: unknown;
  }[];
  cursors: { name: string; block_number: string; updated_at: string }[];
  throughput: {
    confirmed: string;
    reverted: string;
    unresolved: string;
    no_progress: string;
  };
  launches: { total: string; stale: string };
  throughputNote: string;
};
export async function feeService(path: string) {
  const url = process.env.FEE_SERVICE_URL,
    secret = process.env.FEE_SERVICE_SECRET;
  if (!url || !secret) throw new Error("Fee service unavailable");
  const response = await fetch(new URL(path, url), {
    headers: { authorization: `Bearer ${secret}` },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Fee service request failed");
  return response.json();
}
export function reportQuery(params: URLSearchParams): URLSearchParams | null {
  const token = params.get("token") ?? "",
    from = params.get("from") ?? "",
    to = params.get("to") ?? "";
  if (
    !/^0x[0-9a-fA-F]{40}$/.test(token) ||
    !from.endsWith("Z") ||
    !to.endsWith("Z")
  )
    return null;
  const start = Date.parse(from),
    end = Date.parse(to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start ||
    end - start > 90 * 86400000
  )
    return null;
  return new URLSearchParams({
    token,
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
  });
}

export function controlMessage(result: string | undefined): string | null {
  if (result === "recorded")
    return "Control recorded. Check the refreshed state below.";
  if (result === "unconfirmed")
    return "Control was not confirmed. Inspect the state before retrying; a request may have reached the service.";
  return null;
}
