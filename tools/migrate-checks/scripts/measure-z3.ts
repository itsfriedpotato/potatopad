/**
 * Ruling Z3: what a late claim pays as a share of the on-time rate, on Arc's current state, using M1.3's method. On a local
 * arc-anvil fork at the current head: deposit d of the 832.4M, sell it through the real pool with sell-floor's printed
 * calldata, take the --fee-bps fee (HH1: required, 0 to 500; none when 0), launch on the Portal 9 line from the pinned bytecode with all the rest as one dev buy, deposit
 * it at HH5's rateWad = floor(amount * 1e18 / (D + L)), L the holder's own late quota stated on the root, then run late-quote and send
 * the real late claim to hold the tool to the contract.
 *
 *   on-time rate = rateWad / 1e18 new tokens per KAIRO.
 *   late rate    = payout / KAIRO, from late-quote at this state: 75% of the on-time rate by construction since HH5 (M1.12), which
 *                  decided Z3. The script keeps measuring it so the number is the contract's, not a formula's.
 *
 * The balance is written into the fork, as M1.3's `deal` did: the point is the size of the sale, and real holders can't all be
 * made to deposit. Everything is sent to the local fork. Re-measure at launch (Z3).
 *
 *   ARC_RPC_URL=... npx tsx scripts/measure-z3.ts --fee-bps N [--block N]
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { concatHex, createPublicClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, formatUnits, getAddress, http, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
import { TSX_NODE } from "./children.js";
import { FORK_TX_GAS } from "../src/fork-sim.js";
import { readModules } from "../src/safe-modules.js";
import { feeBpsFromText, feeOf } from "../src/fee.js";
import { eligibilityLeaf } from "../src/eligibility.js";
import { LIVE_SAFE, livePortal9Line, PORTAL, TEAM, USDC, type SendTx } from "./portal9-line.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const MIG = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "z3-"));

const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const TOTAL = 832_412_141n * 10n ** 18n; // PRD section 4: "d (of 832.4M)"
const LATE_SIZES = [100_000n * 10n ** 18n, 1_000_000n * 10n ** 18n, 10_000_000n * 10n ** 18n]; // M1.3 measured 10M
const SHARES = [10n, 50n, 100n];
const HOLDER = getAddress("0x00000000000000000000000000000000000c1a1e");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const SAFE = LIVE_SAFE; // DD2: the real owner Safe, its sends impersonated on the fork (no key). Each row reverts, so one will do
const FEE_WALLET = getAddress("0x000000000000000000000000000000000000fee0");
const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)"]);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`MEASUREMENT FAILED: ${message}`);
}

async function main() {
  const { values } = parseArgs({ options: { block: { type: "string" }, "fee-bps": { type: "string" } } });
  const feeBps = feeBpsFromText(values["fee-bps"]);
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was measured");
  const head = createPublicClient({ transport: http(upstream, { retryCount: 2, timeout: 60_000 }) }) as PublicClient;
  const block = values.block ? BigInt(values.block) : await head.getBlockNumber();
  const { rpcUrl: rpc, client } = await startArcFork(upstream, block);
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const tx: SendTx = async (from, to, data, what) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  for (const a of [DEPLOYER, SAFE, HOLDER]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);
  const { portal, hookFactory } = await livePortal9Line({ read: (address, abi, functionName) => client.readContract({ address, abi, functionName } as never) });
  const planFile = join(tmp, "plan.json");
  writeFileSync(planFile, JSON.stringify({ allowedModules: await readModules(client, SAFE) }));
  console.log(`LIVE Portal 9 line ${portal}, fork block ${block}, the real owner Safe ${SAFE}`);

  // Find KAIRO's balance slot by writing and reading back, as forge's `deal` does.
  const slotFor = async (who: Address) => {
    const probe = 0x1234567890n;
    const namespaced = "0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00" as Hex;
    const candidates: Hex[] = [...Array.from({ length: 16 }, (_, i) => `0x${i.toString(16).padStart(64, "0")}` as Hex), namespaced];
    for (const base of candidates) {
      const slot = keccak256(encodeAbiParameters(parseAbiParameters("address,bytes32"), [who, base]));
      const before = await client.getStorageAt({ address: KAIRO, slot });
      await raw("anvil_setStorageAt", [KAIRO, slot, `0x${probe.toString(16).padStart(64, "0")}`]);
      if ((await balance(KAIRO, who)) === probe) return slot;
      await raw("anvil_setStorageAt", [KAIRO, slot, before ?? `0x${"0".repeat(64)}`]);
    }
    throw new Error("couldn't find KAIRO's balance slot");
  };
  const holderSlot = await slotFor(HOLDER);
  const baseSnap = (await raw("evm_snapshot", [])) as Hex;
  let snap = baseSnap;

  const results: string[] = [];
  for (const share of SHARES) {
    const safe = SAFE;
    const deposit = (TOTAL * share) / 100n;
    const largest = LATE_SIZES[LATE_SIZES.length - 1];
    const snapshotBalance = deposit + largest;
    await raw("anvil_setStorageAt", [KAIRO, holderSlot, `0x${snapshotBalance.toString(16).padStart(64, "0")}`]);
    assert((await balance(KAIRO, HOLDER)) === snapshotBalance, "the written balance didn't take");
    const deployed = await tx(DEPLOYER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, safe, 86_400n, 90n * 86400n, 2500, 30n * 86400n] }), "deploy");
    const mig = getAddress(deployed.contractAddress!);
    const M = MIG.abi as Abi;
    const mcall = (name: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
    const leaf = keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [HOLDER, snapshotBalance])));
    await tx(safe, mig, mcall("openDeposits", [leaf, block, "proof"]), "openDeposits");
    await tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, snapshotBalance] }), "approve");
    await tx(HOLDER, mig, mcall("deposit", [deposit, snapshotBalance, []]), "deposit");
    await raw("evm_increaseTime", [86_401]);
    await raw("evm_mine", []);
    await tx(safe, mig, mcall("withdrawDeposits", [safe]), "withdraw");

    // Runbook step 6: the sell, with sell-floor's own printed calldata.
    const floorOut = join(tmp, `floor-${share}.json`);
    const floor = spawnSync(process.execPath, [...TSX_NODE, "src/sell-floor.ts", "--amount", deposit.toString(), "--safe", safe, "--migration", mig, "--portal", portal, "--migration-deploy-tx", deployed.transactionHash, "--json", floorOut, "--plan", planFile], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
    assert(floor.status === 0, `sell-floor exit ${floor.status}: ${floor.stderr}`);
    const f = JSON.parse(readFileSync(floorOut, "utf8"));
    await tx(safe, KAIRO, f.approveData, "approve the router");
    const usdcBefore = await balance(USDC, safe);
    await tx(safe, f.router, f.swapData, "sell");
    const recovered = (await balance(USDC, safe)) - usdcBefore;
    assert(recovered >= BigInt(f.minOut), "sold below the floor");

    // Step 7: the fee. Step 8: everything else as one dev buy.
    const fee = feeOf(recovered, feeBps);
    if (fee > 0n) await tx(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee] }), "fee");
    const net = recovered - fee;
    const alloc = [10_000, 0, 0, 0] as const;
    const name = "Kairo Reborn";
    const symbol = `Z${share}`;
    const tokenSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256"), ["z3", share]));
    const partsSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256"), ["z3parts", share]));
    const [terms, seed] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, alloc] });
    const initHash = await client.readContract({ address: portal, abi: PORTAL, functionName: "hookInitCodeHash", args: [safe, partsSalt, USDC, 100, 100] });
    let hookSalt: Hex = "0x";
    for (let i = 0n; ; i++) {
      hookSalt = `0x${i.toString(16).padStart(64, "0")}`;
      if (BigInt(keccak256(concatHex(["0xff", hookFactory, hookSalt, initHash]))) % 16384n === 0x28ecn) break;
    }
    const token = await client.readContract({ address: portal, abi: PORTAL, functionName: "predictToken", args: [safe, tokenSalt, name, symbol] });
    await tx(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net] }), "approve the Portal");
    const now = (await client.getBlock()).timestamp;
    await tx(safe, portal, encodeFunctionData({ abi: PORTAL, functionName: "launch", args: [{ name, symbol, tokenSalt, hookSalt, partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc, quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: net - seed, openingBuyRecipient: safe, minTokensOut: 1n, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: now + 3600n, maxLaunchFee: 0n }] }), "launch");
    const amount = await balance(token, safe);
    const supply = await client.readContract({ address: token, abi: ERC20, functionName: "totalSupply" });

    // Step 9.
    // HH5: the holder held through the sale, so the one-leaf checkpoint is its snapshot balance, and L is what it didn't deposit.
    const lateTotal = snapshotBalance - deposit;
    const rateWad = (amount * 10n ** 18n) / (deposit + lateTotal);
    await tx(safe, token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, amount] }), "approve new");
    await tx(safe, mig, mcall("addEligibilityRoot", [eligibilityLeaf(0n, HOLDER, snapshotBalance), (await client.getBlockNumber({ cacheTime: 0 })) - 1n, lateTotal]), "addEligibilityRoot");
    await tx(safe, mig, mcall("depositNewToken", [token, amount, rateWad]), "depositNewToken");
    await raw("evm_increaseTime", [60]);
    await raw("evm_mine", []);

    console.log(`\nd = ${share}%: deposited ${formatUnits(deposit, 18)} KAIRO, recovered ${formatUnits(recovered, 6)} USDC, fee ${formatUnits(fee, 6)}, dev buy ${formatUnits(net - seed, 6)}, Safe got ${(amount * 10_000n) / supply} bps of supply`);
    console.log(`  on-time rate: amount / (D + L) = ${formatUnits(rateWad, 18)} new tokens per KAIRO (L ${formatUnits(lateTotal, 18)})`);
    for (const late of LATE_SIZES) {
      const out = join(tmp, `q-${share}-${late}.json`);
      const blockNow = await client.getBlockNumber({ cacheTime: 0 });
      const r = spawnSync(process.execPath, [...TSX_NODE, "src/late-quote.ts", "--migration", mig, "--amount", late.toString(), "--block", blockNow.toString(), "--rehearsal", "--json", out], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
      if (r.status !== 0) {
        console.log(`  late ${formatUnits(late, 18)} KAIRO: late-quote exit ${r.status}: ${r.stderr.trim()}`);
        continue;
      }
      const q = JSON.parse(readFileSync(out, "utf8"));
      const payout = BigInt(q.payout);
      // Parts per million of the on-time rate: (payout / late) / (rateWad / 1e18).
      const ppm = (payout * 10n ** 18n * 1_000_000n) / (late * rateWad);
      // The real claim, from a snapshot: the quote is right to the raw unit, or it isn't.
      const s = (await raw("evm_snapshot", [])) as Hex;
      const before = await balance(token, HOLDER);
      await tx(HOLDER, mig, mcall("lateDepositAndClaim", [late, snapshotBalance, [], [{ amount: snapshotBalance, proof: [] }]]), "the real late claim");
      const paid = (await balance(token, HOLDER)) - before;
      assert(paid === payout, `late-quote said ${payout}, the real claim paid ${paid}`);
      await raw("evm_revert", [s]);
      const pct = `${(Number(ppm) / 10_000).toFixed(3)}%`;
      console.log(`  late ${formatUnits(late, 18)} KAIRO: payout ${formatUnits(payout, 18)}, ${formatUnits((payout * 10n ** 18n) / late, 18)} per KAIRO, ${pct} of the on-time rate. Real claim matched to the raw unit`);
      results.push(`d=${share}% late=${formatUnits(late, 18)}: ${pct}`);
    }
    await raw("evm_revert", [snap]);
    snap = (await raw("evm_snapshot", [])) as Hex;
  }
  console.log(`\nZ3 at block ${block}:`);
  for (const line of results) console.log(`  ${line}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping(() => rmSync(tmp, { recursive: true, force: true })));
