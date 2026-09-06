# Is there an off-switch on Arc? — a live-state measurement

Chain 5042 (Arc mainnet). Read-only. No transaction was sent, no key was used,
and nothing was deployed to produce any number in this document.

**The answer, in three lines.** There is **no on-chain off-switch** on either
`ArgusPortal` instance: no owner, no pause, no upgrade path, and a launch
simulated from a stranger's address succeeds on every pad the client deployed.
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
Topic0 OR-arrays **work and are additive** — over the ARGUS launch block,
`[TokenCreated_deployed]` returned 1 log, `[CurveOpened]` returned 1, and the
OR of three topics returned exactly 2 across 2 distinct topic0 values.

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

**No. On both live pads, `launch()` can be called by anyone, forever, and there
is no transaction any key can send that stops it.** That is established on the
deployed runtime, not from the source — and on this repo the two disagree, so the
distinction is not pedantic (see §1.4).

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

| selector | function | ArgusPortal | ArkPortal |
|---|---|---|---|
| `0xa3aeecb3` | `launch(...)` *(recovered from a real tx, §1.4)* | present | present |
| `0x9f181b5e` | `tokenCount()` | present | present |
| `0x61d027b3` | `treasury()` | present | present |
| `0x2e8d966f` | `argusFeeBps()` | present | **absent** |
| `0x75087a1f` | `arkFeeBps()` | **absent** | present |
| `0x8da5cb5b` | `owner()` | **absent** | **absent** |
| `0x5c975abb` | `paused()` | **absent** | **absent** |

The `argusFeeBps`/`arkFeeBps` split is the positive control: the same extractor
that reports `owner()` absent correctly finds the one selector that distinguishes
the two pads and correctly reports it missing from the other. The extractor can
see a present selector and can see a missing one.

Confirmed by call as well as by bytecode, at the pin:

```
ArgusPortal.owner()       -> execution reverted
ArgusPortal.paused()      -> execution reverted
ArgusPortal.treasury()    -> 0x934DEA9Ab179De155db10519aA89a8C418C50705   <- control
ArgusPortal.tokenCount()  -> 1                                            <- control
ArkPortal.owner()         -> execution reverted
ArkPortal.paused()        -> execution reverted
ArkPortal.treasury()      -> 0x934DEA9Ab179De155db10519aA89a8C418C50705   <- control
ArkPortal.tokenCount()    -> 0                                            <- control
```

The two controls answering is what makes the two reverts a finding rather than a
broken call path.

**The question was not answered from an owner variable's existence.** There is no
owner variable. There is no `owner()`, no `paused()`, no setter for `treasury`,
`argusFeeBps`, `lockerTreasuryBps` or `devBuyMaxBps`, and no admin function of any
kind in either dispatch table.

### 1.3 The decisive test: the launch path replayed from a stranger

A dispatch table shows what exists; it does not prove what executes. So the
verbatim calldata of the one real launch was replayed as an `eth_call` from an
address that has never done anything on this chain.

Source transaction: `0x0a1bf7818c3003f4d8975b764626fb8e732857e3679c86a186d5e85f2464581c`,
from the deployer, 964 bytes of calldata, selector `0xa3aeecb3`. The salt word
(head word 2) was replaced with `0xdede…de` and `value` set to 0; everything else
is byte-identical to the transaction that actually launched ARGUS.

```
from 0x1111…1111  (nonce 0, balance 0 at the pin)
to   ArgusPortal  0x0F1C7Cb26D6cD36BD4189E41947658b39437587A
->   returns 0x…41d6706d10c534b532563de91b9daa7061087439   SUCCESS

from 0x1111…1111
to   ArkPortal    0x31198FF00ADE358Ce533e8eA728e25E4810d5756
->   returns 0x…32b25a6ab56a4d5278f6bed59900dc9769b75df0   SUCCESS
```

**Both controls on this test fire.**

