/**
 * The e2e fork (PRD v1.9 §9 tests): arc-anvil on Arc at a recent block, reached through the tools' read-only relay
 * (tools/migrate-checks/scripts/arc-fork-node.ts), with one ArgusMigration per state the page shows. Every migration is the
 * build's own bytecode, owned by the pinned admin Safe on the live Portal 9 line, with real KAIRO and its real pool. The Safe's
 * calls run through its real execTransaction (tools' fork-sim.ts: impersonated owners, approveHash, no key). Holders are real
 * KAIRO holders found on chain, impersonated by the fork (arc-anvil --auto-impersonate). Nothing leaves the local fork.
 *
 *   node --import tsx e2e/fixture.ts <state.json>
 *
 * Writes the state file, prints READY, and keeps the fork up until it gets SIGTERM or its stdin closes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, decodeEventLog, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex } from "viem";
import { startArcFork, stopArcFork } from "../../tools/migrate-checks/scripts/arc-fork-node.js";
import { execThroughSafe } from "../../tools/migrate-checks/src/fork-sim.js";
import { plainCall } from "../../tools/migrate-checks/src/safe-tx.js";
import { snapshotFile, type Entry } from "./merkle";

const here = dirname(fileURLToPath(import.meta.url));
const MIG = JSON.parse(readFileSync(resolve(here, "../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const M = MIG.abi as Abi;

/** A recent block (the prompt asks for one at or after 31,489,000). */
export const FORK_BLOCK = 31_489_000n;
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const PORTAL = getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB");
const SAFE = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
const HOOK_FACTORY = getAddress("0x8033Bba586BE79603cF20AF094ae4b7F21A14aBF");
const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const POSM = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const FEE_WALLET = getAddress("0x00000000000000000000000000000000000fee01");
const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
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
}

