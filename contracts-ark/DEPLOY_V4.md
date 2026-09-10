# Deploying the Argus v4 launchpad to Arc mainnet

**Scope: Arc mainnet, chain 5042, the v4 line only.** The Robinhood side is out
of scope and nothing here applies to it. The v3 tax line already deployed on Arc
is a *different product* and is not touched by anything below.

This is written for whoever is running the deploy. **It assumes you have read
none of the audit documents.** Everything you need is here; the pointers to
those documents are for afterwards, not before.

---

## 0. Read this page before you read the commands

You are deploying **five contracts that can never be corrected.** Not "hard to
correct" — there is no owner, no pause, no upgrade path and no setter anywhere in
the set. Eight different setter spellings were probed against a live launched
token and none of them exists. If one of the addresses below is wrong, the fix is
to deploy five new contracts and abandon every token launched from the old ones.

**Three of the four ways to get it wrong do not announce themselves.** The
deploy succeeds, the launch succeeds, the token looks correct in a block
explorer, and the damage is only visible much later — in the reward denominator,
or in a rewards system that quietly pays nobody. That is the whole reason this
document and the preflight exist.

The protection is layered, and **each layer catches something the one before it
cannot:**

| step | what it proves | cost |
|---|---|---|
| 4 — fork rehearsal | the deploy sequence and every assertion work against real Arc state | free |
| 5 — the broadcast | nine assertions gate it; a failure broadcasts nothing at all | ~$0.50 of gas |
| 6 — read it back | what *landed* is what the script says it deployed | free |
| 7 — **the live rehearsal launch** | the three silent failures are absent **on the deployed set** | one launch |

**Do not skip §7.** Sections 4 to 6 all run against addresses the script itself
computed. Step 7 is the only one that exercises the deployed Portal end to end,
and it is the only step that can see all three silent failures at once.

---

## 1. What you are deploying

| # | contract | what it is |
|---|---|---|
| 1 | `ArgusV4LaunchConfig` | a registry where a creator records the reward mode for **their own next launch**. No owner, no arguments. |
| 2 | `ArgusV4RewardTracker` | the **implementation** every launch's reward tracker is cloned from. Never used directly. |
| 3 | `ArgusV4LaunchToken` | the **implementation** every launched token is cloned from. Carries the four permanent immutables. |
| 4 | `ArgusV4FeeLocker` | the **implementation** every launch's LP lock is cloned from. |
| 5 | `ArgusV4Portal` | the pad itself. Creators call `launch()` here. Built **from** 3 and 4. |

`DEPLOYED.md` records no v4 address today, so this is a fresh deployment of all
five. The order is forced: 3 needs 1 and 2 to exist, and 5 needs 3 and 4.

**The four permanent immutables on contract 3** are the whole risk surface:

| immutable | must be | if it is wrong |
|---|---|---|
| `trackerImpl` | the `ArgusV4RewardTracker`, contract 2 above | 🔴 **silent.** A codeless address still produces a working-looking clone that answers nothing. The token pays nobody, forever. |
| `poolManager` | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | 🔴 **silent.** The reward system excludes the wrong venue, so the real pool's inventory sits in the denominator diluting every holder, forever. |
| `quoteAsset` | `0x3600000000000000000000000000000000000000` | 🔴 **silent.** A foreign asset is adopted as the payout asset while the pool trades against USDC. |
| `launchConfig` | the `ArgusV4LaunchConfig`, contract 1 above | loud — every launch reverts. Still unfixable. |

---

## 2. 🔴 The address you must not get wrong, and why it is not a formality

**There are TWO contracts on Arc with the Uniswap v4 PoolManager's exact
24,009-byte runtime.**

```
0x8366a39cc670b4001a1121b8f6a443a643e40951   <- THIS ONE. the venue.
0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8   <- NOT this one.
```

They are the *same compiled contract*, deployed twice by different people. Their
code differs in exactly twenty bytes, and those twenty bytes are each contract's
own address. **You cannot tell them apart by size, and you cannot tell them apart
by looking.**

`0x5c72fbe6…` is somebody's experiment: deployed by an ordinary account two
months after the real one, ownership renounced, one pool ever created on it (a
pool this pad could not use anyway), and $0.000832 sitting in it. The real one
is named by the live StateView, the live PositionManager and the live
UniversalRouter, and is the address in Uniswap's own repository.

**On inventory, and read this as a method rather than a number.** Measured on
2026-09-06 through the quote asset's own `balanceOf`:

| block | the venue `0x8366a39c…` | the experiment `0x5c72fbe6…` |
|---|---|---|
| 19,470,684 | $22,462.92 | $0.000832 |
| 19,476,994 | $22,778.44 | $0.000832 |
| 19,484,149 | $23,054.65 | $0.000832 |

🔴 **Those figures will not be what you see on 8 September, and they are not
meant to be.** The venue's balance moved by $591 across ~13,500 blocks of one
afternoon; the experiment's has not moved at all. **That difference — seven
orders of magnitude, and one side changing while the other does not — is the
signal.** No single figure here is a checksum, and an operator who "confirms"
one is confirming nothing. If you want to look, compare the two addresses
**against each other, at the same block**, and expect the venue's number to
disagree with this table.

