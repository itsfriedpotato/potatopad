import test from "node:test";
import assert from "node:assert/strict";
import { reportQuery, controlMessage } from "./feeProcessing";
test("report export fixes its fields and requires a bounded UTC range", () => {
  const good = {
    token: "0x" + "1".repeat(40),
    from: "2026-09-01T00:00:00Z",
    to: "2026-09-02T00:00:00Z",
  };
  assert.ok(reportQuery(new URLSearchParams(good)));
  assert.equal(
    reportQuery(new URLSearchParams({ ...good, to: "2026-08-02T00:00:00Z" })),
    null,
  );
  assert.equal(
    reportQuery(new URLSearchParams({ ...good, to: "2027-08-02T00:00:00Z" })),
    null,
  );
  assert.equal(
    reportQuery(new URLSearchParams({ ...good, from: "2026-09-01" })),
    null,
  );
  assert.equal(
    reportQuery(
      new URLSearchParams({ ...good, path: "https://attacker" }),
    )!.has("path"),
    false,
  );
});

import { publicOrigin } from "./requestOrigin";
test("configured public origin resolves proxy host differences without trusting forwarded headers", () => {
  const old = process.env.ADMIN_PUBLIC_ORIGIN;
  try {
    process.env.ADMIN_PUBLIC_ORIGIN = "https://admin.example.test";
    const req = new Request("http://localhost:3000/api/fee-processing", {
      headers: { "x-forwarded-host": "attacker.test" },
    });
    assert.equal(publicOrigin(req), "https://admin.example.test");
    process.env.ADMIN_PUBLIC_ORIGIN = "https://admin.example.test/path";
    assert.equal(publicOrigin(req), null);
  } finally {
    if (old === undefined) delete process.env.ADMIN_PUBLIC_ORIGIN;
    else process.env.ADMIN_PUBLIC_ORIGIN = old;
  }
});

test("unconfirmed controls do not imply failure or invite a blind resend", () => {
  assert.match(controlMessage("unconfirmed")!, /may have reached/);
  assert.equal(controlMessage("arbitrary request text"), null);
  assert.match(controlMessage("recorded")!, /refreshed state/);
});
