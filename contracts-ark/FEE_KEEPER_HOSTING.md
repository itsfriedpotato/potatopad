# FEE_KEEPER_HOSTING.md — putting the fee keeper on a schedule

**Subject:** hosting `contracts-ark/tools/keeper/keeper.mjs`.
**Chain:** Arc mainnet, chain id 5042.
**Companion documents:** `KEEPER.md` is what the tool does and why; this is where
it runs. `POTATO_HOSTING_HANDOFF_2026-09-07.md` §3 is the same ground from the
hosting side.

This file is written to be followed without reading any source. Where it states
a number, `KEEPER.md` names the measurement it came from.

---

## 0. THE FIVE THINGS, IN ORDER

1. Add the new deploy's **deployer address** to the seed. Nothing else in this
   document matters if this is skipped, because the keeper will report a clean,
   confident, empty result. → [§2](#2--deploy-day-the-seed-file-is-the-root-of-trust)
2. Create a service from `contracts-ark/Dockerfile` with the start command
   **`/app/fee-keeper-entrypoint.sh`**. → [§3](#3-starting-it)
3. Mount a **volume at `/data`**. → [§4](#4-the-volume)
4. Fund a **dedicated hot EOA with $50 of USDC** and alert below $10. It does
   **not** refill itself. → [§6](#6-funding-and-the-thing-operators-get-wrong)
5. Alert on the **exit code**, not on the logs, unless you chose the loop shape.
   → [§7](#7-monitoring-one-check)

---

## 1. 🔴 WHICH PROGRAM IS THIS, AND HOW TO TELL THEM APART

There are two programs in this repository that people call "the keeper", they are
in the same container image, and **the image's default command is the other one.**

| | the **sweeper** | the **fee keeper** |
|---|---|---|
| file | `tools/sweep.mjs` | `tools/keeper/keeper.mjs` |
| entrypoint | `/app/keeper-entrypoint.sh` **(default CMD)** | `/app/fee-keeper-entrypoint.sh` |
| what it cranks | `swapBack()` `dispatch()` `bond()` `executeBurn()` `burnSlice()` | `collect()` `syncDeposit()` `distribute()` `distributeDividend()` **and `ArgusV4HookedSplitter.distribute()`** |
| in one sentence | sells the tax accumulator and latches graduation | harvests LP fees and pays holders |
| carries a slippage parameter | **yes** | no |
| shape | long-running, `--loop --interval` | **single-shot; needs a scheduler** |
| its variables | `KEEPER_*` | `FEE_KEEPER_*` |
| its runbook | header of `tools/sweep.mjs` | `KEEPER.md`, and this file |
| first line of its log | `Ark SWEEPER starting` | `Argus FEE KEEPER starting` |

**They are deliberately separate and must stay separate.** Mixing a tool that
swaps with a tool that does bookkeeping puts a slippage parameter behind a cron.

### How you find out you started the wrong one

**Loudly, and within seconds.** The sweeper refuses to boot without a launch
list, and a fee-keeper service has no reason to have one, so the mistake is:

```
FATAL: no launch list at tools/watch.config.json.
```

and a crash loop, not a silently wrong program on the right schedule. That is a
property of the two programs' configuration and it is worth protecting:
`tools/watch.config.json` is in `.dockerignore` and `.railwayignore` for that
reason and not for tidiness. If a launch list is ever baked into the image, this
guarantee is gone and the failure becomes silent again.

The variable namespaces are separate for the matching reason. A Railway
project-level `KEEPER_SEND=1` would otherwise arm both services at once, and only
one of them is allowed to sell anything.


### 🔴 THE HOOKED LINE IS THIS PROGRAM'S JOB, AND THE SWEEPER CANNOT DO IT

Asked directly on 2026-09-07, because the hosted sweeper is armed and somebody
reasonably wondered whether pointing it at the hooked line would be enough:
**no, and not by a configuration change either.** `tools/sweep.mjs:2263` fixes
its crank set to exactly five names and rejects any other at startup:

```
swapBack   dispatch   collect   distributeDividend   bond
```

Read against the compiled ABIs, the hooked line **declares none of the four that
are not `collect`**. Not on the Portal, not on the token, not on the splitter,
not on the hook:

| crank | where it lives | on the hooked line? |
|---|---|---|
| `swapBack()` | `ArgusTaxToken` | no — the hook takes the tax during the swap, so nothing accumulates in the token |
| `dispatch()` | `ArgusTaxProcessor` (v3) | **no** — and this is the one that gets assumed. `ArgusV4HookedSplitter` declares `distribute()` and has no `dispatch()`; the processor declares `dispatch()` and has no `distribute()`. Two contracts, two cranks, one wrong guess |
| `distributeDividend()` | `ArgusDividendTracker` (v3) | no — the v4 tracker's is `distribute(address[])` |
| `bond()` | `ArgusPortal` | no — the hooked Portal has no bonding curve and no `bond()` |
| `collect()` | the fee locker | yes, but on its own **it pays nobody** |

That last row is the trap. On the v3 and hookless-v4 lines `collect()` splits and
pays inside the same transaction. On the hooked line `ArgusV4HookedLocker.collect()`
harvests the position and `_forward()`s the whole balance to the **splitter**, and
there it sits: nothing is split, burned, paid to the creator, paid to the
treasury, delivered to the reward tracker or added back as liquidity until
`ArgusV4HookedSplitter.distribute()` runs. A keeper that cranked only the first
stage would print a healthy harvest and leave the money one hop short of everyone
it is owed to.

**So the hooked line needs two cranks and the fee keeper plans both.** They are
in its ordinary output as `collect` and `splitter-distribute`, and they are
broadcast by an armed run with no extra flag.

#### What this means for the sweeper's `KEEPER_ONLY`

**Nothing. Leave it alone.** `KEEPER_ONLY` scopes the *sweeper*, and the sweeper
has no crank the hooked line can use. Widening it cannot help and narrowing it
cannot hurt. The hooked line is cranked by starting the **fee keeper** as its own
service — §3 — which has no `--only` and needs none: every call it makes is
permissionless bookkeeping that moves value from a contract to the addresses that
contract already owes. None of them sells anything, which is exactly why the
sweeper has a scope flag and this program does not.

#### "It only fires when it profits, so it will never call this"

A reasonable worry and **not what either tool does.** The gate is value-to-GAS,
not value-to-caller: it asks whether the money that would move is worth the gas
of moving it, and the keeper funds that gas out of its own hot wallet without
being paid for it. `tools/sweep.mjs` says the same of its own `dispatch()` — "pays
the caller nothing, so it is ours to fund" — and none of the fee keeper's four
cranks pays its caller a bounty either. `ArgusV4HookedSplitter.distribute()` is
no different from `collect()` in this respect and is gated the same way.

Measured on `JOAN` at head 19,676,281, with the splitter holding real money: the
harvest was **1,114x its gas cost** against a 100x threshold, and the crank was
planned. The threshold is nowhere near binding.

#### Checking it before arming, rather than after

```sh
ARC_RPC_URL=... node tools/keeper/keeper.mjs --rehearse
```

`--rehearse` runs the whole send path against live state — target resolution, the
calldata, and the pre-send re-simulation — and prints the exact `cast send` each
action would make. It cannot broadcast: it stops by never calling the sender, and
it refuses to be combined with `--send`. Everything a dry run skips is what it
covers, and that gap is where the last two defects of this line's keeper work
were found, both of them proved green by unit tests first.

A rehearsal on 2026-09-07 against the live pad:

```
REHEARSAL  cast send 0x1ae36338981ab85027a337e89845336c12d81aeb 0xe5225381 ...
           8178887000000000000 wei of quote still there
REHEARSAL  cast send 0x96192b3f93333d82cecf174b4ea2766fd7f670e3 0xe4fc6b6d ...
           12101444000000000000 wei of quote and 3.8e24 token units still unaccounted
```

The first is `collect()` on the hooked locker; the second is `distribute()` on the
splitter. Both re-simulate against live state, and an armed run sends exactly
those two transactions.

---

## 2. 🔴 DEPLOY DAY: THE SEED FILE IS THE ROOT OF TRUST

**This is a step on the day of the deploy, not a configuration detail, and it
fails silently.**

`tools/keeper/pads.json` has two lists and they are not the same kind of thing:

- **`deployers` is the root of trust.** A keeper cannot scan a whole chain per
  tick, so something has to be the root, and a deployer was chosen because a
  deployer is stable across redeployments while a pad is exactly the thing that
  changes.
- **`pads` is only a cache.** It saves a nonce walk on the common path. Every
  entry is verified against chain state on every run, so a stale one becomes a
  reported problem.

🔴 **A pad deployed by an address that is not in `deployers` is INVISIBLE to this
keeper. Not an error, not a warning: absent, from a report that exits 0 and looks
complete.** The file's contents are printed on every run so the limit is visible
rather than assumed, but nothing will tell you that a specific pad is missing.

### The step

**Add the new deploy's deployer address to `deployers` on the day of the deploy.**
Two ways, and the second needs no rebuild:

**A. Edit the file and rebuild.** `pads.json` is copied into the image by
`COPY tools/`, so an edit in the repository reaches the container only through a
new build and deploy.

**B. Set `ARC_KEEPER_PADS_JSON` to the whole document.** The entrypoint validates
it and writes it over `tools/keeper/pads.json` at boot, so the root of trust
changes with a variable edit and a restart.

```json
{
  "chainId": 5042,
  "deployers": [
    "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4",
    "0x<THE NEW DEPLOYER>"
  ],
  "pads": [
    "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A",
    "0xBed9880A0ba12722ba4b8791c0B6F8c74338246C",
    "0x<THE NEW PORTAL>"
  ]
}
```

The override is **validated before it replaces anything**: a document that is not
JSON, whose `deployers` is missing or empty, or whose `pads` is not an array, is a
refusal to start rather than a quiet fall back to the baked-in seed. Falling back
would be the silent omission above, reintroduced by a typo. `pads` may be `[]`,
because it is only a cache, but it has to be present: the keeper reads its length
when it prints the seed and an omitted key is a stack trace rather than a message.

⚠ **`chainId` is not checked against the chain the endpoint actually serves.**
The keeper prints it in its header and nothing compares it to anything, here or
in `keeper.mjs`, so a wrong `ARC_RPC_URL` is a keeper confidently walking the
wrong chain's nonces. There is no guard for this and none is added here, because
a check the tool does not itself make is its own trap; **the endpoint is the
thing to get right.**

**Afterwards**, when a run says a pad `is LIVE and was NOT in the seed list`, that
is the nonce walk working. Add it to `pads` so the next cold start is cheap, and
tell whoever maintains `DEPLOYED.md`.

---

## 3. STARTING IT

The image is `contracts-ark/Dockerfile`, unchanged in every respect except that
it now carries both entrypoints. **Build context is `contracts-ark/`.**

### The invocation this wraps

```sh
ARC_RPC_URL=<keyed endpoint> ARC_KEEPER_STATE=/data/keeper-state.json \
  node tools/keeper/keeper.mjs --send --account arcKeeper
```

Dry run is the default and `--send` is the exception. `--send` with no key source
is a refusal with exit 2, and the entrypoint refuses earlier, before node is
invoked at all.

### A. Railway cron, which is the recommended shape

A service built from `contracts-ark/Dockerfile`, with:

| field | value |
|---|---|
| custom start command | `/app/fee-keeper-entrypoint.sh` |
| cron schedule | `0 * * * *` |
| volume mount path | `/data` |

and these variables:

```
ARC_RPC_URL=<keyed endpoint>          # required; the entrypoint refuses without it
ARC_KEEPER_STATE=/data/keeper-state.json   # this is the default; set it anyway, visibly
FEE_KEEPER_SEND=1                     # omit for a dry run, which is what to deploy first
FEE_KEEPER_ACCOUNT=arcKeeper          # or FEE_KEEPER_KEY_ENV, see §5
```

**With `FEE_KEEPER_INTERVAL` unset the entrypoint runs the keeper once and exits
with its code**, which is exactly what a scheduler wants. That is the reason to
prefer this shape: the 0 / 1 / 2 distinction in §7 reaches an alerting surface for
free, because the platform already records a failed scheduled run.

### B. The loop, for a platform with no scheduler

Same service, same start command, no cron schedule, plus:

```
FEE_KEEPER_INTERVAL=3600
```

**Setting an interval is what selects the loop.** The entrypoint then runs
forever, and nothing outside the container sees an exit code, so monitoring
changes: see §7.B.

A `SIGTERM` is handled. The current run is allowed to finish rather than being
interrupted, which matters once the keeper is armed, and the sleep between runs
is interruptible so a stop is prompt.

### C. A systemd timer, if it is not on Railway

The entrypoint uses paths relative to the working directory and says so if it
cannot find the tool, so it works outside a container unchanged.

```ini
# /etc/systemd/system/argus-fee-keeper.service
[Service]
Type=oneshot
WorkingDirectory=/opt/argus/contracts-ark
Environment=ARC_KEEPER_STATE=/var/lib/argus/keeper-state.json
EnvironmentFile=/etc/argus/fee-keeper.env
ExecStart=/opt/argus/contracts-ark/tools/fee-keeper-entrypoint.sh
```

```ini
# /etc/systemd/system/argus-fee-keeper.timer
[Timer]
OnCalendar=hourly
Persistent=true
[Install]
WantedBy=timers.target
```

`Persistent=true` because a missed run is a missed harvest, and there is no
reason not to take it late.

### Every variable

| variable | default | what it does |
|---|---|---|
| `ARC_RPC_URL` | none | **required.** Checked by the entrypoint, which refuses rather than looping over a usage error forever |
| `ARC_KEEPER_STATE` | `/data/keeper-state.json` | the cache. `keeper.mjs`'s own variable, under its own name |
| `ARC_KEEPER_PADS_JSON` | unset | the whole seed document, validated, written over `tools/keeper/pads.json` at boot. §2 |
| `FEE_KEEPER_INTERVAL` | unset | **unset means one run and exit.** A number of seconds means loop |
| `FEE_KEEPER_SEND` | `0` | `1` arms it. With no key source this is a refusal to start |
| `FEE_KEEPER_ACCOUNT` | unset | a `cast` keystore name |
| `FEE_KEEPER_KEY_ENV` | unset | the **NAME** of the variable holding a private key, never the key |
| `FEE_KEEPER_HOLDERS` | `0` | `1` adds `--holders`. Leave off until a launch has a tracker; §8 |
| `FEE_KEEPER_JSON` | `0` | `1` puts one JSON document on stdout and everything else on stderr |
| `FEE_KEEPER_GAS_BUDGET` | tool default `100` | crank `collect()` at N× its gas cost |
| `FEE_KEEPER_MAX_IDLE` | tool default `21600` | seconds; `KEEPER.md` §7 explains why this is nearly always inert |
| `FEE_KEEPER_MIN_PAYOUT_MULTIPLE` | tool default `2` | pay a holder at N× what paying them costs |
| `FEE_KEEPER_ALERT_AFTER` | `3` | loop mode only: consecutive incomplete runs before `FEE-KEEPER-DEGRADED` |

There is deliberately **no variable that is passed through to the tool as raw
flags.** Every tuning value above is validated as digits before it becomes an
argument, so `--send` cannot arrive as data through a value like `100 --send`.

For the same reason **the entrypoint takes no arguments of its own and refuses if
given any.** `/app/fee-keeper-entrypoint.sh --holders` in a start command would
otherwise be discarded in silence, and a field that reads as configured while
doing nothing is the failure this program exists to remove. Use
`FEE_KEEPER_HOLDERS=1`.

---

## 4. THE VOLUME

**Mount a volume at `/data`.**

The state file holds deployer nonce high-water marks, last-collect blocks, holder
candidate sets and the skip ledger. Every field is re-derivable from chain state,
so **losing it costs nothing but time.** The time is the point:

- the **deployer nonce walk** runs from scratch on every cold start;
- with `--holders` on, a cold scan **pages a token's whole Transfer history at
  10,000 blocks a request**, which is the endpoint's cap;
- and on an ephemeral container, **every run repays that**, forever.

It also costs the `lastCollect` cursors, which is what keeps the bounded 100,000
block search cheap.

The entrypoint checks this and **warns without refusing**, because a missing
volume makes the keeper slow and not wrong, and a keeper that will not start is
worse than one that starts expensively. The check is a real one: it compares the
device id of the state directory against `/`, so a `/data` that exists inside the
container image rather than on a mount is reported rather than assumed good.

```
  state      /data/keeper-state.json
             ⚠ /data is on the same filesystem as /, so no volume is
             mounted there. State will NOT survive a restart and every run
             will repay the cold start. Mount a volume at /data.
```

The file carries **no key material.** `tools/keeper/lib/send.mjs` never writes
one, because signing is delegated to `cast` and this process never sees a key.

---

## 5. THE KEY

**A dedicated hot EOA. Not the deployer, not the treasury, not the creator, and
🔴 NOT THE SWEEPER'S EITHER.** It needs USDC for gas and nothing else.

The sweeper exclusion is new and it is about nonces, not about safety. Two
services signing from ONE address race for the same nonce, and `cast send`
resolves `pending` at broadcast time - so the loser gets `nonce too low`, the
keeper reports a send that failed, and the crank is retried on the next pass for
a reason that has nothing to do with the chain. Racing OTHER people's keepers is
fine and needs no coordination (§8); racing YOURSELF from one key is a
self-inflicted collision with a confusing error message. One EOA per service.

Two ways to give it to the container, and neither puts key material in the node
process:

- **`FEE_KEEPER_ACCOUNT=arcKeeper`**, a `cast` keystore name. Needs the keystore
  in the image or on a mount, so it suits a machine you own more than a container.
- **`FEE_KEEPER_KEY_ENV=ARC_KEEPER_KEY`**, with `ARC_KEEPER_KEY` set separately as
  a secret. 🔴 **It takes the NAME of the variable, never the key.** Signing is
  delegated to `cast`, which reads the value; the keeper never sees it, never logs
  it and never writes it to the state file.

**A stolen keeper key loses only the USDC in that wallet.** Every function it
calls is already permissionless, so a thief gains nothing they did not already
have: any address on Arc can call `collect()`, `syncDeposit()`, `distribute()` and
`distributeDividend()` right now. They cannot take the fees (`treasury` and
`creator` are written once at `initialize` with no setter, and `collect()` takes
no recipient), cannot redirect a holder's payout, cannot touch the position NFT,
and cannot upgrade or pause anything, because nothing in the system has an owner.
`KEEPER.md` §3 checks each of those against the contracts.

**Rotating it: fund a new EOA, change `--account`, abandon the old one.** There is
**no on-chain registration of the keeper anywhere**, so there is nothing to update
in any contract. That is a property of the design rather than an oversight: a
registered keeper would be a permission, and none of these contracts has one.

---

## 6. FUNDING, AND THE THING OPERATORS GET WRONG

Arc's gas token **is** USDC, so the wallet's balance and its costs are the same
asset and there is no price assumption anywhere below.

**Fund with $50. Alert below $10.**

Fifty is about **123 days** of `collect()`-only operation at hourly cadence with
headroom for a gas spike, and small enough that losing the whole balance to a
stolen key is an annoyance rather than an incident.

🔴 **THE WALLET DOES NOT REFILL ITSELF, AND THIS IS THE ASSUMPTION MOST LIKELY TO
BE WRONG.** The keeper harvests fees but receives none of them. `collect()` sends
the quote side to `treasury` and `creator`, both written once at `initialize` with
no setter, and `collect()` takes no recipient argument. **The balance drains
monotonically and somebody has to top it up.** Top it up from any address; the
keeper's wallet is an ordinary EOA and there is nothing to configure.

**Raise it when reward distribution actually starts.** A thousand holders paid
daily is about **$2.50/day** in either reward mode, at which point $50 is under
three weeks.

Measured costs, from real mainnet receipts and `eth_estimateGas` around head
19,498,866 to 19,500,590. These are readings, not properties: quote them with
their head.

| crank | gas | at 25 gwei | at 40 gwei |
|---|---:|---:|---:|
| v3 `collect()`, both legs | 211,613 | $0.00529 | $0.00846 |
| v3 `collect()`, quote leg only | 179,016 | $0.00448 | $0.00716 |
| v4 `collect()`, warm | 101,649 | $0.00254 | $0.00407 |
| v4 `distribute()`, 200 holders, QUOTE | 12,457,960 | $0.311 | $0.498 |
| v3 `distributeDividend()`, 200 holders | 16,606,195 | $0.415 | $0.664 |

### Why hourly is a reasonable start

- **It is cheap.** Hourly `collect()` across both live lockers is **$0.4063/day**
  at 40 gwei, which is $50 lasting four months.
- **It is not the binding constraint on latency anyway.** The default
  `--gas-budget 100` means most ticks decide `hold` and cost nothing on chain; the
  cadence only bounds how soon a *worthwhile* harvest is taken.
- **It is inside what the pad already pays.** A third-party bot cranks the ARCASH
  locker every ~35 minutes and spent 0.0418% of the fees it harvested on gas.
- **It is gentle on the single point of failure.** `rpc.arc-scan.org` sustains
  about 5 requests/second, and the RPC endpoint is the whole product's single
  point of failure. An hourly keeper is not a meaningful share of that.
- **It costs nothing to be wrong in the slow direction.** A keeper outage is a
  latency problem, not a fund-loss problem: fees accrue in the position, holders
  can pay themselves, and anyone can call `collect()`.

**Tune it from the first week of logs**, which say what each pass would have done.
If most runs report `CRANK` the cadence is too slow; if the harvest per crank is
far above the gas-budget threshold every time, it could be faster.

---

## 7. MONITORING: ONE CHECK

```sh
node tools/keeper/keeper.mjs --json > /tmp/keeper.json; echo "exit=$?"
```

🔴 **Exit 0 means every launch was measured. Exit 1 means something could NOT be
measured, even if nothing crashed and nothing was sent. Exit 2 is bad usage** (an
unknown flag, no `ARC_RPC_URL`, `--send` with no key).

**That distinction is the point.** "I looked and there is nothing to do" and "I
could not look" must never print the same way. It failed exactly that way once
inside this tool's own construction: an early version read the endpoint's
rate-limit error as a contract's considered answer and reported **zero pads** for
a deployer that had created three, with a clean report and exit 0.

### A. Under a scheduler (recommended)

**The exit code is the alert.** The entrypoint exits with the keeper's own code,
so a failed scheduled run is a failed run on the platform, and nothing needs to
parse a log.

### B. Under the loop

Nothing outside the container sees an exit code, so the loop prints one instead,
on stderr, once per tick:

```
FEE-KEEPER-RUN exit=0 ok
FEE-KEEPER-RUN exit=1 INCOMPLETE consecutive=2
FEE-KEEPER-DEGRADED consecutive=3 - the keeper has not completed a run in 3 attempts.
```

**Alert on `FEE-KEEPER-DEGRADED`.** A single `exit=1` is usually the endpoint and
usually transient, which is why it does not stop the loop; three in a row is not.
`FEE_KEEPER_ALERT_AFTER` moves the threshold.

**Exit 2 stops the container even in loop mode.** Bad usage never self-heals: a
wrong flag or a missing key is the same wrong on the next tick, and a stopped
service is visible on every platform where an hourly error line is not.

### What else to watch, in order of how much it matters

1. **`problems` non-empty / exit 1.** Anything containing `COULD NOT BE MEASURED`
   is an RPC problem, not a contract problem.
2. **A pad appearing that was not in the seed** (§2).
3. **`HOLDER NOT PAID FOR N DAYS`.** They are not stranded, they can call
   `withdraw()`, but silently declining the same address for two weeks is what
   that line exists to break.
4. **Keeper wallet balance** under $10 (§6).
5. **`rpcRateLimited` climbing.** Either a second instance is sharing the endpoint
   or the endpoint's limit moved.

### What healthy looks like

Exit 0, the pads and launches listed, a `harvest` figure per locker, and either
`CRANK` with a reason like *"harvest is 1568x its gas cost"* or `hold` with
*"harvest is only 11x its gas cost (want 100x…)"*. **Both are healthy.**

### When it stops

**Nothing is on fire.** Fees keep accruing inside the position; they are not
forfeited, decayed or reassigned. Every holder can call `withdraw()` or `claim()`.
Any stranger can call `collect()` and the fees go to the treasury and the creator
exactly as they would have. You have hours to days, not minutes.

If fees are needed moved right now and the keeper will not start:

```sh
cast send <locker> "collect()" --rpc-url $ARC_RPC_URL --account <anything funded>
```

`KEEPER.md` §6 is the symptom table.

---

## 8. THINGS NOT TO CHANGE

🔴 **The `IN_KIND` batch size is 61 and the contract constant says 200. Leave it
at 61.** An in-kind payout transfers the launch token, so
`ArgusV4LaunchToken._update` runs two `SHARE_SYNC_GAS`-capped share updates per
holder inside every payout; the structural ceiling is **290,609 gas per holder**,
and 200 of those need **58,151,360 gas against a 30,000,000 block.** They do not
fit. The largest batch the chain would take is 103; the keeper sizes at 61 and
prints `sized on the STRUCTURAL BOUND` when it does. **200 is observed-safe, not
bound-safe**, and nothing in this document touches batch sizing.

**Do not merge the two programs.** §1.

**`--holders` is no longer pointless, and this paragraph used to say it was.**
It read: "leave it off until there is something to distribute - on Arc today both
live launches report `tracker == address(0)`." That was true of the v3 line and
is still true of it. It stopped being true of the pad on 2026-09-07.

`JOAN`, on the v4 HOOKED pad, is the first launch in this system's history with a
live reward tracker: `dividendBps` 2500, `mode` 1 (QUOTE), `payoutDecimals` 6,
`totalShares` 2.689e26, **25 holders, all readable**. Its splitter allocates a
dividend bucket on every crank and `_fundTracker` delivers it.

So `FEE_KEEPER_HOLDERS=1` now plans real work on the hooked line - but **turn it
on second, not first.** A cold scan pages the whole Transfer history of every
token at 10,000 blocks a request, and on a rate-limited endpoint that is the one
part of this program that fails for reasons of its own: measured on the public
endpoint, a `--holders` run took 54 rate-limits and the holder scan gave up,
which the keeper correctly reported as exit 1 rather than a clean board. Get
`collect()` and `splitter-distribute` running first, then add it.

**Running alongside other keepers is safe and does not need coordinating.** Every
crank is idempotent: `collect()` on an already-harvested position succeeds and
moves nothing, `distribute()` on already-paid holders pays zero at 3,375 gas each,
`ArgusV4HookedSplitter.distribute()` succeeds on nothing and returns `(0,0)`, and
`_payOrPark` zeroes `pending` before it sends, so no double payment is
expressible. **The loser of a race wastes gas, not money.** To stop paying for
races, raise `FEE_KEEPER_GAS_BUDGET` so ours only fires on harvests the others
have left alone.

That is about OTHER PEOPLE'S keepers and it does not extend to sharing a signing
key with your own second service - see §5. Idempotence protects the chain state;
it does nothing about two processes reaching for the same nonce.

---

## 9. FIRST DEPLOY, IN ORDER

1. **Add the new deployer to the seed** (§2). Before anything else.
2. **Deploy with `FEE_KEEPER_SEND` unset**, so the first runs are dry. Read one.
   It should exit 0, list the pads and launches, and print a harvest figure per
   locker.
3. **Confirm the log's first line says `Argus FEE KEEPER starting`.** If it says
   `Ark SWEEPER starting`, the start command did not take.
4. **Confirm the state line does not carry the volume warning** (§4).
5. **Fund the hot EOA with $50** and set the balance alert at $10 (§6).
6. **Arm it**: `FEE_KEEPER_SEND=1` plus a key source. Watch one run.
7. **Wire the alert**: the scheduler's failed-run signal, or
   `FEE-KEEPER-DEGRADED` (§7).
