/**
 * Cutover commands (keeper/docs/CUTOVER_RUNBOOK.md). Read-only: no key is opened, nothing is signed or sent, and the
 * store is opened read-only. See --help.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { RpcPool } from "../src/core/rpc/pool.ts";
import { createLogger, scrub } from "../src/core/log/index.ts";
import { ARC_MAINNET_CHAIN_ID } from "../src/core/config/index.ts";

import { IncompleteError, blockAtOrAfter, classifyTx, compare, oldKeeperGas, poolChain, uptimeGaps, walletStopProof, walletTransactions } from "../src/core/cutover/shadow.ts";
import type { ChainBlock, ChainReader, GasStat } from "../src/core/cutover/shadow.ts";
import { acceptance, historySince, inFlight, loadEpisodes, loadRegistry, loadUptime, openReadOnly, registryCoverage } from "../src/core/cutover/store.ts";
import { p8CutoverReadiness } from "../src/modules/p8/operations.ts";
import { SEND_SWITCHES } from "../src/core/supervisor/send-control.ts";

/** A crank gap longer than this makes a shadow run incomplete even with no old-keeper duty inside it. A restart is
 * shorter: /healthz was green again 183.6 s after a whole-service kill -9 (AUDIT_STEP2_2026-10-06.md §8). */
export const GAP_MAX_MS = 10 * 60_000;
import { helpRequested } from "./help.ts";
import { allowedRpcUrls } from "./rpc-env.ts";