**You do not have to trust any of that**, because the script does not take this
address from you. It is a constant in `script/DeployArgusV4.s.sol`, and the
preflight independently asks the StateView and the PositionManager which
PoolManager *they* answer to and refuses to continue unless both say the same
thing. The resolution is recorded in `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §1.

**What this means for you:** do not "helpfully" make any Uniswap address
configurable, and do not paste one from a chat message, a block explorer search,
or an older document. If you believe a constant in the script is wrong, stop and
raise it — do not edit it.

---

## 2.1 🔴 The value you must not get wrong, and the assertion that is not optional

> **Added when the dev buy landed on this line.** The hooked Portal's
> constructor now takes **ten** arguments, not nine: `devBuyMaxBps` follows
> `treasuryBps`. `treasuryBps` is still the ninth, so everything below is
> unchanged, but a script written against this section before the dev buy will
> pass nine and fail at deployment. The same rules apply to the new one, and it
> is stricter: zero is refused outright, because a dev-buy ceiling of zero is a
> feature switch wearing a bound.

**This section binds BOTH lines, and it is written before the hooked line's
deploy script exists — which is the only useful time to write it.** The hooked
Portal, `ArgusV4HookedPortal`, takes `treasuryBps` as its ninth constructor
argument. The hookless line this page deploys takes the same quantity as
`lockerTreasuryBps`, from `ARGUS_V4_LOCKER_TREASURY_BPS` in `.env` (§3).

🔴 **The hookless line needs this MORE, not less.** `ArgusV4Portal` bounds
`lockerTreasuryBps` at `<= 10000` and nothing else — no floor, and a ceiling that
excludes nothing a `uint16` can usefully hold. The hooked Portal's `[1, 3000]` is
strictly tighter even after the widening described below. So the line that is
actually being deployed today is the one whose constructor will accept almost
anything you hand it, and it reads that value from an environment variable.

**`treasuryBps` is a constructor immutable with no setter, on either contract.**
Whatever integer is in that transaction is the protocol's share of both revenue
streams and both currencies, for every token that Portal ever launches, for as
long as it exists. There is no correction that is not a redeploy.

### The requirement

🔴 **THE DEPLOY SCRIPT MUST ASSERT THE EXACT INTENDED VALUE OF `treasuryBps`
BEFORE IT BROADCASTS, AGAINST A NUMBER WRITTEN DOWN SEPARATELY FROM THE ONE IT
PASSES.** Not a range, not a bound, not a sanity check — the exact number.

```solidity
// In the hooked Portal's deploy script, in the preflight, before any broadcast.
// INTENDED_TREASURY_BPS is a constant in the script, reviewed as source.
// treasuryBps is whatever the run is actually about to pass to the constructor.
require(treasuryBps == INTENDED_TREASURY_BPS, "treasuryBps is not the value this deploy was reviewed for");
```

If the value arrives from the environment, the script asserts the environment
against the constant and **refuses**; it does not log a warning, and it does not
proceed on a mismatch. A preflight that is expected to be red is not a control.

### Why a range check is not enough, stated honestly

The constructor bounds `treasuryBps` to `[1, 3000]`. **That bound was `[1, 1000]`
and was widened deliberately, and widening it cost real typo coverage.** The
specification's flat 10/90 was read as a maximum; it is a floor. 10% is the least
the protocol takes and 30% is a live possibility, so the old ceiling forbade a
deploy this line intends to make — and a bound that refuses a value the operator
means to use is not a safety property, it is a defect that surfaces as a reverted
deploy.

**What the widening costs, stated rather than buried: a wider guard catches fewer
typos.** `[1, 1000]` would have stopped a deploy that meant `1000` and typed
`3000`. `[1, 3000]` will not, and `3000` is exactly the shape a fat finger
produces from `1000` — one keystroke, and the result is a Portal that takes three
times the intended share of every token it ever launches, permanently.

**A range check cannot distinguish an intended 3000 from a mistyped one. Only a
script that was told which number was meant can.** That is why the assertion
above is a hard requirement on the script and not a note on this page: the
constructor bound is deliberately not the last line of defence, and after the
widening it is not a very good one.

### What does not change

`0` is still refused by the constructor. A Portal whose treasury is paid nothing
by every token it ever launches is never what was meant, and it costs one
redeploy to correct — but only if someone notices, and nothing on chain would
say so. `10000` is still refused for the mirror reason: the creator's four-way
slider would be arithmetically dead while `FeeConfigured` went on advertising it.

### This does not replace the read-back in §6, and neither replaces the other

§6 item 5 already requires you to read `lockerTreasuryBps()` back off chain and
compare it to the digits you put in `.env`. Keep doing that. **The two checks are
cheap and they fail differently:**

- the **script assertion** here catches a bad transaction **before it is
  broadcast**, when the remedy is editing a file;
- the **read-back** in §6 catches a script that asserted against the *wrong
  constant*, which no assertion inside that script can detect.

§6 also records the one failure the range check genuinely cannot survive: **a
`65536` in `.env` truncates to `0` in a `uint16`** and deploys a Portal whose
treasury is paid nothing, forever, with every bound satisfied. An exact-value
assertion catches that; a range check welcomes it.

### 2.1.1 The hooked line's variables, which are not these ones

The hooked line's deploy script now exists, `script/DeployArgusV4Hooked.s.sol`,
and its runbook is `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md`. **This page does not
deploy it.** The requirement above binds it and it satisfies it, for both
`uint16`s; what it does not share is a single environment variable name.

| the hookless line, this page | the hooked line |
|---|---|
| `ARGUS_V4_TREASURY` | `ARGUS_V4_HOOKED_TREASURY` |
| `ARGUS_V4_LOCKER_TREASURY_BPS` | `ARGUS_V4_HOOKED_TREASURY_BPS` |
| `ARGUS_V4_DEV_BUY_MAX_BPS` | `ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS` |
| *(no counterpart — this line has no admin)* | 🔴 `ARGUS_V4_HOOKED_ADMIN` |

🔴 **The fourth row is not a naming difference, it is a difference in what the
two Portals ARE.** The hooked Portal now has an `admin` — a Safe that can queue
and, four hours later, install `lockerImpl`, `splitterImpl` and the hook blob.
**§0's sentence on this page — "there is no owner, no pause, no upgrade path and
no setter anywhere in the set" — is about the five contracts THIS page deploys
and remains true of them. It is not true of the hooked Portal and must not be
quoted about it.** What the hooked admin can and cannot do is
`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §2.1 and the contract's own header; nothing on
this page changes.

🔴 **The prefix is the whole point and is not tidiness.** Forge loads `.env`
automatically and the two lines are meant to be deployed from the same machine,
so a shared name would silently supply a value chosen for one product to a
different Portal's permanent immutable. Set all six if you deploy both; setting
three and running the other script fails by name rather than by default, because
neither script uses `vm.envOr`.

Two differences worth knowing before you read that runbook:

- The hooked script asserts the exact reviewed value for **both** `uint16`s,
  where this page's script asserts neither and relies on your read-back in §6.
  It also reads both back off the deployed Portal; this page's script reads back
  `lockerTreasuryBps` and does not read back `devBuyMaxBps` at all, which is why
  §6 item 6 asks you to do it by hand.
- `ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS`'s reviewed constant in that script is
  **`10000`, which is NO CAP AT ALL** - the guard becomes `tokensOut > supply`
  and is unreachable. It was `2000`, carried across from §3's worked example on
  this page, and this bullet used to say nobody had chosen it. **The owner
  confirmed 10000 for Portal #5 on 2026-09-10.** What still bounds a dev buy is
  `DEV_BUY_MAX_TICK_MOVE`, 4.00x of price travel, which stops the swap and
  refunds the rest rather than reverting the launch. See
  `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §2.

### 2.1.2 🔴 The hooked line has an eleventh and a twelfth permanent value, and both arrive through `--libraries`

Everything §6 tells you to read back is a **constructor argument**. The hooked
Portal has **two** permanent values that are not, and both are external libraries
it reaches by **DELEGATECALL**. The linker writes their addresses into the
Portal's runtime, where each is as permanent as any immutable and considerably
harder to read back, because no getter returns either.

| library | sites | what runs with the Portal's storage |
| --- | --- | --- |
| `ArgusV4DevBuy` | 2 | the creator's opening buy |
| `ArgusV4Curve` | 3 | every pool's opening price, the bond tick, and the liquidity minted against the whole supply |

🔴 **This page said "one permanent value that is not" until 2026-09-09, and it
was wrong from `e5ab247` onward.** That commit split `ArgusV4Curve` out of the
Portal for EIP-170, after `9d7a746` had already written the deploy script's
guard for `ArgusV4DevBuy`. Nothing added a second guard and nothing corrected
this paragraph, so the runbook told the operator there was one address to worry
about while the Portal was linking two. Measured at the time of the correction:
`out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json` carried
`bytecode.linkReferences` for `ArgusV4Curve` at three offsets and
`ArgusV4DevBuy` at two, and the string `Curve` occurred **zero** times in
`script/DeployArgusV4Hooked.s.sol`.

`ArgusV4Curve` is the wider of the two targets, not the narrower one. A library
at that address that returns a tick one spacing off opens **every** launch
mispriced, permanently, and no postflight assertion on this line would have
anything to say about it.

**Do not pass `--libraries` at all.** With the flag absent, `forge` deploys the
library itself as part of the run and links every artifact to the address it just
used, which is the only path anybody has rehearsed. The flag exists to point a
build at an *already deployed* library, and on this deploy there is no such
library and no reason to reuse one.

🔴 **And passing it moves the hook's creation-code hash, whatever address you
give it.** Measured when this section was written: `type(ArgusV4TaxHook).creationCode`
was 4,899 bytes with the flag and 4,899 bytes without it, **the same length to
the byte**, and the bytes differed, entirely inside the CBOR metadata trailer,
because solc records the link map in `settings.libraries` and the trailer hashes
the settings. (The hook has grown since; it is 6,078 bytes on this tree today.
The equal-length property is the point and it does not depend on the number.)
The hook does not use either library and does not import them; the flag alone is
enough. So a run carrying `--libraries` deploys a Portal that CREATE2s a hook
whose creation code is **not** the one pinned in `DEPLOYED.md`, every mined salt
is dead, and the byte count that sits beside the hash in that block is identical
and says nothing. `test/HookCreationCodePin.t.sol` catches this if the suite is
run in the same configuration; a `forge script` run does not run tests, and the
script's own provenance check compares the deployed Portal against the compiler
in the same process, so both sides move together and it stays green.

🔴 **The script now refuses to run at all under a `--libraries` map, and that is
new.** `_refuseLinkedLibraryOverride` is preflight item **P0**, ahead of the
chain check, so it costs nothing:

```
this build carries a --libraries map: it moves the hook creation code, see DEPLOY_V4.md 2.1.2
```

It reads `out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json` and requires two things:
that the artifact's `bytecode.object` equals the creation code compiled in the
running process, so a stale `out/` or a non-default `--out` fails by its own
name rather than passing silently, and that its `rawMetadata` still contains
`"libraries":{}`. The eye check against `DEPLOYED.md` is still worth doing, but
it is no longer the only instrument.

To re-derive that hash yourself, from the committed source rather than from the
running compiler:

```
node tools/v4-hooked-deploy/verify-hook-provenance.mjs --hash 0x<the printed hash>
```

Add `--rebuild` for the mode that literally recompiles into a private artifact
directory and compares byte for byte.

If you pass it anyway, **the address is not checkable by eye and a wrong one is
not a failed deploy — it is a Portal permanently wired to somebody else's code on
its most dangerous path.** Measured before the script checked it: the full 73-test
deploy rehearsal ran **green** against
`--libraries src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy:0x00000000000000000000000000000000DeaDBeef`.

The script refuses it in the **preflight**, before anything is deployed, and the
two ways to be wrong say different things. A codeless address:

```
the ArgusV4DevBuy library address has no code
the ArgusV4Curve library address has no code
```

and an address that holds *somebody else's* code — which is the one a
`code.length` check would wave through, and the dangerous one:

```
the address linked as ArgusV4DevBuy does not hold this repository's ArgusV4DevBuy
the address linked as ArgusV4Curve does not hold this repository's ArgusV4Curve
```

`ArgusV4DevBuy`'s pair is preflight **P13** and `ArgusV4Curve`'s is **P13b**.
Each hashes the code at the linked address against the library this tree
compiles, splicing the candidate's own address into the `PUSH20` prologue first,
so a byte-identical copy of the library relocated to another address also fails.
Measured for the DevBuy pair on a fork: the rehearsal goes from 73 green to
**68 of 73** either way, four of the five reds being that refusal. The Curve
pair was driven the same two ways off chain, against the real preflight, and
refuses on its own messages.

What neither can do is read the address back out of the **deployed** Portal's
runtime; each checks the address the **script** is linked against, and the two
are the same only because `forge` resolves every link reference in one build from
one map. That gap now has an instrument, and it is off chain because it needs the
artifact's recorded runtime offsets and a node:

```
node tools/v4-hooked-deploy/verify-hook-provenance.mjs \
  --portal 0x<the deployed Portal> --rpc-url $ARC_RPC_URL