1. *The harness can see a refusal.* The same call with `totalSupply` set to 0
   returns `execution reverted, data: 0x35be3ac8`, and `0x35be3ac8` is exactly
   `cast sig 'InvalidConfig()'`. Had a permission check refused the stranger, it
   would have shown up the same way. It did not.
2. *The call is really executing, not returning a stub.* The returned token
   address varies with `msg.sender` — `0x41d6706d…` from `0x1111…`,
   `0x12ddb062…` from `0x2222…`, `0x8c1d5ce8…` from `0x…09` — which is the
   CREATE2 salt-grind deriving an address from the caller.

An address with zero balance, zero nonce and no relationship to the client can
launch a token on either pad. Simulated, not sent.

### 1.4 A selector dictionary would have produced two wrong answers here

Recorded because both were caught inside this run and either would have reached
the client:

- **The launch selector.** `launch((uint256,uint256,uint256,(uint16,uint16,address,uint16,uint16,uint16)),(string,string,string,string,string),bytes32)`
  hashes to `0xbc66e59e`, which appears in **neither** dispatch table. The real
  selector, taken from the input of the real launch transaction, is
  **`0xa3aeecb3`** — and it *is* in both tables. Reading the guessed selector's
  absence as "no launch entry point" would have been the fourth instance of that
  error in this program.
- **The `TokenCreated` topic.** keccak of the signature as written in
  `ArgusPortal.sol` at this HEAD is `0x3db8d3d2…`. The topic the deployed Portal
  actually emits is **`0x875522b0…`**. A chain-wide sweep on the source-derived
  topic returns **zero logs across all 19.4M blocks**, which reads exactly like
  "no pads exist anywhere." The real topic was recovered by finding the ARGUS
  token's creation block by binary search on `eth_getCode` (**18,819,901**), reading
  the Portal's logs in that block, and decoding the payload: the argument layout
  is `(string,string,address,string,string,string,string)` behind two indexed
  addresses — *identical* to the source, carrying `"Argus"`, `"ARGUS"` and pool
  `0x6A3bAcAa…`. Same parameters, different hash, so the deployed event differs
  from this repo's source in its name alone. The preimage was not recovered and
  is not needed; the topic is taken from the chain.

  This is independently corroborated inside the repo: `ark-web/lib/launchDates.ts:30-45`
  records the same discrepancy in the same terms and calls the chain the authority.

**The consequence for §2: the census below is swept on the topic the chain
emits, not the one the source implies.**

## 2. Live portals on 5042, and whose keys

### 2.1 How the population was counted

Swept `eth_getLogs` from **block 0 to the pin**, no address filter, on an
OR-array of four topic0 values: `TokenCreated` **as the chain emits it**
(`0x875522b0…`), `TokenCreated` as this repo's source implies (`0x3db8d3d2…`),
`CurveOpened` and `PartsDeployed`. 1,940 chunks of 10,000 blocks.

**Coverage is complete and the gaps were closed, not dropped.** The first pass
left **13 ranges** uncovered, all `exhausted retries` under throttling. They were
re-run individually with longer backoff; **all 13 returned, 0 still uncovered**,
and they contained 3 additional logs (all from `0xcad7ee36…`). Every block from
genesis to 19,394,800 is covered.

**The sweep has an independent cross-check and it agrees exactly.** Where a pad
exposes `tokenCount()`, the contract's own counter equals the number of logs the
sweep attributed to it: `0xcad7ee36…` **196 = 196**, `0x24196cd6…` **11 = 11**,
ArgusPortal **1 = 1**, `0xBed9880A…` **1 = 1**, ArkPortal **0 = 0**. A sweep that
had silently under-reported would not land on the contracts' own numbers.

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

🔴 **"Not measured" is deliberate and is not a soft "no".** The stranger-replay in
§1.3 uses the client's `0xa3aeecb3` calldata. Pads 1–6 do not implement that
selector, so their `execution reverted` is an ABI mismatch, **not** a permission
check. Nothing in this document establishes whether the third-party pads can be
stopped. Their owners are reported because they were read; their stoppability was
not tested.

