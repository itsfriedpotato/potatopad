# Arc notes for the V4 pad

Companion to `ARGUS_V4_HOOK_BRIEF.md`. That one is the hook design; this one is
**what differs on Arc from the Robinhood build**, plus notes against the V4 board.

Read from Arc mainnet (chain 5042) on 2026-09-04 via `rpc.arc-scan.org`. I could not
read the `potatopad-robinhood` PRs — the repo 404s for my account — so nothing here is
a review of your code, only of the chain you'd be porting onto.

**Short version: the contract logic ports. The currency model does not.**

---

## 1. The one that will actually bite: USDC is two currencies

On Robinhood the gas token is ETH and USDC is an ordinary ERC-20 — genuinely different
assets. **On Arc, USDC *is* the gas token**, and it exists in two forms that are the
same balance at exactly `1e12` scale:

| Form | Address | Decimals |
|---|---|---|
| native | `0x0000000000000000000000000000000000000000` | **18** |
| ERC-20 view | `0x3600000000000000000000000000000000000000` | **6** |

**Both are already in use as `currency0` in live V4 pools on Arc.** Of 16 pools created
in the last 2.2 days: **8 use `0x3600…` and 2 use native `0x0`.**

What that means for a hook:

- A hook that recognises "the quote asset" must accept **both**, or reject one on
  purpose and say so. Whitelisting one silently makes the other unlaunchable.
- **Fee math and escrow accounting must carry which form it holds.** 6dp and 18dp of
  the same asset differ by 1e12, and this exact confusion once initialised a pool in
  this project at 1.5e7x the intended price.
- V4 `settle()` / `take()` differ for native vs ERC-20 — native uses the
  `sync`/`msg.value` path. A hook handling both needs both branches.
- The same token pair can exist as **two different pools** with two different pool ids,
  one per USDC form, splitting liquidity. Worth a `beforeInitialize` policy.

Argus already has `ArgusUnits.toNative18` / `toUsdc6` for exactly this boundary — reuse
it rather than re-deriving the scale.

---

## 2. Address census, Arc

**Present and verified:**

| Role | Address |
|---|---|
| PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |
| UniversalRouter | `0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1` |
| Router in real use | `0x919c548ea8a779e0e551ef35f6aba65565b140a7` |
| Live hook (both-side deltas) | `0x11E652f7538f25228644C89Ceff69c34Dfb6e8cC` |
| Live hook (dynamic-fee pool) | `0x9480F26F67329aF712F31C4DF4a5f9B6A92a4880` |
| Unidentified V4 periphery, 4,135 b | `0xd53fd70ce3ed2f552e9e822d95a80fec15454044` |

**PositionManager: `0x6049c9a0e26405C0985f9E3685C87d0aE917f82B`** — found by the v4 fee
locker work, not by me; I had reported it missing and was wrong. Verified: 23,877 bytes,
and its `poolManager()` returns the singleton above.

**StateView: `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b`** — this line said StateView was
"still unlocated" long after it was found and put into production. It is 3,531 bytes, its
`poolManager()` returns the singleton, and the live site reads every hooked token's price
through it. Corrected 2026-09-07.

**Permit2: `0x000000000022D473030F116dDEE9F6B43aC78BA3`** — the canonical address, and it IS
deployed here. This line said Permit2 was "still unlocated", and on 2026-09-07 I re-asserted
that while correcting the StateView claim sitting beside it - I checked one and copied the
other forward, which made the file wrong in a fresh way. It has code at that address, and it
is also an immutable inside the UniversalRouter below, so the router could not work without
it. Neither this nor StateView ever blocked minting a position.

**UniversalRouter: `0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1`** — what real trades on our own
pools go through; its `poolManager()` returns the singleton. The v3 `SwapRouter02` does NOT
work for hooked launches: there is no v3 pool for them at all, and `getPool()` on the v3
factory returns the zero address.

