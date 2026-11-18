/**
 * Gathers the evidence ruling W6 asks for on every contract holder of a token, at one block, read-only. It reports
 * signals. It decides a class only where a signal is positive: nothing is called "not a pool" because a call failed.
 *
 *   ARC_RPC_URL=... npx tsx src/classify-holders.ts --block N --holders holder-contracts.csv --token 0x.. --out out.csv \
 *       [--logs token.jsonl] [--json evidence.json] [--reviewed holder-review.csv]
 *
 * --logs is g2-scan-logs' dump of the token: it adds how each holder got its tokens. An absence only counts if the same
 * probe answers where it should, so CONTROLS run first through the same code, and the script exits 1 if one fails.
 *
 * Classes: PROVEN POOL OR LOCKER (exclude), PROVEN NOT A POOL OR LOCKER (include), AMBIGUOUS (for M).
 *
 * A selector scan also finds what a contract calls, not only what it answers: a router holds swap(), token0() and unlock()
 * for the pools it calls. So bytecode alone proves little. --reviewed is the by-hand verdict on what the rules leave
 * open, one line per address with its evidence, and it overrides the rule. It may not contradict a live pool answer. The
 * names used in such a review come from a public signature database, and a selector can collide.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatUnits, getAddress, getContractAddress, isAddress, parseAbi, toFunctionSelector, type Address, type Hex, type PublicClient } from "viem";
import { clientOrSkip, fail, waitOutRateLimit, withRetry } from "./lib.js";

const USDC = getAddress("0x3600000000000000000000000000000000000000");
const V3_NPM = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
const EIP1967_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const EIP1967_BEACON = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const GNOSIS_SINGLETON_SLOT = "0x0000000000000000000000000000000000000000000000000000000000000000";

/** Interfaces W6 lists, as the selectors a contract's dispatcher would hold. */
const INTERFACES: Record<string, string[]> = {
  "V3 pool": ["token0()", "token1()", "slot0()", "swap(address,bool,int256,uint160,bytes)"],
  "V2 pair": ["token0()", "token1()", "getReserves()", "sync()"],
  "V4 pool manager": ["unlock(bytes)", "extsload(bytes32)"],
  "V3 router": ["exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))"],
  "V3 router v1": ["exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))"],
  "V2 router": ["swapExactTokensForTokens(uint256,uint256,address[],address,uint256)"],
  "Universal router": ["execute(bytes,bytes[],uint256)"],
  "swap caller (V3 callback)": ["uniswapV3SwapCallback(int256,int256,bytes)"],
  "swap caller (V4 callback)": ["unlockCallback(bytes)"],
  "swap caller (V2 callback)": ["uniswapV2Call(address,uint256,uint256,bytes)"],
  "ERC-4626 vault": ["asset()", "totalAssets()", "convertToAssets(uint256)"],
  staking: ["stake(uint256)", "earned(address)"],
  "NFT receiver": ["onERC721Received(address,address,uint256,bytes)"],
  "position locker": ["positionManager()"],
  "liquidity locker": ["lockLPToken(address,uint256,uint256,address,bool,address)"],
  vesting: ["beneficiary()", "release()"],
  Safe: ["getOwners()", "getThreshold()", "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes,bytes)"],
  "4337 account v0.7": ["validateUserOp((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes),bytes32,uint256)"],
  "4337 account v0.6": ["validateUserOp((address,uint256,bytes,bytes,uint256,uint256,uint256,uint256,uint256,bytes,bytes),bytes32,uint256)"],
  "4337 entryPoint getter": ["entryPoint()"],
  "smart wallet execute": ["execute(address,uint256,bytes)"],
  ownable: ["owner()"],
  "ERC-20": ["totalSupply()", "transfer(address,uint256)", "balanceOf(address)"],
  "ERC-721": ["ownerOf(uint256)", "safeTransferFrom(address,address,uint256)"],
  "merkle distributor": ["merkleRoot()"],
};
const SIGS = Object.fromEntries(Object.entries(INTERFACES).map(([k, sigs]) => [k, sigs.map((s) => toFunctionSelector(s).slice(2))]));

const VIEWS = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function factory() view returns (address)",
  "function getOwners() view returns (address[])",
  "function getThreshold() view returns (uint256)",
  "function owner() view returns (address)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function asset() view returns (address)",
  "function positionManager() view returns (address)",
  "function entryPoint() view returns (address)",
  "function balanceOf(address) view returns (uint256)",
]);

