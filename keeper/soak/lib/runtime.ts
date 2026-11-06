/**
 * SOAK HARNESS ONLY. Where the keeper runs during a soak.
 *
 * LocalRuntime (what ran on 2026-10-06, because this Mac's Docker engine answers HTTP 500): the keeper's
 * production child set (soak/local-service.ts -> src/processes/crank.ts + api.ts) as its own process
 * group, restarted 1 s after any exit (Railway restartPolicyType ALWAYS). macOS has no cgroups, so:
 *   - MEMORY is enforced by a watchdog that SIGKILLs the whole group when its summed RSS exceeds the
 *     limit, which is what a cgroup OOM kill does to a container;
 *   - CPU is NOT capped; it is measured against the budget and reported (cpuOverBudgetSamples).
 * DockerRuntime: deploy/Dockerfile.railway extended by soak/Dockerfile.soak, run with --cpus, --memory,
 * --memory-swap, --restart always and a named volume at /state, in the network namespace of a chain
 * container that holds anvil and the proxy, so the RPC address is container-local (127.0.0.1).
 * UNRUN when written: the engine answered HTTP 500.
 */
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, readdirSync, statSync } from "node:fs";
import type { WriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const keeperRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

export interface Sample { at: number; rssBytes: number; cpuSeconds: number; procs: number; diskBytes: number }
export interface Runtime {
  readonly kind: "local" | "docker";
  start(): Promise<void>;
  stop(): Promise<void>;
  /** SIGKILL the crank child only (the in-process supervisor restarts it). */
  killCrank(): Promise<number | undefined>;
  /** SIGKILL the whole service (the runtime's restart policy restarts it). */
  killAll(): Promise<void>;
  /** Audit step 2: send a signal (SIGSTOP / SIGCONT) to the crank child only. Returns its pid. */
  signalCrank(signal: "SIGSTOP" | "SIGCONT"): Promise<number | undefined>;
  /** Stop and keep stopped until start() (a deploy gap). */
  pause(): Promise<void>;
  sample(): Promise<Sample>;
  readonly restarts: number;
  readonly oomKills: number;
  readonly events: { at: number; event: string; detail?: unknown }[];
}

function treeOf(pgid: number): { pid: number; ppid: number; rss: number; cpu: number; command: string }[] {
  const out = execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,rss=,time=,command="]).toString();
  const rows: { pid: number; ppid: number; rss: number; cpu: number; command: string }[] = [];
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m || Number(m[3]) !== pgid) continue;
    const t = m[5]!.split(/[:.]/).map(Number); // [[hh:]mm:ss.cc]
    const parts = m[5]!.includes(".") ? t : [...t, 0];
    const cc = parts.pop()!, ss = parts.pop() ?? 0, mm = parts.pop() ?? 0, hh = parts.pop() ?? 0;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[4]) * 1024, cpu: hh * 3600 + mm * 60 + ss + cc / 100, command: m[6]! });
  }
  return rows;
}

export function dirBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const f of readdirSync(dir, { withFileTypes: true })) n += f.isDirectory() ? dirBytes(join(dir, f.name)) : statSync(join(dir, f.name)).size;
  return n;
}

export class LocalRuntime implements Runtime {
  readonly kind = "local" as const;
  readonly env: NodeJS.ProcessEnv;
  readonly stateDir: string;
  readonly memoryBytes: number;
  readonly log: WriteStream;
  restarts = 0;
  oomKills = 0;
  readonly events: { at: number; event: string; detail?: unknown }[] = [];
  #proc: ChildProcess | undefined;
  #wanted = false;
  #children = new Map<string, number>();
  /** Max CPU seconds ever seen per pid, so killed and restarted processes keep their CPU in the total. */
  #cpuByPid = new Map<number, number>();
  #watchdog: NodeJS.Timeout | undefined;

  constructor(opts: { env: NodeJS.ProcessEnv; stateDir: string; memoryBytes: number; logFile: string }) {
    this.env = opts.env; this.stateDir = opts.stateDir; this.memoryBytes = opts.memoryBytes;
    this.log = createWriteStream(opts.logFile, { flags: "a" });
  }

