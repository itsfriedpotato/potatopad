/**
 * The wire. A Transport posts one JSON body and returns status + text, or throws
 * TransportError for a timeout or a network failure. Everything above it is
 * transport-agnostic, which is what lets test/fakes replay measured refusals.
 */

export interface TransportResponse {
  status: number;
  body: string;
}

export class TransportError extends Error {
  readonly kind: "timeout" | "network";
  constructor(kind: "timeout" | "network", message: string) {
    super(message);
    this.name = "TransportError";
    this.kind = kind;
  }
}

export type Transport = (url: string, body: string, timeoutMs: number) => Promise<TransportResponse>;

export const fetchTransport: Transport = async (url, body, timeoutMs) => {
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "argus-global-keeper/0.1" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: r.status, body: await r.text() };
  } catch (e) {
    const err = e as Error;
    if (err.name === "TimeoutError" || err.name === "AbortError") throw new TransportError("timeout", `no answer in ${timeoutMs} ms`);
    // Never echo the URL: it may carry an API key. The cause's code is enough.
    const code = (err as { cause?: { code?: string } }).cause?.code ?? err.name;
    throw new TransportError("network", String(code));
  }
};