/** PUSH4 immediates, walked opcode by opcode so PUSH data can't be read as code. A dispatcher's selectors are in here. */
function selectorsIn(code: Hex): Set<string> {
  const bytes = Buffer.from(code.slice(2), "hex");
  const out = new Set<string>();
  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op === 0x63) out.add(bytes.subarray(i + 1, i + 5).toString("hex"));
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f;
  }
  return out;
}

interface Evidence {
  address: Address;
  balance: string;
  codeBytes: number;
  codeShape: string;
  implementation: string;
  selectorCount: number;
  bytecodeInterfaces: string[];
  liveAnswers: Record<string, string>;
  creationBlock: string;
  creationTx: string;
  creator: string;
  usdc: string;
  native: string;
  v3Positions: string;
  flow: string;
  class: string;
  reason: string;
}

async function gather(client: PublicClient, address: Address, token: Address, blockNumber: bigint, flows: Map<string, Flow>, balance: bigint): Promise<Evidence> {
  const code: Hex = (await withRetry(() => client.getCode({ address, blockNumber }))) ?? "0x";
  const codeBytes = (code.length - 2) / 2;
  const slot = async (s: Hex) => {
    const v = await withRetry(() => client.getStorageAt({ address, slot: s, blockNumber }));
    return v && BigInt(v) !== 0n ? getAddress(`0x${v.slice(-40)}`) : undefined;
  };
  let codeShape = "contract";
  let implementation: Address | undefined;
  if (codeBytes === 23 && code.startsWith("0xef0100")) {
    codeShape = "EIP-7702 delegated";
    implementation = getAddress(`0x${code.slice(8)}`);
  } else if (/^0x363d3d373d3d3d363d73[0-9a-f]{40}5af43d82803e903d91602b57fd5bf3$/i.test(code)) {
    codeShape = "ERC-1167 minimal proxy";
    implementation = getAddress(`0x${code.slice(22, 62)}`);
  } else {
    const impl = await slot(EIP1967_IMPL);
    if (impl) {
      codeShape = "EIP-1967 proxy";
      implementation = impl;
    } else if (await slot(EIP1967_BEACON)) codeShape = "beacon proxy";
    else if (codeBytes < 200) {
      const singleton = await slot(GNOSIS_SINGLETON_SLOT);
      const inline = /^0x.*73([0-9a-f]{40}).*$/i.exec(code);
      if (singleton && (await withRetry(() => client.getCode({ address: singleton, blockNumber })))) {
        codeShape = "small proxy, slot 0 points at code";
        implementation = singleton;
      } else if (inline) codeShape = `small contract, embeds address 0x${inline[1]}`;
    }
  }
  const implCode: Hex = implementation ? ((await withRetry(() => client.getCode({ address: implementation!, blockNumber }))) ?? "0x") : "0x";
  const selectors = new Set([...selectorsIn(code), ...selectorsIn(implCode)]);
  const bytecodeInterfaces = Object.entries(SIGS)
    .filter(([, needed]) => needed.every((s) => selectors.has(s)))
    .map(([k]) => k);

  const opt = async (functionName: string, args?: readonly unknown[], target: Address = address) => {
    try {
      return await waitOutRateLimit(() => client.readContract({ address: target, abi: VIEWS, functionName: functionName as never, args: args as never, blockNumber }));
    } catch {
      return undefined;
    }
  };
  const liveAnswers: Record<string, string> = {};
  for (const fn of ["token0", "token1", "factory", "getOwners", "getThreshold", "owner", "name", "symbol", "asset", "positionManager", "entryPoint"]) {
    const v: unknown = await opt(fn);
    if (v !== undefined) liveAnswers[fn] = Array.isArray(v) ? `[${v.join(" ")}]` : String(v);
  }
  const usdc = ((await opt("balanceOf", [address], USDC)) as bigint | undefined) ?? 0n;
  const v3Positions = ((await opt("balanceOf", [address], V3_NPM)) as bigint | undefined) ?? 0n;
  const native = await withRetry(() => client.getBalance({ address, blockNumber }));

  // A 7702 wallet is an EOA that set a delegate. Its "creation" is not a deployment, and there are hundreds of them.
  const creation = codeShape === "EIP-7702 delegated" ? { creationBlock: "", creationTx: "", creator: "" } : await findCreation(client, address, blockNumber);
  const f = flows.get(address.toLowerCase());
  return {
    address,
    balance: balance.toString(),
    codeBytes,
    codeShape,
    implementation: implementation ?? "",
    selectorCount: selectors.size,
    bytecodeInterfaces,
    liveAnswers,
    ...creation,
    usdc: formatUnits(usdc, 6),
    native: formatUnits(native, 18),
    v3Positions: v3Positions.toString(),
    flow: f ? describeFlow(f, token) : "",
    class: "",
    reason: "",
  };
}

