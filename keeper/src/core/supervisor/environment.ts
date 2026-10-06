import { resolve } from "node:path";

export type ServiceRole = "crank" | "api" | "holder" | "ledger";
const orchestration = ["KEEPER_HOLDER_KEYSTORES", "KEEPER_HOLDER_PASSWORD_FILE"];
const signerSettings = ["KEEPER_KEYSTORES", "KEEPER_PASSWORD_FILE", "KEEPER_MAX_GAS",
  "KEEPER_MAX_GAS_PRICE_WEI", "KEEPER_GAS_MARGIN_PCT", "KEEPER_GAS_PRICE_HEADROOM_PCT",
  "KEEPER_TX_DROP_MS", "KEEPER_LEASE_TTL_MS", "KEEPER_GAS_FLOOR_WEI", "KEEPER_CONFIRM_DEPTH"];
const paths = (value: string | undefined) => (value ?? "").split(/[,\n]/).map(p => p.trim()).filter(Boolean);

/** Only paths cross this boundary; no password file or keystore is read here. */
export function childEnvironment(role: ServiceRole, input: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (role === "ledger") {
    const output: NodeJS.ProcessEnv = { KEEPER_SEND: "0" };
    for (const key of ["PATH", "TZ", "TMPDIR", "KEEPER_DB_PATH", "KEEPER_OPERATIONS_FILE", "KEEPER_CHAIN_ID", "KEEPER_LOG_LEVEL", "KEEPER_RPC_URLS", "KEEPER_RPC_TIMEOUT_MS", "KEEPER_RPC_CAPS"])
      if (input[key] !== undefined) output[key] = input[key];
    return output;
  }
  if (role === "api") {
    const output: NodeJS.ProcessEnv = {};
    for (const key of ["PATH", "TZ", "TMPDIR", "PORT", "KEEPER_DB_PATH", "KEEPER_OPERATIONS_FILE"])
      if (input[key] !== undefined) output[key] = input[key];
    return output;
  }
  const output = { ...input };
  for (const key of orchestration) delete output[key];
  if (role === "holder") {
    const holders = paths(input.KEEPER_HOLDER_KEYSTORES);
    const cranks = new Set(paths(input.KEEPER_KEYSTORES).map(p => resolve(p)));
    if (holders.some(p => cranks.has(resolve(p)))) throw new Error("Holder and crank keystore paths must be separate");
    if (holders.length === 0) {
      if (input.KEEPER_SEND === "1") throw new Error("Sending holder service requires KEEPER_HOLDER_KEYSTORES");
      for (const key of signerSettings) delete output[key];
    } else {
      if (!input.KEEPER_HOLDER_PASSWORD_FILE) throw new Error("Holder keystores require KEEPER_HOLDER_PASSWORD_FILE");
      output.KEEPER_KEYSTORES = holders.join(",");
      output.KEEPER_PASSWORD_FILE = input.KEEPER_HOLDER_PASSWORD_FILE;
    }
  }
  return output;
}

export function serviceHeartbeats(holderEnabled: boolean, ledgerEnabled = false): string[] {
  return ["keeper-crank", "keeper-api", ...(holderEnabled ? ["keeper-holder"] : []), ...(ledgerEnabled ? ["keeper-ledger"] : [])];
}
