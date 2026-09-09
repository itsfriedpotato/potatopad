# Hook salt mining for `ArgusV4HookedPortal`

**Chain:** Arc mainnet, 5042. **Fork pin for every measurement below:** 19,370,000.
**Branch:** `feat/hook-salt-miner`, cut from `build/v4-hooked-deploy-script` at `de0bb2e`.
**Nothing under `src/` was changed.** This is a tool, a cross-check test, and this specification.

---

## 0. What this is, in one paragraph

`ArgusV4HookedPortal.launch()` takes a fourth argument, `hookSalt`, and **nothing launches
without a mined one.** The hook's address *is* its permission set in Uniswap v4, so the address
must be searched for off chain until it lands on an exact 14-bit target. Until this branch there
was no off-chain miner anywhere in this repository — the only implementation was `_mineHook`, a
Solidity helper inside a fork test. A web front end has to do this in JavaScript, and if its
derivation differs from the Portal's **by one byte, every launch it attempts reverts with an error
that cannot say why.** This document is what a web developer implements from. §5 is the part to
read first if you are that developer.

**Everything here was measured, not estimated.** Every number in §6 came from a run on this
machine; every claim about the contract came from a fork; the tool has been deliberately broken
three ways to show the cross-check going red (§7).

---

## 1. The derivation, exactly

Read off `src/ArgusV4HookedPortal.sol` and `src/ArgusV4TaxHook.sol` at `de0bb2e`, not off any
brief. Line numbers are that commit's.

```
tokenSalt      chosen by the caller (also the TOKEN's salt - the same value)
hookSalt       what you are mining

splitterSalt = keccak256(abi.encode(creator, tokenSalt, "ARGUS_V4_HOOKED_SPLITTER"))   :1146
splitter     = Clones.predictDeterministicAddress(splitterImpl, splitterSalt, portal)  :1010
                 -- an EIP-1167 minimal proxy, CREATE2'd by the Portal

initCode     = type(ArgusV4TaxHook).creationCode                                       :1098
               ++ abi.encode(poolManager, portal, splitter, quoteAsset,
                             POOL_FEE /*10000*/, TICK_SPACING /*200*/, taxBps)
initCodeHash = keccak256(initCode)                                                     : 998

create2Salt  = keccak256(abi.encode(creator, hookSalt))                                :1112
hook         = address(uint160(uint256(
                 keccak256(abi.encodePacked(bytes1(0xff), portal,
                                            create2Salt, initCodeHash)))))             :1120

accepted   <=>  (uint160(hook) & ALL_MASK) == REQUIRED                                 : 795
```

and from `src/ArgusV4TaxHook.sol:72`:

```
ALL_MASK = uint160((1 << 14) - 1)                                      = 0x3FFF
REQUIRED = BEFORE_INITIALIZE | AFTER_SWAP | AFTER_SWAP_RETURNS_DELTA
         = (1 << 13) | (1 << 6) | (1 << 2)                             = 0x2044
```

### 1.1 The target was derived from the code, and the code agrees with the brief

The brief that commissioned this work said `0x2044` and asked for the number to be taken from the
contract instead, with any disagreement reported as a finding. **There is no disagreement.** The
library computes `REQUIRED` from three named bit positions rather than writing a literal, and the
handshake pass prints what the *deployed* library evaluates to:

```
HSM:allMask=16383     = 0x3FFF
HSM:required=8260     = 0x2044
```

`prove-hook-salt-miner.mjs` step 1b asserts those two numbers against the constants the JavaScript
carries, so the tool cannot drift from the contract without the prover going red. That check is the
reason the constants are worth hardcoding in JavaScript at all.

### 1.2 🔴 The miner does **not** rebuild the init code, and that is deliberate

Only the last two lines of §1 are computed in JavaScript. `initCodeHash` is **asked for**, by
calling `hookInitCodeHash(predictSplitter(creator, tokenSalt), taxBps)` on the Portal. The Portal's
own natspec at `:985` gives the reason: a miner that reconstructed the hook's constructor arguments
would be mining against *its own copy* of them, and would produce a salt the Portal rejects for a
reason no error message could explain. Every constructor argument except the splitter is Portal
state a front end would otherwise have to mirror and keep in sync forever.

