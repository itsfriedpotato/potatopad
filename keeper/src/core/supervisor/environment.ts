import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export type ServiceRole = "crank" | "api" | "holder" | "ledger";
const orchestration = ["KEEPER_HOLDER_KEYSTORES", "KEEPER_HOLDER_PASSWORD_FILE"];
const signerSettings = ["KEEPER_KEYSTORES", "KEEPER_PASSWORD_FILE", "KEEPER_MAX_GAS",
  "KEEPER_MAX_GAS_PRICE_WEI", "KEEPER_GAS_MARGIN_PCT", "KEEPER_GAS_PRICE_HEADROOM_PCT",
  "KEEPER_TX_DROP_MS", "KEEPER_LEASE_TTL_MS", "KEEPER_GAS_FLOOR_WEI", "KEEPER_CONFIRM_DEPTH"];
/**
 * Run B8 item 1: the holder environment's refusals, by name. Each message is fixed text (no path or secret), so an
 * offline check may show it.
 */
export class HolderEnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HolderEnvironmentError";
  }
}
const paths = (value: string | undefined) => (value ?? "").split(/[,\n]/).map(p => p.trim()).filter(Boolean);
/**
 * Run B8 item 4 (B6 #1): a keystore path as the file it names, so a symlink (to the file or a directory above it) is
 * the same keystore. A path that does not exist yet keeps its resolved form; the signer refuses it when it opens it.
 */
const real = (path: string) => { try { return realpathSync.native(path); } catch { return resolve(path); } };

/** Only paths cross this boundary; no password file or keystore is read here (realpath stats, never opens). */
/**
 * Step 3b (steady RSS ≤ 300 MiB): every keeper child runs with a small V8 young generation. The default
 * semi-space lets each process hold tens of MiB of short-lived garbage between scavenges; the keeper's
 * allocations are small and short-lived. Set here (never inherited) so a parent's NODE_OPTIONS cannot inject flags.
 */
export const CHILD_NODE_OPTIONS = "--max-semi-space-size=2";

export function childEnvironment(role: ServiceRole, input: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (role === "ledger") {
    const output: NodeJS.ProcessEnv = { KEEPER_SEND: "0", NODE_OPTIONS: CHILD_NODE_OPTIONS };
    for (const key of ["PATH", "TZ", "TMPDIR", "KEEPER_DB_PATH", "KEEPER_OPERATIONS_FILE", "KEEPER_CHAIN_ID", "KEEPER_LOG_LEVEL", "KEEPER_RPC_URLS", "KEEPER_RPC_TIMEOUT_MS", "KEEPER_RPC_DEADLINE_MS", "KEEPER_RPC_CAPS"])
      if (input[key] !== undefined) output[key] = input[key];
    return output;
  }
  if (role === "api") {
    const output: NodeJS.ProcessEnv = { NODE_OPTIONS: CHILD_NODE_OPTIONS };
    for (const key of ["PATH", "TZ", "TMPDIR", "PORT", "KEEPER_DB_PATH", "KEEPER_OPERATIONS_FILE"])
      if (input[key] !== undefined) output[key] = input[key];
    return output;
  }
  const output: NodeJS.ProcessEnv = { ...input, NODE_OPTIONS: CHILD_NODE_OPTIONS };
  for (const key of orchestration) delete output[key];
  if (role === "holder") {
    const holders = paths(input.KEEPER_HOLDER_KEYSTORES);
    const cranks = new Set(paths(input.KEEPER_KEYSTORES).map(real));
    if (holders.some(p => cranks.has(real(p)))) throw new HolderEnvironmentError("Holder and crank keystore paths must be separate");
    if (holders.length === 0) {
      if (input.KEEPER_SEND === "1") throw new HolderEnvironmentError("Sending holder service requires KEEPER_HOLDER_KEYSTORES");
      for (const key of signerSettings) delete output[key];
    } else {
      if (!input.KEEPER_HOLDER_PASSWORD_FILE) throw new HolderEnvironmentError("Holder keystores require KEEPER_HOLDER_PASSWORD_FILE");
      output.KEEPER_KEYSTORES = holders.join(",");
      output.KEEPER_PASSWORD_FILE = input.KEEPER_HOLDER_PASSWORD_FILE;
    }
  }
  return output;
}

export function serviceHeartbeats(holderEnabled: boolean, ledgerEnabled = false): string[] {
  return ["keeper-crank", "keeper-api", ...(holderEnabled ? ["keeper-holder"] : []), ...(ledgerEnabled ? ["keeper-ledger"] : [])];
}
