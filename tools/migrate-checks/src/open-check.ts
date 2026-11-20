/**
 * Round 8 T14: the pre-sign check for runbook step 3's openDeposits. It is the one call that fixes the snapshot's root, its block and
 * its URI for good (contracts-migrate/src/ArgusMigration.sol:251-263), and only the owner, the Portal 9 admin Safe, can make it.
 * It checks the snapshot file against the chain, builds the exact Safe transaction, and, given a proposed one, decodes it, holds it
 * to those values byte for byte, and runs it through the Safe's real execTransaction on a local fork. Read-only: every send goes to
 * the local fork.
 *
 *   ARC_RPC_URL=... npx tsx src/open-check.ts --migration 0x.. --migration-deploy-tx 0x.. --safe 0x.. --portal 0x.. \
 *       --snapshot output/proofs.json --uri ipfs://... (--expected [--json tx.json] | --tx proposed.json) [--block N]
 *
 * --expected prints the transaction and, with --json, writes it as a flat Safe transaction. It checks everything but the transaction.
 * --tx is what each signer runs on the transaction that will really be signed: flat { to, value, data, operation, nonce } or a Safe
 * transaction-builder export with one transaction.
 *
 * Exit codes: 0 every check passed; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 * With no ARC_RPC_URL this exits 1: a missing check must not look like a pass. Chain 31337 is for local proofs, and says so.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, decodeEventLog, decodeFunctionResult, encodeFunctionData, getAddress, http, isAddress, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { safeMessage, withRetry } from "./lib.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { planFromFile } from "./plan-modules.js";
import { FeeRefused, feeLine } from "./fee.js";
import { checkBalances, checkExcluded, checkPoolAccount, checkLpAgainstChain, checkLpSource, checkOpenCall, checkOpened, checkSnapshot, checkSupply, checkUri, isRevert, LP_POOL_ABI, NPM_ABI, OPEN_ABI, openDepositsData, OpenRefused, OpenSimFailed, parseSnapshot, positionValueCalls, uriKeccak, utc, type LpPosition, type LpReading, type OpenedEvent } from "./open-check-lib.js";
import { SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC } from "./own-launch.js";
import { parseSafeTxFile, readSafeTxHash, SAFE_ABI, TxFileRefused } from "./safe-tx.js";

const ALLOWED_CHAINS = new Set([5042, 31337]);
/** M1.10 R9-18: 60 s, the same as --block may lag (MAX_BLOCKS_BEHIND at Arc's 0.5 s blocks). 600 s let a stuck endpoint pass as current. */
const MAX_HEAD_AGE_SECONDS = 60n;
/** --block may be this far behind the head: about a minute on Arc. */
const MAX_BLOCKS_BEHIND = 120n;
const PHASE_CREATED = 0;
const BALANCE_CONCURRENCY = 16;
const MIGRATION = parseAbi([
  "function phase() view returns (uint8)",
  "function oldToken() view returns (address)",
  "function depositDuration() view returns (uint64)",
  "function cancelGrace() view returns (uint64)",
  "function merkleRoot() view returns (bytes32)",
  "function snapshotBlock() view returns (uint64)",
  "function snapshotUri() view returns (string)",
  "function depositEnd() view returns (uint256)",
  "function sourcePool() view returns (address)",
]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)"]);

async function balancesAt(client: PublicClient, token: Address, holders: readonly Address[], blockNumber: bigint): Promise<Map<Address, bigint>> {
  const out = new Map<Address, bigint>();
  for (let i = 0; i < holders.length; i += BALANCE_CONCURRENCY) {
    const batch = holders.slice(i, i + BALANCE_CONCURRENCY);
    const read = await Promise.all(batch.map((who) => withRetry(() => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber }))));
    batch.forEach((who, j) => out.set(who, read[j]));
  }
  return out;
}

/**
 * Each listed position as the chain has it at the snapshot block: its owner, whether it sits in the pool, and what the position
 * manager's own decreaseLiquidity and collect would give back, read-only from the owner with recipient 0 (R9-23). Nothing here comes
 * from the file. A valuation that reverts is recorded as unvaluable with its reason; an endpoint failure stops the run.
 */