### 1.3 🔴 Why the salt wraps `msg.sender`, and what a front end must never do

`_hookCreate2Salt` mixes the **caller** into the salt the Portal actually uses. From the Portal's
H-1:

> A raw caller salt is visible in the mempool, and CREATE2 to an occupied address fails: an
> observer could deploy the identical hook at the identical address first and every retry would
> fail identically. Mixing in the creator moves the attacker's hook somewhere else.

So a salt lifted out of the mempool is worthless against anyone but the wallet that mined it.
**A front end that "helpfully" exposed a raw, unwrapped salt — or accepted one from a URL, or shared
one between wallets — would reintroduce exactly that grief.** It is not a convenience wrapper. §7's
second deliberate break is a miner that omits it.

### 1.4 🔴 The caller enters the derivation **twice**, and this was got wrong once already

The obvious route is the CREATE2 salt. The second is quieter and just as binding:
`_splitterSalt(creator, tokenSalt)` puts the caller into the **splitter's** clone address, and the
splitter is a hook constructor argument, so the caller is inside `initCodeHash` as well.

This is recorded because the first draft of the handshake pass in this very branch reused the
creator's `initCodeHash` for the wrong-caller control, on the written reasoning that "the caller does
not enter the init code at all". **The measurement refused it**: `test_F`'s non-vacuity assertion —
the one that requires a control salt to be a *good* salt for the inputs it was mined for — failed,
because the salt was not valid for the stranger either. The reasoning was corrected by the
instrument, not by review. A front end that models the caller as affecting only the CREATE2 salt
will cache the wrong thing.

---

## 2. What was built

Everything lives under `contracts-ark/`.

| File | What it is |
|---|---|
| `tools/hook-salt-miner/keccak256.mjs` | Keccak-256 in `Int32Array` lane halves. No dependencies, no `node:` imports. |
| `tools/hook-salt-miner/hook-salt-miner.mjs` | The derivation, the mining loop, and `diagnose()`. No dependencies, no `node:` imports. |
| `tools/hook-salt-miner/hook-salt-worker.mjs` | Web Worker entry point. Browser only. |
| `tools/hook-salt-miner/portal-reads.mjs` | The four Portal views over plain `eth_call`, on `fetch`. |
| `tools/hook-salt-miner/mine.mjs` | Node CLI. Mines and confirms against the Portal. |
| `tools/hook-salt-miner/selftest.mjs` | Proves the primitives (§3). |
| `tools/hook-salt-miner/prove-hook-salt-miner.mjs` | The cross-check driver and the deliberate breaks (§4, §7). |
| `tools/hook-salt-miner/prove-portal-reads.mjs` | Proves the RPC encode/decode/transport (§8). |
| `tools/hook-salt-miner/measure-hook-salt-miner.mjs` | The distribution (§6). |
| `test/fork/HookSaltMinerCrossCheck.t.sol` | The fork suite. **New file** — nothing existing was edited. |
| `test/fixtures/hook-salt-miner.json` | Generated: the JavaScript's answers, read by the suite. |

### 2.1 Dependencies: there are none, and here is the one that would be needed

**The miner needs a Keccak-256 and nothing else.** This repository's tools use only `node:`
builtins and carry no `package.json`, so a 197-line Keccak-256 is bundled rather than depended on.

🔴 **Node's `crypto.createHash("sha3-256")` is NOT this function.** SHA3-256 is FIPS-202 and pads
with `0x06`; Keccak-256 is the original submission and pads with `0x01`. Same permutation,
different digest, and the difference is silent — you get a plausible 32-byte hash that is simply
the wrong one, a salt the Portal refuses, and no way to tell from the error. `selftest.mjs` §3 runs
both and asserts they differ, with the wrong answer pinned so the control cannot pass vacuously.

If your app already ships a hash, **use yours instead** — pass it as `opts.keccak256`. All of these
are the correct function:

```js
import {keccak256} from "viem";                    // bytes in, hex out — wrap to return bytes
import {keccak_256} from "@noble/hashes/sha3";     // exactly the right signature
import {ethers} from "ethers";                     // ethers.keccak256
```

It must take a `Uint8Array` and return a 32-byte `Uint8Array`.

