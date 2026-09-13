// Never add amounts from different assets or equate transaction count with revenue.
export function carryTrend(rows) {
  const value = (v) =>
    typeof v === "string" && /^\d{1,78}$/.test(v) ? BigInt(v) : null;
  if (rows.length < 2) return { state: "insufficient-history" };
  const [latest, prior] = rows;
  const q = value(latest.outcome?.carried?.quote6),
    t = value(latest.outcome?.carried?.token18);
  const pq = value(prior.outcome?.carried?.quote6),
    pt = value(prior.outcome?.carried?.token18);
  const seconds =
    (+new Date(latest.confirmed_at) - +new Date(prior.confirmed_at)) / 1000;
  if (
    [q, t, pq, pt].some((x) => x === null) ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    return { state: "unavailable" };
  return {
    state:
      q > pq || t > pt
        ? "growing"
        : q === pq && t === pt && (q > 0n || t > 0n)
          ? "unchanged"
          : "reduced",
    seconds,
    quoteDeltaRaw: String(q - pq),
    tokenDelta18: String(t - pt),
    remainingQuoteRaw: String(q),
    remainingToken18: String(t),
    note: "Change between the last two confirmed distributions. Positive carry can mean new fees exceed safe processing; it is not proof of a failed transaction.",
  };
}
export async function capacity(store, chainId, rowLimit = 2000) {
  const rows = (
    await store.pool.query(
      `WITH ranked AS (
 SELECT l.token,l.quote_asset,j.launch_id,j.route_key,a.outcome,a.confirmed_at,
 row_number() OVER(PARTITION BY j.launch_id ORDER BY a.confirmed_at DESC,a.id DESC) AS rank
 FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id JOIN fee_launches l ON l.id=j.launch_id
 WHERE l.chain_id=$1 AND j.action='splitter-distribute' AND a.state='confirmed' AND a.confirmed_at>now()-interval '24 hours')
 SELECT * FROM ranked WHERE rank<=2 ORDER BY launch_id,rank LIMIT $2`,
      [chainId, rowLimit === null ? null : rowLimit + 1],
    )
  ).rows;
  const grouped = new Map();
  for (const row of rowLimit === null ? rows : rows.slice(0, rowLimit)) {
    const group = grouped.get(row.launch_id) ?? [];
    group.push(row);
    grouped.set(row.launch_id, group);
  }
  const trends = [...grouped.values()].map((group) => ({
    token: group[0].token,
    quoteAsset: group[0].quote_asset,
    launchId: group[0].launch_id,
    route: group[0].route_key,
    ...carryTrend(group),
  }));
  trends.truncated = rowLimit !== null && rows.length > rowLimit;
  return trends;
}