```

It reads the 20 bytes at each of the five link sites out of the runtime the chain
returns and reports the address each library actually resolved to. 🔴 **That mode
has never been run against a live Arc node**. Its logic was driven four ways
against a synthetic one, so treat its first real run as a measurement rather
than as a confirmation. Everything else on this page stands: **leaving the flag
off is still what matters.**

`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §2 carries the rest of it.

---

## 3. Before you start

**You need:**

- `foundry` installed (`forge --version`).
- An RPC for Arc mainnet. `https://rpc.arc-scan.org` works. Alternates:
  `https://arc-mainnet-rpc.baracat.meme`. **Do not use `rpc.labsapis.com` —
  it returns malformed JSON.**
- A funded deployer key. **At least $3** — the script refuses below that. The
  five contracts are about 33 KB of runtime in total; the comparable v3 set cost
  0.4132 USDC at 40 gwei. $3 is margin, not a target.
- A **treasury address** you control. It receives the treasury share of locked LP
  fees and **nothing else** — there is no transfer tax on the v4 line. It is
  immutable. Before you use it, check two things: that it is not on Arc's
  blocklist, and that it can receive value on a 100,000 gas budget (a plain
  wallet always can; a contract may not).

**Set up your environment:**

```bash
cd contracts-ark
cp .env.example .env      # if you do not already have one
```

Then edit `.env` and set exactly these five:

```bash
ARC_RPC_URL=https://rpc.arc-scan.org
ARGUS_V4_TREASURY=0x...              # your treasury. IMMUTABLE.
ARGUS_V4_LOCKER_TREASURY_BPS=1000    # treasury's cut of LP fees, out of 10000.
                                     # 1000 = 10%; the creator gets the other 90%.
ARGUS_V4_DEV_BUY_MAX_BPS=2000        # most of supply a creator may buy at launch.
                                     # 2000 = 20%; 10000 means uncapped.
ARK_DEPLOYER_KEY=0x...               # the key that signs. See the note below.
```

**About `ARK_DEPLOYER_KEY`.** Sections 5 and 7 pass it to `--private-key`, so
the deploy cannot be run without it — and it is **commented out** in
`.env.example`, so an operator who follows this section literally reaches §5
with an empty variable and a command that fails at the prompt. Two things about
the name and the mechanism:

- It keeps the v3 `ARK_` prefix while the two config values above are
  `ARGUS_V4_`-prefixed. That is deliberate but it is worth knowing why the rule
  differs: the `ARGUS_V4_` prefix exists so a v3 setting cannot be silently
  supplied to a v4 **permanent immutable**, which is a wiring risk. The signing
  key is not an immutable and is not written into any contract — using the same
  deployer for both lines is normal, and a wrong key here fails loudly at the
  first transaction rather than silently forever.
- 🔴 **A private key in `.env` sits in plaintext on disk.** `.env.example`
  recommends a Foundry keystore instead, and that is the better path for a key
  that controls a mainnet deploy:

  ```bash
  cast wallet import argusV4Deployer --interactive   # once; prompts for the key
  ```

  Then replace `--private-key $ARK_DEPLOYER_KEY` with `--account argusV4Deployer`
  in every command in §5 and §7. Everything else in this guide is unchanged.
  If you do that, `ARK_DEPLOYER_KEY` is not needed at all and should be left
  unset.

**These names are new and share nothing with the v3 scripts on purpose.** Forge
loads `.env` automatically, so if the v4 script read `ARK_PORTAL_TREASURY` it
would silently pick up a value you set for a different contract months ago.

`ARGUS_V4_LOCKER_TREASURY_BPS` is permanent and has no setter. It may be
anything from 0 to 10000. Note that **0 is legal** — it means the treasury takes
nothing from LP fees forever — so read it back in §6 rather than assuming.

`ARGUS_V4_DEV_BUY_MAX_BPS` is permanent and has no setter either, and the two
read their zeroes differently on purpose. A treasury share of 0 is a coherent
policy: the treasury takes nothing. A dev-buy ceiling of 0 is not a policy but a
feature switch — it would refuse every opening buy forever — so the Portal
**rejects it at construction** and the deploy fails rather than producing a pad
whose creators can never buy their own launch. Read it back in §6 as well: the
ceiling is the only thing bounding how much of a supply a creator can take
before the pool is visible to anyone else.

---

## 4. Rehearse on a fork (free, and do not skip it)

```bash
forge test --match-path 'test/fork/DeployArgusV4Script.t.sol' -vv
```

This forks real Arc mainnet, runs **the deploy script's own functions** — not a
copy of them — deploys all five contracts, runs every assertion, then launches a
token through the Portal it just built and reads the reward tracker's state.

**What a correct result looks like:**

```
Ran 5 test suites: 46 tests passed, 0 failed, 0 skipped (46 total tests)
```

