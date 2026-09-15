import {cookies} from "next/headers";

import {COOKIE, sessionOk} from "@/lib/auth";
import {runChecks, headline} from "@/lib/snapshot";
import type {Check} from "@/lib/types";

/// Never cached, never statically rendered. A monitor that serves a cached
/// answer is reporting the past while claiming the present, which is the same
/// class of lie as a green light on an unread check.
export const dynamic = "force-dynamic";
export const revalidate = 0;

const GROUPS: {id: Check["group"]; title: string}[] = [
  {id: "site", title: "Can people use the site"},
  {id: "chain", title: "Chain"},
  {id: "keepers", title: "Keeper wallets"},
  {id: "splitters", title: "Splitters"},
  {id: "quotes", title: "Revenue, approved quotes and new listings"},
];

function Login({error}: {error?: string}) {
  return (
    <main>
      <form className="login" method="POST" action="/api/login">
        <h1>Argus admin</h1><a href="/fee-processing">Fee processing</a>
        <p className="sub">Password required.</p>
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Password"
          required
          autoFocus
        />
        <button type="submit">Sign in</button>
        {error ? <p className="err">{error}</p> : null}
      </form>
    </main>
  );
}

function Row({c}: {c: Check}) {
  return (
    <div className={`row ${c.level}`}>
      <div className="dot" />
      <div>
        <div className="label">{c.label}</div>
        <div className="detail">{c.detail}</div>
        {c.action ? (
          <div className="action">
            <div>{c.action.why}</div>
            <div>
              <b>To</b> {c.action.to}
            </div>
            <div>
              <b>Value</b> {c.action.value}
            </div>
            <div>
              <b>Data</b> {c.action.data}
            </div>
            {c.action.cli ? (
              <div>
                <b>CLI</b> {c.action.cli}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="value">{c.value ?? "-"}</div>
    </div>
  );
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{e?: string}>;
}) {
  const jar = await cookies();
  if (!sessionOk(jar.get(COOKIE)?.value)) {
    const {e} = await searchParams;
    return (
      <Login
        error={
          e === "1"
            ? "Wrong password."
            : e === "2"
              ? "ADMIN_PASSWORD is not set on this deployment, so nobody can sign in. Set it and redeploy."
              : undefined
        }
      />
    );
  }

  const snap = await runChecks();
  const took = snap.finishedMs - snap.startedMs;
  const alerts = snap.checks.filter((c) => c.level === "alert");

  return (
    <main>
      <h1>Argus admin</h1><a href="/fee-processing">Fee processing</a>
      <p className="sub">
        {headline(snap)} &middot; checked {new Date(snap.finishedMs).toUTCString()} &middot; took{" "}
        {(took / 1000).toFixed(1)}s
      </p>

      {/* The one thing worth interrupting for. Everything else can be read in
          order; a blocked launch path means the product is down right now. */}
      {alerts.some((a) => a.id === "launch-path") ? (
        <div className="banner">
          <b>Launching is blocked.</b> A creator cannot launch a token right now. The rest of the
          site will look healthy, because only eth_call is affected.
        </div>
      ) : null}

      {GROUPS.map((g) => {
        const rows = snap.checks.filter((c) => c.group === g.id);
        if (rows.length === 0) return null;
        return (
          <section key={g.id}>
            <div className="group">{g.title}</div>
            {rows.map((c) => (
              <Row key={c.id} c={c} />
            ))}
          </section>
        );
      })}
    </main>
  );
}
