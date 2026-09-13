import { cookies } from "next/headers";
import { COOKIE, sessionOk } from "@/lib/auth";
export const dynamic = "force-dynamic";
export default async function FeeProcessing() {
  if (!sessionOk((await cookies()).get(COOKIE)?.value))
    return <main>Sign in through the admin home page.</main>;
  let data: unknown = null;
  try {
    if (process.env.FEE_SERVICE_URL && process.env.FEE_SERVICE_SECRET) {
      const r = await fetch(new URL("/health", process.env.FEE_SERVICE_URL), {
        headers: { authorization: `Bearer ${process.env.FEE_SERVICE_SECRET}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) data = await r.json();
    }
  } catch {}
  return (
    <main>
      <h1>Fee processing</h1>
      <p>
        Run history and queue age. A running process alone does not establish
        healthy processing.
      </p>
      {data ? (
        <pre>{JSON.stringify(data, null, 2)}</pre>
      ) : (
        <p>
          Processing service unavailable. Direct contract claims remain
          available.
        </p>
      )}
      <form method="POST" action="/api/fee-processing">
        <button name="operation" value="pause">
          Pause new sends
        </button>
        <button name="operation" value="resume">
          Resume configured sender
        </button>
      </form>
      <form method="POST" action="/api/fee-processing">
        <input
          name="subject"
          placeholder="Token address or alert key"
          required
          maxLength={200}
        />
        <button name="operation" value="reevaluate">
          Request reevaluation
        </button>
        <button name="operation" value="ack">
          Acknowledge alert
        </button>
      </form>
      <p>
        Production keys remain outside this application. Pause and failover
        instructions are in the operator runbook.
      </p>
    </main>
  );
}
