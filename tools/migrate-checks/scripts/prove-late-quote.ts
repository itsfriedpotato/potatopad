/**
 * Holds late-quote to real swaps. On a local fork of Arc at the M1.1 pin run by arc-anvil, Circle's Arc client, so USDC's
 * precompile really runs and no shim is involved: deploys the Portal 9 line from the pinned bytecode on Arc's real PoolManager,
 * launches, moves through the migration, runs the tool at the current block, then sends the real lateDepositAndClaim with
 * the printed minimums. The tool's numbers must match the swaps to the raw unit, at every size, in both pool orientations.
 *
 * Everything is sent to the local fork, by impersonation: no key, no broadcast, and ARC_RPC_URL only serves reads to the fork.
 * Prerequisite: `forge build` in contracts-migrate, and arc-anvil at ~/.arc-foundry/v0.8.0-2/bin (or ARC_ANVIL).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex } from "viem";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
import { TSX_NODE } from "./children.js";
import { FORK_TX_GAS } from "../src/fork-sim.js";
import { eligibilityLeaf, eligibilityRootOf } from "../src/eligibility.js";
import { LIVE_BLOCK, livePortal9Line, PORTAL, TEAM } from "./portal9-line.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const MIG = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "late-quote-"));

const PIN = LIVE_BLOCK; // M1.8 (DD2): the live line exists only after block 30,794,299, and late-quote refuses any other Portal on Arc
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
// A real holder, from the W6 review: over 13M KAIRO.
const LATE_HOLDER = getAddress("0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c");
const USDC_FUNDER = getAddress("0x000000000000000000000000000000000000f00d");
const ON_TIME_HOLDER = getAddress("0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const LAUNCHER = getAddress("0x00000000000000000000000000000000000a1a1a");
const OPENING_BUY = 47_000_000_000n; // 47,000 USDC: about 95% of the curve, as in PRD section 4

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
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
  const send = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    return receipt;
  };
  const tx = async (from: Address, to: Address | null, data: Hex, what: string) => {
    const receipt = await send(from, to, data);
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  // On Arc the native coin IS USDC: an address's ERC-20 view is its native balance / 1e12. So this funds gas and the launches.
  for (const a of [DEPLOYER, LAUNCHER, LATE_HOLDER, ON_TIME_HOLDER]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);
  await raw("anvil_setBalance", [USDC_FUNDER, `0x${(200_000n * 10n ** 18n).toString(16)}`]);
  const { portal, hookFactory } = await livePortal9Line({ read: (address, abi, functionName) => client.readContract({ address, abi, functionName } as never) });
  pass(`the LIVE Portal 9 line ${portal} at block ${PIN}, on Arc's real PoolManager, with Arc's real USDC`);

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
    // HH3: a checkpoint in which both holders held through the sale (the on-time one's amount counts its deposit), so the quote is unchanged.
    const eRoot = eligibilityRootOf([{ address: LATE_HOLDER, amount: lateHeld }, { address: ON_TIME_HOLDER, amount: onTimeHeld }], 0n);
    await tx(LAUNCHER, mig, mcall("addEligibilityRoot", [eRoot, (await client.getBlockNumber({ cacheTime: 0 })) - 1n]), "addEligibilityRoot");
    await tx(LAUNCHER, mig, mcall("depositNewToken", [token, opened, rate]), "depositNewToken");
    // The surcharge window closes after 3 seconds, and the hook's block checkpoint needs a new block.
    await raw("evm_increaseTime", [60]);
    await raw("evm_mine", []);

    const proofLate = [leaves[1]];
    const eLate = [{ amount: lateHeld, proof: [eligibilityLeaf(0n, ON_TIME_HOLDER, onTimeHeld)] }];
    await tx(LATE_HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, lateHeld] }), "approve late");
    const sizes = [lateHeld / 1000n, lateHeld / 50n, lateHeld / 5n];
    for (const size of sizes) {
      const blockNow = await client.getBlockNumber({ cacheTime: 0 });
      const out = join(tmp, "q.json");
      const r = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--rehearsal", "--migration", mig, "--amount", size.toString(), "--block", blockNow.toString(), "--slippage-bps", "100", "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
      assert(r.status === 0, `late-quote exit ${r.status}: ${r.stderr}${r.stdout}`);
      assert(r.stdout.includes("REHEARSAL. NOT FOR SENDING."), "the fork's numbers are from a pinned block, so they're marked not for sending");
      assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
      const q = JSON.parse(readFileSync(out, "utf8"));
      assert(BigInt(q.minNewOut) < BigInt(q.payout) && BigInt(q.minUsdcOut) < BigInt(q.usdcOut), "the margin is applied");

      // What the swaps really do, from a snapshot: the tool is right to the raw unit, or it isn't.
      const snap = (await raw("evm_snapshot", [])) as Hex;
      const poolUsdc = await balance(USDC, KAIRO_POOL);
      const held = await balance(token, LATE_HOLDER);
      const migHeld = await balance(token, mig);
      const deadline = (await client.getBlock()).timestamp + 600n;
      const receipt = await tx(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [size, lateHeld, proofLate, eLate, BigInt(q.minUsdcOut), BigInt(q.minNewOut), deadline]), "the real late claim, with the printed minimums");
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
    const r0 = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--rehearsal", "--migration", mig, "--amount", (lateHeld / 50n).toString(), "--block", blockNow.toString(), "--slippage-bps", "0", "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(r0.status === 0, `zero-margin quote: ${r0.stderr}`);
    const q0 = JSON.parse(readFileSync(out, "utf8"));
    const deadline = (await client.getBlock()).timestamp + 600n;
    const snap = (await raw("evm_snapshot", [])) as Hex;
    const failed = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [lateHeld / 50n, lateHeld, proofLate, eLate, BigInt(q0.minUsdcOut), BigInt(q0.minNewOut) + 1n, deadline]));
    assert(failed.status === "reverted", "one unit above the truth should revert");
    await raw("evm_revert", [snap]);
    const held = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [lateHeld / 50n, lateHeld, proofLate, eLate, BigInt(q0.minUsdcOut), BigInt(q0.minNewOut), deadline]));
    assert(held.status === "success", "exactly the truth should pass");
    pass(`${label}: at a zero margin, minNewOut + 1 reverts and minNewOut passes`);

    // Refusals.
    // R9-34: the fork's head is the pinned block's, hours or days old, so without --rehearsal late-quote refuses it (R9-18: over 60 s).
    const unmarked = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", mig, "--amount", (lateHeld / 50n).toString(), "--block", blockNow.toString()], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(unmarked.status === 2 && /seconds old/.test(unmarked.stderr + unmarked.stdout), `without --rehearsal a stale head must be refused (exit 2): exit ${unmarked.status}`);
    assert(!(unmarked.stdout + unmarked.stderr).includes(upstream), "the upstream URL reached the output");
    if (tokenBelowUsdc) pass("without --rehearsal, the pinned block's stale head is refused (exit 2)");
    const nothing = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", mig, "--amount", "0"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(nothing.status === 1, "--amount 0 must be refused");
    if (tokenBelowUsdc) pass("--amount 0 is refused");
  }
  const noRpc = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", USDC, "--amount", "1"], { cwd: root, env: { ...process.env, ARC_RPC_URL: "" }, encoding: "utf8" });
  assert(noRpc.status === 1, "no RPC must be an error");
  pass("no ARC_RPC_URL: exit 1");
  console.log(`\nPROOF PASSED: ${cases} cases. No anvil state left: the node stops with this script.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping(() => rmSync(tmp, { recursive: true, force: true })));
