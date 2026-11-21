/**
 * HH3, for the fork proofs that aren't about the checkpoint: plan-step10 refuses step 9 until the migration has an eligibility root at
 * the sale's block (NO_ELIGIBILITY_ROOT, CHECKPOINT_NOT_SALE_BLOCK). These proofs measure the sale, the launch and the rate, so instead
 * of a full checkpoint replay each one gets a stub root written straight into the migration's storage on the LOCAL fork: one entry,
 * root keccak256("stub checkpoint"), at the sale's block. Synchronous (cast), so the rigs' synchronous tool runners can call it, and no
 * transaction is sent, so no balance moves (on Arc the gas token is USDC, which the proofs count).
 *
 * The real path (tools/migrate-snapshot checkpoint, eligibility-root, the Safe's addEligibilityRoot) is what rehearse:live runs, and
 * the contract's own rules are proven by contracts-migrate/test/ArgusMigration.eligibility.t.sol and the fork test.
 */
import { spawnSync } from "node:child_process";
import { encodeAbiParameters, keccak256, toHex, type Address, type Hex } from "viem";

/**
 * `forge inspect ArgusMigration storageLayout` at M1.12: eligibilityRoots is still slot 26, now a dynamic array of { bytes32 root;
 * uint64 checkpointBlock; uint256 lateTotal } (three slots each). The stub leaves lateTotal at 0 (HH5's L = 0), so depositNewToken's rate
 * is C / D, the arithmetic these proofs measured before HH5, and the late reserve is 0: a proof that sends a late claim uploads a real root.
 */
export const ELIGIBILITY_ROOTS_SLOT = 26n;
const STUB_ROOT = keccak256(toHex("stub checkpoint"));

function cast(args: string[], rpcUrl: string): string {
  const r = spawnSync("cast", [...args, "--rpc-url", rpcUrl], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`cast ${args[0]} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

const word = (n: bigint): Hex => `0x${n.toString(16).padStart(64, "0")}`;

/**
 * Writes one stub root at `saleTx`'s block, if the migration has no root or only this stub (then the stub follows the sale the command
 * names: plan-step10 checks the sale itself first, so a wrong --sale-tx is refused there, not here). A real root is never touched.
 * Returns the block written, or null.
 */
export function stubCheckpointAtSale(rpcUrl: string, migration: Address, saleTx: Hex): bigint | null {
  const base = BigInt(keccak256(encodeAbiParameters([{ type: "uint256" }], [ELIGIBILITY_ROOTS_SLOT])));
  // A case that points the tool at a dead or wrong endpoint gets no stub: the tool's own refusal is what it tests.
  let count: bigint;
  try {
    count = BigInt(cast(["storage", migration, word(ELIGIBILITY_ROOTS_SLOT)], rpcUrl));
  } catch {
    return null;
  }
  if (count > 1n) return null;
  if (count === 1n && cast(["storage", migration, word(base)], rpcUrl).toLowerCase() !== STUB_ROOT) return null;
  let receipt: { blockNumber: string; status: string };
  try {
    receipt = JSON.parse(cast(["receipt", saleTx, "--json"], rpcUrl));
  } catch {
    return null;
  }
  if (receipt.status !== "0x1" && receipt.status !== "1") return null;
  const block = BigInt(receipt.blockNumber);
  cast(["rpc", "anvil_setStorageAt", migration, word(ELIGIBILITY_ROOTS_SLOT), word(1n)], rpcUrl);
  cast(["rpc", "anvil_setStorageAt", migration, word(base), STUB_ROOT], rpcUrl);
  cast(["rpc", "anvil_setStorageAt", migration, word(base + 1n), word(block)], rpcUrl);
  return block;
}

/** The --migration and --sale-tx of a plan-step10 command line, if it plans step 9. */
export function step9Args(args: readonly string[]): { migration: Address; saleTx: Hex } | null {
  if (args.includes("--preflight")) return null;
  const at = (flag: string) => {
    const i = args.indexOf(flag);
    return i === -1 ? undefined : args[i + 1];
  };
  const migration = at("--migration");
  const saleTx = at("--sale-tx");
  return migration && saleTx && /^0x[0-9a-fA-F]{40}$/.test(migration) && /^0x[0-9a-fA-F]{64}$/.test(saleTx) ? { migration: migration as Address, saleTx: saleTx as Hex } : null;
}