With `-vv` you will also see the rehearsal's own printout:

```
=== REHEARSAL LAUNCH - the three fields of gap doc s4 item 8 ===
  token                              0x...
  tracker                            0x...
  isExcluded(portal.poolManager())   true
  payoutAsset()                      0x3600000000000000000000000000000000000000
  payoutDecimals()                   6
```

**If anything fails here, stop.** Do not proceed to a broadcast. A failure at
this step is either a bad RPC or a real problem, and both are cheaper to find
now. Common cause: `ARC_RPC_URL` unset or rate-limited — the error will say
`environment variable not found` or show HTTP errors rather than an assertion
message.

---

## 5. Deploy

```bash
forge script script/DeployArgusV4.s.sol \
  --rpc-url $ARC_RPC_URL \
  --broadcast \
  --private-key $ARK_DEPLOYER_KEY
```

🔴 **Do not add `--skip-simulation`. Do not use `--resume`.** Forge simulates the
entire script against live state and only then sends the transactions. That
simulation is what runs the assertions, so a wrong wiring aborts with **nothing
broadcast at all**. Both of those flags route around it, and this is the one
deploy where that matters: three of the four ways to be wrong are silent and none
of them is repairable.

**What a correct result looks like.** The run prints five addresses, five
`extcodehash` values, the token implementation's four immutables and the Portal's
seven, all read back off the deployed contracts:

```
=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===
chain               5042
block               ...
deployer            0x...

-- the five addresses --
ArgusV4LaunchConfig   0x...
ArgusV4RewardTracker  0x...
ArgusV4LaunchToken    0x...
ArgusV4FeeLocker      0x...
ArgusV4Portal         0x...
...
-- paste into .env --
ARGUS_V4_PORTAL=0x...
```

Copy that whole block somewhere before you close the terminal.

🔴 **READ THE FIRST LINE OF THE BANNER BEFORE YOU COPY ANYTHING.** A run with
`--broadcast` left off deploys nothing, and it still executes the entire script
against live state — so it computes five addresses, reads eleven immutables off
them and prints a full report. **Those addresses do not exist on chain**, and
they are not even the addresses a later broadcast would produce, because a
`CREATE` address follows the deployer's nonce and the nonce moves.

The script tells you which run you are looking at, on its **first line**:

| first line of the banner | what happened |
|---|---|
| `=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===` | real. Five transactions were sent. |
| `=== Argus v4: SIMULATED - NOTHING WAS DEPLOYED ===` | 🔴 nothing was deployed. You left off `--broadcast`, or the wallet flag. |

A simulated run also prints **`-- NOTHING TO PASTE: this run broadcast no
transactions --`** where the `.env` block would be, so there is nothing on it to
copy even by accident. And at the very bottom, forge itself says
`SIMULATION COMPLETE. To broadcast these transactions, add --broadcast …` — but
that is **68 lines below the addresses**, which is why the banner says it too.

### What to do when an assertion fires

Every refusal names itself. **None of them is a reason to edit the script.**

| message | what happened | what to do |
|---|---|---|
| `wrong chain: expected Arc 5042` | your RPC is not Arc mainnet | fix `ARC_RPC_URL`. Arc *testnet* is 5042002 and has no Uniswap deployment. |
| `no v4 PoolManager at the pinned address` <br> `no v4 StateView at the pinned address` | the RPC answered, but there is no code there | you are on the wrong chain, or the RPC is serving stale/partial state. Try an alternate RPC before believing it. |
| `StateView names a different PoolManager: wrong venue?` <br> `PositionManager names a different PoolManager: wrong venue?` | 🔴 **stop and escalate.** | Either the constants in the script are wrong or Uniswap redeployed on Arc. **Do not edit the constant to make this pass.** This is the assertion that exists to catch §2 above. |
| `ARGUS_V4_TREASURY is the zero address` | the variable is set, and set to `0x0` | put a real address in `.env`. |
| `vm.envAddress: environment variable "ARGUS_V4_TREASURY" not found` | the variable is **missing entirely** | set it in `.env`. This is a *different* message from the row above and the distinction is deliberate: the script reads its config with bare `vm.envAddress`/`vm.envUint` precisely so a missing variable names itself instead of arriving as a zero. |
| `vm.envUint: environment variable "ARGUS_V4_LOCKER_TREASURY_BPS" not found` | the split is missing entirely | set it in `.env`. There is no default, on purpose — see §3. |
| `ARGUS_V4_LOCKER_TREASURY_BPS is above its maximum of 10000` | out of range | it is basis points out of 10000, not a percentage. 10% is `1000`. |
| `deployer underfunded for gas` | under $3 in the deployer | fund it. |
| `token.poolManager() != portal.poolManager()` <br> `token.quoteAsset() is not the asset the Portal pools against` <br> `token.trackerImpl() is not this repository's ArgusV4RewardTracker` <br> `token.launchConfig() has no code` | 🔴 **stop and escalate.** | These cannot fire on an unmodified script — they compare values the script derived from a single constant. If one fires, something in the tree has been edited. Nothing was broadcast; the tree is the problem. |
| a revert with no message, or `EvmError` | usually the RPC | retry on an alternate RPC before anything else. |

**If the run dies part-way through the broadcast** (network drop, RPC error)
you may hold two or three orphaned contracts. That is recoverable and costs only
the gas already spent: **start again from a clean run.** Do not use `--resume`
to finish a partial deploy — a resumed run skips the simulation, which is where
every assertion lives.

---

## 6. Record what landed, by reading it back off chain

🔴 **Do not transcribe these from the broadcast log or from the script's own
output.** A script printing its inputs proves nothing about what landed. Read
them live.

Set the five addresses printed by §5, then:

```bash
export P=0x...   # ArgusV4Portal
export T=0x...   # ArgusV4LaunchToken impl
export TR=0x...  # ArgusV4RewardTracker impl
export L=0x...   # ArgusV4FeeLocker impl
export C=0x...   # ArgusV4LaunchConfig

# the token implementation's four permanent immutables
cast call $T "trackerImpl()(address)"   --rpc-url $ARC_RPC_URL
cast call $T "poolManager()(address)"   --rpc-url $ARC_RPC_URL
cast call $T "quoteAsset()(address)"    --rpc-url $ARC_RPC_URL
cast call $T "launchConfig()(address)"  --rpc-url $ARC_RPC_URL

# the Portal's eight
cast call $P "poolManager()(address)"       --rpc-url $ARC_RPC_URL
cast call $P "positionManager()(address)"   --rpc-url $ARC_RPC_URL
cast call $P "stateView()(address)"         --rpc-url $ARC_RPC_URL
cast call $P "tokenImpl()(address)"         --rpc-url $ARC_RPC_URL
cast call $P "feeLockerImpl()(address)"     --rpc-url $ARC_RPC_URL
cast call $P "treasury()(address)"          --rpc-url $ARC_RPC_URL
cast call $P "lockerTreasuryBps()(uint16)"  --rpc-url $ARC_RPC_URL
cast call $P "devBuyMaxBps()(uint16)"        --rpc-url $ARC_RPC_URL

# runtime code hashes, for the record
for A in $C $TR $T $L $P; do
  echo "$A $(cast keccak $(cast code $A --rpc-url $ARC_RPC_URL))"
done

# and the block you are recording all of this at
cast block-number --rpc-url $ARC_RPC_URL
```

**Check, by eye, all six of these:**

1. `token.poolManager()` and `portal.poolManager()` are **the same address**, and
   it is `0x8366a39CC670B4001A1121B8F6A443A643e40951`.
2. `token.quoteAsset()` is `0x3600000000000000000000000000000000000000`.
3. `token.trackerImpl()` is the tracker address printed by §5, and
   `token.launchConfig()` is the config address printed by §5.
