/**
 * HH5 (PRD v2.2): holds late-quote's fixed number to the real contract. On a local fork of Arc at the live-line pin run by arc-anvil,
 * Circle's Arc client, so USDC's precompile really runs and no shim is involved: launches on the live Portal 9 line on Arc's real
 * PoolManager, moves through a real migration with a root stating lateTotal, runs the tool at the current block, then sends the real
 * lateDepositAndClaim. The tool's payout and penalty must be the contract's to the raw unit, at every size, in both pool orientations;
 * the late claimer's KAIRO must go to 0x...dEaD; neither the KAIRO pool nor the new token's pool may move; the reserve must lose exactly
 * the draw; and the late rate must be exactly 75% of the on-time rate.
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
/** Arc's v4 PoolManager: the new token's pool lives here, and a late claim may not move it (HH5). */
const PM_ADDRESS = getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951");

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
    // HH5: the root says both held through the sale (the on-time one's amount counts its deposit), so L = lateHeld + what the on-time
    // holder didn't deposit, and the rate is floor(C * 1e18 / (D + L)).
    const lateTotal = lateHeld + (onTimeHeld - onTimeDeposit);
    const rate = (opened * 10n ** 18n) / (onTimeDeposit + lateTotal);
    await tx(LAUNCHER, token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, opened] }), "approve new");
    const eRoot = eligibilityRootOf([{ address: LATE_HOLDER, amount: lateHeld }, { address: ON_TIME_HOLDER, amount: onTimeHeld }], 0n);
    await tx(LAUNCHER, mig, mcall("addEligibilityRoot", [eRoot, (await client.getBlockNumber({ cacheTime: 0 })) - 1n, lateTotal]), "addEligibilityRoot");
    await tx(LAUNCHER, mig, mcall("depositNewToken", [token, opened, rate]), "depositNewToken");
    const mread = <T>(fn: string, args: unknown[] = []) => client.readContract({ address: mig, abi: M, functionName: fn, args } as never) as Promise<T>;
    assert((await mread<bigint>("rateWad")) === rate && (await mread<bigint>("lateReserve")) === (lateTotal * rate) / 10n ** 18n, "the contract's rate or reserve isn't floor(C * 1e18 / (D + L))");
    pass(`${label}: rate ${rate} = floor(C x 1e18 / (D + L)), late reserve ${(lateTotal * rate) / 10n ** 18n}`);

    const proofLate = [leaves[1]];
    const eLate = [{ amount: lateHeld, proof: [eligibilityLeaf(0n, ON_TIME_HOLDER, onTimeHeld)] }];
    await tx(LATE_HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, lateHeld] }), "approve late");
    const DEAD = getAddress("0x000000000000000000000000000000000000dEaD");
    const sizes = [lateHeld / 1000n, lateHeld / 50n, lateHeld / 5n, lateHeld];
    for (const size of sizes) {
      const blockNow = await client.getBlockNumber({ cacheTime: 0 });
      const out = join(tmp, "q.json");
      const r = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--rehearsal", "--migration", mig, "--amount", size.toString(), "--block", blockNow.toString(), "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
      assert(r.status === 0, `late-quote exit ${r.status}: ${r.stderr}${r.stdout}`);
      assert(r.stdout.includes("REHEARSAL. NOT FOR SENDING."), "the fork's numbers are from a pinned block, so they're marked not for sending");
      assert(/You will receive .*75% of the on-time rate\. Fixed: no swap, no price, no slippage/.test(r.stdout), "late-quote didn't state the fixed payout");
      assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
      const q = JSON.parse(readFileSync(out, "utf8"));
      assert(!("minNewOut" in q) && !("minUsdcOut" in q), "HH5 has no minimums");
      const grossWant = (size * rate) / 10n ** 18n;
      assert(BigInt(q.gross) === grossWant && BigInt(q.payout) === (grossWant * 7_500n) / 10_000n, "late-quote isn't floor(floor(amount x rate) x 75%)");

      // What the contract really does, from a snapshot: the tool is right to the raw unit, or it isn't.
      const snap = (await raw("evm_snapshot", [])) as Hex;
      const poolKairo = await balance(KAIRO, KAIRO_POOL);
      const poolUsdc = await balance(USDC, KAIRO_POOL);
      const pmToken = await balance(token, PM_ADDRESS);
      const dead = await balance(KAIRO, DEAD);
      const held = await balance(token, LATE_HOLDER);
      const migHeld = await balance(token, mig);
      const reserve = await mread<bigint>("lateReserve");
      const receipt = await tx(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [size, lateHeld, proofLate, eLate]), "the real late claim");
      const payout = (await balance(token, LATE_HOLDER)) - held;
      const left = migHeld - (await balance(token, mig));
      const penalty = (await mread<bigint>("totalPenaltyHeld"));
      assert(payout === BigInt(q.payout), `payout: tool ${q.payout}, real ${payout}`);
      assert(left === payout, "the contract lost more than the payout");
      assert(penalty === BigInt(q.penalty), `penalty: tool ${q.penalty}, real ${penalty}`);
      assert(reserve - (await mread<bigint>("lateReserve")) === payout + penalty, "the reserve didn't lose exactly the draw");
      assert((await balance(KAIRO, DEAD)) - dead === size, "the late claimer's KAIRO didn't all go to dEaD");
      assert((await balance(KAIRO, KAIRO_POOL)) === poolKairo && (await balance(USDC, KAIRO_POOL)) === poolUsdc && (await balance(token, PM_ADDRESS)) === pmToken, "a late claim moved a pool");
      assert((await balance(USDC, mig)) === 0n && (await balance(KAIRO, mig)) === 0n, "dust left behind");
      await raw("evm_revert", [snap]);
      pass(`${label}, ${size} KAIRO: payout ${payout}, penalty ${penalty}, equal to the tool to the raw unit; KAIRO to dEaD, no pool moved, the reserve lost exactly the draw; gas ${receipt.gasUsed}`);
    }

    // The limit still binds: the whole quota passes, one raw unit more reverts (ExceedsEligibleBalance), from a snapshot.
    {
      const snap = (await raw("evm_snapshot", [])) as Hex;
      const all = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [lateHeld, lateHeld, proofLate, eLate]));
      assert(all.status === "success", "the whole quota should pass");
      await tx(LATE_HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, 1n] }), "approve one more");
      const more = await send(LATE_HOLDER, mig, mcall("lateDepositAndClaim", [1n, lateHeld, proofLate, eLate]));
      assert(more.status === "reverted", "one raw unit past the quota should revert");
      await raw("evm_revert", [snap]);
      pass(`${label}: the whole quota passes and one raw unit more reverts`);
    }
    const blockNow = await client.getBlockNumber({ cacheTime: 0 });

    // Refusals.
    // R9-34: the fork's head is the pinned block's, hours or days old, so without --rehearsal late-quote refuses it (R9-18: over 60 s).
    const unmarked = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", mig, "--amount", (lateHeld / 50n).toString(), "--block", blockNow.toString()], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(unmarked.status === 2 && /seconds old/.test(unmarked.stderr + unmarked.stdout), `without --rehearsal a stale head must be refused (exit 2): exit ${unmarked.status}`);
    assert(!(unmarked.stdout + unmarked.stderr).includes(upstream), "the upstream URL reached the output");
    if (tokenBelowUsdc) pass("without --rehearsal, the pinned block's stale head is refused (exit 2)");
    const nothing = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", mig, "--amount", "0"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(nothing.status === 1, "--amount 0 must be refused");
    if (tokenBelowUsdc) pass("--amount 0 is refused");
    // Day 90: past burnAt the tool refuses, as the contract does.
    {
      const snap = (await raw("evm_snapshot", [])) as Hex;
      await raw("evm_setNextBlockTimestamp", [Number(await mread<bigint>("burnAt"))]);
      await raw("evm_mine", []);
      const past = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--rehearsal", "--migration", mig, "--amount", "1000"], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
      assert(past.status === 2 && /claim window closed/.test(past.stderr + past.stdout), `late-quote past burnAt must refuse: exit ${past.status}`);
      await raw("evm_revert", [snap]);
      pass(`${label}: at burnAt late-quote refuses (the claim window closed)`);
    }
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