🔴 ITS `ExactInputSingleParams` STILL CARRIES `sqrtPriceLimitX96`. Uniswap removed that field
in a later release, so every current example encodes FIVE fields and this deployment rejects
them by reverting with NO REASON DATA. Six fields, in that order. Found by execution rather
than by reading, which is the only way it could have been found.

The canonical mainnet V4 addresses (`0x000000000004444c…`, `0x66a9893cC0…`) are **empty
on Arc** — I wasted a round concluding V4 wasn't here because of it. Do not probe those.

**Fee tiers seen in the wild:** `10000`/spacing `200` (the 1% tier, hookless — the same
config the V3 Argus pad uses), `0`/spacing `60` with a hook (hook sets the fee), and
`8388608` = `0x800000`, the `DYNAMIC_FEE_FLAG`. **Dynamic fees work on Arc.**

---

## 3. Chain quirks that break tooling, not contracts

These cost days if discovered late. All measured in this repo.

- **`eth_getLogs` has two caps**: 10,000 blocks per request *and* 20,000 results per
  response, both refusing the whole request. Arc mines **~170,000 blocks/day**, so one
  day of history is ~18 serial requests.
- **JSON-RPC batching is refused** (`-32600 batch disabled for this project`). viem
  batches by default — pass `{batch: false}` or every read fails with a confusing
  "JSON is not a valid request object".
- **`eth_call` is metered separately** and rate-limits before anything else does.
  `trace_call` works as a fallback.
- **Native USDC transfers emit `Transfer` from the EIP-7708 pseudo-address**
  `0xffff…fffe`, **not** from `0x3600…`. Indexing only `0x3600` misses roughly 60% of
  movements. Values there are native 18dp.
- **Node-level blocklist on native transfers**, and the two entry points are asymmetric:
  `0x3600`'s `transfer` does **not** consult it, `transferFrom` **does**, and it checks
  the *spender*. Routing a hook's payout through approve+router puts the hook under a
  blocklist check on every swap; a direct transfer does not.
- Every Arc log carries `blockTimestamp`, so you don't need a block fetch per log.

---

## 4. Notes against the board

**`[READY TO MERGE] v4 fee locker (Arc)`** — check it against §1 before merging. If it
assumes one USDC representation it will work on whichever pools happen to use that form
and silently fail on the others. Also confirm it holds *which* form each balance is in,
not just an amount.

**`[DECISION NEEDED] bindPosition guard — decoy-lock question`** — the position on Arc
must be resolvable from an authority, not from a codehash. Argus's locker carries the
note for a reason: *a codehash is not proof a launch's LP is locked, because anyone can
clone and self-initialize the implementation.* The Portal's `launches(token).locker` is
the only authoritative answer there. Whatever the V4 equivalent is, it needs the same
property — a decoy lock that looks identical is the attack.

**`[BLOCKED] Holder-rewards token line on v4`** — if this ports Argus's dividend
tracker, note an audit finding from this week: `strandedSince` was cleared **only** inside
`reclaimStranded`, so a holder paid in full through `claim` / `claimTo` / `_withdrawFor`
kept a live stranded marker and lost its whole grace window. Fix or consciously
exclude it before porting.

**THAT DEFECT IS FIXED — this entry's stated reason no longer holds, and the entry is
kept `[BLOCKED]` on a DIFFERENT reason.** The fix, an independent adversarial audit of it,
a remediation, a verification and a closing pass are on branch `close/stranded-since`
(chain of custody `f7af48e` → `9bdb48c` → `09c0b82` → verification → close); the four
reports are `contracts-ark/STRANDED_SINCE_{MEASUREMENT,FIX,REMEDIATION}.md`,
`VERIFY_STRANDED_SINCE.md` and `STRANDED_SINCE_CLOSE.md`. All five clear sites are now
covered. **A porter needs three things from that work and will not find them anywhere
else:**

