import { Store } from "./store.mjs";
const operation = process.argv[2];
if (!["migrate", "pause", "resume", "ack", "reevaluate"].includes(operation))
  throw new Error(
    "Usage: cli.mjs migrate|pause|resume|ack ALERT|reevaluate TOKEN",
  );
if (!process.env.FEE_DATABASE_URL) throw new Error("FEE_DATABASE_URL required");
const store = new Store(process.env.FEE_DATABASE_URL);
try {
  if (operation === "migrate") await store.migrate();
  else {
    const actor = process.env.FEE_OPERATOR_ID;
    if (!actor || !/^[a-zA-Z0-9_.@-]{1,80}$/.test(actor))
      throw new Error("Non-secret FEE_OPERATOR_ID required for audit");
    if (operation === "pause" || operation === "resume")
      await store.pause(actor, operation === "pause");
    else
      await store.tx(async (c) => {
        const subject = process.argv[3];
        if (!subject) throw new Error("Subject required");
        if (operation === "reevaluate") {
          if (!/^0x[0-9a-fA-F]{40}$/.test(subject))
            throw new Error("Token required");
          await c.query(
            "UPDATE fee_launches SET next_evaluation_at=now() WHERE lower(token)=$1",
            [subject.toLowerCase()],
          );
        } else
          await c.query(
            "UPDATE fee_alerts SET acknowledged_at=now() WHERE key=$1",
            [subject],
          );
        await c.query(
          "INSERT INTO fee_audit(actor,operation,subject,detail) VALUES($1,$2,$3,$4)",
          [actor, operation, subject, {}],
        );
      });
  }
  console.log(
    JSON.stringify({ event: "operator-command-complete", operation }),
  );
} finally {
  await store.close();
}