4. `portal.treasury()` is **your** treasury. Read it twice.
5. 🔴 `portal.lockerTreasuryBps()` is **the number you MEANT** — the same
   digits, not "about right". §3 told you to read this back rather than assume,
   and this is that step.
6. 🔴 `portal.devBuyMaxBps()` is **the number you MEANT.** It cannot be zero -
   the constructor refuses that - so a wrong value here is a wrong *ceiling*
   rather than a silently disabled one, and the failure mode is a creator able
   to take more of their own supply at launch than you intended.

🔴 **Items 5 and 6 say "meant" rather than "put in `.env`", and the change is
the whole point of them.** These two are the only check that exists against one
particular mistake, and comparing the chain against `.env` does not make it.

`ArgusV4Portal`'s constructor ends `..., uint16 lockerTreasuryBps_, uint16
devBuyMaxBps_`. Two adjacent arguments of the same type, so **swapping them
compiles and, at any pair of plausible values, deploys.** Both are bounded above
by 10000 and nothing relates them. What you get is a Portal taking the dev-buy
number as its permanent share of every LP fee stream it ever earns, and the
treasury number as the most of their own supply a creator may take at launch.
Neither has a setter.

The deploy script catches this **only** when the swap happens at its own call
site, because then the Portal and the config disagree and two assertions fire by
name (`test_C15b` builds that Portal and watches). **It cannot catch the swap
that happens in `.env`** — the two numbers typed into each other's variables. The
Portal then agrees with the config perfectly and every assertion in the script
passes. You are the only instrument against that one, which is why these two
items ask what you meant rather than what you typed.

One asymmetry is worth knowing because it decides whether you are exposed at
all: `lockerTreasuryBps` is `[0, 10000]` and **0 is legal** (the treasury takes
nothing from LP fees), while `devBuyMaxBps` is `[1, 10000]` and **0 is refused**.
So a deployment that meant `lockerTreasuryBps = 0` is protected from the swap by
accident — it puts a `0` where the constructor rejects it. **Every non-zero
intent is unprotected.**

The hooked line closes this inside its script, with an exact-value constant
reviewed as source (§2.1.1). This line has no such constant, because §2.1 records
that `0` is a legal and meaningful choice here and no number has been fixed on.
That is a real difference between the two lines and not an oversight in one of
them; it is why these two eye-checks matter more here.

`portal.DEV_BUY_MAX_TICK_MOVE()` is worth reading once as well, though it is a
constant rather than a setting and so cannot be got wrong in `.env`. It is the
second bound on the opening buy - `13863` ticks, which is 4.00x - and it does a
different job from the one above: `devBuyMaxBps` bounds how much SUPPLY a
creator may take and refuses the launch when it is exceeded, while this bounds
how far they may move the PRICE and stops the swap instead, refunding the rest.
Both exist because measurement said one was not enough: with no price bound at
all, v4 absorbs the entire offer rather than partially filling, and an offer of
50,000,000 against a 2,500 opening valuation took 99.99% of supply and refunded
nothing.

🔴 **On the HOOKED line that getter was decorative for a while, and the number
above is what it published.** The hooked Portal declared its own literal while
the bound the swap actually obeys lives in `ArgusV4DevBuy`, the library the
opening buy is delegated to. Measured: raising the Portal's copy to `20000` left
the whole fork suite green, because the suite bounds the observed price move by
the number the Portal *publishes*. The Portal now defines its constant **as** the
library's, so reading the getter back tells you the truth on both lines - but the
number itself lives in `src/libraries/ArgusV4DevBuy.sol` on the hooked line, and
**this paragraph is what goes stale if it changes**, because nothing compiles a
sentence. `test/unit/HookedDevBuyTickCeiling.t.sol` refuses the second copy.

**Why item 5 is on this list and why it is the one most easily skipped.** Of the
twelve permanent values across the two contracts, ten are addresses, and **every
one of those ten is refused at zero by its own constructor** — `ArgusV4Portal`
reverts `ZeroAddress()` on any of its six, and `ArgusV4LaunchToken` reverts on any
of its four. Of the two numbers, `devBuyMaxBps` is refused at zero as well,
which leaves `lockerTreasuryBps` as the **only permanent value on the deployed
set for which zero is a legal, silent, permanent answer**: it means the treasury
takes nothing from LP fees, forever. Anything can *read* the value — it is a
public getter — but **nothing anywhere flags it as wrong**, because to the
contracts `0` is a valid split. A `65536` in `.env` truncates to `0` in `uint16`;
the script catches that specific case before the cast, which is what §3's bounds
note is about. What it cannot catch is a `0` that arrived any other way — typed,
left over, or from a `.env` edited since you last looked — because on chain that
is indistinguishable from an intended `0`. **Comparing the number against what
you meant to set is the only thing that separates them, and that is a step only
you can perform.**

Then append a v4 section to `DEPLOYED.md` in the same shape the v3 entries use:
the five addresses, the constructor arguments, chain id 5042, the block, and the
five runtime hashes — with a line saying they were read back off chain rather
than copied from the script's output. A skeleton is already in `DEPLOYED.md`
under **"Argus v4 — NOT DEPLOYED"**; replace it.

🔴 **Before you write anything into `DEPLOYED.md`, satisfy all three of these.**
None of them can be satisfied by a run that did not broadcast — which is the
point, because a simulation prints addresses too.

- [ ] The §5 run's banner said **`launchpad infrastructure DEPLOYED (broadcast)`**
      and not `SIMULATED - NOTHING WAS DEPLOYED`.
- [ ] The §5 run ended in **`ONCHAIN EXECUTION COMPLETE & SUCCESSFUL`**. A run
      that did not broadcast ends in `SIMULATION COMPLETE` instead.
- [ ] Every `cast call` in this section **answered**. A `cast call` against an
      address with no code fails rather than returning a value, so the eleven
      reads above are themselves the proof that the five contracts exist. If any
      of them errors, nothing was deployed — go back to §5.

⚠️ **Do not use "`Transactions saved to:` appeared" as your check.** It is the
obvious one to reach for and it is **wrong**: a run without `--broadcast` prints
that line too, because forge writes the simulated transactions to disk as well.
The two differ only in the path —

```
broadcast/DeployArgusV4.s.sol/5042/dry-run/run-latest.json   <- SIMULATED
broadcast/DeployArgusV4.s.sol/5042/run-latest.json           <- broadcast
```

— so if you are reading that line at all, read it for the `dry-run/` segment,
not for its presence. `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` is the
unambiguous one and is why it is the checkbox above.

---

## 7. THE REHEARSAL LAUNCH (mandatory)

**This is the step that catches all three silent failures, and it is the only
one that can.** The fork test rehearsed this for free; this does it on the
contracts that are actually on chain.

🔴 **It creates a real, permanent token and a real Uniswap v4 pool on Arc.** It
cannot be undone — the pad has no owner and nothing can delete a launch. Use an
obviously disposable name, and expect it to appear in any listing built off the
Portal. That is the price of the check, and it is worth paying: the alternative
is finding out from a holder.

### 7a. Write a reward config first — QUOTE mode

The rehearsal is meaningless without this. If the launching account has no
reward config, the launch produces **no tracker at all** and there is nothing to
read.

```bash
# From the SAME account that will sign the launch.
# RewardConfig is (uint8 mode, uint96 minimumShareBalance); mode 1 = QUOTE.
cast send $C "setConfig((uint8,uint96))" "(1,0)" \
  --rpc-url $ARC_RPC_URL --private-key $ARK_DEPLOYER_KEY