### 2.2 Why a third Keccak-256 in this repository

`tools/remediate-v4-token/mini-keccak.mjs` already has a correct one, in BigInt. It is not usable
for mining, and the reason is measured rather than assumed (§6.1): **21k hashes/s against 333k**, a
15.8× gap. A mean mine is 33k hashes, so the BigInt version costs **1.55 s** where this one costs
**98 ms** — and the tail is unbounded, so the worst mine in the 500-sample run would have taken
about **13 s** on it.

The bundled one is not trusted on that basis. `selftest.mjs` runs **both implementations over the
same pseudo-random input at every length from 0 to 300 bytes and asserts they agree byte for byte**
(301 cases, all passing). Two implementations that share no code and no author's assumptions about
lane packing agreeing is worth more than either one's vectors.

---

## 3. The primitives are proven before anything uses them

`node tools/hook-salt-miner/selftest.mjs` — **PASSED**, all 12 checks.

| Check | Result |
|---|---|
| `keccak256("")`, `("abc")`, `Transfer(address,address,uint256)` | match `cast keccak` |
| `keccak256(200 × 0x41)` — **two blocks**, the only case that runs the absorb loop twice | matches `cast keccak` |
| `keccak256(136 × 0x41)` — **exactly one rate**, pad in a block of its own | matches |
| `keccak256(135 × 0x41)` — pad byte and stop byte **collide in one byte** | matches |
| 301 lengths 0–300 against `mini-keccak.mjs` | 0 disagreements |
| **positive control:** `sha3-256("abc")` differs, and the wrong value is pinned | passes |
| `abi.encode(address,bytes32)` | matches `cast abi-encode` |
| `create2Address` | matches `cast create2` |
| the mining loop's packed-low-16 fast path vs the parsed address suffix, 4096 digests | 0 disagreements |

The four function selectors in `portal-reads.mjs` are **computed** with this Keccak-256 and then
asserted against literals from `cast sig` at module load. A wrong hash is a refusal to load, not a
call to an unrelated function whose return value happens to decode.

---

## 4. The cross-check: the Portal is the only judge

**A miner that agrees with itself proves nothing.** Nothing in this work checks JavaScript against
JavaScript. Every verdict comes from `ArgusV4HookedPortal` on a real Arc fork.

Run the whole thing with one command:

```
node tools/hook-salt-miner/prove-hook-salt-miner.mjs
```

It runs six steps: a **handshake** forge pass that deploys the line on a fork and prints that
deployment's live derivation inputs; the **mining**, in JavaScript, against those inputs; writing
the fixture; the **cross-check** forge pass; the **deliberate breaks** (§7); and a **restore** that
leaves the tree green.

### 4.1 Why a fixture and not `vm.ffi`

`foundry.toml` sets `ffi = false` and says so twice, deliberately — a comment on that very line
reads *"`ffi` stays false"*. A cross-check is not worth turning arbitrary subprocess execution on
for every test in the repository. So the JavaScript runs **outside** forge and hands its answers in
through a JSON file that `fs_permissions` already grants read access to (`{access = "read", path =
"./test"}`).

The cost is that the fixture can go stale. `test_A` is the response: it asserts the fixture's
portal, creator, splitter and init code hash against the **live** ones, so a stale fixture is a red
suite carrying the regeneration command in its failure message, not a silent pass against a Portal
that no longer exists. `make verify` does not run fork tests, so this suite runs under
`make test-fork`.

### 4.2 What the nine tests establish

| | |
|---|---|
| **A** | the fixture describes **this** deployment — without it every assertion below is about a different contract |
| **B** | `predictHook` returns the address the JavaScript predicted, and reports `valid == true`; and `hookCreate2Salt` on chain equals `keccak256(abi.encode(creator, hookSalt))` |
| **C** | 🔴 the JavaScript agrees with the **Solidity** miner too — and they find **different salts** (the Solidity one counts from 1, the JavaScript starts from CSPRNG entropy), both confirmed by `predictHook`. Two independent miners and the contract, not one miner agreeing with itself. |
| **D** | 🔴 **a real launch.** `portal.launch(...)` with the JavaScript's salt, then `portal.launches(token).hook` is asserted equal to the predicted address, to have code, and to carry `REQUIRED`. Prediction is not deployment. |
| **E–H** | the four negative controls (§5.4) |
| **I** | all four refusals are the **same** error (§5.3) |

