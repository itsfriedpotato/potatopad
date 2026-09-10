import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {SESSION_PROMISE, SESSION_WAITING, willPrompt} from "./useSession";

/*//////////////////////////////////////////////////////////////////////////
    WHETHER A WALLET DIALOG IS ABOUT TO OPEN

    One boolean, and it was wrong in two components in two different ways
    before it was named once. It decides two things a user sees: whether they
    are warned that a signature is coming, and whether a button says "Check
    your wallet..." or "Saving...".

    🔴 THE REPORT THIS TRACES BACK TO. A user met the Connect X prompt as "it
    opens a trx? thats confusing. we shouldn't sign a trx for these." Nothing
    was wrong with the request. The page described it wrongly: it announced no
    signature, then opened one, and labelled the wait as though the work had
    already started.

    No hook, no browser, no wallet. Just the comparison.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x0bffa97f774824e9da843699aedd2835cb1b8022";

describe("a prompt is predicted only when one is coming", () => {
  it("says yes when there is no session", () => {
    assert.equal(willPrompt(null, ALICE), true);
  });

  it("says no when the session is this account's", () => {
    // Somebody who signed last week must not be told to check a wallet that
    // stays shut, and must not be warned about a signature that never opens.
    assert.equal(willPrompt(ALICE, ALICE), false);
  });

  it("🔴 says yes after a wallet switch, which `!sessionFor` got wrong", () => {
    // THE BUG. A session belonging to another address is no session at all for
    // this one. `!sessionFor` is falsy here, so the old test concluded no
    // prompt was coming at exactly the moment one was: the user changed
    // account in their extension, pressed Save, and was handed an unannounced
    // signature request under a button reading "Saving...".
    assert.equal(willPrompt(BOB, ALICE), true);
  });

  it("says no when there is no wallet, because nothing will open", () => {
    // `ensureSession` throws "Connect a wallet first." rather than prompting,
    // so promising a signature would describe something that cannot happen.
    assert.equal(willPrompt(null, null), false);
    assert.equal(willPrompt(ALICE, null), false);
    assert.equal(willPrompt(null, ""), false);
  });
});

describe("casing is not identity", () => {
  it("matches a checksummed account against a lowercase session", () => {
    // The session route answers lowercase and a wallet hands back EIP-55. If
    // these compared raw, every user with a session would be warned about a
    // prompt that was not coming, on every render.
    const checksummed = ALICE.toUpperCase().replace("0X", "0x");
    assert.equal(willPrompt(ALICE, checksummed), false);
    assert.equal(willPrompt(checksummed, ALICE), false);
  });

  it("still refuses a genuinely different address in any casing", () => {
    assert.equal(willPrompt(BOB.toUpperCase().replace("0X", "0x"), ALICE), true);
  });
});

describe("an unread session errs toward warning", () => {
  it("predicts a prompt while the first read is in flight", () => {
    // `sessionFor` is null both for "not read yet" and "no session", and the
    // two are not distinguished. Erring this way is deliberate: a warning that
    // appears and resolves is a flicker, a missing one is the surprise being
    // fixed. The two mistakes are not equal, so the cheap one is chosen.
    assert.equal(willPrompt(null, ALICE), true);
  });
});

describe("one promise, spelled once", () => {
  it("🔴 is a constant rather than two matching literals", () => {
    // The edit panel said "Signs in once. Free, no transaction." and the
    // Connect X button said "One signature. Free, not a transaction." Same
    // signature, same session, two spellings, which read as two prompts. They
    // were held in step by a comment asking the next reader to be careful.
    assert.equal(typeof SESSION_PROMISE, "string");
    assert.ok(SESSION_PROMISE.length > 0);
  });

  it("says the thing the report was actually about", () => {
    // "it opens a trx?" is answered by the word transaction and nothing else.
    assert.match(SESSION_PROMISE, /transaction/i);
    assert.match(SESSION_PROMISE, /free/i);
  });

  it("keeps the waiting label apart from the working one", () => {
    // If these were one string the label would name the wrong leg again, which
    // is the whole defect.
    assert.notEqual(SESSION_WAITING, SESSION_PROMISE);
    assert.match(SESSION_WAITING, /wallet/i);
  });

  it("stays compact and unpunctuated by dashes", () => {
    for (const line of [SESSION_PROMISE, SESSION_WAITING]) {
      assert.ok(line.length <= 60, `${line.length} chars: ${line}`);
      assert.ok(!/—|–|--/.test(line), "no em dashes or double hyphens");
    }
  });
});
