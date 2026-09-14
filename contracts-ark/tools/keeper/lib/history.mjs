/** Canonically anchored scan progress only: never cached prices or owed balances. */
import { birthBlock, scanHolderCandidates } from "./holders.mjs";
import { TOPIC } from "./abi.mjs";
export const HOLDER_CHUNK_BLOCKS = 40_000n;
export const historyKey = (key) =>
  /^(holders|collectHistory):0x[0-9a-f]{40}$/.test(key);

export async function holderHistory(
  rpc,
  token,
  head,
  state,
  {
    bounded = false,
    checkpoint,
    birth = birthBlock,
    scan = scanHolderCandidates,
  } = {},
) {
  const key = `holders:${token.toLowerCase()}`;
  const cached = state[key];
  if (
    cached &&
    (BigInt(cached.scannedTo) > head || BigInt(cached.scannedTo) < 0n)
  )
    throw Error("Holder history cursor outside snapshot");
  let from = cached
    ? BigInt(cached.scannedTo) + 1n
    : await birth(rpc, token, head);
  if (from === null)
    return {
      ok: false,
      why: "Token birth unavailable; holder history cannot be scanned safely",
    };
  const end =
    bounded && from + HOLDER_CHUNK_BLOCKS - 1n < head
      ? from + HOLDER_CHUNK_BLOCKS - 1n
      : head;
  const result =
    from <= end ? await scan(rpc, token, from, end) : { candidates: [] };
  const next = {
    scannedTo: String(end),
    candidates: [
      ...new Set([...(cached?.candidates ?? []), ...result.candidates]),
    ],
  };
  // Persist before exposing progress. A failed read/write leaves the old cursor.
  if (checkpoint) await checkpoint({ key, value: next });
  state[key] = next;
  if (end < head)
    return {
      ok: false,
      why: `Holder history catch-up incomplete: scanned through ${end} of ${head}; no holder payment planned`,
      scannedTo: String(end),
    };
  return { ok: true, candidates: next.candidates };
}

export async function collectionHistory(
  rpc,
  locker,
  head,
  state,
  { checkpoint, lookbackBlocks = 100_000n, useCache = true } = {},
) {
  const key = `collectHistory:${locker.toLowerCase()}`,
    legacyKey = `lastCollect:${locker.toLowerCase()}`;
  const cache = useCache ? state[key] : null;
  let last =
    cache?.last != null
      ? BigInt(cache.last)
      : state[legacyKey]
        ? BigInt(state[legacyKey])
        : null;
  if (last !== null && (last < 0n || last > head))
    throw Error("Collection history outside snapshot");
  let from =
    last !== null && last > head - lookbackBlocks
      ? last
      : head - lookbackBlocks;
  if (from < 0n) from = 0n;
  const usable =
    cache &&
    BigInt(cache.from) <= from &&
    BigInt(cache.scannedTo) <= head &&
    BigInt(cache.scannedTo) >= from - 1n;
  const readFrom = usable ? BigInt(cache.scannedTo) + 1n : from;
  const fresh =
    readFrom <= head
      ? await rpc.getLogsPaged(
          { address: locker, topics: [TOPIC.feesCollected] },
          readFrom,
          head,
        )
      : [];
  const logs = [...(usable ? cache.logs : []), ...fresh].filter(
    (l) => BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= head,
  );
  if (logs.length) last = BigInt(logs[logs.length - 1].blockNumber);
  const next = {
    from: String(from),
    scannedTo: String(head),
    last: last === null ? null : String(last),
    logs,
  };
  if (checkpoint && useCache) await checkpoint({ key, value: next });
  if (useCache) state[key] = next;
  if (last !== null) state[legacyKey] = String(last);
  return { block: last, known: last !== null, searchedFrom: from, logs };
}

export async function restoreHistory(rpc, rows, at) {
  const out = {},
    anchors = new Map();
  for (const row of rows) {
    const { key, value } = row.state ?? {};
    if (!historyKey(key ?? "") || !value)
      throw Error("Invalid history checkpoint");
    const block = BigInt(row.block_number);
    // A rewind must never reuse history from the future.
    if (block > at) continue;
    const tag = "0x" + block.toString(16);
    if (!anchors.has(tag))
      anchors.set(tag, await rpc.send("eth_getBlockByNumber", [tag, false]));
    const b = anchors.get(tag);
    if (!b?.hash) throw Error("History checkpoint anchor unavailable");
    if (b.hash.toLowerCase() !== row.block_hash.toLowerCase()) continue;
    if (BigInt(value.scannedTo) > block || BigInt(value.scannedTo) < 0n)
      throw Error("Invalid history scan bound");
    out[key] = structuredClone(value);
  }
  return out;
}
