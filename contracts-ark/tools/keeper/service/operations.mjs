import { capacity } from "./capacity.mjs";
/** Durable, deduplicated conditions. Notification delivery is tracked separately
 * from detection so a failed delivery never erases the alert. */
export async function refreshAlerts(store) {
  return store.tx(async (c) => {
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtext('fee-alert-refresh'))",
    );
    const conditions = (
      await c.query(`
 SELECT 'waiting:'||id AS key,'eligible-wait' AS condition,id::text AS subject,
 jsonb_build_object('severity',CASE WHEN eligible_since<now()-interval '30 minutes' THEN 'critical' ELSE 'warning' END,'since',eligible_since) AS detail
 FROM fee_jobs WHERE (state='ready' OR (state='deferred' AND reason='evaluation-unavailable')) AND due_at<=now() AND eligible_since<now()-interval '10 minutes'
 UNION ALL
 SELECT 'pending:'||id,'pending-transaction',job_id::text,jsonb_build_object('state',state,'hash',tx_hash,'since',prepared_at)
 FROM fee_attempts WHERE state IN ('prepared','broadcast','unknown') AND prepared_at<now()-interval '5 minutes'
 UNION ALL
 SELECT 'evaluation:'||id,'evaluation-stale',id,jsonb_build_object('lastSuccessfulRead',evaluated_at)
 FROM fee_launches WHERE evaluated_at IS NULL OR evaluated_at<now()-interval '5 minutes'
 UNION ALL
 SELECT 'worker:'||id,'worker-health',id::text,jsonb_build_object('role',role,'state',state,'heartbeat',heartbeat_at,'severity','critical')
 FROM fee_workers WHERE heartbeat_at<now()-interval '120 seconds' OR state IN ('failed','rpc-unavailable','low-funding','incomplete')
 UNION ALL
 SELECT 'refusal:'||id,'processing-refusal',launch_id,jsonb_build_object('reason',reason,'route',route_key,'retryCount',retry_count)
 FROM fee_jobs WHERE state='deferred' AND retry_count>=3

 `)
    ).rows;
    const chains = (await c.query("SELECT DISTINCT chain_id FROM fee_launches"))
      .rows;
    for (const row of chains)
      for (const trend of await capacity({ pool: c }, row.chain_id, null))
        if (trend.state === "growing")
          conditions.push({
            key: "capacity:" + trend.launchId,
            condition: "growing-carry",
            subject: trend.launchId,
            detail: { ...trend, severity: "warning" },
          });
    for (const a of conditions)
      await c.query(
        `INSERT INTO fee_alerts(key,condition,subject,detail) VALUES($1,$2,$3,$4)
 ON CONFLICT(key) DO UPDATE SET last_seen=now(),resolved_at=null,detail=EXCLUDED.detail,
 revision=CASE WHEN fee_alerts.resolved_at IS NOT NULL OR (fee_alerts.detail->>'severity' IS DISTINCT FROM EXCLUDED.detail->>'severity' OR fee_alerts.detail->>'state' IS DISTINCT FROM EXCLUDED.detail->>'state') THEN fee_alerts.revision+1 ELSE fee_alerts.revision END,
 notified_at=CASE WHEN fee_alerts.resolved_at IS NOT NULL OR (fee_alerts.detail->>'severity' IS DISTINCT FROM EXCLUDED.detail->>'severity' OR fee_alerts.detail->>'state' IS DISTINCT FROM EXCLUDED.detail->>'state') THEN NULL ELSE fee_alerts.notified_at END,
 acknowledged_at=CASE WHEN fee_alerts.resolved_at IS NOT NULL THEN NULL ELSE fee_alerts.acknowledged_at END,
 first_seen=CASE WHEN fee_alerts.resolved_at IS NOT NULL THEN now() ELSE fee_alerts.first_seen END`,
        [a.key, a.condition, a.subject, a.detail],
      );
    await c.query(
      "UPDATE fee_alerts SET resolved_at=now(),revision=revision+1 WHERE resolved_at IS NULL AND condition IN ('eligible-wait','pending-transaction','evaluation-stale','worker-health','processing-refusal','growing-carry') AND NOT(key=ANY($1::text[]))",
      [conditions.map((a) => a.key)],
    );
    return conditions;
  });
}
export async function notifyAlerts(store, deliver) {
  const rows = (
    await store.pool.query(
      "SELECT * FROM fee_alerts WHERE notified_at IS NULL OR (resolved_at IS NOT NULL AND resolved_at>notified_at) ORDER BY first_seen LIMIT 100",
    )
  ).rows;
  for (const a of rows) {
    await deliver({
      key: a.key,
      condition: a.condition,
      subject: a.subject,
      detail: a.detail,
      recovered: a.resolved_at !== null,
    });
    await store.pool.query(
      "UPDATE fee_alerts SET notified_at=now() WHERE key=$1 AND revision=$2",
      [a.key, a.revision],
    );
  }
}