Measured: **9 tests passed, 0 failed.**

---

## 5. The front-end specification

Written for a web developer who has never opened this repository.

### 5.1 What to call, in what order

You need four things from the user before you can mine: the **Portal address**, the **connected
wallet** (this is `creator`, and it must be the wallet that will actually send the transaction), the
**token salt**, and the **tax in basis points**.

```
 1.  pick a tokenSalt
       Any bytes32. To check it is usable, call predictToken(creator, tokenSalt, hook) —
       but that needs the hook, so in practice: pick one, mine, then check.
       🔴 predictToken REVERTS with LaunchGriefed() on a consumed salt rather than
       returning a different address. Wrap it in try/catch and move to the next salt.

 2.  splitter     = portal.predictSplitter(creator, tokenSalt)
 3.  initCodeHash = portal.hookInitCodeHash(splitter, taxBps)

 4.  MINE: find hookSalt such that
       keccak256(0xff ++ portal ++ keccak256(abi.encode(creator, hookSalt)) ++ initCodeHash)
       has (low 14 bits) == 0x2044
     -> use mineHookSalt({portal, creator, initCodeHash}) in a Web Worker (§6.4)

 5.  CONFIRM, always, before you show the user anything:
       (hook, mask, valid) = portal.predictHook(creator, tokenSalt, hookSalt, taxBps)
       assert hook == what you mined
       assert valid == true
     If either fails, DO NOT SEND. Your derivation has drifted from the contract.

 6.  token = portal.predictToken(creator, tokenSalt, hook)   // now you have the hook

 7.  SEND: portal.launch(params, meta, tokenSalt, hookSalt)
       from `creator`, with THIS tokenSalt and THIS taxBps in `params`.
```

Step 5 is not optional and is not a formality. It is the only thing standing between a derivation
bug and a user's reverted launch, it costs one `eth_call`, and it is exactly what `mine.mjs --rpc`
does before it prints anything.

`launch`'s other constraints, so you can validate the form before you mine: `taxBps <= 900`;
`creatorBps + burnBps + dividendBps + liquidityBps == 10000`; `totalSupply != 0` and
`startFdvUsdc6 != 0`.

### 5.2 🔴 The salt is per `(portal, caller, tokenSalt, taxBps)` and **cannot be cached across any of them**

This is the thing most likely to be got wrong, so it is worth being blunt about. Each input enters
by a different route, and all four are proven on a fork in §5.4:

| If the user changes… | then… | because |
|---|---|---|
| the connected **wallet** | mine again | the caller is inside the CREATE2 salt **and** inside the splitter's address (§1.4) |
| the **token salt** | mine again | it fixes the splitter, which is a hook constructor argument |
| the **tax** slider | mine again | `taxBps` is a hook constructor argument |
| the **Portal** (a redeploy) | mine again | the Portal is the CREATE2 deployer |
| the Portal's **`splitterImpl`** or its **hook blob** | mine again | 🔴 **NEW — see below** |

🔴 **THE FIFTH ROW ARRIVED WITH THE SETTABLE POINTERS, AND IT IS THE FIRST ONE THAT CAN CHANGE
WITHOUT THE USER TOUCHING ANYTHING.** The other four are all things the user does. This one is an
admin transaction on a Portal whose address has not moved: `splitterImpl` feeds
`predictSplitter`, which feeds `hookInitCodeHash`, which is what the miner mines against; and the
hook blob is the init code itself. Either change invalidates **every** salt mined before it, for
**every** creator, at once — not just the mining user's.

**The consequence is a re-mine and not a loss.** The mine is ~8 ms of Keccak (§6), the front end
reads both values off the Portal rather than reconstructing them (§1.2), and a salt that has gone
stale reverts `HookDeployFailed()` rather than launching something wrong. It also cannot happen
without twelve hours' notice on chain: the Portal emits `PointerQueued` at queue time and
`PointerChanged` at install.

