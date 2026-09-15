import test from "node:test";
import assert from "node:assert/strict";
import { carryTrend, capacity } from "./capacity.mjs";
import { effectivePolicy } from "./config.mjs";
test("carry trend keeps assets separate, detects growth and refuses missing observations", () => {
  const row = (q, t, at) => ({
    confirmed_at: at,
    outcome: { carried: { quote6: q, token18: t } },
  });
  const a = row("90", "8", "2026-09-13T00:01:00Z"),
    b = row("100", "7", "2026-09-13T00:00:00Z");
  assert.equal(
    carryTrend([a, b]).state,
    "growing",
    "token carry grew even though quote carry fell",
  );
  assert.equal(carryTrend([a, b]).quoteDeltaRaw, "-10");
  assert.equal(carryTrend([{}, b]).state, "unavailable");
  assert.equal(carryTrend([a]).state, "insufficient-history");
});
test("effective settings record inherited keeper pricing and explicit overrides", () => {
  const p = effectivePolicy({});
  assert.equal(p.maxIdleSeconds, 21600);
  assert.equal(p.price.maxSpreadBps, 500);
  assert.equal(
    effectivePolicy({ quoteMaxSpreadBps: 250 }).price.maxSpreadBps,
    250,
  );
  assert.throws(() => effectivePolicy({ gasBudgetMultiple: 0 }), /Positive/);
});

test("dashboard capacity flags truncation while alert scans include all histories", async () => {
  const rows = Array.from({length:5},(_,i)=>({launch_id:String(i),token:String(i),confirmed_at:new Date(),outcome:{}}));
  const store={pool:{query:async (_sql,params)=>({rows:params[1]===null?rows:rows.slice(0,params[1])})}};
  const shown=await capacity(store,5042,2);
  assert.equal(shown.length,2);
  assert.equal(shown.truncated,true);
  const alerts=await capacity(store,5042,null);
  assert.equal(alerts.length,5);
  assert.equal(alerts.truncated,false);
});
