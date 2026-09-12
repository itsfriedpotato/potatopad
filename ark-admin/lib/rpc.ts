import {createPublicClient, http, type PublicClient} from "viem";

import {arcRpcs, CHAIN_ID, rpcLabel} from "./config";

/// Reading Arc, and reporting honestly when it cannot be read.
///
/// 🔴 THIS REPORTS EVERY ENDPOINT, NOT THE LAST ONE, AND THAT IS THE WHOLE
/// POINT OF THE FILE. The site's own fallback throws the LAST error when all
/// endpoints fail, which produced this in production on 2026-09-12:
///
///     arc rpc: every endpoint failed, last: https://rpc.arc-scan.org answered 503
///
/// True, and useless. It names the third-choice public node while saying nothing
/// about the primary, which was the one actually broken - an Infura project over
/// quota. An hour went into rediscovering that by hand. A monitor that repeats
/// the same summary would cost the same hour next time, so this keeps each
/// endpoint's own answer and the checks render all of them.

const arcChain = {
  id: CHAIN_ID,
  name: "Arc",
  nativeCurrency: {name: "USDC", symbol: "USDC", decimals: 18},
  rpcUrls: {default: {http: []}},
} as const;

export function clientFor(url: string): PublicClient {
  return createPublicClient({
    chain: {...arcChain, rpcUrls: {default: {http: [url]}}},
    /// One attempt. Retries belong to the caller, which knows whether a failure
    /// is worth another round trip; a transport that silently retries three
    /// times turns a 5 second check into a 15 second one and hides the flap.
    /// 🔴 BATCHING OFF, EXPLICITLY. Infura REFUSES JSON-RPC batches on Arc and
    /// answers "JSON is not a valid request object", which surfaces as a
    /// malformed-request error rather than as anything about batching. The panel
    /// hit it on its first live run. arc-scan accepts batches, so a transport
    /// tested only against arc-scan ships broken against the endpoint that
    /// actually carries production.
    transport: http(url, {retryCount: 0, timeout: 12_000, batch: false}),
    /// Multicall off for the same reason: it is a batch wearing a different name
    /// and it would fail on the primary endpoint only.
    batch: {multicall: false},
  }) as PublicClient;
}

export type Failure = {label: string; why: string};

export type Read<T> =
  | {ok: true; value: T; via: string}
  | {ok: false; failures: Failure[]};

function why(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  /// viem stacks the useful line first and then pastes the request body, the
  /// URL and a version banner. The first line is the answer; the rest is noise
  /// that would push three endpoints' worth of detail off any screen. The URL is
  /// dropped deliberately as well as for brevity: the primary carries an API key
  /// in its path and this string reaches a browser.
  return m.split("\n")[0].slice(0, 160);
}

/// Try each endpoint in order until one answers. Unlike the site's version this
/// never throws: a caller that cannot read must be able to say "unread" rather
/// than crash a whole snapshot because one check had a bad minute.
export async function read<T>(fn: (c: PublicClient) => Promise<T>): Promise<Read<T>> {
  const urls = arcRpcs();
  if (urls.length === 0) {
    return {ok: false, failures: [{label: "config", why: "no Arc RPC configured on this deployment"}]};
  }
  const failures: Failure[] = [];
  for (const url of urls) {
    try {
      return {ok: true, value: await fn(clientFor(url)), via: rpcLabel(url)};
    } catch (e) {
      failures.push({label: rpcLabel(url), why: why(e)});
    }
  }
  return {ok: false, failures};
}

/// Ask every endpoint the same question, and keep all the answers.
///
/// 🔴 THE PROBE MUST BE AN `eth_call`, NOT `eth_blockNumber`. That distinction
/// is the entire lesson of the outage. A quota-exhausted Infura project keeps
/// answering cheap methods and refuses calls, so a block-number probe returns a
/// fresh block from an endpoint that cannot serve a single thing the pad needs.
/// It was reported healthy on that basis and it was not. Whatever this probe
/// asks, it must be the KIND of request the product depends on.
export async function probeAll(
  fn: (c: PublicClient) => Promise<unknown>
): Promise<{label: string; ok: boolean; why?: string}[]> {
  const urls = arcRpcs();
  return Promise.all(
    urls.map(async (url) => {
      try {
        await fn(clientFor(url));
        return {label: rpcLabel(url), ok: true};
      } catch (e) {
        return {label: rpcLabel(url), ok: false, why: why(e)};
      }
    })
  );
}

/// 🔴 A REVERT MEANS THE ENDPOINT WORKED. This distinction cost a false alarm in
/// the operator's dev group: the launch-path probe asked the Portal the WRONG
/// overload of `hookInitCodeHash`, the contract reverted exactly as it should,
/// and the panel reported "NOBODY CAN LAUNCH A TOKEN" while 25 tokens launched.
///
/// A revert is the chain answering. It proves the node accepted an eth_call,
/// executed it and returned a result, which is the whole of what an
/// infrastructure check is trying to establish. Only a transport or quota
/// failure means the chain cannot be reached. Conflating the two lets any bad
/// argument anywhere in a probe masquerade as an outage.
export function isRevert(why: string): boolean {
  const m = why.toLowerCase();
  return m.includes("revert") || m.includes("execution reverted");
}

/// The failures, as one sentence for a card.
export function summarise(failures: readonly Failure[]): string {
  if (failures.length === 0) return "no endpoint was tried";
  return failures.map((f) => `${f.label}: ${f.why}`).join("  |  ");
}