🟢 **AND THE GUARD FOR IT WAS ALREADY WRITTEN.** `assertSaltStillValid` in
`tools/hook-salt-miner/hook-salt-miner.mjs` already carries an `INIT_CODE_HASH_CHANGED` case, whose
message reads *"The Portal or its splitter implementation has been redeployed. Re-read
hookInitCodeHash and mine again."* That case was written for a Portal REDEPLOY and it covers a
pointer change unchanged, because both move the same quantity. **Measured, not assumed: no code
change was needed on the miner or the front end for this row.** What is needed is that the front
end re-reads `hookInitCodeHash` at confirm time rather than caching it from the form screen — which
§5.1 already requires for a different reason.

Practically: **invalidate the mined salt whenever any of those five changes**, and mine on the
*confirm* screen rather than the *form* screen. A tax slider that a user nudges after mining is the
single most likely production failure.

⚠️ **AND THE ONE THAT IS NOT COVERED BY ANY OF THIS: A NEW PORTAL.** The settable pointers do not
remove the mining ceremony's dependency on the Portal ADDRESS — the hook is CREATE2'd BY the Portal,
so the Portal is the deployer and row four still stands. The settable-pointer change itself is a
constructor change, so **shipping it means a new Portal address, which kills every salt ever mined
against the current one.** That is a one-time event at deploy, not an ongoing property, and it is
the same event `DEPLOYED.md` already records for each of the three hooked deploys of 2026-09-07.

### 5.3 🔴 The chain cannot tell the user what they did wrong

**All four mistakes revert with the identical `HookDeployFailed()`** — a bare selector, no
arguments, nothing about which input was wrong. `test_I` measures this.

The reason is that the Portal has *two* refusals and the wrong one is unreachable. The hook's own
constructor checks its address first and refuses to exist (`HookAddressNotValid`), so `CREATE2`
returns zero and `_deployHook` reverts `HookDeployFailed()` before the Portal's own
`HookSaltInvalid(produced, mask)` — the error that *does* carry detail — is ever reached. The
Portal already records this at `:1085`: with the shipped hook, `HookSaltInvalid` has n = 0.

So **the explanation has to be computed off chain.** `diagnose(now, minedFor)` does it, by comparing
what you are about to send against what you recorded when you mined. It returns one of nine distinct
codes with a message you can put in front of a user:

| code | means |
|---|---|
| `OK` | on target; the hook will deploy at the address given |
| `SALT_MISSING` | nothing has been mined yet |
| `PROVENANCE_MISSING` | a salt with no record of what it was mined for — mine again rather than sending |
| `PORTAL_CHANGED` | mined against a different Portal |
| `CALLER_CHANGED` | mined for a different wallet |
| `TOKEN_SALT_CHANGED` | mined for a different token salt |
| `TAX_BPS_CHANGED` | the tax moved after mining |
| `INIT_CODE_HASH_CHANGED` | the Portal reports a different init code hash for the same inputs — it has been redeployed |
| `SALT_OFF_TARGET` | 🔴 every input matches and the salt still misses. **Not a user error.** The miner and the Portal have diverged; do not send. |

All nine are proven, against the real fork values and the real negative-control salts, in
`prove-hook-salt-miner.mjs` step 4b — including that the nine outcomes are **distinct**, so
`diagnose` is a discriminator rather than a label.

**So: store the provenance next to the salt.** `{portal, creator, tokenSalt, taxBps, initCodeHash}`
at mining time. Without it the best you can offer a user is "something changed".

### 5.4 The four negative controls, proven on a fork

Each is proven **not vacuous**: the salt being refused is first shown to be a perfectly good salt
for the inputs it was actually mined against. A test that fed the Portal 32 random bytes and watched
it revert would prove only that random bytes are not a mined salt.

| test | control | proven not vacuous by | revert |
|---|---|---|---|
| **E** | an **unmined** salt | `predictHook` reports `valid == false` and a mask that is not `REQUIRED`, so it genuinely misses | `HookDeployFailed()` |
| **F** | mined for a **different caller** | `predictHook(stranger, …)` reports it **valid for the stranger**; and the splitter is shown to move with the caller (§1.4) | `HookDeployFailed()` |
| **G** | mined at a **different `taxBps`** (900 vs 500 — both legal, so it fails for the salt and not for the tax) | `predictHook(…, 900)` reports it **valid at 900** | `HookDeployFailed()` |
| **H** | mined for a **different `tokenSalt`** | the splitter is shown to differ, and `predictHook(…, otherTokenSalt, …)` reports it **valid there** | `HookDeployFailed()` |

