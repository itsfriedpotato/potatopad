import { createPublicClient, http, type PublicClient } from "viem";

/** Read-only client from ARC_RPC_URL, or null with a clear message. Never prints the URL. */
export function clientOrSkip(script: string): PublicClient | null {
  const url = process.env.ARC_RPC_URL;
  if (!url) {
    console.log(`${script}: SKIPPED. ARC_RPC_URL is not set, so nothing was measured. This is not a result.`);
    return null;
  }
  return createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
}

/** viem errors embed the request URL, and provider URLs carry API keys. Nothing else may print an RPC error. */
export function safeMessage(error: unknown): string {
  const shortMessage = (error as { shortMessage?: unknown })?.shortMessage;
  const message = typeof shortMessage === "string" ? shortMessage : error instanceof Error ? error.message : String(error);
  const url = process.env.ARC_RPC_URL;
  const scrubbed = url ? message.split(url).join("<ARC_RPC_URL>") : message;
  return scrubbed.replace(/https?:\/\/\S+/g, "<url>").replace(/wss?:\/\/\S+/g, "<url>");
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 4, baseDelayMs = 300): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
  throw last;
}

/** Fetches [from, to] in chunks, halving a chunk that keeps failing. A single block that fails aborts: no gaps. */
export async function chunked<T>(from: bigint, to: bigint, size: bigint, fetch: (a: bigint, b: bigint) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  let cursor = from;
  let step = size;
  while (cursor <= to) {
    const end = cursor + step - 1n < to ? cursor + step - 1n : to;
    try {
      out.push(...(await withRetry(() => fetch(cursor, end), 3, 200)));
      cursor = end + 1n;
    } catch (error) {
      if (step === 1n) throw error;
      step = step / 2n > 0n ? step / 2n : 1n;
    }
  }
  return out;
}

export function fail(error: unknown): never {
  console.error(`ERROR: ${safeMessage(error)}`);
  process.exit(1);
}
