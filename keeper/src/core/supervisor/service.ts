import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { LEASE_DEAD_GENERATIONS_ENV, LEASE_GENERATION_ENV } from "../sender/lease.ts";

/** B-3: how many observed-dead generations of one service a restarted child may take leases from. */
export const DEAD_GENERATIONS_KEPT = 16;

/** Day-one D1 item 10: Railway's default SIGTERM→SIGKILL grace, in seconds, when the variable is unset. */
export const DEFAULT_DRAINING_SECONDS = 30;
/** Margin kept so the supervisor SIGKILLs a hung child and exits BEFORE Railway SIGKILLs the supervisor. */
export const DRAIN_MARGIN_MS = 5_000;

/**
 * Day-one D1 item 10: how long a child gets to drain (release its leases) after SIGTERM before the
 * supervisor SIGKILLs it. Derived from RAILWAY_DEPLOYMENT_DRAINING_SECONDS (default 30) so children get
 * most of Railway's window, less a margin so the supervisor force-kills and exits before Railway does.
 */
export function drainStopMs(env: NodeJS.ProcessEnv, marginMs = DRAIN_MARGIN_MS): number {
  const raw = env.RAILWAY_DEPLOYMENT_DRAINING_SECONDS;
  const seconds = raw !== undefined && /^[0-9]+$/.test(raw) && Number(raw) > 0 ? Number(raw) : DEFAULT_DRAINING_SECONDS;
  return Math.max(marginMs, seconds * 1_000 - marginMs);
}

export interface ServiceChild {
  name: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}
export interface ServiceOptions {
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  restartMs?: number;
  maxRestartMs?: number;
  stableMs?: number;
  stopMs?: number;
  onSpawn?: (name: string, pid: number) => void;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * One independent always-restart loop per child, with bounded crash backoff.
 *
 * B-3 (supervisor-attested lease release): every spawn gets a fresh generation
 * token (KEEPER_LEASE_GENERATION); a child's wallet leases are owned under it.
 * Once this wrapper has OBSERVED a child's `close` (the process is reaped, so it
 * can sign nothing more), that token joins the service's dead list, which the next
 * child receives (KEEPER_LEASE_DEAD_GENERATIONS) and may take leases from at once
 * instead of waiting out the TTL. Both variables are stripped from the inherited
 * environment: only this wrapper sets them. A wrapper or container restart starts
 * with an empty list, so a new container still waits the TTL.
 */
export async function superviseServices(children: ServiceChild[], options: ServiceOptions): Promise<void> {
  if (new Set(children.map(child => child.name)).size !== children.length) {
    throw new Error("Duplicate service child name");
  }
  await Promise.all(children.map(async definition => {
    let failures = 0;
    const dead: string[] = [];
    while (!options.signal.aborted) {
      const started = Date.now();
      const generation = randomUUID();
      const env: NodeJS.ProcessEnv = { ...(definition.env ?? options.env ?? process.env) };
      delete env[LEASE_GENERATION_ENV];
      delete env[LEASE_DEAD_GENERATIONS_ENV];
      env[LEASE_GENERATION_ENV] = generation;
      if (dead.length) env[LEASE_DEAD_GENERATIONS_ENV] = dead.join(",");
      await new Promise<void>(resolve => {
        const child = spawn(process.execPath, definition.args, {
          env,
          stdio: "inherit",
          shell: false,
        });
        let killTimer: NodeJS.Timeout | undefined;
        const stop = () => {
          child.kill("SIGTERM");
          killTimer = setTimeout(() => child.kill("SIGKILL"), options.stopMs ?? 20_000);
        };
        options.signal.addEventListener("abort", stop, { once: true });
        child.once("spawn", () => {
          if (child.pid !== undefined) options.onSpawn?.(definition.name, child.pid);
        });
        // close follows exit OR spawn error, after stdio closes. Resolve only once.
        child.once("error", () => console.error(`keeper child ${definition.name}: spawn failed`));
        child.once("close", (code, signal) => {
          // Observed exit: this generation can hold no lease any more (B-3).
          dead.push(generation);
          if (dead.length > DEAD_GENERATIONS_KEPT) dead.shift();
          clearTimeout(killTimer);
          options.signal.removeEventListener("abort", stop);
          if (!options.signal.aborted) console.error(`keeper child ${definition.name}: closed (${code ?? signal}); restarting`);
          resolve();
        });
        if (options.signal.aborted) stop();
      });
      if (options.signal.aborted) return;
      failures = Date.now() - started >= (options.stableMs ?? 60_000) ? 0 : failures + 1;
      await delay(Math.min(options.maxRestartMs ?? 30_000,
        (options.restartMs ?? 1_000) * 2 ** Math.min(Math.max(0, failures - 1), 10)), options.signal);
    }
  }));
}