  #spawn(): void {
    const proc = spawn(process.execPath, [join(keeperRoot, "soak/local-service.ts")], { cwd: keeperRoot, env: { ...this.env, SOAK_HARNESS: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    this.#proc = proc;
    proc.stdout!.pipe(this.log, { end: false });
    let buf = "";
    proc.stderr!.on("data", (c: Buffer) => {
      this.log.write(c);
      buf += c.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.includes('"soak":"spawn"')) { try { const j = JSON.parse(line) as { name: string; pid: number }; this.#children.set(j.name, j.pid); this.events.push({ at: Date.now(), event: "child-spawn", detail: j }); } catch { /* not ours */ } }
      }
    });
    proc.once("exit", (code, signal) => {
      this.events.push({ at: Date.now(), event: "service-exit", detail: { code, signal } });
      if (this.#wanted) {
        this.restarts++;
        setTimeout(() => { if (this.#wanted) this.#spawn(); }, 1000);
      }
    });
  }

  async start(): Promise<void> {
    this.#wanted = true;
    this.#spawn();
    this.#watchdog ??= setInterval(() => {
      if (!this.#proc?.pid) return;
      const rss = treeOf(this.#proc.pid).reduce((a, r) => a + r.rss, 0);
      if (rss > this.memoryBytes) {
        this.oomKills++;
        this.events.push({ at: Date.now(), event: "oom-kill", detail: { rss, limit: this.memoryBytes } });
        try { process.kill(-this.#proc.pid, "SIGKILL"); } catch { /* gone */ }
      }
    }, 1000);
  }

  async stop(): Promise<void> {
    this.#wanted = false;
    if (this.#watchdog) clearInterval(this.#watchdog);
    this.#watchdog = undefined;
    const p = this.#proc;
    if (p?.pid && p.exitCode === null) {
      // SIGTERM the supervisor only, as Railway/docker stop signal PID 1: it forwards one SIGTERM to each child.
      // Signalling the whole group delivered a SECOND SIGTERM to the crank, whose handler is process.once, so the
      // default action killed it before lane.close() released its leases (measured 2026-10-06; finding L5).
      try { process.kill(p.pid, "SIGTERM"); } catch { /* gone */ }
      await new Promise<void>(r => { const t = setTimeout(() => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* gone */ } r(); }, 25_000); p.once("exit", () => { clearTimeout(t); r(); }); });
    }
  }

  async pause(): Promise<void> { await this.stop(); }

  async killCrank(): Promise<number | undefined> {
    const pid = this.#children.get("crank");
    if (!pid) return undefined;
    try { process.kill(pid, "SIGKILL"); } catch { return undefined; }
    this.events.push({ at: Date.now(), event: "kill-9-crank", detail: { pid } });
    return pid;
  }

  async signalCrank(signal: "SIGSTOP" | "SIGCONT"): Promise<number | undefined> {
    const pid = this.#children.get("crank");
    if (!pid) return undefined;
    try { process.kill(pid, signal); } catch { return undefined; }
    this.events.push({ at: Date.now(), event: `signal-crank-${signal}`, detail: { pid } });
    return pid;
  }

  async killAll(): Promise<void> {
    const p = this.#proc;
    if (!p?.pid) return;
    this.events.push({ at: Date.now(), event: "kill-9-service", detail: { pid: p.pid } });
    try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ }
  }

  async sample(): Promise<Sample> {
    const rows = this.#proc?.pid ? treeOf(this.#proc.pid) : [];
    for (const r of rows) this.#cpuByPid.set(r.pid, Math.max(this.#cpuByPid.get(r.pid) ?? 0, r.cpu));
    const cpu = [...this.#cpuByPid.values()].reduce((a, b) => a + b, 0);
    return { at: Date.now(), rssBytes: rows.reduce((a, r) => a + r.rss, 0), cpuSeconds: cpu, procs: rows.length, diskBytes: dirBytes(this.stateDir) };
  }
}

/** Docker: every method shells out to the docker CLI. UNRUN when written (engine HTTP 500 on this Mac). */
export class DockerRuntime implements Runtime {
  readonly kind = "docker" as const;
  readonly opts: { image: string; name: string; chain: string; volume: string; cpus: string; memory: string; envFile: string; configDir: string };
  restarts = 0;
  oomKills = 0;
  readonly events: { at: number; event: string; detail?: unknown }[] = [];
  constructor(opts: DockerRuntime["opts"]) { this.opts = opts; }
  #docker(args: string[]): string { return execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim(); }
  async start(): Promise<void> {
    const o = this.opts;
    try { this.#docker(["start", o.name]); return; } catch { /* first start */ }
    this.#docker(["run", "-d", "--name", o.name, "--cpus", o.cpus, "--memory", o.memory, "--memory-swap", o.memory, "--restart", "always",
      "--network", `container:${o.chain}`, "--env-file", o.envFile, "-v", `${o.volume}:/state`, "-v", `${o.configDir}:/soak-config:ro`,
      o.image, "node", "src/processes/service.ts"]);
  }
  async stop(): Promise<void> { try { this.#docker(["stop", "-t", "25", this.opts.name]); } catch { /* not running */ } }
  async pause(): Promise<void> { await this.stop(); }
  async killCrank(): Promise<number | undefined> {
    // The slim image has no procps (no pgrep, no kill binary): scan /proc and use the shell's kill builtin.
    const pid = this.#docker(["exec", this.opts.name, "sh", "-c", "for p in /proc/[0-9]*; do grep -qa src/processes/crank.ts $p/cmdline 2>/dev/null && basename $p; done | head -1"]);
    if (!pid) return undefined;
    this.#docker(["exec", this.opts.name, "sh", "-c", `kill -9 ${Number(pid)}`]);
    this.events.push({ at: Date.now(), event: "kill-9-crank", detail: { pid } });
    return Number(pid);
  }
  async signalCrank(signal: "SIGSTOP" | "SIGCONT"): Promise<number | undefined> {
    const pid = this.#docker(["exec", this.opts.name, "sh", "-c", "for p in /proc/[0-9]*; do grep -qa src/processes/crank.ts $p/cmdline 2>/dev/null && basename $p; done | head -1"]);
    if (!pid) return undefined;
    this.#docker(["exec", this.opts.name, "sh", "-c", `kill -s ${signal === "SIGSTOP" ? "STOP" : "CONT"} ${Number(pid)}`]);
    this.events.push({ at: Date.now(), event: `signal-crank-${signal}`, detail: { pid } });
    return Number(pid);
  }
  /** SIGKILL PID 1 from outside (a process inside cannot SIGKILL its namespace's init). If Docker treats the
   * kill as a manual stop and the restart policy does not fire within 10 s, the harness starts it and says so. */
  async killAll(): Promise<void> {
    this.#docker(["kill", "-s", "KILL", this.opts.name]);
    this.events.push({ at: Date.now(), event: "kill-9-service" });
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 250));
      if (this.#docker(["inspect", "-f", "{{.State.Running}}", this.opts.name]) === "true") return;
    }
    this.events.push({ at: Date.now(), event: "restart-policy-did-not-fire; harness ran docker start" });
    this.#docker(["start", this.opts.name]);
  }
  async sample(): Promise<Sample> {
    const inspect = JSON.parse(this.#docker(["inspect", this.opts.name]))[0] as { RestartCount: number; State: { OOMKilled: boolean } };
    if (inspect.RestartCount > this.restarts) this.restarts = inspect.RestartCount;
    if (inspect.State.OOMKilled) this.oomKills++;
    const stats = JSON.parse(this.#docker(["stats", "--no-stream", "--format", "{{json .}}", this.opts.name])) as { MemUsage: string; PIDs: string };
    const mem = /([\d.]+)\s*([KMG]i?B)/.exec(stats.MemUsage);
    const unit: Record<string, number> = { KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, KB: 1e3, MB: 1e6, GB: 1e9 };
    const cpu = Number(this.#docker(["exec", this.opts.name, "sh", "-c", "cat /sys/fs/cgroup/cpu.stat | awk '/usage_usec/{print $2}'"])) / 1e6;
    const disk = Number(this.#docker(["exec", this.opts.name, "sh", "-c", "du -sb /state | cut -f1"]));
    return { at: Date.now(), rssBytes: mem ? Number(mem[1]) * unit[mem[2]!]! : 0, cpuSeconds: cpu, procs: Number(stats.PIDs), diskBytes: disk };
  }
}