/** Lowest block with code, then the top-level creation in that block. This endpoint has no traces, so a creation inside a contract call gives candidates, not an answer. */
async function findCreation(client: PublicClient, address: Address, pin: bigint) {
  const hasCode = async (b: bigint) => ((await withRetry(() => client.getCode({ address, blockNumber: b }))) ?? "0x") !== "0x";
  let low = 0n;
  let high = pin;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (await hasCode(mid)) high = mid;
    else low = mid + 1n;
  }
  const block = await withRetry(() => client.getBlock({ blockNumber: low, includeTransactions: true }));
  const candidates: string[] = [];
  for (const tx of block.transactions) {
    // Computed, not read from a receipt: this endpoint doesn't always have receipts for old transactions.
    if (!tx.to && getContractAddress({ from: tx.from, nonce: BigInt(tx.nonce) }) === address) {
      return { creationBlock: low.toString(), creationTx: tx.hash, creator: tx.from };
    }
    if (tx.to) candidates.push(`${tx.hash} (from ${tx.from} to ${tx.to})`);
  }
  return { creationBlock: low.toString(), creationTx: `internal; candidates ${candidates.join(" ; ") || "none"}`, creator: "not determinable without traces" };
}

interface Flow {
  in: number;
  out: number;
  firstInTx: string;
  firstInFrom: string;
  lastBlock: bigint;
  counterparties: Map<string, number>;
}

/** Per-holder Transfer history, from a raw log dump of the token. */
function readFlows(path: string | undefined): Map<string, Flow> {
  const flows = new Map<string, Flow>();
  if (!path) return flows;
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const flow = (a: string) => {
    let f = flows.get(a);
    if (!f) flows.set(a, (f = { in: 0, out: 0, firstInTx: "", firstInFrom: "", lastBlock: 0n, counterparties: new Map() }));
    return f;
  };
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    const log = JSON.parse(line) as { topics: string[]; transactionHash: string; blockNumber: string };
    if (log.topics[0] !== TRANSFER) continue;
    const from = `0x${log.topics[1].slice(-40)}`;
    const to = `0x${log.topics[2].slice(-40)}`;
    const block = BigInt(log.blockNumber);
    const t = flow(to);
    t.in++;
    if (!t.firstInTx) {
      t.firstInTx = log.transactionHash;
      t.firstInFrom = from;
    }
    t.lastBlock = block > t.lastBlock ? block : t.lastBlock;
    t.counterparties.set(from, (t.counterparties.get(from) ?? 0) + 1);
    const s = flow(from);
    s.out++;
    s.lastBlock = block > s.lastBlock ? block : s.lastBlock;
    s.counterparties.set(to, (s.counterparties.get(to) ?? 0) + 1);
  }
  return flows;
}

function describeFlow(f: Flow, _token: Address): string {
  const top = [...f.counterparties.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a, n]) => `${a}x${n}`);
  return `in ${f.in}, out ${f.out}, first from ${f.firstInFrom} in ${f.firstInTx}, last block ${f.lastBlock}, top ${top.join(" ")}`;
}


