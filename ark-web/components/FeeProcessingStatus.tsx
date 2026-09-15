"use client";
import { useEffect, useState, useRef } from "react";
type Status = {
  lastProcessed?: {
    confirmed_at: string;
    tx_hash: string;
    action: string;
  } | null;
  launches: { evaluated_at: string | null }[];
  jobs: { state: string; reason: string; action: string }[];
};
export function FeeProcessingStatus({ token }: { token: string }) {
  const generation = useRef(0);
  const [data, setData] = useState<Status | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    generation.current++;
    setBusy(false);
    setData(null);
    setMessage("");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const r = await fetch(`/api/fee-processing?token=${token}`, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        });
        if (!r.ok) throw new Error();
        const d = await r.json();
        if (!Array.isArray(d.launches) || !Array.isArray(d.jobs))
          throw new Error();
        if (active) setData(d);
      } catch {
        if (active) setData(null);
      } finally {
        if (active) timer = setTimeout(refresh, 30000);
      }
    };
    void refresh();
    return () => {
      active = false;
      generation.current++;
      controller.abort();
      clearTimeout(timer);
    };
  }, [token]);
  const last = data?.launches
    .map((l) => l.evaluated_at)
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1);
  const stale = !last || Date.now() - Date.parse(last) > 300000;
  async function request() {
    setBusy(true);
    const current = token,
      requestGeneration = generation.current;
    try {
      const r = await fetch("/api/fee-processing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: current }),
        signal: AbortSignal.timeout(10000),
      });
      if (requestGeneration === generation.current)
        setMessage(
          r.ok
            ? "Processing requested. Safety checks and queue order still apply."
            : "Processing request unavailable. You can still claim credited funds.",
        );
    } catch {
      if (requestGeneration === generation.current)
        setMessage(
          "Processing request unavailable. You can still claim credited funds.",
        );
    } finally {
      if (requestGeneration === generation.current) setBusy(false);
    }
  }
  return (
    <section className="my-4 border border-white/10 p-3 text-xs">
      <strong>Fee processing</strong>
      <p>
        {!data
          ? "Processing status unavailable."
          : stale
            ? "Processing status is stale."
            : `Last evaluated ${new Date(last!).toLocaleString()}.`}
      </p>
      {data && (
        <p>
          {data.lastProcessed
            ? `Last successful processing ${new Date(data.lastProcessed.confirmed_at).toLocaleString()} (${data.lastProcessed.action.replaceAll("-", " ")}).`
            : "No successful processing record available."}
        </p>
      )}
      {data?.jobs[0] && (
        <p>
          {data.jobs[0].state}: {data.jobs[0].reason.replaceAll("-", " ")}
        </p>
      )}
      <p>
        Claiming withdraws credited funds only. It does not sell tokens.
        Processing requests require no wallet signature.
      </p>
      <button
        type="button"
        disabled={busy || !data?.launches.length}
        onClick={request}
        className="mt-2 border px-3 py-2"
      >
        {busy ? "Requesting…" : "Request processing"}
      </button>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
