# KEEPER.md — running the Arc fee-distribution keeper

**Subject:** `contracts-ark/tools/keeper/`
**Chain:** Arc mainnet, chain id 5042
**Written:** 2026-09-06, against head ~19,486,000. **Revised 2026-09-06** after an
independent audit (`AUDIT_ARC_KEEPER.md`) and the remediation that answered it
(`ARC_KEEPER_REMEDIATION.md`), re-measured at head 19,498,866-19,500,590. Every
number below was measured in one of those two runs, and where a figure moved
between them the later one is used and the movement is stated.

This file is written so it works whether the client runs the keeper or we do.
Where the two differ, both are stated.

🔴 **This file is what the keeper does. `FEE_KEEPER_HOSTING.md` is where it
runs**: the scheduler, the container, the volume, the deploy-day seed step, and
the fact that two different programs in this repository are called "the keeper"
while the shared image's default command is the other one.

---

## 0. THE ONE PARAGRAPH TO READ FIRST

🔴 **The keeper is a convenience, not a custodian.** It never holds anyone's
rewards. It calls functions that are already permissionless — anybody on earth
can call every one of them — and those functions move value from a contract to
the addresses that contract already owes. The only asset the keeper controls is
the gas in its own hot wallet.

**If the keeper is down, nothing is lost and nothing is stuck.** Every holder can
call `withdraw()` or `claim()` on the tracker and pay themselves. Any stranger
can call `collect()` on a fee locker and the fees go to the treasury and the
creator exactly as they would have. Fees keep accruing inside the Uniswap
position while nobody cranks; they are not forfeited, not decayed and not
reassigned. **A keeper outage is a latency problem, not a fund-loss problem.**

That is worth being precise about because the failure it prevents is a phone call
that starts "the keeper has been down for two days, where is the money". The
answer is: in the position, where it has been the whole time, and one transaction
from anybody will move it.

