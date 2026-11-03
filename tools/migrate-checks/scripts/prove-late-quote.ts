/**
 * Holds late-quote to real swaps. On a local fork of Arc at the M1.1 pin run by arc-anvil, Circle's Arc client, so USDC's
 * precompile really runs and no shim is involved: deploys the Portal 9 line from the pinned bytecode on Arc's real PoolManager,
 * launches, moves through the migration, runs the tool at the current block, then sends the real lateDepositAndClaim with
 * the printed minimums. The tool's numbers must match the swaps to the raw unit, at every size, in both pool orientations.
 *
 * Everything is sent to the local fork, by impersonation: no key, no broadcast, and ARC_RPC_URL only serves reads to the fork.
 * Prerequisite: `forge build` in contracts-migrate, and arc-anvil at ~/.arc-foundry/v0.8.0-2/bin (or ARC_ANVIL).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, createPublicClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex, type PublicClient } from "viem";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const FIX = join(contracts, "test/fixtures/portal9");
const MIG = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "late-quote-"));

const PIN = 29_194_401n;
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const PM = getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951");
const POSM = getAddress("0x6049c9a0e26405C0985f9E3685C87d0aE917f82B");
const UNIVERSAL_ROUTER = getAddress("0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1");
// A real holder at the pin, from the W6 review: it holds 13.27M KAIRO.
const LATE_HOLDER = getAddress("0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c");
const USDC_FUNDER = getAddress("0x000000000000000000000000000000000000f00d");
const ON_TIME_HOLDER = getAddress("0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const LINE_SAFE = getAddress("0x0000000000000000000000000000000000005afe");
const LAUNCHER = getAddress("0x00000000000000000000000000000000000a1a1a");
const BUYBACK = getAddress("0x000000000000000000000000000000000000b0b0");
const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const OPENING_BUY = 47_000_000_000n; // 47,000 USDC: about 95% of the curve, as in PRD section 4

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const LAUNCH_TYPES = "(string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee) p";
const PORTAL = parseAbi([
  `function launch(${LAUNCH_TYPES}) returns (address)`,
  "function wire((address,address,address,address,address,address,address,address,address,address) w)",
  "function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32,uint256,uint16,uint256,uint256)",
  "function predictToken(address,bytes32,string,string) view returns (address)",
  "function hookInitCodeHash(address,bytes32,address,uint16,uint16) view returns (bytes32)",
]);
const WIRE = parseAbi(["function wire(address,address)", "function wire(address,address,address)", "function wire(address)", "function setPortal(address)"]);
const CONFIG = parseAbi(["function setBasketFactory(address)", "function setLaunchFee(uint256)", "function setTreasuryBps(uint16)", "function admitQuote(address,uint8,bool,uint256,uint8)", "function unpause()"]);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}
let cases = 0;
const pass = (name: string) => {
  cases++;
  console.log(`  ok ${String(cases).padStart(2)}. ${name}`);
};
const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

let node: ChildProcess | undefined;

function hexOf(name: string): Hex {
  return readFileSync(join(FIX, `${name}.hex`), "utf8").trim() as Hex;
}

async function main() {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was proven");
  const binary = process.env.ARC_ANVIL ?? join(homedir(), ".arc-foundry/v0.8.0-2/bin/arc-anvil");
  if (!existsSync(binary)) throw new Error(`arc-anvil not found at ${binary}. Plain anvil can't run Arc's USDC precompile, so this proof needs it`);
  const port = await freePort();
  console.log(`arc-anvil on 127.0.0.1:${port}, fork of Arc at block ${PIN}`);
  node = spawn(binary, ["--fork-url", upstream, "--fork-block-number", PIN.toString(), "--port", String(port), "--host", "127.0.0.1", "--auto-impersonate", "--silent", "--retries", "20", "--timeout", "60000", "--no-storage-caching"], { stdio: "ignore" });
  const rpc = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ transport: http(rpc, { timeout: 300_000, retryCount: 0 }) }) as PublicClient;
  for (let i = 0; ; i++) {
    try {
      await client.getBlockNumber();
      break;
    } catch (error) {
      if (i > 300) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const send = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x1BA8140" }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    return receipt;
  };
  const tx = async (from: Address, to: Address | null, data: Hex, what: string) => {
    const receipt = await send(from, to, data);
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  // On Arc the native coin IS USDC: an address's ERC-20 view is its native balance / 1e12. So this funds gas and the launches.
  for (const a of [DEPLOYER, LINE_SAFE, LAUNCHER, LATE_HOLDER, ON_TIME_HOLDER]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);
  await raw("anvil_setBalance", [USDC_FUNDER, `0x${(200_000n * 10n ** 18n).toString(16)}`]);
  const make = async (name: string, types: string, args: readonly unknown[], code?: Hex) => {
    const data = concatHex([code ?? hexOf(name), types ? encodeAbiParameters(parseAbiParameters(types), args as never) : "0x"]);
    return getAddress((await tx(DEPLOYER, null, data, name)).contractAddress!);
  };
  const reg_ = "address,address";

  const lineControl = await make("ArgusV6LineControl", reg_, [LINE_SAFE, ZERO]);
  const reg = await make("ArgusV6QuoteRegistry", reg_, [LINE_SAFE, ZERO]);
  const router = await make("ArgusV6FeeRouter", "address,address,address,address", [LINE_SAFE, PM, BUYBACK, TEAM]);
  const vault = await make("ArgusV6VestingVault", "address", [LINE_SAFE]);
  const executor = await make("ArgusV6LaneExecutor", "address,address,address", [PM, POSM, DEPLOYER]);
  const ic = await make("ArgusV6IdentityClaims", "address,address,address", [LINE_SAFE, DEPLOYER, PM]);
  const registry = await make("ArgusV6CreatorRegistry", reg_, [LINE_SAFE, DEPLOYER]);
  const desk = await make("ArgusV6TakeoverDesk", "address,address,address,address,address", [LINE_SAFE, DEPLOYER, USDC, registry, router]);
  const tokenFactory = await make("ArgusV6TokenFactory", "address", [DEPLOYER]);
  const partsFactory = await make("ArgusV6PartsFactory", "address,address,address,address", [DEPLOYER, PM, POSM, executor]);
  const hookFactory = await make("ArgusV6HookFactory", "address", [DEPLOYER]);
  const basketFactory = await make("ArgusV6BasketFactory", reg_, [LINE_SAFE, reg]);
  const zap = await make("ArgusV6Zap", "address,address,address", [LINE_SAFE, PM, basketFactory]);
  const launchMath = await make("ArgusV6LaunchMath", "", []);
  const manifest = JSON.parse(readFileSync(join(FIX, "manifest.json"), "utf8"));
  const portalCode = hexOf("ArgusV6Portal").split(manifest.contracts.ArgusV6Portal.linkPlaceholder).join(launchMath.slice(2).toLowerCase()) as Hex;
  const portal = await make("ArgusV6Portal", "address,address,address,address,address,address,address", [DEPLOYER, PM, POSM, UNIVERSAL_ROUTER, lineControl, reg, router], portalCode);
  const w = (to: Address, abi: Abi, name: string, args: unknown[], from: Address = DEPLOYER) => tx(from, to, encodeFunctionData({ abi, functionName: name, args } as never), `${name} on ${to}`);
  await w(ic, WIRE, "wire", [registry, portal]);
  await w(registry, WIRE, "wire", [portal, desk, ic]);
  await w(desk, WIRE, "wire", [portal]);
  for (const f of [tokenFactory, partsFactory, hookFactory, executor]) await w(f, WIRE, "setPortal", [portal]);
  await w(portal, PORTAL, "wire", [[tokenFactory, partsFactory, hookFactory, executor, registry, desk, ic, vault, basketFactory, zap]]);
  await w(reg, CONFIG, "setBasketFactory", [basketFactory], LINE_SAFE);
  await w(router, CONFIG, "setBasketFactory", [basketFactory], LINE_SAFE);
  await w(lineControl, CONFIG, "setLaunchFee", [0n], LINE_SAFE);
  await w(lineControl, CONFIG, "setTreasuryBps", [3_000], LINE_SAFE);
  await w(reg, CONFIG, "admitQuote", [USDC, 0, true, 1_000_000n, 0], LINE_SAFE);
  await w(lineControl, CONFIG, "unpause", [], LINE_SAFE);
  pass("the Portal 9 line deployed from the pinned bytecode and wired on Arc's real PoolManager, with Arc's real USDC");

  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  const lateHeld = await balance(KAIRO, LATE_HOLDER);
  const onTimeHeld = await balance(KAIRO, ON_TIME_HOLDER);
  assert(lateHeld > 10n ** 24n && onTimeHeld > 0n, "the holders from the W6 review don't hold KAIRO at this block");
  assert((await balance(USDC, USDC_FUNDER)) >= OPENING_BUY * 2n, "the funder can't fund two launches");
  // Two leaves, so a real proof. Sorted pair hash, as StandardMerkleTree does.
  const leaf = (who: Address, amount: bigint) => keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [who, amount])));
  const leaves = [leaf(LATE_HOLDER, lateHeld), leaf(ON_TIME_HOLDER, onTimeHeld)];
  const [a, b] = BigInt(leaves[0]) < BigInt(leaves[1]) ? [leaves[0], leaves[1]] : [leaves[1], leaves[0]];
  const merkleRoot = keccak256(concatHex([a, b]));

  const onTimeDeposit = onTimeHeld / 4n; // a fresh migration each loop, so this holder deposits twice
  const minted = new Set<string>();
  for (const tokenBelowUsdc of [false, true]) {
    const label = tokenBelowUsdc ? "USDC is currency1" : "USDC is currency0";
    // The launch.
    const alloc = [10_000, 0, 0, 0] as const;
    const name = "Kairo Reborn";
    const symbol = tokenBelowUsdc ? "KAIB" : "KAIA";
    let tokenSalt: Hex = "0x";
    for (let i = 0n; ; i++) {
      tokenSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256"), ["token", i]));
      const predicted = await client.readContract({ address: portal, abi: PORTAL, functionName: "predictToken", args: [LAUNCHER, tokenSalt, name, symbol] });
      if (BigInt(predicted) < BigInt(USDC) === tokenBelowUsdc && !minted.has(predicted)) {
        minted.add(predicted);
        break;
      }
    }
    const partsSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,bool"), ["parts", tokenBelowUsdc]));
    const [terms, seed] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, alloc] });
    const initHash = await client.readContract({ address: portal, abi: PORTAL, functionName: "hookInitCodeHash", args: [LAUNCHER, partsSalt, USDC, 100, 100] });
    let hookSalt: Hex = "0x";
    for (let i = 0n; ; i++) {
      hookSalt = `0x${i.toString(16).padStart(64, "0")}`;
      if (BigInt(keccak256(concatHex(["0xff", hookFactory, hookSalt, initHash]))) % 16384n === 0x28ecn) break;
    }
    await tx(USDC_FUNDER, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [LAUNCHER, OPENING_BUY + seed] }), "fund the launcher");
    await tx(LAUNCHER, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, OPENING_BUY + seed] }), "approve the Portal");
    const head = await client.getBlock();
    const launched = await tx(
      LAUNCHER,
      portal,
      encodeFunctionData({
        abi: PORTAL,
        functionName: "launch",
        args: [{ name, symbol, tokenSalt, hookSalt, partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc, quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: OPENING_BUY, openingBuyRecipient: LAUNCHER, minTokensOut: 1n, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: head.timestamp + 3600n, maxLaunchFee: 0n }],
      }),
      "launch",
    );
    const token = await client.readContract({ address: portal, abi: PORTAL, functionName: "predictToken", args: [LAUNCHER, tokenSalt, name, symbol] });
    assert((await client.getCode({ address: token })) !== undefined, "launch produced no token");
    const opened = await balance(token, LAUNCHER);
    pass(`${label}: launched ${token} from Arc's real USDC, gas ${launched.gasUsed}, opening buy ${(opened * 10_000n) / 10n ** 27n} bps of supply`);

    // A real ArgusMigration, on real KAIRO and its real pool. LAUNCHER is the owner here because this proof is about the quote.
    const mig = getAddress((await tx(LAUNCHER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, LAUNCHER, 86400n, 90n * 86400n, 2500, 30n * 86400n] }), "deploy the migration")).contractAddress!);
    const M = MIG.abi as Abi;
    const mcall = (name: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
    await tx(LAUNCHER, mig, mcall("openDeposits", [merkleRoot, PIN, "proof"]), "openDeposits");
    await tx(ON_TIME_HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, onTimeDeposit] }), "approve on time");
    const proofOnTime = [leaves[0]];
    await tx(ON_TIME_HOLDER, mig, mcall("deposit", [onTimeDeposit, onTimeHeld, proofOnTime]), "on-time deposit");
    await raw("evm_increaseTime", [86_400]);
    await raw("evm_mine", []);
    await tx(LAUNCHER, mig, mcall("withdrawDeposits", [LAUNCHER]), "withdraw");
    const rate = (opened * 10n ** 18n) / onTimeDeposit;
    await tx(LAUNCHER, token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, opened] }), "approve new");
    await tx(LAUNCHER, mig, mcall("depositNewToken", [token, opened, rate]), "depositNewToken");
    // The surcharge window closes after 3 seconds, and the hook's block checkpoint needs a new block.
    await raw("evm_increaseTime", [60]);
    await raw("evm_mine", []);

    const proofLate = [leaves[1]];
    await tx(LATE_HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, lateHeld] }), "approve late");
    const sizes = [lateHeld / 1000n, lateHeld / 50n, lateHeld / 5n];
    for (const size of sizes) {
      const blockNow = await client.getBlockNumber({ cacheTime: 0 });
      const out = join(tmp, "q.json");
      const r = spawnSync("npx", ["tsx", "src/late-quote.ts", "--migration", mig, "--amount", size.toString(), "--block", blockNow.toString(), "--slippage-bps", "100", "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
      assert(r.status === 0, `late-quote exit ${r.status}: ${r.stderr}${r.stdout}`);
      assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
      const q = JSON.parse(readFileSync(out, "utf8"));
      assert(BigInt(q.minNewOut) < BigInt(q.payout) && BigInt(q.minUsdcOut) < BigInt(q.usdcOut), "the margin is applied");

      // What the swaps really do, from a snapshot: the tool is right to the raw unit, or it isn't.
      const snap = (await raw("evm_snapshot", [])) as Hex;
      const poolUsdc = await balance(USDC, KAIRO_POOL);
      const held = await balance(token, LATE_HOLDER);
      const migHeld = await balance(token, mig);
      const deadline = (await client.getBlock()).timestamp + 600n;
      const receipt = await tx(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [size, lateHeld, proofLate, BigInt(q.minUsdcOut), BigInt(q.minNewOut), deadline]), "the real late claim, with the printed minimums");
      const usdcMid = poolUsdc - (await balance(USDC, KAIRO_POOL));
      const payout = (await balance(token, LATE_HOLDER)) - held;
      const penalty = (await balance(token, mig)) - migHeld;
      assert(usdcMid === BigInt(q.usdcOut), `USDC: tool ${q.usdcOut}, real ${usdcMid}`);
      assert(payout === BigInt(q.payout), `payout: tool ${q.payout}, real ${payout}`);
      assert(penalty === BigInt(q.penalty), `penalty: tool ${q.penalty}, real ${penalty}`);
      assert((await balance(USDC, mig)) === 0n && (await balance(KAIRO, mig)) === 0n, "dust left behind");
      await raw("evm_revert", [snap]);
      pass(`${label}, ${size} KAIRO: USDC ${usdcMid}, payout ${payout}, penalty ${penalty}, all equal to the tool to the raw unit, gas ${receipt.gasUsed}`);
    }

    // The printed minimums aren't decoration: past the truth by one unit, the real contract refuses.
    const blockNow = await client.getBlockNumber({ cacheTime: 0 });
    const out = join(tmp, "q0.json");
    const r0 = spawnSync("npx", ["tsx", "src/late-quote.ts", "--migration", mig, "--amount", (lateHeld / 50n).toString(), "--block", blockNow.toString(), "--slippage-bps", "0", "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(r0.status === 0, `zero-margin quote: ${r0.stderr}`);
    const q0 = JSON.parse(readFileSync(out, "utf8"));
    const deadline = (await client.getBlock()).timestamp + 600n;
    const snap = (await raw("evm_snapshot", [])) as Hex;
    const failed = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [lateHeld / 50n, lateHeld, proofLate, BigInt(q0.minUsdcOut), BigInt(q0.minNewOut) + 1n, deadline]));
    assert(failed.status === "reverted", "one unit above the truth should revert");
    await raw("evm_revert", [snap]);
    const held = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [lateHeld / 50n, lateHeld, proofLate, BigInt(q0.minUsdcOut), BigInt(q0.minNewOut), deadline]));
    assert(held.status === "success", "exactly the truth should pass");
    pass(`${label}: at a zero margin, minNewOut + 1 reverts and minNewOut passes`);

    // Refusals.
    const nothing = spawnSync("npx", ["tsx", "src/late-quote.ts", "--migration", mig, "--amount", "0"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(nothing.status === 1, "--amount 0 must be refused");
    if (tokenBelowUsdc) pass("--amount 0 is refused");
  }
  const noRpc = spawnSync("npx", ["tsx", "src/late-quote.ts", "--migration", USDC, "--amount", "1"], { cwd: root, env: { ...process.env, ARC_RPC_URL: "" }, encoding: "utf8" });
  assert(noRpc.status === 1, "no RPC must be an error");
  pass("no ARC_RPC_URL: exit 1");
  console.log(`\nPROOF PASSED: ${cases} cases. No anvil state left: the node stops with this script.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => {
    node?.kill();
    rmSync(tmp, { recursive: true, force: true });
  });
