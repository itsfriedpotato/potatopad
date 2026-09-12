/// Tests for the gate.
///
/// 🔴 THE ONE THAT MATTERS IS "FAILS CLOSED". Everything else here is ordinary
/// correctness; that one is the difference between a private tool and a public
/// listing of the operator's wallet balances. It is asserted first and from both
/// directions: no password configured must refuse a correct-looking request, and
/// must refuse a forged cookie signed with the empty derived key.
import assert from "node:assert/strict";
import {afterEach, describe, it} from "node:test";

import {COOKIE, cookieHeader, gate, issueCookie, passwordMatches, sessionOk} from "./auth";

const PASSWORD = "correct horse battery staple";

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const reqWith = (headers: Record<string, string>) => new Request("https://admin.local/", {headers});

afterEach(() => {
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_API_KEY;
});

describe("the gate fails closed", () => {
  it("refuses every request when no password is configured", () => {
    withEnv({ADMIN_PASSWORD: undefined, ADMIN_API_KEY: undefined}, () => {
      const g = gate(reqWith({}));
      assert.equal(g.ok, false);
      assert.equal(g.ok === false && g.status, 503);
      assert.match(g.ok === false ? g.why : "", /ADMIN_PASSWORD is not set/);
    });
  });

  it("refuses a cookie minted while a password WAS set, once it is unset", () => {
    // The signing key is derived from the password, so removing the password
    // must invalidate sessions rather than leaving them signed with "derived:".
    let cookie = "";
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      cookie = issueCookie();
      assert.equal(sessionOk(cookie), true, "sanity: valid while configured");
    });
    withEnv({ADMIN_PASSWORD: undefined}, () => {
      assert.equal(sessionOk(cookie), false, "a session must not outlive the password it was issued under");
    });
  });

  it("refuses a password when none is configured, rather than matching empty", () => {
    withEnv({ADMIN_PASSWORD: undefined}, () => {
      assert.equal(passwordMatches(""), false);
      assert.equal(passwordMatches("anything"), false);
    });
  });
});

describe("passwords", () => {
  it("accepts the configured one and rejects near misses", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      assert.equal(passwordMatches(PASSWORD), true);
      assert.equal(passwordMatches(PASSWORD + " "), false);
      assert.equal(passwordMatches(PASSWORD.slice(0, -1)), false);
      assert.equal(passwordMatches(PASSWORD.toUpperCase()), false);
    });
  });

  it("rejects non-strings without throwing", () => {
    // The submitted value comes from form data, so it can be a File, null, or
    // absent. A throw here would be a 500 on the login page.
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      for (const v of [undefined, null, 0, {}, [], true]) {
        assert.equal(passwordMatches(v), false, `rejected ${JSON.stringify(v) ?? "undefined"}`);
      }
    });
  });
});

describe("sessions", () => {
  it("round-trips a freshly issued cookie", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      assert.equal(sessionOk(issueCookie()), true);
    });
  });

  it("refuses a tampered expiry", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      const c = issueCookie();
      const [exp, nonce, mac] = c.split(".");
      const far = String(Number(exp) + 10_000_000);
      assert.equal(sessionOk(`${far}.${nonce}.${mac}`), false, "the HMAC covers the expiry");
    });
  });

  it("refuses a cookie signed with a different password", () => {
    let foreign = "";
    withEnv({ADMIN_PASSWORD: "some other password"}, () => {
      foreign = issueCookie();
    });
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      assert.equal(sessionOk(foreign), false);
    });
  });

  it("refuses junk without throwing", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      for (const v of [undefined, "", ".", "a.b", "no-dots-at-all", "1.2.3.4"]) {
        assert.equal(sessionOk(v), false, `rejected ${JSON.stringify(v)}`);
      }
    });
  });

  it("lets a valid cookie through the gate", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD}, () => {
      const c = issueCookie();
      assert.equal(gate(reqWith({cookie: `${COOKIE}=${c}`})).ok, true);
      // Other cookies on the same jar must not confuse the parse.
      assert.equal(gate(reqWith({cookie: `foo=bar; ${COOKIE}=${c}; baz=qux`})).ok, true);
    });
  });
});

describe("the API key", () => {
  it("is a separate credential from the password", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD, ADMIN_API_KEY: "key-for-cron"}, () => {
      assert.equal(gate(reqWith({"x-admin-key": "key-for-cron"})).ok, true);
      // The PASSWORD must not work as an API key: they are revoked separately,
      // and a cron job holding the password is a cron job that cannot be cut off
      // without locking the operator out of the UI.
      assert.equal(gate(reqWith({"x-admin-key": PASSWORD})).ok, false);
    });
  });

  it("is refused when the deployment has not configured one", () => {
    withEnv({ADMIN_PASSWORD: PASSWORD, ADMIN_API_KEY: undefined}, () => {
      assert.equal(gate(reqWith({"x-admin-key": ""})).ok, false);
      assert.equal(gate(reqWith({"x-admin-key": "anything"})).ok, false);
    });
  });
});

describe("the cookie header", () => {
  it("is HttpOnly and SameSite in every environment, and Secure in production", () => {
    const prev = process.env.NODE_ENV;
    try {
      const h = cookieHeader("v");
      assert.match(h, /HttpOnly/);
      assert.match(h, /SameSite=Lax/);
      // NODE_ENV is readonly in the Next types but writable at runtime; the cast
      // is to test the production branch without a second build.
      (process.env as Record<string, string>).NODE_ENV = "production";
      assert.match(cookieHeader("v"), /Secure/);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prev;
    }
  });
});
