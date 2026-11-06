/**
 * JSON-line logger. One object per line on the sink (stdout by default).
 *
 * It never prints a secret, by three independent mechanisms, because any one of
 * them alone has a known hole:
 *
 *  1. `Secret` values render as "[redacted]" wherever they end up (JSON, string
 *     interpolation, util.inspect). Config wraps every secret it reads in one.
 *  2. Fields whose NAME is secret-shaped (password, privateKey, mnemonic, ...)
 *     are replaced, at any depth. This catches a raw string someone forgot to wrap.
 *  3. Every registered secret VALUE is scrubbed from every string, including
 *     error messages and stacks. This catches a secret that arrives inside text,
 *     for example a library error that echoes its input.
 *
 * Secret detection by value SHAPE is deliberately absent: a private key, a tx
 * hash and a topic0 are all 32 bytes of hex, so a shape rule either redacts
 * every hash the operator needs or lets keys through.
 *
 * URLs are reduced to scheme + host by `safeUrl`, because RPC vendors put API
 * keys in the path and query. Since AF-129 (run B8) the logger applies it to
 * every URL in every line (`withoutUrls`), registered or not.
 */
import { inspect } from "node:util";

export type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const REDACTED = "[redacted]";

export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
    registerSecret(value);
  }
  /** The only way to read the value. Grep for `.reveal(` to audit every use. */
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return REDACTED;
  }
  toJSON(): string {
    return REDACTED;
  }
  [inspect.custom](): string {
    return REDACTED;
  }
}

const SECRET_NAME = /pass(word|phrase)?$|secret|private_?key|mnemonic|seed_?phrase|^seed$|api_?key|authorization|keystore_?json|bearer/i;

const registered = new Set<string>();

/** Values shorter than 8 characters are not registered: scrubbing "1" or "true" would wreck every line. */
export function registerSecret(value: string): void {
  if (typeof value === "string" && value.length >= 8) registered.add(value);
}

/** Test hook only. */
export function _clearRegisteredSecrets(): void {
  registered.clear();
}

export function scrub(s: string): string {
  let out = s;
  for (const v of registered) if (out.includes(v)) out = out.split(v).join(REDACTED);
  return out;
}

/** scheme://host, with "/…" when a path existed. Never the path or query: vendors put keys there. */
export function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname.length > 1 || u.search ? "/…" : ""}`;
  } catch {
    return "(unparseable url)";
  }
}

function clean(v: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (v instanceof Secret) return REDACTED;
  if (typeof v === "string") return scrub(v);
  if (typeof v === "bigint") return v.toString();
  if (v === null || typeof v !== "object") return v;
  if (seen.has(v)) return "[circular]";
  if (depth > 8) return "[depth]";
  seen.add(v);
  if (v instanceof Error) {
    const e: Record<string, unknown> = { name: v.name, message: scrub(v.message) };
    if (v.stack) e["stack"] = scrub(v.stack);
    for (const [k, x] of Object.entries(v)) e[k] = SECRET_NAME.test(k) ? REDACTED : clean(x, depth + 1, seen);
    if (v.cause !== undefined) e["cause"] = clean(v.cause, depth + 1, seen);
    return e;
  }
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = SECRET_NAME.test(k) ? REDACTED : clean(x, depth + 1, seen);
  return out;
}

/** What the logger would print for `v`: Secret values, secret-named fields and registered secret values redacted. */
export function redactFields(v: unknown): unknown {
  return clean(v, 0, new WeakSet());
}

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
/**
 * AF-129 (run B8): every URL in a string reduced by `safeUrl` (scheme and host, "/…" for a path), registered or not,
 * at any depth. The rule alert payloads are stored by (run B7) and the logger prints by. A `file:` URL is a local
 * module path (stack frames), carries no host or vendor key, and is kept.
 */
export function withoutUrls(v: unknown): unknown {
  return typeof v === "string" ? v.replace(URL_IN_TEXT, (u) => /^file:/i.test(u) ? u : safeUrl(u))
    : Array.isArray(v) ? v.map(withoutUrls)
    : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutUrls(x)]))
    : v;
}

export type Sink = (line: string) => void;

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

export function createLogger(
  opts: { level?: Level; sink?: Sink; base?: Record<string, unknown>; now?: () => number } = {},
): Logger {
  const min = ORDER[opts.level ?? "info"];
  const sink: Sink = opts.sink ?? ((line) => process.stdout.write(line + "\n"));
  const now = opts.now ?? Date.now;
  const base = opts.base ?? {};
  const emit = (level: Level, msg: string, fields?: Record<string, unknown>) => {
    if (ORDER[level] < min) return;
    // AF-129: the logger's three rules, then every URL reduced to scheme and host (withoutUrls).
    const rec = withoutUrls(clean({ ...base, ...fields }, 0, new WeakSet())) as Record<string, unknown>;
    sink(JSON.stringify({ ts: new Date(now()).toISOString(), level, msg: withoutUrls(scrub(msg)), ...rec }));
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (f) => createLogger({ ...opts, base: { ...base, ...f } }),
  };
}

/** A logger that drops everything; the default for library code under test. */
export const nullLogger: Logger = createLogger({ sink: () => {} });