### 5.5 What to show the user while it runs

- **Mine in a Web Worker.** Not a recommendation — see §6.4.
- Show **tries**, not a percentage. There is no percentage: the search is memoryless, so being
  40,000 tries in tells you nothing about how much is left. `onProgress` fires every 4,096 tries
  (~25 ms at the measured rate).
- Set the user's expectation at "usually under a second, occasionally a few". Do not print an ETA.
- Give it a **timeout you can explain**. `maxTries` defaults to 2,000,000 — a 122× mean run, which
  in practice means the inputs are wrong rather than that the search was unlucky, and the thrown
  message says so.
- **Never** cache a salt across a wallet switch, a tax change, or a token-salt change (§5.2). The
  safest implementation deletes the mined salt on any form change and re-mines on confirm.

---

## 6. Measured, not estimated

`node tools/hook-salt-miner/measure-hook-salt-miner.mjs --samples 500`
Node **v26.0.0**, darwin/arm64. Init code hash is the **real** one off the fork; each sample uses a
distinct creator address, which is both a fair model of a real population of launches and what makes
the samples independent (the creator reseeds the whole search).

### 6.1 Keccak-256 throughput, 85-byte input

| | |
|---|---|
| `keccak256.mjs` (`Int32Array`) | **333k hashes/s** |
| `mini-keccak.mjs` (BigInt) | 21k hashes/s |
| ratio | **15.8×** |
| cost of a mean mine (2 × 16,384 hashes) | **98 ms** vs **1,553 ms** |

### 6.2 The distribution — 500 mines in 52.6 s

|  | tries | ms |
|---|---:|---:|
| min | 12 | 0 |
| p10 | 1,902 | 11 |
| p25 | 5,199 | 32 |
| **median (p50)** | **11,987** | **72** |
| p75 | 22,419 | 138 |
| p90 | 40,037 | 239 |
| p95 | 55,661 | 353 |
| p99 | 84,803 | 515 |
| **max (worst of 500)** | **139,877** | **829** |
| **mean** | **17,128** | **105** |

Throughput **163k tries/s** end to end (two Keccak-256 per try, plus the loop).

```
distribution of tries, in units of the 16,384 mean
  0-1x   320  ######################################
  1-2x   113  ##############
  2-3x    34  ####
  3-4x    19  ##
  4-5x     7  #
  5-6x     5  #
  6-7x     0
  7-8x     1
  8-9x     1
  9x+      0
```

### 6.3 The sample agrees with the arithmetic, which is the control on it

The target is an **exact** 14-bit value, so each try is an independent Bernoulli trial with
p = 2⁻¹⁴ **regardless of which permission bits are set** — a common misreading is that a set with
more bits is harder to mine, and it is not.

| | expected | measured |
|---|---:|---:|
| mean | 16,384 | 17,128 |
| median | 11,357 | 11,987 |
| P(tries > 3 × mean) | 5.0% | 6.6% |
| P(tries > 5 × mean) | 0.67% | 1.40% |

The measured mean is 1.0 standard errors high for n = 500 (SE ≈ 16,384/√500 ≈ 733), so this is
sampling noise and not a biased search. The point of printing both columns is that a miner with a
correlated salt increment, or one that reused a search origin, would show up here as a distribution
that is *not* geometric.

For comparison, the existing Solidity miner's own note (`SPIKE_HOOK_CARDINALITY.md` Q2.1) measured
2,795–41,508 over n = 8. The 500-sample run brackets that and extends the tail to 139,877.

### 6.4 🔴 Verdict: use a Web Worker

The median mine is **72 ms** and the worst of 500 was **829 ms**. 72 ms is already at the edge of
what a main thread may block without a user noticing, 829 ms is well past it, and **the tail is
geometric and therefore unbounded** — about one launch in a hundred takes more than five times the
mean. On a phone every one of those numbers is several times larger.