/** Decides only on a positive signal. Everything else stays AMBIGUOUS for a person to read. */
function classify(e: Pick<Evidence, "codeShape" | "bytecodeInterfaces" | "liveAnswers" | "v3Positions">): { class: string; reason: string } {
  const has = (k: string) => e.bytecodeInterfaces.includes(k);
  const live = e.liveAnswers;
  if ((live.token0 && live.token1) || has("V3 pool") || has("V2 pair")) return { class: "PROVEN POOL OR LOCKER", reason: `pool interface: token0 ${live.token0 ?? "?"} token1 ${live.token1 ?? "?"}` };
  // The getter alone proves nothing: SwapRouter02 and Tolly's launcher answer it too. A locker also holds a position.
  if ((live.positionManager || has("position locker")) && BigInt(e.v3Positions) > 0n) return { class: "PROVEN POOL OR LOCKER", reason: `position manager getter ${live.positionManager ?? ""} and ${e.v3Positions} LP NFTs held` };
  // Before the LP check: a 7702 wallet is someone's EOA, and an EOA may hold LP NFTs. It can sign deposit itself.
  if (e.codeShape === "EIP-7702 delegated") return { class: "PROVEN NOT A POOL OR LOCKER", reason: `EIP-7702 delegated wallet${BigInt(e.v3Positions) > 0n ? `, holding ${e.v3Positions} LP NFTs` : ""}` };
  if (BigInt(e.v3Positions) > 0n) return { class: "AMBIGUOUS", reason: `holds ${e.v3Positions} V3 LP NFTs: read by hand` };
  if (live.getOwners || has("Safe")) return { class: "PROVEN NOT A POOL OR LOCKER", reason: `Safe, ${live.getOwners ?? "owners by bytecode"}` };
  if (has("4337 account v0.7") || has("4337 account v0.6")) return { class: "PROVEN NOT A POOL OR LOCKER", reason: "4337 smart account: validateUserOp in bytecode" };
  return { class: "AMBIGUOUS", reason: "no positive signal from this tool" };
}

export interface ReviewRow {
  class: string;
  reason: string;
}

/** The by-hand review file: a header, then address,class,identity,"evidence" per line. */
export function parseReview(text: string): Map<Address, ReviewRow> {
  const reviewed = new Map<Address, ReviewRow>();
  for (const line of text.trim().split("\n").slice(1)) {
    const m = /^(0x[0-9a-fA-F]{40}),([^,]+),([^,]+),"(.*)"$/.exec(line);
    if (!m) throw new Error(`malformed review line: ${line}`);
    if (!isAddress(m[1], { strict: true })) throw new Error(`the review's address ${m[1]} has a wrong checksum: write it as ${getAddress(m[1].toLowerCase())} or all lower case`);
    const address = getAddress(m[1]);
    if (reviewed.has(address)) throw new Error(`the review names ${address} twice`);
    reviewed.set(address, { class: m[2], reason: `${m[3]}: ${m[4]}` });
  }
  return reviewed;
}

/**
 * Puts the review's verdict on each holder, over the rule's. Never throws (M1.10, R9-07): --holders lists included holders only, so a
 * review row for an excluded pool, or for an address that holds nothing at this block, can't be among them. Those come back in
 * `notHolders` for the caller to report. A review that contradicts a live pool answer keeps the live answer in the output and comes
 * back in `contradictions`: the caller writes everything first, then exits 1.
 */
export function applyReview(evidence: Array<Pick<Evidence, "address" | "class" | "reason">>, reviewed: ReadonlyMap<Address, ReviewRow>): { notHolders: Address[]; contradictions: Array<{ address: Address; rule: string; review: string }> } {
  const left = new Map(reviewed);
  const contradictions: Array<{ address: Address; rule: string; review: string }> = [];
  for (const e of evidence) {
    const review = left.get(e.address);
    left.delete(e.address);
    if (!review) continue;
    if (e.class === "PROVEN POOL OR LOCKER" && review.class !== e.class) {
      contradictions.push({ address: e.address, rule: e.reason, review: `${review.class}: ${review.reason}` });
      e.reason = `REVIEW CONTRADICTED: the review says ${review.class} (${review.reason}), and a live answer says ${e.reason}`;
      continue;
    }
    e.class = review.class;
    e.reason = review.reason;
  }
  return { notHolders: [...left.keys()], contradictions };
}

const csv = (v: string) => `"${v.replaceAll('"', "'")}"`;

