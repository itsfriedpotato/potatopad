/**
 * R-RPC-2 health scoring: rolling 5-minute success rate and p95 latency, per
 * endpoint and per method. Below 50% success the endpoint is benched for 60 s,
 * then re-probed (eth_chainId) before it takes traffic again.
 *
 * MIN_SAMPLES guards the first seconds after start: one failure out of one call
 * is 0% success, and benching on that would bench every endpoint on its first
 * hiccup. Neutral outcomes (a range-suspect getLogs refusal, which is the
 * caller's window and not the endpoint's health) are not recorded at all.
 */

export const WINDOW_MS = 5 * 60_000;
export const BENCH_MS = 60_000;
export const BENCH_BELOW = 0.5;
export const MIN_SAMPLES = 4;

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

export class Health {
  readonly #byMethod = new Map<string, Sample[]>();
  readonly #all: Sample[] = [];

  record(method: string, ok: boolean, ms: number, at: number): void {
    const s = { at, ok, ms };
    this.#all.push(s);
    let m = this.#byMethod.get(method);
    if (!m) this.#byMethod.set(method, (m = []));
    m.push(s);
    this.#prune(at);
  }

  #prune(now: number): void {
    const cut = now - WINDOW_MS;
    const drop = (a: Sample[]) => {
      let i = 0;
      while (i < a.length && a[i]!.at < cut) i++;
      if (i) a.splice(0, i);
    };
    drop(this.#all);
    for (const a of this.#byMethod.values()) drop(a);
  }

  view(now: number, method?: string): HealthView {
    this.#prune(now);
    const a = method ? (this.#byMethod.get(method) ?? []) : this.#all;
    if (a.length === 0) return { samples: 0, successRate: 1, p95Ms: null };
    const ok = a.filter((s) => s.ok).length;
    const lat = a.filter((s) => s.ok).map((s) => s.ms).sort((x, y) => x - y);
    const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.ceil(0.95 * lat.length) - 1)]! : null;
    return { samples: a.length, successRate: ok / a.length, p95Ms: p95 };
  }

  methods(): string[] {
    return [...this.#byMethod.keys()];
  }

  /** Should this endpoint be benched now? Overall rate, so one bad method benches the host. */
  shouldBench(now: number): boolean {
    const v = this.view(now);
    return v.samples >= MIN_SAMPLES && v.successRate < BENCH_BELOW;
  }

  /** Clear history on re-admission, so the old failures do not re-bench it at once. */
  reset(): void {
    this.#all.length = 0;
    this.#byMethod.clear();
  }
}
