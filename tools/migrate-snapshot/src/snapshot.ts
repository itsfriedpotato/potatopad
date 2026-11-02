/**
 * Argus Migrate snapshot tool (PRD section 3). Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/snapshot.ts --token 0x... --block N \
 *       [--exclusions file] [--creation-block N] [--chunk 10000] [--out output]
 *
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 replay inconsistency; 3 supply self-check failed.
 * The RPC URL comes only from the environment and is never printed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { createPublicClient, getAddress, http, parseAbi, parseAbiItem, type Address, type PublicClient } from "viem";
import {
  applyTransfers,
  DEFAULT_EXCLUSIONS,
  fetchInChunks,
  partition,
  readExclusions,
  ReplayError,
  safeMessage,
  withRetry,
  type TransferLike,
} from "./lib.js";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const ERC20 = parseAbi(["function totalSupply() view returns (uint256)"]);

function fail(code: number, message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

/** Lowest block at which the token has code. Needs an archive-capable endpoint, like the replay itself. */
async function findCreationBlock(client: PublicClient, token: Address, latest: bigint): Promise<bigint> {
  const hasCode = async (block: bigint) =>
    ((await withRetry(`getCode ${block}`, () => client.getCode({ address: token, blockNumber: block }))) ?? "0x") !== "0x";
  if (!(await hasCode(latest))) throw new ReplayError(`token ${token} has no code at block ${latest}`);
  let low = 0n;
  let high = latest;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (await hasCode(mid)) high = mid;
    else low = mid + 1n;
  }
  return low;
}

/** Holders with code. PRD section 3 excludes every pool holding the token; only a human can tell a pool from a Safe. */
async function holdersWithCode(client: PublicClient, holders: Address[], block: bigint): Promise<Address[]> {
  const found: Address[] = [];
  const concurrency = 16;
  for (let i = 0; i < holders.length; i += concurrency) {
    const batch = holders.slice(i, i + concurrency);
    const codes = await Promise.all(
      batch.map((address) => withRetry(`getCode ${address}`, () => client.getCode({ address, blockNumber: block }))),
    );
    batch.forEach((address, j) => {
      if ((codes[j] ?? "0x") !== "0x") found.push(address);
    });
  }
  return found;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      token: { type: "string" },
      block: { type: "string" },
      exclusions: { type: "string" },
      "creation-block": { type: "string" },
      chunk: { type: "string", default: "10000" },
      out: { type: "string", default: "output" },
    },
  });

  const rpcUrl = process.env.ARC_RPC_URL;
  if (!rpcUrl) fail(1, "ARC_RPC_URL is not set");
  if (!values.token || !values.block) fail(1, "--token and --block are required");
  const token = getAddress(values.token);
  const snapshotBlock = BigInt(values.block);
  const chunk = BigInt(values.chunk!);
  if (chunk <= 0n) fail(1, "--chunk must be positive");

  const exclusions = new Map<Address, string>(DEFAULT_EXCLUSIONS as ReadonlyArray<[Address, string]>);
  if (values.exclusions) for (const [address, label] of readExclusions(values.exclusions)) exclusions.set(address, label);

  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  if (snapshotBlock > latest) fail(1, `snapshot block ${snapshotBlock} is beyond the chain head ${latest}`);

  const creationBlock =
    values["creation-block"] !== undefined ? BigInt(values["creation-block"]) : await findCreationBlock(client, token, snapshotBlock);
  if (creationBlock > snapshotBlock) fail(1, `creation block ${creationBlock} is after the snapshot block ${snapshotBlock}`);
  const chainId = await withRetry("getChainId", () => client.getChainId());
  console.log(`chain ${chainId}, token ${token}, replaying blocks ${creationBlock}..${snapshotBlock} (chunk ${chunk})`);

  let chunks = 0;
  const logs = await fetchInChunks<TransferLike>(
    creationBlock,
    snapshotBlock,
    chunk,
    async (from, to) => {
      const found = await client.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to, strict: true });
      return found.map((l) => ({
        from: l.args.from,
        to: l.args.to,
        value: l.args.value,
        blockNumber: l.blockNumber,
        logIndex: l.logIndex,
      }));
    },
    () => {
      chunks++;
    },
  );

  const balances = new Map<Address, bigint>();
  applyTransfers(balances, logs);
  const { included, excluded, includedTotal, excludedTotal } = partition(balances, new Set(exclusions.keys()));
  if (included.length === 0) throw new ReplayError("no holders left after exclusions: refusing to build an empty tree");

  // The one check that catches a gap in the logs, a rebasing token, or a token that moves balances silently.
  const totalSupply = await withRetry("totalSupply", () =>
    client.readContract({ address: token, abi: ERC20, functionName: "totalSupply", blockNumber: snapshotBlock }),
  );
  if (includedTotal + excludedTotal !== totalSupply) {
    const diff = totalSupply - includedTotal - excludedTotal;
    console.error(`SELF-CHECK FAILED: included ${includedTotal} + excluded ${excludedTotal} != totalSupply ${totalSupply} (difference ${diff})`);
    process.exit(3);
  }

  const tree = StandardMerkleTree.of(included.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
  const holders = included.map(([address, balance]) => ({
    address,
    balance: balance.toString(),
    proof: tree.getProof([address, balance.toString()]),
  }));

  const contracts = await holdersWithCode(client, included.map(([a]) => a), snapshotBlock);

  const out = values.out!;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "snapshot.csv"), ["address,balance", ...included.map(([a, b]) => `${a},${b}`)].join("\n") + "\n");
  writeFileSync(
    join(out, "excluded.csv"),
    ["address,balance,reason", ...excluded.map(([a, b]) => `${a},${b},${exclusions.get(a)}`)].join("\n") + "\n",
  );
  writeFileSync(join(out, "tree.json"), JSON.stringify(tree.dump(), null, 2) + "\n");
  writeFileSync(
    join(out, "proofs.json"),
    JSON.stringify(
      {
        chainId,
        token,
        snapshotBlock: snapshotBlock.toString(),
        creationBlock: creationBlock.toString(),
        root: tree.root,
        holderCount: holders.length,
        includedTotal: includedTotal.toString(),
        excludedTotal: excludedTotal.toString(),
        totalSupply: totalSupply.toString(),
        holders,
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(join(out, "holder-contracts.csv"), ["address,balance", ...contracts.map((a) => `${a},${balances.get(a)}`)].join("\n") + "\n");

  console.log(`logs replayed:     ${logs.length} in ${chunks} chunks`);
  console.log(`root:              ${tree.root}`);
  console.log(`holder count:      ${holders.length}`);
  console.log(`included total:    ${includedTotal}`);
  console.log(`excluded total:    ${excludedTotal} across ${excluded.length} addresses with a balance`);
  console.log(`totalSupply:       ${totalSupply}`);
  console.log(`self-check:        PASS (included + excluded == totalSupply at block ${snapshotBlock})`);
  if (contracts.length > 0) {
    console.log(`REVIEW BEFORE PUBLISHING: ${contracts.length} included holders have code, listed in holder-contracts.csv.`);
    console.log(`A pool or locker among them must be added to --exclusions (PRD section 3). A Safe is a legitimate holder.`);
  }
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  fail(1, safeMessage(error));
});
