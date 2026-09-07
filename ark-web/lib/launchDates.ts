import {ARGUS_PORTALS} from "@/lib/arc";
import {rpcUrl} from "@/lib/rpc";

/// When each Argus launch was created, for the age on a board card.
///
/// WHY THIS IS A LOG SCAN AND NOT A CONTRACT READ. `ArgusPortal.Launch` stores
/// the creator, the ticks, the pool, the clones and the position id, and no
/// timestamp or block at all - see that struct. So the only on-chain record of
/// WHEN a launch happened is the `TokenCreated` event's own block.
///
/// THE THREE OPTIONS, AND WHY THIS ONE. Binary-searching `eth_getCode` for each
/// token costs about 24 calls PER TOKEN and grows with the board. Reading the
/// pool's creation has the same shape. A log scan costs the same whatever the
/// token count, because one page covers every launch in it.
///
/// INCREMENTAL, which is the part that makes it affordable. A creation block
/// cannot change, so the map below is filled once and kept for the life of the
/// process, and later calls scan only from the last block already covered. The
/// first cold render pays for the pad's whole history - about 61 pages at the
/// time of writing, growing ~19 a day - and every render after it pays for the
/// blocks since, which is one or two.
///
/// FAILURE IS SILENT AND PARTIAL ON PURPOSE. A card with no age is a card with
/// no age; the board is not worth failing over a decoration. Anything this scan
/// could not establish is simply absent from the map, and the caller renders
/// nothing rather than a guess.
const PAD_GENESIS_BLOCK = 18_819_901n;
const PAGE_BLOCKS = 9_000n;
const CONCURRENCY = 3;
/// VERIFIED AGAINST THE CHAIN, NOT DERIVED FROM THE SOURCE, and the two
/// disagree. keccak256 of the signature as written in
/// contracts-ark/src/ArgusPortal.sol -
/// TokenCreated(address,address,string,string,address,string,string,string) -
/// is 0x3db8d3d2..., and a getLogs for that topic against the deployed Portal
/// over the block ARGUS was created in returns NOTHING. This value returns the
/// launch. So the deployed Portal's event is not shaped the way the source in
/// this repo says it is, and the chain is the authority.
///
/// The log was decoded to be sure rather than trusting the count: block
/// 18,819,901, topics[1] the ARGUS token, topics[2] its creator, and the data
/// carrying "Argus", "ARGUS" and the pool. That block is also exactly what a
/// binary search on eth_getCode for the token returns, from two directions.
///
/// 🔴 TWO TOPICS, BECAUSE THE EVENT CHANGED SHAPE WITH THE LINE. The
/// hooked Portal's `TokenCreated` carries a `bytes32 poolId` where the older
/// one carries an `address pool` - v4 has no pool contract to name - and it
/// gained a `description`. Different parameter types are a different signature
/// and therefore a different topic0, so a filter holding only the old one
/// matches none of the new line's launches.
///
/// The symptom was not an error. `eth_getLogs` returned fewer rows, every
/// hooked token came back undated, and the card simply omitted its age line -
/// which made it SHORTER than its neighbours. A row of cards that would not
/// line up was the only thing on screen saying anything was wrong.
///
/// Both are computed from the compiled ABIs rather than transcribed:
///   ArgusPortal          TokenCreated(address,address,string,string,address,string,string,string,string)
///   ArgusV4HookedPortal  TokenCreated(address,address,string,string,bytes32,string,string,string,string)
const TOKEN_CREATED_TOPICS = [
  "0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255",
  "0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a",
];
/// Arc mines about one block every 0.506s. Only used when a log arrives without
/// its own timestamp, which neither known Arc endpoint does.
const BLOCK_SECONDS = 0.506;
/// Enough for roughly 100 days of Arc. Past it the scan gives up rather than
/// walking a partial history and reporting some launches as undated while
/// others are dated - a board where only the recent half has ages looks broken
/// in a way that a board with no ages does not.
const MAX_PAGES = 2_000;

type Created = {block: number; tsSec: number | null};

const known = new Map<string, Created>();
let coveredTo: bigint | null = null;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const text = await res.text();
  if (!res.ok || text.trimStart().startsWith("<")) throw new Error(`${method}: HTTP ${res.status}`);
  const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
  if (j.error) throw new Error(j.error.message ?? "rpc error");
  if (j.result === undefined) throw new Error("no result");
  return j.result;
}

/// Creation block and timestamp per token address, lowercased.
///
/// Returns whatever it knows. A token missing from the map either has not been
/// scanned yet or its page failed, and those are the same thing to a caller that
/// renders nothing either way.
export async function readLaunchDates(): Promise<Map<string, Created>> {
  let head: bigint;
  try {
    head = BigInt(await rpc<string>("eth_blockNumber", []));
  } catch {
    return known;
  }

  // Only the blocks nobody has looked at yet. On a warm process this is a
  // couple of pages; on a cold one it is the pad's whole history.
  const from = coveredTo === null ? PAD_GENESIS_BLOCK : coveredTo + 1n;
  if (from > head) return known;

  const lowPage = from / PAGE_BLOCKS;
  const topPage = head / PAGE_BLOCKS;
  if (topPage - lowPage + 1n > BigInt(MAX_PAGES)) return known;

  const pages: bigint[] = [];
  for (let p = lowPage; p <= topPage; p++) pages.push(p);

  let next = 0;
  let failed = false;
  const portals = ARGUS_PORTALS.map((a) => a.toLowerCase());

  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= pages.length || failed) return;
      const lo = pages[i] * PAGE_BLOCKS;
      const hi = lo + PAGE_BLOCKS - 1n;
      try {
        const logs = await rpc<
          {address: string; topics: string[]; blockNumber: string; blockTimestamp?: string}[]
        >("eth_getLogs", [
          {
            fromBlock: "0x" + lo.toString(16),
            toBlock: "0x" + (hi > head ? head : hi).toString(16),
            address: portals,
            topics: [TOKEN_CREATED_TOPICS],
          },
        ]);
        for (const lg of logs) {
          // topics[1] is the indexed token, left-padded to 32 bytes.
          const token = ("0x" + lg.topics[1].slice(26)).toLowerCase();
          const block = Number(BigInt(lg.blockNumber));
          const tsSec = lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null;
          // FIRST WINS. A token cannot be created twice, but two Portals could
          // in principle both report one, and the earlier is the creation.
          const held = known.get(token);
          if (!held || block < held.block) known.set(token, {block, tsSec});
        }
      } catch {
        failed = true;
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(CONCURRENCY, pages.length)}, () => worker()));

  // ONLY ON A CLEAN PASS. Advancing the watermark after a failed page would
  // mark blocks as covered that were never read, and the launch in them would
  // stay undated for the life of the process.
  if (!failed) coveredTo = head;
  return known;
}

/// "3d ago", from a creation record and the time now.
///
/// Coarse on purpose: a launch date is not a live figure and a card that said
/// "3d 4h 12m" would be claiming a precision nobody needs from a grid tile.
export function launchAge(created: Created | undefined, nowSec: number): string | null {
  if (!created) return null;
  const ts = created.tsSec ?? null;
  if (ts === null) return null;
  const secs = Math.max(0, nowSec - ts);
  const d = Math.floor(secs / 86_400);
  if (d >= 1) return `${d}d ago`;
  const h = Math.floor(secs / 3_600);
  if (h >= 1) return `${h}h ago`;
  const m = Math.floor(secs / 60);
  return m >= 1 ? `${m}m ago` : "just now";
}