export const HELP = `Usage:
  node scripts/cutover-compare.ts shadow --wallets 0xOLD1,0xOLD2 --from 2026-10-08T00:00:00Z --to 2026-10-09T00:00:00Z
  node scripts/cutover-compare.ts shadow --wallets 0xOLD1,0xOLD2 --from-block N --to-block M
  node scripts/cutover-compare.ts acceptance --since 2026-10-10T12:00:00Z [--baseline shadow.json]
  node scripts/cutover-compare.ts inflight [--modules p6p7,p8]
  node scripts/cutover-compare.ts preflight
  node scripts/cutover-compare.ts --help

Read-only cutover checks (keeper/docs/CUTOVER_RUNBOOK.md). Opens no key, signs nothing, sends nothing; the store is
opened read-only and the RPC pool sends read methods only. Prints one JSON document on stdout.

shadow      Lists every transaction the old keeper's wallets sent in the window (found by nonce, so reverted and
            no-op sends are included), splits each into the duties it performed (P6/P7 collect, distribute,
            claim(creator), direct or through a Multicall3-style aggregate; P8 escrow and buy calls), and compares the
            P6/P7 duties with what the Global Keeper planned at KEEPER_SEND=0 (target_history, migration 020):
              matched       old-keeper duty that proved work, and the Global Keeper had that target open then
              missed        old-keeper duty that proved work, with no Global Keeper target open then (or the launch
                            is quarantined)
              withheld      old-keeper duty on a Global Keeper target its price gate was holding back at that moment
                            (price-unavailable, pool-price-drawdown): planned, but it would not have been sent then
              extra         Global Keeper target open in the window that no old-keeper send served (expected for
                            dust below the old keeper's own thresholds; review the large ones)
              unclassified  an old-keeper call that is not a P6/P7/P8 duty the Global Keeper knows: another product
                            line, or a launch missing from the Global Keeper's registry. Each needs an explanation.
              notCompared   P8 duties (the Global Keeper runs P8 as MONITOR and plans no P8 sends at SEND=0)
              noop/reverted old-keeper sends that proved nothing or reverted (informational)
              uncovered     old-keeper duties at a moment the Global Keeper's crank was not running (crank_uptime,
                            migration 020: last running heartbeat + 30 s, ±10 s clock) or before its history began.
                            crankGaps lists every gap (restarts included) and crankIntervals the running intervals
            Also prints the old keeper's gas per duty by kind (oldKeeperGas), the baseline for acceptance.
  --wallets         the old keeper's sending addresses, comma separated (Potato supplies them; HANDOFF §D)
  --from, --to      window as ISO time or ms epoch (resolved to the first and last block inside it), or
  --from-block, --to-block
  --skew-sec S      clock and read-latency tolerance between block time and the keeper's clock (default 120)
  --limit N         list at most N entries per category (default 100; counts are always complete)

acceptance  After switching sending on (runbook §C): backlog, duplicate and no-op sends, wedged lanes, alerts,
            and gas per duty since --since, each as a criterion with pass true/false/null. Store only, no RPC.
  --since T         start of the acceptance window (ISO time or ms epoch), normally the moment sending went on
  --baseline FILE   a shadow run's JSON; its oldKeeperGas is the range for gas per duty (median ≤ 1.5×)

inflight    What the Global Keeper still has in flight per wallet (pending, or included and not yet settled): one
            indexed query, for the rollback (runbook §D step 2). Store only.
  --modules LIST    only these send modules' rows (comma-separated, e.g. p6p7,p8): with Portal 9 live the rollback
                    leaves p9 and addon sending, so step 2 waits for P6/P7 and P8 only

preflight   AF-25 (runbook §B step 0): may the old keeper be stopped? oldKeeperStoppable is true only when the Global
            Keeper's Portal 8 failover crank has been live (gate open, not module-gated) for a full pass: every known
            Portal 8 launch planned once in a row with the gate open, the record under 120 s old, and no module-gated
            alert firing for a P8 nonce. Store only; the reasons say what is missing.

Environment:
  KEEPER_DB_PATH   required; the keeper store (/state/keeper.sqlite on Railway)
  KEEPER_RPC_URLS  required for shadow; as the service has it (needs historical state: eth_getTransactionCount
                   and eth_getBlockByNumber at past blocks)
  KEEPER_OPERATIONS_FILE  optional; its rpc.paidNodeHosts are the paid-node hosts allowed (AF-26b). Every
                   KEEPER_RPC_URLS host must be rpc.mainnet.arc.io, one of those, or a
                   loopback IP literal, or shadow refuses before any request (AF-26c).
  KEEPER_CHAIN_ID  optional, default 5042

Examples:
  node /app/scripts/cutover-compare.ts shadow --wallets 0xAAA…,0xBBB… --from 2026-10-08T12:00:00Z --to 2026-10-09T12:00:00Z > /state/shadow-1.json
  node /app/scripts/cutover-compare.ts acceptance --since 2026-10-10T12:00:00Z --baseline /state/shadow-1.json
  node /app/scripts/cutover-compare.ts preflight

Exit codes:
  0  shadow: no missed or withheld duty and nothing unclassified; acceptance: every criterion passed;
     inflight: nothing in flight; preflight: the old keeper is stoppable
  1  usage or runtime error ("cutover-compare failed: <reason>" on stderr)
  2  shadow: at least one missed, withheld or unclassified entry; acceptance: at least one criterion failed;
     inflight: something is still in flight; preflight: the old keeper is not stoppable yet
  3  incomplete, the result is not evidence: shadow: the store has no target_history (deploy this build), part of
     the window precedes it, a crank gap over 10 min or any old-keeper duty in a gap, the P6/P7 registry is incomplete, or
     the endpoint's answers were inconsistent; acceptance: a criterion could not be evaluated (no --baseline, gas
     costs not yet recorded)
`;

const time = (v: string, what: string): number => {
  const n = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw Error(`${what}: give an ISO time or a ms epoch`);
  return n;
};
const block = (v: string, what: string): number => {
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1) throw Error(`${what}: give a block number ≥ 1`);
  return Number(v);
};

export interface ShadowDeps { chain: ChainReader; now?: number }