🔴 **One exception to all of that, and it is a DEPLOYMENT decision rather than a
keeper one: [§9, the IN_KIND stranding](#9--the-in_kind-stranding-a-deployment-constraint-on-frozen-contracts).**
If a launch is ever configured with its fee locker's `creator` pointed at its own
reward tracker, that choice is safe in `RewardMode.QUOTE` and **destroys the
creator's half of every fee harvest, permanently, in `RewardMode.IN_KIND`.** The
contracts cannot be fixed - they are frozen and deploying - so the keeper refuses
to crank such a locker and says why. Read §9 before any launch is configured.

---

## 1. WHAT IT ACTUALLY DOES

Four cranks, all permissionless, none of which pays its caller anything:

| call | on | what it does | who gets the money |
|---|---|---|---|
| `collect()` | fee locker (v3 and v4) | harvests the LP position's accrued swap fees | quote side split treasury/creator by the locker's immutable `treasuryBps`; token side **burned** to `0x…dEaD` |
| `syncDeposit()` | v4 reward tracker | accounts quote that arrived by a native send, which makes no ERC-20 call to observe | nobody — it makes value *payable* that was previously invisible |
| `distribute(address[])` | v4 reward tracker | pays a batch of holders | the holders |
| `distributeDividend(address[])` | v3 dividend tracker | the same, on the v3 line | the holders |

It does **not** call `swapBack()`, `dispatch()`, `executeBurn()` or `burnSlice()`.
Those belong to `tools/sweep.mjs`, they carry slippage parameters, and mixing the
two tools' scopes would put a swap behind a keeper whose job is bookkeeping.

**Every action is simulated with `eth_call` against live state before it is
priced, and priced with `eth_estimateGas` before it is sent.** Nothing is
blind-called. A `collect()` with nothing accrued *succeeds*, so a loop that calls
everything on a timer burns gas achieving nothing and looks healthy doing it.

---

## 2. RUNNING IT

```sh
# from the repository root, whatever it is called in your checkout
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org

# the default. Reports what it WOULD do. Sends nothing, on any network.
node tools/keeper/keeper.mjs

# machine-readable, one JSON document on stdout
node tools/keeper/keeper.mjs --json

# include holder-reward planning (slow on a cold cache: it pages the whole of a
# token's Transfer history at 10,000 blocks a request)
node tools/keeper/keeper.mjs --holders

# THE ONLY FORM THAT TRANSACTS
node tools/keeper/keeper.mjs --send --account arcKeeper
```

**Dry run is the default and `--send` is the exception.** `--send` without a key
source is a hard refusal, not a quiet no-op — because "armed but keyless" would
print exactly what a dry run prints, and two states with one output is how an
operator believes a keeper is working when it is not.

`--key VARNAME` takes the **name** of an environment variable, never the value.
Signing is delegated to `cast`; this process never sees key material and never
writes it to the state file. The RPC URL is printed as `"$ARC_RPC_URL"` rather
than as its value, because a keyed endpoint carries its credential in the path
and redacting the private key while logging the RPC key redacts nothing.

### Options that change behaviour

| flag | default | what it decides |
|---|---|---|
| `--gas-budget N` | `100` | crank `collect()` when the harvest is at least N× its gas cost. 100 means a 1% gas budget. |
| `--max-idle SECONDS` | `21600` (6h) | crank an idle locker even under that threshold, provided the harvest still clears 2× its cost. **This is the only number in the tool that is a product decision rather than a measurement.** |
| `--min-payout-multiple N` | `2` | pay a holder only when they are owed at least N× what paying them costs |
| `--state FILE` | `tools/keeper/state.json` | the cache: deployer nonce high-water marks, last-collect blocks, holder candidate sets, the skip ledger |
| `--keeper-address ADDR` | none | the **public** address of the key the Safe accepted on Portal #7's `ArgusKeeperForwarder`. Never a private key. Without it a conversion is measured and reported but never planned, because there is no account to simulate the send from. |
| `--convert-slippage BPS` | `100` | how far under the reference price a conversion's `minOut` may settle, **on top of** the pool fee and the quote's own sell surcharge, which are arithmetic and not tolerance |
| `--convert-stuck-after SECONDS` | `86400` (24h) | report a Portal #7 conversion queue that has gone this long with no successful conversion |

### Running it on a schedule

🔴 **It is single-shot. There is no `--loop`, no `--interval` and no
`setInterval` anywhere in it, so something outside it has to decide the cadence.**
That is deliberate on a tool whose job is bookkeeping, and it means the keeper
does nothing at all until it is scheduled. Fees then accrue inside the position
indefinitely and the pad looks like one whose fee mechanism does not work.

`tools/fee-keeper-entrypoint.sh` is the wrapper that schedules it, in the same
container image as the sweeper but under a different start command. It defaults
to one run and the keeper's own exit code, so a scheduler sees 0, 1 or 2; setting
`FEE_KEEPER_INTERVAL` makes it loop instead for a platform that has none.
**`FEE_KEEPER_HOSTING.md` is the runbook**, and it leads with the step that fails
silently: the new deploy's deployer must be added to `pads.json` on the day.

---

## 3. THE KEY: WHAT IT CAN AND CANNOT DO IF STOLEN

Use a **dedicated hot wallet**. Not the deployer, not the treasury, not the
creator. It needs USDC for gas and nothing else.

**What a thief with this key gains.** Nothing they did not already have. Every
function the keeper calls is permissionless: any address on Arc can call
`collect()`, `syncDeposit()`, `distribute()` and `distributeDividend()` right
now, without a key of ours. Stealing the keeper's key buys the ability to do the
keeper's job.

**What they cannot do, checked against the contracts rather than assumed:**

- **They cannot take the fees.** `ArgusFeeLocker`/`ArgusV4FeeLocker` send the
  quote side to `treasury` and `creator`, both written once at `initialize` with
  no setter anywhere in either contract. `collect()` takes no arguments and has
  no recipient parameter.
- **They cannot redirect a holder's payout.** `distribute(address[])` and
  `withdrawFor(address)` pay the holder named in the argument. `claim()` and
  `claimTo(destination)` move only `msg.sender`'s own settled balance, and the
  keeper has none. On the v3 line `claim(address user)` pays `user`, not the
  caller — checked, because the signature invites the opposite assumption.
- **They cannot touch the LP position.** Both lockers hold the position NFT and
  neither has a rescue, a withdraw, an owner or an approval path. `bindPosition`
  is portal-only and one-shot.
- **They cannot upgrade or reconfigure anything.** No pad, locker, tracker or
  token in this system has an owner, a pause or an upgrade path.
- **They cannot move the keeper's balance into a tracker.** `deposit(amount)`
  pulls with `transferFrom`, which needs an allowance. The keeper grants none.

**So the entire loss from a stolen keeper key is the USDC sitting in the keeper's
own wallet**, which is why section 4 says to keep that small. The second cost is
nuisance: a thief can spend that balance cranking, which is annoying and cheap
to fix — rotate to a new address and update `--account`.

---

## 4. FUNDING: HOW MUCH USDC, AND AT WHAT BURN RATE

Arc's gas token **is** USDC, so the keeper's balance and its costs are the same
asset and there is no price assumption anywhere in this section.

**Measured cost per crank** (real mainnet receipts and `eth_estimateGas`, not
estimates):

| crank | gas | at 25 gwei | at 40 gwei |
|---|---:|---:|---:|
| v3 `collect()`, both legs | 211,613 | $0.00529 | $0.00846 |
| v3 `collect()`, quote leg only | 179,016 | $0.00448 | $0.00716 |
| v4 `collect()`, warm, real launch token | 101,649 | $0.00254 | $0.00407 |
| v4 `distribute()` of 200 holders, QUOTE | 12,457,960 | $0.311 | $0.498 |
| v3 `distributeDividend()` of 200 holders | 16,606,195 | $0.415 | $0.664 |

**Burn rate.** With the two launches live on Arc today and nothing but `collect()`
to do:

- hourly cadence, both lockers: **$0.4063/day** at 40 gwei (2 x 24 x $0.008464)
- the cadence actually observed in the wild (a third party cranks the `ARCASH`
  locker every ~35 minutes): **$0.2676/day** - its **78** real transactions cost
  **0.5832 USDC** across a 2.18-day span, re-measured at head 19,498,866

For context, that third-party keeper spent **0.0418% of the fees it harvested**
(0.5832 USDC of gas against 1,394.76 USDC harvested). The `ARGUS` keeper spent
**0.0117%**. Gas is not a meaningful cost on this pad.

⚠️ **These are moving numbers and should be quoted with their head.** The same
figure has been measured three times at three heads - 74 cranks, then 76, then 78
- because that keeper is still running. Anything here of the form "N cranks" is a
reading, not a property.

**Fund it with $50 and alert below $10.** Fifty is **123 days** - four months - of
`collect()`-only operation at an hourly cadence with headroom for a gas-price
spike, and it is small enough that losing the whole balance to a stolen key is an
annoyance rather than an incident. Raise it only when reward distribution actually
starts: a tracker with a thousand holders paid daily is

| mode | batches | batch size | cost/day at 40 gwei |
|---|---:|---:|---:|
| `QUOTE` | 5 | 200 | **$2.49** |
| `IN_KIND` | **17** | **61** | **$2.51** |

and then $50 is under three weeks either way.

🔴 **THE IN_KIND BATCH SIZE IS 61, NOT 200, AND THE CONTRACT CONSTANT WILL TELL
YOU 200.** `MAX_BATCH` is 200 on both trackers and that is a safe size in `QUOTE`.
It is **not** a safe size in `IN_KIND`: an in-kind payout transfers the launch
token, so `ArgusV4LaunchToken._update` runs two `SHARE_SYNC_GAS`-capped share
updates inside every single payout, and the **structural ceiling is 290,609 gas a
holder** - measured in `test/fork/KeeperInKindBound.t.sol` against a tracker built
to burn every drop of gas it is handed. Two hundred of those need **58,151,360
gas against a 30,000,000 block: they do not fit.** The largest batch the chain
would take is **103**; the keeper sizes at **61**, which is the 60% courtesy
budget. It prints `sized on the STRUCTURAL BOUND` when it does.

200 is safe in practice today, because `setShare`'s work is fixed and no holder
can inflate it. It is **observed-safe, not bound-safe**, and the difference is the
whole of finding F-9.

🔴 **THE WALLET DOES NOT REFILL ITSELF, AND THAT IS THE ASSUMPTION AN OPERATOR IS
MOST LIKELY TO GET WRONG.** The keeper harvests fees and receives none of them:
`collect()` sends the quote side to `treasury` and `creator`, both written once at
`initialize` with no setter, and it takes no recipient argument. The balance
drains monotonically and somebody has to top it up, which is what the $10 alert
is for.

Top it up from any address. There is nothing to configure — the keeper's wallet
is an ordinary EOA.

---

## 5. WHAT TO MONITOR

**One check covers most of it: run the keeper in dry-run mode and look at the
exit code.**

```sh
node tools/keeper/keeper.mjs --json > /tmp/keeper.json; echo "exit=$?"
```

🔴 **Exit 0 means every launch was measured. Exit 1 means something could not
be measured — even if nothing was sent and nothing crashed. Exit 2 is bad usage
(an unknown flag, no `ARC_RPC_URL`, `--send` with no key).** That distinction is
the whole point: "I looked and there is nothing to do" and "I could not look"
must never print the same way. It hid inside this tool's own construction — an
early version treated the endpoint's rate-limit error as a contract's considered
answer and reported *zero pads* for a deployer that has created three, with a
clean report and exit 0.

Watch these, in order of how much they matter:

1. **`problems` non-empty / exit 1.** Read the list. Anything containing "COULD
   NOT BE MEASURED" is an endpoint or RPC problem, not a contract problem.
2. **A pad appearing that was not in the seed.** The report says
   `is LIVE and was NOT in the seed list`. That is the keeper doing its job —
   it found a pad from the deployer's nonce sequence that no file in this
   repository names. Add it to `tools/keeper/pads.json` so the next cold start
   is cheap, and tell whoever maintains `DEPLOYED.md`.
3. **`HOLDER NOT PAID FOR N DAYS`.** A holder the keeper has declined on every
   tick for two weeks. They are not stranded — they can call `withdraw()` — but
   two weeks of declining the same address without saying so is exactly the
   silence this line exists to break.
4. **Keeper wallet balance** below the alert threshold in section 4.
5. **`rpcRateLimited` climbing.** `rpc.arc-scan.org` sustains 5 requests/second
   (measured; 6.6/s costs 3.3% of requests, 9.9/s costs 29%). The pacer is set to
   200 ms. A rising count means either a second keeper instance is sharing the
   endpoint or the endpoint's limit moved.

**What "working" looks like.** A dry run that exits 0, lists three pads and two
launches, prints a `harvest` figure for each locker, and either says `CRANK`
with a reason like `harvest is 1568x its gas cost` or `hold` with a reason like
`harvest is only 11x its gas cost (want 100x…)`. Both are healthy. An armed run
additionally prints a transaction hash per action.

---

## 6. WHAT TO DO WHEN IT STOPS

**First, nothing is on fire.** Re-read section 0. Fees accrue safely in the
position and holders can pay themselves. You have hours to days, not minutes.

| symptom | what it means | what to do |
|---|---|---|
| exit 1, problems say `COULD NOT BE MEASURED` | the RPC endpoint gave up after 5 retries | try an alternate endpoint (`foundry.toml` lists `https://arc-mainnet-rpc.baracat.meme` and an Infura path). **Never** `rpc.labsapis.com` — it returns malformed JSON |
| exit 1, `rate limiting` in the problems | too many requests | raise the pacer: `new Rpc(url, {minIntervalMs: 300})`, or stop the second instance |
| `cast: command not found` | foundry is not on PATH for the service user | install foundry, or run under a shell that has it |
| `transaction REVERTED` | a crank that simulated clean failed on chain | almost always a race — another keeper did the work between the simulation and the send. Harmless, and it costs the gas. If it repeats every run, read the revert reason in the problem line |
| `--send was passed but there is no key source` (exit **2**) | the keystore name or env var is wrong | `cast wallet list` to check the keystore name |
| the keeper has been off for a week | nothing | just start it. The first run harvests everything that accrued |
| you need fees moved RIGHT NOW and the keeper will not start | — | `cast send <locker> "collect()" --rpc-url $ARC_RPC_URL --account <anything funded>`. It is permissionless; any funded address will do |

**Rotating the key.** Fund a new EOA, change `--account`, and abandon the old
one. There is no on-chain registration of the keeper anywhere, so there is
nothing to update in any contract. That is a property of the design, not an
oversight: a registered keeper would be a permission, and none of these contracts
has one.

---

## 7. THE LIMITS, STATED

- **A pad deployed by an address not in `tools/keeper/pads.json`'s `deployers`
  list is invisible.** A keeper cannot scan a whole chain per tick; something has
  to be the root. The root chosen here is the *deployer*, because a deployer is
  stable across redeployments and a pad is exactly the thing that changes. The
  seed file and its provenance are printed on every run so the limit is visible
  rather than assumed.
- **The `collect()` trigger reads the QUOTE leg only.** A harvest can return zero
  quote and a real token amount, which `collect()` burns — value that accrues to
  every holder. The keeper does not price the token leg and will not pretend to;
  it prints the amount beside the refusal so a human can override.
- **`--max-idle` is a product decision — and the keeper now prints the band in
  which it decides anything, which is the honest form of that sentence.** The
  trigger's own shape bounds it: `--max-idle` can only change an outcome while
  the pending harvest sits in `[2C, 100C)`, which divided by the idle window is a
  statement about the launch's accrual rate. At the measured live v3 collect cost
  and the default 6 h, that band is **$0.0028–$0.1394 of accrual per hour** at 40
  gwei. **Both live launches on Arc are 58x and 191x above it, so `--max-idle` is
  inert on everything currently deployed** and would stay inert if it were set to
  six minutes or six days. It binds only on a launch earning under about
  $0.14/hour — a near-dead pad. And the cost of getting it wrong is bounded: a
  stale crank fires only at ≥2x its cost, at most 4 per locker per day at 6 h,
  so **at most $0.0335 per locker per day** at 40 gwei. The keeper prints the
  band, the launch's own measured accrual rate, and the multiple it sits above
  the band, on every locker, every run.
- **The last-collect search is bounded to 100,000 blocks (~14 hours).** Outside
  that window the keeper reports the time as unknown, and unknown *disables* the
  staleness branch rather than defaulting it to "very stale" — a default there
  would crank every locker on every cold start, which is the trigger firing on
  the instrument's blind spot instead of on the chain.
- **On Arc today there is nothing to distribute.** Both live launches report
  `tracker == address(0)`; neither cloned one, because both launched with
  `dividendBps = 0`. The reward-distribution half of this keeper has **zero real
  instances** and is exercised by tests alone. See `ARC_KEEPER_REPORT.md` §1.

---

## 8. TWO KEEPERS ARE ALREADY RUNNING ON THIS PAD

Measured, not assumed. Re-measured at head **19,498,866** across the full
`FeesCollected` history of both live lockers, from each locker's birth block:

| locker | collects | callers | last |
|---|---:|---|---:|
| ARGUS `0x52aecd78…` | **10** | 6 x `0x7d613c63…` (deployer), 3 x `0x54baabad…`, 1 x `0x934dea9a…` (treasury) | 19,473,469 |
| ARCASH `0x0cdd2ef3…` | **78** | **all 78 by `0x337ae649…`**, p50 interval 4,148 blocks (35.0 min) | 19,497,072 |

- `0x54baabad…` has nonce 3, so its three ARGUS cranks are its entire history on
  this chain.
- `0x337ae649…` is a running bot and **it is still running**: 74 at the build's
  head, 76 at the audit's, 78 at this one. Quote the head with the count.

⚠️ **Five of those 78 ARCASH cranks harvested ZERO quote, not two.** Two harvested
nothing on either leg (115,622 gas each, blocks 19,153,346 and 19,206,915); three
more harvested zero quote while burning **36,031 / 12,416 / 33,935 real tokens**.
Five is the number that characterises the keeper's own `value === 0` refusal,
because that refusal is **quote-only** - and those three are exactly the case it
names precisely rather than conflating: *no QUOTE accrued is not nothing accrued.*

**Running ours alongside them is safe and the contracts are why.** Every crank is
idempotent: `collect()` on an already-harvested position succeeds and moves
nothing; `distribute()` on already-paid holders pays zero at 3,375 gas each; and
`_payOrPark` zeroes `pending` before it sends, so no double payment is
expressible. The loser of a race wastes gas, not money — and the keeper
re-simulates immediately before broadcasting to lose as few of them as possible.

If you would rather not pay for the races, raise `--gas-budget` so ours only
fires on harvests the other keepers have left alone.

---

## 9. 🔴 THE `IN_KIND` STRANDING — A DEPLOYMENT CONSTRAINT ON FROZEN CONTRACTS

**This is not a keeper setting, a runbook step, or something an operator can fix
after the fact. It is a choice made once, at launch configuration, that cannot be
undone by anybody, ever.** It is written here rather than only in a report because
this is the file somebody reads before they configure a launch.

### 9.0 🔴 WHICH LINE THIS SECTION IS ABOUT — the scope, stated, because it was not

**Everything from §9.1 to §9.7 is about the HOOKLESS line: `ArgusV4Portal`,
`ArgusV4FeeLocker`, `ArgusV4RewardTracker`.** That is the line whose locker holds
a `creator` field and splits a quote harvest between two addresses. It was
written when that was the only line there was, and it does not say so anywhere —
which is how a reader on the hooked line ends up asking whether it applies to
them.

⚠️ **The hooked sources are not on this branch.** `arc-chain`'s `src/` holds ten
contracts and none of them is `ArgusV4Hooked*` — that line lives on
`feat/v4-hooked-line` and its descendants. Every hooked line number below is
cited at `e714387` (`measure/in-kind-stranding`), which is the commit the
measurement was taken at; check them there, not here, and re-check them if that
file moves.

**On the HOOKED line the state §9.1 describes is not merely absent — it is
unreachable through `launch()`, and the reason is structural rather than a check
somebody added.** Three facts, each read off the source:

| | evidence |
|---|---|
| the caller cannot name a creator | `V4HookedLaunchParams` has **nine** fields — two strings, a supply, an FDV, a tax and the four slider weights (`ArgusV4HookedPortal.sol:32-49`). **Not one of them is an address.** |
| there is one write to the field | `creator = cfg.creator`, `ArgusV4HookedSplitter.sol:563`. The only other mention of `cfg.creator` in that file is the zero-address check at `:542`. There is no setter and no re-initialize |
| and the struct that feeds it is hardcoded | `SplitterConfig` is constructed in exactly one place, `ArgusV4HookedPortal._initSplitter`, with `creator: msg.sender` (`:763`). The `Launch` record at `:927` takes `msg.sender` too |

So the hooked creator is **derived, never supplied**, and a reward tracker cannot
be `msg.sender` of anything: it is a `Clones.clone` address with no key, its
whole external surface takes no call target, and the launch's own tracker does
not exist until midway through the transaction whose caller it would have to have
been. **Measured as well as read** — `MEASURE_IN_KIND_STRANDING.md` drives it
through `launch()` in tests `A1`–`A4` and `B1`–`B3`, with `A2` pranking a
contract caller so the result is a statement about `msg.sender` and not about
`tx.origin`, and constructs the state deliberately in `C1`/`C2` to show the
instrument works. Its verdict — **UNREACHABLE ON THE HOOKED LINE** — is about
this trap and this trap only.

🔴 **That is not a claim that the hooked line cannot destroy a creator share.**
It can, today, with no cheatcode, by a different route and a different mechanism.
**See §9.8, which applies to BOTH lines.**

### 9.1 The one-sentence version

> **A fee locker whose `creator` is a reward tracker funds holder rewards in
> `RewardMode.QUOTE` and permanently destroys the creator's share of every fee
> harvest in `RewardMode.IN_KIND`.**

### 9.2 Where the idea comes from, so it is clear this is a live risk

`ARC_KEEPER_REPORT.md` §10.5 observed — correctly, and without proposing it —
that a launch whose locker `creator` was its own reward tracker would route the
creator's half of every LP-fee harvest into holder rewards. On the v4 line
nothing else funds a tracker at all, so **this is the obvious fix somebody will
reach for**, and it is the reason this section exists. Driven on a fork against
the real contracts, it works exactly as described **in QUOTE mode**: the push
lands rather than parking, `syncDeposit()` returns exactly the creator's share,
the accumulator advances, and a holder calling `withdraw()` is paid.

### 9.3 What happens in `IN_KIND`, mechanism by mechanism

| step | contract | what happens |
|---|---|---|
| 1 | `ArgusV4FeeLocker.collect()` | splits the quote side; pushes the creator's share to `creator` with a 100,000-gas stipend |
| 2 | `ArgusV4RewardTracker.receive()` | **REVERTS** — `if (mode != RewardMode.QUOTE) revert NativeNotThePayoutAsset();` (`:767`). Correctly: native is not its payout asset |
| 3 | `ArgusV4FeeLocker._push` | never reverts, by design. The whole creator share parks in `claimableNative18[tracker]` |
| 4 | `ArgusV4FeeLocker.claim()` | pays **`msg.sender`** and nobody else |
| 5 | the tracker | has **no call path that can ever reach `claim()`**. Its only external calls are `transfer`/`transferFrom` against a `payoutAsset` fixed at `initialize`, plus one `totalSupply` staticcall |
| 6 | `ArgusV4FeeLocker.creator` | written once at `:388`. **There is no setter anywhere in the contract** |

### 9.4 What "permanently" means concretely

It does not mean "hard to recover", "needs governance", or "needs an upgrade".
There is **no owner, no pause, no upgrade path, no rescue and no sweep** on any
contract in this system. The money sits in a mapping on the locker, addressed to
a contract that cannot call the only function that would release it.

**Every creator share of every harvest, for the life of the launch, unreachable
by anyone including the creator, the treasury, the deployer and us.** The
treasury's share is unaffected and arrives normally, which is what makes this
quiet: the locker keeps working, the token keeps trading, the treasury keeps
being paid, and one of the two recipients silently receives nothing.

### 9.5 What a creator or operator must never do

- ❌ **Never point a fee locker's `creator` at a reward tracker whose mode is
  `IN_KIND`.** Not at launch, not through a helper contract, not by accident.
- ❌ **Never assume the mode can be changed afterwards to rescue it.** `mode` is
  set at `initialize` and there is no setter. Changing the config registry
  afterwards affects the NEXT launch, not this one.
- ❌ **Never treat a rising `claimableNative18[tracker]` as "rewards waiting to be
  cranked".** On an IN_KIND tracker that number is the running total of what has
  already been destroyed.
- ✅ **If holder rewards are wanted from LP fees, use `RewardMode.QUOTE`.** That
  is the mode the funding route works in, and it is proven on a fork.
- ✅ **If `IN_KIND` is wanted, fund the tracker with the launch token** — a plain
  `transfer` to the tracker followed by `syncDeposit()` — and leave the locker's
  `creator` as an ordinary wallet.

### 9.6 What the keeper does about it

**It refuses, loudly, and it names the amount.** On every locker it reads
`creator()`; if that address has code it probes it for `mode()` **and**
`payoutAsset()` (two-sided, so an ordinary contract is not misread as a tracker).
Then:

| what it finds | what the keeper does |
|---|---|
| an EOA | nothing. The common case, and silent |
| a contract that is not a tracker | reports the route, does not refuse |
| a tracker in `QUOTE` | reports the route as a funding path, cranks normally |
| **a tracker in `IN_KIND` or `NONE`** | **refuses to crank `collect()`, records a problem, exits 1, and prints how much is already parked** |

🔴 **The refusal is not free and the keeper says so.** A `collect()` also delivers
the treasury's share, so declining withholds that too. Cranking is permissionless,
so anyone can still do it by hand — each crank pays the treasury and destroys the
creator share. **That trade belongs to an operator, not to a keeper**, so the
keeper stops and names it rather than quietly choosing either way.

⚠️ **CORRECTION, 2026-09-06 — until this date the refusal above could not fire,
and this paragraph said it could.** The probe sent **`rewardMode()`**, which is a
getter on `ArgusV4LaunchToken` (`:183`) and **does not exist on the tracker** —
the tracker declares `RewardMode public mode` (`ArgusV4RewardTracker.sol:211`),
so its getter is `mode()`. Selectors, off the compiled artifacts:

```
ArgusV4RewardTracker : mode() 0x295a5212 · payoutAsset() 0x3eac5251 · NO rewardMode()
ArgusV4LaunchToken   : rewardMode() 0x978c51a5 · NO payoutAsset() · NO mode()
```

The tracker has a `receive()` and **no `fallback()`**, so an unknown selector
**reverts**. The two-sided test therefore failed on every *real* tracker and the
keeper took the branch that does **not** refuse — `route: "contract"`,
`strands: false`, *"is not a reward tracker"*. **A guard that answers "no" about
its own subject is worse than an absent guard, because the runbook promised it.**

**Fixed** in `lib/plan.mjs` (`SEL.trackerMode`, `lib/abi.mjs`), and the reason it
survived is worth more than the fix: **the test suite exercised this path against
a hand-written mock that answered `rewardMode()`** — a fake standing for a
contract it did not resemble, which kept four tests, one mutant and one review
green over a dead instrument. The mock is now **derived from
`out/ArgusV4RewardTracker.sol/ArgusV4RewardTracker.json`** and can only answer
selectors the real contract answers. Two mutants restore the pre-fix line and are
required to turn the refusal red (`M26`, `M27` in `tools/keeper/prove-guards.mjs`).
Full account: `REMEDIATE_KEEPER_IN_KIND_REFUSAL.md`.

⚠️ **`RewardMode.NONE` in the table above cannot occur on an initialized
tracker** — `ArgusV4RewardTracker.initialize:342` reverts `RewardsDisabled()`. The
branch is kept, and annotated in the source, because what *can* answer `mode() == 0`
is a tracker-shaped contract that is not an initialized tracker, and refusing
there is the conservative answer as well.

### 9.7 The client decision this leaves open

**Nothing in this repository can fix this, and nothing needs to be fixed for the
8 September deploy** — the trap is only reachable if somebody configures a launch
into it, and today's v4 Portal cannot: `ArgusV4Portal._deployParts:622` sets the
locker's `creator = msg.sender` and `V4LaunchParams` has no creator field at all.

**It becomes reachable the moment the Portal takes a creator address** — which is
finding **F-2** in the audit, is the fix the v3 line already shipped on
2026-09-03, and is a change worth making for unrelated reasons. If that change is
made, **the QUOTE-only gate belongs in the Portal, in the same edit, not in this
runbook.** A constraint that depends on somebody having read a markdown file is
not a constraint.

---

### 9.8 🔴 A CREATOR CONTRACT WITH NO `receive()` LOSES ITS SHARE PERMANENTLY — and this one IS reachable today

**Different trap, same money, and every mitigation above misses it.** §9.1–§9.7
are about a tracker in the creator slot, which nobody can reach on either line.
**This one needs no tracker, no cheatcode and no unusual configuration: it is a
creator who launches from a contract that cannot accept native.** A multisig
without a payable fallback, a factory, a vesting wrapper, a bot — anything whose
Solidity has no `receive()` and no payable `fallback()`.

**The sequence, and each step is a line you can go and read:**

1. The creator launches from a contract. Both Portals derive the creator from
   `msg.sender` (§9.0), so **the contract becomes the creator** — that is not a
   mistake in the pad, it is the pad doing exactly what it was asked.
2. A harvest is cranked. The creator's share is pushed with a stipended
   `to.call{value: …, gas: 100_000}("")` — `ArgusV4FeeLocker.sol:577`,
   `PUSH_GAS_STIPEND` at `:237`.
3. **The call finds no `receive()` and fails.** The push **never reverts, by
   design** (`:574-584`): the whole creator share is written to
   `claimableNative18[creator]` and the crank carries on. The treasury is paid
   normally. Nothing anywhere reports a problem.
4. **`claim()` does not rescue it.** `ArgusV4FeeLocker.claim()` (`:648-657`) pays
   `msg.sender.call{value: …}` at **full gas** and reverts `NativeTransferFailed()`
   on the *same absence*. The revert undoes the zeroing, so the balance stays
   parked and the caller has bought nothing but gas.

**The pull-only exit that rescues every other parked balance on this contract
does not rescue this one.** There is no owner, no sweep and no setter, so once
this creator is in the field, nothing recovers it. This is the same shape on the
hooked line — its `claim()` is the same full-gas `msg.sender.call{value:}` and
reverts `TransferFailed()`.

**MEASURED, on the hooked line, through `launch()` with no cheatcode**
(`MEASURE_IN_KIND_STRANDING.md` §5, tests `F1`/`F2`):

| | usdc6 |
|---|---|
| `F1` — creator contract with **no** `receive()`: parked, unrecoverable | **1,172,286** |
| `F2` — the control, identical shape **with** a `receive()`: paid in full | **1,172,286** |

Same pot to the wei, the whole of it lost on one side and the whole of it
delivered on the other, with `claim()`'s revert selector asserted rather than
assumed. On the hookless locker the parking half is driven too (`C3`), and step 4
above is read from `ArgusV4FeeLocker.claim():653` rather than driven — stated
here so the difference is not glossed.

🔴 **NO CONTRACT CHANGE IS PROPOSED, AND THAT IS A POSITION, NOT AN OMISSION.**
A Portal cannot tell a creator contract that will never be able to receive from
one that can without **sending it value**, which a launch transaction has none of
to send. And unlike §9.1's trap, **this is self-selected: the creator chose the
address.** It is the creator's own money, going to the creator's own contract, at
the creator's own instruction. That makes it a thing to *say* to creators, not a
thing to forbid them.

**So it is copy, in three places, and this is one of them:**

- ✅ **Launch from a wallet, or from a contract with a `receive() external payable`.**
- ❌ **Never launch from a contract you have not checked can accept native.** Not a
  multisig you have not read, not a proxy, not a script's helper.
- ⚠️ **A rising `claimableNative18[creator]` on a contract creator is not a queue —
  it is the running total of what has already been lost.** Do not tell a creator
  to "just call `claim()`"; on this address it reverts.

**The keeper does not refuse this and should not be asked to.** Its creator-route
probe (§9.6) answers a *tracker-shaped* question, and a tracker-shaped predicate
cannot see this at all — the address is an ordinary contract, correctly reported
as `route: "contract"`, which the probe explicitly says is not a check on whether
it can receive native. Refusing every contract creator would stop the keeper on
legitimate launches, and it would still not recover a wei.

---

## 10. 🔴 PORTAL #7: THE CONVERSION CRANK IS NOT A CONVENIENCE

Everything else in this file is a latency story: switch the keeper off and
holders claim for themselves, `collect()` is permissionless, nothing is lost.
**Portal #7's conversion is different and it is the one crank whose absence
changes who gets paid.**

On a #7 launch whose quote is not keep-listed, the splitter QUEUES the treasury,
creator and dividend shares in the launch's own quote and pays nobody until a
keeper converts them to USDC. `convert` is **keeper-only** — the launch froze the
Safe's `ArgusKeeperForwarder` as its keeper — so no stranger can do it by hand.
After `STALE_AFTER` (seven days, read per launch) `releaseStale()` becomes
permissionless and pays the treasury and the creator **in kind** and folds the
holders' share into liquidity principal, which SPEC_PORTAL7 §3.4 says is mostly
parked for good. **No holder ever receives that share.**

So: **a live conversion keeper is a deploy gate for any non-USDC quote on #7,**
not a follow-up.

**What the keeper does.**

- Reads each #7 launch's payout asset off its splitter (`converts()`,
  `trackerPayoutAsset()`) rather than off record word 10, which is the POOL's
  pairing and stays ARGUS on a launch that pays USDC.