async function main() {
  const client = clientOrSkip("classify-holders");
  const { values } = parseArgs({
    options: { block: { type: "string" }, holders: { type: "string" }, token: { type: "string" }, out: { type: "string" }, logs: { type: "string" }, json: { type: "string" }, reviewed: { type: "string" } },
  });
  if (!values.block || !values.holders || !values.token || !values.out) throw new Error("--block, --holders, --token and --out are required");
  const blockNumber = BigInt(values.block);
  const token = getAddress(values.token);
  const flows = readFlows(values.logs);
  const rows = readFileSync(values.holders, "utf8").trim().split("\n").slice(1).map((l) => l.split(","));

  // Controls. If the probes don't answer here, a silence below means nothing.
  const controls: Array<[string, Address, (e: Evidence) => boolean]> = [
    ["KAIRO v3 pool must read as a pool", getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), (e) => classify(e).class === "PROVEN POOL OR LOCKER" && e.bytecodeInterfaces.includes("V3 pool")],
    ["second KAIRO pool must read as a pool", getAddress("0xCdC0a6E36e775d5070A381e5eAf7C712B81255E7"), (e) => classify(e).class === "PROVEN POOL OR LOCKER"],
    ["the Tolly locker must read as a locker", getAddress("0xE20E4297759597Da75c8998EE76Ec900600aD920"), (e) => classify(e).class === "PROVEN POOL OR LOCKER"],
    ["SwapRouter02 must show the V3 router interface", getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77"), (e) => e.bytecodeInterfaces.includes("V3 router")],
  ];
  for (const [name, address, ok] of controls) {
    const e = await gather(client, address, token, blockNumber, flows, 0n);
    console.log(`control: ${name}: ${ok(e) ? "ok" : "FAILED"} (${e.codeBytes} bytes; ${e.bytecodeInterfaces.join(", ")})`);
    if (!ok(e)) throw new Error(`control failed: ${name}. A silent probe below would mean nothing`);
  }

  const reviewed = values.reviewed ? parseReview(readFileSync(values.reviewed, "utf8")) : new Map<Address, ReviewRow>();
  const evidence: Evidence[] = [];
  for (const [raw, balance] of rows) {
    const address = getAddress(raw);
    const e = await gather(client, address, token, blockNumber, flows, BigInt(balance));
    const rule = classify(e);
    e.class = rule.class;
    e.reason = rule.reason;
    evidence.push(e);
  }
  const { notHolders, contradictions } = applyReview(evidence, reviewed);
  writeFileSync(
    values.out,
    `${["address,balance,class,reason,codeBytes,codeShape,implementation,selectorCount,bytecodeInterfaces,liveAnswers,creationBlock,creationTx,creator,usdc,native,v3Positions,flow"].join()}\n` +
      evidence
        .map((e) => [e.address, e.balance, e.class, csv(e.reason), e.codeBytes, csv(e.codeShape), e.implementation, e.selectorCount, csv(e.bytecodeInterfaces.join("; ")), csv(JSON.stringify(e.liveAnswers)), e.creationBlock, csv(e.creationTx), csv(e.creator), e.usdc, e.native, e.v3Positions, csv(e.flow)].join())
        .join("\n") +
      "\n",
  );
  if (values.json) writeFileSync(values.json, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`written: ${values.out}${values.json ? ` and ${values.json}` : ""}, ${evidence.length} holders`);
  const totals = new Map<string, { n: number; sum: bigint }>();
  for (const e of evidence) {
    const k = `${e.class}: ${e.reason.split(":")[0].split(",")[0]}`;
    const t = totals.get(k) ?? { n: 0, sum: 0n };
    t.n++;
    t.sum += BigInt(e.balance);
    totals.set(k, t);
  }
  for (const [kind, t] of [...totals.entries()].sort((a, b) => (a[1].sum > b[1].sum ? -1 : 1))) {
    console.log(`${kind.padEnd(70)} ${String(t.n).padStart(4)} holders, ${formatUnits(t.sum, 18)} tokens`);
  }
  // R9-07: --holders is the snapshot's included contract holders, so a reviewed address missing from it either holds nothing at this
  // block or was excluded by the snapshot. Its balance here says which. Reported, never a failure: the review covers past blocks too.
  if (notHolders.length > 0) {
    console.log(`\nREVIEW ROWS NOT IN --holders: ${notHolders.length}. Each holds this much of ${token} at block ${blockNumber}:`);
    for (const address of notHolders) {
      const held = await withRetry(() => client.readContract({ address: token, abi: VIEWS, functionName: "balanceOf", args: [address], blockNumber }));
      const review = reviewed.get(address)!;
      console.log(`  ${address} ${held === 0n ? "holds 0: not a holder at this block" : `holds ${formatUnits(held, 18)}: a holder the snapshot left out, so it must be on the exclusions list. Check that it is`}. Review: ${review.class}`);
    }
  }
  if (contradictions.length > 0) {
    for (const c of contradictions) console.error(`CONTRADICTED: the review of ${c.address} says ${c.review}, and a live answer says ${c.rule}. The output keeps the live answer`);
    throw new Error(`${contradictions.length} review rows contradict a live pool answer. The output is written: fix the review before using it`);
  }
}

// Run as a script only, so the test can import the review logic.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(fail);
