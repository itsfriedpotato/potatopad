import {createPublicClient, http, parseAbiItem, formatUnits, getAddress} from "viem";

const pc = createPublicClient({transport: http(process.env.ARC_RPC_URL || "https://rpc.arc-scan.org")});
const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c" as const;
const USDC6 = "0x3600000000000000000000000000000000000000" as const;
const NATIVE = "0xfffffffffffffffffffffffffffffffffffffffe" as const; // EIP-7708
const V3F = "0xf0db7b58379503491d857dB50AC9ece64c653918" as const;
const W = [
  "0x5af8111abbbe71638d191707ab309887d46b4688",
  "0xdcdf61bfdb6713e9b7d68bf45a34661baf93bb90",
] as `0x${string}`[];
const WSET = new Set(W.map((x) => x.toLowerCase()));
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const START = 18_800_000n;
const PAGE = 9_500n;

const pool = await pc.readContract({
  address: V3F,
  abi: [parseAbiItem("function getPool(address,address,uint24) view returns (address)")],
  functionName: "getPool",
  args: [ARGUS, USDC6, 10000],
}).catch(() => null);
console.log(`ARGUS/USDC 1% pool: ${pool}`);

const head = await pc.getBlockNumber();
const pages: Array<[bigint, bigint]> = [];
for (let lo = START; lo <= head; lo += PAGE) pages.push([lo, lo + PAGE - 1n > head ? head : lo + PAGE - 1n]);
console.log(`${pages.length} pages of ${PAGE} blocks, ${START}..${head}`);

type Job = {address: `0x${string}`; key: "from" | "to"; label: string};
const jobs: Job[] = [
  {address: ARGUS, key: "to", label: "ARGUS-IN"},
  {address: ARGUS, key: "from", label: "ARGUS-OUT"},
  {address: NATIVE, key: "to", label: "USDCnat-IN"},
  {address: USDC6, key: "to", label: "USDC20-IN"},
];

const found: any[] = [];
let done = 0;
const tasks: Array<() => Promise<void>> = [];
for (const j of jobs)
  for (const [lo, hi] of pages)
    tasks.push(async () => {
      for (let a = 0; a < 3; a++) {
        try {
          const logs = await pc.getLogs({
            address: j.address,
            event: TRANSFER,
            args: j.key === "to" ? {to: W} : {from: W},
            fromBlock: lo,
            toBlock: hi,
          });
          for (const l of logs) {
            found.push({...l, label: j.label});
            const x = l.args as any;
            console.log(`HIT ${j.label.padEnd(11)} blk ${l.blockNumber}  ${x.from} -> ${x.to}  ${formatUnits(x.value, 18)}  ${l.transactionHash}`);
          }
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      console.log(`FAIL ${j.label} ${lo}`);
    });

const CONC = 8;
let idx = 0;
await Promise.all(
  Array.from({length: CONC}, async () => {
    while (idx < tasks.length) {
      const i = idx++;
      await tasks[i]();
      if (++done % 80 === 0) console.log(`... ${done}/${tasks.length} pages`);
    }
  })
);

console.log(`\n=== ${found.length} matching transfers ===`);
found.sort((a, b) => Number(a.blockNumber - b.blockNumber));
const others = new Set<string>();
for (const f of found) {
  const x = f.args as any;
  const other = WSET.has(x.to.toLowerCase()) ? x.from : x.to;
  others.add(other.toLowerCase());
}
const ts = new Map<bigint, number>();
for (const b of new Set(found.map((f) => f.blockNumber))) {
  const blk = await pc.getBlock({blockNumber: b}).catch(() => null);
  if (blk) ts.set(b, Number(blk.timestamp));
}
console.log("\nwhen                 block      what         wallet      counterparty                                amount");
for (const f of found) {
  const x = f.args as any;
  const mine = WSET.has(x.to.toLowerCase()) ? x.to : x.from;
  const other = WSET.has(x.to.toLowerCase()) ? x.from : x.to;
  const t = ts.get(f.blockNumber);
  const when = t ? new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19) : "?";
  const tag = pool && other.toLowerCase() === (pool as string).toLowerCase() ? " [POOL]" : "";
  console.log(
    `${when}  ${f.blockNumber}  ${f.label.padEnd(11)}  ${mine.slice(0, 10)}  ${other}${tag}  ${Number(formatUnits(x.value, 18)).toLocaleString(undefined, {maximumFractionDigits: 4})}`
  );
}
console.log("\n=== counterparties ===");
for (const c of others) {
  const code = await pc.getCode({address: c as `0x${string}`}).catch(() => undefined);
  const isPool = pool && c === (pool as string).toLowerCase();
  console.log(`${getAddress(c)}  ${code && code !== "0x" ? "CONTRACT" : "EOA"}${isPool ? "  <- the ARGUS/USDC pool" : ""}`);
}
