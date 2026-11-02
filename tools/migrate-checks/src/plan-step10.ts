/**
 * Runbook step 10's planner (ruling W2, closes audit F-1). Works out `amount` from holdings and the rate from `amount`,
 * simulates the Safe's calls on a throwaway fork at the current block, checks the result, and prints what to sign.
 *
 *   ARC_RPC_URL=... npx tsx src/plan-step10.ts --migration 0x.. --new-token 0x.. --new-tokens-held <raw> \
 *       --operator 0x.. --reserve-in-deposit <raw> [--top-up-later <raw>] [--ack-total-reserve-bps N] [--ack-safe-supply-bps N] [--accept-existing-balance <raw>] [--json path]
 *
 * THERE IS NO RATE OPTION AND THERE MUST NEVER BE ONE. Unknown options are an error, by parseArgs' strict mode.
 *
 * Why a fork and not eth_call with state overrides: the plan is two dependent calls and then reads. approve, then the
 * deposit that spends it, then views over the result. Overrides would need the token's allowance slot and a batching
 * contract in state, and would prove less. A local anvil fork runs the same calls the Safe will send. The fork is on
 * 127.0.0.1, is killed on exit, and is the only place a transaction ever goes: nothing reaches ARC_RPC_URL but reads.
 * It forks through a small local relay, so the URL is not in anvil's argv (visible to `ps`) or in Foundry's cache.
 *
 * --operator is the EOA that did the second-0 buy-in (runbook step 9). Tokens still on it are holdings the rate would
 * leave out, so the plan is refused until they are in the Safe. If there was no buy-in, pass the Safe's own address. It
 * is a typed value, so the Safe's share of supply is checked too: below 70% the plan is refused until stated by hand.
 *
 * Exit codes: 0 plan is good; 1 bad input or RPC failure; 2 refused before simulating; 3 the simulation disagreed.
 * With no ARC_RPC_URL this exits 1, unlike the measurement scripts: a missing check must not look like a skip.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { parseArgs } from "node:util";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, isAddress, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { checkHoldingsComplete, computePlan, MAX_INITIAL_SURPLUS_BPS, OPERATOR_DUST_BPS, parseBaseUnits, PlanRefused, type Plan } from "./step10-plan.js";

const MIGRATION = parseAbi([
  "function phase() view returns (uint8)",
  "function owner() view returns (address)",
  "function oldToken() view returns (address)",
  "function newToken() view returns (address)",
  "function rateWad() view returns (uint256)",
  "function totalDeposited() view returns (uint256)",
  "function outstanding() view returns (uint256)",
  "function newTokenDeposited() view returns (uint256)",
  "function lateReserve() view returns (uint256)",
  "function MAX_INITIAL_SURPLUS_BPS() view returns (uint256)",
  "function latePenaltyBps() view returns (uint16)",
  "function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)",
  "function topUp(uint256 amount)",
]);
const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
]);
const PHASE_WITHDRAWN = 2;
const PHASE_CLAIMING = 3;
const ALLOWED_CHAINS = new Set([5042, 31337]);
/** An Arc head this old means the endpoint is stuck or isn't Arc. The plan is meant for "the current block". */
const MAX_HEAD_AGE_SECONDS = 600n;

class SimulationMismatch extends Error {}

const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

let anvil: ChildProcess | undefined;
let relay: Server | undefined;
const cleanUp = () => {
  anvil?.kill();
  relay?.close();
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    cleanUp();
    process.exit(1);
  });
}
process.on("exit", () => anvil?.kill());

/** Reads a fork needs. Nothing that writes reaches the real endpoint, whoever asks. */
const relayAllows = (method: unknown) =>
  typeof method === "string" && (method.startsWith("eth_get") || ["eth_chainId", "eth_blockNumber", "eth_call", "eth_gasPrice", "eth_feeHistory", "eth_maxPriorityFeePerGas", "net_version", "web3_clientVersion"].includes(method));

/**
 * Forwards JSON-RPC to the real endpoint, so anvil only ever sees a loopback address. Only reads pass. The path is random,
 * which stops a web page borrowing the endpoint during a run. It doesn't stop a local process: the path is in anvil's argv.
 */
