/**
 * The fork the e2e suite and the demo both run on (M1.9: moved here from e2e/fixture.ts, unchanged, so `npm run demo` reuses it rather
 * than copying it). arc-anvil on Arc, reached through the tools' read-only relay (tools/migrate-checks/scripts/arc-fork-node.ts). Every
 * migration is the build's own bytecode, owned by the pinned admin Safe on the live Portal 9 line, with real KAIRO and its real pool.
 * The Safe's calls run through its real execTransaction (tools' fork-sim.ts: impersonated owners, approveHash, no key). Holders are real
 * KAIRO holders found on chain, impersonated by the fork (arc-anvil --auto-impersonate). Nothing leaves the local fork.
 *
 * Deployment is either the e2e suite's direct one (the build's bytecode, from any owner, so a wrong-owner migration can exist) or the
 * deploy script's chain-5042 path (tools/migrate-checks/scripts/deploy-script.ts), which only ever deploys for the pinned Safe.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, decodeEventLog, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { startArcFork } from "../../tools/migrate-checks/scripts/arc-fork-node.js";
import { deployThroughScript, scriptEnv } from "../../tools/migrate-checks/scripts/deploy-script.js";
import { execThroughSafe } from "../../tools/migrate-checks/src/fork-sim.js";
import { plainCall } from "../../tools/migrate-checks/src/safe-tx.js";
import { launchSpendOf } from "../../tools/migrate-checks/src/fee.js";
import { checkpointFile, snapshotFile, type Entry } from "./merkle";

const here = dirname(fileURLToPath(import.meta.url));
const MIG = JSON.parse(readFileSync(resolve(here, "../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
export const M = MIG.abi as Abi;

export const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
export const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
export const USDC = getAddress("0x3600000000000000000000000000000000000000");
export const PORTAL = getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB");
export const SAFE = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
const HOOK_FACTORY = getAddress("0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF");
const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const POSM = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const FEE_WALLET = getAddress("0x00000000000000000000000000000000000fee01");
const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
export const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
const FUEL = "0x3635C9ADC5DEA00000";
/** The snapshot's exclusions (W6): the tool's built-in defaults plus tools/migrate-snapshot/exclusions.kairo.txt. */
const EXCLUDED = new Set<Address>([
  getAddress("0x0000000000000000000000000000000000000000"),
  getAddress("0x000000000000000000000000000000000000dEaD"),
  ...readFileSync(resolve(here, "../../tools/migrate-snapshot/exclusions.kairo.txt"), "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter((l) => /^0x[0-9a-fA-F]{40}$/.test(l))
    .map((l) => getAddress(l)),
]);

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 value)"]);
const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);
const LAUNCH_TYPES = "(string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee) p";
const PORTAL_ABI = parseAbi([
  `function launch(${LAUNCH_TYPES}) returns (address)`,
  "function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32,uint256,uint16,uint256,uint256)",
  "function predictToken(address,bytes32,string,string) view returns (address)",
  "function hookInitCodeHash(address,bytes32,address,uint16,uint16) view returns (bytes32)",
]);

export interface Scenario {
  name: string;
  migration: Address;
  deployTx: Hex;
  snapshot: string | null;
  phase: string;
  holders: Record<string, Address>;
  /** HH2 (PRD v2.1): the scenario's fee in bps, and the page's VITE_FEE_BPS. 0 (the baseline) has no step 7 at all. */
  feeBps: number;
  /** HH3: the published checkpoint files, one per uploaded eligibility root, served beside the snapshot. */
  checkpoints: string[];
  /**
   * The USDC the Safe's sale brought in, in raw units (6 decimals), measured as the Safe's own USDC balance after the sale less before
   * it; null for a migration that never sold. The page reads the same figure from the pool's log; the specs hold the two together.
   */
  saleProceeds: string | null;
}

export interface Holder {
  address: Address;
  balance: bigint;
}

export interface DeployOptions {
  owner?: Address;
  deposit?: bigint;
  claim?: bigint;
  grace?: bigint;
}

export type Kit = Awaited<ReturnType<typeof startKit>>;

/**
 * Starts the fork at `block` and returns the helpers the scenarios are built from. `deployWith: "script"` sends every deployment
 * through the deploy script's chain-5042 path; it refuses an owner other than the pinned Safe, as the script does.
 */
