import test from "node:test";
import assert from "node:assert/strict";
import { boundedBody, BodyTooLarge } from "./boundedBody";
test("chunked input is bounded in bytes before parsing and cancelled on overflow", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(257));
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = new Request("https://example.test", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit);
  await assert.rejects(boundedBody(req, 256), BodyTooLarge);
  assert.equal(cancelled, true);
  assert.equal(
    await boundedBody(
      new Request("https://example.test", {
        method: "POST",
        body: '{"token":"ok"}',
      }),
      256,
    ),
    '{"token":"ok"}',
  );
});
