# Is there an off-switch on Arc? — a live-state measurement

Chain 5042 (Arc mainnet). Read-only. No transaction was sent, no key was used,
and nothing was deployed to produce any number in this document.

**The answer, in three lines.** There is **no on-chain off-switch** on any of the
client's three pads: no owner, no pause, no upgrade path, and a launch simulated
from a stranger's address succeeds on all three, at four separate pins.
The client has **three** live pads on Arc, not the two any single file in this
repo records. The only lever is the front end — and the fee plumbing behind the
pads is immutable and permissionlessly crankable, so it does not go away when the
front end does.

This was measured on Arc's own contracts. The Robinhood Chain result was treated
as a hypothesis about Arc, not a finding about it; it happens to land the same
way, and the evidence below is Arc's, not a citation.

- Repo: `iRedFox/ArgusPad`, branch `measure/arc-off-switch`, cut from
  `origin/arc-chain` at `4776699d7310a10cf2d3e248b434931948fb200c`.
- RPC: `https://rpc.arc-scan.org`

## 0. Instrument

Everything below is an `eth_call`, `eth_getLogs`, `eth_getCode`, `eth_getStorageAt`
or `eth_getBalance` against `https://rpc.arc-scan.org`. No transaction was signed,
nothing was deployed, and no key was used.

| property | measured |
|---|---|
| `eth_chainId` | `0x13b2` = **5042** |
| `web3_clientVersion` | `arcscan-rpc-gateway/1` |
| block pinned for every number below | **19,394,800** |
| pin block hash | `0xd71f944f52658e076423f1b4037f925a1e8e60ccade2773788cb8febc73cd21f` |
| pin timestamp | 1788665123 |
| additional pins used for the off-switch verdict (§1.3) | 19,124,883 · 19,250,000 · 19,426,000 |
| second pin's hash | `0x0e55410b8bb252b592e178ca3d697e95edd206b5a5cb7411044eda585fe5ac02` (19,426,000) |
| chain head when the corrections in this document were measured | 19,426,689 |
| block 1 timestamp | 1778853531 (2026-05-15 13:58:51 UTC) |
| implied rate | ~170,700 blocks/day over a 113.6-day chain |

**Archive depth: full history, and this is a discriminating test, not a hopeful
one.** `eth_getBalance` on `address(0)` answers `0x0` at every block, which proves
nothing — an empty account is empty everywhere. Two reads that *change* were used
instead:

- `0x3600…0000.totalSupply()`: **1e10** at block 1, **3.9758e12** at 5,000,000,
  **4.667e10** at 10,000,000, **8.7795e12** at 15,000,000, **4.3593e12** at the pin.
  Five different answers at five depths.
- The deployer's nonce: **204** at 15,000,000, **282** at 18,298,471, **287** at
  18,298,472, **355** at the pin.

So Arc serves genuine archive state from genesis, not a recent window. This
contradicts an earlier note in this program that put retention at "~5.4 days";
that note is wrong and every number in this document is reproducible at the pin.

**Two prompt assumptions were falsified and are recorded rather than inherited.**
JSON-RPC batching is **not** refused — a two-call batch returned both results.
Topic0 OR-arrays **work and are additive** — over the ARGUS launch block
**18,819,901**, filtered to the pad `0x0F1C7Cb2…`, `[0x875522b0…]` (the deployed
`TokenCreated`) returned 1 log, `[0x21cef7e4…]` (`CurveOpened`) returned 1, and the
OR of the three-element set **`{0x875522b0…, 0x3db8d3d2…, 0x21cef7e4…}`** returned
exactly 2 logs across 2 distinct topic0 values — additive, with the absent
`0x3db8d3d2…` contributing nothing. ⚠️ **The set has to be named or the sentence is
not reproducible**: that block carries four logs, so the equally plausible set
`{0x875522b0…, CurveOpened, PartsDeployed}` returns 3 across 3 and demonstrates the
same property with different numbers.

**What did bite: rate limiting.** The endpoint returns `-32005
edge_rate_limited` under concurrency. The first version of the sweep in this run
matched that message with a regex containing the word `limit`, which also matches
the result-cap message, so throttling would have triggered range-splitting instead
of a retry and silently under-reported. It was caught before any conclusion was
drawn from it, the sweep was rewritten to branch on the error **code** (`-32005`)
rather than the message, and the corrected sweep reports uncovered ranges
explicitly rather than dropping them.

### The measured error surface

| condition | response |
|---|---|
| range > 10,000 blocks | `-32614 eth_getLogs is limited to a 10,000 range` |
| throttled | `-32005 edge_rate_limited`, with `retry_after_seconds` |
| block above head | `-32001 block not found` |

## 1. Is there an off-switch at all?

**No. On all three of the client's pads, `launch()` can be called by anyone,
forever, and there is no transaction any key can send that stops it.** That is
established on the deployed runtime rather than on the source — and the reason is
*not* that the two disagree. An earlier draft of this document said they did;
§1.4 now measures that they agree exactly, and records how that error was made.
The runtime is used because it is the thing that executes, and because a function
or event signature written out by hand is not evidence about either one.

### 1.1 The source, named for the record

`contracts-ark/src/ArgusPortal.sol:132` — `contract ArgusPortal is
ReentrancyGuard`. Not `Ownable`, not `Pausable`. `launch()` at `:380` is declared
`external payable nonReentrant`, and every guard inside it is a shape check on the
caller's own arguments:

- `:386` `InvalidConfig` — zero supply, zero start FDV, or bond FDV ≤ start FDV
- `:409` `CreatorWalletRequired` — zero creator wallet
- `nonReentrant`

None of those is a permission. `contracts-ark/src/ArgusV4Portal.sol:323` is the
same shape (`is ReentrancyGuard`, `launch()` at `:570` `external nonReentrant`,
guards `InvalidConfig` and `SupplyTooLarge`) — but see §2, it is not deployed.

### 1.2 The deployed runtime — the dispatch table has no gate to call

`eth_getCode` at the pin, PUSH4 immediates extracted from the dispatch region:

**All three of the client's pads are read here, and that matters because they are
three different contracts** — 15,923 / 16,048 / 16,176 bytes. Nothing measured on
one of them transfers to another by bytecode identity, so each column below is its
own measurement.

| selector | function | ArkPortal `0x31198FF0…` (n286) | ArgusPortal `0x0F1C7Cb2…` (n323) | ArgusPortal `0xBed9880A…` (n337) |
|---|---|---|---|---|
| `0xa3aeecb3` | `launch(...)` *(taken from the build output, §1.4)* | present | present | present |
| `0x9f181b5e` | `tokenCount()` | present | present | present |
| `0x61d027b3` | `treasury()` | present | present | present |
| `0x2e8d966f` | `argusFeeBps()` | **absent** | present | present |
| `0x75087a1f` | `arkFeeBps()` | present | **absent** | **absent** |
| `0x8da5cb5b` | `owner()` | **absent** | **absent** | **absent** |
| `0x5c975abb` | `paused()` | **absent** | **absent** | **absent** |
| `0xf2fde38b` | `transferOwnership(address)` | **absent** | **absent** | **absent** |
| `0x3659cfe6` | `upgradeTo(address)` | **absent** | **absent** | **absent** |

The `argusFeeBps`/`arkFeeBps` split is the positive control, and it now runs three
ways: the same extractor that reports `owner()` absent on all three finds
`arkFeeBps` on the pre-rebrand pad and correctly reports it missing from both
Argus-era pads, and finds `argusFeeBps` on those two and correctly reports it
missing from the first. The extractor can see a present selector and can see a
missing one, on each of the three contracts separately.

Confirmed by call as well as by bytecode, at the pin — **every cell measured, none
inferred from a sibling**:

```
                                 n286            n323            n337
owner()                          revert          revert          revert
paused()                         revert          revert          revert
transferOwnership(0x…01)         revert          revert          revert
treasury()            <- control 0x934DEA9A…     0x934DEA9A…     0x934DEA9A…
tokenCount()          <- control 0               1               1
argusFeeBps()         <- control revert          100             100
arkFeeBps()           <- control 100             revert          revert
lockerTreasuryBps()              1000            1000            1000
devBuyMaxBps()                   10000           10000           10000
v3Factory()                      0xf0dB7b58…     0xf0dB7b58…     0xf0dB7b58…
positionManager()                0x39654A85…     0x39654A85…     0x39654A85…
```

The controls answering — four of them, and two that *split* the pads rather than
merely returning — is what makes the reverts a finding rather than a broken call
path.

**The question was not answered from an owner variable's existence.** There is no
owner variable. There is no `owner()`, no `paused()`, no setter for `treasury`,
`argusFeeBps`, `lockerTreasuryBps` or `devBuyMaxBps`, and no admin function of any
kind in either dispatch table.

### 1.3 The decisive test: the launch path replayed from a stranger

A dispatch table shows what exists; it does not prove what executes. So the
verbatim calldata of the one real launch was replayed as an `eth_call` from an
address that has never done anything on this chain.

Source transaction: `0x0a1bf7818c3003f4d8975b764626fb8e732857e3679c86a186d5e85f2464581c`,
from the deployer, 964 bytes of calldata, selector `0xa3aeecb3`. **Two things were
changed from the real transaction, not one:** the salt word (head word 2) was
replaced with `0xdede…de`, and `value` was set to 0, which removes the dev buy.
Everything else is byte-identical. The second change is not cosmetic and is called
out here because §4.2 shows the dev-buy path has an external dependency the bare
path does not — so this test establishes that a **bare** launch is open to anyone,
and §4.2 is where the dev-buy variant is measured.

