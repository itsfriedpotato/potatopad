/**
 * Round 8 T14: proves open-check on a local anvil (chain 31337), with no mainnet and no key. A real ArgusMigration from the forge
 * build, owned by a real Safe 1.4.1: its singleton and proxy factory are the runtime code read from Arc
 * (tools/deploy-config/fixtures/safe141-runtime.json), installed with anvil_setCode, and the Safe is created through the factory.
 * The snapshot file is built with the OpenZeppelin merkle-tree library from tools/migrate-snapshot, not with open-check's own
 * builder, so the root check isn't checking itself. The tool forks this anvil through plain anvil (ARC_ANVIL), as it would fork Arc.
 * At the end the checked transaction is executed for real on the base anvil through the Safe, and the migration posts exactly it.
 *
 * Prerequisites: `forge build` in contracts-migrate, `npm ci` in tools/migrate-snapshot (for the library), anvil on PATH.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, decodeEventLog, encodeAbiParameters, encodeFunctionData, getAddress, http, keccak256, parseAbi, toHex, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe, FORK_TX_GAS } from "../src/fork-sim.js";
import { OPEN_ABI, openDepositsData } from "../src/open-check-lib.js";
import { plainCall, SAFE_ABI } from "../src/safe-tx.js";
import { stopChild, TSX_NODE } from "./children.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(root, "../../contracts-migrate/out");
const snapshotTool = resolve(root, "../migrate-snapshot");
const safeFixture = resolve(root, "../deploy-config/fixtures/safe141-runtime.json");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
const MIG = artifact("ArgusMigration.sol", "ArgusMigration");
const TOKEN = artifact("MockERC20.sol", "MockERC20");
const POOL = artifact("MockSwapVenues.sol", "MockSourcePool");
const MANAGER = artifact("MockSwapVenues.sol", "MockPoolManager");
const PORTAL = artifact("MockSwapVenues.sol", "MockPortal");
const LP_POOL = artifact("MockLpVenue.sol", "MockLpPool");
const LP_NPM = artifact("MockLpVenue.sol", "MockPositionManager");
const tmp = mkdtempSync(join(tmpdir(), "open-check-"));

const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const OWNER_A = getAddress("0x00000000000000000000000000000000000051e1");
const OWNER_B = getAddress("0x00000000000000000000000000000000000051e2");
const OUTSIDER = getAddress("0x00000000000000000000000000000000000bad01");
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const SAFE_FACTORY = getAddress("0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67");
const SAFE_SINGLETON = getAddress("0x41675C099F32341bf84BFc5382aF534df5C7461a");
const SAFE_SETUP = parseAbi(["function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)"]);
const FACTORY = parseAbi(["function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address proxy)"]);
const ERC20 = parseAbi(["function mint(address to, uint256 amount)", "function transfer(address to, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)"]);
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function merkleRoot() view returns (bytes32)", "function snapshotUri() view returns (string)", "function snapshotBlock() view returns (uint64)"]);
const URI = "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

function freePort(): Promise<number> {
  return new Promise((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}

let anvil: ChildProcess | undefined;
let cases = 0;
const pass = (name: string) => {
  cases++;
  console.log(`  ok ${String(cases).padStart(2)}. ${name}`);
};

/** Plain anvil's full path, for the tool's fork. It runs this chain's code, and there is no USDC precompile to need arc-anvil for. */
function plainAnvil(): string {
  if (process.env.ARC_ANVIL) return process.env.ARC_ANVIL;
  const found = spawnSync(process.platform === "win32" ? "where" : "which", ["anvil"], { encoding: "utf8" });
  const path = found.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l && existsSync(l));
  if (!path) throw new Error("anvil isn't on PATH");
  return path;
}

