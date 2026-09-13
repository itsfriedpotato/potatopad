"use client";
import { useEffect, useState, useRef } from "react";
type Status = {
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
    fetch(`/api/fee-processing?token=${token}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {});
    return () => {
      active = false;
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