Run on the main thread this freezes the tab, and it freezes it for a length of time that cannot be
bounded in advance. `hook-salt-worker.mjs` is a ready worker entry point:

```js
const w = new Worker("/hook-salt-worker.mjs", {type: "module"});
w.postMessage({portal, creator, initCodeHash});
w.onmessage = (e) => {
  if (e.data.type === "progress") setTries(e.data.tries);
  if (e.data.type === "done")     confirmOnChain(e.data.hookSalt);   // step 5. always.
  if (e.data.type === "error")    show(e.data.message);
};
```

---

## 7. The instrument was deliberately broken, three ways, and it went red each time

**A cross-check that has never been shown to disagree with the Portal has not been checked against
it.** `prove-hook-salt-miner.mjs` step 5 mines with a defect a real front end could ship, writes the
result into the fixture as if it were good, re-runs the fork suite, and requires it to go **red at
the assertion that names the drift**. Then it restores the good fixture and re-runs to green.

| # | the break | what a broken miner produced | what the Portal produces | caught |
|---|---|---|---|---|
| 1 | **a 12-bit mask** instead of `ALL_MASK`'s 14 — satisfied by the low 12 bits, never looks at `BEFORE_INITIALIZE` | `0x77e1…d044` | the *same* address, mask **`0x1044`** — right address, wrong permissions | ✅ 6 tests red |
| 2 | **the caller not mixed in** — the raw `hookSalt` used as the CREATE2 salt. 🔴 the most likely front-end mistake, and the one that also undoes the anti-front-running property of §1.3 | `0x6124…6044` | `0x57fd…b763`, mask `0x3763` — a completely different address | ✅ 6 tests red |
| 3 | **an init code hash wrong in one byte** — what a miner that rebuilt the constructor arguments itself would produce (§1.2) | `0x19d5…6044` | `0x0c73…d21b`, mask `0x121b` | ✅ 6 tests red |

Break 1 is the interesting one: a *too-narrow* mask is the dangerous direction. A **too-wide** mask
with the same target is strictly stricter and stays correct, which is why the break uses 12 bits and
not 16.

Each break also carries its own guard: before the fork run, the prover asserts the broken miner
actually produced something the Portal would refuse, so a "red suite" cannot be red for an unrelated
reason.

### 7.1 A red fork suite is not evidence until it is read

Step 5 *needs* a red suite to succeed, which is precisely the situation in which a transport failure
would be mistaken for a proof. Cloudflare 429s and DNS errors both surface as `gas: 0` and are
indistinguishable from a failing test. So every run is screened for `gas: 0`, `cf-ray`, `429` and
transport errors, and for the specific assertion the break is supposed to trigger. A red suite that
does not name that assertion is reported **INCONCLUSIVE**, not as a pass.

---

## 8. The RPC path, and the one thing that is **not** proven

`node tools/hook-salt-miner/prove-portal-reads.mjs` — **all 17 checks pass.**

- **A — the calldata**, byte for byte against `cast calldata`, for all four reads.
- **B — the decoders**, over return data built by `cast abi-encode` from the exact values the fork
  handshake measured, through the module's own `ethCall`. Both branches of `valid` are covered,
  since a decoder that always returned `true` would otherwise pass everything.
- **C — the transport**, with live `eth_call`s to Arc mainnet against contracts that *do* exist
  (`USDC.decimals()` → 6; the v4 PoolManager has 24,009 bytes of code). This is the positive
  control: a failure in A or B cannot be blamed on the network.
- **D — the refusals.**

### 8.1 A defect this prover found in its own tool

Check D measured that `eth_call` to an address with **no code returns `0x` and does not revert**.
The decoders were fixed-offset slices, so a mistyped Portal address returned the zero address as a
"splitter", the zero word as an "init code hash", and **a mine against them succeeded** — producing
a perfectly good salt for a contract that does not exist. `requireWords()` now refuses short return
data by name (*"An empty return means there is NO CONTRACT at that address"*), and all three reads
are proven to refuse it.

### 8.2 🔴 n = 0: no `ArgusV4HookedPortal` is deployed anywhere

