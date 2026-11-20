/**
 * Gathers the evidence ruling W6 asks for on every contract holder of a token, at one block, read-only. It reports
 * signals. It decides a class only where a signal is positive: nothing is called "not a pool" because a call failed.
 *
 *   ARC_RPC_URL=... npx tsx src/classify-holders.ts --block N --snapshot <snapshot folder> --token 0x.. --out out.csv \
 *       [--logs token.jsonl] [--json evidence.json] [--reviewed holder-review.csv]
 *
 * R10-03: --snapshot is the folder migrate-snapshot wrote. The tool classifies its holder-contracts.csv, and reads its snapshot.csv
 * and excluded.csv too, so every review row it was not given is labelled from the snapshot itself: EXCLUDED (in excluded.csv),
 * INCLUDED WITH NO CODE (in snapshot.csv, not in holder-contracts.csv: a key-held wallet, which classification doesn't apply to) or
 * NOT A HOLDER (in neither: it held nothing at the snapshot block). `--holders <folder>/holder-contracts.csv` still works and means
 * the same folder; snapshot.csv and excluded.csv must be beside it.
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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
  const delegate = eip7702Delegate(code);
  if (delegate !== null) {
    codeShape = "EIP-7702 delegated";
    implementation = delegate;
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

/** R10-22: the only classes a review row may give, the three the rules give. Anything else is a typo, refused. */
export const CLASSES = ["PROVEN POOL OR LOCKER", "PROVEN NOT A POOL OR LOCKER", "AMBIGUOUS"] as const;

/**
 * R10-22: an EIP-7702 delegated EOA has exactly the 23 bytes 0xef0100 || delegate as its code. The hex is compared without regard
 * to case: an endpoint may answer in upper case, and a delegated wallet must not then be read as a contract.
 */
export function eip7702Delegate(code: string | undefined): Address | null {
  if (code === undefined || !/^0xef0100[0-9a-f]{40}$/i.test(code)) return null;
  return getAddress(`0x${code.slice(8)}`);
}

/** The by-hand review file: a header, then address,class,identity,"evidence" per line. R10-22: a class not in CLASSES is refused. */
export function parseReview(text: string): Map<Address, ReviewRow> {
  const reviewed = new Map<Address, ReviewRow>();
  for (const line of text.trim().split("\n").slice(1)) {
    const m = /^(0x[0-9a-fA-F]{40}),([^,]+),([^,]+),"(.*)"$/.exec(line);
    if (!m) throw new Error(`malformed review line: ${line}`);
    if (!isAddress(m[1], { strict: true })) throw new Error(`the review's address ${m[1]} has a wrong checksum: write it as ${getAddress(m[1].toLowerCase())} or all lower case`);
    const address = getAddress(m[1]);
    if (reviewed.has(address)) throw new Error(`the review names ${address} twice`);
    if (!(CLASSES as readonly string[]).includes(m[2])) throw new Error(`the review gives ${address} the class ${JSON.stringify(m[2])}, which isn't one of ${CLASSES.map((c) => JSON.stringify(c)).join(", ")}`);
    reviewed.set(address, { class: m[2], reason: `${m[3]}: ${m[4]}` });
  }
  return reviewed;
}

/**
 * Puts the review's verdict on each holder, over the rule's. Never throws on a row it wasn't given (M1.10, R9-07): --holders lists included holders only, so a
 * review row for an excluded pool, or for an address that holds nothing at this block, can't be among them. Those come back in
 * `notHolders` for the caller to report. A review that contradicts a live pool answer keeps the live answer in the output and comes
 * back in `contradictions`: the caller writes everything first, then exits 1.
 */
