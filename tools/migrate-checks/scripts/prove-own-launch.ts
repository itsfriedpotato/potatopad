/**
 * Proves ruling Z2 on plan-step10. On a local fork of Arc at the M1.1 pin run by arc-anvil, so Arc's real USDC runs: the Portal 9
 * line from the pinned bytecode, real KAIRO, and real Safes (Arc's own SafeL2 v1.4.1 and v1.3.0 singletons behind proxies from
 * Arc's factory). The Safes execute through execTransaction with the pre-validated signature form, sent by an impersonated
 * owner, so no key exists. Every launch below is a real `launch`.
 *
 * The planner is pointed at this fork as if it were Arc. Everything is sent to the local fork, and ARC_RPC_URL only serves
 * reads to it. Prerequisite: `forge build` in contracts-migrate, and arc-anvil at ~/.arc-foundry/v0.8.0-2/bin (or ARC_ANVIL).
 */
import { withFeeBps } from "./fee-flag.js";
import { step9Args, stubCheckpointAtSale } from "./checkpoint-stub.js";
import { feeOf } from "../src/fee.js";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, decodeFunctionData, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, parseAbi, parseAbiParameters, parseEventLogs, type Abi, type Address, type Hex, type TransactionReceipt } from "viem";
import { LAUNCHED_TOPIC, PORTAL_EVENTS } from "../src/own-launch.js";
import { firstHookSalt } from "../src/build-launch-lib.js";
import { assertWithinGasCap, FORK_TX_GAS } from "../src/fork-sim.js";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
import { TSX_NODE } from "./children.js";
import { readModules } from "../src/safe-modules.js";
import { LIVE_BLOCK, LIVE_SAFE, livePortal9Line, PM, PORTAL, TEAM, USDC, type SendTx } from "./portal9-line.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(contracts, "out", file, `${name}.json`), "utf8"));
const MIG = artifact("ArgusMigration.sol", "ArgusMigration");
const TOKEN_MOCK = artifact("MockERC20.sol", "MockERC20");
const IMPOSTOR = artifact("MockSwapVenues.sol", "MockPortal");
const tmp = mkdtempSync(join(tmpdir(), "own-launch-"));

const PIN = LIVE_BLOCK; // M1.8 (DD2): the live line, at its real addresses
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const HOLDER = getAddress("0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E"); // a real holder, from the W6 review
const USDC_FUNDER = getAddress("0x000000000000000000000000000000000000f00d");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const SIGNER = getAddress("0x00000000000000000000000000000000000051e1");
const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
const SAFE_FACTORY = getAddress("0xa6B71E26C5e0845f74c812102Ca7114b6a896AB2");
const SAFE_L2_141 = getAddress("0x29fcB43b46531BcA003ddC8FCB67FFE91900C762");
const SAFE_L2_130 = getAddress("0x3E5c63644E683549055b9Be8653de26E0B4CD36E");
const SAFE_L2_150 = getAddress("0xEdd160fEBBD92E350D4D398fb636302fccd67C7e");
const SAFE_150 = getAddress("0xFf51A5898e281Db6DfC7855790607438dF2ca44b");
const MULTISEND_CALL_ONLY_150 = getAddress("0xA83c336B20401Af773B6219BA5027174338D1836");
const OPENING_BUY = 47_000_000_000n;
const DEPOSIT_WINDOW = 1_209_600n; // R10-21: the Arc pin (14 days); the planner holds chain 5042 to the deploy script's exact durations
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const LAUNCH_TUPLE = "(string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee)";

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function mint(address,uint256)"]);
const SAFE = parseAbi([
  "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
  "function VERSION() view returns (string)",
  "function getThreshold() view returns (uint256)",
  "function swapOwner(address,address,address)",
]);
const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);
const FACTORY = parseAbi(["function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)", "event ProxyCreation(address proxy, address singleton)"]);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}
let cases = 0;
const pass = (name: string) => {
  cases++;
  console.log(`  ok ${String(cases).padStart(2)}. ${name}`);
};


