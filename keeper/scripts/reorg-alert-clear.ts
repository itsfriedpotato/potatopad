/**
 * H-2 operator command: list firing `p9-reorg-loop:*` alerts with the reorg guard's state, and clear
 * one after review. No RPC call, no key, no signing. See --help.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "../src/core/store/index.ts";
import { clearReorgLoopAlert, operatorAudit, reorgLoopAlerts } from "../src/modules/p9/reorg.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/reorg-alert-clear.ts --list
  node scripts/reorg-alert-clear.ts --key p9-reorg-loop:<kind>:<subject> --operator NAME --reason "what was reviewed"
  node scripts/reorg-alert-clear.ts --audit [--key p9-reorg-loop:<kind>:<subject>]
  node scripts/reorg-alert-clear.ts --help

Clears one firing p9-reorg-loop alert after review (HANDOFF step 5, "Reorg loop") and appends an
operator_audit line (time, operator, reason, the alert and the guard state) in the same transaction.
Only the alert row changes. The reorg guard's window is not touched: if the subject's anchor is still
off the canonical chain, the next scan of that subject refuses the recovery again and re-raises the alert as a new
episode (sent at once). For kind holders that scan can be up to ~10 min away (the launch is isolated with backoff).
The alert also resolves by itself after the subject's next canonical scan once the guard admits
recoveries again (fewer than 3 in the last 60 min).

  --list        firing p9-reorg-loop alerts with recoveriesInWindow, refusing, admitsAgainAt (ms epoch)
  --key K       the exact alert key, as /status or --list shows it
  --operator    who reviewed it (required to clear)
  --reason      what was reviewed, at least 8 characters (required to clear)
  --audit       print operator_audit lines (all, or for --key)

Environment:
  KEEPER_DB_PATH   required; the keeper store (/state/keeper.sqlite on Railway)

Examples:
  node /app/scripts/reorg-alert-clear.ts --list
  node /app/scripts/reorg-alert-clear.ts --key p9-reorg-loop:discovery:0xportal… --operator potato \\
    --reason "removed divergent endpoint from KEEPER_RPC_URLS; hashes match at block N"

Exit codes:
  0  printed the list, the audit lines, or the clear result (JSON on stdout)
  1  refused (not firing, bad key, missing operator or reason, missing KEEPER_DB_PATH):
     "reorg-alert-clear failed: <reason>" on stderr, nothing changed
`;

export function reorgAlertClear(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    list: { type: "boolean" }, key: { type: "string" }, operator: { type: "string" }, reason: { type: "string" }, audit: { type: "boolean" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  if (values.list && (values.key !== undefined || values.audit)) throw Error("--list takes no other option");
  if (!values.list && !values.audit && values.key === undefined) throw Error("give --list, --audit or --key (see --help)");
  const store = Store.open(env.KEEPER_DB_PATH);
  try {
    if (values.list) return reorgLoopAlerts(store);
    if (values.audit) return operatorAudit(store, values.key);
    return clearReorgLoopAlert(store, { key: values.key!, operator: values.operator ?? "", reason: values.reason ?? "" });
  } finally {
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(reorgAlertClear(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`reorg-alert-clear failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