async function main() {
  const statePath = process.argv[2];
  if (!statePath) throw new Error("usage: fixture.ts <state.json>");
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set");
  const { rpcUrl, client } = await startArcFork(upstream, FORK_BLOCK);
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
  const candidates: Array<{ address: Address; balance: bigint }> = [];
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
    for (const a of fresh) {
      const [b, code] = await Promise.all([client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [a], blockNumber: FORK_BLOCK }), client.getCode({ address: a, blockNumber: FORK_BLOCK })]);
      if (b > 10n ** 18n && (!code || code === "0x") && !EXCLUDED.has(a)) candidates.push({ address: a, balance: b });
    }
  }
  candidates.sort((x, y) => (x.balance > y.balance ? -1 : 1));
  console.log(`KAIRO holders: ${seen.size} addresses in Transfer logs over blocks ${scannedFrom}-${FORK_BLOCK}; ${candidates.length} hold over 1 KAIRO at block ${FORK_BLOCK} and have no code`);
  for (const c of candidates.slice(0, 8)) console.log(`  ${c.address} ${c.balance}`);
  if (candidates.length < 4) throw new Error("fewer than 4 EOA holders found: n is too small for the scenarios");
  const [H1, H2, H3, H4] = candidates.slice(0, 4);
  const totalSupply = await client.readContract({ address: KAIRO, abi: ERC20, functionName: "totalSupply", blockNumber: FORK_BLOCK });
  const holders = [H1, H2, H3, H4].map((h) => ({ address: h.address, balance: h.balance }));
  const snapshot = (entries: Entry[]) => snapshotFile({ chainId: 5042, token: KAIRO, snapshotBlock: FORK_BLOCK, entries, totalSupply, pool: POOL, positionManager: POSM });
  const rootOf = (text: string) => JSON.parse(text).root as Hex;
  const proofOf = (text: string, who: Address) => (JSON.parse(text).holders as Array<{ address: Address; proof: Hex[] }>).find((h) => h.address === who)!.proof;

  const deploy = async (o: { owner?: Address; deposit?: bigint; claim?: bigint; grace?: bigint } = {}) => {
    const r = await tx(DEPLOYER, null, encodeDeployData({ abi: M, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, POOL, PORTAL, o.owner ?? SAFE, o.deposit ?? 14n * 86_400n, o.claim ?? 90n * 86_400n, 2500, o.grace ?? 30n * 86_400n] }), "deploy");
    return { migration: getAddress(r.contractAddress!), deployTx: r.transactionHash };
  };
  const open = async (migration: Address, text: string) => safeExec(migration, mcall("openDeposits", [rootOf(text), FORK_BLOCK, "ipfs://e2e-proofs"]), "openDeposits");
  const depositAs = async (migration: Address, text: string, h: { address: Address; balance: bigint }, amount: bigint) => {
    await tx(h.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, amount] }), "approve");
    await tx(h.address, migration, mcall("deposit", [amount, h.balance, proofOf(text, h.address)]), "deposit");
  };

  let launchCount = 0;
  /** Steps 5-9 as the Safe runs them: withdraw, sell, 2.5% fee, launch on the live Portal with all the rest as the dev buy, deposit. */
  const toClaiming = async (migration: Address) => {
    await safeExec(migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    const amount = (await client.readContract({ address: migration, abi: M, functionName: "withdrawnAmount" })) as bigint;
    const usdcBefore = await bal(USDC, SAFE);
    await safeExec(KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, amount] }), "approve router");
    await safeExec(ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: SAFE, amountIn: amount, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] }), "sale");
    const proceeds = (await bal(USDC, SAFE)) - usdcBefore;
    const fee = (proceeds * 250n) / 10_000n;
    await safeExec(USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee] }), "fee");
    const net = proceeds - fee;
    const alloc = [10_000, 0, 0, 0] as const;
    const [terms, seed, , launchFee] = await client.readContract({ address: PORTAL, abi: PORTAL_ABI, functionName: "previewTerms", args: [USDC, 100, 100, alloc] });
    const name = `Kairo Reborn E2E ${++launchCount}`;
    const symbol = `KAIRON${launchCount}`;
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
    const rate = (held * 10n ** 18n) / totalDeposited;
    await safeExec(token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, held] }), "approve migration");
    await safeExec(migration, mcall("depositNewToken", [token, held, rate]), "depositNewToken");
    console.log(`  ${migration}: sold ${amount} KAIRO for ${proceeds} raw USDC, fee ${fee}, launched ${symbol} ${token}, deposited ${held} at rateWad ${rate}`);
    return token;
  };

  const scenarios: Scenario[] = [];
  const phaseOf = async (m: Address) => ["Created", "Open", "Withdrawn", "Claiming", "Burned", "Cancelled"][Number(await client.readContract({ address: m, abi: M, functionName: "phase" }))];
  const add = async (name: string, d: { migration: Address; deployTx: Hex }, snap: string | null, hs: Record<string, Address>) => {
    scenarios.push({ name, ...d, snapshot: snap, phase: await phaseOf(d.migration), holders: hs });
    console.log(`scenario ${name}: ${d.migration} ${scenarios.at(-1)!.phase}`);
  };

  // Every migration here uses durations inside ruling V3's bounds (deposit 1-60 days, claim 30-365, grace 7-90): the page runs the
  // tools' full deployment check, which refuses anything else. Time only moves forward on the fork, so the order matters.
  const DAY = 86_400n;
  // Burned: the shortest windows V3 allows, deposited, launched, burned.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 20n);
    await warp(DAY + 1n);
    await toClaiming(d.migration);
    await warp(30n * DAY + 1n);
    await tx(STRANGER, d.migration, mcall("burnAll", []), "burnAll");
    await add("burned", d, snap, { depositor: H1.address });
  }
  // Claiming: H1 and H2 deposited; H3 is in the snapshot and didn't (the late claimer). A 30-day claim window, then 17 days pass,
  // so 13 days are left and the burn warning shows.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 10n);
    await depositAs(d.migration, snap, H2, H2.balance / 2n);
    await warp(DAY + 1n);
    await toClaiming(d.migration);
    await warp(17n * DAY);
    await add("claiming", d, snap, { depositor: H2.address, late: H3.address });
  }
  // Withdrawn: deposits taken by the Safe, nothing launched yet.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await warp(DAY + 1n);
    await safeExec(d.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await add("withdrawn", d, snap, { depositor: H4.address });
  }
  // Cancelled: H4 deposited, then the Safe cancelled.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await safeExec(d.migration, mcall("cancel", []), "cancel");
    await add("cancelled", d, snap, { depositor: H4.address });
  }
  // Open: the 14-day window, nobody has deposited. H1 deposits through the page.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap);
    await add("open", d, snap, { depositor: H1.address });
  }
  // Created: deployed, not opened.
  await add("created", await deploy(), null, {});
  // A genuine ArgusMigration owned by someone other than the pinned Safe: the page must refuse it.
  {
    const snap = snapshot(holders);
    const d = await deploy({ owner: STRANGER });
    await add("wrong-owner", d, snap, { depositor: H1.address });
  }

  const block = await client.getBlockNumber();
  writeFileSync(statePath, JSON.stringify({ rpcUrl, forkBlock: FORK_BLOCK.toString(), headAfterSetup: block.toString(), holders: { H1: H1.address, H2: H2.address, H3: H3.address, H4: H4.address }, stranger: STRANGER, scenarios }, null, 2));
  console.log(`READY ${statePath}`);
  const stop = async () => {
    await stopArcFork();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.stdin.on("end", stop);
  process.stdin.resume();
}

main().catch(async (e) => {
  console.error(`FIXTURE FAILED: ${e instanceof Error ? e.message.replace(/https?:\/\/\S+/g, "<url>") : String(e)}`);
  await stopArcFork();
  process.exit(1);
});