/** Every listed position (credited and excluded owners'), each read from the manager at the snapshot block, and the pool's protocol fees. */
async function readCreditedPositions(client: PublicClient, a: { npm: Address; pool: Address; oldToken: Address; blockNumber: bigint; positions: ReadonlyArray<Pick<LpPosition, "tokenId">> }): Promise<{ readings: Map<bigint, LpReading>; protocolFees: bigint }> {
  const { npm, pool, blockNumber } = a;
  const at = { blockNumber };
  const poolRead = <T>(functionName: "token0" | "token1" | "fee") => withRetry(() => client.readContract({ address: pool, abi: LP_POOL_ABI, functionName, ...at }) as Promise<T>);
  const [token0, token1, fee] = await Promise.all([poolRead<Address>("token0"), poolRead<Address>("token1"), poolRead<number>("fee")]);
  const side = getAddress(token0) === getAddress(a.oldToken) ? 0 : getAddress(token1) === getAddress(a.oldToken) ? 1 : -1;
  if (side < 0) throw new OpenRefused("SNAPSHOT_LP_CHAIN", `the source pool ${pool} doesn't trade ${a.oldToken}`);
  const out = new Map<bigint, LpReading>();
  const [fees0, fees1] = await withRetry(() => client.readContract({ address: pool, abi: LP_POOL_ABI, functionName: "protocolFees", ...at }));
  for (const p of a.positions) {
    if (out.has(p.tokenId)) continue;
    const owner = await client.readContract({ address: npm, abi: NPM_ABI, functionName: "ownerOf", args: [p.tokenId], ...at }).then((o) => getAddress(o), () => null);
    const position = await client.readContract({ address: npm, abi: NPM_ABI, functionName: "positions", args: [p.tokenId], ...at }).catch(() => null);
    const inPool = position !== null && getAddress(position[2]) === getAddress(token0) && getAddress(position[3]) === getAddress(token1) && position[4] === fee;
    let value: bigint | null = null;
    let failure: string | undefined;
    if (owner !== null && position !== null && inPool) {
      const calls = positionValueCalls(p.tokenId, position[7]);
      let data: Hex | undefined;
      try {
        ({ data } = await withRetry(() => client.call({ account: owner, to: npm, data: encodeFunctionData({ abi: NPM_ABI, functionName: "multicall", args: [calls] }), ...at })));
      } catch (error) {
        if (!isRevert(error)) throw error;
        failure = safeMessage(error).split("\n")[0];
      }
      if (failure === undefined) {
        try {
          const results = decodeFunctionResult({ abi: NPM_ABI, functionName: "multicall", data: data ?? "0x" });
          const [c0, c1] = decodeFunctionResult({ abi: NPM_ABI, functionName: "collect", data: results[results.length - 1] });
          value = side === 0 ? c0 : c1;
        } catch {
          failure = "the manager's answer doesn't decode as multicall's results";
        }
      }
    }
    out.set(p.tokenId, { owner, inPool, value, failure });
  }
  return { readings: out, protocolFees: side === 0 ? fees0 : fees1 };
}