```

**Mode 1 (`QUOTE`), not mode 2 (`IN_KIND`), and not mode 0 (`NONE`).** Under
`IN_KIND` the payout asset is the launched token itself, so the check in 7c would
correctly read something other than USDC and tell you nothing.

### 7b. Launch a throwaway token

```bash
cast send $P \
  "launch((string,string,uint256,uint256),(string,string,string,string),bytes32)" \
  "(REHEARSAL,RHRSL,1000000000000000000000000000,2500000000)" \
  '("","","","")' \
  0x0000000000000000000000000000000000000000000000000000000000000000 \
  --rpc-url $ARC_RPC_URL --private-key $ARK_DEPLOYER_KEY
```

🔴 **The second argument is the metadata tuple and its four empty strings must
be written `'("","","","")'` — single-quoted on the outside, with the double
quotes kept.** `"(,,,)"` looks equivalent and is not: `cast`'s ABI argument
parser rejects it outright (`Error: parser error`), and it rejects it *before*
it looks at your wallet, so the whole command fails with nothing sent. The four
fields are `imageURI`, `website`, `twitter`, `telegram`; a rehearsal token needs
none of them. If you want to check the encoding before sending, `cast calldata`
takes the identical arguments and prints the bytes — a correct one begins
`0x38af7507`, the v4 `launch` selector.

The four launch fields are `name`, `symbol`, `totalSupply` (1e27 = one billion
tokens at 18 decimals) and `startFdvUsdc6` (2500000000 = $2,500 opening
valuation, at 6 decimals). The launch is **not payable** — it costs gas and
nothing else.

If it reverts with `LaunchGriefed`, the Portal tried 64 salts and every resulting
pool already existed. Re-send with a different final argument (`0x…01`).

Then find the token — **from your own transaction receipt, not from the pad's
token list:**

```bash
# Re-send the launch above with --json and keep the receipt, OR fetch it by hash:
#   cast receipt <YOUR_TX_HASH> --json --rpc-url $ARC_RPC_URL > launch.json
#
# TokenCreated(address indexed token, address indexed creator, ...) - the token
# is the FIRST indexed field, so topic[1], right-padded to 32 bytes.
export TOPIC=0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a
export TOK=$(jq -r --arg t "$TOPIC" \
  '.logs[] | select(.topics[0]==$t) | .topics[1]' launch.json \
  | sed 's/^0x000000000000000000000000/0x/')

export TRK=$(cast call $TOK "rewardTracker()(address)" --rpc-url $ARC_RPC_URL)
echo "token $TOK  tracker $TRK"
```

🔴 **Do not identify the token as "the last one the pad launched".** The obvious
form —

```bash
export N=$(cast call $P "tokenCount()(uint256)" --rpc-url $ARC_RPC_URL)
export TOK=$(cast call $P "allTokens(uint256)(address)" $((N-1)) --rpc-url $ARC_RPC_URL)   # DON'T
```

— has two defects, and the first is the dangerous one:

1. **It reads the pad's *global* last launch, not yours.** Anybody else's launch
   landing between your `launch()` and your read makes §7c report on **their**
   token. That is not merely a wrong answer: it can be a **false PASS** — their
   token was minted by the same Portal and would answer all three fields
   correctly while yours went unchecked. §7 is the step every other step defers
   to, so a false pass here is the worst outcome in this document. At deploy
   time the pad is new and unannounced, so `N` is 1 and you will probably get
   away with it; "probably" is not the standard for the check that certifies the
   deployment.
2. **The arithmetic breaks at 100,000 launches.** `cast` annotates `uint256`
   output with scientific notation from 100,000 up — measured: `9999` prints
   bare, `100000` prints `100000 [1e5]` — and `$((N-1))` on that fails with
   `bad base syntax`. Harmless at the rehearsal, wrong later, and it is the
   snippet people copy.

🔴 **If `$TRK` is `0x0000...0000`, stop.** No tracker was created, which means
7a did not take — most likely you signed `setConfig` from a different account
than the launch. Fix that and launch again; you cannot fix the token you just
made.

### 7c. Read the three fields

```bash
cast call $TRK "isExcluded(address)(bool)" \
  $(cast call $P "poolManager()(address)" --rpc-url $ARC_RPC_URL) --rpc-url $ARC_RPC_URL
cast call $TRK "payoutAsset()(address)"   --rpc-url $ARC_RPC_URL
cast call $TRK "payoutDecimals()(uint8)"  --rpc-url $ARC_RPC_URL
```

**A correct deployment answers exactly:**

```
true
0x3600000000000000000000000000000000000000
6
```

**Anything else means the deployment is wrong and must be redone from scratch.**
Specifically:

| what you see | what it means |
|---|---|
| `false` on the first | 🔴 the token names a different venue from the Portal. The real pool would sit in the reward denominator forever. |
| any other address on the second | 🔴 the token was built with a foreign quote asset. |
| any number other than 6 on the third | 🔴 same cause as above — the decimals follow the asset. |
| **an empty answer, or `cast` erroring on the decode** | 🔴 **the tracker is dead.** A clone of a codeless implementation. This is the worst case and the quietest: the *call itself succeeds and returns nothing*, so anything that ignores the result sees success. Treat an empty answer as a failure, never as a zero. |

---

## 8. What your front end must do before the first launch

**All front-end work on this program is yours, not ours.** We ship the contracts,
the scripts, the tests and this guide. A correct deployment with a front end that
does none of the below is a pad that is on chain and does not work as a product.

Everything in this section was derived by reading the deployed set and running it
on a fork, not from a checklist. **Seven items**, in the order they bite.
Method and coverage are in `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §7.

### 8.1 🔴 THE BLOCKER — the reward config, and it can only be written *before* the launch

`ArgusV4Portal.launch()` takes four fields — name, symbol, supply, opening FDV —
and there is **no slot in it for a reward mode**. The Portal is merged and frozen
and cannot be changed. So the mode cannot travel in the launch transaction. It
can only be written **beforehand**, by the creator, to `ArgusV4LaunchConfig`.

**What happens today when nothing is written** — measured, on a fork, at block
19,370,000 (`test_E1`, `test_E2`, `test_E3`, `test_E4` in
`test/fork/DeployArgusV4Script.t.sol`):

- The mode resolves to `RewardMode.NONE` — the zero value of an unwritten mapping.
- **Nothing reverts.** The launch is completely normal.
- **Nothing is emitted.** No `RewardTrackerCreated`, no warning event, nothing.
- No tracker is cloned. `token.rewardTracker()` is `0x0`, `token.rewardMode()` is `0`.

> 🔴 **A launch where the creator forgot to set a reward mode is, on the launched
> token, indistinguishable from a launch where the creator deliberately chose to
> have no rewards.** Same `rewardTracker` (zero), same `rewardMode` (`NONE`), same
> events, same everything. There is no field anywhere on the token that separates
> them, and if the deliberate choice was written as `{NONE, 0}` the registry entry
> is bit-identical too. **Nothing will ever tell you which happened.**

**The exact call your front end must make:**

```
ArgusV4LaunchConfig.setConfig(RewardConfig cfg)
  where RewardConfig = (uint8 mode, uint96 minimumShareBalance)
        mode: 0 = NONE, 1 = QUOTE (paid in USDC), 2 = IN_KIND (paid in the token)
        minimumShareBalance: token units, 18 decimals. 0 = no floor.
```

**Four rules, each of which is a separate way to get this wrong:**

1. **Order.** It must be a *separate transaction, mined before* the launch. A
   config written after the launch does nothing to that launch — the token reads
   it once, inside `initialize`, and there is no setter afterwards.
2. **Signer.** It must be signed by **the same address that will sign
   `launch()`**. The registry is keyed on `msg.sender` and the token reads it
   keyed on the launch's `msg.sender`. A config written by a relayer, a paymaster
   or a different connected wallet reaches nothing. There is no error — the launch
   simply has no rewards.