**Run on all three pads, from two unrelated addresses, at four pins.** Both
strangers have nonce 0, balance 0 and no code at the pin.

```
                                    from 0x1111…1111        from 0x2222…2222
n286 ArkPortal   0x31198FF0…5756    SUCCESS 0x…69b75df0     SUCCESS 0x…b6f9552b
n323 ArgusPortal 0x0F1C7Cb2…587A    SUCCESS 0x…61087439     SUCCESS 0x…c6b7df80
n337 ArgusPortal 0xBed9880A…246C    SUCCESS 0x…8b501818     SUCCESS 0x…15f4aada
```

Identical at **19,124,883 · 19,250,000 · 19,394,800 · 19,426,000** — the first just
after the newest pad's own first launch, the last a few hundred blocks behind a
head that moved during the run. **Twenty-four observations, three pads, four pins,
no disagreement.** This is the one verdict in this document that is not
single-pin; see §6.9.

**All three controls on this test fire, on every pad.**

1. *The harness can see a refusal.* The same call with `totalSupply` set to 0
   returns `execution reverted, data: 0x35be3ac8` **on all three pads**, and
   `0x35be3ac8` is exactly `cast sig 'InvalidConfig()'`. Had a permission check
   refused the stranger, it would have surfaced on the same path in the same way.
   It did not, on any of the three.
2. *The call is really executing, not returning a stub.* The returned token
   address varies with `msg.sender` on every pad — the CREATE2 salt-grind deriving
   an address from the caller. A constant would not move.
3. *The return value is independently reproducible by a different code path.*
   `predictToken(address,bytes32)` is a public view on the pads. On the live pad
   `0xBed9880A…`, `predictToken(0x1111…1111, 0xdede…de)` returns
   `0xbeC258e4C38710c062F1C1def27eF2eA8B501818` and
   `predictToken(0x2222…2222, 0xdede…de)` returns
   `0x08a7f160CaC9D09bF9DcC1b855f39C6315F4aAda` — **exactly the two addresses the
   replay produced**, computed by a function that does not run the launch at all.

An address with zero balance, zero nonce and no relationship to the client can
launch a token on **any of the three pads**. Simulated, not sent.

### 1.4 A hand-written signature is not evidence — and this document made that mistake twice before catching it

🔴 **CORRECTION. An earlier version of this section reported that "this repo's
source and its deployed bytecode diverge." That is FALSE, and the error was in the
instrument, not in the repo.** It was load-bearing — §1 cited it as the reason to
read the runtime, and §6.4 cited it as a reason to distrust the v4 source reading —
so it is corrected here in full rather than quietly dropped. Both of the "two wrong
answers" this section was written to record turned out to be the same wrong answer,
made twice: **a signature typed out by hand and then hashed.**

**Item 1 — the `TokenCreated` topic. The source and the chain agree exactly.**

`src/ArgusPortal.sol:252-262` declares **nine** parameters:

```solidity
event TokenCreated(
    address indexed token, address indexed creator,
    string name, string symbol, address pool,
    string imageURI, string website, string twitter, string telegram
);
```

```
keccak(TokenCreated(address,address,string,string,address,string,string,string,string))
  = 0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255   <- what the chain emits
keccak(TokenCreated(address,address,string,string,address,string,string,string))
  = 0x3db8d3d2cf074394fe1c6deb7f1ae2144d4f517fec9f8eb5a945beebbc03e117   <- the "source-derived" topic
```

The second is the first with **`string telegram` dropped**. The nine-parameter
signature the source actually declares hashes to precisely the topic the deployed
Portal emits. There is no divergence: the event's name is unchanged, its argument
list is unchanged, and the sweep that "returned zero logs across all 19.4M blocks"
returned zero because it was swept on a signature that exists nowhere — not in this
repo, and not on the chain.

**Confirmed a second, independent way, from the log payload rather than from a
hash.** The real `TokenCreated` log at block 18,819,901 carries **17 data words**.
A nine-parameter event has seven non-indexed values behind its two indexed
addresses, and that layout accounts for all 17 words exactly; the eight-parameter
layout accounts for 15 and leaves two unread. (Note that ABI *decoding* alone does
not discriminate — both layouts parse without error, returning `"Argus"`,
`"ARGUS"`, pool `0x6A3bAcAa…` and the IPFS image URI. The word count is what
separates them, and so is the topic hash.)

⚠️ **And the corroboration this section previously cited is the error's origin, not
an independent witness.** `ark-web/lib/launchDates.ts:30-45` writes out
`TokenCreated(address,address,string,string,address,string,string,string)` and
attributes it to `contracts-ark/src/ArgusPortal.sol`. That is the eight-parameter
string. The comment is where it came from; citing it confirmed nothing.
**The constant that file actually uses is correct** —
`TOKEN_CREATED_TOPIC = "0x875522b0…"` — so `launchDates.ts` *behaves* correctly and
only its stated reason is wrong. It needs a comment fix, not a code fix (§6.10).

**Item 2 — the launch selector was one `jq` away from the source tree.** The
signature previously hashed here,
`launch((uint256,uint256,uint256,(uint16,uint16,address,uint16,uint16,uint16)),(string,string,string,string,string),bytes32)`
→ `0xbc66e59e`, does not appear anywhere in this repo. The repo's own build output
gives the real one directly:

```
$ jq -r '.methodIdentifiers | to_entries[] | select(.key|startswith("launch"))' \
     out/ArgusPortal.sol/ArgusPortal.json
a3aeecb3  launch((string,string,uint256,uint256,uint256,(uint16,uint16,uint16,uint16,uint16,address,uint32,uint96)),(string,string,string,string),bytes32)
```

Recovering it from a live transaction worked, but it was never necessary, and
needing to do so demonstrated nothing about the source.

**The decisive test, which this document should have run first: compare the
deployed runtime against the repo's own compiled artifact.** Deployed bytecode at
the pin, against `contracts-ark/out/`:

| contract | nonce | artifact | chain | differing bytes |
|---|---|---|---|---|
| `ArgusFeeLocker` | 336 | 5,006 B | 5,006 B | **0 — byte-for-byte identical, metadata included** |
| `ArgusDividendTracker` | 335 | 7,392 B | 7,392 B | **0 — byte-for-byte identical** |
| `ArgusTaxToken` | 333 | 11,166 B | 11,166 B | 32, all inside the CBOR IPFS hash |
| **`ArgusPortal`** *(the current pad)* | 337 | 16,176 B | **16,176 B** | 460 in 30 runs — **30 of 30 explained**: 29 fall inside spans the artifact's own `deployedBytecode.immutableReferences` declares, 1 is the 32-byte metadata hash. **Unexplained runs: zero.** |

The immutables the diff recovers from the deployed bytes are exactly the values
`eth_call` returns in §1.2: `v3Factory 0xf0db7b58…3918`,
`positionManager 0x39654a85…1377`, `treasury 0x934dea9a…0705`,
`tokenImpl 0x59466ac3…644f`, `processorImpl 0xe6300111…c26c`,
`trackerImpl 0x9ec65ea6…4d34`, `feeLockerImpl 0xc247e34b…0570`, `0x64` = 100 bps,
`0x03e8` = 1000 bps, `0x2710` = 10000 bps.

*Controls on the differ, both firing.* Flipping a single byte of the deployed code
outside every declared immutable span and outside the metadata trailer moves the
result to 461 differing bytes in 31 runs with **1 unexplained** — it can see an
unexplained byte. And the same artifact against the *other* pad (`0x0F1C7Cb2…`,
16,048 B) reports a size mismatch rather than a match — it does not call two
different contracts the same.

**So this working tree compiles to the deployed current pad exactly, and to two of
its four siblings byte-for-byte including metadata. There is no source/bytecode
divergence in this repo.** The *practice* this section recommends survives and is
kept — read the deployed runtime, take selectors from the build output or from the
chain, never from a signature typed out by hand — but its justification is that a
hand-written signature is not evidence, not that the source is untrustworthy.

**The consequence for §2: the census below is swept on the topic the chain emits,
which is also the topic this repo's source declares.**

## 2. Live portals on 5042, and whose keys

### 2.1 How the population was counted

Swept `eth_getLogs` from **block 0 to the pin**, no address filter, on an
OR-array of four topic0 values: `TokenCreated` as the chain emits it
(`0x875522b0…`), `0x3db8d3d2…`, `CurveOpened` and `PartsDeployed`. 1,940 chunks of
10,000 blocks.

⚠️ **One of those four topics was included on a false premise (§1.4).**
`0x3db8d3d2…` was believed to be "the topic this repo's source implies"; it is
keccak of an eight-parameter signature that appears in neither the source nor the
chain, so it could only ever have returned zero, and it did. It contributed nothing
to the emitter set. **A single-topic sweep on `0x875522b0…` alone reproduces this
section exactly** — re-run genesis→pin, 1,940 ranges, **0 uncovered**: 235 logs, 8
emitters, per-emitter counts identical to the table in §2.3. The extra topics were
harmless, but the census does not depend on them.

