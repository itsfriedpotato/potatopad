/**
 * H17 operator command: request that the owning crank/holder process resume a
 * lane halted by second-sender evidence. No RPC call, no key, no signing.
 *
 *   node scripts/lane-resume.ts --wallet 0x… --ack-nonce N --operator NAME --reason "what was investigated"
 *   node scripts/lane-resume.ts --wallet 0x… --fill-gap N --operator NAME --reason "what was investigated"
 *   node scripts/lane-resume.ts --wallet 0x… --status
 *   node scripts/lane-resume.ts --wallet 0x… --cancel ID --operator NAME
 *
 * Reads KEEPER_DB_PATH and KEEPER_CHAIN_ID. Before filing, the operator stops
 * whatever else used the key, reads the wallet's `latest` nonce from the chain
 * and passes it as --ack-nonce. The lane applies the request on its next tick
 * only if the live nonce still equals it; otherwise the request is refused with
 * what the lane observed, and the operator investigates again.
 *
 * --fill-gap N (audit A-1, HANDOFF H24): for a firing `nonce-gap:<chain>:<wallet>:N` alert whose
 * gap the lane could not re-open by itself. The lane applies it only while the alert fires and the
 * live `latest` nonce is still N: it re-opens its own row at N, or fills N with a 0-value cancel.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "../src/core/store/index.ts";
import { cancelLaneResume, requestLaneResume, resumeRequests } from "../src/core/sender/resume.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/lane-resume.ts --wallet 0x… --ack-nonce N --operator NAME --reason "what was investigated"
  node scripts/lane-resume.ts --wallet 0x… --fill-gap N --operator NAME --reason "what was investigated"
  node scripts/lane-resume.ts --wallet 0x… --status
  node scripts/lane-resume.ts --wallet 0x… --cancel ID --operator NAME
  node scripts/lane-resume.ts --help

Files a durable request that the owning lane applies or refuses on its next tick (HANDOFF step 5). No RPC
call, no key, no signing.
  --ack-nonce N  resume a lane halted by a second-sender alert; N is the wallet's latest nonce, read on two
                 endpoints (cast nonce 0xWALLET --block latest --rpc-url "$URL"). Refused unless a
                 second-sender alert is firing for the wallet. Applied only while live latest = N.
  --fill-gap N   for a firing nonce-gap:<chain>:<wallet>:N alert with action "operator": the lane re-opens
                 its own row at N or fills N with a 0-value self-send cancel, only while latest is still N.
  --status       the wallet's requests (pending, applied, refused with what the lane observed)
  --cancel ID    withdraw a pending request
  --reason       at least 8 characters

Environment:
  KEEPER_DB_PATH   required; the keeper store (/state/keeper.sqlite on Railway)
  KEEPER_CHAIN_ID  required; 5042 on Arc

Examples:
  node /app/scripts/lane-resume.ts --wallet 0xWALLET --ack-nonce 41 --operator potato --reason "legacy keeper stopped; nonce 41 on two endpoints"
  node /app/scripts/lane-resume.ts --wallet 0xWALLET --status

Exit codes:
  0  request filed, cancelled, or status printed (JSON on stdout)
  1  refused: "lane-resume failed: <reason>" on stderr, nothing filed
`;

export function laneResume(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    wallet: { type: "string" }, "ack-nonce": { type: "string" }, operator: { type: "string" },
    reason: { type: "string" }, status: { type: "boolean" }, cancel: { type: "string" }, "fill-gap": { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  if (!env.KEEPER_CHAIN_ID || !/^[1-9][0-9]*$/.test(env.KEEPER_CHAIN_ID)) throw Error("KEEPER_CHAIN_ID is required");
  if (!values.wallet) throw Error("--wallet is required");
  const chainId = Number(env.KEEPER_CHAIN_ID);
  const store = Store.open(env.KEEPER_DB_PATH);
  try {
    if (values.status) return resumeRequests(store, chainId, values.wallet);
    if (values.cancel !== undefined) {
      if (!/^[1-9][0-9]*$/.test(values.cancel)) throw Error("--cancel takes a request id");
      cancelLaneResume(store, chainId, values.wallet, Number(values.cancel), values.operator ?? "");
      return resumeRequests(store, chainId, values.wallet);
    }
    const gap = values["fill-gap"];
    if (gap !== undefined && values["ack-nonce"] !== undefined) throw Error("give --ack-nonce (resume) or --fill-gap (nonce gap), not both");
    const ack = gap ?? values["ack-nonce"];
    if (!ack || !/^(0|[1-9][0-9]*)$/.test(ack)) throw Error(gap !== undefined ? "--fill-gap must be the decimal gap nonce the nonce-gap alert names" : "--ack-nonce must be the decimal latest nonce read from the chain");
    const filed = requestLaneResume(store, { chainId, wallet: values.wallet, ackNonce: Number(ack),
      reason: values.reason ?? "", operator: values.operator ?? "", kind: gap !== undefined ? "fill-gap" : "resume" });
    return { ...filed, state: "pending", note: "the owning lane applies or refuses this on its next tick; check with --status" };
  } finally {
    store.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(laneResume(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`lane-resume failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