async function main() {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was proven");
  const { rpcUrl: rpc, client } = await startArcFork(upstream, PIN);
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const send = async (from: Address, to: Address | null, data: Hex, beyondCap = false) => {
    // R9-19: Arc's per-transaction cap, as fork-sim sends, and asserted. `beyondCap` is for the one case below that can't fit in
    // it (two launches in one transaction): it is kept to prove plan-step10's reading, and says so.
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: beyondCap ? "0x1BA8140" : FORK_TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    if (!beyondCap) assertWithinGasCap(receipt);
    return receipt;
  };
  const tx: SendTx = async (from, to, data, what) => {
    const receipt = await send(from, to, data);
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });

  // The plan checks that its head is fresh, and the pin is older than that. So the fork's clock starts at now. Deposit windows
  // then run it ahead of now, which the freshness check allows.
  await raw("evm_setNextBlockTimestamp", [Math.floor(Date.now() / 1000)]);
  await raw("evm_mine", []);
  for (const a of [DEPLOYER, SIGNER, STRANGER, HOLDER]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);
  await raw("anvil_setBalance", [USDC_FUNDER, `0x${(5_000_000n * 10n ** 18n).toString(16)}`]);

  const line = await livePortal9Line({ read: (address, abi, functionName) => client.readContract({ address, abi, functionName } as never) });
  const { portal, hookFactory } = line;
  // The registry's admin is the pinned Safe: a quote is admitted by impersonating it on the fork (no key).
  const admitQuote = (quote: Address) => tx(LIVE_SAFE, line.reg, encodeFunctionData({ abi: parseAbi(["function admitQuote(address,uint8,bool,uint256,uint8)"]), functionName: "admitQuote", args: [quote, 0, true, 1_000_000n, 0] }), `admitQuote ${quote}`);
  // DD3: plan-step10 needs --plan stating the owner Safe's modules: the real Safe's two, which this proof leaves in place.
  const planFile = join(tmp, "plan.json");
  writeFileSync(planFile, JSON.stringify({ allowedModules: await readModules(client, LIVE_SAFE), feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
  pass(`the LIVE Portal 9 line ${portal} at block ${PIN}, on Arc's real PoolManager and USDC`);

  // ---- DD2: the planner takes only the pinned Safe on Arc. Each owner Safe below is therefore the REAL Safe's address, made on this
  // fork into the Safe the case needs: a 1-of-1 Safe owned by SIGNER, on the case's singleton, with its fallback handler. That rewrites
  // the real Safe's owners, threshold, singleton and handler ON THE FORK ONLY (the live rehearsal, rehearse-live.ts, changes none of
  // them). Its proxy code, nonce and modules stay. Strangers' Safes, and the nested case's parent, are fresh Safes from Arc's factory.
  const OWNERS_SLOT = 2n;
  const HANDLER_SLOT = "0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5" as Hex;
  const SENTINEL = getAddress("0x0000000000000000000000000000000000000001");
  const word = (v: bigint) => `0x${v.toString(16).padStart(64, "0")}` as Hex;
  const ownerSlot = (o: Address) => keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [o, OWNERS_SLOT]));
  const setSlot = (slot: Hex, v: bigint) => raw("anvil_setStorageAt", [LIVE_SAFE, slot, word(v)]);
  const newSafe = async (singleton: Address, fallbackHandler: Address = ZERO) => {
    const owners = await client.readContract({ address: LIVE_SAFE, abi: parseAbi(["function getOwners() view returns (address[])"]), functionName: "getOwners" });
    for (const o of [SENTINEL, ...owners]) await setSlot(ownerSlot(getAddress(o)), 0n);
    await setSlot(ownerSlot(SENTINEL), BigInt(SIGNER));
    await setSlot(ownerSlot(SIGNER), BigInt(SENTINEL));
    await setSlot(word(3n), 1n); // ownerCount
    await setSlot(word(4n), 1n); // threshold
    await setSlot(word(0n), BigInt(singleton));
    await setSlot(HANDLER_SLOT, BigInt(fallbackHandler));
    const got = await client.readContract({ address: LIVE_SAFE, abi: parseAbi(["function getOwners() view returns (address[])"]), functionName: "getOwners" });
    assert(got.length === 1 && getAddress(got[0]) === SIGNER, "the pinned Safe wasn't made 1-of-1 SIGNER on the fork");
    return LIVE_SAFE;
  };
  // ---- strangers' Safes, from Arc's own singletons and factory
  let saltNonce = 0n;
  const newStrangerSafe = async (singleton: Address, fallbackHandler: Address = ZERO) => {
    const initializer = encodeFunctionData({ abi: SAFE, functionName: "setup", args: [[SIGNER], 1n, ZERO, "0x", fallbackHandler, ZERO, 0n, ZERO] });
    const r = await tx(SIGNER, SAFE_FACTORY, encodeFunctionData({ abi: FACTORY, functionName: "createProxyWithNonce", args: [singleton, initializer, saltNonce++] }), "create a Safe");
    const [created] = parseEventLogs({ abi: FACTORY, eventName: "ProxyCreation", logs: r.logs });
    return getAddress(created.args.proxy);
  };
  /** The pre-validated form: r is the owner, v is 1, and msg.sender must be that owner. That is why no key is involved. */
  const preValidated = (signer: Address) => concatHex([`0x${signer.slice(2).padStart(64, "0")}`, `0x${"0".repeat(64)}`, "0x01"]);
  const execData = (to: Address, data: Hex, safeTxGas = 0n, signer: Address = SIGNER) => encodeFunctionData({ abi: SAFE, functionName: "execTransaction", args: [to, 0n, data, 0, safeTxGas, 0n, 0n, ZERO, ZERO, preValidated(signer)] });
  const safeExec = (safe: Address, to: Address, data: Hex, what: string) => tx(SIGNER, safe, execData(to, data), what);

  // ---- launching
  const alloc = [10_000, 0, 0, 0] as const;
  const minted = new Set<string>();
  const prepareLaunch = async (launcher: Address, quote: Address, symbol: string, o: { payoutWallet?: Address; recipient?: Address; deadline?: bigint; devLock?: { lockBps: number; firstUnlockAfter: number; interval: number; count: number }; openingBuy?: bigint; sellTax?: number } = {}) => {
    const name = "Kairo Reborn";
    const sellTax = o.sellTax ?? 100;
    let tokenSalt: Hex = "0x";
    let token: Address = ZERO;
    for (let i = 0n; ; i++) {
      tokenSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256,address"), [symbol, i, launcher]));
      token = await client.readContract({ address: portal, abi: PORTAL, functionName: "predictToken", args: [launcher, tokenSalt, name, symbol] });
      if (!minted.has(token)) break;
    }
    minted.add(token);
    const partsSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,string,address"), ["parts", symbol, launcher]));
    const [terms, seed] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [quote, 100, sellTax, alloc] });
    const initHash = await client.readContract({ address: portal, abi: PORTAL, functionName: "hookInitCodeHash", args: [launcher, partsSalt, quote, 100, sellTax] });
    const { hookSalt } = firstHookSalt(hookFactory, initHash);
    const head = await client.getBlock();
    const params = { name, symbol, tokenSalt, hookSalt, partsSalt, buyTaxBps: 100, sellTaxBps: sellTax, alloc, quote, payout: { mode: 0, wallet: o.payoutWallet ?? TEAM, split: [], provider: `0x${"0".repeat(64)}` as Hex, subject: 0n }, snipeList: [], openingBuyQuote: o.openingBuy ?? OPENING_BUY, openingBuyRecipient: o.recipient ?? launcher, minTokensOut: 1n, devLock: o.devLock ?? { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: o.deadline ?? head.timestamp + 86_400n * 10n, maxLaunchFee: 0n } as const;
    const data = encodeFunctionData({ abi: PORTAL, functionName: "launch", args: [params as never] });
    return { token, data, seed, params };
  };
  const fundUsdc = (to: Address, amount: bigint) => tx(USDC_FUNDER, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [to, amount] }), "fund USDC");

  /** A real migration owned by `safe`, past withdrawDeposits, with a real holder's KAIRO deposited through the real path. */
  const heldAtPin = await balance(KAIRO, HOLDER);
  assert(heldAtPin > 0n, "the holder from the W6 review holds no KAIRO at this block");
  const migInfo = new Map<Address, { safe: Address; deployTx: Hex; saleTx: Hex }>();
  type Exec = (to: Address, data: Hex, what: string) => Promise<TransactionReceipt>;
  const newMigration = async (safe: Address, o: { exec?: Exec; claimDuration?: bigint; holder?: Address } = {}) => {
    const exec: Exec = o.exec ?? ((to, data, what) => safeExec(safe, to, data, what));
    const holder = o.holder ?? HOLDER;
    const deployed = await tx(DEPLOYER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, safe, DEPOSIT_WINDOW, o.claimDuration ?? 90n * 86400n, 2500, 30n * 86400n] }), "deploy the migration");
    const mig = getAddress(deployed.contractAddress!);
    const M = MIG.abi as Abi;
    const mcall = (name: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
    const held = await balance(KAIRO, holder);
    const deposit = o.holder ? held : held / 8n;
    // Two leaves would need a sibling, and the proof is about the launch: a single leaf is a real Merkle root with an empty proof.
    const leaf = keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [holder, held])));
    await exec(mig, mcall("openDeposits", [leaf, PIN, "proof"]), "openDeposits");
    await tx(holder, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, deposit] }), "approve KAIRO");
    await tx(holder, mig, mcall("deposit", [deposit, held, []]), "deposit");
    await raw("evm_increaseTime", [Number(DEPOSIT_WINDOW) + 1]);
    await raw("evm_mine", []);
    await exec(mig, mcall("withdrawDeposits", [safe]), "withdrawDeposits");
    // Step 6: the sale, through the real router and pool.
    await exec(KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, deposit] }), "approve the router");
    const sale = await exec(ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: safe, amountIn: deposit, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "sell");
    migInfo.set(mig, { safe, deployTx: deployed.transactionHash, saleTx: sale.transactionHash });
    return { mig, mcall, deposit };
  };

  // Y7: chain 5042's plan needs the Portal's admin Safe to be the owner. This proof has many Safes and one line, so the immutable
  // in LineControl's code is rewritten to each plan's Safe. The refusal is proved below by not doing it.
  const setLineSafe = async (safe: Address) => {
    const code = (await client.getCode({ address: line.lineControl }))!;
    // Read each time: an evm_revert restores the code too.
    const from = (await client.readContract({ address: line.lineControl, abi: parseAbi(["function safe() view returns (address)"]), functionName: "safe" })).slice(2).toLowerCase();
    assert(code.toLowerCase().includes(from), "LineControl's safe isn't in its code");
    await raw("anvil_setCode", [line.lineControl, code.toLowerCase().replaceAll(from, safe.slice(2).toLowerCase())]);
  };
  const planner = async (args: string[], o: { keepLineSafe?: boolean } = {}) => {
    if (!o.keepLineSafe) await setLineSafe(getAddress(args[args.indexOf("--safe") + 1]));
    const full = args.includes("--preflight") || args.includes("--plan") ? args : [...args, "--plan", planFile];
    // R9-18: the tools refuse a head over 60 s old; an empty block stamped now first (toNow), as Arc always has a recent one.
    await toNow();
    // HH3: the sale-block checkpoint step 9 needs, as a stub on this fork (checkpoint-stub.ts).
    { const s9 = step9Args(full); if (s9) stubCheckpointAtSale(rpc, s9.migration, s9.saleTx); }
    const r = spawnSync(process.execPath, [...TSX_NODE, "src/plan-step10.ts", ...withFeeBps("plan-step10", full)], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
    return r;
  };
  const planArgs = (mig: Address, token: Address, held: bigint, launchTx: Hex) => {
    const info = migInfo.get(mig)!;
    return ["--migration", mig, "--new-token", token, "--new-tokens-held", held.toString(), "--safe", info.safe, "--portal", portal, "--migration-deploy-tx", info.deployTx, "--sale-tx", info.saleTx, "--launch-tx", launchTx];
  };
  const refused = (r: Awaited<ReturnType<typeof planner>>, code: string, what: string) => assert(r.status === 2 && r.stderr.includes(`Z2 ${code}`), `${what}: exit ${r.status}, ${r.stderr}${r.stdout}`);
  const toNow = async () => {
    await raw("evm_setNextBlockTimestamp", [Math.max(Number((await client.getBlock()).timestamp) + 1, Math.floor(Date.now() / 1000))]);
    await raw("evm_mine", []);
  };

  // ---- the Safe's own launch, on each Safe version a real Portal 9 admin Safe might be (O6 is still open)
  const runs: Array<{ version: string; safe: Address; mig: Address; token: Address; held: bigint; launch: TransactionReceipt }> = [];
  for (const singleton of [SAFE_L2_141, SAFE_L2_130, SAFE_L2_150]) {
    const safe = await newSafe(singleton);
    const version = await client.readContract({ address: safe, abi: SAFE, functionName: "VERSION" });
    const { mig } = await newMigration(safe);
    const { token, data, seed } = await prepareLaunch(safe, USDC, version.replaceAll(".", ""));
    await fundUsdc(safe, OPENING_BUY + seed);
    await safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + seed] }), "approve the Portal");
    const launch = await safeExec(safe, portal, data, "the Safe's launch");
    const log = launch.logs.find((l) => getAddress(l.address) === portal && l.topics[0] === LAUNCHED_TOPIC);
    assert(log, "no Launched event in the real launch: the event signature in own-launch.ts is wrong");
    const [event] = parseEventLogs({ abi: PORTAL_EVENTS, eventName: "Launched", logs: [log] });
    assert(getAddress(event.args.launcher) === safe && getAddress(event.args.creator) === TEAM, "launcher and creator aren't what src/ArgusV6Portal.sol:194 says");
    const held = await balance(token, safe);
    runs.push({ version, safe, mig, token, held, launch });
    console.log(`  Safe v${version} ${safe}: launched ${token}, launcher ${event.args.launcher}, creator ${event.args.creator}, Safe holds ${(held * 10_000n) / 10n ** 27n} bps of supply`);
  }
  const own = runs[0];

  // ---- a stranger's look-alike, delivered to our Safe so that everything except Z2 is satisfied
  const lookAlike = await prepareLaunch(STRANGER, USDC, "LOOK", { recipient: own.safe });
  await fundUsdc(STRANGER, OPENING_BUY + lookAlike.seed);
  await tx(STRANGER, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + lookAlike.seed] }), "stranger's approve");
  const lookAlikeTx = await tx(STRANGER, portal, lookAlike.data, "the stranger's launch");
  const lookAlikeHeld = await balance(lookAlike.token, own.safe);
  assert(lookAlikeHeld > 0n, "the look-alike's tokens should sit in the Safe");

  // ---- a stranger's Safe naming our Safe as the payout wallet: the event's creator is then our Safe (AF-101, AF-121)
  const strangerSafe = await newStrangerSafe(SAFE_L2_141);
  const posing = await prepareLaunch(strangerSafe, USDC, "POSE", { payoutWallet: own.safe, recipient: own.safe });
  await fundUsdc(strangerSafe, OPENING_BUY + posing.seed);
  await safeExec(strangerSafe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + posing.seed] }), "approve");
  const posingTx = await safeExec(strangerSafe, portal, posing.data, "the posing launch");
  const [posingEvent] = parseEventLogs({ abi: PORTAL_EVENTS, eventName: "Launched", logs: posingTx.logs.filter((l) => getAddress(l.address) === portal) });
  assert(getAddress(posingEvent.args.creator) === own.safe && getAddress(posingEvent.args.launcher) === strangerSafe, "the posing launch should name our Safe as creator");

  // ---- our Safe's launch on a non-USDC quote
  const otherQuote = getAddress((await tx(DEPLOYER, null, encodeDeployData({ abi: TOKEN_MOCK.abi, bytecode: TOKEN_MOCK.bytecode.object, args: [6, 0n] }), "another quote")).contractAddress!);
  await admitQuote(otherQuote);
  const nonUsdc = await prepareLaunch(own.safe, otherQuote, "NUSD");
  await tx(DEPLOYER, otherQuote, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [own.safe, OPENING_BUY + nonUsdc.seed] }), "fund the other quote");
  await safeExec(own.safe, otherQuote, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + nonUsdc.seed] }), "approve the other quote");
  const nonUsdcTx = await safeExec(own.safe, portal, nonUsdc.data, "the Safe's launch on another quote");

  // ---- failed launches. The launch is real calldata with an expired deadline, so the Portal itself refuses.
  const expired = await prepareLaunch(own.safe, USDC, "DEAD", { deadline: 1n });
  const outerRevert = await send(SIGNER, own.safe, execData(portal, expired.data));
  assert(outerRevert.status === "reverted", "safeTxGas 0 and a failing call should revert the Safe's transaction");
  const innerFail = await send(SIGNER, own.safe, execData(portal, expired.data, 3_000_000n));
  assert(innerFail.status === "success", "a nonzero safeTxGas should let the outer transaction succeed");

  // ---- an impostor: the same event from a contract that isn't the Portal, with our Safe as the launcher, executed by our Safe
  const impostor = getAddress((await tx(DEPLOYER, null, encodeDeployData({ abi: IMPOSTOR.abi, bytecode: IMPOSTOR.bytecode.object, args: [PM] }), "impostor")).contractAddress!);
  const impostorTx = await safeExec(own.safe, impostor, encodeFunctionData({ abi: IMPOSTOR.abi as Abi, functionName: "announceLaunch", args: [lookAlike.token, USDC, getAddress("0x00000000000000000000000000000000000028ec"), own.safe, own.safe, lookAlikeHeld] } as never), "impostor's event");

  const launchAsSafe = async (symbol: string, o: Parameters<typeof prepareLaunch>[3] = {}) => {
    const safe = await newSafe(SAFE_L2_141);
    const { mig } = await newMigration(safe);
    const p = await prepareLaunch(safe, USDC, symbol, o);
    await fundUsdc(safe, OPENING_BUY + p.seed);
    await safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + p.seed] }), "approve");
    const launch = await safeExec(safe, portal, p.data, "launch");
    return { safe, mig, token: p.token, launch };
  };

  // ---- round 1 M-1: a dev lock, and tokens walking out after the launch
  const locked = await launchAsSafe("LOCK", { devLock: { lockBps: 2000, firstUnlockAfter: 31_536_000, interval: 0, count: 1 } });
  const walked = await launchAsSafe("WALK");
  const walkedFull = await balance(walked.token, walked.safe);
  await safeExec(walked.safe, walked.token, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, walkedFull / 5n] }), "tokens walk out");

  // ---- round 1 M-3: a stranger relays launchWithPermit on the Safe's ERC-1271 approval, bundled through Safe's public
  // MultiSendCallOnly with an unrelated pending Safe transaction, so an ExecutionSuccess from the Safe follows the launch.
  const HANDLER = getAddress("0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99");
  const SIGN_LIB = getAddress("0xd53cd0aB83D845Ac265BE939c57F53AD838012c9");
  const MULTISEND_CALL_ONLY = getAddress("0x40A2aCCbd92BCA938b02010E17A5b8929b49130D");
  const relaySafe = await newSafe(SAFE_L2_141, HANDLER);
  const relayMigration = await newMigration(relaySafe);
  const relayed = await prepareLaunch(relaySafe, USDC, "RELAY");
  const relayTotal = OPENING_BUY + relayed.seed;
  await fundUsdc(relaySafe, relayTotal);
  const paramsType = parseAbiParameters("(string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee)");
  const launchTypehash = keccak256(new TextEncoder().encode("ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)"));
  const digest = keccak256(encodeAbiParameters(parseAbiParameters("bytes32,uint256,address,bytes32,address,uint256,uint256"), [launchTypehash, 5042n, portal, keccak256(encodeAbiParameters(paramsType, [relayed.params as never])), relaySafe, relayTotal, relayed.params.deadline]));
  const domain = await client.readContract({ address: USDC, abi: parseAbi(["function DOMAIN_SEPARATOR() view returns (bytes32)"]), functionName: "DOMAIN_SEPARATOR" });
  const receiveTypehash = "0xd099cc98ef71107a616c4f0f941f04c322d8e254fe26b3c6668db87aae413de8" as Hex;
  const usdcHash = keccak256(concatHex(["0x1901", domain, keccak256(encodeAbiParameters(parseAbiParameters("bytes32,address,address,uint256,uint256,uint256,bytes32"), [receiveTypehash, relaySafe, portal, relayTotal, 0n, relayed.params.deadline, digest]))]));
  const opExec = (to: Address, data: Hex, op: number) => encodeFunctionData({ abi: SAFE, functionName: "execTransaction", args: [to, 0n, data, op, 0n, 0n, 0n, ZERO, ZERO, preValidated(SIGNER)] });
  await tx(SIGNER, relaySafe, opExec(SIGN_LIB, encodeFunctionData({ abi: parseAbi(["function signMessage(bytes)"]), functionName: "signMessage", args: [encodeAbiParameters(parseAbiParameters("bytes32"), [usdcHash])] }), 1), "signMessage");
  const SAFE2 = parseAbi(["function nonce() view returns (uint256)", "function getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256) view returns (bytes32)", "function approveHash(bytes32)"]);
  const pendingData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [STRANGER, 0n] });
  const relayNonce = await client.readContract({ address: relaySafe, abi: SAFE2, functionName: "nonce" });
  const pendingHash = await client.readContract({ address: relaySafe, abi: SAFE2, functionName: "getTransactionHash", args: [USDC, 0n, pendingData, 0, 0n, 0n, 0n, ZERO, ZERO, relayNonce] });
  await tx(SIGNER, relaySafe, encodeFunctionData({ abi: SAFE2, functionName: "approveHash", args: [pendingHash] }), "approveHash");
  const relayAbi = parseAbi([`function launchWithPermit(${LAUNCH_TUPLE} p,(address signer,uint256 nonce,bytes signature) d) returns (address)`, "function multiSend(bytes)"]);
  const relayLeg = encodeFunctionData({ abi: relayAbi, functionName: "launchWithPermit", args: [relayed.params as never, { signer: relaySafe, nonce: 0n, signature: "0x" }] });
  const encodeLeg = (to: Address, data: Hex) => concatHex(["0x00", to, `0x${"0".repeat(64)}`, `0x${((data.length - 2) / 2).toString(16).padStart(64, "0")}`, data]);
  const relayedTx = await tx(STRANGER, MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(portal, relayLeg), encodeLeg(relaySafe, opExec(USDC, pendingData, 0))])] }), "the relayed bundle");

  // ---- the batched route that must keep working: approve and launch in one Safe execution, through a real MultiSendCallOnly
  const batchSafe = await newSafe(SAFE_L2_141);
  const batchMigration = await newMigration(batchSafe);
  const batched = await prepareLaunch(batchSafe, USDC, "BATCH");
  await fundUsdc(batchSafe, OPENING_BUY + batched.seed);
  const batchTx = await tx(SIGNER, batchSafe, opExec(MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + batched.seed] })), encodeLeg(portal, batched.data)])] }), 1), "the Safe's batched launch");

  // ---- round 1 M-2: a stranger's clone of a real migration, answering every getter
  const cloneOf = runs[1];
  const clone = getAddress((await tx(STRANGER, null, concatHex(["0x3d602d80600a3d3981f3363d3d373d3d3d363d73", cloneOf.mig, "0x5af43d82803e903d91602b57fd5bf3"]), "clone")).contractAddress!);
  const cloneDeploy = (await client.getBlock({ includeTransactions: true })).transactions[0];
  for (let i = 0n; i < 64n; i++) {
    const slot = `0x${i.toString(16).padStart(64, "0")}` as Hex;
    const v = await client.getStorageAt({ address: cloneOf.mig, slot });
    if (v && BigInt(v) !== 0n) await raw("anvil_setStorageAt", [clone, slot, v]);
  }
  migInfo.set(clone, { safe: cloneOf.safe, deployTx: cloneDeploy.hash, saleTx: migInfo.get(cloneOf.mig)!.saleTx });

  // ---- round 2 H-1: the pinned runtime deployed by hand-written init code that writes owner, phase, totals and deposited[attacker]
  const forgeFrom = runs[0];
  const storage: Array<[bigint, bigint]> = [];
  for (let i = 0n; i < 64n; i++) {
    const v = await client.getStorageAt({ address: forgeFrom.mig, slot: `0x${i.toString(16).padStart(64, "0")}` as Hex });
    if (v && BigInt(v) !== 0n) storage.push([i, BigInt(v)]);
  }
  let depositedSlot: bigint | undefined;
  for (let i = 0n; i < 64n && depositedSlot === undefined; i++) {
    const v = await client.getStorageAt({ address: forgeFrom.mig, slot: keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [HOLDER, i])) });
    if (v && BigInt(v) !== 0n) depositedSlot = i;
  }
  assert(depositedSlot !== undefined, "the deposited mapping wasn't found");
  const forgedTotal = (await client.readContract({ address: forgeFrom.mig, abi: MIG.abi as Abi, functionName: "totalDeposited" } as never)) as bigint;
  storage.push([BigInt(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [STRANGER, depositedSlot]))), forgedTotal]);
  const runtime = (await client.getCode({ address: forgeFrom.mig }))!;
  const stores = storage.map(([k, v]) => `7f${v.toString(16).padStart(64, "0")}7f${k.toString(16).padStart(64, "0")}55`).join("");
  const h2 = (n: number) => n.toString(16).padStart(4, "0");
  const runtimeLength = (runtime.length - 2) / 2;
  const forgedInit = `0x${stores}61${h2(runtimeLength)}61${h2(stores.length / 2 + 17)}61000039${"61" + h2(runtimeLength)}610000f3${runtime.slice(2)}` as Hex;
  const forgedDeploy = await tx(STRANGER, null, forgedInit, "forge");
  const forged = getAddress(forgedDeploy.contractAddress!);
  assert((await client.readContract({ address: forged, abi: MIG.abi as Abi, functionName: "phase" } as never)) === 2 && getAddress((await client.readContract({ address: forged, abi: MIG.abi as Abi, functionName: "owner" } as never)) as Address) === forgeFrom.safe, "the forgery should look Withdrawn and owned by the Safe");
  migInfo.set(forged, { safe: forgeFrom.safe, deployTx: forgedDeploy.transactionHash, saleTx: migInfo.get(forgeFrom.mig)!.saleTx });

  // ---- round 2 M-1: a batch that sends the sale's USDC away beside the launch
  const legsSafe = await newSafe(SAFE_L2_141);
  const legsMigration = await newMigration(legsSafe);
  const legsLaunch = await prepareLaunch(legsSafe, USDC, "LEGS");
  await fundUsdc(legsSafe, OPENING_BUY + legsLaunch.seed + 1_000_000n);
  const legsTx = await tx(SIGNER, legsSafe, opExec(MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + legsLaunch.seed] })), encodeLeg(portal, legsLaunch.data), encodeLeg(USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 1_000_000n] }))])] }), 1), "the batch with an extra leg");

  // ---- round 2 M-2: legitimate shapes a Safe might really use. The owner's own signer is a Safe, and a batch executor.
  const child = await newSafe(SAFE_L2_141);
  const parent = await newStrangerSafe(SAFE_L2_141);
  await safeExec(child, child, encodeFunctionData({ abi: SAFE, functionName: "swapOwner", args: ["0x0000000000000000000000000000000000000001", SIGNER, parent] }), "make the parent the owner");
  const viaParent: Exec = (to, data, what) => tx(SIGNER, parent, execData(child, execData(to, data, 0n, parent)), what);
  const nestedMigration = await newMigration(child, { exec: viaParent });
  const nested = await prepareLaunch(child, USDC, "NEST");
  await fundUsdc(child, OPENING_BUY + nested.seed);
  await viaParent(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + nested.seed] }), "approve");
  const nestedTx = await viaParent(portal, nested.data, "the nested launch");
  // Back to SIGNER, so the cases after this one execute as before (the planner reads the owners at its own block).
  await viaParent(child, encodeFunctionData({ abi: SAFE, functionName: "swapOwner", args: ["0x0000000000000000000000000000000000000001", parent, SIGNER] }), "SIGNER back as the owner");

  const executed = await newSafe(SAFE_L2_141);
  const executedMigration = await newMigration(executed);
  const viaExecutor = await prepareLaunch(executed, USDC, "EXEC");
  await fundUsdc(executed, OPENING_BUY + viaExecutor.seed);
  const execApprove = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + viaExecutor.seed] });
  const execNonce = await client.readContract({ address: executed, abi: SAFE2, functionName: "nonce" });
  for (const [to, data, nonce] of [[USDC, execApprove, execNonce], [portal, viaExecutor.data, execNonce + 1n]] as const) {
    const h = await client.readContract({ address: executed, abi: SAFE2, functionName: "getTransactionHash", args: [to, 0n, data, 0, 0n, 0n, 0n, ZERO, ZERO, nonce] });
    await tx(SIGNER, executed, encodeFunctionData({ abi: SAFE2, functionName: "approveHash", args: [h] }), "approveHash");
  }
  const executorTx = await tx(STRANGER, MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(executed, execData(USDC, execApprove)), encodeLeg(executed, execData(portal, viaExecutor.data))])] }), "the batch executor");

  // ---- round 3 M-1: a stranger bundles his own launch, or a 1 KAIRO swap, beside the Safe's signed transaction. And a non-L2 Safe wrapped.
  const griefSafe = await newSafe(SAFE_L2_141);
  const griefMigration = await newMigration(griefSafe);
  const griefLaunch = await prepareLaunch(griefSafe, USDC, "GRIEF");
  await fundUsdc(griefSafe, OPENING_BUY + griefLaunch.seed);
  await safeExec(griefSafe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + griefLaunch.seed] }), "approve");
  const griefNonce = await client.readContract({ address: griefSafe, abi: SAFE2, functionName: "nonce" });
  await tx(SIGNER, griefSafe, encodeFunctionData({ abi: SAFE2, functionName: "approveHash", args: [await client.readContract({ address: griefSafe, abi: SAFE2, functionName: "getTransactionHash", args: [portal, 0n, griefLaunch.data, 0, 0n, 0n, 0n, ZERO, ZERO, griefNonce] })] }), "approveHash");
  const noise = await prepareLaunch(MULTISEND_CALL_ONLY, USDC, "NOISE", { recipient: STRANGER, openingBuy: 0n });
  await tx(USDC_FUNDER, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [MULTISEND_CALL_ONLY, noise.seed] }), "fund the noise");
  // Two launches in one transaction need more than Arc's 16,777,216 gas (one launch alone measures about 11.4M), so on Arc this
  // bundle can't happen. It is still sent, with 29M gas on the fork, to prove plan-step10 reads a launch beside a stranger's.
  const griefedTx = await (async () => {
    const [from, to, data] = [STRANGER, MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, noise.seed] })), encodeLeg(portal, noise.data), encodeLeg(griefSafe, execData(portal, griefLaunch.data))])] })] as const;
    const r = await send(from, to, data, true);
    assert(r.status === "success", "the griefed launch reverted");
    console.log(`  note: the griefed bundle used ${r.gasUsed} gas, over Arc's ${FORK_TX_GAS} cap: it cannot happen on Arc, and is kept to prove the planner`);
    return r;
  })();

  const plainSafe = await newSafe(SAFE_150);
  const plainMigration = await newMigration(plainSafe);
  const plainLaunch = await prepareLaunch(plainSafe, USDC, "PLAIN");
  await fundUsdc(plainSafe, OPENING_BUY + plainLaunch.seed);
  await safeExec(plainSafe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + plainLaunch.seed] }), "approve");
  const plainNonce = await client.readContract({ address: plainSafe, abi: SAFE2, functionName: "nonce" });
  await tx(SIGNER, plainSafe, encodeFunctionData({ abi: SAFE2, functionName: "approveHash", args: [await client.readContract({ address: plainSafe, abi: SAFE2, functionName: "getTransactionHash", args: [portal, 0n, plainLaunch.data, 0, 0n, 0n, 0n, ZERO, ZERO, plainNonce] })] }), "approveHash");
  const plainWrapped = await tx(STRANGER, MULTISEND_CALL_ONLY, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [encodeLeg(plainSafe, execData(portal, plainLaunch.data))] }), "the wrapped non-L2 launch");

  // ---- round 3 M-2: a v1.5.0 SafeL2 batching through v1.5.0's MultiSendCallOnly
  const v15Safe = await newSafe(SAFE_L2_150);
  const v15Migration = await newMigration(v15Safe);
  const v15Launch = await prepareLaunch(v15Safe, USDC, "VFIVE");
  await fundUsdc(v15Safe, OPENING_BUY + v15Launch.seed);
  const v15Tx = await tx(SIGNER, v15Safe, opExec(MULTISEND_CALL_ONLY_150, encodeFunctionData({ abi: relayAbi, functionName: "multiSend", args: [concatHex([encodeLeg(USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + v15Launch.seed] })), encodeLeg(portal, v15Launch.data)])] }), 1), "the v1.5.0 batch");

  // ---- round 2 M-2: a launch that already happened on other terms, and M-3: a claim window under ruling V3
  const taxed = await launchAsSafe("TAX", { sellTax: 200 });
  const shortClaim = await newSafe(SAFE_L2_141);
  const shortClaimMigration = await newMigration(shortClaim, { claimDuration: 86_400n });

  await toNow();
  const head = await client.getBlock();
  console.log(`head moved to block ${head.number}, timestamp ${head.timestamp}. Planning against it.\n`);

  // ---- 1. the Safe's own launch passes, on both Safe versions, and what it prints really works
  for (const run of runs) {
    const out = join(tmp, `plan-${run.version}.json`);
    const r = await planner([...planArgs(run.mig, run.token, run.held, run.launch.transactionHash), "--json", out]);
    assert(r.status === 0, `the Safe's own launch was refused: exit ${r.status}, ${r.stderr}${r.stdout}`);
    assert(/PLAN OK: 12 of 12/.test(r.stdout), "expected twelve fork checks, both Safe executions among them (M1.7 Q5; HH5: lateTotal and the late reserve)");
    for (const text of [run.launch.transactionHash, `block ${run.launch.blockNumber}`, run.safe, portal, run.token, USDC]) assert(r.stdout.includes(text), `the evidence doesn't print ${text}`);
    const plan = JSON.parse(readFileSync(out, "utf8"));
    assert(plan.launchedToken === run.token && plan.launchTx === run.launch.transactionHash && plan.portal === portal && plan.launchQuote === USDC, "JSON evidence");
    // M1.7 Q5: the printed safeTxHashes are this real Safe's own, at its nonce and the next.
    const safeNonce = await client.readContract({ address: run.safe, abi: SAFE2, functionName: "nonce" });
    const safeHash = (to: Address, data: Hex, nonce: bigint) => client.readContract({ address: run.safe, abi: SAFE2, functionName: "getTransactionHash", args: [to, 0n, data, 0, 0n, 0n, 0n, ZERO, ZERO, nonce] });
    assert(plan.safeNonce === safeNonce.toString() && plan.approveSafeTxHash === (await safeHash(run.token, plan.approveData, safeNonce)) && plan.depositSafeTxHash === (await safeHash(run.mig, plan.depositData, safeNonce + 1n)), "M1.7 Q5: the printed safeTxHashes aren't the real Safe's own");
    const decoded = decodeFunctionData({ abi: MIG.abi as Abi, data: plan.depositData as Hex });
    assert(decoded.functionName === "depositNewToken" && decoded.args?.[0] === run.token, "printed calldata names another token");
    const snap = (await raw("evm_snapshot", [])) as Hex;
    await safeExec(run.safe, run.token, plan.approveData, "printed approve");
    await safeExec(run.safe, run.mig, plan.depositData, "printed depositNewToken");
    const read = <T>(functionName: string) => client.readContract({ address: run.mig, abi: MIG.abi as Abi, functionName } as never) as Promise<T>;
    assert((await read<number>("phase")) === 3 && getAddress(await read<Address>("newToken")) === run.token && (await balance(run.token, run.safe)) === 0n, "the printed calldata didn't do what it said");
    await raw("evm_revert", [snap]);
    pass(`Safe v${run.version}'s own launch: exit 0, 9 fork checks, the evidence printed, and the printed calldata executed through the real Safe`);
  }
  const { mig, safe, token, held, launch } = own;

  // ---- 2. a look-alike by another address
  const snapA = (await raw("evm_snapshot", [])) as Hex;
  const M = MIG.abi as Abi;
  await safeExec(safe, lookAlike.token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, lookAlikeHeld] }), "approve the look-alike");
  const accepted = await send(SIGNER, safe, execData(mig, encodeFunctionData({ abi: M, functionName: "depositNewToken", args: [lookAlike.token, lookAlikeHeld, (lookAlikeHeld * 10n ** 18n) / (await client.readContract({ address: mig, abi: M, functionName: "totalDeposited" } as never) as bigint)] } as never)));
  assert(accepted.status === "success" && (await client.readContract({ address: mig, abi: M, functionName: "phase" } as never)) === 3, "the contract was meant to accept the look-alike: that is why Z2 exists");
  await raw("evm_revert", [snapA]);
  pass("the danger is real: called by hand, the contract accepts the look-alike and goes to Claiming for good");
  refused(await planner(planArgs(mig, lookAlike.token, lookAlikeHeld, lookAlikeTx.transactionHash)), "LAUNCHER_NOT_OWNER", "look-alike");
  pass("a look-alike USDC-quoted launch by another address, delivered to the Safe: refused, LAUNCHER_NOT_OWNER");
  refused(await planner(planArgs(mig, posing.token, await balance(posing.token, safe), posingTx.transactionHash)), "LAUNCHER_NOT_OWNER", "posing");
  pass("a stranger's Safe naming our Safe as creator of record, with its own ExecutionSuccess: refused, LAUNCHER_NOT_OWNER");

  // ---- 3. the Safe's own launch paired with a different token
  refused(await planner(planArgs(mig, lookAlike.token, lookAlikeHeld, launch.transactionHash)), "TOKEN_MISMATCH", "paired with the look-alike");
  pass("the Safe's own launch transaction paired with a different token: refused, TOKEN_MISMATCH");
  refused(await planner(planArgs(mig, token, held, lookAlikeTx.transactionHash)), "TOKEN_MISMATCH", "the other way round");
  pass("the Safe's token paired with the stranger's launch transaction: refused, TOKEN_MISMATCH");
  refused(await planner(planArgs(mig, runs[1].token, 0n, launch.transactionHash)), "TOKEN_MISMATCH", "another of the Safes' tokens");
  pass("the launch transaction of a different token, which a Safe did launch: refused, TOKEN_MISMATCH");

  // ---- 4. a failed launch transaction
  refused(await planner(planArgs(mig, expired.token, 0n, outerRevert.transactionHash)), "TX_FAILED", "reverted");
  pass("a launch transaction that reverted: refused, TX_FAILED");
  refused(await planner(planArgs(mig, expired.token, 0n, innerFail.transactionHash)), "SAFE_EXECUTION_FAILED", "failed inside");
  pass("a launch that failed inside the Safe while the outer transaction succeeded: refused, SAFE_EXECUTION_FAILED");

  // ---- 5. a launch by the Safe on a non-USDC quote
  refused(await planner(planArgs(mig, nonUsdc.token, await balance(nonUsdc.token, safe), nonUsdcTx.transactionHash)), "QUOTE_NOT_USDC", "non-USDC");
  pass("a launch by the Safe on a non-USDC quote: refused, QUOTE_NOT_USDC");

  // ---- beyond the five
  refused(await planner(planArgs(mig, lookAlike.token, lookAlikeHeld, impostorTx.transactionHash)), "NO_LAUNCH_EVENT", "impostor");
  pass("the same event from a contract that isn't the Portal, naming and executed by our Safe: refused, NO_LAUNCH_EVENT");
  refused(await planner(planArgs(mig, token, held, `0x${"cd".repeat(32)}`)), "TX_NOT_FOUND", "unknown hash");
  pass("a hash the chain doesn't know: refused, TX_NOT_FOUND");
  // DD2: every owner Safe here is the pinned one, so "another Safe's migration" is a stranger Safe's, cited with the pinned --safe.
  const strangerOwned = await tx(DEPLOYER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, strangerSafe, DEPOSIT_WINDOW, 90n * 86400n, 2500, 30n * 86400n] }), "a stranger Safe's migration");
  migInfo.set(getAddress(strangerOwned.contractAddress!), { safe: LIVE_SAFE, deployTx: strangerOwned.transactionHash, saleTx: migInfo.get(mig)!.saleTx });
  const otherOwned = await planner(planArgs(getAddress(strangerOwned.contractAddress!), token, held, launch.transactionHash));
  assert(otherOwned.status === 2 && /OWNER_NOT_SAFE/.test(otherOwned.stderr), `another Safe's migration: exit ${otherOwned.status}, ${otherOwned.stderr}`);
  pass("our Safe's launch against a migration a stranger's Safe owns: refused, OWNER_NOT_SAFE");

  // ---- round 1 findings
  const lockedHeld = await balance(locked.token, locked.safe);
  const lockedRun = await planner(planArgs(locked.mig, locked.token, lockedHeld, locked.launch.transactionHash));
  refused(lockedRun, "HOLDINGS_DIFFER_FROM_DEV_BUY", "dev lock");
  pass(`M-1: a 20% dev lock, with the Safe at ${(lockedHeld * 10_000n) / 10n ** 27n} bps of supply, which clears the 70% floor: refused, HOLDINGS_DIFFER_FROM_DEV_BUY`);
  const walkedHeld = await balance(walked.token, walked.safe);
  refused(await planner(planArgs(walked.mig, walked.token, walkedHeld, walked.launch.transactionHash)), "HOLDINGS_DIFFER_FROM_DEV_BUY", "walked");
  pass("M-1: 20% of the tokens sent away after the launch: refused, HOLDINGS_DIFFER_FROM_DEV_BUY");
  const walkedStated = await planner([...planArgs(walked.mig, walked.token, walkedHeld, walked.launch.transactionHash), "--ack-held-below-dev-buy", (walkedFull - walkedHeld).toString()]);
  assert(walkedStated.status === 0, `stated by hand: exit ${walkedStated.status}, ${walkedStated.stderr}`);
  pass("M-1: the same, with the exact difference stated by hand: exit 0");
  const relayedHeld = await balance(relayed.token, relaySafe);
  assert(relayedHeld > 0n && relayedTx.status === "success", "the relayed launch didn't happen");
  refused(await planner(planArgs(relayMigration.mig, relayed.token, relayedHeld, relayedTx.transactionHash)), "NOT_EXECUTED_BY_SAFE", "relayed");
  pass("M-3: a real launchWithPermit relayed by a stranger, with the Safe's ExecutionSuccess after it through MultiSendCallOnly: refused, NOT_EXECUTED_BY_SAFE");
  const batchHeld = await balance(batched.token, batchSafe);
  const batchRun = await planner(planArgs(batchMigration.mig, batched.token, batchHeld, batchTx.transactionHash));
  assert(batchRun.status === 0 && /PLAN OK: 12 of 12/.test(batchRun.stdout), `the Safe's batched launch: exit ${batchRun.status}, ${batchRun.stderr}${batchRun.stdout}`);
  pass("M-3: the Safe's own approve and launch batched through a real MultiSendCallOnly: exit 0, 9 fork checks");
  const cloneRun = await planner(planArgs(clone, cloneOf.token, cloneOf.held, cloneOf.launch.transactionHash));
  assert(cloneRun.status === 2 && /MIGRATION_CODE/.test(cloneRun.stderr), `clone: exit ${cloneRun.status}, ${cloneRun.stderr}${cloneRun.stdout}`);
  pass("M-2: a stranger's clone of a real migration, answering every getter: refused, MIGRATION_CODE");
  const wrongPortal = await planner(planArgs(mig, token, held, launch.transactionHash).map((v) => (v === portal ? impostor : v)));
  assert(wrongPortal.status === 2 && /PORTAL_NOT_PINNED/.test(wrongPortal.stderr), `portal: exit ${wrongPortal.status}, ${wrongPortal.stderr}`);
  pass("M-2 / DD2: --portal that isn't the migration's, nor the pinned Portal: refused, PORTAL_NOT_PINNED (on Arc the pin is checked first)");

  // ---- round 2
  const needs = (r: Awaited<ReturnType<typeof planner>>, pattern: RegExp, what: string) => {
    assert(r.status === 2 && pattern.test(r.stderr), `${what}: exit ${r.status}, ${r.stderr}${r.stdout}`);
    pass(what);
  };
  const passes = (r: Awaited<ReturnType<typeof planner>>, what: string) => {
    assert(r.status === 0 && /PLAN OK: 12 of 12/.test(r.stdout), `${what}: exit ${r.status}, ${r.stderr}${r.stdout}`);
    pass(what);
  };
  const forgedRun = await planner(planArgs(forged, token, held, launch.transactionHash));
  needs(forgedRun, /MIGRATION_PROVENANCE/, "round 2 H-1: the pinned runtime behind hand-written init code, Withdrawn and owned by the Safe from birth: refused, MIGRATION_PROVENANCE, where it used to get PLAN OK and lose every token");
  needs(await planner(planArgs(forged, token, held, launch.transactionHash).map((v) => (v === forgedDeploy.transactionHash ? migInfo.get(mig)!.deployTx : v))), /MIGRATION_PROVENANCE/, "round 2 H-1: the same forgery citing the real migration's deployment: refused, MIGRATION_PROVENANCE");
  needs(await planner(planArgs(legsMigration.mig, legsLaunch.token, await balance(legsLaunch.token, legsSafe), legsTx.transactionHash)), /Z2 NOT_EXECUTED_BY_SAFE/, "round 2 M-1: a real MultiSend with a USDC transfer leg beside the launch: refused, NOT_EXECUTED_BY_SAFE");
  passes(await planner(planArgs(nestedMigration.mig, nested.token, await balance(nested.token, child), nestedTx.transactionHash)), "round 2 M-2: the owner's signer is itself a Safe, so tx.to is the parent: exit 0, by the owner's own SafeMultiSigTransaction");
  passes(await planner(planArgs(executedMigration.mig, viaExecutor.token, await balance(viaExecutor.token, executed), executorTx.transactionHash)), "round 2 M-2: a batch executor's MultiSend of the Safe's own executions: exit 0, by the owner's own SafeMultiSigTransaction");
  const taxedHeld = await balance(taxed.token, taxed.safe);
  needs(await planner(planArgs(taxed.mig, taxed.token, taxedHeld, taxed.launch.transactionHash)), /Z2 TERMS_NOT_RUNBOOK/, "a launch at a 2% sell tax: refused, TERMS_NOT_RUNBOOK");
  needs(await planner([...planArgs(taxed.mig, taxed.token, taxedHeld, taxed.launch.transactionHash), "--ack-launch-terms", "100,100,0,0"]), /Z2 TERMS_NOT_RUNBOOK/, "the same, stated wrongly: refused");
  passes(await planner([...planArgs(taxed.mig, taxed.token, taxedHeld, taxed.launch.transactionHash), "--ack-launch-terms", "100,200,0,0"]), "round 2 M-2: the same, stated exactly: exit 0, because the launch can't be repeated");
  needs(await planner(planArgs(shortClaimMigration.mig, token, held, launch.transactionHash)), /MIGRATION_IMMUTABLES: claimDuration/, "round 2 M-3: a genuine migration with a one-day claim window: refused, MIGRATION_IMMUTABLES");
  needs(await planner(planArgs(mig, token, held, launch.transactionHash).map((v, i, all) => (all[i - 1] === "--safe" ? STRANGER : v))), /SAFE_NOT_PINNED/, "round 2 M-3 / DD2: --safe that isn't the pinned Safe: refused, SAFE_NOT_PINNED");
  await setLineSafe(strangerSafe);
  needs(await planner(planArgs(mig, token, held, launch.transactionHash), { keepLineSafe: true }), /LINE_SAFE_NOT_PINNED/, "round 2 M-3 / DD2: the live line naming another Safe (rewritten on the fork): refused, LINE_SAFE_NOT_PINNED");
  {
    const empty = join(tmp, "plan-empty.json");
    writeFileSync(empty, JSON.stringify({ allowedModules: [], feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
    await setLineSafe(safe);
    needs(await planner([...planArgs(mig, token, held, launch.transactionHash), "--plan", empty], { keepLineSafe: true }), /MODULES_NOT_STATED/, "DD3: a plan stating [] while the real Safe has two modules: refused, MODULES_NOT_STATED");
  }

  // ---- round 4 M-1: --preflight, in any phase, before anything irreversible
  const preflightArgs = (m: Address) => ["--preflight", "--migration", m, "--safe", migInfo.get(m)!.safe, "--portal", portal, "--migration-deploy-tx", migInfo.get(m)!.deployTx];
  await setLineSafe(safe);
  await toNow();
  const preflightGood = spawnSync(process.execPath, [...TSX_NODE, "src/plan-step10.ts", ...preflightArgs(mig)], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
  assert(preflightGood.status === 0 && /PREFLIGHT OK/.test(preflightGood.stdout), `preflight: ${preflightGood.status} ${preflightGood.stderr}`);
  assert(/phase 2 /.test(preflightGood.stdout) && /claimDuration 7776000 s, 90 days/.test(preflightGood.stdout) && !/NOT PINNED/.test(preflightGood.stdout) && /Pinned \(PRD v1\.9 DD2\)/.test(preflightGood.stdout), "round 5 M-2: preflight must print the phase, every immutable and the Portal caveat");
  pass("round 4 M-1: --preflight on a good deployment: exit 0, with no launch to cite yet");
  await setLineSafe(shortClaim);
  needs(await planner(preflightArgs(shortClaimMigration.mig), { keepLineSafe: true }), /MIGRATION_IMMUTABLES: claimDuration/, "round 4 M-1: --preflight on a one-day claim window: refused before anything irreversible");
  await setLineSafe(strangerSafe);
  needs(await planner(preflightArgs(mig), { keepLineSafe: true }), /LINE_SAFE_NOT_PINNED/, "round 4 M-1 / DD2: --preflight with the line naming another Safe: refused before anything irreversible");
  await setLineSafe(safe);
  needs(await planner(preflightArgs(forged), { keepLineSafe: true }), /MIGRATION_PROVENANCE/, "round 4 M-1: --preflight on the forgery: refused");
  await toNow();
  const preflightMixed = spawnSync(process.execPath, [...TSX_NODE, "src/plan-step10.ts", ...preflightArgs(mig), "--new-token", token], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
  assert(preflightMixed.status === 1, `--preflight with a plan's inputs: ${preflightMixed.status}`);
  await toNow();
  const preflightAck = spawnSync(process.execPath, [...TSX_NODE, "src/plan-step10.ts", ...preflightArgs(mig), "--ack-dev-buy-short", "1"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
  assert(preflightAck.status === 1, `--preflight with a statement: ${preflightAck.status}`);
  pass("--preflight with a plan's inputs: exit 1");

  // ---- round 3
  passes(await planner(planArgs(griefMigration.mig, griefLaunch.token, await balance(griefLaunch.token, griefSafe), griefedTx.transactionHash)), "round 3 M-1: a stranger bundled his own launch beside the SafeL2's signed launch: exit 0, because his launch is noise");
  const plainHeld = await balance(plainLaunch.token, plainSafe);
  needs(await planner(planArgs(plainMigration.mig, plainLaunch.token, plainHeld, plainWrapped.transactionHash)), /Z2 NOT_EXECUTED_BY_SAFE/, "a stranger wrapped a non-L2 Safe's signed launch: refused, NOT_EXECUTED_BY_SAFE, because nothing shows what the Safe executed");
  needs(await planner([...planArgs(plainMigration.mig, plainLaunch.token, plainHeld, plainWrapped.transactionHash), "--ack-launch-shape", launch.transactionHash]), /Z2 NOT_EXECUTED_BY_SAFE/, "the same, stating another transaction's hash: refused");
  const plainStated = await planner([...planArgs(plainMigration.mig, plainLaunch.token, plainHeld, plainWrapped.transactionHash), "--ack-launch-shape", plainWrapped.transactionHash]);
  assert(/STATED BY HAND/.test(plainStated.stdout), "a stated shape must say so");
  passes(plainStated, "round 3 M-1, M-3: the same, stating its hash: exit 0, and it says so, because the launch can't be repeated");
  needs(await planner([...planArgs(relayMigration.mig, relayed.token, relayedHeld, relayedTx.transactionHash)]), /Z2 NOT_EXECUTED_BY_SAFE/, "the relayed launchWithPermit is still refused without a statement");
  passes(await planner(planArgs(v15Migration.mig, v15Launch.token, await balance(v15Launch.token, v15Safe), v15Tx.transactionHash)), "round 3 M-2: a v1.5.0 SafeL2 batching through v1.5.0's MultiSendCallOnly: exit 0");

  // ---- round 2 M-1: the sale's money, on a real sale of the 50% row's size
  const bigHolder = getAddress("0x00000000000000000000000000000000000c1a1e");
  await raw("anvil_setBalance", [bigHolder, "0x3635C9ADC5DEA00000"]);
  const bigAmount = (832_412_141n * 10n ** 18n) / 2n;
  let balanceSlot: Hex | undefined;
  for (let i = 0n; i < 16n && !balanceSlot; i++) {
    const slot = keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [bigHolder, i]));
    await raw("anvil_setStorageAt", [KAIRO, slot, `0x${bigAmount.toString(16).padStart(64, "0")}`]);
    if ((await balance(KAIRO, bigHolder)) === bigAmount) balanceSlot = slot;
    else await raw("anvil_setStorageAt", [KAIRO, slot, `0x${"0".repeat(64)}`]);
  }
  assert(balanceSlot, "KAIRO's balance slot wasn't found");
  const saleSafe = await newSafe(SAFE_L2_141);
  const usdcBefore = await balance(USDC, saleSafe);
  const bigMigration = await newMigration(saleSafe, { holder: bigHolder });
  const proceeds = (await balance(USDC, saleSafe)) - usdcBefore;
  const afterFee = proceeds - feeOf(proceeds, 250n);
  console.log(`       a real sale of ${bigAmount / 10n ** 18n} KAIRO paid ${proceeds} raw USDC`);
  const beforeLaunch = (await raw("evm_snapshot", [])) as Hex;
  const half = await prepareLaunch(saleSafe, USDC, "HALF", { openingBuy: afterFee / 2n });
  await safeExec(saleSafe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, afterFee / 2n + half.seed] }), "approve");
  const halfTx = await safeExec(saleSafe, portal, half.data, "half a launch");
  const halfHeld = await balance(half.token, saleSafe);
  await toNow();
  const shortBy = afterFee - (afterFee / 2n + half.seed);
  needs(await planner(planArgs(bigMigration.mig, half.token, halfHeld, halfTx.transactionHash)), /Z2 DEV_BUY_SHORT/, `round 2 M-1: half the sale's USDC in the launch, with the Safe at ${(halfHeld * 10_000n) / 10n ** 27n} bps of supply: refused, DEV_BUY_SHORT, where it used to exit 0`);
  needs(await planner([...planArgs(bigMigration.mig, half.token, halfHeld, halfTx.transactionHash), "--ack-dev-buy-short", (shortBy - 1n).toString()]), /Z2 DEV_BUY_SHORT/, "a wrong statement of the shortfall: refused");
  passes(await planner([...planArgs(bigMigration.mig, half.token, halfHeld, halfTx.transactionHash), "--ack-dev-buy-short", shortBy.toString()]), "only the exact shortfall stated by hand gets past it");
  await raw("evm_revert", [beforeLaunch]);
  const all = await prepareLaunch(saleSafe, USDC, "ALLIN", { openingBuy: afterFee - (await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, alloc] }))[1] });
  await safeExec(saleSafe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, afterFee] }), "approve");
  const allTx = await safeExec(saleSafe, portal, all.data, "the whole launch");
  await toNow();
  passes(await planner(planArgs(bigMigration.mig, all.token, await balance(all.token, saleSafe), allTx.transactionHash)), "the whole flow as the runbook has it, all the sale's USDC after the fee in the launch: exit 0");

  console.log(`\nPROOF PASSED: ${cases} cases. No anvil state left: the node stops with this script.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping(() => rmSync(tmp, { recursive: true, force: true })));