**Coverage is complete and the gaps were closed, not dropped.** The first pass
left **13 ranges** uncovered, all `exhausted retries` under throttling. They were
re-run individually with longer backoff; **all 13 returned, 0 still uncovered**,
and they contained 3 additional logs (all from `0xcad7ee36…`). Every block from
genesis to 19,394,800 is covered.

**The sweep has an independent cross-check and it agrees exactly.** Where a pad
exposes `tokenCount()`, the contract's own counter equals the number of logs the
sweep attributed to it: `0xcad7ee36…` **196 = 196**, `0x24196cd6…` **11 = 11**,
`0xe18afd44…` **1 = 1**, ArgusPortal `0x0F1C7Cb2…` **1 = 1**, `0xBed9880A…`
**1 = 1**, ArkPortal **0 = 0**. **Six pads, not five** — an earlier version of this
document missed that `0xe18afd44…6fa7` exposes a counter (§6.8). A sweep that had
silently under-reported would not land on the contracts' own numbers.

**235 token launches by 8 distinct emitters.** Two of them are the client's.

### 2.2 Attribution is by CREATE derivation, not by `treasury()`

All three of the client's pads return the same `treasury()`
(`0x934DEA9Ab179De155db10519aA89a8C418C50705`) — but a shared treasury is not
evidence of ownership, so it was not used. Instead, every CREATE address for the
deployer key `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4` at nonces 0–400 was
derived and intersected with the emitter set. Exactly three matched:

| nonce | address | what |
|---|---|---|
| 286 | `0x31198FF00ADE358Ce533e8eA728e25E4810d5756` | ArkPortal (pre-rebrand) |
| 323 | `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` | ArgusPortal, launched ARGUS |
| 337 | `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` | ArgusPortal, **current** |

The other five emitters are not CREATE-derived from that key at any nonce in
0–400. They are also structurally different contracts — none carries the
`0xa3aeecb3` launch selector, none carries `argusFeeBps`/`arkFeeBps`, and their
`treasury()` values differ or revert.

### 2.3 The live population

Owner and launch count read at block **19,394,800**.

| # | pad | client's? | launches | launch stoppable? | owner at the pin | owner is |
|---|---|---|---|---|---|---|
| 1 | `0xcad7ee36…9c8b` | no | **196** | not measured | `0xe740d161…7683` | EOA (nonce 8303) |
| 2 | `0x86f7ac9f…890b` | no | 19 | not measured | `owner()` reverts | — |
| 3 | `0x24196cd6…6f29` | no | 11 | not measured | `0x0f7972e8…fa7f` | EOA (nonce 18) |
| 4 | `0xcad2c404…8398` | no | 4 | not measured | `owner()` reverts | — |
| 5 | `0x3ca7bbd5…d3bc` | no | 2 | not measured | `owner()` reverts | — |
| 6 | `0xe18afd44…6fa7` | no | 1 | not measured | `owner()` reverts | — |
| 7 | **`0xBed9880A…246C`** | **YES** (nonce 337) | 1 | **NO — open to anyone** | **none exists** | — |
| 8 | **`0x0F1C7Cb2…587A`** | **YES** (nonce 323) | 1 | **NO — open to anyone** | **none exists** | — |
| 9 | **`0x31198FF0…5756`** | **YES** (nonce 286) | 0 | **NO — open to anyone** | **none exists** | — |

Pad 9 emitted no launch events and its own `tokenCount()` is 0, so it appears in
this table from the tree and from CREATE derivation, not from the sweep.

🔴 **Where the "launch stoppable? NO" cells come from, stated because an earlier
version of this document got it wrong.** In that version, §1.2 and §1.3 measured
**two** pads — `0x0F1C7Cb2…` and `0x31198FF0…` — and this table nonetheless carried
`NO — open to anyone` and `owner at the pin: none exists` for **`0xBed9880A…`**,
the newest and only actively-served pad. Those two cells were a *conclusion drawn
from the other two pads*, not a measurement, and the pads are three different
contracts of three different sizes, so nothing transferred by bytecode identity.
The gap has been closed rather than papered over: §1.2 now confirms `owner()`,
`paused()` and `transferOwnership` reverting on all three by call, §1.3 replays the
launch on all three from two strangers at four pins, and §3.1 scans all three for
DELEGATECALL and SELFDESTRUCT. **Every cell in this table is now backed by a
measurement of the contract it names.**

🔴 **"Not measured" is deliberate and is not a soft "no".** The stranger-replay in
§1.3 uses the client's `0xa3aeecb3` calldata. Pads 1–6 do not implement that
selector, so their `execution reverted` is an ABI mismatch, **not** a permission
check. Nothing in this document establishes whether the third-party pads can be
stopped. Their owners are reported because they were read; their stoppability was
not tested.

### 2.4 Chain first, then the tree, then reconcile — and the three disagree

🔴 **It is TEN files, not two, and three of them are live tools.** An earlier
version of this section named `DEPLOYED.md` and the web config and stopped there.
⚠️ **A later version said NINE and was itself one short** — it missed
`contracts-ark/STRANDED_SINCE_MEASUREMENT.md`, which was already on `arc-chain` when
the count was taken. Recounted here mechanically over `git ls-tree -r` rather than by
transcribing a table, case-insensitively, on both trees:

| pairing | files naming exactly those two |
|---|---|
| **`{0x31198FF0…, 0x0F1C7Cb2…}`** — the STALE pair; does not know the current pad exists | `contracts-ark/DEPLOYED.md` · **`contracts-ark/tools/checkup.mjs`** · **`contracts-ark/tools/measure/creation.mjs`** · **`contracts-ark/tools/measure/tokens.mjs`** |
| **`{0x0F1C7Cb2…, 0xBed9880A…}`** — current, but omits the pre-rebrand pad | `ark-web/lib/arc.ts` · `ARGUS_INTEGRATION.md` · `argus-abi.json` · `contracts-ark/STRANDED_SINCE_MEASUREMENT.md` · `contracts-ark/tools/launch.mjs` · `contracts-ark/tools/measure/aggregate.json` |

