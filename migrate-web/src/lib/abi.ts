/** ArgusMigration's ABI, from the contract's own build (contracts-migrate/out), so every function and error is the deployed one's. */
import { abi as artifactAbi } from "@contracts-out/ArgusMigration.sol/ArgusMigration.json";
import { parseAbi, type Abi } from "viem";

export const MIGRATION_ABI = artifactAbi as Abi;

export const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function name() view returns (string)",
]);

export const SAFE_READS = parseAbi(["function getThreshold() view returns (uint256)", "function getOwners() view returns (address[])", "function nonce() view returns (uint256)", "function VERSION() view returns (string)"]);

export const PHASES = ["Created", "Open", "Withdrawn", "Claiming", "Burned", "Cancelled"] as const;
export type PhaseName = (typeof PHASES)[number];
export const PHASE = { Created: 0, Open: 1, Withdrawn: 2, Claiming: 3, Burned: 4, Cancelled: 5 } as const;