3. **It persists.** A creator who launches twice and changes nothing gets the same
   mode both times. This is deliberate, but it means a user who set `QUOTE` for a
   test launch months ago gets `QUOTE` again without being asked.
4. **Make it a precondition, not a step beside the launch.** Because a skipped
   config is invisible afterwards, the launch button must not be reachable until
   `configFor(theConnectedAddress)` has been read back and shown to the creator.
   Read it, do not assume the write landed.

**What the creator sees if it is skipped:** a successful launch, a tradeable
token, and no rewards, ever, with no way to add them. If your UI advertised
rewards on that launch screen, that is a promise the token cannot keep.

🔴 **And the SECOND field of that struct has the same shape as the first, which
nothing above says.** `RewardConfig` is `(uint8 mode, uint96 minimumShareBalance)`
and everything on this page so far is about `mode`. `minimumShareBalance` is:

- **written once**, into the tracker at `initialize`, and there is **no setter**
  — measured: the tracker's only non-view functions are `claim`, `claimTo`,
  `deposit`, `distribute`, `flushBank`, `initialize`, `reclaimStranded`,
  `setShare`, `syncDeposit`, `withdraw`, `withdrawFor`, and none of them writes
  it. A clone's `initialize` runs once. **It is permanent for that launch.**
- **legal at zero**, where zero means "no floor — every holder is eligible".
- **not read back anywhere**, by this guide or by anything else.

So a creator who meant to set a dust floor and left the field at `0`, or who set
`1000000000000000000000` meaning "1,000 tokens" and got the units wrong by
`1e18`, gets a permanent answer with no error and nothing to compare against.
**Rule 4 above applies to the whole struct, not just to `mode`:** read
`configFor(theConnectedAddress)` back and show the creator **both** fields,
`minimumShareBalance` rendered in token units at 18 decimals, before the launch
button is reachable.

*Scope note: this is a per-launch value chosen by the creator, not one of the
twelve permanent immutables the 8 September deploy sets. It does not affect the
deploy. It affects every launch after it.*

### 8.2 🔴 Rewards are funded from OUTSIDE the token — by something you have to build

The v4 launch token has **no transfer tax**. This is not a setting; the tax is
absent, because a v4 trader can take swap proceeds as an ERC-6909 claim, in which
case no ERC-20 transfer happens at all and any tax jar stays empty.

So a `QUOTE` or `IN_KIND` tracker starts life **holding nothing, with nothing
scheduled to ever put anything into it.** Rewards exist only if something calls:

- `ArgusV4RewardTracker.deposit(uint256 amount)` — pulls the payout asset from the
  caller. Needs an ERC-20 `approve` on the payout asset first.
- or `ArgusV4RewardTracker.syncDeposit()` — accounts for value that arrived
  *without* an ERC-20 call.

🔴 **`syncDeposit()` is mandatory on Arc, not a convenience.** Arc's USDC is a
6-decimal ERC-20 *view* onto the native balance, so a plain native send raises
the tracker's `balanceOf` with **no ERC-20 transfer for `deposit()` to observe**.
Value sent that way is invisible and unpayable until someone calls
`syncDeposit()`. If your UI has a "fund rewards" button that sends native value,
it must call `syncDeposit()` in the same flow or the money simply sits there.

**Decide this before you ship the launch screen:** either build the funding path,
or do not describe the v4 line as paying rewards.

### 8.3 The Portal is a different contract from the v3 one — the env var alone will not do it

`ark-web/lib/arc.ts:189-193` reads four environment variables in a fallback
chain. Verified against the code:

```ts
const configured = (
  process.env.NEXT_PUBLIC_ARGUS_PORTALS ||   // 1st — highest precedence
  process.env.NEXT_PUBLIC_ARGUS_PORTAL  ||   // 2nd
  process.env.NEXT_PUBLIC_ARK_PORTALS   ||   // 3rd
  process.env.NEXT_PUBLIC_ARK_PORTAL    ||   // 4th
  ""
).split(",")...
```

**The first one that is a non-empty string wins outright, and the others are then
never read.** The value *replaces* the built-in list rather than adding to it.

**Check all four names and set or clear every one of them.** Setting the right
name while a higher-precedence one is still populated does nothing visible: the
site keeps serving whatever the higher one says, and there is no warning.

Two further traps in the same code, both silent:

- The value is filtered by `/^0x[0-9a-fA-F]{40}$/`. **If everything you set fails
  that regex** — a truncated address, a stray quote, a trailing comma producing an
  empty entry — `configured` becomes empty and the site **falls back to the
  hardcoded list** as though you had set nothing.
- `ARGUS_LAUNCH_PORTAL` is `ARGUS_PORTALS[0]`, i.e. the **first** entry. If you
  set a comma-separated list, whichever address you put first is where new
  launches go.

🔴 **And the env var is not sufficient, because the v4 Portal is not a
drop-in.** Measured against the current site code:

| the site calls | on the v4 Portal |
|---|---|
| `launch(...)` selector `0xa3aeecb3` | **does not exist.** The v4 signature is different: selector `0x38af7507`. A launch built by the current site reverts. |
| `launches(address)` → a **10-field** tuple with `tickBond`, `bonded`, `pool`, `processor` | returns a **5-field** tuple: `(creator, tickStart, tokenIsToken0, locker, positionId)`. Nothing to decode the old shape from. 🔴 **Both carry the identical selector `0x1f2d8550`** — see below. |
| `argusFeeBps()` | **does not exist.** There is no tax stream on the v4 line, so there is no protocol tax fee. |
| `allTokens(uint256)`, `tokenCount()` | these two do exist and behave the same. |

🔴 **`launches(address)` is the dangerous row and it is dangerous for a reason
the table cannot show.** The v4 `launch(...)` has a *different selector*, so a
launch built by the current site reverts — loudly, immediately, and you will
find it in five minutes. `launches(address)` is `0x1f2d8550` **on both
contracts** (measured against both compiled ABIs). The call therefore
**succeeds**, and it is the *decode* that goes wrong: a 5-field answer read as a
10-field tuple. Depending on your client that is a thrown error, a truncated
read, or ten fields of garbage where `bonded` and `pool` used to be. **This is
the same failure shape as the dead tracker in §7c, one layer out — success is
not the thing to check.** Probe your integration by comparing the *decoded field
count*, never by asking whether the selector exists.

Concepts the v4 line does not have at all, which the site currently renders:
**a pool address** (v4 pools live inside the PoolManager singleton; use
`ArgusV4Portal.poolIdFor(token)`, a `bytes32`), **bonding / graduation**
(there is no `bondFdvUsdc6` and no `bond()`), and **taxes** (no buy tax, no sell
tax, no processor, no dividend split).

*Not measured:* exactly how the current site renders a v4 Portal — we did not run
it. What is certain is the ABI mismatch above, read from both contracts.

### 8.4 The pad register — seven files name the pads, and they are already behind

The repo's own tooling keeps hardcoded lists of Argus pads. Found by searching
for both live v3 Portal addresses across every `.mjs`, `.ts`, `.tsx`, `.md`,
`.sol` and `.json` outside `node_modules` and build output:

| file | symbol | needs the new v4 Portal |
|---|---|---|
| `contracts-ark/tools/checkup.mjs:183` | `KNOWN_LAUNCHPADS` | yes |
| `contracts-ark/tools/measure/tokens.mjs:3` | `PADS` | yes |
| `contracts-ark/tools/measure/creation.mjs:5` | `TARGETS` | yes |
| `contracts-ark/DEPLOYED.md` | the tables | yes |
| `ark-web/lib/arc.ts:149` | `DEPLOYED_PORTALS` | **only if** 8.3 is resolved first |
| `contracts-ark/tools/launch.mjs:101` | `PORTAL` | v3 CLI; leave it on the v3 pad |
| `ARGUS_INTEGRATION.md`, `argus-abi.json` | the integration docs | yes, if third parties read them |

