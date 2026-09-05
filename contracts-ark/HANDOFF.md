# Handoff: what to give the dev wiring the site

Everything needed is **five files plus an RPC key**. No repo clone, no build step,
no npm install, no dependencies outside Node's standard library.

---

## 1. Copy these five files

Keep them in one directory. They import each other by relative path, so the
layout matters:

```
<your-project>/
  tools/
    checkup.mjs        117 KB   the report (the only entry point you call)
    cluster.mjs         99 KB   funder grouping engine
    supply-buy.mjs      79 KB   chain reads, pool discovery, formatting
    arc-tokens.mjs      83 KB   price maths and Multicall3 encoding
  public/
    arc-tokens.json    929 KB   the Arc token index
```

`checkup.mjs` is the only file you invoke. The other three are its imports.

**`arc-tokens.json` is required**, not optional. It supplies each token's pool,
decimals, creation block and the impostor check's symbol/name corpus. Without it
the report falls back to scanning from block 0, which is far slower and loses the
impostor warning entirely. `cluster.mjs` looks for it at, in order:

```
../../ark-web/public/arc-tokens.json     (repo layout)
<cwd>/ark-web/public/arc-tokens.json
<cwd>/public/arc-tokens.json             ← use this one
```

So run the tool with your project root as the working directory and put the
index at `public/arc-tokens.json`.

**Refresh the index** by re-running `contracts-ark/tools/arc-tokens.mjs` on a
schedule (it takes ~40–90 min for the full chain) and copying the output across.
It is a snapshot: `generatedAtBlock` inside it says as of when.

---

## 2. Add the RPC key

Create `.env` next to `tools/`:

```
ARC_RPC_URL=https://<your Arc mainnet endpoint>
```

**Get a private endpoint.** One report is ~2,600 RPC calls. The public Arc
endpoints will rate-limit you off the chain at any real traffic. The tool falls
back to them automatically, but only as a safety net.

The tool never prints this value; errors name the host only. Preserve that.

---

## 3. Run it

```bash
node tools/checkup.mjs <token-address> --json
```

stdout is the JSON document; stderr is progress. Exit `0` on success, non-zero
with a named error otherwise. Never scrape the text report — its layout is tuned
for human reading and will change.

Expect **110–180 seconds and ~2,600 calls** per token. That number decides the
architecture: run it in a worker, store the JSON, serve the stored document. Do
not call it from a request handler.

---

## 4. Then read these two documents, in order

| file | what it is |
|---|---|
| **`CHECKUP-INTEGRATION.md`** | how to wire it: architecture, the caching that makes it affordable, the JSON contract, eight UI rules, Arc-specific traps, a pre-launch test list |
| **`CHECKUP.md`** | what it measures and why: the signals that failed against a control, and why there is deliberately no score |

If the dev reads only one section, make it **§5 of `CHECKUP-INTEGRATION.md`,
"UI rules that must not be broken"**. Each rule exists because breaking it makes
the site state something the data does not support. The two that matter most:

- The **impostor warning goes above the fold**. Arc has tokens cloning names and
  symbols exactly; the likeliest way this product hurts someone is rendering a
  correct report about the wrong address.
- **Never render a cluster's `for` list without its `against`.** Both ship in
  every cluster object. Showing one alone turns a disclosure into an accusation,
  and on most groups the `against` side is the stronger one.

---

## 5. Three things to say out loud when you hand it over

**There is no score, and that is a finding, not an omission.** Five of six
standard "rug check" signals were measured against a healthy control token and
all five scored *higher* on the healthy one. Adding a grade or a traffic light
would be adding the part that was measured and found to point backwards.

**A clean report means "nothing found by these methods", never "safe".** Some
checks have never fired on any token tested. The token that prompted this whole
tool passes every contract-level check — renounced owner, no mint, no blacklist,
no mutable tax — and still took people's money, because the danger was in the
distribution rather than the code.

**Two token shapes are untested**: a genuinely zero-trade token, and one whose
on-chain symbol is truly empty. Treat those as unknown, not as working.

---

## 6. What must never reach the web host

`contracts-ark/.wallet-fleet.json` holds **real private keys**. Nothing in a
deployment should read that directory.

The five files above are the entire runtime. Copy those, not the repo. Better
still, have a worker outside the web host produce the JSON and let the site read
only your store.
