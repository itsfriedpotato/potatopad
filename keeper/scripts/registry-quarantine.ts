/**
 * H22a operator command: inspect P6/P7 launches quarantined by a reorg, and request that one be
 * cleared. No RPC call, no key, no signing.
 *
 *   node scripts/registry-quarantine.ts --list
 *   node scripts/registry-quarantine.ts --token 0x… --status
 *   node scripts/registry-quarantine.ts --token 0x… --operator NAME --reason "what was investigated" [--index N]
 *   node scripts/registry-quarantine.ts --token 0x… --cancel ID --operator NAME
 *
 * Reads KEEPER_DB_PATH. A clear is a durable REQUEST: the crank's census applies it on its next
 * tail pass only if Portal.getTokens shows the launch live at the index (default: the index it was
 * quarantined at; --index for a launch the chain moved). Otherwise the request is refused with
 * what the census observed, and the quarantine stays.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "../src/core/store/index.ts";
import { cancelQuarantineClear, clearRequests, quarantines, requestQuarantineClear } from "../src/core/registry/quarantine.ts";

const MODULE = "p6p7";

export function registryQuarantine(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    list: { type: "boolean" }, token: { type: "string" }, status: { type: "boolean" }, operator: { type: "string" },
    reason: { type: "string" }, index: { type: "string" }, cancel: { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const store = Store.open(env.KEEPER_DB_PATH);
  try {
    if (values.list) return { quarantined: quarantines(store, MODULE), pendingClears: clearRequests(store, MODULE) };
    if (!values.token) throw Error("--token is required (or --list)");
    const token = values.token;
    if (values.status) return { quarantine: quarantines(store, MODULE, token), requests: clearRequests(store, MODULE, token) };
    if (values.cancel !== undefined) {
      if (!/^[1-9][0-9]*$/.test(values.cancel)) throw Error("--cancel takes a request id");
      cancelQuarantineClear(store, MODULE, token, Number(values.cancel), values.operator ?? "");
      return clearRequests(store, MODULE, token);
    }
    if (values.index !== undefined && !/^(0|[1-9][0-9]*)$/.test(values.index)) throw Error("--index must be a decimal registry index");
    const filed = requestQuarantineClear(store, { module: MODULE, token, reason: values.reason ?? "", operator: values.operator ?? "",
      ...(values.index !== undefined ? { index: Number(values.index) } : {}) });
    return { ...filed, state: "pending", note: "the census applies or refuses this on its next tail pass; check with --status" };
  } finally {
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(JSON.stringify(registryQuarantine(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`registry-quarantine failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
