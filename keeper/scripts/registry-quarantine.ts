/**
 * H22a/H22c operator command: inspect launches quarantined by a reorg (P6/P7 by default, Portal 9
 * with --module p9), and request that one or several be cleared. No RPC call, no key, no signing.
 *
 *   node scripts/registry-quarantine.ts [--module p9] --list
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --status
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --operator NAME --reason "what was investigated" [--index N]
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --token 0x… --operator NAME --reason "…"
 *   node scripts/registry-quarantine.ts [--module p9] --all [--portal 0x…] --operator NAME --reason "…"
 *   node scripts/registry-quarantine.ts [--module p9] --token 0x… --cancel ID --operator NAME
 *   node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME --reason "…" --ack-record-change
 *
 * Reads KEEPER_DB_PATH. A clear is a durable REQUEST: the crank applies it on its next pass (the
 * P6/P7 census tail, or P9 discovery) only if the canonical chain shows the launch live at the
 * index (default: the index it was quarantined at, or for a launch the chain moved within the
 * re-read range, its new index; --index for any other index).
 * Otherwise the request is refused with what was observed, and the quarantine stays.
 *
 * Bulk (several --token, or --all [--portal]) files ONE request per launch at that same default
 * index, so each is still verified individually; it never changes quarantine state itself.
 * A --token list is all-or-nothing; --all skips launches that already have a pending request.
 *
 * Q1 (M's ruling, 2026-10-06d): a P9 launch whose record changed while the same token stayed at the
 * same index clears by token only with --ack-record-change (one launch at a time). Without it the
 * request is refused and the old and new records are printed. The acknowledgment is bound to the new
 * record's hash, so the crank applies it only if that exact record is still canonical at the index.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "../src/core/store/index.ts";
import { cancelQuarantineClear, clearRequests, P9_MODULE, quarantines, requestQuarantineClear, requestQuarantineClears } from "../src/core/registry/quarantine.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/registry-quarantine.ts [--module p9] --list
  node scripts/registry-quarantine.ts [--module p9] --token 0x… --status
  node scripts/registry-quarantine.ts [--module p9] --token 0x… --operator NAME --reason "…" [--index N]
  node scripts/registry-quarantine.ts [--module p9] --token 0x… --token 0x… --operator NAME --reason "…"
  node scripts/registry-quarantine.ts [--module p9] --all [--portal 0x…] --operator NAME --reason "…"
  node scripts/registry-quarantine.ts [--module p9] --token 0x… --cancel ID --operator NAME
  node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME --reason "…" --ack-record-change
  node scripts/registry-quarantine.ts --help

Inspects launches quarantined by a reorg and files durable clear requests (HANDOFF step 5). The crank
applies a request on its next pass only if the canonical chain shows the launch live at the index;
otherwise it refuses it with what it observed. No RPC call, no key, no signing.
  --module            p6p7 (default) or p9
  --list              quarantines and pending clears
  --status            one launch's quarantine and requests
  --index N           clear at another index than the default
  several --token     all-or-nothing, one verified request per launch; --all skips launches already pending
  --ack-record-change P9 only, one launch: the record changed in place; bound to the new record's hash
  --reason            at least 8 characters

Environment:
  KEEPER_DB_PATH  required; the keeper store (/state/keeper.sqlite on Railway)

Examples:
  node /app/scripts/registry-quarantine.ts --module p9 --list
  node /app/scripts/registry-quarantine.ts --module p9 --token 0xTOKEN --operator potato --reason "launch live at its index again"

Exit codes:
  0  printed or filed (JSON on stdout)
  1  refused: "registry-quarantine failed: <reason>" on stderr (a changed P9 record also prints both
     records and hashes there); nothing filed
`;

const MODULES = ["p6p7", P9_MODULE];

export function registryQuarantine(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    module: { type: "string" }, list: { type: "boolean" }, token: { type: "string", multiple: true }, status: { type: "boolean" },
    operator: { type: "string" }, reason: { type: "string" }, index: { type: "string" }, cancel: { type: "string" },
    all: { type: "boolean" }, portal: { type: "string" }, "ack-record-change": { type: "boolean" } } });
  const module = values.module ?? "p6p7";
  if (!MODULES.includes(module)) throw Error(`--module must be one of ${MODULES.join(", ")}`);
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const tokens = values.token ?? [];
  const bulk = values.all === true || tokens.length > 1;
  if (bulk && (values.status || values.cancel !== undefined || values.index !== undefined || values.list))
    throw Error("--all and several --token file clear requests only; --status, --cancel, --index and --list take one launch");
  if (values.portal !== undefined && !values.all) throw Error("--portal filters --all only");
  if (values.all && tokens.length) throw Error("give --all or --token, not both");
  const ack = values["ack-record-change"] === true;
  if (ack && (bulk || values.list || values.status || values.cancel !== undefined))
    throw Error("--ack-record-change files a clear request for exactly one launch");
  const store = Store.open(env.KEEPER_DB_PATH);
  try {
    if (values.list) return { quarantined: quarantines(store, module), pendingClears: clearRequests(store, module) };
    if (bulk) {
      const result = requestQuarantineClears(store, { module, reason: values.reason ?? "", operator: values.operator ?? "",
        ...(values.all ? { all: true, ...(values.portal !== undefined ? { portal: values.portal } : {}) } : { tokens }) });
      return { ...result, state: "pending", note: "one request per launch; each is applied or refused on its own on the next pass; check with --status or --list" };
    }
    if (tokens.length !== 1) throw Error("--token is required (or --list, or --all)");
    const token = tokens[0]!;
    if (values.status) return { quarantine: quarantines(store, module, token), requests: clearRequests(store, module, token) };
    if (values.cancel !== undefined) {
      if (!/^[1-9][0-9]*$/.test(values.cancel)) throw Error("--cancel takes a request id");
      cancelQuarantineClear(store, module, token, Number(values.cancel), values.operator ?? "");
      return clearRequests(store, module, token);
    }
    if (values.index !== undefined && !/^(0|[1-9][0-9]*)$/.test(values.index)) throw Error("--index must be a decimal registry index");
    const filed = requestQuarantineClear(store, { module, token, reason: values.reason ?? "", operator: values.operator ?? "",
      ...(values.index !== undefined ? { index: Number(values.index) } : {}), ...(ack ? { ackRecordChange: true } : {}) });
    return { ...filed, state: "pending", note: "the crank applies or refuses this on its next pass; check with --status" };
  } finally {
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(registryQuarantine(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`registry-quarantine failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    const detail = (cause as { detail?: unknown }).detail;
    if (detail !== undefined) process.stderr.write(JSON.stringify(detail, null, 2) + "\n");
    process.exitCode = 1;
  }
}