1. **F-10, WHICH IS UNFIXED AND IS NOT ABOUT THE MARKER AT ALL.** `claimTo` lets
   **anyone** drain a holder that anyone can drive: a relayer, an aggregator, or any
   share-holding contract exposing a permissionless `execute(target, data)` can be made
   by a stranger to call `claimTo(attacker)`, and its dividends leave. Demonstrated,
   green and committed, in `test_auditB2_aDrivableHolderIsDrainableByAnyone`. It predates
   the marker work, it was deliberately out of scope, and **it is a property of
   `claimTo`'s design that a v4 port inherits silently unless it is decided on purpose.**
2. **The marker's enumeration is enforced by three tests, and their residual is
   PATH-INSENSITIVITY.** The value-site scan is a string scan over one file: it checks
   that a function which pays also *contains* a `_clearStranded(` call, and cannot check
   that the clear is on the path the value took. A payout helper whose clear sits behind
   a `bool` parameter takes the full suite green with the marker never cleared —
   committed as `MUT_SHAPE=parameterised_clear` against
   `contracts-ark/tools/mutate/mutants/path_insensitive_clear.py`. **Run both mutant
   batteries in that directory against any port; they are the instrument, the comments
   are not.**
3. **The whole thing is bounded by n = 0.** No `ArgusDividendTracker` clone has ever
   existed on Arc — the only Argus-family token launched at `dividendBps = 0` — so no
   path in that file has ever run against real value, before or after the fix.

Whether the tracker ports to v4 at all is a separate and still-open question: `mainPool()`
expects a v3 pool, and the dividend line was ruled to stay on v3 for now.

**`[BLOCKED] v3 pad decommission plan`** — data for the decision, and it argues for
patience: in 13 hours, **all of V4 on Arc did 200 swaps across 13 pools**, while **two
Argus V3 tokens alone did 681**. V4 on Arc is real but quiet. Don't decommission a
venue that is carrying 3.4x the traffic of the one you're moving to; run them in
parallel until V4 volume arrives.

**`[QUEUED] Dev buy + anti-snipe on v4`** — the V3 Portal does the dev buy *inside* the
launch transaction with a price limit at the bond tick, which is what makes it
unfront-runnable. On V4 the equivalent has to happen inside the same `unlock` callback
as the pool init, or the gap reopens.

**`[QUEUED] Graduation / bonding on v4`** — worth confirming early that a V4 pool can
express the single-sided position the curve depends on. The V3 pad opens at `tickStart`
and mints one-sided to `MAX_USABLE_TICK`; nothing about that is guaranteed to translate.

**`[QUEUED] Argus front end for v4`** — larger than it looks. **A V4 pool is not a
contract**: no address, no `slot0()`, no per-pool log source — it's a `bytes32` derived
from the `PoolKey`, and state lives in the singleton. In `ark-web` that's **14 files**
calling `slot0()` and **16** passing a pool address around. The price/chart pipeline
replays `Swap` logs *from a pool address* and will need rewriting against the singleton.

---

## 5. What ports unchanged

Genuinely reusable from the Robinhood work and from Argus:

- The hook shape itself: singleton, `beforeInitialize + afterSwap + afterSwapReturnsDelta`
  (permission bits `0x2044`), mined into the address.
- **Claim, never push.** Pons's reason is the right one — a pushed payout lets one
  recipient whose wallet cannot accept a transfer jam distribution for everyone else.
  Argus's `ArgusTaxProcessor.claim(address)` is already this: permissionless, pays only
  its named account, 465 tests.
- Fees fixed at creation and never raisable. Argus's `reduceTaxes` is down-only.
- A price-capped sweep that defers rather than forcing a bad fill. **The sweep does not
  go away on V4** — `afterSwapReturnsDelta` takes its cut on the *unspecified* currency,
  so one swap direction still lands in the launch token. It halves; it doesn't vanish.
- CREATE2 salt grinding already exists in the Portal for a vanity prefix. Retarget it at
  the permission bits.