`DEPLOYED.md:119` — *"Nothing below is on chain."* There is no hooked Portal on Arc mainnet, on Arc
testnet, or anywhere else. So **`mine.mjs --rpc` has never been run against a real deployed Portal,
and cannot be.** Everything in §8 proves the parts that can fail independently of a deployment
existing; the last step is untested and is stated here rather than hidden.

**The day a Portal is deployed, `mine.mjs --rpc <that address>` is the first thing to run.** If it
prints `confirmed by predictHook on chain`, this whole document holds against the real deployment.

---

## 9. Using the CLI

```bash
# against a deployed Portal — reads the inputs and CONFIRMS the result on chain
node tools/hook-salt-miner/mine.mjs \
  --rpc "$ARC_RPC_URL" \
  --portal 0x<ArgusV4HookedPortal> \
  --creator 0x<the wallet that will send launch()> \
  --token-salt 0x<32 bytes> \
  --tax-bps 500

# offline, when you already have the init code hash
node tools/hook-salt-miner/mine.mjs \
  --portal 0x... --creator 0x... --init-code-hash 0x... [--start 0x...] --json
```

Exit codes: **0** mined and confirmed · **1** mined but the Portal disagrees — a bug, do not use the
salt · **2** bad arguments or the RPC would not answer. Without `--rpc` nothing confirms the result
and the tool says so on stderr rather than letting the omission be silent.

---

## 10. What was run, and what it measured

Reproducing the branch's stated baselines was part of the work. All four reproduced.

| | claimed | measured on this branch |
|---|---|---|
| unit (`forge test --no-match-path 'test/fork/*'`) | 576 | **576 passed, 0 failed** |
| fork (`forge test --match-path 'test/fork/*' -j 4`) | 590 | **590 passed, 0 failed**, 0 occurrences of `gas: 0` |
| census (`make census`) | 0 violations | **TOTAL VIOLATIONS: 0** |
| `make verify` | exit 0 | **exit 0** |

After this branch's additions the fork suite is **600 passed, 0 failed** (`115` suites, 68.5 s):
the 590 baseline plus the 10 tests of `HookSaltMinerCrossCheck.t.sol` — 1 handshake and 9
cross-check. Zero occurrences of `gas: 0`; the one `429` in the log is a gas figure (`24294`), not a
rate limit. The unit count and the census are unchanged, because nothing under `src/` was touched
and the census counts contracts under `src/`.

`git diff --stat origin/build/v4-hooked-deploy-script -- src/ test/fork/ArgusV4HookedLine.t.sol
src/ArgusV4HookedSplitter.sol` is **empty**: no contract changed, and neither of the two files named
as live merge-conflict surfaces in other clones was edited. `HookedLineBase` is *imported* by the new
suite — which is also what keeps the fixture bound to the same deployment the rest of the line
tests use.

The tool's own gates:

```
node tools/hook-salt-miner/selftest.mjs                 # 12 checks, PASSED
node tools/hook-salt-miner/prove-portal-reads.mjs       # 17 checks, PASSED
node tools/hook-salt-miner/prove-hook-salt-miner.mjs    # cross-check + 3 breaks, PASSED
node tools/hook-salt-miner/measure-hook-salt-miner.mjs  # the numbers in §6
```

## 11. Limits of this work, stated plainly

1. **No deployed Portal exists** (§8.2), so the `--rpc` path is proven in every part except its
   last. This is the largest gap and it is not closable from here.
2. **The fixture can go stale.** It is bound to a deterministic fork deployment, and `test_A`
   converts staleness into a red suite with the regeneration command in the message — but a
   contributor who changes `ArgusV4TaxHook`'s bytecode or `HookedLineBase`'s setup order will have
   to re-run the prover. That is the price of not enabling `ffi`.
3. **The measurement is one machine.** 163k tries/s on an M-series Mac under Node 26. A phone is
   several times slower, and §6.4's conclusion is drawn for the slow case, but no phone was measured.
4. **`HookSaltInvalid` still has n = 0**, as the Portal itself records. §5.3 asserts the consequence
   — that all four failures are `HookDeployFailed` — rather than reaching the other branch.
5. **The suite does not run under `make verify`**, because `verify` excludes fork tests. It runs
   under `make test-fork`, and the full cross-check only runs when the prover is invoked.
