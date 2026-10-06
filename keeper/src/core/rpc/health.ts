/**
 * R-RPC-2 health scoring: rolling 5-minute success rate and p95 latency, per
 * endpoint and per method. Below 50% success the endpoint is benched for 60 s,
 * then re-probed (eth_chainId) before it takes traffic again.
 *
 * MIN_SAMPLES guards the first seconds after start: one failure out of one call
 * is 0% success, and benching on that would bench every endpoint on its first
 * hiccup. Neutral outcomes (a range-suspect getLogs refusal, which is the
 * caller's window and not the endpoint's health) are not recorded at all.
 *
 * AUDIT D-7 (step 3b): the per-request questions (`rate`, `shouldBench`) are O(1).
 * Each window is a deque of samples with running ok/total counters; pruning pops
 * from the front (amortised O(1)). Only `view()` (for /status) sorts latencies.
 */

export const WINDOW_MS = 5 * 60_000;
export const BENCH_MS = 60_000;
export const BENCH_BELOW = 0.5;
export const MIN_SAMPLES = 4;
/** Audit step 3b: consecutive timeouts (any method) that bench an endpoint at once. A hang costs a full timeout each time. */
export const HANG_BENCH_AFTER = 2;

interface Sample {
  at: number;
  ok: boolean;
  ms: number;
}

export interface HealthView {
  samples: number;
  successRate: number; // 1 when there are no samples
  p95Ms: number | null;
}

/** A time-ordered window with running counters. */
class Window {
  readonly #s: Sample[] = [];
  #head = 0;
  #ok = 0;
  push(s: Sample): void {
    this.#s.push(s);
    if (s.ok) this.#ok++;
  }
  prune(cut: number): void {
    const a = this.#s;
    while (this.#head < a.length && a[this.#head]!.at < cut) {
      if (a[this.#head]!.ok) this.#ok--;
      this.#head++;
    }
    // Compact once the dead prefix dominates, so memory stays O(window) and the cost stays amortised O(1).
    if (this.#head > 1024 && this.#head * 2 > a.length) {
      a.splice(0, this.#head);
      this.#head = 0;
    }
  }
  get size(): number {
    return this.#s.length - this.#head;
  }
  get ok(): number {
    return this.#ok;
  }
  latencies(): number[] {
    const out: number[] = [];
    for (let i = this.#head; i < this.#s.length; i++) if (this.#s[i]!.ok) out.push(this.#s[i]!.ms);
    return out;
  }
  clear(): void {
    this.#s.length = 0;
    this.#head = 0;
    this.#ok = 0;
  }
}

export class Health {
  readonly #byMethod = new Map<string, Window>();
  readonly #all = new Window();
  /** Consecutive timeouts, reset by any answer. */
  hangs = 0;

  record(method: string, ok: boolean, ms: number, at: number): void {
    const s = { at, ok, ms };
    this.#all.push(s);
    let m = this.#byMethod.get(method);
    if (!m) this.#byMethod.set(method, (m = new Window()));
    m.push(s);
    this.#prune(at);
  }

  #prune(now: number): void {
    const cut = now - WINDOW_MS;
    this.#all.prune(cut);
    for (const w of this.#byMethod.values()) w.prune(cut);
  }

  /** O(1) amortised: samples and success rate in the window, overall or for one method. */
  rate(now: number, method?: string): { samples: number; successRate: number } {
    const cut = now - WINDOW_MS;
    const w = method ? this.#byMethod.get(method) : this.#all;
    if (!w) return { samples: 0, successRate: 1 };
    w.prune(cut);
    return { samples: w.size, successRate: w.size === 0 ? 1 : w.ok / w.size };
  }

  /** Full view with p95 (sorts): for /status and tests, never per request. */
  view(now: number, method?: string): HealthView {
    this.#prune(now);
    const w = method ? this.#byMethod.get(method) : this.#all;
    if (!w || w.size === 0) return { samples: 0, successRate: 1, p95Ms: null };
    const lat = w.latencies().sort((x, y) => x - y);
    const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.ceil(0.95 * lat.length) - 1)]! : null;
    return { samples: w.size, successRate: w.ok / w.size, p95Ms: p95 };
  }

  methods(): string[] {
    return [...this.#byMethod.keys()];
  }

  /** Should this endpoint be benched now? Overall rate, so one bad method benches the host. */
  shouldBench(now: number): boolean {
    const v = this.rate(now);
    return v.samples >= MIN_SAMPLES && v.successRate < BENCH_BELOW;
  }

  /** Clear history on re-admission, so the old failures do not re-bench it at once. */
  reset(): void {
    this.#all.clear();
    this.#byMethod.clear();
    this.hangs = 0;
  }
}