function startRelay(url: string, port: number): string {
  const path = `/${randomUUID()}`;
  relay = createHttpServer((req, res) => {
    const refuse = (status: number) => {
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    if (req.method !== "POST" || req.url !== path) return refuse(403);
    const chunks: Buffer[] = [];
    req.on("error", () => refuse(400));
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      try {
        const body = Buffer.concat(chunks);
        const parsed: unknown = JSON.parse(body.toString("utf8"));
        const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ method?: unknown }>;
        if (!calls.every((c) => relayAllows(c?.method))) return refuse(403);
        // Re-serialized: forwarding the raw body would let a duplicate or differently cased key hide a write from the check above.
        const upstream = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed) });
        const answer = Buffer.from(await upstream.arrayBuffer());
        if (!res.headersSent) res.writeHead(upstream.status, { "content-type": "application/json" });
        res.end(answer);
      } catch {
        refuse(502);
      }
    });
  });
  relay.listen(port, "127.0.0.1");
  return `http://127.0.0.1:${port}${path}`;
}

async function simulate(
  url: string,
  blockNumber: bigint,
  a: { chainId: number; migration: Address; owner: Address; newToken: Address; existing: bigint; topUpLater: bigint; held: bigint; totalDeposited: bigint },
  plan: Plan,
) {
  const port = await freePort();
  const relayPort = await freePort();
  const relayUrl = startRelay(url, relayPort);
  anvil = spawn("anvil", ["--fork-url", relayUrl, "--fork-block-number", blockNumber.toString(), "--port", String(port), "--host", "127.0.0.1", "--silent", "--retries", "12", "--timeout", "60000", "--no-storage-caching"], { stdio: "ignore" });
  const spawnFailed = new Promise<never>((_, no) => anvil!.once("error", (e) => no(new Error(`could not start anvil: ${e.message}`))));
  const local = `http://127.0.0.1:${port}`;
  const fork = createPublicClient({ transport: http(local, { retryCount: 0, timeout: 120_000 }) }) as PublicClient;
  const started = (async () => {
    for (let i = 0; ; i++) {
      try {
        await fork.getBlockNumber();
        return;
      } catch (error) {
        if (i > 300) throw error;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  })();
  await Promise.race([started, spawnFailed]);
  // A port race could put us on someone else's node. Confirm this is the fork asked for before believing anything from it.
  const [forkChain, forkBlock] = await Promise.all([fork.getChainId(), fork.getBlockNumber()]);
  if (forkChain !== a.chainId || forkBlock !== blockNumber) throw new SimulationMismatch(`the local fork is chain ${forkChain} block ${forkBlock}, expected chain ${a.chainId} block ${blockNumber}`);
  const rpc = (method: string, params: unknown[]) => fork.request({ method: method as never, params: params as never });
  await rpc("anvil_impersonateAccount", [a.owner]);
  await rpc("anvil_setBalance", [a.owner, "0x56BC75E2D63100000"]);

  const send = async (to: Address, data: Hex, what: string) => {
    const hash = (await rpc("eth_sendTransaction", [{ from: a.owner, to, data }])) as Hex;
    const receipt = await fork.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new SimulationMismatch(`${what} reverted on the fork`);
  };
  const m = <T>(functionName: string) => fork.readContract({ address: a.migration, abi: MIGRATION, functionName: functionName as never }) as Promise<T>;
  const balance = (who: Address) => fork.readContract({ address: a.newToken, abi: ERC20, functionName: "balanceOf", args: [who] });

  const approve = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [a.migration, plan.amount] });
  const deposit = encodeFunctionData({ abi: MIGRATION, functionName: "depositNewToken", args: [a.newToken, plan.amount, plan.rateWad] });
  await send(a.newToken, approve, "approve");
  await send(a.migration, deposit, "depositNewToken");

  const checks: Array<[string, bigint | number | string, bigint | number | string]> = [];
  const check = (name: string, got: bigint | number | string, want: bigint | number | string) => checks.push([name, got, want]);
  const [phase, rateWad, newToken, outstanding, lateReserve, credited, ownerAfter, migrationBalance, allowanceLeft] = await Promise.all([
    m<number>("phase"),
    m<bigint>("rateWad"),
    m<Address>("newToken"),
    m<bigint>("outstanding"),
    m<bigint>("lateReserve"),
    m<bigint>("newTokenDeposited"),
    balance(a.owner),
    balance(a.migration),
    fork.readContract({ address: a.newToken, abi: ERC20, functionName: "allowance", args: [a.owner, a.migration] }),
  ]);
  check("phase is Claiming", phase, PHASE_CLAIMING);
  check("rateWad", rateWad, plan.rateWad);
  check("newToken", getAddress(newToken), a.newToken);
  check("outstanding == floor(totalDeposited * rateWad / 1e18)", outstanding, plan.outstanding);
  check("newTokenDeposited == amount (a shortfall means the token takes a fee on transfer)", credited, plan.amount);
  check("lateReserve == amount - outstanding + any balance accepted beforehand", lateReserve, plan.amount - plan.outstanding + a.existing);
  check("contract balance == amount + any balance accepted beforehand", migrationBalance, plan.amount + a.existing);
  check("Safe balance == held - amount", ownerAfter, a.held - plan.amount);
  check("allowance fully spent", allowanceLeft, 0n);

  if (a.topUpLater > 0n) {
    await send(a.newToken, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [a.migration, a.topUpLater] }), "approve for topUp");
    await send(a.migration, encodeFunctionData({ abi: MIGRATION, functionName: "topUp", args: [a.topUpLater] }), "topUp");
    const [reserveAfterTopUp, outstandingAfter, ownerEnd] = await Promise.all([m<bigint>("lateReserve"), m<bigint>("outstanding"), balance(a.owner)]);
    check("after topUp: lateReserve == amount - outstanding + topUpLater + any balance accepted beforehand", reserveAfterTopUp, plan.amount - plan.outstanding + a.topUpLater + a.existing);
    check("after topUp: outstanding unchanged", outstandingAfter, plan.outstanding);
    check("after topUp: Safe balance == held - amount - topUpLater", ownerEnd, a.held - plan.amount - a.topUpLater);
  }
  return checks;
}

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older good plan behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({
    options: {
      migration: { type: "string" },
      "new-token": { type: "string" },
      "new-tokens-held": { type: "string" },
      operator: { type: "string" },
      "reserve-in-deposit": { type: "string" },
      "top-up-later": { type: "string" },
      "ack-total-reserve-bps": { type: "string" },
      "ack-safe-supply-bps": { type: "string" },
      "accept-existing-balance": { type: "string" },
      json: { type: "string" },
    },
  });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  for (const name of ["migration", "new-token", "operator"] as const) {
    if (!values[name] || !isAddress(values[name]!, { strict: false })) throw new Error(`--${name} must be an address`);
  }
  const migration = getAddress(values.migration!);
  const newToken = getAddress(values["new-token"]!);
  const operator = getAddress(values.operator!);
  const held = parseBaseUnits("new-tokens-held", values["new-tokens-held"]);
  const reserveInDeposit = parseBaseUnits("reserve-in-deposit", values["reserve-in-deposit"]);
  const topUpLater = values["top-up-later"] === undefined ? 0n : parseBaseUnits("top-up-later", values["top-up-later"]);
  const ack = values["ack-total-reserve-bps"] === undefined ? undefined : parseBaseUnits("ack-total-reserve-bps", values["ack-total-reserve-bps"]);
  const ackSupply = values["ack-safe-supply-bps"] === undefined ? undefined : parseBaseUnits("ack-safe-supply-bps", values["ack-safe-supply-bps"]);
  const acceptExisting = values["accept-existing-balance"] === undefined ? undefined : parseBaseUnits("accept-existing-balance", values["accept-existing-balance"]);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (!ALLOWED_CHAINS.has(chainId)) throw new Error(`chain id ${chainId} is neither Arc mainnet 5042 nor local 31337`);
  const head = await withRetry(() => client.getBlock());
  const blockNumber = head.number;
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  if (chainId === 5042 && headAge > MAX_HEAD_AGE_SECONDS) throw new PlanRefused(`the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber }) as Promise<T>);
  const t = <T>(functionName: string, args?: readonly unknown[]) => withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);

  if (((await withRetry(() => client.getCode({ address: migration, blockNumber }))) ?? "0x") === "0x") throw new PlanRefused(`no contract at migration ${migration}`);
  if (((await withRetry(() => client.getCode({ address: newToken, blockNumber }))) ?? "0x") === "0x") throw new PlanRefused(`no contract at new token ${newToken}`);
  const [phase, owner, oldToken, totalDeposited, maxSurplusBps, latePenaltyBps] = await Promise.all([m<number>("phase"), m<Address>("owner"), m<Address>("oldToken"), m<bigint>("totalDeposited"), m<bigint>("MAX_INITIAL_SURPLUS_BPS"), m<number>("latePenaltyBps")]);
  if (phase !== PHASE_WITHDRAWN) throw new PlanRefused(`the migration is in phase ${phase}. depositNewToken needs Withdrawn (${PHASE_WITHDRAWN})`);
  if (getAddress(oldToken) === newToken) throw new PlanRefused(`the new token is the old token ${oldToken}`);
  if (maxSurplusBps !== MAX_INITIAL_SURPLUS_BPS) throw new PlanRefused(`the contract's MAX_INITIAL_SURPLUS_BPS is ${maxSurplusBps}, and W1 says ${MAX_INITIAL_SURPLUS_BPS}: this isn't the contract that was audited. This reads one getter and is no check of the bytecode: runbook step 3 (W7) is`);
  const [ownerBalance, operatorBalance, existing, decimals, symbol, supply] = await Promise.all([t<bigint>("balanceOf", [owner]), t<bigint>("balanceOf", [operator]), t<bigint>("balanceOf", [migration]), t<number>("decimals"), t<string>("symbol"), t<bigint>("totalSupply")]);

  // The input that F-1 abuses. If holdings were worked out backwards from a rate, this is where it stops.
  if (ownerBalance !== held) throw new PlanRefused(`--new-tokens-held ${held} is not what the owner ${owner} holds: ${ownerBalance}. The amount comes from holdings, never from a rate`);
  // Equal to the Safe's balance isn't the same as complete. Step 9's buy-in lands on the operator, and a rate worked out
  // without those tokens is too low, permanently, and passes everything else here. That is F-1 by another route.
  if (operator !== owner && operatorBalance * 10_000n > held * OPERATOR_DUST_BPS) throw new PlanRefused(`the operator ${operator} still holds ${operatorBalance} of the new token. Move it to the Safe first: holdings left out of the plan lower the rate for good`);
  const safeSupplyBps = checkHoldingsComplete(held, supply, ackSupply);
  // Anyone can send the contract tokens before the deposit. Harmless, but it changes lateReserve, so it is stated, not assumed.
  if (existing !== 0n && acceptExisting !== existing) {
    throw new SimulationMismatch(`the migration already holds ${existing} of the new token, which would add to lateReserve. It is someone's donation and doesn't harm depositors. To plan around it, pass --accept-existing-balance ${existing}`);
  }
  if (existing === 0n && acceptExisting !== undefined && acceptExisting !== 0n) throw new PlanRefused(`--accept-existing-balance ${acceptExisting}, but the migration holds none`);

  const plan = computePlan({ newTokensHeld: held, reserveInDeposit, topUpLater, totalDeposited, ackTotalReserveBps: ack });

  const unit = (raw: bigint) => `${formatUnits(raw, decimals)} ${symbol}`;
  console.log(`chain ${chainId}, block ${blockNumber} (head, ${headAge}s old), migration ${migration}, owner ${owner}`);
  console.log(`new token ${newToken} (${symbol}, ${decimals} decimals). Check this address against the launch: nothing here can.`);
  console.log(`migration: oldToken ${oldToken}, latePenaltyBps ${latePenaltyBps}. Check these against the plan (W7).`);
  console.log(`read on-chain: totalDeposited ${totalDeposited}, MAX_INITIAL_SURPLUS_BPS ${maxSurplusBps}, owner holds ${ownerBalance}`);
  console.log(`inputs:        newTokensHeld ${held}, reserveInDeposit ${reserveInDeposit}, topUpLater ${topUpLater}`);
  console.log(`amount         = held - topUpLater = ${plan.amount} (${unit(plan.amount)})`);
  console.log(`rateWad        = floor((amount - reserveInDeposit) * 1e18 / totalDeposited) = ${plan.rateWad}`);
  console.log(`outstanding    = floor(totalDeposited * rateWad / 1e18) = ${plan.outstanding}`);
  console.log(`late reserve   = amount - outstanding = ${plan.lateReserveAfterDeposit}, of which ${plan.roundingToReserve} is the rate's rounding (at most ${plan.roundingBound})`);
  const pctOfSupply = (raw: bigint) => Number((raw * 10_000n) / supply) / 100;
  console.log(`depositors get ${Number(plan.depositorShareBps) / 100}% of what the Safe holds, which is ${pctOfSupply(plan.outstanding)}% of the new token's total supply. ${Number(plan.totalReserveBps) / 100}% of holdings goes to late claims.`);
  console.log(`READ THESE BEFORE SIGNING. The Safe holds ${Number(safeSupplyBps) / 100}% of the supply. PRD section 4 expects about 76.4% with no buy-in and about 91-95% with one. Less means tokens are somewhere else and the rate is too low for good. More tokens in the Safe than are meant for depositors would make it too high.`);

  const checks = await simulate(url, blockNumber, { chainId, migration, owner, newToken, existing, topUpLater, held, totalDeposited }, plan);
  console.log(`\nSIMULATED from the owner on a local fork at block ${blockNumber}:`);
  let bad = 0;
  for (const [name, got, want] of checks) {
    const ok = got === want;
    if (!ok) bad++;
    console.log(`  ${ok ? "ok      " : "MISMATCH"} ${name}: ${got}${ok ? "" : ` (expected ${want})`}`);
  }
  if (bad > 0) throw new SimulationMismatch(`${bad} of ${checks.length} checks failed. Do not sign`);

  const approveData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, plan.amount] });
  const depositData = encodeFunctionData({ abi: MIGRATION, functionName: "depositNewToken", args: [newToken, plan.amount, plan.rateWad] });
  console.log(`\nSAFE TRANSACTIONS, in order, from ${owner}. Nothing has been sent. Re-run this immediately before signing.`);
  console.log(`1. to ${newToken} (${symbol}), value 0`);
  console.log(`   approve(spender ${migration}, amount ${plan.amount})`);
  console.log(`   data ${approveData}`);
  console.log(`2. to ${migration} (ArgusMigration), value 0`);
  console.log(`   depositNewToken(newToken_ ${newToken}, amount ${plan.amount}, rateWad_ ${plan.rateWad})`);
  console.log(`   data ${depositData}`);
  const topUpTx = topUpLater > 0n ? { approveData: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, topUpLater] }), topUpData: encodeFunctionData({ abi: MIGRATION, functionName: "topUp", args: [topUpLater] }) } : undefined;
  if (topUpTx) {
    console.log(`THEN, in the open (topUp was simulated too):`);
    console.log(`3. to ${newToken}, value 0: approve(spender ${migration}, amount ${topUpLater})`);
    console.log(`   data ${topUpTx.approveData}`);
    console.log(`4. to ${migration}, value 0: topUp(amount ${topUpLater})`);
    console.log(`   data ${topUpTx.topUpData}`);
  }
  console.log(`\nPLAN OK: ${checks.length} of ${checks.length} checks passed.`);

  if (values.json) {
    writeFileSync(
      values.json,
      `${JSON.stringify({ chainId, block: blockNumber.toString(), migration, owner, newToken, amount: plan.amount.toString(), rateWad: plan.rateWad.toString(), outstanding: plan.outstanding.toString(), lateReserve: plan.lateReserveAfterDeposit.toString(), totalReserveBps: plan.totalReserveBps.toString(), depositorShareBps: plan.depositorShareBps.toString(), approveData, depositData, topUp: topUpTx ?? null }, null, 2)}\n`,
    );
  }
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof PlanRefused) {
        console.error(`REFUSED: ${error.message}`);
        return 2;
      }
      if (error instanceof SimulationMismatch) {
        console.error(`MISMATCH: ${error.message}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then((code) => {
    cleanUp();
    process.exit(code);
  });
