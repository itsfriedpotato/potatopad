import { cookies } from "next/headers";
import { COOKIE, sessionOk } from "@/lib/auth";
import {
  feeService,
  controlMessage,
  type FeeOverview,
} from "@/lib/feeProcessing";
export const dynamic = "force-dynamic";
const pretty = (v: unknown) => JSON.stringify(v, null, 2);
export default async function FeeProcessing({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; control?: string }>;
}) {
  if (!sessionOk((await cookies()).get(COOKIE)?.value))
    return <main>Sign in through the admin home page.</main>;
  const { search = "", control } = await searchParams;
  let data: FeeOverview | null = null;
  let health: {
    paused: boolean;
    alerts: {
      key: string;
      condition: string;
      subject: string;
      resolved_at: string | null;
      detail: unknown;
    }[];
  } | null = null;
  try {
    [data, health] = await Promise.all([
      feeService(
        "/overview?" + new URLSearchParams({ search: search.slice(0, 100) }),
      ),
      feeService("/health"),
    ]);
  } catch {}
  const now = new Date(),
    from = new Date(+now - 86400000);
  return (
    <main className="fee-dashboard">
      <a href="/">← Operations</a>
      <h1>Fee processing</h1>
      {controlMessage(control) && (
        <p role={control === "unconfirmed" ? "alert" : "status"}>
          {controlMessage(control)}
        </p>
      )}
      <p>
        Existing launches · Claiming credited funds remains independent of this
        service.
      </p>
      <form method="GET">
        <label htmlFor="search">
          Find a token, splitter, job, transaction or nonce
        </label>
        <div className="fee-actions">
          <input
            id="search"
            name="search"
            maxLength={100}
            defaultValue={search}
          />
          <button>Search</button>
          <a href="/fee-processing">Clear / refresh</a>
        </div>
      </form>
      {!data || !health ? (
        <p role="alert">
          Processing data unavailable. Do not infer a zero balance or a healthy
          worker.
        </p>
      ) : (
        <>
          <p>
            Observed {data.observedAt} · New sends{" "}
            {health.paused ? "paused" : "enabled"}
          </p>
          <div className="fee-metrics">
            {[
              ["Launches", data.launches.total],
              ["Stale evaluations", data.launches.stale],
              ["Confirmed / hour", data.throughput.confirmed],
              ["Unresolved / hour", data.throughput.unresolved],
              ["Reverted / hour", data.throughput.reverted],
              ["No progress / hour", data.throughput.no_progress],
            ].map(([k, v]) => (
              <section key={k}>
                <strong>{v}</strong>
                <span>{k}</span>
              </section>
            ))}
          </div>
          <h2>Workers and chain reads</h2>
          <p>
            No worker row means that worker has not registered; it is not
            evidence of health.
          </p>
          <div className="fee-table">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>State</th>
                  <th>Build</th>
                  <th>Heartbeat</th>
                  <th>Funding / diagnostics</th>
                </tr>
              </thead>
              <tbody>
                {data.workers.map((w) => (
                  <tr key={w.id}>
                    <td>{w.role}</td>
                    <td>{w.stale ? "Missing heartbeat" : w.state}</td>
                    <td>
                      <code>{w.build_id}</code>
                    </td>
                    <td>{w.heartbeat_at}</td>
                    <td>
                      <details>
                        <summary>Inspect</summary>
                        <pre>{pretty(w.detail)}</pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2>Queue and transactions</h2>
          <p>
            Oldest active work first. Retry time and market restrictions still
            apply.{" "}
            {data.hasMore ? "First 100 results; narrow your search." : ""}
          </p>
          <div className="fee-table">
            <table>
              <thead>
                <tr>
                  <th>Token / action</th>
                  <th>State / reason</th>
                  <th>Age / retries</th>
                  <th>Transaction / carry</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <a href={"?" + new URLSearchParams({ search: j.token })}>
                        <code>{j.token}</code>
                      </a>
                      <br />
                      {j.action}
                      <br />
                      <small>
                        Job {j.id}
                        <br />
                        Route {j.route_key ?? "None"}
                      </small>
                    </td>
                    <td>
                      {j.state}
                      <br />
                      {j.reason.replaceAll("-", " ")}
                    </td>
                    <td>
                      {Math.floor(Number(j.age_seconds) / 60)} min
                      <br />
                      {j.retry_count} retries
                    </td>
                    <td>
                      {j.tx_hash ? (
                        <>
                          <code>{j.tx_hash}</code>
                          <br />
                          Nonce {j.nonce} · {j.transaction_state}
                        </>
                      ) : (
                        "No transaction prepared"
                      )}
                      <details>
                        <summary>Outcome / remaining carry</summary>
                        <pre>{pretty(j.outcome)}</pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2>Carry trend</h2>
          <p>
            Last two confirmed distributions per token, within 24 hours. Quote
            and token amounts stay separate.
          </p>
          {data.capacityTruncated && (
            <p role="status">
              More carry histories exist than this page can show. Operational
              alerts evaluate all recent histories.
            </p>
          )}
          {data.capacity.length === 0 ? (
            <p>No comparable distribution history yet.</p>
          ) : (
            data.capacity.map((c) => (
              <details key={c.token}>
                <summary>
                  {c.token} · {c.state}
                </summary>
                <pre>{pretty(c)}</pre>
              </details>
            ))
          )}
          <h2>Latest decisions and processing capacity</h2>
          <p>{data.throughputNote}</p>
          <p>
            {data.evaluationsTruncated
              ? "First 100 observations; narrow your token search."
              : ""}
          </p>
          {data.evaluations.map((e, i) => (
            <details key={i}>
              <summary>
                {e.token} · {e.decision} · {e.reason} · {e.observed_at}
              </summary>
              <p>
                Observed block {e.block_number}. Amounts retain the adapter’s
                named raw units.
              </p>
              <pre>{pretty(e.observations)}</pre>
            </details>
          ))}
          <h2>Discovery checkpoints</h2>
          <ul>
            {data.cursors.map((c) => (
              <li key={c.name}>
                {c.name}: block {c.block_number}, updated {c.updated_at}
              </li>
            ))}
          </ul>
          <h2>Alerts</h2>
          {health.alerts.length === 0 ? (
            <p>No recorded alerts.</p>
          ) : (
            health.alerts.map((a) => (
              <details key={a.key}>
                <summary>
                  {a.resolved_at ? "Recovered" : "Open"} · {a.condition} ·{" "}
                  {a.subject}
                </summary>
                <p>Alert key: {a.key}</p>
                <pre>{pretty(a.detail)}</pre>
              </details>
            ))
          )}
        </>
      )}
      <h2>Controls</h2>
      <form method="POST" action="/api/fee-processing" className="fee-actions">
        <button name="operation" value="pause">
          Pause new sends
        </button>
        <button name="operation" value="resume">
          Resume configured sender
        </button>
      </form>
      <form method="POST" action="/api/fee-processing">
        <label htmlFor="subject">
          Token address to reevaluate, or alert key to acknowledge
        </label>
        <div className="fee-actions">
          <input id="subject" name="subject" required maxLength={200} />
          <button name="operation" value="reevaluate">
            Reevaluate
          </button>
          <button name="operation" value="ack">
            Acknowledge
          </button>
        </div>
      </form>
      <p>
        Reevaluation reruns eligibility checks. It does not replace an uncertain
        transaction or bypass safety limits. Pause cannot cancel transactions
        already broadcast.
      </p>
      <h2>Download decision history</h2>
      <form method="GET" action="/api/fee-processing">
        <label>
          Token
          <input
            name="token"
            required
            pattern="0x[0-9a-fA-F]{40}"
            defaultValue={/^0x[0-9a-fA-F]{40}$/.test(search) ? search : ""}
          />
        </label>
        <label>
          From UTC
          <input name="from" required defaultValue={from.toISOString()} />
        </label>
        <label>
          To UTC
          <input name="to" required defaultValue={now.toISOString()} />
        </label>
        <button>Download JSON report</button>
      </form>
      <p>
        Up to 90 days per export. Reports include settings, block evidence and
        transaction outcomes. Production keys stay outside this application.
      </p>
    </main>
  );
}
