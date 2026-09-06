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
holds $22,463.54, is named by the live StateView, the live PositionManager and
the live UniversalRouter, and is the address in Uniswap's own repository.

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

Then edit `.env` and set exactly these three:

```bash
ARC_RPC_URL=https://rpc.arc-scan.org
ARGUS_V4_TREASURY=0x...              # your treasury. IMMUTABLE.
ARGUS_V4_LOCKER_TREASURY_BPS=1000    # treasury's cut of LP fees, out of 10000.
                                     # 1000 = 10%; the creator gets the other 90%.
```

**These names are new and share nothing with the v3 scripts on purpose.** Forge
loads `.env` automatically, so if the v4 script read `ARK_PORTAL_TREASURY` it
would silently pick up a value you set for a different contract months ago.

`ARGUS_V4_LOCKER_TREASURY_BPS` is permanent and has no setter. It may be
anything from 0 to 10000. Note that **0 is legal** — it means the treasury takes
nothing from LP fees forever — so read it back in §6 rather than assuming.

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
Ran 5 test suites: 31 tests passed, 0 failed, 0 skipped (31 total tests)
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
=== Argus v4: launchpad infrastructure deployed ===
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

### What to do when an assertion fires

Every refusal names itself. **None of them is a reason to edit the script.**

| message | what happened | what to do |
|---|---|---|
| `wrong chain: expected Arc 5042` | your RPC is not Arc mainnet | fix `ARC_RPC_URL`. Arc *testnet* is 5042002 and has no Uniswap deployment. |
| `no v4 PoolManager at the pinned address` <br> `no v4 StateView at the pinned address` | the RPC answered, but there is no code there | you are on the wrong chain, or the RPC is serving stale/partial state. Try an alternate RPC before believing it. |
| `StateView names a different PoolManager: wrong venue?` <br> `PositionManager names a different PoolManager: wrong venue?` | 🔴 **stop and escalate.** | Either the constants in the script are wrong or Uniswap redeployed on Arc. **Do not edit the constant to make this pass.** This is the assertion that exists to catch §2 above. |
| `ARGUS_V4_TREASURY is the zero address` | unset or set to `0x0` | set it in `.env`. Note that forge will *also* say this if the variable is missing entirely. |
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

# the Portal's seven
cast call $P "poolManager()(address)"       --rpc-url $ARC_RPC_URL
cast call $P "positionManager()(address)"   --rpc-url $ARC_RPC_URL
cast call $P "stateView()(address)"         --rpc-url $ARC_RPC_URL
cast call $P "tokenImpl()(address)"         --rpc-url $ARC_RPC_URL
cast call $P "feeLockerImpl()(address)"     --rpc-url $ARC_RPC_URL
cast call $P "treasury()(address)"          --rpc-url $ARC_RPC_URL
cast call $P "lockerTreasuryBps()(uint16)"  --rpc-url $ARC_RPC_URL

# runtime code hashes, for the record
for A in $C $TR $T $L $P; do
  echo "$A $(cast keccak $(cast code $A --rpc-url $ARC_RPC_URL))"
done

# and the block you are recording all of this at
cast block-number --rpc-url $ARC_RPC_URL
```

**Check, by eye, all four of these:**

1. `token.poolManager()` and `portal.poolManager()` are **the same address**, and
   it is `0x8366a39CC670B4001A1121B8F6A443A643e40951`.
2. `token.quoteAsset()` is `0x3600000000000000000000000000000000000000`.
3. `token.trackerImpl()` is the tracker address printed by §5, and
   `token.launchConfig()` is the config address printed by §5.
4. `portal.treasury()` is **your** treasury. Read it twice.

Then append a v4 section to `DEPLOYED.md` in the same shape the v3 entries use:
the five addresses, the constructor arguments, chain id 5042, the block, and the
five runtime hashes — with a line saying they were read back off chain rather
than copied from the script's output. A skeleton is already in `DEPLOYED.md`
under **"Argus v4 — NOT DEPLOYED"**; replace it.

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
  "(,,,)" \
  0x0000000000000000000000000000000000000000000000000000000000000000 \
  --rpc-url $ARC_RPC_URL --private-key $ARK_DEPLOYER_KEY
```

The four launch fields are `name`, `symbol`, `totalSupply` (1e27 = one billion
tokens at 18 decimals) and `startFdvUsdc6` (2500000000 = $2,500 opening
valuation, at 6 decimals). The launch is **not payable** — it costs gas and
nothing else.

If it reverts with `LaunchGriefed`, the Portal tried 64 salts and every resulting
pool already existed. Re-send with a different final argument (`0x…01`).

Then find the token, and its tracker:

```bash
export N=$(cast call $P "tokenCount()(uint256)" --rpc-url $ARC_RPC_URL)
export TOK=$(cast call $P "allTokens(uint256)(address)" $((N-1)) --rpc-url $ARC_RPC_URL)
export TRK=$(cast call $TOK "rewardTracker()(address)" --rpc-url $ARC_RPC_URL)
echo "token $TOK  tracker $TRK"
```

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
| `launches(address)` → a **10-field** tuple with `tickBond`, `bonded`, `pool`, `processor` | returns a **5-field** tuple: `(creator, tickStart, tokenIsToken0, locker, positionId)`. Nothing to decode the old shape from. |
| `argusFeeBps()` | **does not exist.** There is no tax stream on the v4 line, so there is no protocol tax fee. |
| `allTokens(uint256)`, `tokenCount()` | these two do exist and behave the same. |

Concepts the v4 line does not have at all, which the site currently renders:
**a pool address** (v4 pools live inside the PoolManager singleton; use
`ArgusV4Portal.poolIdFor(token)`, a `bytes32`), **bonding / graduation**
(there is no `bondFdvUsdc6` and no `bond()`), and **taxes** (no buy tax, no sell
tax, no processor, no dividend split).

*Not measured:* exactly how the current site renders a v4 Portal — we did not run
it. What is certain is the ABI mismatch above, read from both contracts.

### 8.4 The pad register — four files name the pads, and they are already behind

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

🔴 **Three of those four are already stale, before v4 exists.** A third v3 pad,
`0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`, was deployed 2026-09-04 and is
named in `tools/launch.mjs`, `ark-web/lib/arc.ts`, `tools/LAUNCH.md`,
`ARGUS_INTEGRATION.md` and `argus-abi.json` — and in **none** of
`checkup.mjs`, `measure/tokens.mjs`, `measure/creation.mjs` or `DEPLOYED.md`.
Anything measured with those three tools today is already reporting on two pads
out of three. The v4 Portal makes it two out of four.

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
