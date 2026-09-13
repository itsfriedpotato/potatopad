// Destructive maintenance is a separate operator command, never startup work.
// Keep transaction/audit summaries indefinitely until an archival owner approves
// their export/deletion; 12 months is a minimum, not a deletion deadline.
export async function pruneEvaluations(
  store,
  { days = 90, apply = false } = {},
) {
  if (!Number.isInteger(days) || days < 90 || days > 3650)
    throw new Error("Retention must be at least 90 days");
  return store.tx(async (c) => {
    const eligible = `observed_at<now()-$1*interval '1 day' AND NOT EXISTS(SELECT 1 FROM fee_jobs j WHERE j.launch_id=fee_evaluations.launch_id AND j.state IN ('ready','leased','prepared','broadcast','deferred'))`;
    const count = (
      await c.query(
        `SELECT count(*) AS count FROM fee_evaluations WHERE ${eligible}`,
        [days],
      )
    ).rows[0].count;
    if (apply) {
      if (process.env.FEE_RETENTION_APPROVED !== "1")
        throw new Error("Explicit retention approval required");
      await c.query(`DELETE FROM fee_evaluations WHERE ${eligible}`, [days]);
      await c.query(
        "INSERT INTO fee_audit(actor,operation,subject,detail) VALUES('retention-command','prune-evaluations','database',$1)",
        [{ days, count }],
      );
    }
    return {
      days,
      eligible: count,
      applied: apply,
      transactionSummaries: "retained",
      unresolvedWork: "retained",
    };
  });
}