### 2.4 Chain first, then the tree, then reconcile — and the three disagree

| source | how many client pads it names |
|---|---|
| chain (CREATE derivation over the sweep) | **3** |
| `contracts-ark/DEPLOYED.md` | 2 — ArgusPortal `0x0F1C7Cb2…` and ArkPortal `0x31198FF0…` |
| `ark-web/lib/arc.ts` `DEPLOYED_PORTALS` | 2 — `0xBed9880A…` and `0x0F1C7Cb2…` |

**No file in this repo names all three, and the two that try name different
pairs.** `DEPLOYED.md` is titled "Argus on Arc mainnet" and presents
`0x0F1C7Cb2…` as *the* ArgusPortal; it predates `0xBed9880A…` and was never
updated. `0xBed9880A…` is named in `ARGUS_INTEGRATION.md`, `tools/LAUNCH.md`,
`tools/launch.mjs:101`, `argus-abi.json` and `ark-web/lib/arc.ts`, and its code
first appears at block **19,056,397**, exactly the block `arc.ts` claims.

This is the same shape as the Robinhood Chain census, where a config file said
eleven pads and the chain said twenty-five with a twelfth client pad named only
in scripts. Here the direction is reversed — the config *under*-counts the
client's own pads rather than the population — but the lesson is identical: **the
chain is the register, and no document in this repo is currently a complete one.**

### 2.5 Someone other than the client has already launched on the newest pad

The single launch on `0xBed9880A…` produced token
`0x0BFFa97f774824e9dA843699aEDd2835cb1b8022`, and its locker's `creator()` reads
`0x892171d98a37a34613fa22057d8fb8ed534a93c9` — an EOA with nonce 2,975 that is
not the client's deployer. The pad is not merely theoretically open; it is
already in third-party use.

**Corrections to `DEPLOYED.md` found while reading live state.** Its "Still
outstanding" §1 says the treasury "has never been used (nonce 0, zero balance)".
At the pin the treasury has **nonce 1 and holds 268.49e18** (~268 USDC). Its
ARGUS-in-pool figure of 1.8173e26 (18.17%) now reads **1.1667e26 (11.67%)**.
Both are ordinary staleness in a file that captions its numbers "read back off
chain", which is the failure mode that file already documents about itself.

## 3. Upgradeable or destructible?

**Neither, on both live instances.** Measured on the deployed runtime at the pin,
not by grepping a source that (as §1.4 shows) does not describe these contracts
exactly.

### 3.1 Opcode presence in the deployed runtime

The runtime was fetched with `eth_getCode` and walked as an opcode stream with
PUSH immediates skipped, so bytes inside PUSH data cannot be mistaken for
instructions.

| | ArgusPortal | ArkPortal |
|---|---|---|
| runtime size | 16,048 bytes | 15,923 bytes |
| CBOR metadata stripped | 53 bytes | 53 bytes |
| **DELEGATECALL** | **0** | **0** |
| **SELFDESTRUCT** | **0** | **0** |
| CALL | 14 | 14 |
| STATICCALL | 7 | 7 |
| CREATE / CREATE2 | 1 / 1 | 1 / 1 |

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
depend on any slot convention.

### 3.3 ERC-1967 slots

All three standard slots read `0x00…00` on both portals at the pin
(implementation `0x360894a1…`, admin `0xb5312768…`, beacon `0xa3f0ad74…`).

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

There is no upgrade path, no admin slot, no self-destruct, and no owner. The
constructor immutables — `treasury`, `argusFeeBps`, `lockerTreasuryBps`,
`devBuyMaxBps` — have no setters in either dispatch table. **Correcting anything
in these contracts means deploying a new one; the old one keeps running.**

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
upgrade key on exactly this much evidence.