export function applyReview(evidence: Array<Pick<Evidence, "address" | "class" | "reason">>, reviewed: ReadonlyMap<Address, ReviewRow>): { notHolders: Address[]; contradictions: Array<{ address: Address; rule: string; review: string }> } {
  const left = new Map(reviewed);
  const contradictions: Array<{ address: Address; rule: string; review: string }> = [];
  // R10-22: a review map not built by parseReview must still carry only the three classes.
  for (const [address, r] of reviewed) if (!(CLASSES as readonly string[]).includes(r.class)) throw new Error(`the review gives ${address} the class ${JSON.stringify(r.class)}, which isn't one of ${CLASSES.join(", ")}`);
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

// ---- R10-03: the snapshot folder

export type Unlisted = { address: Address; label: "EXCLUDED"; balance: bigint; reason: string } | { address: Address; label: "INCLUDED WITH NO CODE"; balance: bigint } | { address: Address; label: "NOT A HOLDER" };

/** One of the snapshot's CSVs: the exact header, then one row per address, each address once, balances as raw digits. */
function parseCsv(text: string, file: string, header: string, columns: number): string[][] {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines[0] !== header) throw new Error(`${file}: the header must be ${JSON.stringify(header)}, got ${JSON.stringify(lines[0])}`);
  const seen = new Set<Address>();
  return lines.slice(1).map((line, i) => {
    const cells = columns === 3 ? (/^([^,]*),([^,]*),(.*)$/.exec(line)?.slice(1) ?? []) : line.split(",");
    if (cells.length !== columns) throw new Error(`${file} line ${i + 2}: expected ${columns} columns: ${JSON.stringify(line)}`);
    if (!isAddress(cells[0], { strict: true })) throw new Error(`${file} line ${i + 2}: ${JSON.stringify(cells[0])} isn't a checksummed address`);
    if (!/^\d+$/.test(cells[1])) throw new Error(`${file} line ${i + 2}: the balance ${JSON.stringify(cells[1])} isn't raw digits`);
    const a = getAddress(cells[0]);
    if (seen.has(a)) throw new Error(`${file} names ${a} twice`);
    seen.add(a);
    return cells;
  });
}

export interface SnapshotFolder {
  /** holder-contracts.csv: the included holders with code, the ones this tool classifies. */
  contracts: Array<[Address, bigint]>;
  /** snapshot.csv: every included holder, a leaf each. */
  included: Map<Address, bigint>;
  /** excluded.csv: every exclusion with a balance, and its reason. */
  excluded: Map<Address, { balance: bigint; reason: string }>;
}

/** R10-03: the three files, held to each other: every contract holder is a leaf with the same balance, and no leaf is excluded. */
export function parseSnapshotFolder(files: { holderContracts: string; snapshot: string; excluded: string }): SnapshotFolder {
  const included = new Map(parseCsv(files.snapshot, "snapshot.csv", "address,balance", 2).map(([a, b]) => [getAddress(a), BigInt(b)] as const));
  const excluded = new Map(parseCsv(files.excluded, "excluded.csv", "address,balance,reason", 3).map(([a, b, r]) => [getAddress(a), { balance: BigInt(b), reason: r }] as const));
  const contracts = parseCsv(files.holderContracts, "holder-contracts.csv", "address,balance", 2).map(([a, b]) => [getAddress(a), BigInt(b)] as [Address, bigint]);
  for (const [a, b] of contracts) {
    if (included.get(a) !== b) throw new Error(`holder-contracts.csv lists ${a} with ${b}, and snapshot.csv ${included.has(a) ? `with ${included.get(a)}` : "doesn't list it"}: the files aren't from one run`);
  }
  for (const a of excluded.keys()) if (included.has(a)) throw new Error(`${a} is in both snapshot.csv and excluded.csv: the files aren't from one run`);
  return { contracts, included, excluded };
}

export function readSnapshotFolder(folder: string): SnapshotFolder {
  const path = (f: string) => {
    const p = join(folder, f);
    if (!existsSync(p)) throw new Error(`${p} doesn't exist: --snapshot must be the folder migrate-snapshot wrote, with holder-contracts.csv, snapshot.csv and excluded.csv`);
    return p;
  };
  return parseSnapshotFolder({ holderContracts: readFileSync(path("holder-contracts.csv"), "utf8"), snapshot: readFileSync(path("snapshot.csv"), "utf8"), excluded: readFileSync(path("excluded.csv"), "utf8") });
}

