/**
 * H22a/H22c operator command: inspect launches quarantined by a reorg (P6/P7 by default, Portal 9
 * with --module p9), and request that one or several be cleared. No RPC call, no key, no signing.
 *
 *   node scripts/registry-quarantine.ts [--module p9] --list
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --status
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --operator NAME --reason "what was investigated" [--index N]
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --cancel ID --operator NAME
 *
 * Reads KEEPER_DB_PATH. A clear is a durable REQUEST: the crank applies it on its next pass (the
 * P6/P7 census tail, or P9 discovery) only if the canonical chain shows the launch live at the
 * index (default: the index it was quarantined at; --index for a launch the chain moved).
 * Otherwise the request is refused with what was observed, and the quarantine stays.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "../src/core/store/index.ts";
import { cancelQuarantineClear, clearRequests, P9_MODULE, quarantines, requestQuarantineClear } from "../src/core/registry/quarantine.ts";

const MODULES = ["p6p7", P9_MODULE];

export function registryQuarantine(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    module: { type: "string" }, list: { type: "boolean" }, token: { type: "string" }, status: { type: "boolean" },
    operator: { type: "string" }, reason: { type: "string" }, index: { type: "string" }, cancel: { type: "string" } } });
  const module = values.module ?? "p6p7";
  if (!MODULES.includes(module)) throw Error(`--module must be one of ${MODULES.join(", ")}`);
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const store = Store.open(env.KEEPER_DB_PATH);
  try {
    if (values.list) return { quarantined: quarantines(store, module), pendingClears: clearRequests(store, module) };
    if (!values.token) throw Error("--token is required (or --list)");
    const token = values.token;
    if (values.status) return { quarantine: quarantines(store, module, token), requests: clearRequests(store, module, token) };
    if (values.cancel !== undefined) {
      if (!/^[1-9][0-9]*$/.test(values.cancel)) throw Error("--cancel takes a request id");
      cancelQuarantineClear(store, module, token, Number(values.cancel), values.operator ?? "");
      return clearRequests(store, module, token);
    }
    if (values.index !== undefined && !/^(0|[1-9][0-9]*)$/.test(values.index)) throw Error("--index must be a decimal registry index");
    const filed = requestQuarantineClear(store, { module, token, reason: values.reason ?? "", operator: values.operator ?? "",
      ...(values.index !== undefined ? { index: Number(values.index) } : {}) });
    return { ...filed, state: "pending", note: "the crank applies or refuses this on its next pass; check with --status" };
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