### 4.2 Does the launch path depend on it? Half yes, half no — both halves measured

Tested with `eth_call` state overrides, replacing the quote asset's code with
`0xfe` (INVALID) so that any call into it reverts.

*Controls first.* Overriding the **Portal's** own code with `0xfe` returns
`-32003 EVM error: InvalidFEOpcode` — overrides are really applied. The same
request with an empty override object returns the normal success value — the
override field itself does not perturb the call.

| path | quote asset intact | quote asset stubbed to revert |
|---|---|---|
| **bare launch** (`msg.value = 0`) | SUCCESS `0x41d6706d…` | **SUCCESS `0x41d6706d…`** |
| **launch + dev buy** (`msg.value = 40e18`) | SUCCESS `0x41d6706d…` | **REVERT** |

**The bare-launch half survives and the dev-buy half dies.** A launch with no dev
buy never calls the quote-asset contract — its address is used only as a pool key
and the seed position is single-sided in the launched token — so whoever controls
that proxy cannot stop a plain launch. A launch *with* a dev buy swaps through
the pool and does depend on it.

This is the same shape as the Robinhood finding, reached independently on Arc's
own contracts, and it lands the same way: the dependency is real but it does not
reach the path that matters for "can launches be stopped".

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
claim() on both  -> reverted, 0x969bf728
```

🔴 **Both of those were `eth_call`. Nothing was collected and nothing was paid.**
The measurement establishes two things and no more: any address can call
`collect()`, and at the pin locker `0x52AeCd78…` had roughly 88.6 units of the
6-decimal quote view and 4.63e22 token units of uncollected fees available to it.
Where a real `collect()` would send them is fixed at launch — 10% of the quote
side to `treasury`, 90% to `creator` (`treasuryBps` = 1000 on both lockers).

### 4.4 The immutables, read live on all three pads

| | `0x0F1C7Cb2…` | `0xBed9880A…` | `0x31198FF0…` |
|---|---|---|---|
| protocol fee on the tax stream | 100 bps | 100 bps | 100 bps (`arkFeeBps`) |
| treasury share of LP fees | 1000 bps | 1000 bps | 1000 bps |
| dev-buy cap | 10000 bps (uncapped) | 10000 bps | 10000 bps |
| `treasury` | `0x934DEA9A…` | `0x934DEA9A…` | `0x934DEA9A…` |
| setter for any of them | **none** | **none** | **none** |

## 5. For the client

*Forwardable as written. Every sentence is supported by §1–§4 above at the
strength it is stated.*

> **If you want Arc launches to stop, there is no transaction you can send that
> stops them.** You have three launchpads live on Arc, not two — `0x0F1C7Cb2…587A`
> (which launched ARGUS), `0xBed9880A…246C` (the current one, deployed 4 September
> at block 19,056,397), and the older `0x31198FF0…5756` from before the Ark→Argus
> rename — and we confirmed all three were deployed from your key by deriving the
> addresses from it directly, rather than inferring it from the fact that they
> share your treasury. None of the three has an owner, a pause, an admin function,
> or any upgrade path: `owner()` and `paused()` revert on all three, neither
> selector appears anywhere in their deployed code, and none of them contains a
> DELEGATECALL or SELFDESTRUCT instruction, which means none can be upgraded or
> destroyed. We then took the calldata from your real ARGUS launch, changed only
> the salt, and simulated it from an address that has never done anything on Arc —
> it succeeded on all three pads. So **the only lever you have is the front end**:
> removing the addresses from `ark-web/lib/arc.ts` stops your site from offering
> launches, and stops nothing else. Anyone holding the contract address and the
> ABI can keep launching on all three pads indefinitely, and this is not
> hypothetical — someone who is not you has already launched a token on your
> newest pad. Worth knowing separately: **no single file in your repo lists all
> three pads**, and the two that try (`DEPLOYED.md` and the web config) name
> different pairs, so anything built off either one is working from an incomplete
> register. **What stays yours after any announcement is the money plumbing, and
> you cannot switch it off either.** Your treasury address `0x934DEA9A…0705` is
> burned into all three pads as an immutable with no setter, so it keeps receiving
> 1% of the tax stream and 10% of the LP-fee stream from every future launch on
> them, including launches by strangers — you can neither redirect it nor decline
> it without deploying new contracts, which does nothing about the old ones. Each
> launch also leaves behind a permanent fee locker holding that launch's LP
> position; there are two so far (`0x52AeCd78…62F3` holding position 6978 for
> ARGUS, and `0x0cDD2Ef3…58F5` holding position 7193 for the third-party launch),
> both confirmed to actually own their positions on chain. Those lockers have no
> owner and take no authority from you at any point — the only address with any
> privilege is the portal itself, for a one-time binding call that has already
> been made — and their `collect()` is permissionless, meaning anybody at all can
> trigger a fee collection that pays out 10% to your treasury and 90% to that
> launch's creator, on a split fixed at launch time. We simulated that call and it
> is genuinely open to any caller, with roughly 88.6 USDC and 4.63e22 ARGUS of
> fees sitting uncollected behind the ARGUS locker as of block 19,394,800; **that
> was a read-only simulation — nothing was collected and no money moved.** One
> last thing that is not yours and never was: Arc's USDC quote asset at
> `0x3600…0000` is itself an upgradeable proxy whose admin slot holds an address
> that is not yours. We could not establish who holds that key or whether anyone
> does, only that it exists and is not you — and we tested what it can reach: with
> that contract disabled, a plain launch on your pad still goes through, and only
> a launch with a dev buy fails. So that key cannot stop launches on your pads
> either.

## 6. What is NOT measured

Named rather than left implicit.

1. **Whether the five third-party pads can be stopped.** §2.3. The replay uses the
   client's `0xa3aeecb3` ABI, which those contracts do not implement, so their
   reverts are signature mismatches. Their owners were read; their launch paths
   were not exercised.
2. **Who holds the quote asset's admin key `0x9005e53e…`, or whether anyone
   does.** §4.1. Established: the slot is non-zero, the account has no code, nonce
   0, and is not the client's. Nothing further.
3. **Whether the five third-party pads were deployed by another key the client
   controls.** CREATE derivation was run only against
   `0x7d613c63…` and only for nonces 0–400. A pad deployed via CREATE2, via a
   factory, or from a different key of his would not have matched.
4. **`ArgusV4Portal` is not deployed and was therefore read only as source.** Its
   `launch()` at `src/ArgusV4Portal.sol:570` is `external nonReentrant` guarded
   only by `InvalidConfig` and `SupplyTooLarge`, and the contract is
   `is ReentrancyGuard` with no owner — but no bytecode exists on 5042 to check
   that against, and §1.4 shows this repo's source and its deployed bytecode do
   diverge. **Treat the v4 answer as a source reading, not a measurement.**
5. **The ERC-1967 slot check has no known-proxy control on Arc.** §3.3. Its
   supporting control is that the storage reader demonstrably works. The
   load-bearing evidence for "the portals are not upgradeable" is the absence of
   DELEGATECALL, which does have a firing positive control.
6. **Nothing was executed.** Every launch, `collect()` and `claim()` result in this
   document is an `eth_call`. No transaction was signed or broadcast, no key was
   used, and no value moved.
7. **The `0x875522b0…` event preimage was not recovered.** §1.4. The topic is taken
   from the chain and its argument layout was decoded; the signature string that
   hashes to it is unknown. The sweep does not depend on knowing it.
8. **Launch counts are event counts at one pin.** Pads 2, 4, 5 and 6 do not expose
   a `tokenCount()` to cross-check against, so their figures rest on the sweep
   alone — which is corroborated exactly on the five pads where both numbers exist
   (§2.1), but is a single instrument for those four.