export async function startKit(a: { upstream: string; block: bigint; deployWith: "direct" | "script"; symbolPrefix?: string; namePrefix?: string }) {
  const FORK_BLOCK = a.block;
  const { rpcUrl, client } = await startArcFork(a.upstream, FORK_BLOCK);
  console.log(`fork block ${FORK_BLOCK}`);
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  if ((await client.getChainId()) !== 5042) throw new Error("the fork isn't Arc");

  const tx = async (from: Address, to: Address | null, data: Hex, what: string) => {
    await raw("anvil_setBalance", [from, FUEL]);
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x1BA8140" }])) as Hex;
    const r = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    if (r.status !== "success") throw new Error(`${what} reverted`);
    return r;
  };
  const safeExec = async (to: Address, data: Hex, what: string) => {
    const { receipt } = await execThroughSafe(raw, client, SAFE, plainCall(to, data, 0));
    if (receipt.status !== "success") throw new Error(`${what} reverted through the Safe`);
    // An inner failure still mines: the Safe logs ExecutionFailure. Refuse that too.
    const failed = receipt.logs.some((l) => l.address.toLowerCase() === SAFE.toLowerCase() && l.topics[0] === keccak256(new TextEncoder().encode("ExecutionFailure(bytes32,uint256)")));
    if (failed) throw new Error(`${what}: the Safe logged ExecutionFailure`);
    return receipt;
  };
  const bal = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  const mcall = (name: string, args: readonly unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
  const warp = async (seconds: bigint) => {
    await raw("evm_increaseTime", [Number(seconds)]);
    await raw("evm_mine", []);
  };

  // ---- real holders: addresses KAIRO Transfer logs touched before the fork block, kept if they hold over 1 KAIRO and have no code.
  // The scan walks back 100,000 blocks at a time until it has 4, up to 3,000,000 blocks.
  const seen = new Set<Address>();
  const candidates: Holder[] = [];
  let scannedFrom = FORK_BLOCK;
  for (let window = 0; window < 30 && candidates.length < 4; window++) {
    const top = scannedFrom;
    scannedFrom = top - 100_000n;
    const fresh = new Set<Address>();
    for (let from = scannedFrom; from <= top; from += 5_000n) {
      const to = from + 4_999n > top ? top : from + 4_999n;
      const logs = (await client.getLogs({ address: KAIRO, event: ERC20[4] as never, fromBlock: from, toBlock: to })) as unknown as Array<{ data: Hex; topics: [Hex, ...Hex[]] }>;
      for (const l of logs) {
        const d = decodeEventLog({ abi: ERC20, data: l.data, topics: l.topics });
        const args = d.args as { from: Address; to: Address };
        for (const x of [getAddress(args.from), getAddress(args.to)]) if (!seen.has(x)) { seen.add(x); fresh.add(x); }
      }
    }
    for (const h of fresh) {
      const [b, code] = await Promise.all([client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [h], blockNumber: FORK_BLOCK }), client.getCode({ address: h, blockNumber: FORK_BLOCK })]);
      if (b > 10n ** 18n && (!code || code === "0x") && !EXCLUDED.has(h)) candidates.push({ address: h, balance: b });
    }
  }
  candidates.sort((x, y) => (x.balance > y.balance ? -1 : 1));
  console.log(`KAIRO holders: ${seen.size} addresses in Transfer logs over blocks ${scannedFrom}-${FORK_BLOCK}; ${candidates.length} hold over 1 KAIRO at block ${FORK_BLOCK} and have no code`);
  for (const c of candidates.slice(0, 8)) console.log(`  ${c.address} ${c.balance}`);
  if (candidates.length < 4) throw new Error("fewer than 4 EOA holders found: n is too small for the scenarios");
  const [H1, H2, H3, H4] = candidates.slice(0, 4);
  const totalSupply = await client.readContract({ address: KAIRO, abi: ERC20, functionName: "totalSupply", blockNumber: FORK_BLOCK });
  const holders: Holder[] = [H1, H2, H3, H4].map((h) => ({ address: h.address, balance: h.balance }));
  const snapshot = (entries: Entry[]) => snapshotFile({ chainId: 5042, token: KAIRO, snapshotBlock: FORK_BLOCK, entries, totalSupply, pool: POOL, positionManager: POSM });
  const rootOf = (text: string) => JSON.parse(text).root as Hex;
  const proofOf = (text: string, who: Address) => (JSON.parse(text).holders as Array<{ address: Address; proof: Hex[] }>).find((h) => h.address === who)!.proof;

  const deploy = async (o: DeployOptions = {}): Promise<{ migration: Address; deployTx: Hex }> => {
    if (a.deployWith === "script") {
      if (o.owner && o.owner !== SAFE) throw new Error("the deploy script deploys for the pinned Safe only");
      // The script's deployer is unlocked on the fork (--unlocked); it needs gas there, as rehearse:live gives it.
      await raw("anvil_setBalance", [DEPLOYER, FUEL]);
      const d = deployThroughScript(rpcUrl, scriptEnv({ MIGRATE_DEPOSIT_DURATION: String(o.deposit ?? 14n * 86_400n), MIGRATE_CLAIM_DURATION: String(o.claim ?? 90n * 86_400n), MIGRATE_CANCEL_GRACE: String(o.grace ?? 30n * 86_400n) }));
      const receipt = await client.getTransactionReceipt({ hash: d.deployTx });
      if (receipt.status !== "success" || getAddress(receipt.contractAddress!) !== d.migration) throw new Error("the deploy script's deployment receipt doesn't match");
      return { migration: d.migration, deployTx: d.deployTx };
    }
    const r = await tx(DEPLOYER, null, encodeDeployData({ abi: M, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, POOL, PORTAL, o.owner ?? SAFE, o.deposit ?? 14n * 86_400n, o.claim ?? 90n * 86_400n, 2500, o.grace ?? 30n * 86_400n] }), "deploy");
    return { migration: getAddress(r.contractAddress!), deployTx: r.transactionHash };
  };
  const open = async (migration: Address, text: string, uri = "ipfs://e2e-proofs") => safeExec(migration, mcall("openDeposits", [rootOf(text), FORK_BLOCK, uri]), "openDeposits");
  const depositAs = async (migration: Address, text: string, h: Holder, amount: bigint) => {
    await tx(h.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, amount] }), "approve");
    await tx(h.address, migration, mcall("deposit", [amount, h.balance, proofOf(text, h.address)]), "deposit");
  };

  let launchCount = 0;
  /**
   * Steps 5-9 as the Safe runs them: withdraw (the window's start, HH6), `beforeSale` (a holder dumping inside the window), the sale,
   * `afterSale` (buying back), the eligibility checkpoint by HH6's rule with its lateTotal (HH5, step 6a), the fee (HH2: none at 0), launch
   * on the live Portal with all the rest as the dev buy, then depositNewToken at rate floor(C * 1e18 / (D + L)). HH5: depositNewToken refuses
   * without a root, so there is always one. `lateTotal` states L by hand (a Safe understating it, for the page's reserve-short state).
   */
  const toClaiming = async (migration: Address, feeBps: bigint, o: { snap: string; lateTotal?: (entries: ReadonlyArray<{ address: Address; amount: bigint }>, computed: bigint) => bigint; beforeSale?: () => Promise<void>; afterSale?: () => Promise<void> }) => {
    const accounts = (JSON.parse(o.snap).holders as Array<{ address: Address; balance: string }>).map((h) => ({ address: getAddress(h.address), snap: BigInt(h.balance) }));
    const kairoAt = (who: Address, blockNumber: bigint) => client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber }) as Promise<bigint>;
    const w = await safeExec(migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    const windowStart = w.blockNumber;
    if (o.beforeSale) await o.beforeSale();
    const amount = (await client.readContract({ address: migration, abi: M, functionName: "withdrawnAmount" })) as bigint;
    const usdcBefore = await bal(USDC, SAFE);
    await safeExec(KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, amount] }), "approve router");
    const sale = await safeExec(ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: SAFE, amountIn: amount, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] }), "sale");
    const proceeds = (await bal(USDC, SAFE)) - usdcBefore;
    saleProceeds.set(migration, proceeds);
    if (o.afterSale) await o.afterSale();
    // HH6: each address's lowest wallet KAIRO from the window start up to the sale. Every transaction here is its own block and this kit
    // knows every transfer in the window, so the lowest is the lower of the end of the block before the window and the end of the block
    // before the sale. Plus what it deposited, capped at its snapshot balance. HH5: lateTotal = sum of max(0, amount - deposited).
    const saleBlock = await client.getBlock({ blockNumber: sale.blockNumber });
    let late = 0n;
    const entries = await Promise.all(
      accounts.map(async (h) => {
        const [atStart, beforeSale, dep, lateDep] = await Promise.all([kairoAt(h.address, windowStart - 1n), kairoAt(h.address, sale.blockNumber - 1n), client.readContract({ address: migration, abi: M, functionName: "deposited", args: [h.address], blockNumber: sale.blockNumber }), client.readContract({ address: migration, abi: M, functionName: "lateDeposited", args: [h.address], blockNumber: sale.blockNumber })]);
        const used = (dep as bigint) + (lateDep as bigint);
        let a = (atStart < beforeSale ? atStart : beforeSale) + used;
        if (a > h.snap) a = h.snap;
        late += a - used;
        return { address: h.address, amount: a };
      }),
    );
    const lateTotal = o.lateTotal ? o.lateTotal(entries, late) : late;
    const c = checkpointFile({ chainId: 5042, token: KAIRO, migration, rootIndex: 0, checkpointBlock: sale.blockNumber, checkpointBlockHash: saleBlock.hash!, snapshotRoot: rootOf(o.snap), snapshotBlock: FORK_BLOCK, windowStart, saleTx: sale.transactionHash, saleFirstLogIndex: Math.min(...sale.logs.map((l) => l.logIndex)), entries });
    await safeExec(migration, mcall("addEligibilityRoot", [c.root, sale.blockNumber, lateTotal]), "addEligibilityRoot");
    const checkpoint = c.text;
    const net = launchSpendOf(proceeds, feeBps);
    const fee = proceeds - net;
    if (fee > 0n) await safeExec(USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee] }), "fee");
    const alloc = [10_000, 0, 0, 0] as const;
    const [terms, seed, , launchFee] = await client.readContract({ address: PORTAL, abi: PORTAL_ABI, functionName: "previewTerms", args: [USDC, 100, 100, alloc] });
    const name = `${a.namePrefix ?? "Kairo Reborn E2E"} ${++launchCount}`;
    const symbol = `${a.symbolPrefix ?? "KAIRON"}${launchCount}`;
    const tokenSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256,address"), [symbol, 0n, SAFE]));
    const token = await client.readContract({ address: PORTAL, abi: PORTAL_ABI, functionName: "predictToken", args: [SAFE, tokenSalt, name, symbol] });
    const partsSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,string,address"), ["parts", `${symbol}${tokenSalt}`, SAFE]));
    const initHash = await client.readContract({ address: PORTAL, abi: PORTAL_ABI, functionName: "hookInitCodeHash", args: [SAFE, partsSalt, USDC, 100, 100] });
    let hookSalt: Hex = "0x";
    for (let i = 0n; ; i++) {
      hookSalt = `0x${i.toString(16).padStart(64, "0")}`;
      if (BigInt(keccak256(concatHex(["0xff", HOOK_FACTORY, hookSalt, initHash]))) % 16384n === 0x28ecn) break;
    }
    const head = await client.getBlock();
    await safeExec(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [PORTAL, net] }), "approve Portal");
    const p = { name, symbol, tokenSalt, hookSalt, partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc, quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}` as Hex, subject: 0n }, snipeList: [], openingBuyQuote: net - seed - launchFee, openingBuyRecipient: SAFE, minTokensOut: 1n, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: head.timestamp + 3600n, maxLaunchFee: launchFee };
    const newBefore = await bal(token, SAFE).catch(() => 0n);
    await safeExec(PORTAL, encodeFunctionData({ abi: PORTAL_ABI, functionName: "launch", args: [p as never] }), "launch");
    const held = (await bal(token, SAFE)) - newBefore;
    const totalDeposited = (await client.readContract({ address: migration, abi: M, functionName: "totalDeposited" })) as bigint;
    const rate = (held * 10n ** 18n) / (totalDeposited + lateTotal);
    await safeExec(token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, held] }), "approve migration");
    await safeExec(migration, mcall("depositNewToken", [token, held, rate]), "depositNewToken");
    console.log(`  ${migration}: sold ${amount} KAIRO for ${proceeds} raw USDC, fee ${fee}, checkpoint uploaded with lateTotal ${lateTotal}, launched ${symbol} ${token}, deposited ${held} at rateWad ${rate}`);
    checkpoints.set(migration, [checkpoint]);
    return token;
  };

  /** HH5: a late claim of `amount` by `h` with its snapshot proof and every checkpoint's proof, as the page sends it. */
  const lateClaimAs = async (migration: Address, snap: string, h: Holder, amount: bigint) => {
    const eligibility = (checkpoints.get(migration) ?? []).map((t) => {
      const e = (JSON.parse(t).accounts as Array<{ address: Address; amount: string; proof: Hex[] }>).find((x) => getAddress(x.address) === h.address)!;
      return { amount: BigInt(e.amount), proof: e.proof };
    });
    await tx(h.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, amount] }), "approve");
    await tx(h.address, migration, mcall("lateDepositAndClaim", [amount, h.balance, proofOf(snap, h.address), eligibility]), "lateDepositAndClaim");
  };

  const scenarios: Scenario[] = [];
  const checkpoints = new Map<Address, string[]>();
  const saleProceeds = new Map<Address, bigint>();
  const phaseOf = async (m: Address) => ["Created", "Open", "Withdrawn", "Claiming", "Burned", "Cancelled"][Number(await client.readContract({ address: m, abi: M, functionName: "phase" }))];
  const add = async (name: string, d: { migration: Address; deployTx: Hex }, snap: string | null, hs: Record<string, Address>, feeBps: bigint) => {
    scenarios.push({ name, ...d, snapshot: snap, phase: await phaseOf(d.migration), holders: hs, feeBps: Number(feeBps), checkpoints: checkpoints.get(d.migration) ?? [], saleProceeds: saleProceeds.get(d.migration)?.toString() ?? null });
    console.log(`scenario ${name}: ${d.migration} ${scenarios.at(-1)!.phase}`);
  };

  return { rpcUrl, client: client as PublicClient, raw, tx, safeExec, mcall, warp, deploy, open, depositAs, toClaiming, lateClaimAs, add, scenarios, snapshot, holders, H: { H1, H2, H3, H4 }, forkBlock: FORK_BLOCK };
}
