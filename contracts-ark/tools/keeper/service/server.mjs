import { overview } from "./monitoring.mjs";
import http from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import { json } from "./store.mjs";
const hash = (s) => createHash("sha256").update(s).digest();
const addr = (s) => /^0x[0-9a-fA-F]{40}$/.test(s ?? "");
export function serve(store, c) {
  const secret = process.env.FEE_SERVICE_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("Private service secret >=32 characters required");
  if (process.env.FEE_CONTROL_SECRET === secret)
    throw new Error("Read and control secrets must be distinct");
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    const reply = (status, data) => {
      res.writeHead(status);
      res.end(json(data));
    };
    let u;
    try {
      u = new URL(req.url, "http://private");
    } catch {
      return reply(400, { error: "Invalid URL" });
    }
    const control = u.pathname === "/control";
    const expected = control ? process.env.FEE_CONTROL_SECRET : secret;
    if (
      !expected ||
      expected.length < 32 ||
      !timingSafeEqual(
        hash(req.headers.authorization ?? ""),
        hash(`Bearer ${expected}`),
      )
    )
      return reply(401, { error: "unauthorized" });
    try {
      if (req.method === "POST" && u.pathname === "/control") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 512) return reply(413, { error: "too large" });
        }
        const { operation, subject } = JSON.parse(body);
        if (["pause", "resume"].includes(operation))
          await store.pause("admin-session", operation === "pause");
        else if (["ack", "reevaluate"].includes(operation))
          await store.tx(async (db) => {
            if (typeof subject !== "string" || subject.length > 200)
              throw new Error("Invalid subject");
            if (operation === "reevaluate") {
              if (!addr(subject)) throw new Error("Invalid token");
              await db.query(
                "UPDATE fee_launches SET next_evaluation_at=now(),requested_at=now() WHERE chain_id=$1 AND lower(token)=$2",
                [c.chainId, subject.toLowerCase()],
              );
            } else
              await db.query(
                "UPDATE fee_alerts SET acknowledged_at=now() WHERE key=$1",
                [subject],
              );
            await db.query(
              "INSERT INTO fee_audit(actor,operation,subject,detail) VALUES('admin-session',$1,$2,'{}')",
              [operation, subject],
            );
          });
        else return reply(400, { error: "Unknown operation" });
        return reply(200, { operation, status: "recorded" });
      }
      if (req.method === "GET" && u.pathname === "/overview") {
        const search = u.searchParams.get("search") ?? "";
        if (search.length > 100)
          return reply(400, { error: "Search too long" });
        return reply(200, await overview(store, c.chainId, search));
      }
      if (req.method === "GET" && u.pathname === "/health") {
        const runs = (
          await store.pool.query(
            "SELECT id,build_id,state,started_at,ended_at FROM fee_runs ORDER BY started_at DESC LIMIT 5",
          )
        ).rows;
        const counts = (
          await store.pool.query(
            "SELECT state,count(*),min(eligible_since) AS oldest FROM fee_jobs GROUP BY state",
          )
        ).rows;
        const alerts = (
          await store.pool.query(
            "SELECT key,condition,subject,first_seen,last_seen,resolved_at,acknowledged_at,detail FROM fee_alerts ORDER BY last_seen DESC LIMIT 100",
          )
        ).rows;
        return reply(200, {
          runs,
          counts,
          alerts,
          paused: (await store.pool.query("SELECT paused FROM fee_controls"))
            .rows[0].paused,
        });
      }
      if (req.method === "GET" && u.pathname === "/token") {
        const token = u.searchParams.get("address");
        if (!addr(token)) return reply(400, { error: "address required" });
        const launches = (
          await store.pool.query(
            "SELECT id,token,splitter,revision,evaluated_at FROM fee_launches WHERE chain_id=$1 AND lower(token)=$2",
            [c.chainId, token.toLowerCase()],
          )
        ).rows;
        const ids = launches.map((l) => l.id);
        const jobs = (
          await store.pool.query(
            "SELECT id,action,state,due_at,eligible_since,reason,retry_count FROM fee_jobs WHERE launch_id=ANY($1) ORDER BY created_at DESC LIMIT 50",
            [ids],
          )
        ).rows;
        const lastProcessed =
          (
            await store.pool.query(
              "SELECT a.confirmed_at,a.tx_hash,j.action FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id WHERE j.launch_id=ANY($1) AND a.state='confirmed' AND a.outcome->>'progress'='true' ORDER BY a.confirmed_at DESC LIMIT 1",
              [ids],
            )
          ).rows[0] ?? null;
        return reply(200, { launches, jobs, lastProcessed });
      }
      if (req.method === "GET" && u.pathname === "/report") {
        const token = u.searchParams.get("token"),
          from = new Date(u.searchParams.get("from")),
          to = new Date(u.searchParams.get("to"));
        if (
          !u.searchParams.has("from") ||
          !u.searchParams.has("to") ||
          !addr(token) ||
          !Number.isFinite(+from) ||
          !Number.isFinite(+to) ||
          to < from ||
          to - from > 90 * 86400000
        )
          return reply(400, {
            error: "token and UTC range up to 90 days required",
          });
        const rows = (
          await store.pool.query(
            "SELECT e.* FROM fee_evaluations e JOIN fee_launches l ON e.launch_id=l.id WHERE l.chain_id=$1 AND lower(l.token)=$2 AND e.observed_at BETWEEN $3 AND $4 ORDER BY e.id LIMIT 10001",
            [c.chainId, token.toLowerCase(), from, to],
          )
        ).rows;
        if (rows.length > 10000)
          return reply(413, {
            error: "Narrow the time range; report exceeds 10000 records",
          });
        const attempts = (
          await store.pool.query(
            "SELECT a.id,a.signer,a.nonce,a.destination,a.calldata_hash,a.tx_hash,a.state,a.prepared_at,a.broadcast_at,a.confirmed_at,a.receipt,a.outcome,a.replacement_of FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id JOIN fee_launches l ON l.id=j.launch_id WHERE l.chain_id=$1 AND lower(l.token)=$2 AND a.prepared_at BETWEEN $3 AND $4 ORDER BY a.prepared_at LIMIT 10001",
            [c.chainId, token.toLowerCase(), from, to],
          )
        ).rows;
        if (attempts.length > 10000)
          return reply(413, { error: "Narrow the time range" });
        const ids = [...new Set(rows.map((e) => e.run_id))];
        const runs = (
          await store.pool.query(
            "SELECT * FROM fee_runs WHERE id=ANY($1::uuid[]) ORDER BY started_at",
            [ids],
          )
        ).rows;
        return reply(200, {
          schemaVersion: 1,
          token,
          from,
          to,
          runs,
          evaluations: rows,
          attempts,
        });
      }
      if (req.method === "POST" && u.pathname === "/request") {
        // Token-only hints; no addresses/calldata from callers enter an execution job.
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 256) return reply(413, { error: "too large" });
        }
        const token = JSON.parse(body).token;
        if (!addr(token)) return reply(400, { error: "token required" });
        const result = await store.tx(async (db) => {
          await db.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            ["request:" + token.toLowerCase()],
          );
          const last = (
            await db.query(
              "SELECT at FROM fee_audit WHERE operation='request-processing' AND subject=$1 ORDER BY at DESC LIMIT 1",
              [token.toLowerCase()],
            )
          ).rows[0];
          if (last && Date.now() - new Date(last.at).getTime() < 60000)
            return "deduplicated";
          const r = await db.query(
            "UPDATE fee_launches SET next_evaluation_at=LEAST(next_evaluation_at,now()),requested_at=now() WHERE chain_id=$1 AND lower(token)=$2 RETURNING id",
            [c.chainId, token.toLowerCase()],
          );
          if (!r.rowCount) return "unknown";
          await db.query(
            "INSERT INTO fee_audit(actor,operation,subject,detail) VALUES('public-request','request-processing',$1,'{}')",
            [token.toLowerCase()],
          );
          return "queued-for-evaluation";
        });
        return reply(result === "unknown" ? 404 : 202, { status: result });
      }
      return reply(404, { error: "not found" });
    } catch {
      return reply(503, { error: "Fee processing data unavailable" });
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.listen(c.port ?? 3510, c.bindHost ?? "127.0.0.1");
  return server;
}