export async function shadow(argv: string[], env: NodeJS.ProcessEnv, deps?: ShadowDeps): Promise<{ code: number; report: unknown }> {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    wallets: { type: "string" }, from: { type: "string" }, to: { type: "string" }, "from-block": { type: "string" }, "to-block": { type: "string" },
    "skew-sec": { type: "string" }, limit: { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const wallets = (values.wallets ?? "").split(/[\s,]+/).filter(Boolean).map((w) => w.toLowerCase());
  if (!wallets.length) throw Error("--wallets is required (the old keeper's sending addresses)");
  for (const w of wallets) if (!/^0x[0-9a-f]{40}$/.test(w)) throw Error(`--wallets: ${w} is not an address`);
  if (new Set(wallets).size !== wallets.length) throw Error("--wallets: an address is listed twice");
  const byTime = values.from !== undefined || values.to !== undefined, byBlock = values["from-block"] !== undefined || values["to-block"] !== undefined;
  if (byTime === byBlock) throw Error("give --from and --to, or --from-block and --to-block");
  if (byTime && (values.from === undefined || values.to === undefined)) throw Error("give both --from and --to");
  if (byBlock && (values["from-block"] === undefined || values["to-block"] === undefined)) throw Error("give both --from-block and --to-block");
  const skewSec = values["skew-sec"] === undefined ? 120 : Number(values["skew-sec"]);
  if (!Number.isSafeInteger(skewSec) || skewSec < 0 || skewSec > 3600) throw Error("--skew-sec: an integer 0..3600");
  const limit = values.limit === undefined ? 100 : Number(values.limit);
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("--limit: a positive integer");
  const now = deps?.now ?? Date.now();

  const ro = openReadOnly(env.KEEPER_DB_PATH);
  let pool: RpcPool | undefined;
  try {
    const since = historySince(ro.store);
    const chain = deps?.chain ?? await (async () => {
      // AF-26c (a): the keeper's host allowlist, and every URL registered so the logger's scrub() removes it.
      const urls = allowedRpcUrls(env);
      pool = new RpcPool({ chainId: env.KEEPER_CHAIN_ID ? Number(env.KEEPER_CHAIN_ID) : ARC_MAINNET_CHAIN_ID, endpoints: urls.map((url, priority) => ({ url, priority, canSend: false })),
        logger: createLogger({ level: "error", sink: (l) => process.stderr.write(l + "\n") }) });
      await pool.start();
      return poolChain(pool);
    })();
    const cache = new Map<number, ChainBlock>();
    const blockAt = async (n: number) => { let b = cache.get(n); if (!b) { b = await chain.block(n); cache.set(n, b); } return b; };
    const cached: ChainReader = { ...chain, block: blockAt };
    const head = await chain.head();
    let fromBlock: number, toBlock: number;
    if (byTime) {
      const f = time(values.from!, "--from"), t = time(values.to!, "--to");
      if (t <= f) throw Error("--to must be after --from");
      if (t > now) throw Error("--to is in the future");
      fromBlock = await blockAtOrAfter(cached, Math.ceil(f / 1000), 1, head);
      toBlock = (await blockAtOrAfter(cached, Math.floor(t / 1000) + 1, 1, head)) - 1;
      if (fromBlock > head || toBlock < fromBlock) throw Error("no block inside that window");
    } else {
      fromBlock = block(values["from-block"]!, "--from-block"); toBlock = block(values["to-block"]!, "--to-block");
      if (toBlock < fromBlock) throw Error("--to-block must not be below --from-block");
      if (toBlock > head) throw Error(`--to-block ${toBlock} is above the head ${head}`);
    }
    const fromMs = (await blockAt(fromBlock)).timestamp * 1000, toMs = (await blockAt(toBlock)).timestamp * 1000;
    const skewMs = skewSec * 1000;
    const incomplete: string[] = [];
    if (since === null) incomplete.push("this store has no target_history (migration 020): deploy this build and let it run at KEEPER_SEND=0 first");
    const registry = loadRegistry(ro.store), coverage = registryCoverage(ro.store);
    if (!coverage.length || coverage.some((p) => p.registryExpected === null || p.registrySeen < p.registryExpected))
      incomplete.push("the P6/P7 registry is not complete (registrySeen < registryExpected in /status): an unknown launch cannot be told from another product line");
    // The crank's running intervals (crank_uptime): any part of the window it was not running makes the run incomplete,
    // and an old-keeper duty in such a gap is `uncovered`, never matched (review round 1, finding 2).
    // Clipped to when the history began: before migration 020 nothing recorded what the crank planned.
    const uptime = since === null ? [] : loadUptime(ro.store).filter((u) => u.to_at >= since).map((u) => ({ from_at: Math.max(u.from_at, since), to_at: u.to_at }));
    // A gap with no old-keeper duty in it (a restart, H10 asks for some) is listed; one over GAP_MAX_MS, or any duty
    // inside a gap (`uncovered`, below), makes the run incomplete.
    const gaps = uptimeGaps(uptime, fromMs, toMs), long = gaps.filter((g) => g.to - g.from > GAP_MAX_MS);
    if (long.length) incomplete.push(`the crank was not running for part of the window: ${long.slice(0, 5).map((g) => `${new Date(g.from).toISOString()}..${new Date(g.to).toISOString()}`).join(", ")}${long.length > 5 ? ` and ${long.length - 5} more` : ""}`);
    const restarts = uptime.filter((u) => u.to_at >= fromMs && u.from_at <= toMs).length - 1;

    const txs = await walletTransactions(cached, wallets, fromBlock, toBlock, cache);
    const classified = [];
    for (const tx of txs.txs) classified.push(classifyTx(tx, await chain.receipt(tx.hash), registry));
    const episodes = since === null ? [] : loadEpisodes(ro.store, fromMs, toMs, skewMs);
    const result = compare({ txs: classified, episodes, fromMs, toMs, uptime, skewMs });
    if (result.uncovered.length) incomplete.push(`${result.uncovered.length} old-keeper duties fall where the Global Keeper was not running or had no history yet`);
    const differences = result.missed.length + result.withheld.length + result.unclassified.length;
    const verdict = incomplete.length ? "incomplete" : differences ? "differences" : "match";
    const cap = <T>(xs: T[]) => xs.slice(0, limit);
    const oldGas: Record<string, GasStat> = oldKeeperGas(classified);
    const report = {
      tool: "keeper/scripts/cutover-compare.ts shadow", at: new Date(now).toISOString(), verdict, incomplete,
      window: { fromBlock, toBlock, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), skewSec },
      historySince: since === null ? null : new Date(since).toISOString(), crankGaps: gaps.map((g) => ({ from: new Date(g.from).toISOString(), to: new Date(g.to).toISOString(), seconds: Math.round((g.to - g.from) / 1000) })),
      crankIntervals: Math.max(0, restarts + 1),
      registry: coverage, wallets: txs.accounts,
      // Run B16 item 5(d): the stop proof per wallet (no crank transaction since STOP; Portal 8 dividend pushes allowed).
      stopProof: walletStopProof(txs.accounts, classified),
      summary: { oldTxs: classified.length, oldDuties: classified.reduce((n, t) => n + t.duties.length, 0), matched: result.matched.length, missed: result.missed.length, withheld: result.withheld.length,
        extra: result.extra.length, extraOverUsd1: result.extra.filter((e) => e.max_value_usd >= 1).length, unclassified: result.unclassified.length,
        notCompared: result.notCompared.length, noop: result.noop.length, reverted: result.reverted.length, uncovered: result.uncovered.length, gkEpisodes: episodes.length },
      missed: cap(result.missed), withheld: cap(result.withheld), unclassified: cap(result.unclassified), extra: cap([...result.extra].sort((a, b) => b.max_value_usd - a.max_value_usd)),
      notCompared: cap(result.notCompared), noop: cap(result.noop), reverted: cap(result.reverted), uncovered: cap(result.uncovered), matched: cap(result.matched),
      truncated: Object.entries(result).filter(([, v]) => (v as unknown[]).length > limit).map(([k]) => k),
      oldKeeperGas: oldGas,
    };
    return { code: verdict === "incomplete" ? 3 : verdict === "differences" ? 2 : 0, report };
  } catch (e) {
    // The endpoint's answers were inconsistent or missing (a nonce no block carries, a receipt not served).
    if (e instanceof IncompleteError) return { code: 3, report: { tool: "keeper/scripts/cutover-compare.ts shadow", verdict: "incomplete", incomplete: [e.message] } };
    throw e;
  } finally {
    ro.close();
  }
}