async function main(): Promise<number> {
  // Before parsing, so that a refused run can't leave an older transaction behind.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { migration: { type: "string" }, "migration-deploy-tx": { type: "string" }, safe: { type: "string" }, portal: { type: "string" }, snapshot: { type: "string" }, uri: { type: "string" }, expected: { type: "boolean" }, tx: { type: "string" }, block: { type: "string" }, json: { type: "string" }, plan: { type: "string" } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  if ((values.expected === true) === (values.tx !== undefined)) throw new Error("exactly one of --expected and --tx is required");
  if (values.json !== undefined && !values.expected) throw new Error("--json only goes with --expected");
  for (const name of ["migration", "safe", "portal"] as const) if (!values[name] || !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  if (!values["migration-deploy-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["migration-deploy-tx"])) throw new Error("--migration-deploy-tx must be the migration's deployment transaction hash, recorded at runbook step 3");
  if (!values.snapshot) throw new Error("--snapshot must be the proofs.json that tools/migrate-snapshot wrote");
  if (values.uri === undefined) throw new Error("--uri is required: the exact published location of the snapshot, as it will be posted on chain");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const migration = getAddress(values.migration!);
  const safe = getAddress(values.safe!);
  const portal = getAddress(values.portal!);
  // DD3, and HH1: the fee is set before openDeposits and locked from then on, so every signer sees it here.
  const { allowedModules, fee } = planFromFile(values.plan, [["--safe", safe], ["--migration", migration], ["--portal", portal]]);
  const uri = values.uri;
  checkUri(uri);
  const snapshot = parseSnapshot(readFileSync(values.snapshot, "utf8"));

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (!ALLOWED_CHAINS.has(chainId)) throw new Error(`chain id ${chainId} is not Arc mainnet 5042 (or a local 31337 for proofs)`);
  const head = await withRetry(() => client.getBlock());
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  // On Arc only, as plan-step10 does: a local proof chain mines only when sent to, and its output says it is not for signing.
  if (chainId === 5042 && headAge > MAX_HEAD_AGE_SECONDS) throw new OpenRefused("MIGRATION", `STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const block = values.block === undefined ? head.number : BigInt(values.block);
  if (block > head.number) throw new Error(`block ${block} is beyond the head ${head.number}`);
  if (head.number - block > MAX_BLOCKS_BEHIND) throw new OpenRefused("MIGRATION", `STALE_READ: block ${block} is ${head.number - block} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);

  // ---- the migration: R-13 and Y7's checks, then Created, which is the only phase openDeposits runs in
  const problem = await migrationProblem({ client, chainId, block, migration, deployTx: values["migration-deploy-tx"]!.toLowerCase() as Hex, safe, portal });
  if (problem) throw new OpenRefused("MIGRATION", problem);
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const [phase, oldToken, depositDuration, cancelGrace] = await Promise.all([m<number>("phase"), m<Address>("oldToken"), m<bigint>("depositDuration"), m<bigint>("cancelGrace")]);
  if (phase !== PHASE_CREATED) throw new OpenRefused("WRONG_PHASE", `the migration is in phase ${phase}. openDeposits runs once, in Created (${PHASE_CREATED}): it has already been opened, or cancelled`);
  const threshold = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getThreshold", blockNumber: block })).catch(() => 0n);
  if (threshold === 0n) throw new OpenRefused("NOT_A_SAFE", `${safe} doesn't answer getThreshold, so it isn't a Safe`);
  const liveModules = await requireStatedModules(client, safe, allowedModules, block);
  for (const l of modulesLines(safe, liveModules)) console.log(l);
  console.log(`${feeLine(fee)}: this is the fee holders are told at step 4; it must not change after openDeposits.`);
  const safeNonce = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce", blockNumber: block }));

  // ---- the snapshot: the file, then the chain at its block
  const root = checkSnapshot(snapshot, { chainId, oldToken, readBlock: block });
  const supply = await withRetry(() => client.readContract({ address: snapshot.token, abi: ERC20, functionName: "totalSupply", blockNumber: snapshot.snapshotBlock }));
  checkSupply(snapshot.totalSupply, supply, snapshot.snapshotBlock);
  const onChain = await balancesAt(client, snapshot.token, snapshot.holders.map((h) => h.address), snapshot.snapshotBlock);
  checkBalances(snapshot.holders, onChain, snapshot.otherLp.credits, snapshot.snapshotBlock);
  // A credit can't be checked against balanceOf, so with "include" each one is re-derived from the position manager itself.
  let lpChecked = 0;
  let poolAccount: ReturnType<typeof checkPoolAccount> | null = null;
  let poolBalance = 0n;
  let protocolFees = 0n;
  let unvaluableReadings: ReadonlyMap<bigint, LpReading> = new Map();
  if (snapshot.otherLp.decision === "include") {
    const sourcePool = getAddress(await m<Address>("sourcePool"));
    checkLpSource(snapshot.otherLp, { chainId, sourcePool });
    const read = await readCreditedPositions(client, { npm: snapshot.otherLp.positionManager, pool: sourcePool, oldToken, blockNumber: snapshot.snapshotBlock, positions: [...snapshot.otherLp.positions, ...snapshot.otherLp.excludedOwnerPositions] });
    lpChecked = checkLpAgainstChain(snapshot.otherLp, { chainId, sourcePool, readings: read.readings, unvaluable: snapshot.unvaluable });
    unvaluableReadings = read.readings;
    // Round 3, M-1: the pool's whole balance is the listed positions plus its fees, so no LP position was left out of the file.
    protocolFees = read.protocolFees;
    poolBalance = await withRetry(() => client.readContract({ address: snapshot.token, abi: ERC20, functionName: "balanceOf", args: [sourcePool], blockNumber: snapshot.snapshotBlock }));
    // R10-07: the refusal names the unvaluable positions, whose KAIRO is in the figure.
    poolAccount = checkPoolAccount(snapshot.otherLp, { poolBalance, protocolFees }, snapshot.unvaluable.map((u) => u.tokenId));
  }
  // Tools audit round 2, M-1: every exclusion against the chain too. With the leaves and the supply, this proves no holder is missing.
  // After the LP re-derivation, whose refusals are the more specific ones.
  const excludedOnChain = await balancesAt(client, snapshot.token, snapshot.excluded.map((e) => e.address), snapshot.snapshotBlock);
  checkExcluded(snapshot.excluded, excludedOnChain, snapshot.otherLp, snapshot.snapshotBlock);
  const data = openDepositsData(root, snapshot.snapshotBlock, uri);

  const credited = [...snapshot.otherLp.credits.values()].reduce((s, v) => s + v, 0n);
  const lines = [
    `OPEN-CHECK, chain ${chainId}${chainId === 31337 ? " (LOCAL CHAIN, NOT FOR SIGNING: the head's age was not checked)" : ""}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}.`,
    ...(await migrationSummary({ client, chainId, block, migration })),
    `\nWHAT openDeposits FIXES FOR GOOD. Read each line against the published snapshot. It runs once, and no call changes any of it afterwards: a wrong value can only be undone by cancel(), which ends the migration.`,
    `  1. Root ${root}: rebuilt here from the file's ${snapshot.holders.length} leaves, equal to the file's root, and every holder's proof verifies against it.`,
    `  2. Snapshot block ${snapshot.snapshotBlock}. Every leaf equals the holder's balanceOf at that block${snapshot.otherLp.decision === "include" ? " plus its LP credit" : ""}, ${snapshot.holders.length} of ${snapshot.holders.length} read. totalSupply there is ${supply}: included ${snapshot.includedTotal} + excluded ${snapshot.excludedTotal}.`,
    `     Left out, ${snapshot.excluded.length} addresses, each equal to its balanceOf at that block${snapshot.otherLp.credits.size > 0 ? ` (the LP pool's less the ${credited} raw credited to LPs)` : ""}; leaves and exclusions together are the whole supply, so no holder is missing. Check each against the published exclusions. The reason is the file's, not checked here:`,
    ...snapshot.excluded.map((e) => `       ${e.address} ${e.balance} raw, ${JSON.stringify(e.reason)}`),
    `  3. URI ${JSON.stringify(uri)}, ${uri.length} bytes, keccak ${uriKeccak(uri)}. Compare it with where the CSV, tree and root were published.`,
    `  4. KAIRO in other LP ranges of ${snapshot.otherLp.pool}: decision ${snapshot.otherLp.decision.toUpperCase()}, ${snapshot.otherLp.positions.length} positions holding ${snapshot.otherLp.kairoOutsideExcluded} raw, ${credited} raw credited to ${snapshot.otherLp.credits.size} leaves.${snapshot.otherLp.decision === "none" ? " None held any." : ""}`,
    ...(snapshot.otherLp.decision === "include" ? [`     Every listed position re-derived here, not taken from the file: ${lpChecked} positions (${snapshot.otherLp.positions.length} credited, ${snapshot.otherLp.excludedOwnerPositions.length} of excluded owners), each its owner's at the snapshot block, in the migration's sourcePool, and giving back exactly the listed amount through ${snapshot.otherLp.positionManager}'s own collect.`] : []),
    ...(poolAccount ? [`     The pool's account at the snapshot block: balance ${poolBalance} = listed positions ${poolAccount.positionsTotal} + protocol fees ${protocolFees} + ${poolAccount.unexplained} ${poolAccount.stated ? `STATED BY HAND IN THE SNAPSHOT (--ack-pool-unexplained-raw), NOT EXPLAINED. It could hide an LP position left out of the file: before signing, compare it with scripts/explain-pool-inflow.ts --block ${snapshot.snapshotBlock}, which must total exactly this` : "of rounding. So no LP position was left out of the file"}.`] : []),
    ...(snapshot.unvaluable.length > 0
      ? [
          `     WARNING (R9-23): ${snapshot.unvaluable.length} position${snapshot.unvaluable.length > 1 ? "s" : ""} couldn't be valued by the manager's own exit even with recipient 0, and count${snapshot.unvaluable.length > 1 ? "" : "s"} 0. Their KAIRO stays in the pool's account. ${snapshot.otherLp.decision === "include" ? "This check's own read is also unvaluable for exactly these, and no other:" : "Under this decision no position is re-read here:"}`,
          ...snapshot.unvaluable.map((u) => `       position ${u.tokenId} of ${u.owner}: the snapshot says ${JSON.stringify(u.reason)}${unvaluableReadings.get(u.tokenId)?.failure ? `; this read: ${JSON.stringify(unvaluableReadings.get(u.tokenId)!.failure)}` : ""}`),
        ]
      : []),
    `     The snapshot tool reconciled ${snapshot.reconciled.addresses} addresses against balanceOf over ${snapshot.reconciled.logs} Transfer logs.`,
    `  5. The caller is the Safe ${safe}, the migration's owner and only possible caller: a CALL to ${migration}, no value, no refund, at Safe nonce ${safeNonce}.`,
    `     Deposits then run for ${depositDuration} s. Once depositEnd + cancelGrace (${cancelGrace} s more) passes with the migration still Open, ANYONE can cancelStale it (PRD v1.0 ruling C5): the Safe must withdraw before then.`,
  ];
  for (const line of lines) console.log(line);

  if (values.expected) {
    if (values.json) writeFileSync(values.json, `${JSON.stringify({ to: migration, value: "0", data, operation: 0, nonce: safeNonce.toString() }, null, 2)}\n`);
    console.log(`\n  to ${migration}, value 0, operation 0, nonce ${safeNonce}\n  data ${data}`);
    console.log(`\nNOT CHECKED YET as a transaction. Each signer runs --tx on the transaction that will really be signed.`);
    return 0;
  }

  const tx = parseSafeTxFile(readFileSync(values.tx!, "utf8"), { chainId, safe });
  checkOpenCall(tx, { migration, root, snapshotBlock: snapshot.snapshotBlock, uri, safeNonce });

  // ---- the exact transaction, from the Safe, at the read block
  const fork = await startFork(url, block, chainId);
  const execution = await execThroughSafe(fork.rpc, fork.client, safe, tx);
  const { receipt } = execution;
  if (receipt.status !== "success") throw new OpenSimFailed("SIM_REVERTED", `openDeposits reverted on the fork, in the Safe's real execTransaction (gas used ${receipt.gasUsed}). Do not sign`);
  const fromSafe = receipt.logs.filter((l) => getAddress(l.address) === safe);
  if (fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC) || !fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC)) throw new OpenSimFailed("SIM_SAFE_FAILED", "the Safe didn't log ExecutionSuccess: the outer call succeeded, and openDeposits inside it didn't");
  const events: OpenedEvent[] = receipt.logs
    .filter((l) => getAddress(l.address) === migration)
    .flatMap((l) => {
      try {
        const e = decodeEventLog({ abi: OPEN_ABI, eventName: "DepositsOpened", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
        return [{ root: e.root, snapshotBlock: e.snapshotBlock, uri: e.uri, depositEnd: e.depositEnd }];
      } catch {
        return [];
      }
    });
  const f = <T>(functionName: string) => fork.client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never }) as Promise<T>;
  const [simPhase, merkleRoot, simBlock, snapshotUri, depositEnd] = await Promise.all([f<number>("phase"), f<Hex>("merkleRoot"), f<bigint>("snapshotBlock"), f<string>("snapshotUri"), f<bigint>("depositEnd")]);
  const mined = await fork.client.getBlock({ blockNumber: receipt.blockNumber });
  checkOpened({ events, phase: simPhase, merkleRoot, snapshotBlock: simBlock, snapshotUri, depositEnd, minedTimestamp: mined.timestamp, depositDuration }, { root, snapshotBlock: snapshot.snapshotBlock, uri });
  const safeTxHash = await readSafeTxHash(client, safe, tx, tx.nonce ?? safeNonce, block);

  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${receipt.gasUsed}:`);
  console.log(`  ok the Safe logged ExecutionSuccess, and the migration emitted one DepositsOpened with exactly this root, block and URI`);
  console.log(`  ok the migration is Open, and merkleRoot, snapshotBlock and snapshotUri read back equal`);
  console.log(`  ok depositEnd is the block's time + depositDuration. Executed at the fork's time, deposits would close at ${utc(depositEnd)}, and cancelStale would open to anyone at ${utc(depositEnd + cancelGrace)}. On chain both count from the real execution`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent. IRREVERSIBLE: once it executes, the root, the snapshot block and the URI are fixed for good.`);
  console.log(`  to ${tx.to}, value 0, operation 0, safeTxGas ${tx.safeTxGas} (openDeposits keeps 0: R9-09's measured safeTxGas is for the sale batch and the launch only)`);
  console.log(`  data ${tx.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
  console.log(`\nOPEN-CHECK OK${chainId === 31337 ? " (LOCAL CHAIN, NOT FOR SIGNING)" : ""}.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof OpenRefused || error instanceof TxFileRefused || error instanceof ModulesRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof OpenSimFailed || error instanceof ForkFailed) {
        console.error(`SIMULATION: ${safeMessage(error)}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then(async (code) => {
    await stopFork();
    // Leave by itself once the fork's children and sockets are gone. On Windows, Node 24.14's process.exit() after HTTP traffic can
    // trip a libuv assertion (measured with plain node too) and turn a refusal (2) into a crash code. The unref'd timer only backs
    // that up, so this can't hang.
    process.exitCode = code;
    setTimeout(() => process.exit(code), 3_000).unref();
  });
