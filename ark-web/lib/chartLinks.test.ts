import {describe, it} from "node:test";
import assert from "node:assert/strict";
import {dexviewUrl} from "./chartLinks";

describe("dexviewUrl", () => {
  it("builds DexView's Arc URL with the checksummed address", () => {
    assert.equal(
      dexviewUrl("0xece5ca8bf9220718e5727754026757512212cb3c"),
      "https://www.dexview.com/arc/0xeCe5cA8bf9220718E5727754026757512212cb3c",
    );
  });

  it("refuses something that is not an address rather than linking to it", () => {
    assert.throws(() => dexviewUrl("0x1234"));
    assert.throws(() => dexviewUrl("javascript:alert(1)"));
  });
});
