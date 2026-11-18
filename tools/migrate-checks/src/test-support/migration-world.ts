/**
 * A deployed ArgusMigration on a fake chain (M1.10, R9-32): the real runtime and creation code from contracts-migrate/out, deployed
 * the way R-13's script deploys it, with every getter answering what the PRD pins on Arc. Each test changes one thing and expects
 * the refusal that names it. The artifact is passed in, so the page's tests (which import it as JSON) can use this file too.
 */
import { encodeDeployData, getAddress, keccak256, parseAbi, toHex, zeroAddress, type Abi, type Address, type Hex } from "viem";
import { ARC_OWNER_SAFE, ARC_PINS, ARC_PORTAL } from "../migration-checks.js";
import { MIGRATION_PIN } from "../migration-code.js";
import { fakeChain, withImmutables, type BlockRef, type FakeChainSpec, type FakeTx } from "./fake-chain.js";

export interface MigrationArtifact {
  abi: Abi;
  bytecode: { object: Hex };
  deployedBytecode: { object: Hex };
}

export const MIGRATION = getAddress("0x00000000000000000000000000000000000a1600");
export const DEPLOY_TX = keccak256(toHex("the deployment"));
export const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
export const LINE_CONTROL = getAddress("0x000000000000000000000000000000000001c0de");
export const BLOCK = 1_000n;
export const DAY = 86_400n;
const PORTAL_ABI = parseAbi(["function lineControl() view returns (address)"]);
const LINE_ABI = parseAbi(["function safe() view returns (address)"]);

/** What the migration's getters answer. Durations in seconds. */
export interface MigrationState {
  owner: Address;
  pendingOwner: Address;
  oldToken: Address;
  quoteToken: Address;
  sourcePool: Address;
  portal: Address;
  poolManager: Address;
  latePenaltyBps: number;
  depositDuration: bigint;
  claimDuration: bigint;
  cancelGrace: bigint;
  phase: number;
}

/** The PRD's deployment on Arc: 14, 90 and 30 days, 2,500 bps, the pinned Safe, Portal and tokens. */
export const GOOD: MigrationState = { owner: ARC_OWNER_SAFE, pendingOwner: zeroAddress, ...ARC_PINS, portal: ARC_PORTAL, depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, phase: 1 };

export interface WorldOptions {
  chainId?: number;
  state?: Partial<MigrationState>;
  /** Getters that answer differently at the head ("latest") than at BLOCK. */
  atHead?: Partial<MigrationState>;
  /** Replaces the runtime code at MIGRATION. */
  code?: Hex;
  /** Changes to the deployment transaction; null removes it from the chain. */
  deployTx?: Partial<FakeTx> | null;
  /** The constructor's initial owner, when it differs from state.owner (an ownership transferred since). */
  initialOwner?: Address;
  /** What the live line's control contract says its Safe is. */
  lineSafe?: Address;
  failMethod?: FakeChainSpec["failMethod"];
}

export function migrationWorld(artifact: MigrationArtifact, o: WorldOptions = {}) {
  const state = { ...GOOD, ...o.state };
  const atHead = { ...state, ...o.atHead };
  const input = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [state.oldToken, state.quoteToken, state.sourcePool, state.portal, o.initialOwner ?? state.owner, state.depositDuration, state.claimDuration, state.latePenaltyBps, state.cancelGrace] });
  const tx: FakeTx = { hash: DEPLOY_TX, from: DEPLOYER, to: null, input, status: "success", blockNumber: BLOCK - 10n, contractAddress: MIGRATION, ...o.deployTx };
  const code = o.code ?? withImmutables(artifact.deployedBytecode.object, MIGRATION_PIN.immutableGroups);
  const read = (fn: string, _args: readonly unknown[], block: BlockRef) => (block === "latest" ? atHead : state)[fn as keyof MigrationState];
  return fakeChain({
    chainId: o.chainId ?? 5042,
    head: BLOCK + 5n,
    contracts: {
      [MIGRATION]: { abi: artifact.abi, code, read },
      [state.portal]: { abi: PORTAL_ABI, code: "0x01", read: (fn) => (fn === "lineControl" ? LINE_CONTROL : undefined) },
      [LINE_CONTROL]: { abi: LINE_ABI, code: "0x01", read: (fn) => (fn === "safe" ? (o.lineSafe ?? ARC_OWNER_SAFE) : undefined) },
    },
    txs: o.deployTx === null ? [] : [tx],
    failMethod: o.failMethod,
  });
}
