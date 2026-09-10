# The admin Safe, measured

Audit finding D-3, re-measured on Arc mainnet 2026-09-09 at head ~20,068,000.
Every number below came from an `eth_call` or `eth_getStorageAt` against the
live chain, not from a document.

**Subject:** `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, the value pinned as
`INTENDED_ADMIN` at `script/DeployArgusV4Hooked.s.sol:422` and required in
`contracts-ark/.env` as `ARGUS_V4_HOOKED_ADMIN`.

**Blocking:** yes, for the reason in §3. Not blocking the merge; blocking the
broadcast.

---

## 1 · What it is

| reading | method | value |
|---|---|---|
| code size | `eth_getCode` | **171 bytes** |
| singleton | `eth_getStorageAt` slot 0 | `0x29fcb43b46531bca003ddc8fcb67ffe91900c762` |
| singleton code size | `eth_getCode` | **24,421 bytes** |
| `VERSION()` | `eth_call` | **1.4.1** |
| `getThreshold()` | `eth_call` | **2** |
| `getOwners()` | `eth_call` | **3 owners** |
| `nonce()` | `eth_call` | **0** |
| first block with code | binary search on `eth_getCode` | **19,870,284** |

It is a genuine Gnosis Safe v1.4.1 proxy, 2-of-3. That is worth stating because
the preflight only checks `code.length > 0`, and that check passes for a 1-of-1
Safe, for a proxy pointing at anything, and for any contract at all. The check is
weaker than the property the deploy depends on. Here the property happens to
hold, and it holds by luck rather than because anything verified it.

## 2 · The owners

| owner | `eth_getTransactionCount` | balance |
|---|---|---|
| `0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4` | **407** | 228.35 USDC |
| `0x80e550d91e6b018c8618ac8bf16480859fc25c02` | **0** | 0 |
| `0x9d8e7171cea1b2619859c526b01085fa45b444a7` | **0** | 0 |

Zero balance does not stop an owner SIGNING - Safe signatures are collected off
chain and one submitter pays the gas - so the balances are not themselves the
problem. The nonces are.

## 3 · 🔴 The finding

> **The threshold is 2, and exactly ONE of the three owners has ever produced a
> transaction on this chain. The Safe itself is at nonce 0: it has never executed
> anything.**

The Portal's `admin` is a constructor immutable with **no setter and no
transfer**. It is not an `Ownable` owner that can be handed on. Whatever address
is passed at broadcast is the only address that can ever queue or execute a
change to `hookStore`, `splitterImpl`, `tokenImpl`, `lockerImpl` or
`trackerImpl`, for the life of the Portal.

So the deploy is betting, permanently and unrecoverably, on a proposition nobody
has tested: **that two of those three keys can actually sign.** If the two
dormant keys are lost, mistyped, or were generated somewhere nobody can reach,
the Safe can never reach threshold and every pointer on Portal #5 is frozen at
its deploy value forever. Nothing on chain distinguishes "a cold key held safely
by a second person" from "an address someone pasted".

The Safe is also **about one day old**: 19,870,284 against a head near
20,068,000, at roughly 171,000 blocks a day.

## 4 · The gate

One no-op execution through the Safe, before broadcast, signed by the two owners
who have never signed. Any transaction will do - a zero-value call to
`address(0)`, or `getThreshold()` on itself - because what is being proved is not
the payload. It is that `nonce()` can reach 1.

After that, `nonce() > 0` is a fact the preflight could assert, and it would be a
much stronger check than `code.length > 0`. It is not asserted today.

**Until that execution exists, the correct reading of the admin is "an address
that looks like a 2-of-3 Safe and has never been shown to work as one."**

## 5 · What was fixed alongside this

`ARGUS_V4_HOOKED_ADMIN` was missing from both `contracts-ark/.env` and
`.env.example`, which declared "EXACTLY THREE VALUES" when the merge made it
four. `test_T6_theOperatorsOwnEnvIsAConfigThisDeployWouldAccept` in
`test/fork/DeployRehearsal.t.sol` is what caught it, failing with `environment
variable "ARGUS_V4_HOOKED_ADMIN" not found` rather than at broadcast. The
template now documents it; `.env` is gitignored, so **the operator has to add the
value on their own machine or the deploy aborts at `vm.envAddress`.**

The Safe also postdates the fork pin both deploy suites use (19,370,000), so its
real runtime is etched in the fixtures. See the merge commit.