Four in the stale pairing, six in the current one. A further **ten** files name
exactly *one* pad on this branch (**nine** on `origin/arc-chain`; the tenth is this
PR's own `ARC_OFF_SWITCH_PR_BODY.md`). **On `origin/arc-chain` NO file names all
three. On this branch three do — this report, its remediation and its verification —
and not one of them is a file any code reads**, which is why the remedy below is
still owed.

**The stale group is the expensive one, because three of its four members are
instruments rather than documents.** `tools/measure/tokens.mjs` and
`tools/measure/creation.mjs` enumerate launches and creation history from a
hardcoded pad list that omits `0xBed9880A…` entirely, so the third-party launch on
the current pad cannot appear in either. And `tools/checkup.mjs` — the
buy-side report card — resolves a token's `creator` (which it takes as the launch
transaction's `to`, i.e. the pad) against `KNOWN_LAUNCHPADS`, a two-entry table
that does not contain the current pad.

**Measured, not reasoned:** the third-party launch transaction
`0xe26d110e…9618` has `to = 0xbed9880a0ba12722ba4b8791c0b6f8c74338246c`, and that
address does not appear in `checkup.mjs`. So `KNOWN_LAUNCHPADS[creator] ?? null`
resolves to `null` and the tool reports a token launched on the client's own newest
pad as having **no named launchpad** — precisely the "a token from a pad and a raw
deploy are different objects" distinction that file's own comment calls "the whole
point of section 1".

`DEPLOYED.md` is titled "Argus on Arc mainnet" and presents `0x0F1C7Cb2…` as *the*
ArgusPortal; it predates `0xBed9880A…` and was never updated. `0xBed9880A…` is
named in `ARGUS_INTEGRATION.md`, `tools/LAUNCH.md`, `tools/launch.mjs:101`,
`argus-abi.json` and `ark-web/lib/arc.ts`, and its code first appears at block
**19,056,397** — confirmed by a boundary read: 0 bytes at 19,056,396, 16,176 bytes
at 19,056,397, timestamp 2026-09-04 03:50:20 UTC, exactly the block `arc.ts`
claims.

🔴 **And the remedy §5 used to recommend does not do what it says.**
`ark-web/lib/arc.ts:190-193` builds its portal list from
`NEXT_PUBLIC_ARGUS_PORTALS || NEXT_PUBLIC_ARGUS_PORTAL || NEXT_PUBLIC_ARK_PORTALS ||
NEXT_PUBLIC_ARK_PORTAL`, and falls back to the hardcoded `DEPLOYED_PORTALS` **only
when all four are unset**. So deleting the addresses from the file is a no-op if any
of the four is set on the deployed service. *(None of the four is set anywhere in
this repo — there is no `ark-web/.env.local` — so which one is in force on the
deployed service is not determinable from here. The grep's positive control fires:
it finds the names in `arc.ts` itself.)* And when the list does end up empty,
`arc.ts:224` **throws at module load** — "ARGUS_PORTALS is empty" — which stops the
entire site from starting rather than hiding the launch screen. Removing the launch
route is a code change, not a deletion.

This is the same shape as the Robinhood Chain census, where a config file said
eleven pads and the chain said twenty-five with a twelfth client pad named only
in scripts. Here the direction is reversed — the config *under*-counts the
client's own pads rather than the population — but the lesson is identical: **the
chain is the register, and no document in this repo is currently a complete one.**

### 2.5 Someone other than the client has already launched on the newest pad

The single launch on `0xBed9880A…` produced token
`0x0BFFa97f774824e9dA843699aEDd2835cb1b8022`, and its locker's `creator()` reads
`0x892171d98a37a34613FA22057D8fB8ed534a93C9` — an EOA with nonce **2,975** at the
pin that is not the client's deployer. The same address is `topics[2]` on the swept
`TokenCreated` log and the `from` of the launch transaction `0xe26d110e…9618`, so
three independent readings agree.

🔴 **And the timing matters more than the fact.** The pad's code first appears at
block 19,056,397 — **2026-09-04 03:50:20 UTC**. The stranger's launch is at block
19,124,882 — **2026-09-04 13:28:08 UTC**. **Nine hours and thirty-eight minutes.**
The pad was not sitting quietly for weeks before someone found it; it was in
third-party use the day it went live.

**Corrections to `DEPLOYED.md` found while reading live state.** Its "Still
outstanding" §1 says the treasury "has never been used (nonce 0, zero balance)".
At the pin the treasury has **nonce 1 and holds 268.49e18** (~268 USDC). Its
ARGUS-in-pool figure of 1.8173e26 (18.17%) now reads **1.1667e26 (11.67%)**.
Both are ordinary staleness in a file that captions its numbers "read back off
chain", which is the failure mode that file already documents about itself.

## 3. Upgradeable or destructible?

**Neither, on all three of the client's pads.** Measured on the deployed runtime
at the pin. The runtime is used because it is what executes — not, as an earlier
version of this section claimed, because the source is inaccurate; §1.4 measures
that the source compiles to the deployed bytes exactly.

### 3.1 Opcode presence in the deployed runtime

The runtime was fetched with `eth_getCode` and walked as an opcode stream with
PUSH immediates skipped, so bytes inside PUSH data cannot be mistaken for
instructions.

| | ArkPortal `0x31198FF0…` (n286) | ArgusPortal `0x0F1C7Cb2…` (n323) | ArgusPortal `0xBed9880A…` (n337) |
|---|---|---|---|
| runtime size | 15,923 bytes | 16,048 bytes | **16,176 bytes** |
| CBOR metadata stripped | 53 bytes | 53 bytes | 53 bytes |
| **DELEGATECALL** | **0** | **0** | **0** |
| **SELFDESTRUCT** *(stripped)* | **0** | **0** | **0** |
| SELFDESTRUCT *(naive, pre-strip)* | **1** — see below | 0 | 0 |
| CALL | 14 | 14 | 14 |
| STATICCALL | 7 | 7 | 7 |
| CREATE / CREATE2 | 1 / 1 | 1 / 1 | 1 / 1 |

Three separate 16 KB runtimes, read and walked independently. The trailer length
was read from the final two bytes and validated by finding `solc` or `ipfs` in the
blob before any byte was removed, on each of the three.

**My own scanner was wrong first, and a control caught it.** The naive pass —
walking the full returned bytes — reported **one SELFDESTRUCT in ArkPortal**. That
byte lies inside the trailing Solidity CBOR metadata blob, which is data, not
code. Stripping the metadata (length from the final two bytes, validated by
finding `solc`/`ipfs` in the blob) removes it. Had that been reported, it would
have told the client his retired pad could be destroyed. It cannot.

### 3.2 The DELEGATECALL detector's positive control fires

An absence is only a finding if the instrument can see a presence. The ARGUS
token itself is the control — it is an EIP-1167 minimal proxy, and its entire
runtime is 45 bytes:

```
0x363d3d373d3d3d363d73 122c82cfca7a3a2227285cc21f4522e8f551db3a 5af43d82803e903d91602b57fd5bf3
                       ^ ArgusTaxToken impl, matching DEPLOYED.md
```

The same scanner reports **DELEGATECALL ×1 at offset 31**. It also reports zero
DELEGATECALL in the tax-token *implementation*, which is ordinary logic. The
detector distinguishes a proxy from a non-proxy.

**A contract whose runtime contains no DELEGATECALL cannot delegate to an
implementation, so it cannot be a proxy of any kind** — 1967, 1167, beacon,
diamond or bespoke. That is the strongest form of this result and it does not
depend on any slot convention. It holds for all three pads, which is what §3.1
measures.

**A second, structurally different positive control.** Arc's quote asset
`0x3600…0000` is a real proxy that is *not* EIP-1167 — 1,745 stripped bytes, an
OpenZeppelin legacy transparent proxy — and the same scanner reports
**DELEGATECALL ×1** on it too (§4.1). So the detector finds a presence on two
proxies of different shapes, not just on the 45-byte pattern it might be accused of
being tuned for.

⚠️ **Read this in one direction only.** Absence of DELEGATECALL proves not-a-proxy;
**presence proves nothing.** Arc's `NonfungiblePositionManager` reports
DELEGATECALL ×1 and is not a proxy — that is `multicall(bytes[])` self-delegatecalling
(§4.2b). The sentence above is sound as written; inverted into a two-way test it
would be wrong.

### 3.3 ERC-1967 slots

All three standard slots read `0x00…00` on **all three** portals at the pin
(implementation `0x360894a1…`, admin `0xb5312768…`, beacon `0xa3f0ad74…`) — nine
reads, nine zeros.

**The two pre-EIP-1967 ZeppelinOS slots also read zero on all three** —
`0x7050c9e0…` and `0x10d6a54a…`, six more reads, six more zeros. That is worth
doing because it is the convention an 1967-only check would have missed: it is the
one Arc's own quote asset actually uses (§4.1).

🟢 **And for that convention there is now a real slot-convention positive control,
which this document previously said it lacked.** The same reader, on the same run,
against `0x3600…0000`, returns `0xc6ad664a…3ca6` at `0x7050c9e0…` and
`0x9005e53e…16e0` at `0x10d6a54a…` — non-zero, and the correct values. So the six
zeros on the pads are a real absence read by a reader demonstrated to return a
presence at those exact slots.

⚠️ **The gap that remains is narrower than before but is still open: no known
ERC-1967 proxy was located on Arc**, so the three `0x360894a1…` / `0xb5312768…` /
`0xa3f0ad74…` reads still have no convention control of their own. They are not
load-bearing — §3.2 is (§6.5).

*Control for the reader:* `eth_getStorageAt` is demonstrably live on these
contracts — slot 1 of ArgusPortal reads
`0x…0001`, which is the launched-token array length and agrees with
`tokenCount() == 1`. Confirmed identically through `cast` and through raw
`eth_getStorageAt`. So the zeros are real absences, not a dead reader.

*Named as a limitation:* no known ERC-1967 proxy on Arc was located to serve as a
control for the **slot convention** specifically. The slot result therefore rests
on the reader control above, and the load-bearing evidence for "not upgradeable"
is §3.2, which needs no convention.

### 3.4 What this leaves

There is no upgrade path, no admin slot, no self-destruct, and no owner — on any of
the three. The constructor immutables — `treasury`, `argusFeeBps` / `arkFeeBps`,
`lockerTreasuryBps`, `devBuyMaxBps` — have no setters in any of the three dispatch
tables, and §1.4's artifact diff shows them burned into the deployed bytes at the
spans the compiler declares. **Correcting anything in these contracts means
deploying a new one; the old ones keep running** — which is what §2.4's nine-file
register problem is really about: nothing on this chain is ever retired, only
stopped being mentioned.

## 4. What the launch path depends on, and what outlives a retirement

### 4.1 The quote asset: what `0x3600…0000` actually is

Arc's gas token **is** USDC, reachable two ways that are the same balance —
natively at 18 decimals, and through an ERC-20 view at
`0x3600000000000000000000000000000000000000` at 6 decimals
(`src/libraries/ArgusUnits.sol`). There is no wrap step.

**It is an upgradeable proxy, and the standard check missed it.** Its ERC-1967
implementation, admin and beacon slots all read `0x00…00` — which, taken alone,
says "not a proxy". That would have been wrong. The opcode scan found
**DELEGATECALL ×1** in its 1,745 bytes of code, and its PUSH4 constants are the
OpenZeppelin *legacy* transparent-proxy surface:

```
0x5c60da1b implementation()      0xf851a440 admin()
0x3659cfe6 upgradeTo(address)    0x4f1ef286 upgradeToAndCall(address,bytes)
0x8f283970 changeAdmin(address)
```

plus the `Upgraded(address)` and `AdminChanged(address,address)` topics. It uses
the **pre-EIP-1967 ZeppelinOS slots**, and the two PUSH32 constants in its code
are exactly `keccak("org.zeppelinos.proxy.implementation")` and
`keccak("org.zeppelinos.proxy.admin")` — verified by computing both preimages.
Read at the pin:

| slot | value |
|---|---|
| legacy implementation | `0xc6ad664ac6679f4ce74e10e91449c93ec1ae3ca6` |
| legacy admin | `0x9005e53e3ee2f27999f15e7a52c58f804fc716e0` |

**This is the "absence is only a finding if the measurement could detect a
presence" rule catching a real miss inside this run.** An ERC-1967-only check
would have reported Arc's quote asset as non-upgradeable.

**What is proved and what is not.** Proved: the quote asset is upgradeable, and
the admin slot holds a non-zero address that is not the client's deployer, not
his treasury, and not any pad in §2.3. That address is an EOA (no code) with
**nonce 0** and a 0.2e18 balance — it has never sent a transaction on this chain.
**Not proved: who holds that key, or whether anyone does.** A key exists and it is
not his; nothing here says more than that, and the phrasing matters because a
previous version of the Robinhood paragraph asserted a third party *held* an
upgrade key on exactly this much evidence. **That restraint applies to every role
below as well, and must survive any future edit.**

**There are FIVE privileged roles here, not one.** The implementation
`0xc6ad664a…3ca6` is 23,659 bytes and carries the complete Circle FiatToken role
surface — `pause`/`unpause`/`paused`, `blacklist`/`unBlacklist`/`isBlacklisted`,
`mint`/`burn`/`configureMinter`/`removeMinter`, `owner`/`pauser`/`blacklister`/
`masterMinter`/`rescuer` and their setters — and the proxy answers `version() = "2"`,
`symbol() = "USDC"`, `decimals() = 6`. Read live at the pin:

| role | address | code | nonce |
|---|---|---|---|
| proxy admin | `0x9005e53e…16e0` | none | **0** |
| `owner()` | `0xf5a5658b…97F4` | none | 3 |
| `pauser()` | `0x51FA31e0…5212` | none | **0** |
| `blacklister()` | `0x2A2b7FF3…8467` | none | **423** |
| `masterMinter()` | `0x5a6e6899…40E3` | **5,346 B contract** | 1 |
| `rescuer()` | `0x0000…0000` — unset | — | — |
| `paused()` | **false** | | |

The blacklister is the one that is demonstrably *operated* rather than merely
configured: its nonce is 423, and the contract's blacklist-event history over the
same range is the same order of magnitude (§6.11). **This changes §4.2's
conclusion for four of the five roles and not for the fifth**, and that is the point
of stating it: the §4.2 override replaces the entire contract with `0xfe`, which is
strictly worse for the client than pause, a hostile upgrade or a minter, and a bare
launch survives it. 🔴 **It is NOT worse than a blacklisting, and it does not model
one.** Disabling the contract removes a callee from the launch path; blacklisting
disables an *account*, and on Arc that account's balance is the balance it pays gas
from. An override of the contract cannot reach that, so it cannot stand in for it —
the four contract-scoped roles are answered by §4.2 and the blacklister is answered
in §6.11, by a different instrument, and not by this one. Enumerating the roles
cannot weaken the §4.2 answer; it only makes the answer honest about what was
tested against what.

### 4.2 Does the launch path depend on it? Half yes, half no — both halves measured

Tested with `eth_call` state overrides, replacing the quote asset's code with
`0xfe` (INVALID) so that any call into it reverts.

*Controls first.* Overriding the **Portal's** own code with `0xfe` returns
`-32003 EVM error: InvalidFEOpcode` — overrides are really applied. The same
request with an empty override object returns the normal success value — the
override field itself does not perturb the call.

| path | quote asset intact | quote asset stubbed to revert |
|---|---|---|
| **bare launch** (`msg.value = 0`), n286 · n323 · n337 | SUCCESS · SUCCESS · SUCCESS | **SUCCESS · SUCCESS · SUCCESS** |
| **launch + dev buy** (`msg.value = 40e18`), n286 · n323 · n337 | SUCCESS · SUCCESS · SUCCESS | **REVERT · REVERT · REVERT** |

**The bare-launch half survives and the dev-buy half dies, on every pad.** A launch
with no dev buy never calls the quote-asset contract — its address is used only as
a pool key and the seed position is single-sided in the launched token — so whoever
controls that proxy cannot stop a plain launch. A launch *with* a dev buy swaps
through the pool and does depend on it.

⚠️ *An instrument note, because the dev-buy row was wrong on the first attempt.*
Run from a stranger with zero balance, **both** dev-buy cells returned
`OutOfFunds` — the caller could not fund a 40e18 `value` regardless of what the
quote asset did, so the test could not have detected a dependency either way. That
is a failed control, not a result. The rows above are from a re-run with a balance
override on the calling address, where the intact/stubbed pair separates cleanly.

This is the same shape as the Robinhood finding, reached independently on Arc's
own contracts, and it lands the same way: the dependency is real but it does not
reach the path that matters for "can launches be stopped".

### 4.2b The quote asset is not the only outside contract in the launch path — and the other two DO stop a bare launch

🔴 **An earlier version of this document asked only whether the *quote asset* could
stop a launch, and left the reader with the impression that it was the only
third-party contract anywhere near the path. It is not, and it is the one that
matters least.** `launch()` → `_deployClones` → `_openPool` → `_mintCurve` reaches,
on **every** launch including a bare one:

- `v3Factory` `0xf0dB7b58379503491D857db50Ac9EcE64c653918` — `getPool`, `createPool`
- the pool itself — `slot0`, `initialize`
- `positionManager` `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377` — `mint`

and, only when `msg.value != 0`, the quote asset. Same `eth_call` state-override
instrument, same controls, all three pads:

| override | bare launch |
|---|---|
| quote asset → `0xfe` | **SUCCESS** on all three |
| **v3Factory → `0xfe`** | **REVERT** on all three |
| **positionManager → `0xfe`** | **REVERT** on all three |

**So the two contracts whose failure actually kills a bare launch are the two that
were never examined.** That does not change the answer — but the answer was being
asserted without them, so they are measured here.

**`v3Factory` — it has an owner, and the owner cannot stop a launch.**
`owner()` = `0x33F26c5d69E2c40956f22c6195B6A499cF4151E8`, which is not the client,
not his treasury and not any pad; its code is 171 bytes of Gnosis Safe proxy
(the `a619486e` `masterCopy()` short-circuit followed by a delegatecall fallback).
⚠️ *Its master copy, signer set and threshold were NOT read, so "a Safe" is what is
established and "a multisig with N signers" is not. Nothing here depends on the
number — the argument is about what that owner can reach, not about how many keys
stand behind it.*
Runtime 24,535 B, **DELEGATECALL 0, SELFDESTRUCT 0**, and all five proxy slots —
three ERC-1967 and two ZeppelinOS — read zero, so it is neither upgradeable nor
destructible. Its selector surface is the canonical Uniswap V3 factory and nothing
else: `owner`, `setOwner`, `enableFeeAmount`, `createPool`, `getPool`,
`feeAmountTickSpacing`. **`pause`, `unpause`, `paused`, `setPaused`,
`disableFeeAmount`, `renounceOwnership`, `transferOwnership` and `upgradeTo` are all
absent from the runtime**, so none of them is in the dispatch table (a dispatch
entry cannot exist without its 4-byte constant appearing in the code). The pads
launch into the 1% tier — `ArgusPortal.sol:140`, `POOL_FEE = 10_000` — and
`feeAmountTickSpacing(10000)` reads **200**: already enabled, with no function
anywhere in that contract that could un-enable it. **The owner's entire reachable
power is to hand ownership on and to switch *additional* fee tiers on.**

**`positionManager` — it has no admin at all.** Runtime 24,384 B, SELFDESTRUCT 0,
all five proxy slots zero, and **no `owner()`, no `pause()`, no `setOwner`, no
`upgradeTo`** anywhere in the runtime. Its single DELEGATECALL is `multicall(bytes[])`
self-delegatecalling, which is not a proxy — a useful reminder that absence of
DELEGATECALL proves not-a-proxy while **presence proves nothing** (§3.2 is written
in the sound direction; do not invert it).

**Conclusion: the bare launch path has exactly two third-party dependencies that
can break it, and neither carries a key that can be used to break it.**

### 4.3 What outlives a retirement

Both live launches put their LP position in a per-launch locker, confirmed by
reading `ownerOf` on the position manager `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377`:

| pad | token | locker | position | owner of position | `creator()` |
|---|---|---|---|---|---|
| `0x0F1C7Cb2…` | ARGUS `0xeCe5cA8b…` | `0x52AeCd78…62F3` | 6978 | the locker ✓ | `0x7d613c63…` (client) |
| `0xBed9880A…` | `0x0BFFa97f…` | `0x0cDD2Ef3…58F5` | 7193 | the locker ✓ | `0x892171d9…` (not client) |

**The lockers take no authority from any portal owner, because there is none.**
The locker's entire external surface is `initialize` (one-shot, already spent),
`bindPosition` (callable only by its portal, one-shot, already spent), `collect()`
and `claim()`. There is **no setter, no owner, no `transferOwnership`** anywhere in
`src/ArgusFeeLocker.sol`. `portal`, `treasury`, `creator` and `treasuryBps` are
written once at initialize and are unreachable afterwards.

**Fee collection is permissionless.** `collect()` is `external nonReentrant` with
no caller check. Simulated from `0x1111…1111` at the pin:

```
locker 0x52AeCd78… collect() -> (88,616,600 , 46,255,262,341,808,890,506,673)
locker 0x0cDD2Ef3… collect() -> (0 , 0)
claim() on both  -> reverted, 0x969bf728 = NothingToClaim()
```

🔴 **Both of those were `eth_call`. Nothing was collected and nothing was paid by
this document.** `0x969bf728` is `cast sig 'NothingToClaim()'` — a state, not a
permission, and naming it removes the only reading under which that revert could
look like an access check.

**The two sides of a collection are NOT treated the same, and this is the part an
earlier version of this document stated wrongly.** `ArgusFeeLocker.collect()`
(`src/ArgusFeeLocker.sol:308`) ends in two calls:

- `_splitQuote(quoteUsdc6)` (`:348`) — **the quote side only.** `treasuryBps` of it
  to `treasury`, the remainder to `creator`. `treasuryBps` reads **1000** on both
  lockers, so 10% / 90%.
- `_burnTokenSide()` (`:413`) — **the token side, in full, to `ArgusConstants.DEAD`**
  = `0x000000000000000000000000000000000000dEaD` (`src/types/ArgusTypes.sol:142`).
  It transfers the locker's whole token balance, and there is no branch in it that
  pays anybody. The contract's own comment says why: *"Burning makes the token side
  deflationary instead, so it accrues to every holder rather than to two
  addresses."*

**So 10% / 90% describes the quote side. The token side is burned outright.**

🟢 **Measured on chain, not only read from the source — and this crank has already
run nine times.** Sweeping the ARGUS locker's own events from before its creation
to block 19,426,000, 0 uncovered ranges: **9 `FeesCollected`, 18 `QuotePaid`, 9
`TokenFeesBurned`.**

| | total across the 9 real collections |
|---|---|
| quote side collected | 583,777,201 units = **583.78 USDC** |
| → paid to `treasury` `0x934DEA9A…` | 58.38 USDC — **10.00%** |
| → paid to `creator` `0x7d613c63…` | 525.40 USDC — **90.00%** |
| → paid to anyone else | **0** |
| token side collected | 6,984,246,765,518,076,185,592,772 base units = **6,984,247 ARGUS** |
| → burned to `0x…dEaD` | **6,984,246,765,518,076,185,592,772 — exactly equal** |
| → paid to anyone at all | **0** |

The token-side figure burned equals the token-side figure collected to the base
unit, across all nine. `ARGUS.balanceOf(0x…dEaD)` at the pin is **21,984,247
ARGUS**, of which those burns are a part.

🔴 **And the permissionlessness is demonstrated by transactions, not only by
`eth_call`: of the nine, six were called by the client's deployer, one by his
treasury, and two by `0x54baabad1a2ccdd97dc72c9acd2e4d6077bbabdb`** — an EOA that
is neither, whose nonce at the pin is **2**, meaning those two cranks are the only
transactions that address has ever sent on Arc. A stranger is already operating
this crank.

**The magnitudes, converted rather than left in base units.** ARGUS `decimals()` is
**18** and `totalSupply()` is **1e27 base units = 1,000,000,000 ARGUS**. So the pin
figures are:

- `88,616,600` quote units ÷ 1e6 = **88.62 USDC**
- `46,255,262,341,808,890,506,673` base units ÷ 1e18 = **46,255.26 ARGUS**, which is
  **0.0046% of supply**

🔴 An earlier version of this document carried the second figure to §5 as
"4.63e22 ARGUS" — that is the raw base-unit count relabelled with the token's
name, and it asserts 4.6×10¹³ times the entire supply. The USDC figure in the same
clause had been converted; this one had not.

⚠️ **The pending figure is volatile and the block number is part of it.** Simulated
at six pins:

| block | pending quote | pending token |
|---|---|---|
| 19,124,883 | 31.47 USDC | 252,644 ARGUS |
| 19,250,000 | 3.37 USDC | 16,214 ARGUS |
| 19,356,000 | 13.74 USDC | 46,918 ARGUS |
| **19,394,800** *(the pin)* | **88.62 USDC** | **46,255 ARGUS** |
| 19,410,000 | 133.17 USDC | 126,014 ARGUS |
| 19,426,000 | 143.70 USDC | 159,320 ARGUS |

A **42.7× range** on the quote side within one day of chain. It moves down as well as
up, because a real `collect()` resets it — the drop between the first two rows is
one of the nine collections above. Quoting the figure without its block is
meaningless.

### 4.4 The immutables, read live on all three pads

| | `0x0F1C7Cb2…` | `0xBed9880A…` | `0x31198FF0…` |
|---|---|---|---|
| protocol fee on the tax stream | 100 bps | 100 bps | 100 bps (`arkFeeBps`) |
| treasury share of LP fees | 1000 bps | 1000 bps | 1000 bps |
| dev-buy cap | 10000 bps (uncapped) | 10000 bps | 10000 bps |
| `treasury` | `0x934DEA9A…` | `0x934DEA9A…` | `0x934DEA9A…` |
| setter for any of them | **none** | **none** | **none** |

## 5. For the client

*Forwardable as written. Every sentence is supported above at the strength it is
stated, on all three pads rather than on two — see §1.2, §1.3, §3.1 and §4.2b, which
were extended for exactly that reason. The closing paragraphs on the quote asset rest
on §4.1 and §4.2 for the four contract-scoped roles and on **§6.11a** for the
blacklister, which is measured by a different instrument and carries its own limits.*

> **If you want Arc launches to stop, there is no transaction you can send that
> stops them.** You have three launchpads live on Arc, not two — `0x0F1C7Cb2…587A`
> (which launched ARGUS), `0xBed9880A…246C` (the current one, deployed 4 September
> at block 19,056,397), and the older `0x31198FF0…5756` from before the Ark→Argus
> rename — and we confirmed all three were deployed from your key by deriving the
> addresses from it directly, rather than inferring it from the fact that they share
> your treasury. Three is what a *complete* walk of that key turns up — every address
> it has ever created, followed out two levels — so treat it as a floor we can stand
> behind rather than a census of every pad in existence: a pad you deployed from some
> **other** key, one this key has never touched, is the one thing we could not close
> from here, and you are the only person who can. None of the three has an owner, a
> pause, an admin function, or any upgrade path: `owner()` and `paused()` revert on all three, neither selector
> appears anywhere in their deployed code, and none of them contains a DELEGATECALL
> or SELFDESTRUCT instruction, which means none can be upgraded or destroyed. We
> then took the calldata from your real ARGUS launch, changed the salt and removed
> the dev buy, and simulated it from two addresses that have never done anything on
> Arc — it succeeded on all three pads, at four different points in the chain's
> history. We also checked the two contracts your launches depend on that you do not
> own: Arc's Uniswap V3 factory and its position manager. Disabling either one would
> stop launches, so we looked at who could — the position manager has no owner, no
> pause and no upgrade path anywhere in its deployed code, and the factory's owner
> (a Gnosis Safe contract, not any address of yours) can only hand ownership on and
> switch *additional* fee tiers on. It cannot pause, cannot remove a pool, and cannot
> turn off the 1% tier your pads use. **So the only lever you have
> is the front end**, and it is narrower than it sounds. Your site takes its pad list
> from an environment variable when one is set on the deployed service, and only falls
> back to the addresses written into `ark-web/lib/arc.ts` when none is — so deleting
> those addresses does nothing at all if a variable is set. **And it is not one
> variable, it is four.** `ark-web/lib/arc.ts:190-193` reads them in this order, and
> the first one holding a non-empty value wins outright with the rest ignored:
> **`NEXT_PUBLIC_ARGUS_PORTALS`**, then **`NEXT_PUBLIC_ARGUS_PORTAL`**, then
> **`NEXT_PUBLIC_ARK_PORTALS`**, then **`NEXT_PUBLIC_ARK_PORTAL`** — the two `ARK_`
> spellings are the pre-rebrand names and are still read deliberately. None of the
> four is set anywhere in this repo and there is no `ark-web/.env.local`, so which one
> is in force is a property of your deployed service and is not visible from here:
> **check all four on the service and clear every one that is set.** Clearing only the
> first while a later one still holds addresses leaves the pads listed, and looks
> exactly like the change not working. And if you empty the list entirely, `arc.ts`
> throws at module load and the **whole site refuses to start**, rather than merely
> hiding the launch screen.
> Removing the launch route is a code change, not a deletion. Either way it stops
> your site from offering launches and stops nothing else: anyone holding the
> contract address and the ABI can keep launching on all three pads indefinitely,
> and that is not hypothetical — **someone who is not you has already launched a
> token on your newest pad, on the same day you deployed it.** That pad's code
> first appears at block 19,056,397, 4 September 03:50:20 UTC; the stranger's
> launch is at block 19,124,882, 4 September 13:28:08 UTC — nine hours and
> thirty-eight minutes later.
>
> **Separately, and worth fixing today: no file in your repo listed all three pads
> until this report, and your own tools are pointed at the wrong ones.** Before this
> report landed, not one file in the repo named all three; the only files that do now
> are this report and the two that were written alongside it, and none of them is
> something your code reads. **Ten files name exactly two pads each**, in two
> different pairings. Four of them — `contracts-ark/DEPLOYED.md`,
> `contracts-ark/tools/checkup.mjs`, `contracts-ark/tools/measure/creation.mjs` and
> `contracts-ark/tools/measure/tokens.mjs` — still name the pre-rebrand
> `0x31198FF0…` alongside `0x0F1C7Cb2…` and **do not know `0xBed9880A…` exists**.
> Three of those four are live tools, not documents, and the consequence is concrete: `tokens.mjs`
> and `creation.mjs` enumerate launches and creation history from a pad list that
> omits your current pad, so the third-party launch on it is invisible to them; and
> `checkup.mjs` — the report card you would hand somebody deciding whether to buy a
> token — looks a token's creator up in a table of known launchpads that does not
> contain `0xBed9880A…`, so a token launched on your own newest pad is reported with
> no launchpad named at all, which is exactly the "is this a pad launch or a raw
> deploy" distinction that file says is the whole point of its first section. **The
> fix is to add `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` to `KNOWN_LAUNCHPADS`
> in `tools/checkup.mjs`, to `PADS` in `tools/measure/tokens.mjs`, to `TARGETS` in
> `tools/measure/creation.mjs`, and to `DEPLOYED.md`** — and, since a pad is never
> retired in any sense that matters on chain, to stop treating any of the three as
> gone. Anything built or measured off the current files is working from an
> incomplete register.
>
> **What stays yours after any announcement is the money plumbing, and you cannot
> switch that off either.** Your treasury address `0x934DEA9A…0705` is burned into
> all three pads as an immutable with no setter, so it keeps receiving 1% of the tax
> stream and 10% of the **USDC side** of the LP-fee stream from every future launch
> on them, including launches by strangers — you can neither redirect it nor decline
> it without deploying new contracts, which does nothing about the old ones. Each
> launch also leaves behind a permanent fee locker holding that launch's LP position;
> there are two so far (`0x52AeCd78…62F3` holding position 6978 for ARGUS, and
> `0x0cDD2Ef3…58F5` holding position 7193 for the third-party launch), both confirmed
> to actually own their positions on chain. Those lockers have no owner and take no
> authority from you at any point — the only address with any privilege is the portal
> itself, for a one-time binding call that has already been made — and their
> `collect()` is permissionless, so anybody at all can trigger a fee collection.
> **When one runs, the two sides of the position are treated completely differently:
> the USDC side is split 10% to your treasury and 90% to that launch's creator on a
> split fixed at launch time, and the token side is burned outright** — transferred
> to the dead address, not paid to you, to the creator, or to anyone else. This is
> not theoretical: the ARGUS locker has been collected **nine times** already, moving
> 583.78 USDC in total (58.38 to your treasury, 525.40 to you as the creator) and
> burning 6,984,247 ARGUS, and **two of those nine cranks were called by an outside
> address** whose only two transactions on Arc are those two calls. As of block
> 19,394,800 there was a further **88.62 USDC** and **46,255 ARGUS** (about 0.0046% of
> supply) sitting uncollected behind the ARGUS locker. **Our own reading of that
> figure was a read-only simulation — we collected nothing and moved no money** — and
> treat the block number as part of the number: across six points we sampled it
> ranged from 3.37 to 143.70 USDC, a 42.7× swing, and it falls as well as rises because
> each real collection resets it.
>
> One last thing that is not yours and never was: Arc's USDC quote asset at
> `0x3600…0000` is itself an upgradeable proxy, and it carries the standard USDC
> control set — an upgrade admin, an owner, a pauser, a blacklister and a minter
> role, all held by addresses that are not yours, and the blacklister is not
> dormant. **We could not establish who holds any of those keys, or whether anyone
> does, only that they exist and are not you.** Four of the five act on the
> *contract*, and we tested those together at their worst: with that entire contract
> disabled, a plain launch on your pad still goes through, and only a launch with a
> dev buy fails. **So the admin, the owner, the pauser and the minter cannot disable
> your pads.**
>
> **The blacklister is the exception, and it is the one power on that list that can
> reach a launch.** It acts on an *account*, not on a contract, and on Arc the gas
> token **is** USDC — one balance, read two ways, and we checked that rather than
> taking it on trust: across six live transactions the sender's balance falls by
> exactly the value sent plus the gas paid, and the `0x3600…0000` token view moves
> with it every time. So an address that contract freezes cannot pay for anything.
> **We measured whether a frozen address can still transact, and it cannot**: every
> transaction we simulated from a frozen address was refused — to any destination,
> including an empty call to an address that does not even exist — while the
> identical call from an unfrozen address in the same block went straight through.
> Twenty-five frozen addresses, twenty-five refusals; twenty-five unfrozen ones, zero
> refusals. And the refusal starts and stops at the exact blocks the freeze does: the
> two addresses that were frozen and later released answer one block before, refuse
> from the freeze block on, and answer again the block they are released. Freezing is
> what does it, not an empty wallet — a broke address that has never been frozen is
> answered normally.
>
> **That is still not an off-switch on your pads, and the difference matters.** It
> stops one *person* from doing anything at all on Arc — launching, trading, moving
> their own money — and it leaves your pads running for everybody else. Nobody can
> use it to turn a pad off. **Two limits on what we just told you:** we simulated
> these transactions and broadcast none, so this is the chain refusing to execute
> rather than an inclusion we watched fail; and Arc has exactly one RPC endpoint that
> answers today, which reports the refusal without saying why, so we are reporting a
> result we reproduced from every angle we could reach and not a reason we read.

### 5.1 What this paragraph deliberately does not say

Named here so that the omissions are choices rather than gaps, and so that a later
reader does not "improve" the paragraph by adding them back:

- **It does not say who holds the quote asset's keys.** A key exists, a slot is
  non-zero, and the addresses are not his. That is the whole of the evidence, and
  §4.1 is phrased to stop exactly there. Do not loosen it.
- **It does not say our `collect()` reading moved money.** It did not; it was an
  `eth_call`. The nine collections that *did* move money are separate, historical,
  and on chain, and the paragraph keeps the two apart.
- **It does not claim the third-party pads can or cannot be stopped** (§6.1).
- **It does not claim anything about whether Arc will sequence a transaction at
  all.** That is a real question, it is not measured by anyone, and it is in §6.12.
- ⚠️ **It DOES now claim that the quote asset's blacklister can stop a specific
  person from transacting** — a previous version of this list named that as an
  omission, and the omission is closed. The claim is stated at the strength §6.11
  now supports it and no further: a refusal to *execute*, reproduced across a
  population and across the block boundaries of the freeze, not an inclusion
  observed to fail and not a reason read off the wire. **Do not tighten it into
  "the blacklister can turn off a pad."** It cannot; that distinction is the whole
  point of the paragraph and it is the specific error this section exists to
  prevent.

## 6. What is NOT measured

Named rather than left implicit.

1. **Whether the six third-party pads can be stopped.** §2.3. The replay uses the
   client's `0xa3aeecb3` ABI. Verified rather than assumed: **that selector is
   absent from all six runtimes**, so their reverts are signature mismatches and
   not permission checks. Their owners were read; their launch paths were **not**
   exercised, and nothing here establishes whether they can be stopped.
   **One thing can be said without exercising them**, because it is an absence over
   the whole runtime and therefore sound: none of the six carries `pause()`,
   `unpause()`, `paused()` or `setPaused(bool)` anywhere in its deployed code, none
   contains a DELEGATECALL or a SELFDESTRUCT, and all six read zero at the ERC-1967
   implementation slot. Two have live owners (`0xe740d161…7683`, `0x0f7972e8…fa7f`);
   on the other four `owner()` reverts. So **no pad on Arc, the client's or anyone
   else's, has a pause switch** — while their launch paths remain untested.
2. **Who holds the quote asset's admin key `0x9005e53e…`, or whether anyone
   does.** §4.1. Established: the slot is non-zero, the account has no code, nonce
   0, and is not the client's. Nothing further.
3. **Whether any pad was deployed from a DIFFERENT key the client controls.** This
   is narrower than it was. For the key `0x7d613c63…` the CREATE2 and factory routes
   are closed, not merely unlikely: its transaction count is **355 at the pin and
   355 at head**, so the CREATE nonce range 0…354 is *closed* rather than a margin;
   all 355 addresses were derived and hit with `eth_getCode`; all 355 of its
   transactions were enumerated and **exactly 33 are contract creations**, which are
   exactly the 33 the CREATE derivation produces; the CREATE closure was walked to
   level 2, where the graph terminates; and the pad test was run over all 1,048
   addresses that key has ever touched. **What remains open is only a pad deployed
   from a key that is not `0x7d613c63…` and that this key has never interacted
   with.** Nothing in the repo names such a thing, and it is not closable from this
   side without a key list from the client.
4. **`ArgusV4Portal` is not deployed and was therefore read only as source.** Its
   `launch()` at `src/ArgusV4Portal.sol:570` is `external nonReentrant` guarded
   only by `InvalidConfig` and `SupplyTooLarge`, and the contract is
   `is ReentrancyGuard` with no owner. 🔴 **The reason previously given for
   distrusting this — "§1.4 shows this repo's source and its deployed bytecode do
   diverge" — was false and has been withdrawn (§1.4).** The correct and sufficient
   reason is simply that **there is no bytecode on 5042 to check the source
   against.** Its own `launch` selector is `0x38af7507` (from
   `out/ArgusV4Portal.sol/ArgusV4Portal.json`) and it is **absent from all three of
   the client's pads** — with the positive control that the same reader finds
   `0xa3aeecb3` present on the same bytes, so "absent" is a reading and not a dead
   scan. **Treat the v4 answer as a source reading, not a measurement** — but for
   the right reason.
5. **The ERC-1967 slot check still has no known-proxy control on Arc, though the
   gap is now narrower.** §3.3. For the **ZeppelinOS** slot convention there is now
   a real control — the same reader returns the correct non-zero values at those
   exact slots on `0x3600…0000`. For the three **ERC-1967** slots specifically, no
   known 1967 proxy was located on Arc, so those reads rest on the reader control
   alone. Neither is load-bearing: the evidence for "the portals are not
   upgradeable" is the absence of DELEGATECALL (§3.2), which has a firing positive
   control on two structurally different real proxies.
6. **Nothing was executed.** Every launch, `collect()` and `claim()` result in this
   document is an `eth_call`. No transaction was signed or broadcast, no key was
   used, and no value moved.
7. ~~**The `0x875522b0…` event preimage was not recovered.**~~ 🔴 **STRUCK — it was
   recovered, and it had never been missing.** The preimage is
   `TokenCreated(address,address,string,string,address,string,string,string,string)`,
   which is the nine-parameter event declared at `src/ArgusPortal.sol:252-262`.
   This item existed only because §1.4 was hashing an eight-parameter signature
   typed out by hand; see §1.4 for the correction.
8. **Launch counts are event counts at one pin.** 🔴 **Corrected: it is three pads
   without a counter, not four.** `0xe18afd44…6fa7` — pad 6 — **does** expose
   `tokenCount()`, and it reads **1**, matching its single swept log. Measured at
   the pin: `0xcad7ee36…` 196 = 196, `0x24196cd6…` 11 = 11, `0xe18afd44…` 1 = 1,
   and the client's three 1 / 1 / 0. `0x86f7ac9f…`, `0xcad2c404…` and
   `0x3ca7bbd5…` revert. **So the cross-check covers six pads and the
   single-instrument set is three** — the previous version understated this
   document's own evidence.

9. **Pin count — almost everything here rests on ONE block.** The off-switch verdict
   is the exception: §1.3 re-runs it at **four** pins (19,124,883 · 19,250,000 ·
   19,394,800 · 19,426,000) on three pads from two callers, twenty-four agreeing
   observations, so that one is not provisional. **Every other figure in this
   document is stated at block 19,394,800 alone and should be read as provisional.**
   At least one of them moves fast: the ARGUS locker's pending fees ranged 3.37 →
   143.70 USDC across six sampled pins (§4.3).

10. **`ark-web/lib/launchDates.ts:30-45` contains the same eight-parameter
    transcription error this document made** — it writes out
    `TokenCreated(address,address,string,string,address,string,string,string)` and
    attributes it to `contracts-ark/src/ArgusPortal.sol`, which declares nine. **Its
    behaviour is correct**: the constant it actually uses,
    `TOKEN_CREATED_TOPIC = "0x875522b0…"`, is the right topic. Only the comment's
    reasoning — "the deployed Portal's event is not shaped the way the source in
    this repo says it is" — is wrong. Reported, not fixed: nothing under `src/`,
    `test/` or `tools/` was modified to produce this document, and this file is the
    client's to change.

11. ~~**Whether Arc's quote-asset blacklister can stop a specific address from
    transacting at all.** UNMEASURED.~~ 🔴 **STRUCK — MEASURED. A blacklisted
    address cannot get a transaction executed on Arc.** This is a real question here
    in a way it would not be on another chain, because **Arc's gas token *is* USDC**
    (§4.1); see §6.11a below for the instrument, the controls and what is still not
    established. It remains the only mechanism found anywhere in this work that can
    stop a *particular person* from launching — and it stops that person doing
    anything at all on Arc, which is **not** the same thing as a pad-level
    off-switch and must never be reported as one.

12. **Whether Arc will sequence the transaction at all.** Every result in this
    document is contract-scoped. "There is no transaction you can send that stops
    them" is a statement about keys and dispatch tables; it says nothing about
    whether the chain operator will *include* a transaction addressed to those
    contracts. On a chain whose gas token is a permissioned stablecoin with an
    actively-used blacklister, that is not a hypothetical layer. Not measured
    anywhere, by anyone, and not previously named.

13. **One state, creatable by anyone, that makes a SPECIFIC launch revert — and it
    is not an off-switch.** `_openPool` reads the pool back after initializing it
    and reverts `PoolMispriced()` (`0x4d4dfe27`, `ArgusPortal.sol:614`) if the price
    or tick is not exactly what it set; the source comment at `:603-604` names the
    case, verbatim — *"and it catches a griefer who / created and priced this pool
    between {_grindSalt} and here"*. ⚠️ **An earlier version of this line put a
    paraphrase — "a griefer who pre-creates a pool at the predicted address" — inside
    quotation marks and attributed it to that source line. The gloss was accurate and
    the finding is unchanged, but a hand-typed string attributed to a file is the
    exact shape of the §1.4 defect, in a document whose subject is that defect.** It
    is reachable:
    `predictToken(address,bytes32)` is a public view, so anyone can compute the pool
    key for any (creator, salt) in advance and pre-initialize it at a wrong price.
    It is **per-(creator, salt), not per-pad**: the launcher routes around it by
    changing one word of calldata, it costs the griefer a pool creation per attempt,
    and it is an explicit guard that fails loudly rather than a permission. Named
    here rather than in §5 because it stops one launch attempt, not launches.

14. **The three early deployment clusters at deployer nonces 221–226, 244–249 and
    263–268 are unattributed.** They are TaxToken / TaxProcessor / DividendTracker
    implementations plus three EIP-1167 clones each, deployed from the client's key,
    with no portal among them — nine live clones with no pad behind them. They carry
    no launch selector and are not pads, so they do not change the count of three,
    but they are live contracts of his on Arc that **no file in this repo names**.

---

### 6.11a How the blacklister question was measured, and the on-chain route that stays dead

🔴 **The on-chain route was re-run and it fails harder than §6.11 first said.**
Of the 421 addresses blacklisted on `0x3600…0000` (421 `Blacklisted`, 2
`UnBlacklisted`, over a full-chain sweep of 1,946 windows to block 19,455,960 —
and the blacklister EOA's nonce is **423**, exactly those 423 events, so every
transaction it has ever sent is a blacklist action), **not one increased its
nonce while blacklisted** — and that is worth nothing, because **all 419 still
frozen hold a native balance of exactly zero**, and the single account that ever
held one was frozen at nonce 3 and released at nonce 3. A population that could
not pay for a transaction anyway cannot tell you whether it was *forbidden* one.
The absence stands, and it is still not a finding.

🟢 **The instrument that does work is the one already used throughout §1.3 and
§4.2 — a simulated transaction — pointed at the sender instead of the callee.**
`eth_call` carrying a `from` is executed against that block's state; where the
sender is blacklisted at that block, the node refuses to execute it at all.
Measured on `rpc.arc-scan.org` at head 19,458,xxx:

| cell | result |
|---|---|
| 25 currently-blacklisted senders, identical call, `latest` | **25 / 25 refused** |
| 25 random never-blacklisted senders, identical call, `latest` | **0 / 25 refused** |
| `isBlacklisted()` on those same 25 subjects / 10 controls | **25 true / 0 true** |

**Four controls, all firing.** *(1) It is the sender, not the target*: the same
refusal occurs with `to` set to an address with no code and `data` empty, so no
contract of the quote asset's is being entered. *(2) It is the blacklist, not the
balance*: a never-blacklisted address with a zero balance is answered; a
blacklisted address with a zero balance is refused; a funded, unblacklisted
address is answered. *(3) It tracks the freeze block by block, not the current
state*: the two addresses ever released — `0xdc8f5a22…` (frozen 13,901,582,
released 14,047,909) and `0xfa357659…` (frozen 59,595, released 66,100) — are
**not blacklisted today**, and are nonetheless answered at the block before their
freeze, refused at the freeze block and throughout, and answered again at the
block of their release. 8 of 8 trials per cell, interleaved. A screen applied to
an address list rather than to block state cannot produce that, and the two
subjects sit 13.8M blocks apart. *(4) Reads about the address are unaffected*:
`eth_getBalance`, `eth_getTransactionCount` and `eth_getCode` on a blacklisted
address all answer normally — only *execution* is refused.

⚠️ **What is NOT established, and it is not nothing.** The gateway returns the
refusal as HTTP 503 with `{"reason":"unreachable"}`, so **the refusal's own text
was never read** — the discriminator is measured, the mechanism's error is not.
Arc has exactly one RPC endpoint answering today (`arc-mainnet-rpc.baracat.meme`
is 502, `rpc.labsapis.com/mainnet/arc` returns a non-JSON table, `arc.drpc.org`
does not carry the chain, Infura needs a key), so this could not be reproduced on
a second instrument. And **nothing was broadcast**: this is a refusal to execute
a simulated transaction, not an inclusion observed to fail. Read it as measured to
the strength of a state-transition refusal reproduced across a population, across
targets, against balance as a confounder, and across the block boundaries of the
freeze itself — and no further.

🟢 **Independently confirmed here, and not carried from §4.1: Arc's gas is paid
in this token.** Across six real transactions each sent by an address with no
other transaction in its block, the sender's native balance falls by exactly
`value + gasUsed × effectiveGasPrice` (**6 / 6**), and the `0x3600…0000` ERC-20
view equals `floor(native / 1e12)` on both sides of every one (**6 / 6**); across
20 unrelated live senders at one pin the two views agree (**20 / 20**);
`symbol()` is `USDC` and `decimals()` is 6. One balance, two views, and gas comes
out of it.
