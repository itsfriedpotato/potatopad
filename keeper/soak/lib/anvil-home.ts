/**
 * R2-K-14: anvil keeps a state directory under `$HOME/.foundry/anvil/tmp` and removes it only on a clean exit; the
 * suite and the soak stop anvil with SIGKILL, so every run used to leave entries in the user's `~/.foundry`. Each anvil
 * now runs with its own temporary HOME, removed once the process has exited (and, as a backstop, when this process
 * exits). Nothing is ever written to, or removed from, the real `~/.foundry`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";

const homes = new Set<string>();
let hooked = false;
const remove = (dir: string) => { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); homes.delete(dir); };

export function anvilHome(): { dir: string; env: NodeJS.ProcessEnv; own(proc: ChildProcess): void; release(): void } {
  const dir = mkdtempSync(join(tmpdir(), "keeper-anvil-home-"));
  homes.add(dir);
  if (!hooked) {
    hooked = true;
    process.on("exit", () => { for (const d of [...homes]) { try { remove(d); } catch { /* best effort at exit */ } } });
  }
  const release = () => { try { remove(dir); } catch { /* the exit hook retries */ } };
  // AF-86 (run B5): `release` for a spawn that failed: it emits 'error' and may never emit 'exit'.
  return { dir, env: { ...process.env, HOME: dir }, own: (proc) => { proc.once("exit", release); }, release };
}

/** For tests: the anvil HOME directories not yet removed. */
export const liveAnvilHomes = (): readonly string[] => [...homes];
