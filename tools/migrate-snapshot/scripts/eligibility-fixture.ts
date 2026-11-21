/**
 * HH3: writes contracts-migrate/test/fixtures/eligibility-parity.json, the forge-readable parity fixture for the eligibility leaf,
 * from a synthetic in-memory dataset run through the checkpoint command's own code (lib.ts applyTransfers, lpCredits,
 * applyLpCredits, partition; checkpoint-lib.ts buildCheckpoint). No network.
 *
 *   npx tsx scripts/eligibility-fixture.ts [--check]
 *
 * --check writes nothing and exits 1 if the committed fixture isn't what this script builds.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { buildCheckpoint, parityFixture, type Checkpoint } from "../src/checkpoint-lib.js";
import { applyLpCredits, applyTransfers, DEAD, KAIRO_V3_POOL, lpCredits, partition, ZERO, type LpPosition, type TransferLike } from "../src/lib.js";

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PATH = join(here, "../../../contracts-migrate/test/fixtures/eligibility-parity.json");
export const FIXTURE_ROOT_INDEX = 0n;
const E = 10n ** 18n;

/** Account i of the synthetic set, a fixed address. */
export const account = (i: number): Address => getAddress(`0x${(0xa000 + i).toString(16).padStart(40, "0")}`);

/**
 * 24 snapshot accounts. At the checkpoint: some hold what they held, some sold some or all or sent some
 * away, two hold LP credited through a valued position, three deposited or late-deposited, and four
 * hold nothing at all (zero leaves). dEaD and the pool hold tokens and get no leaf.
 */
export function syntheticCheckpoint(): Checkpoint {
  const accounts = Array.from({ length: 24 }, (_, i) => account(i));
  let n = 0;
  const log = (from: Address, to: Address, value: bigint): TransferLike => {
    n++;
    return { from, to, value, blockNumber: BigInt(n), logIndex: 0, transactionHash: keccak256(toHex(`synthetic:${n}`)) as Hex };
  };
  const logs: TransferLike[] = [];
  accounts.forEach((a, i) => logs.push(log(ZERO, a, BigInt(i + 1) * 1_000n * E + BigInt(i))));
  logs.push(log(ZERO, KAIRO_V3_POOL, 500n * E));
  // Sold everything into the pool: accounts 7, 11, 15, 19 end at 0 (zero leaves); 3 too, but it holds a position credited below.
  for (const i of [3, 7, 11, 15, 19]) logs.push(log(accounts[i], KAIRO_V3_POOL, BigInt(i + 1) * 1_000n * E + BigInt(i)));
  // Sold part, or burned to dEaD.
  logs.push(log(accounts[0], KAIRO_V3_POOL, 400n * E));
  logs.push(log(accounts[5], DEAD, 1_234n));
  // Moved to an address outside the snapshot, which gets no leaf.
  logs.push(log(accounts[9], getAddress("0x00000000000000000000000000000000000beef1"), 10n * E));
  const balances = new Map<Address, bigint>();
  applyTransfers(balances, logs);
  // Two LPs hold valued positions in the excluded pool; dEaD holds one too, which stays excluded.
  const positions: LpPosition[] = [
    { tokenId: 11n, owner: accounts[3], amount: 77n * E, ownerExcluded: false },
    { tokenId: 12n, owner: accounts[20], amount: 5n * E + 3n, ownerExcluded: false },
    { tokenId: 13n, owner: DEAD, amount: 9n * E, ownerExcluded: true },
  ];
  applyLpCredits(balances, KAIRO_V3_POOL, lpCredits(positions));
  const parts = partition(balances, new Set([ZERO, DEAD, KAIRO_V3_POOL]));
  const deposits = new Map(accounts.map((a) => [a, { deposited: 0n, lateDeposited: 0n }]));
  deposits.set(accounts[1], { deposited: 2_000n * E + 1n, lateDeposited: 0n });
  deposits.set(accounts[2], { deposited: 0n, lateDeposited: 1_500n * E });
  deposits.set(accounts[4], { deposited: 100n, lateDeposited: 200n });
  // The deposited KAIRO left their wallets: take it out of their balances, as the chain would show at the checkpoint.
  const credited = new Map(parts.included);
  credited.set(accounts[1], credited.get(accounts[1])! - (2_000n * E + 1n));
  credited.set(accounts[2], credited.get(accounts[2])! - 1_500n * E);
  credited.set(accounts[4], credited.get(accounts[4])! - 300n);
  return buildCheckpoint({
    chainId: 31337,
    token: getAddress("0x387b9177cbd612d4727694D7bc0Fad6008e41Bbb"),
    migration: getAddress("0x00000000000000000000000000000000000a1600"),
    rootIndex: FIXTURE_ROOT_INDEX,
    checkpointBlock: 120n,
    checkpointBlockHash: keccak256(toHex("synthetic block 120")),
    snapshotRoot: keccak256(toHex("synthetic snapshot root")),
    snapshotBlock: 90n,
    configFingerprint: null,
    accounts,
    credited,
    deposits,
    // HH6: each account's snapshot amount is what it was minted; nothing here rises above it, so no leaf is capped.
    snapshotAmounts: new Map(accounts.map((a, i) => [a, BigInt(i + 1) * 1_000n * E + BigInt(i)])),
    previous: [],
    window: { windowStart: 120n, saleTx: keccak256(toHex("synthetic sale")), saleFirstLogIndex: 3 },
  });
}

export function fixtureText(): string {
  return parityFixture(syntheticCheckpoint(), FIXTURE_ROOT_INDEX);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = fixtureText();
  if (process.argv.includes("--check")) {
    const current = readFileSync(FIXTURE_PATH, "utf8");
    if (current !== text) {
      console.error(`ERROR: ${FIXTURE_PATH} isn't what scripts/eligibility-fixture.ts builds. Regenerate it`);
      process.exit(1);
    }
    console.log(`ok: ${FIXTURE_PATH} is current`);
  } else {
    writeFileSync(FIXTURE_PATH, text);
    console.log(`written: ${FIXTURE_PATH}`);
  }
}
