/**
 * Argus Migrate snapshot tool (PRD section 3). Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/snapshot.ts --token 0x... --block N \
 *       [--exclusions file] [--creation-block N] [--chunk 10000] [--out output] \
 *       [--lp-pool 0x...|none] [--position-manager 0x...] [--other-lp include|exclude] [--ack-pool-unexplained-raw N]
 *
 * Round 8 T15:
 *  - The supply check can't see a dropped or repeated transfer between two holders, because the total doesn't move. So no log may
 *    come back twice (by transaction and log index), none may sit outside the range asked for, and every address any log touched
 *    is compared with the token's own balanceOf at the snapshot block. Any difference stops the run.
 *  - KAIRO in other LPs' positions in the excluded pool (about 17.3M at block 29,194,401) belongs to those LPs, not the pool. The
 *    tool finds every position the shared position manager holds in the pool, values each at the snapshot block with the manager's
 *    own decreaseLiquidity and collect, read-only from its owner, and proves the list is whole against the pool's balance. If any
 *    owner that isn't excluded holds some, a person decides: --other-lp include credits each owner's KAIRO to their leaf, and
 *    --other-lp exclude leaves it out with the pool. Without a decision there is no root.
 *
 * R9-25: reads are batched. Every eth_call that doesn't depend on its sender (totalSupply aside: balanceOf, the pool's reads,
 * ownerOf, positions, protocolFees) goes through Multicall3's aggregate3 (lib.ts MULTICALL3, pinned by address and code hash and
 * checked at the head and at the snapshot block), at the snapshot block, at most MULTICALL_BATCH calls per eth_call and one in flight
 * at a time; each call's failure is its own, and none is ever read as zero. getCode, getLogs, the receipts and the position
 * valuations (an eth_call from the owner, which Multicall3 can't make) use JSON-RPC batching: up to RPC_BATCH (LOG_BATCH for getLogs)
 * calls in one HTTP request, one request in flight at a time, every call still retried on its own by withRetry, rate limits waited
 * out as before.
 *
 * HH3: the credit rules themselves live in credit.ts (computeCredits), which the checkpoint command (checkpoint.ts) runs too, so the
 * two can't drift. Owner ruling 2026-11-20: 0x...dEaD's balances and positions are skipped, never a stop (credit.ts). R10-24: the
 * stated pool figure is normalised (lib.ts normaliseRaw) before it is compared or written. config.json records the run's config.
 *
 * Exit codes (R9-18: every one this file can return, README.md lists the same): 0 ok; 1 bad input (a missing or malformed flag,
 * ARC_RPC_URL unset, a block past the head, an unreadable exclusions file) or any other unexpected error, such as an output file
 * that can't be written; 2 an RPC failure (every read goes through withRetry, which retries and then throws a ReplayError) or a
 * replay inconsistency: negative balance, a repeated or stray log, malformed exclusions, an empty tree, a position that can't be
 * named, a direct position, Multicall3 missing or not the pinned code; 3 a self-check against the chain failed (supply, a balance,
 * the pool's account, credits past the pool); 4 a decision is needed (--other-lp). The RPC URL comes only from the environment and
 * is never printed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { createPublicClient, formatUnits, getAddress, http, isAddress, type Address, type PublicClient } from "viem";
import { computeCredits, ERC20, findCreationBlock, holdersWithCode, mcRead, RPC_BATCH } from "./credit.js";
import { configFile, deadDirectField } from "./checkpoint-lib.js";
import {
  ARC_V3_POSITION_MANAGER,
  checkedBatchFetch,
  DecisionNeeded,
  DEFAULT_EXCLUSIONS,
  KAIRO_V3_POOL,
  listedOtherPositions,
  normaliseRaw,
  readExclusions,
  ReplayError,
  safeMessage,
  SelfCheckError,
  unvaluableField,
  withRetry,
} from "./lib.js";

function fail(code: number, message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(code);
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
      "lp-pool": { type: "string" },
      "position-manager": { type: "string" },
      "other-lp": { type: "string" },
      "ack-pool-unexplained-raw": { type: "string" },
    },
  });

  const rpcUrl = process.env.ARC_RPC_URL;
  if (!rpcUrl) fail(1, "ARC_RPC_URL is not set");
  if (!values.token || !values.block) fail(1, "--token and --block are required");
  const token = getAddress(values.token);
  const snapshotBlock = BigInt(values.block);
  const chunk = BigInt(values.chunk!);
  if (chunk <= 0n) fail(1, "--chunk must be positive");
  const decision = values["other-lp"];
  if (decision !== undefined && decision !== "include" && decision !== "exclude") fail(1, "--other-lp must be include or exclude");
  const lpPoolText = values["lp-pool"] ?? KAIRO_V3_POOL;
  if (lpPoolText !== "none" && !isAddress(lpPoolText, { strict: true })) fail(1, "--lp-pool must be an address, or none");
  const npmText = values["position-manager"] ?? ARC_V3_POSITION_MANAGER;
  if (!isAddress(npmText, { strict: true })) fail(1, "--position-manager must be an address");
  // R10-24: normalised (whitespace and leading zeros dropped) before it is compared or written, so proofs.json carries one canonical form.
  const ackRaw = values["ack-pool-unexplained-raw"];
  const ackText = ackRaw === undefined ? undefined : normaliseRaw(ackRaw);
  if (ackText === null) fail(1, "--ack-pool-unexplained-raw must be digits only");

  const exclusions = new Map<Address, string>(DEFAULT_EXCLUSIONS as ReadonlyArray<[Address, string]>);
  if (values.exclusions) for (const [address, label] of readExclusions(values.exclusions)) exclusions.set(address, label);

  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  // R9-25: the same endpoint, with calls made together sent as one JSON-RPC batch (inBatches and fetchRangesBatched bound how many).
  const batchClient = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 120_000, batch: { batchSize: RPC_BATCH, wait: 0 }, fetchFn: checkedBatchFetch() }) }) as PublicClient;
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  if (snapshotBlock > latest) fail(1, `snapshot block ${snapshotBlock} is beyond the chain head ${latest}`);

  const creationBlock =
    values["creation-block"] !== undefined ? BigInt(values["creation-block"]) : await findCreationBlock(client, token, snapshotBlock);
  if (creationBlock > snapshotBlock) fail(1, `creation block ${creationBlock} is after the snapshot block ${snapshotBlock}`);
  const chainId = await withRetry("getChainId", () => client.getChainId());
  const out = values.out!;
  const lpPool = lpPoolText === "none" ? "none" : getAddress(lpPoolText);
  const c = await computeCredits({
    client,
    batchClient,
    chainId,
    token,
    block: snapshotBlock,
    latest,
    creationBlock,
    chunk,
    exclusions,
    lpPool,
    positionManager: getAddress(npmText),
    decision: decision as "include" | "exclude" | undefined,
    ackUnexplained: ackText === undefined ? undefined : BigInt(ackText),
    otherLpCsv: join(out, "other-lp.csv"),
    onScan: (scan) => {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "other-lp.csv"), ["tokenId,owner,amount,ownerExcluded", ...scan.positions.map((p) => `${p.tokenId},${p.owner},${p.amount},${p.ownerExcluded}`)].join("\n") + "\n");
    },
  });
  const { mc, logs, chunks, totalSupply, touched, scan, outside, recorded, credits, credited, balances } = c;
  const { included, excluded, includedTotal, excludedTotal } = c.parts;

  const tree = StandardMerkleTree.of(included.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
  const holders = included.map(([address, balance]) => ({
    address,
    balance: balance.toString(),
    proof: tree.getProof([address, balance.toString()]),
  }));

  const { withCode: contracts, delegated } = await holdersWithCode(batchClient, included.map(([a]) => a), snapshotBlock);
  const delegatedSet = new Set(delegated.map(([a]) => a));
  const plainContracts = contracts.filter((a) => !delegatedSet.has(a));
  const delegatedTotal = delegated.reduce((s, [a]) => s + (balances.get(a) ?? 0n), 0n);
  const plainTotal = plainContracts.reduce((s, a) => s + (balances.get(a) ?? 0n), 0n);
  const decimals = await withRetry("decimals", mcRead<number>(mc, token, ERC20, "decimals")).catch(() => null);
  const human = (raw: bigint) => (decimals === null ? `${raw} raw` : `${formatUnits(raw, decimals)} (${raw} raw)`);

  writeFileSync(join(out, "snapshot.csv"), ["address,balance", ...included.map(([a, b]) => `${a},${b}`)].join("\n") + "\n");
  writeFileSync(
    join(out, "excluded.csv"),
    ["address,balance,reason", ...excluded.map(([a, b]) => `${a},${b},${exclusions.get(a)}`)].join("\n") + "\n",
  );
  writeFileSync(join(out, "lp-credits.csv"), ["address,amount", ...credits.map(([a, v]) => `${a},${v}`)].join("\n") + "\n");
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
        // Tools audit round 2, M-1 (M1.8): the excluded addresses themselves, so open-check can read each one's balanceOf and prove
        // that leaves + exclusions are the whole supply, and signers see who is left out. The LP pool's row is less its LP credits.
        // Round 3, M-1: every exclusion, a zero balance too, so an excluded owner of a pool position (a locker holding no tokens itself)
        // is on the list open-check holds the excluded-owner positions to. The rows still add up to excludedTotal.
        excluded: [...exclusions.keys()].map((address) => ({ address, balance: (balances.get(address) ?? 0n).toString(), reason: exclusions.get(address) ?? "" })),
        totalSupply: totalSupply.toString(),
        reconciled: { addresses: touched.length, logs: logs.length },
        otherLp: {
          decision: recorded,
          pool: scan.pool,
          positionManager: scan.positionManager,
          skipped: scan.skipped,
          kairoOutsideExcluded: outside.toString(),
          // R9-23 (format agreed with open-check, d5874e50): an unvaluable position stays here at kairo "0", with no credit row.
          positions: listedOtherPositions(scan.positions, scan.unvaluable).map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString(), credited: recorded === "include" })),
          credits: credits.map(([address, amount]) => ({ address, amount: amount.toString() })),
          excludedOwnerPositions: scan.positions.filter((p) => p.ownerExcluded).map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString() })),
          poolAccount: scan.account && { poolBalance: scan.account.poolBalance.toString(), positionsTotal: scan.account.positionsTotal.toString(), protocolFees: scan.account.protocolFees.toString(), unexplained: scan.account.unexplained.toString(), statedByHand: ackText ?? null, ...(scan.account.deadDirect > 0n ? { deadDirect: scan.account.deadDirect.toString() } : {}) },
          // Owner ruling 2026-11-20: dEaD's live direct positions, valued and excluded. Left out when there are none.
          ...deadDirectField(scan.deadDirect),
        },
        // R9-23: positions whose valuation by the manager's own collect (recipient 0) reverted. Each stays in otherLp.positions or
        // otherLp.excludedOwnerPositions at kairo "0" with no credit row, and its KAIRO counts as unexplained in the pool's account.
        // Left out when there are none, so a file with no unvaluable position is byte-identical to one from before M1.10.
        ...unvaluableField(scan.unvaluable),
        holders,
      },
      null,
      2,
    ) + "\n",
  );
  // HH3: the run's own configuration, which the checkpoint command reads back so it applies exactly the same rules.
  writeFileSync(join(out, "config.json"), configFile({ chainId, token, snapshotBlock, creationBlock, lpPool, positionManager: getAddress(npmText), otherLp: recorded, ackPoolUnexplainedRaw: scan.account ? (ackText ?? null) : null, exclusions }));
  writeFileSync(join(out, "holder-contracts.csv"), ["address,balance", ...contracts.map((a) => `${a},${balances.get(a)}`)].join("\n") + "\n");
  // R9-22: the EIP-7702 delegated EOAs among them, with the contract each delegates to.
  writeFileSync(join(out, "holder-eip7702.csv"), ["address,balance,delegate", ...delegated.map(([a, d]) => `${a},${balances.get(a)},${d}`)].join("\n") + "\n");

  console.log(`logs replayed:     ${logs.length} in ${chunks} chunks, no log twice`);
  console.log(`root:              ${tree.root}`);
  console.log(`holder count:      ${holders.length}`);
  console.log(`included total:    ${includedTotal}`);
  console.log(`excluded total:    ${excludedTotal} across ${excluded.length} addresses with a balance`);
  console.log(`totalSupply:       ${totalSupply}`);
  console.log(`self-check:        PASS (included + excluded == totalSupply at block ${snapshotBlock})`);
  console.log(`other LP decision: ${recorded}${recorded === "include" ? `, ${credited} raw credited to ${credits.length} owners (lp-credits.csv)` : recorded === "exclude" ? `, ${outside} raw left out with the pool` : ""}`);
  console.log(`holders with code:  ${contracts.length} included holders have code (holder-contracts.csv): ${delegated.length} EIP-7702 delegated EOAs holding ${human(delegatedTotal)} (holder-eip7702.csv), and ${plainContracts.length} contracts holding ${human(plainTotal)}`);
  console.log(`reads:              ${mc.stats.calls} eth_calls in ${mc.stats.requests} Multicall3 aggregate3 requests`);
  if (scan.unvaluable.length > 0) console.log(`UNVALUABLE:         ${scan.unvaluable.length} positions couldn't be valued and are credited 0 (proofs.json "unvaluable"); see the warnings above`);
  if (plainContracts.length > 0) {
    console.log(`REVIEW BEFORE PUBLISHING: ${plainContracts.length} included holders are contracts (not EIP-7702 delegated EOAs, which are key-held wallets), listed in holder-contracts.csv with the ${delegated.length} delegated EOAs.`);
    console.log(`A pool or locker among them must be added to --exclusions (PRD section 3). A Safe is a legitimate holder.`);
  }
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  if (error instanceof SelfCheckError) fail(3, error.message);
  if (error instanceof DecisionNeeded) fail(4, error.message);
  fail(1, safeMessage(error));
});
