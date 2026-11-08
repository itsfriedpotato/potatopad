/**
 * Starting and stopping the proofs' child processes (round 8 T13).
 *
 * The tools ran through `npx tsx`. npx puts wrapper processes between this one and the script, so kill() reached npx and not
 * the script: the relay outlived its proof, listening on loopback with the endpoint in its environment, and the proof never
 * exited. On Windows npx is a .cmd file that spawn can't start without a shell, so none of the proofs ran there either. Now
 * every child is node itself with the tsx loader: one pid, the script's own, on every OS.
 */
import type { ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

/** tsx's loader, resolved from this package's own node_modules, as a file URL for node's --import. */
export const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

/** The arguments before the script: spawn(process.execPath, [...TSX_NODE, script, ...args]). */
export const TSX_NODE: readonly string[] = ["--import", TSX_LOADER];

/** How long a child gets to leave after the first signal before it's killed outright. */
export const KILL_AFTER_MS = 3_000;

/**
 * Stops a child and resolves once it has really exited, so nothing the caller does next (process.exit included) can leave it
 * running. SIGTERM first; past KILL_AFTER_MS, SIGKILL. On Windows both are TerminateProcess. Safe to call twice.
 */
export function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    child.kill();
  });
}

/** True while a process with this pid exists. Signal 0 checks without signalling, on every OS. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