/** R10-03: a label for every address the tool wasn't given to classify, from the snapshot's own files. */
export function labelUnlisted(addresses: readonly Address[], folder: Pick<SnapshotFolder, "included" | "excluded">): Unlisted[] {
  return addresses.map((address) => {
    const ex = folder.excluded.get(address);
    if (ex) return { address, label: "EXCLUDED", balance: ex.balance, reason: ex.reason };
    const inc = folder.included.get(address);
    if (inc !== undefined) return { address, label: "INCLUDED WITH NO CODE", balance: inc };
    return { address, label: "NOT A HOLDER" };
  });
}

const csv = (v: string) => `"${v.replaceAll('"', "'")}"`;

async function main() {
  const client = clientOrSkip("classify-holders");
  const { values } = parseArgs({
    options: { block: { type: "string" }, snapshot: { type: "string" }, holders: { type: "string" }, token: { type: "string" }, out: { type: "string" }, logs: { type: "string" }, json: { type: "string" }, reviewed: { type: "string" } },
  });
  if (!values.block || (!values.snapshot && !values.holders) || !values.token || !values.out) throw new Error("--block, --snapshot (or --holders <folder>/holder-contracts.csv), --token and --out are required");
  if (values.snapshot && values.holders && resolve(values.holders) !== resolve(values.snapshot, "holder-contracts.csv")) throw new Error("--holders must be the --snapshot folder's holder-contracts.csv: give --snapshot alone");
  if (!values.snapshot && values.holders && !values.holders.endsWith("holder-contracts.csv")) throw new Error("--holders must be a snapshot folder's holder-contracts.csv (R10-03: snapshot.csv and excluded.csv are read beside it). Give --snapshot <folder>");
  const blockNumber = BigInt(values.block);
  const token = getAddress(values.token);
  const flows = readFlows(values.logs);
  // R10-03: the whole folder, so every review row not among the contract holders can be labelled from the snapshot itself.
  const folder = readSnapshotFolder(values.snapshot ?? dirname(values.holders!));
  const rows = folder.contracts;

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
  for (const [address, balance] of rows) {
    const e = await gather(client, address, token, blockNumber, flows, balance);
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
  // R9-07, R10-03: a reviewed address that isn't a contract holder is labelled from the snapshot's own files: excluded, an included
  // holder with no code (a key-held wallet: in snapshot.csv, not in holder-contracts.csv), or not a holder at the snapshot block. Its
  // balanceOf at --block is printed beside the label. Reported, never a failure: the review covers past blocks too.
  if (notHolders.length > 0) {
    console.log(`\nREVIEW ROWS NOT AMONG THE CONTRACT HOLDERS: ${notHolders.length}, labelled from the snapshot folder (balanceOf ${token} at block ${blockNumber} beside each):`);
    for (const u of labelUnlisted(notHolders, folder)) {
      const held = await withRetry(() => client.readContract({ address: token, abi: VIEWS, functionName: "balanceOf", args: [u.address], blockNumber }));
      const review = reviewed.get(u.address)!;
      const what =
        u.label === "EXCLUDED" ? `excluded with ${formatUnits(u.balance, 18)} (${u.reason})` : u.label === "INCLUDED WITH NO CODE" ? `included with no code: a leaf of ${formatUnits(u.balance, 18)}, a key-held wallet` : "not in snapshot.csv or excluded.csv: it held nothing at the snapshot block";
      console.log(`  ${u.address} ${u.label}: ${what}. balanceOf now ${formatUnits(held, 18)}. Review: ${review.class}`);
    }
  }
  if (contradictions.length > 0) {
    for (const c of contradictions) console.error(`CONTRADICTED: the review of ${c.address} says ${c.review}, and a live answer says ${c.rule}. The output keeps the live answer`);
    throw new Error(`${contradictions.length} review rows contradict a live pool answer. The output is written: fix the review before using it`);
  }
}

// Run as a script only, so the test can import the review logic.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(fail);
