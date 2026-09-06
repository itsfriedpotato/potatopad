# KEEPER.md — running the Arc fee-distribution keeper

**Subject:** `contracts-ark/tools/keeper/`
**Chain:** Arc mainnet, chain id 5042
**Written:** 2026-09-06, against head ~19,486,000. Every number below was measured
in the run that wrote it; the measurements and their provenance are in
`ARC_KEEPER_REPORT.md`.

This file is written so it works whether the client runs the keeper or we do.
Where the two differ, both are stated.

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
cd ~/Desktop/"Agent Mac"/potatopad-argus-ingest/contracts-ark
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

- hourly cadence, both lockers: **~$0.41/day** at 40 gwei
- the cadence actually observed in the wild (a third party cranks the `ARCASH`
  locker every ~35 minutes): **~$0.33/day**, measured across its 74 real
  transactions

For context, that third-party keeper spent **0.046% of the fees it harvested**.
Gas is not a meaningful cost on this pad.

**Fund it with $50 and alert below $10.** Fifty is roughly four months of
`collect()`-only operation at an hourly cadence with headroom for a gas-price
spike, and it is small enough that losing the whole balance to a stolen key is an
annoyance rather than an incident. Raise it only when reward distribution
actually starts: a tracker with a thousand holders paid daily is 5 batches of 200
a day, about **$2.50/day** at 40 gwei, and then $50 is under three weeks.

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
- **`--max-idle` is a product decision.** Every other number in the tool is a
  measurement.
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

Measured, not assumed. At head 19,481,023 the full `FeesCollected` history of
both live lockers shows:

- `0x337ae649…` has cranked the **ARCASH** locker **74 times** on a fixed ~4,140
  block (~35 minute) interval, most recently minutes before this was written.
- `0x54baabad…` has cranked the **ARGUS** locker **3 times**. Its nonce is 3, so
  those cranks are its entire history on this chain.

**Running ours alongside them is safe and the contracts are why.** Every crank is
idempotent: `collect()` on an already-harvested position succeeds and moves
nothing; `distribute()` on already-paid holders pays zero at 3,375 gas each; and
`_payOrPark` zeroes `pending` before it sends, so no double payment is
expressible. The loser of a race wastes gas, not money — and the keeper
re-simulates immediately before broadcasting to lose as few of them as possible.

If you would rather not pay for the races, raise `--gas-budget` so ours only
fires on harvests the other keepers have left alone.