🔴 **All four of those are already stale, before v4 exists.** A third v3 pad,
`0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`, was deployed 2026-09-04 and is
named in `tools/launch.mjs`, `ark-web/lib/arc.ts`, `tools/LAUNCH.md`,
`ARGUS_INTEGRATION.md` and `argus-abi.json` — and in **none** of
`checkup.mjs`, `measure/tokens.mjs`, `measure/creation.mjs` or `DEPLOYED.md`.
Anything measured with those three tools today is already reporting on two pads
out of three, and `DEPLOYED.md` does not record the third pad either (measured:
zero occurrences of that address in the file). The v4 Portal makes it two out
of four.

### 8.5 The cranks — nothing pays anyone until something sends a transaction

Every value-moving path on the v4 line is permissionless and happens **only
because something calls it**. Until then, money accrues and from outside it looks
like a plain token.

| call | on | what it does | who calls it |
|---|---|---|---|
| `collect()` | `ArgusV4FeeLocker` | harvests LP fees out of the position | anyone. Nothing runs it by default. |
| `claim()` | `ArgusV4FeeLocker` | creator or treasury withdraws their harvested share | the recipient |
| `distribute(address[])` | `ArgusV4RewardTracker` | pushes rewards to a batch of holders | anyone |
| `claim()` / `withdraw()` | `ArgusV4RewardTracker` | a holder pulls their own | the holder |
| `syncDeposit()` | `ArgusV4RewardTracker` | accounts value that arrived natively (see 8.2) | anyone |

Your site needs either a keeper running `collect()` on a schedule, or buttons —
and if it has neither, say so on the page rather than letting a creator infer
that fees are being paid out.

### 8.6 `logo()` — one staticcall, easy to miss

The launched token exposes `logo()` (selector `0xfb7f21eb`) returning the URI.
It is *also* in the `TokenCreated` event as `imageURI`. Explorers and wallets
staticcall `logo()`; a site that only reads the event will still work, but
anything reading the token directly needs that selector.

### 8.7 `launchFdv(token)` — the opening valuation, and the only price anchor stored

`ArgusV4Portal.launchFdv(address)` returns the `startFdvUsdc6` the launch was
priced at, 6 decimals. There is no bond FDV and no milestone, so this is the only
valuation the Portal keeps. If your launch cards show "launched at $X", this is
where X comes from.

### 8.8 🔴 WHO SIGNS THE LAUNCH BECOMES THE CREATOR — and a contract that cannot receive native loses every fee it earns

**The Portal does not ask who the creator is. It takes `msg.sender`.**
`ArgusV4Portal._deployParts:618-622` initializes the locker with
`(treasury, msg.sender, lockerTreasuryBps)` and `_record:911` stores
`creator: msg.sender`; `V4LaunchParams` has four fields and **no address**. So
whatever account or contract signs `launch()` is the creator, permanently —
`ArgusV4FeeLocker.creator` is written once at `:388` and **there is no setter**.

⚠️ **THIS PARAGRAPH IS ABOUT THE v4 LINE ONLY.** On the v3 line that is live today
the creator comes from the CONFIG, not from `msg.sender`: `ArgusPortal` initializes
`ArgusFeeLocker` with `p.tax.creatorWallet`, which is the address a creator types on
the launch form, and it rejects a zero one on every launch (audit finding L-7). The
permanence and the loss below are identical on both lines. Only who chooses the
address differs, so on v3 read every "whoever signs" below as "whatever the form
said". The v3 write-up is in `README.md`, "Known open risks".

🔴 **If that is a contract with no `receive()` and no payable `fallback()`, its
entire share of every fee harvest is destroyed, silently, forever.** The failure
sequence:

1. A harvest is cranked. The creator's share is pushed with
   `to.call{value: …, gas: 100_000}("")` — `ArgusV4FeeLocker.sol:577`.
2. The call finds no `receive()` and fails. **The push never reverts by design**
   (`:574-584`): the share is parked in `claimableNative18[creator]` and the
   crank carries on. **The treasury is paid normally and nothing reports a
   problem** — which is what makes it quiet.
3. The creator calls `claim()` to recover it. `claim()` (`:648-657`) pays
   `msg.sender.call{value: …}` at full gas and reverts `NativeTransferFailed()`
   **on the same absence**. The revert undoes the zeroing; the balance stays
   parked; the caller has spent gas and recovered nothing.

**Measured, not reasoned** — driven through `launch()` with no cheatcode
(`MEASURE_IN_KIND_STRANDING.md` §5): a creator contract without `receive()`
parked **1,172,286 usdc6** unrecoverably, and the control with `receive()` — same
shape, same trades, same cranks — was paid **the identical 1,172,286 in full**.

**There is no owner, no pause, no upgrade and no sweep on any contract in this
system (§9), so this is not recoverable by you, by us, or by the creator.**

**What to do about it, and it is not code:**

- ✅ **Tell creators: launch from a wallet, or from a contract with a
  `receive() external payable`.** Put it in the launch flow, not only in a doc.
- ✅ **If your front end lets a contract sign the launch** — a multisig, a
  factory, a vesting wrapper — **say this on the confirm screen.**
- ❌ **Do not add a Portal-side guard for it.** A contract cannot be tested for
  "will accept native later" without sending it value, and a launch has none to
  send. It would be a check that cannot be written correctly.
- ✅ **A FRONT-END probe is a different thing and is not covered by that ❌.**
  The Portal cannot send value; a front end can read the deployed address before
  anything is signed. `ark-web`'s launch form does: `getCode`, and for an address
  that has code an `eth_call` carrying empty calldata, which Solidity dispatches
  to `receive()` or to `fallback()` and which REVERTS when there is neither. A
  revert refuses the launch. Verified on Arc mainnet against the live Portal,
  which has no `receive()` by design, and against the ARGUS token, which has one.
  It proves an address cannot be entered and it cannot prove one will accept
  value later, which is why the ✅ items above stay.
- ⚠️ **Never advise "just call `claim()`" on a parked contract creator.** On this
  address `claim()` reverts. A rising `claimableNative18` there is the running
  total of what is already lost, not a queue.

🔴 **This is self-selected and no contract change is proposed.** The creator chose
the address; it is their money going to their own contract at their own
instruction. That makes it something the pad must **say**, clearly and early —
not something the pad should forbid. The keeper does not refuse it either, and
should not: the address is an ordinary contract and refusing every contract
creator would stop legitimate launches without recovering a wei. Full write-up:
`KEEPER.md` §9.8.

---

## 9. If something is wrong after the deploy

**There is no recovery path and this section is short because there is nothing
to say beyond it.** No owner, no pause, no upgrade, no setter. Correcting any one
of the eleven immutables across the token implementation and the Portal means:

1. Deploy a new set of five, from scratch, with the corrected value.
2. Every token launched from the old Portal keeps pointing at the old Portal,
   forever. They keep trading and they keep the defect.
3. Point the front end at the new Portal (§8.3) and keep the old one in any
   *read* list so its tokens do not disappear.

**Which is why steps 4 and 7 are not optional.**

---

## 10. Where the reasoning lives

You do not need these to run the deploy. They are here for afterwards, and for
whoever asks why.

| document | what it holds |
|---|---|
| `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` | how the two-PoolManager question was resolved, every assertion with the mutation proving it fires, and what was **not** measured |
| `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` | the original sizing of this gap, and the six probes behind the three silent failures |
| `ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` §9 | the ERC-6909 census that first found the second PoolManager |
| `V4_PORTAL_REPORT.md`, `V4_LAUNCH_TOKEN_REPORT.md` | the contracts themselves |