async function main() {
  for (const [what, path] of [["forge build in contracts-migrate", join(out, "ArgusMigration.sol/ArgusMigration.json")], ["npm ci in tools/migrate-snapshot", join(snapshotTool, "node_modules/@openzeppelin/merkle-tree/package.json")], ["the Safe runtime fixture", safeFixture]] as const) if (!existsSync(path)) throw new Error(`missing ${path}: run ${what} first`);
  // The OpenZeppelin library, from the snapshot tool's own install: the same code that writes the real tree.
  const { StandardMerkleTree } = createRequire(join(snapshotTool, "package.json"))("@openzeppelin/merkle-tree") as { StandardMerkleTree: { of: (values: string[][], types: string[]) => { root: string; getProof: (leaf: string[]) => string[] } } };
  const fork = plainAnvil();

  const port = await freePort();
  anvil = spawn("anvil", ["--port", String(port), "--host", "127.0.0.1", "--auto-impersonate", "--silent"], { stdio: "ignore" });
  const rpc = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ transport: http(rpc, { timeout: 120_000, retryCount: 0 }) }) as PublicClient;
  for (let i = 0; ; i++) {
    try {
      await client.getChainId();
      break;
    } catch (error) {
      if (i > 300) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const tx = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS }])) as Hex; // R10-20: Arc's cap, 16,777,216, not 30,000,000
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    assert(receipt.status === "success", `tx to ${to} reverted`);
    return receipt;
  };
  const deploy = async (a: { abi: Abi; bytecode: { object: Hex } }, args: unknown[]) => {
    const ctor = a.abi.find((x) => x.type === "constructor") as { inputs: never } | undefined;
    const encoded = ctor ? encodeAbiParameters(ctor.inputs, args as never) : "0x";
    const receipt = await tx(DEPLOYER, null, (a.bytecode.object + encoded.slice(2)) as Hex);
    return { address: getAddress(receipt.contractAddress!), hash: receipt.transactionHash };
  };
  for (const a of [DEPLOYER, OWNER_A, OWNER_B, OUTSIDER]) await raw("anvil_setBalance", [a, "0x56BC75E2D63100000"]);

  // ---- a real Safe 1.4.1, 2 of 2
  for (const entry of JSON.parse(readFileSync(safeFixture, "utf8")).entries as Array<{ address: Address; code: Hex; keccak256: Hex }>) {
    assert(keccak256(entry.code) === entry.keccak256, `the fixture's code for ${entry.address} isn't what it records`);
    await raw("anvil_setCode", [entry.address, entry.code]);
  }
  let salt = 0n;
  const newSafe = async () => {
    const initializer = encodeFunctionData({ abi: SAFE_SETUP, functionName: "setup", args: [[OWNER_A, OWNER_B], 2n, ZERO, "0x", ZERO, ZERO, 0n, ZERO] });
    const data = encodeFunctionData({ abi: FACTORY, functionName: "createProxyWithNonce", args: [SAFE_SINGLETON, initializer, salt++] });
    const { data: ret } = await client.call({ account: DEPLOYER, to: SAFE_FACTORY, data });
    await tx(DEPLOYER, SAFE_FACTORY, data);
    const safe = getAddress(`0x${ret!.slice(26, 66)}`);
    assert((await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "VERSION" })) === "1.4.1", "not a Safe 1.4.1");
    return safe;
  };
  const SAFE = await newSafe();
  const OTHER_SAFE = await newSafe();

  // ---- the old token, its holders, and a real migration owned by the Safe
  const oldT = (await deploy(TOKEN, [18, 0n])).address;
  const usdc = (await deploy(TOKEN, [6, 0n])).address;
  const pool = (await deploy(POOL, [oldT, usdc, 10n ** 18n])).address;
  const manager = (await deploy(MANAGER, [100n, 10n ** 18n])).address;
  const portal = (await deploy(PORTAL, [manager])).address;
  const holderOf = (i: number) => getAddress(`0x${keccak256(toHex(`open-check-holder-${i}`)).slice(26)}`);
  const holders = Array.from({ length: 7 }, (_, i) => holderOf(i));
  for (const [i, h] of holders.entries()) await tx(DEPLOYER, oldT, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [h, BigInt(i + 1) * 1_000n * 10n ** 18n + BigInt(i)] }));
  await tx(DEPLOYER, oldT, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [pool, 5_000n * 10n ** 18n] })); // excluded, as the real pool is
  for (const h of holders.slice(0, 3)) await raw("anvil_setBalance", [h, "0x56BC75E2D63100000"]);
  await tx(holders[0], oldT, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [holders[1], 77n * 10n ** 18n] }));
  const migrationDeploy = async (owner: Address) => deploy(MIG, [oldT, usdc, pool, portal, owner, 14n * 86_400n, 90n * 86_400n, 2500, 30n * 86_400n]);
  const mig = await migrationDeploy(SAFE);
  const opened = await migrationDeploy(SAFE);
  const otherOwned = await migrationDeploy(OTHER_SAFE);
  // Round 8 review of T15: an LP position of holders[5] in a pool that a second migration sells into, so its credit can be re-derived.
  const lpPool = (await deploy(LP_POOL, [oldT, usdc, 10_000])).address;
  const npm = (await deploy(LP_NPM, [lpPool])).address;
  await tx(DEPLOYER, npm, encodeFunctionData({ abi: LP_NPM.abi as Abi, functionName: "mint", args: [holders[5], -200, 200, 1_000n, 42n, 0n] }));
  const migLp = await deploy(MIG, [oldT, usdc, lpPool, portal, SAFE, 14n * 86_400n, 90n * 86_400n, 2500, 30n * 86_400n]);
  // M1.10 R9-23: position 2, holders[4]'s, holding no old token and 5 raw of USDC, made unvaluable: its stored USDC value is set so high
  // that the manager's own decreaseLiquidity overflows and reverts, as a valuation can revert for good on Arc. Pos sits at
  // keccak(id, 1): owner and ticks, liquidity and owed0, owed1, value0, value1. value1 is checked to read 5 before it's changed.
  await tx(DEPLOYER, npm, encodeFunctionData({ abi: LP_NPM.abi as Abi, functionName: "mint", args: [holders[4], -200, 200, 1_000n, 0n, 5n] }));
  const posBase = BigInt(keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [2n, 1n])));
  const value1Slot = toHex(posBase + 4n, { size: 32 });
  assert(BigInt((await client.getStorageAt({ address: npm, slot: value1Slot }))!) === 5n, "the mock's Pos layout isn't the one this proof assumes");
  await raw("anvil_setStorageAt", [npm, value1Slot, toHex(2n ** 255n, { size: 32 })]);
  await raw("evm_mine", []);
  const snapshotBlock = await client.getBlockNumber({ cacheTime: 0 });
  // After the snapshot: must not count. A leaf at the head balance would be wrong.
  await tx(holders[2], oldT, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [holders[3], 500n * 10n ** 18n] }));

  const balance = (who: Address, blockNumber: bigint) => client.readContract({ address: oldT, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber });
  const supply = await client.readContract({ address: oldT, abi: ERC20, functionName: "totalSupply", blockNumber: snapshotBlock });
  const atSnapshot = await Promise.all(holders.map(async (h) => [h, await balance(h, snapshotBlock)] as const));
  const poolAt = await balance(pool, snapshotBlock);
  const lpPoolAt = await balance(lpPool, snapshotBlock);
  const excludedAt = poolAt + lpPoolAt;

  /** A proofs.json as migrate-snapshot writes it, from these leaves, with the OpenZeppelin library. */
  const NONE_LP = { decision: "none", pool, positionManager: OUTSIDER, kairoOutsideExcluded: "0", positions: [] as unknown[], credits: [] as unknown[] };
  const writeSnapshot = (name: string, leaves: ReadonlyArray<readonly [Address, bigint]>, o: { excluded?: bigint; excludedList?: Array<{ address: Address; balance: string; reason: string }>; totalSupply?: bigint; root?: Hex; token?: Address; chainId?: number; block?: bigint; otherLp?: unknown; reconciled?: unknown; drop?: string[]; extra?: Record<string, unknown> } = {}) => {
    const tree = StandardMerkleTree.of(leaves.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
    const included = leaves.reduce((s, [, b]) => s + b, 0n);
    const file: Record<string, unknown> = {
      chainId: o.chainId ?? 31337,
      token: o.token ?? oldT,
      snapshotBlock: (o.block ?? snapshotBlock).toString(),
      creationBlock: "1",
      root: o.root ?? tree.root,
      holderCount: leaves.length,
      includedTotal: included.toString(),
      excludedTotal: (o.excluded ?? excludedAt).toString(),
      // M1.8: the rows, as migrate-snapshot writes them. What a case takes from the excluded side (an LP credit) comes off the LP pool's row.
      // An LP credit comes off the LP pool's row; a case's larger shift on the excluded side comes off the token's pool's row.
      excluded:
        o.excludedList ??
        (() => {
          const shift = excludedAt - (o.excluded ?? excludedAt);
          const fromLp = shift >= 0n && shift <= lpPoolAt;
          return [
            { address: pool, balance: fromLp ? poolAt : poolAt - shift, reason: "the token's pool" },
            { address: lpPool, balance: fromLp ? lpPoolAt - shift : lpPoolAt, reason: "the LP pool" },
          ].map((e) => ({ ...e, balance: e.balance.toString() }));
        })(),
      totalSupply: (o.totalSupply ?? supply).toString(),
      holders: leaves.map(([a, b]) => ({ address: a, balance: b.toString(), proof: tree.getProof([a, b.toString()]) })),
      otherLp: o.otherLp ?? NONE_LP,
      reconciled: o.reconciled ?? { addresses: holders.length + 2, logs: 12 },
      ...(o.extra ?? {}),
    };
    for (const k of o.drop ?? []) delete file[k];
    const path = join(tmp, `${name}.json`);
    writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
    return path;
  };
  const good = writeSnapshot("good", atSnapshot);
  const plainRoot = StandardMerkleTree.of(atSnapshot.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]).root as Hex;

  // DD3: open-check needs --plan stating the Safe's modules. This Safe 1.4.1 has none, so the default plan states [].
  const planOf = (modules: unknown, name: string) => {
    const path = join(tmp, `plan-${name}.json`);
    writeFileSync(path, JSON.stringify(modules === undefined ? {} : { allowedModules: modules, feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
    return path;
  };
  const noModules = planOf([], "none");
  const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [...TSX_NODE, "src/open-check.ts", ...(args.includes("--plan") ? args : [...args, "--plan", noModules])], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc, ARC_ANVIL: fork, ...env }, encoding: "utf8" });
  const base = (o: { migration?: { address: Address; hash: Hex }; safe?: Address; snapshot?: string; uri?: string; portal?: Address } = {}) => ["--migration", (o.migration ?? mig).address, "--migration-deploy-tx", (o.migration ?? mig).hash, "--safe", o.safe ?? SAFE, "--portal", o.portal ?? portal, "--snapshot", o.snapshot ?? good, "--uri", o.uri ?? URI];
  const expectRun = (r: ReturnType<typeof run>, status: number, pattern: RegExp, name: string) => {
    assert(r.status === status && pattern.test(r.stdout + r.stderr), `${name}: exit ${r.status}, wanted ${status} and ${pattern}:\n${r.stderr.slice(0, 600)}\n${r.stdout.slice(-600)}`);
    pass(name);
  };
  console.log(`local anvil at block ${await client.getBlockNumber({ cacheTime: 0 })}, Safe 1.4.1 ${SAFE} (2 of 2), migration ${mig.address}, snapshot block ${snapshotBlock}, ${holders.length} holders`);

  // ---- the good path
  const txFile = join(tmp, "tx.json");
  const expected = run([...base(), "--expected", "--json", txFile]);
  expectRun(expected, 0, /NOT CHECKED YET/, "--expected: exit 0, and it says it hasn't checked a transaction");
  assert(expected.stdout.includes(plainRoot) && expected.stdout.includes("LOCAL CHAIN, NOT FOR SIGNING") && /cancelStale/.test(expected.stdout), "the output must name the root, say it's a local chain and name cancelStale");
  const written = JSON.parse(readFileSync(txFile, "utf8")) as { to: Address; value: string; data: Hex; operation: number; nonce: string };
  assert(written.to === mig.address && written.value === "0" && written.operation === 0 && written.nonce === "0" && written.data === openDepositsData(plainRoot, snapshotBlock, URI), "the written transaction isn't openDeposits(root, block, uri) to the migration at nonce 0");
  pass("the written transaction is exactly openDeposits(the library's root, the snapshot block, the URI) to the migration, CALL, no value, nonce 0");
  const checked = run([...base(), "--tx", txFile]);
  expectRun(checked, 0, /OPEN-CHECK OK \(LOCAL CHAIN, NOT FOR SIGNING\)/, "--tx on that transaction: simulated through the Safe's real execTransaction, exit 0");
  const hash = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getTransactionHash", args: [mig.address, 0n, written.data, 0, 0n, 0n, 0n, ZERO, ZERO, 0n] });
  assert(checked.stdout.includes(`safeTxHash ${hash}`) && /IRREVERSIBLE/.test(checked.stdout) && /cancelStale would open to anyone at \d{4}-/.test(checked.stdout), "the printed safeTxHash must be the Safe's own, and the output must say it's irreversible and date cancelStale");
  pass("the printed safeTxHash is the Safe's own getTransactionHash, and the output says it is irreversible and dates the deposit end and cancelStale");
  const builder = (txs: unknown[]) => {
    const path = join(tmp, `builder-${txs.length}.json`);
    writeFileSync(path, JSON.stringify({ version: "1.0", chainId: "31337", createdAt: 1, meta: { name: "open", description: "", createdFromSafeAddress: SAFE }, transactions: txs }));
    return path;
  };
  const leg = { to: mig.address, value: "0", data: written.data, contractMethod: null, contractInputsValues: null };
  expectRun(run([...base(), "--tx", builder([leg])]), 0, /OPEN-CHECK OK/, "a Safe transaction-builder export with that one transaction: exit 0");
  expectRun(run([...base(), "--tx", builder([leg, leg])]), 2, /TX_FILE: the file has 2 transactions/, "a builder export with two transactions: refused, TX_FILE");

  // ---- the transaction must be exactly that
  const variant = (name: string, o: Record<string, unknown>) => {
    const path = join(tmp, `${name}.json`);
    writeFileSync(path, JSON.stringify({ ...written, ...o }));
    return path;
  };
  expectRun(run([...base(), "--tx", variant("to", { to: opened.address })]), 2, /NOT_THE_MIGRATION/, "a transaction to another migration: refused, NOT_THE_MIGRATION");
  expectRun(run([...base(), "--tx", variant("op", { operation: 1 })]), 2, /DELEGATECALL/, "operation 1: refused, DELEGATECALL");
  expectRun(run([...base(), "--tx", variant("value", { value: "1" })]), 2, /NONZERO_VALUE/, "value 1: refused, NONZERO_VALUE");
  expectRun(run([...base(), "--tx", variant("nonce", { nonce: "1" })]), 2, /STALE_NONCE/, "a nonce the Safe isn't at: refused, STALE_NONCE");
  expectRun(run([...base(), "--tx", variant("refund", { gasPrice: "1" })]), 2, /REFUND_FIELDS/, "a gas refund: refused, REFUND_FIELDS");
  expectRun(run([...base(), "--tx", variant("safetxgas", { safeTxGas: "1" })]), 2, /SAFE_TX_GAS/, "safeTxGas set: refused, SAFE_TX_GAS");
  expectRun(run([...base(), "--tx", variant("root", { data: openDepositsData(`0x${"11".repeat(32)}`, snapshotBlock, URI) })]), 2, /CALLDATA_ROOT/, "calldata posting another root: refused, CALLDATA_ROOT");
  expectRun(run([...base(), "--tx", variant("block", { data: openDepositsData(plainRoot, snapshotBlock - 1n, URI) })]), 2, /CALLDATA_BLOCK/, "calldata posting another snapshot block: refused, CALLDATA_BLOCK");
  expectRun(run([...base(), "--tx", variant("uri", { data: openDepositsData(plainRoot, snapshotBlock, `${URI}x`) })]), 2, /CALLDATA_URI/, "calldata posting another URI: refused, CALLDATA_URI");
  expectRun(run([...base(), "--tx", variant("cancel", { data: encodeFunctionData({ abi: parseAbi(["function cancel()"]), functionName: "cancel" }) })]), 2, /NOT_OPEN_DEPOSITS/, "a cancel() instead: refused, NOT_OPEN_DEPOSITS");

  // ---- the URI
  expectRun(run(base({ uri: "ipfs://bafy beig" }).concat("--expected")), 2, /URI: .*space/, "a URI with a space: refused, URI");
  expectRun(run(base({ uri: "http://argus.world/kairo" }).concat("--expected")), 2, /URI: .*the ipfs or the https scheme.*"http"/, "an http:// URI: refused, URI");
  expectRun(run(base({ uri: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdі" }).concat("--expected")), 2, /URI: .*non-ASCII/, "a URI with a Cyrillic lookalike letter: refused, URI");

  // ---- the snapshot, against the file and against the chain
  const leaves = [...atSnapshot];
  expectRun(run(base({ snapshot: writeSnapshot("root", leaves, { root: `0x${"22".repeat(32)}` }) }).concat("--expected")), 2, /SNAPSHOT_ROOT/, "a file whose root isn't its leaves' root: refused, SNAPSHOT_ROOT");
  const moved = leaves.map(([a, b], i) => [a, i === 4 ? b + 1n : b] as const);
  expectRun(run(base({ snapshot: writeSnapshot("moved", moved, { excluded: excludedAt - 1n }) }).concat("--expected")), 2, /SNAPSHOT_BALANCE: 1 leaves/, "a self-consistent file, one raw unit moved from the excluded side to a holder, the library's own root: refused against balanceOf, SNAPSHOT_BALANCE");
  const fake = [...leaves, [OUTSIDER, 10n ** 18n] as const];
  expectRun(run(base({ snapshot: writeSnapshot("fake", fake, { excluded: excludedAt - 10n ** 18n }) }).concat("--expected")), 2, /SNAPSHOT_BALANCE/, "a self-consistent file with an extra leaf for an address that held nothing: refused, SNAPSHOT_BALANCE");
  const atHead = await Promise.all(holders.map(async (h) => [h, await client.readContract({ address: oldT, abi: ERC20, functionName: "balanceOf", args: [h] })] as const));
  expectRun(run(base({ snapshot: writeSnapshot("head", atHead) }).concat("--expected")), 2, /SNAPSHOT_BALANCE: 2 leaves/, "leaves read at the head, not the snapshot block (one transfer since): refused, SNAPSHOT_BALANCE");
  // Tools audit round 2, M-1 (M1.8): a holder left out of a file that is otherwise consistent, the library's own root.
  const dropped = atSnapshot.filter(([a]) => a !== holders[1]);
  const droppedBalance = atSnapshot.find(([a]) => a === holders[1])![1];
  expectRun(run(base({ snapshot: writeSnapshot("dropped-total", dropped, { excluded: excludedAt + droppedBalance, excludedList: [{ address: pool, balance: poolAt.toString(), reason: "the token's pool" }, { address: lpPool, balance: lpPoolAt.toString(), reason: "the LP pool" }] }) }).concat("--expected")), 2, /SNAPSHOT_TOTALS: the excluded list adds up to/, "M1.8 M-1: a holder dropped and its balance added to excludedTotal: refused, SNAPSHOT_TOTALS");
  expectRun(run(base({ snapshot: writeSnapshot("dropped-row", dropped, { excluded: excludedAt + droppedBalance, excludedList: [{ address: pool, balance: (poolAt + droppedBalance).toString(), reason: "the token's pool" }, { address: lpPool, balance: lpPoolAt.toString(), reason: "the LP pool" }] }) }).concat("--expected")), 2, /SNAPSHOT_EXCLUDED: 1 exclusions aren't the chain's balance/, "M1.8 M-1: a holder dropped and its balance hidden in the pool's excluded row: refused against balanceOf, SNAPSHOT_EXCLUDED");
  expectRun(run(base({ snapshot: writeSnapshot("no-excluded", leaves, { drop: ["excluded"] }) }).concat("--expected")), 2, /SNAPSHOT_OLD: the snapshot has no excluded list/, "M1.8 M-1: a proofs.json without its excluded list: refused, SNAPSHOT_OLD");
  expectRun(run(base({ snapshot: writeSnapshot("supply", leaves, { excluded: excludedAt + 1n, totalSupply: supply + 1n }) }).concat("--expected")), 2, /SNAPSHOT_SUPPLY/, "a recorded totalSupply the chain doesn't have: refused, SNAPSHOT_SUPPLY");
  expectRun(run(base({ snapshot: writeSnapshot("token", leaves, { token: usdc }) }).concat("--expected")), 2, /SNAPSHOT_TOKEN/, "a snapshot of another token: refused, SNAPSHOT_TOKEN");
  expectRun(run(base({ snapshot: writeSnapshot("chain", leaves, { chainId: 5042 }) }).concat("--expected")), 2, /SNAPSHOT_CHAIN/, "a snapshot for another chain: refused, SNAPSHOT_CHAIN");
  expectRun(run(base({ snapshot: writeSnapshot("future", leaves, { block: snapshotBlock + 1000n }) }).concat("--expected")), 2, /SNAPSHOT_BLOCK/, "a snapshot block past the read block: refused, SNAPSHOT_BLOCK");
  expectRun(run(base({ snapshot: writeSnapshot("old", leaves, { drop: ["otherLp", "reconciled"] }) }).concat("--expected")), 2, /SNAPSHOT_OLD/, "a snapshot from before round 8, with no LP decision: refused, SNAPSHOT_OLD");
  const dupPath = writeSnapshot("dup", leaves);
  const dup = JSON.parse(readFileSync(dupPath, "utf8"));
  dup.holders.push(dup.holders[0]);
  dup.holderCount += 1;
  writeFileSync(dupPath, JSON.stringify(dup));
  expectRun(run(base({ snapshot: dupPath }).concat("--expected")), 2, /SNAPSHOT_DUPLICATE/, "an address with two leaves: refused, SNAPSHOT_DUPLICATE");
  // An LP credit: the leaf is the wallet balance plus the credit, and only "include" may credit.
  const [lpHolder, lpWallet] = leaves[5];
  const credited = leaves.map(([a, b]) => [a, a === lpHolder ? b + 42n : b] as const);
  const lpOf = (tokenId: string, owner: Address, kairo: bigint, o: { pool?: Address; positionManager?: Address } = {}) => ({ decision: "include", pool: o.pool ?? lpPool, positionManager: o.positionManager ?? npm, kairoOutsideExcluded: kairo.toString(), positions: [{ tokenId, owner, kairo: kairo.toString(), credited: true }], credits: [{ address: owner, amount: kairo.toString() }], excludedOwnerPositions: [] as unknown[], poolAccount: null });
  const includeLp = lpOf("1", lpHolder, 42n);
  const lpBase = (snapshot: string) => base({ migration: migLp, snapshot }).concat("--expected");
  const included = run(lpBase(writeSnapshot("include", credited, { excluded: excludedAt - 42n, otherLp: includeLp })));
  expectRun(included, 0, /decision INCLUDE, 1 positions holding 42 raw, 42 raw credited to 1 leaves/, `include: ${lpHolder} leaf ${lpWallet} + its real 42 in the pool passes, and the decision is printed`);
  assert(/Every listed position re-derived here, not taken from the file: 1 positions \(1 credited, 0 of excluded owners\)/.test(included.stdout), "include must say the credit was re-derived on chain");
  assert(/The pool's account at the snapshot block: balance 42 = listed positions 42 \+ protocol fees 0 \+ 0 of rounding/.test(included.stdout), "include must print the pool's account (round 3 M-1)");
  expectRun(run(lpBase(writeSnapshot("include-missing", leaves, { otherLp: includeLp }))), 2, /SNAPSHOT_BALANCE/, "include, but the credit never reached the leaf: refused, SNAPSHOT_BALANCE");
  // Tools audit round 3, M-1: the LP's position left in the file uncredited, its leaf without the credit and the 42 back on the pool's row.
  expectRun(run(lpBase(writeSnapshot("include-uncredited", leaves, { otherLp: { ...includeLp, positions: [{ ...includeLp.positions[0], credited: false }], credits: [] } }))), 2, /SNAPSHOT_LP/, "M1.8 round 3 M-1: include, the LP's position left uncredited and its KAIRO on the pool's row: refused, SNAPSHOT_LP");
  expectRun(run(lpBase(writeSnapshot("include-no-eop", credited, { excluded: excludedAt - 42n, otherLp: { ...includeLp, excludedOwnerPositions: undefined } }))), 2, /SNAPSHOT_OLD: the snapshot's other-LP record has no excludedOwnerPositions/, "M1.8 round 3 M-1: include without excludedOwnerPositions: refused, SNAPSHOT_OLD");
  expectRun(run(lpBase(writeSnapshot("exclude-credit", credited, { excluded: excludedAt - 42n, otherLp: { ...includeLp, decision: "exclude" } }))), 2, /SNAPSHOT_LP/, "exclude, with a credit anyway: refused, SNAPSHOT_LP");
  // A credit is taken out of the excluded side, which the supply check can't see. Each of these is consistent with itself, and the library's own root.
  const inflated = leaves.map(([a, b]) => [a, a === lpHolder ? b + 43n : b] as const);
  expectRun(run(lpBase(writeSnapshot("include-inflated", inflated, { excluded: excludedAt - 43n, otherLp: lpOf("1", lpHolder, 43n) }))), 2, /SNAPSHOT_LP_CHAIN: position 1 gives back 42 raw at the snapshot block, and the snapshot credits 43/, "include, a self-consistent file crediting one raw unit more than the position holds: refused, SNAPSHOT_LP_CHAIN");
  const [thief] = leaves[6];
  const stolen = leaves.map(([a, b]) => [a, a === thief ? b + 42n : b] as const);
  expectRun(run(lpBase(writeSnapshot("include-owner", stolen, { excluded: excludedAt - 42n, otherLp: lpOf("1", thief, 42n) }))), 2, /SNAPSHOT_LP_CHAIN: position 1 belongs to/, "include, the real position credited to someone else: refused, SNAPSHOT_LP_CHAIN");
  expectRun(run(lpBase(writeSnapshot("include-invented", credited, { excluded: excludedAt - 42n, otherLp: lpOf("99", lpHolder, 42n) }))), 2, /SNAPSHOT_LP_CHAIN: position 99 has no owner/, "include, a position that doesn't exist: refused, SNAPSHOT_LP_CHAIN");
  // M1.10 R9-23: position 2 reverts on its valuation. Listed as unvaluable, credited 0, it passes and is printed; unlisted, it is refused.
  const unvaluableLp = { ...includeLp, positions: [...includeLp.positions, { tokenId: "2", owner: holders[4], kairo: "0", credited: true }] };
  const withUnvaluable = run(lpBase(writeSnapshot("include-unvaluable", credited, { excluded: excludedAt - 42n, otherLp: unvaluableLp, extra: { unvaluable: [{ tokenId: "2", owner: holders[4], reason: "the manager's exit reverted at the snapshot block" }] } })));
  expectRun(withUnvaluable, 0, /WARNING \(R9-23\): 1 position couldn't be valued by the manager's own exit even with recipient 0, and counts 0/, "R9-23: a position whose valuation reverts, listed as unvaluable and credited 0: passes, with a warning");
  assert(new RegExp(`position 2 of ${holders[4]}: the snapshot says .*; this read: `).test(withUnvaluable.stdout) && /exactly these, and no other/.test(withUnvaluable.stdout), "the unvaluable position must be printed with both reads' reasons");
  pass("R9-23: the unvaluable position is printed with the snapshot's reason and this read's own");
  expectRun(run(lpBase(writeSnapshot("include-unvaluable-unlisted", credited, { excluded: excludedAt - 42n, otherLp: unvaluableLp }))), 2, /SNAPSHOT_LP_CHAIN: position 2 couldn't be valued .*doesn't list it as unvaluable/, "R9-23: the same position not listed as unvaluable: refused, SNAPSHOT_LP_CHAIN");
  expectRun(run(lpBase(writeSnapshot("include-unvaluable-wrong", credited, { excluded: excludedAt - 42n, otherLp: { ...unvaluableLp, positions: [{ ...includeLp.positions[0], kairo: "0" }, unvaluableLp.positions[1]], kairoOutsideExcluded: "0" }, extra: { unvaluable: [{ tokenId: "1", owner: lpHolder, reason: "x" }, { tokenId: "2", owner: holders[4], reason: "x" }] } }))), 2, /SNAPSHOT_LP/, "R9-23: a valuable position listed as unvaluable: refused");
  expectRun(run(base({ snapshot: writeSnapshot("include-pool", credited, { excluded: excludedAt - 42n, otherLp: includeLp }) }).concat("--expected")), 2, /SNAPSHOT_LP_CHAIN: the credits come from .*sourcePool/, "include, from a pool that isn't the migration's sourcePool: refused, SNAPSHOT_LP_CHAIN");
  expectRun(run(lpBase(writeSnapshot("include-manager", credited, { excluded: excludedAt - 42n, otherLp: lpOf("1", lpHolder, 42n, { positionManager: OUTSIDER }) }))), 2, /SNAPSHOT_LP_CHAIN: position 1 has no owner/, "include, positions read from a contract that isn't the manager: refused, SNAPSHOT_LP_CHAIN");

  // ---- the migration and the caller
  expectRun(run(base({ safe: OTHER_SAFE }).concat("--expected")), 2, /OWNER_NOT_SAFE/, "--safe that isn't the migration's owner: refused, OWNER_NOT_SAFE");
  expectRun(run(base({ migration: otherOwned, safe: SAFE }).concat("--expected")), 2, /OWNER_NOT_SAFE/, "a genuine migration owned by another Safe: refused, OWNER_NOT_SAFE");
  expectRun(run(base({ migration: { address: mig.address, hash: opened.hash } }).concat("--expected")), 2, /MIGRATION_PROVENANCE/, "another migration's deployment hash: refused, MIGRATION_PROVENANCE");
  expectRun(run(base({ migration: { address: oldT, hash: mig.hash } }).concat("--expected")), 2, /MIGRATION_CODE/, "a --migration that isn't ArgusMigration: refused, MIGRATION_CODE");
  expectRun(run(base({ portal: OUTSIDER }).concat("--expected")), 2, /PORTAL_MISMATCH/, "a --portal that isn't the migration's: refused, PORTAL_MISMATCH");
  const openedRoot = keccak256("0x01");
  const r1 = await execThroughSafe(raw, client, SAFE, plainCall(opened.address, openDepositsData(openedRoot, snapshotBlock, URI), 0));
  assert(r1.receipt.status === "success", "opening the second migration through the Safe failed");
  expectRun(run(base({ migration: opened }).concat("--expected")), 2, /WRONG_PHASE: the migration is in phase 1/, "a migration already opened: refused, WRONG_PHASE");

  // ---- inputs
  expectRun(run([...base(), "--expected"], { ARC_RPC_URL: "" }), 1, /ARC_RPC_URL is not set/, "no ARC_RPC_URL: exit 1, nothing checked");
  expectRun(run([...base(), "--expected", "--tx", txFile]), 1, /exactly one of --expected and --tx/, "--expected and --tx together: exit 1");
  expectRun(run(base().filter((_, i, a) => a[i] !== "--uri" && a[i - 1] !== "--uri").concat("--expected")), 1, /--uri is required/, "no --uri: exit 1");
  const dead = run([...base(), "--expected"], { ARC_RPC_URL: "http://127.0.0.1:1/SECRETKEY" });
  assert(dead.status === 1 && !(dead.stdout + dead.stderr).includes("SECRETKEY"), `a dead endpoint must exit 1 without printing its URL: ${dead.status}`);
  pass("a dead endpoint: exit 1, and its URL isn't printed");

  // ---- PRD v1.9 DD3 on a real Safe 1.4.1: the five proof cases, against its own getModulesPaginated. In a snapshot, so the
  // checked transaction above stays at its nonce.
  {
    const dd3 = (await raw("evm_snapshot", [])) as Hex;
    const MODULES = parseAbi(["function enableModule(address)", "function disableModule(address,address)"]);
    const module = oldT; // any contract: the Safe only stores it
    const viaSafe = async (data: Hex, what: string) => assert((await execThroughSafe(raw, client, SAFE, plainCall(SAFE, data, 0))).receipt.status === "success", what);
    expectRun(run([...base(), "--expected", "--plan", noModules]), 0, /modules \(DD3\): none/, "DD3 case 1: zero modules, the plan states []: passes");
    await viaSafe(encodeFunctionData({ abi: MODULES, functionName: "enableModule", args: [module] }), "enableModule through the Safe");
    expectRun(run([...base(), "--expected", "--plan", noModules]), 2, /MODULES_NOT_STATED: .*enabled but not stated/, "DD3 case 3: a module enabled through the Safe, the plan states []: refused, MODULES_NOT_STATED");
    expectRun(run([...base(), "--expected", "--plan", planOf([module], "one")]), 0, new RegExp(`modules \\(DD3\\): ${module}`), "DD3 case 2: the same module, stated: passes");
    expectRun(run([...base(), "--expected", "--plan", planOf(undefined, "missing")]), 2, /MODULES_NOT_STATED: the plan file has no allowedModules/, "DD3 case 5: a plan with no allowedModules: refused, MODULES_NOT_STATED");
    await viaSafe(encodeFunctionData({ abi: MODULES, functionName: "disableModule", args: ["0x0000000000000000000000000000000000000001", module] }), "disableModule through the Safe");
    expectRun(run([...base(), "--expected", "--plan", planOf([module], "removed")]), 2, /MODULES_NOT_STATED: .*stated but not enabled/, "DD3 case 4: the stated module removed through the Safe: refused, MODULES_NOT_STATED");
    const bare = spawnSync(process.execPath, [...TSX_NODE, "src/open-check.ts", ...base(), "--expected"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc, ARC_ANVIL: fork }, encoding: "utf8" });
    expectRun(bare, 2, /MODULES_NOT_STATED: --plan is required/, "DD3: no --plan at all: refused, MODULES_NOT_STATED, with no flag to skip it");
    // Tools audit round 1, M-1: a fallback handler pointed at a token (it would forward transfer() from the Safe) is refused.
    await viaSafe(encodeFunctionData({ abi: parseAbi(["function setFallbackHandler(address)"]), functionName: "setFallbackHandler", args: [oldT] }), "setFallbackHandler through the Safe");
    expectRun(run([...base(), "--expected", "--plan", noModules]), 2, /SAFE_CONFIG_NOT_CANONICAL: .*fallback handler/, "M1.8 tools round 1, M-1: a fallback handler set to a token through the Safe: refused, SAFE_CONFIG_NOT_CANONICAL");
    await raw("evm_revert", [dd3]);
  }

  // ---- HH1 (PRD v2.1): the plan's feeBps, printed for every signer of openDeposits, and refused when missing, out of range or mixed up.
  {
    const FW = getAddress("0x00000000000000000000000000000000000fee01");
    const planRaw = (o: Record<string, unknown>, name: string) => {
      const path = join(tmp, `plan-fee-${name}.json`);
      writeFileSync(path, JSON.stringify({ allowedModules: [], ...o }));
      return path;
    };
    const lock = "this is the fee holders are told at step 4; it must not change after openDeposits.";
    for (const [o, line, name] of [[{ feeBps: 250, feeWallet: FW }, `Migration fee: 2.5% (250 bps) to ${FW}`, "250"], [{ feeBps: 500, feeWallet: FW }, `Migration fee: 5% (500 bps) to ${FW}`, "500"], [{ feeBps: 0 }, "Migration fee: none (0 bps), so there is no step 7", "0"]] as const) {
      const r = run([...base(), "--expected", "--plan", planRaw(o, name)]);
      expectRun(r, 0, /NOT CHECKED YET/, `HH1: feeBps ${name}: passes`);
      assert(r.stdout.split("\n").includes(`${line}: ${lock}`), `HH1: feeBps ${name}: the fee line, on its own line, with the step-4 note, wasn't printed`);
    }
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeWallet: FW }, "missing")]), 2, /FEE_FIELDS_AT_ZERO/, "HH2: no feeBps is 0, so a stale fee wallet is refused, FEE_FIELDS_AT_ZERO");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: 501, feeWallet: FW }, "501")]), 2, /FEE_BPS_OUT_OF_RANGE/, "HH1: feeBps 501: refused, FEE_BPS_OUT_OF_RANGE");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: -1, feeWallet: FW }, "neg")]), 2, /FEE_BPS_OUT_OF_RANGE/, "HH1: feeBps -1: refused, FEE_BPS_OUT_OF_RANGE");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: 2.5, feeWallet: FW }, "frac")]), 2, /FEE_BPS_OUT_OF_RANGE/, "HH1: feeBps 2.5: refused, FEE_BPS_OUT_OF_RANGE");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: 0, feeWallet: FW }, "waived-wallet")]), 2, /FEE_FIELDS_AT_ZERO/, "HH1: feeBps 0 with a fee wallet: refused, FEE_FIELDS_AT_ZERO");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: 250 }, "no-wallet")]), 2, /FEE_WALLET/, "HH1: feeBps 250 with no fee wallet: refused, FEE_WALLET");
    expectRun(run([...base(), "--expected", "--plan", planRaw({ feeBps: 250, feeWallet: SAFE }, "wallet-is-safe")]), 2, /FEE_WALLET: feeWallet is --safe/, "HH1: a fee wallet that is the Safe: refused, FEE_WALLET");
  }

  // ---- the checked transaction, executed for real through the Safe on the base chain
  const real = await execThroughSafe(raw, client, SAFE, plainCall(written.to, written.data, 0));
  assert(real.receipt.status === "success", "the checked transaction reverted for real");
  const events = real.receipt.logs.filter((l) => getAddress(l.address) === mig.address).map((l) => decodeEventLog({ abi: OPEN_ABI, eventName: "DepositsOpened", topics: l.topics as [Hex, ...Hex[]], data: l.data }).args);
  assert(events.length === 1 && events[0].root === plainRoot && events[0].snapshotBlock === snapshotBlock && events[0].uri === URI, "for real, DepositsOpened must post exactly the checked values");
  const m = <T>(fn: string) => client.readContract({ address: mig.address, abi: MIGRATION, functionName: fn as never }) as Promise<T>;
  assert((await m<number>("phase")) === 1 && (await m<Hex>("merkleRoot")) === plainRoot && (await m<string>("snapshotUri")) === URI && (await m<bigint>("snapshotBlock")) === snapshotBlock, "the migration's state after the real execution differs");
  pass("executed for real through the Safe 1.4.1, 2 of 2: DepositsOpened posted exactly the checked root, block and URI, and the migration is Open");
  expectRun(run([...base(), "--tx", txFile]), 2, /WRONG_PHASE/, "the same check after it executed: refused, WRONG_PHASE: openDeposits runs once");

  console.log(`\nPROOF PASSED: ${cases} cases.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopChild(anvil);
    rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