- Plans `forwarder.convert(splitter, amountIn, minOut)` — never the splitter
  directly, which is refused at the last step before a transaction is built.
- Sizes `amountIn` to what the ROUTE has left this window, not what one launch
  has left: several launches can share one pool, and the ceiling exists to bound
  how far one hour of conversions moves its price. Launches are ordered by how
  near each is to its own `releaseStale` deadline, then by the oldest queue.
- Derives `minOut` from the accepted reference price less the quote's own sell
  surcharge, the pool fee, and `--convert-slippage`. Checked against the real
  measurement: at the ARGUS route's whole ceiling (280,000 ARGUS, SPEC §6.3 M2)
  the default returns 366.70 USDC against the 368.56 the pool actually paid.
- **Refuses to send `minOut` 0 under any circumstance.** That is what a stolen
  key passes; without an accepted price nothing is planned at all.
- Treats `convert` returning `(0,0)` as a FAILURE. The splitter catches every
  converter revert, emits `ConversionFailed` and returns zeros **at status 1**,
  so a receipt's status byte proves nothing and `Converted` is read instead.

**What an operator must do.**

1. Give the keeper `--keeper-address` — the **public** address of a key the Safe
   has accepted on the forwarder. Without it every conversion is measured and
   reported and none is planned, which the report says on the row.
2. Have the Safe run `setKeeper(<that address>, true)`. It is instant and reaches
   every live launch; rotation adds the new key before refusing the old one.
3. Watch for `🔴 CONVERSION STUCK`. It fires after `--convert-stuck-after` (24h
   by default) on any non-dust queue with no successful conversion, and it prints
   the `releaseStale` date. That is six days of warning before the fallback pays
   the same money out in kind.

**The Safe's off switch.** Accepting no key stops every live launch's conversions
at once. That is a real lever and it has a cost: seven days later, each launch's
queue is releasable in kind by anybody.