export function acceptanceCommand(argv: string[], env: NodeJS.ProcessEnv, now = Date.now()): { code: number; report: unknown } {
  const { values } = parseArgs({ args: argv, strict: true, options: { since: { type: "string" }, baseline: { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  if (values.since === undefined) throw Error("--since is required (when sending went on)");
  const sinceMs = time(values.since, "--since");
  if (sinceMs >= now) throw Error("--since is not in the past");
  let baseline: Record<string, GasStat> | undefined;
  if (values.baseline !== undefined) {
    const parsed = JSON.parse(readFileSync(values.baseline, "utf8")) as { oldKeeperGas?: Record<string, GasStat>; verdict?: string };
    if (!parsed.oldKeeperGas || typeof parsed.oldKeeperGas !== "object") throw Error("--baseline: not a shadow report (no oldKeeperGas)");
    baseline = parsed.oldKeeperGas;
  }
  const ro = openReadOnly(env.KEEPER_DB_PATH);
  try {
    const report = acceptance(ro.store, { sinceMs, nowMs: now, ...(baseline ? { baseline } : {}) });
    return { code: report.verdict === "pass" ? 0 : report.verdict === "fail" ? 2 : 3, report: { tool: "keeper/scripts/cutover-compare.ts acceptance", ...report,
      since: new Date(report.since).toISOString(), at: new Date(report.at).toISOString() } };
  } finally {
    ro.close();
  }
}

/** Rollback step 2 (runbook §D): what the GK still has in flight. One indexed query; exit 0 when nothing, 2 otherwise. */
export function inflightCommand(argv: string[], env: NodeJS.ProcessEnv): { code: number; report: unknown } {
  const { values } = parseArgs({ args: argv, strict: true, options: { modules: { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  // Round 8 T4: --modules p6p7,p8 waits only for those modules' rows (rollback with Portal 9 live, runbook §D).
  const modules = values.modules === undefined ? undefined : values.modules.split(",").map((m) => m.trim()).filter(Boolean);
  if (modules && (!modules.length || modules.some((m) => !SEND_SWITCHES.includes(m)))) throw Error(`--modules: a comma-separated list of ${SEND_SWITCHES.join(", ")}`);
  const ro = openReadOnly(env.KEEPER_DB_PATH);
  try {
    const rows = inFlight(ro.store, modules);
    return { code: rows.length ? 2 : 0, report: { tool: "keeper/scripts/cutover-compare.ts inflight", ...(modules ? { modules } : {}), inFlight: rows } };
  } finally { ro.close(); }
}

/**
 * AF-25 (runbook §B step 0): may the old keeper be stopped? Only once the GK's Portal 8 failover crank has been live
 * (not module-gated) for a full pass. Exit 0 when stoppable, 2 when not (the reasons say why).
 */
export function preflightCommand(argv: string[], env: NodeJS.ProcessEnv, now = Date.now()): { code: number; report: unknown } {
  parseArgs({ args: argv, strict: true, options: {} });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const ro = openReadOnly(env.KEEPER_DB_PATH);
  try {
    const r = p8CutoverReadiness(ro.store, now);
    return { code: r.oldKeeperStoppable ? 0 : 2, report: { tool: "keeper/scripts/cutover-compare.ts preflight", at: new Date(now).toISOString(), ...r,
      p8: r.p8 && { ...r.p8, at: new Date(r.p8.at).toISOString(), liveSince: r.p8.liveSince === null ? null : new Date(r.p8.liveSince).toISOString() } } };
  } finally { ro.close(); }
}

export async function cutoverCompare(argv: string[], env: NodeJS.ProcessEnv, deps?: ShadowDeps): Promise<{ code: number; report: unknown }> {
  const [mode, ...rest] = argv;
  if (mode === "shadow") return shadow(rest, env, deps);
  if (mode === "acceptance") return acceptanceCommand(rest, env, deps?.now);
  if (mode === "inflight") return inflightCommand(rest, env);
  if (mode === "preflight") return preflightCommand(rest, env, deps?.now);
  throw Error("give a mode: shadow, acceptance, inflight or preflight (see --help)");
}

/**
 * Run B8 item 2 (B3 #4): the command line. Everything it writes, the report and the failure message, goes through
 * scrub(), which removes every URL (and its token-bearing parts) allowedRpcUrls registered. Returns the exit code.
 */
export async function main(argv: string[], env: NodeJS.ProcessEnv, io: { out(s: string): void; err(s: string): void }, deps?: ShadowDeps): Promise<number> {
  try {
    const { code, report } = await cutoverCompare(argv, env, deps);
    io.out(scrub(JSON.stringify(report, null, 2)) + "\n");
    return code;
  } catch (cause) {
    io.err(`cutover-compare failed: ${scrub(cause instanceof Error ? cause.message : String(cause))}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  process.exitCode = await main(process.argv.slice(2), process.env, { out: s => process.stdout.write(s), err: s => process.stderr.write(s) });
}
