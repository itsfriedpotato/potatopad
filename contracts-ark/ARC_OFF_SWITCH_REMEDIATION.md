# Remediation of the audit of `ARC_OFF_SWITCH.md`

Subject of the audit: `contracts-ark/ARC_OFF_SWITCH.md` at `origin/measure/arc-off-switch`
(`3cd47cf4a5a027b3d162b5622861883424ce00ed`).
Audit: `contracts-ark/AUDIT_ARC_OFF_SWITCH.md` at `origin/audit/arc-off-switch`
(`e39496fe526bd57b65030373977148f1bf920933`), eleven findings.
This branch: `remediate/arc-off-switch`, cut from `origin/measure/arc-off-switch`.

Read-only. No transaction was sent, no key was used, nothing was deployed. Nothing
under `contracts-ark/src/`, `test/` or `tools/` was modified — `git status --porcelain`
shows only the two documents.

**STATUS: all eleven findings disposed of. The two that blocked the push (F1, F2) are
closed by measurement, not by argument. The four client-facing errors (F3, F4, F5, F10)
are corrected in §5. The substance of the answer is unchanged: there is no off-switch,
and there are three pads.**

## 0. Instrument

| property | measured |
|---|---|
| RPC | `https://rpc.arc-scan.org`, `eth_chainId` = `0x13b2` = **5042** |
| primary pin | **19,394,800** — the subject's own pin, so every figure is directly comparable |
| pin block hash | `0xd71f944f52658e076423f1b4037f925a1e8e60ccade2773788cb8febc73cd21f` |
| pin timestamp | `0x6a9cdd23` = 1,788,665,123 |
| secondary pins | 19,124,883 · 19,250,000 · **19,426,000** (hash `0x0e55410b…ac02`) |
| chain head during this work | **19,426,689** |

The pin block hash reproduces the subject's and the audit's byte for byte, so all
three documents are reading the same chain state. The fourth pin is **fresher than
the audit's own** (19,426,000 against 19,402,538), so the off-switch verdict is
re-confirmed against state the audit had not seen.

**Every query below carries a positive control in the same run.** Where a control
failed, the result is reported as a non-result and is named in §4.

## 1. The two that blocked the push

### F2 — "source and bytecode diverge" is FALSE. Re-derived in full, and the claim is gone.

🔴 **Disposition: UPHELD. The instrument was wrong, not the repo. §1.4 rewritten; the
claim removed from §1, from §3, and from §6.4; a consequence the audit did not name
(§6.7) struck as well.**

Re-derived independently, not carried:

**1. The topic.** `src/ArgusPortal.sol:252-262` declares **nine** parameters. Hashed
both ways with `cast sig-event`:

```
nine params (as the source declares)   -> 0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255
eight params (telegram dropped)        -> 0x3db8d3d2cf074394fe1c6deb7f1ae2144d4f517fec9f8eb5a945beebbc03e117
```

Read from the chain: the `TokenCreated` log emitted by `0x0F1C7Cb2…` at block
18,819,901 carries `topics[0] = 0x875522b0…`. **The topic the chain emits is keccak
of the signature this repo's source declares.** They agree exactly. The
"source-derived" `0x3db8d3d2…` is an eight-parameter signature that exists neither
in the repo nor on the chain, which is why sweeping it returned zero across 19.4M
blocks.

**2. A second, independent proof from the payload rather than the hash.** The log's
data is **17 words**. A nine-parameter event (seven non-indexed behind two indexed
addresses) accounts for all 17; the eight-parameter layout accounts for 15.
*Honest caveat, measured:* ABI **decoding** does not discriminate — both layouts
parse without error and both return `"Argus"`, `"ARGUS"`, pool `0x6A3bAcAa…` and the
IPFS URI. The word count and the topic hash are what separate them; the decode is
corroboration only.

**3. The corroboration was the error's origin.** `ark-web/lib/launchDates.ts:30-45`
writes out `TokenCreated(address,address,string,string,address,string,string,string)`
— eight — and attributes it to `contracts-ark/src/ArgusPortal.sol`, which declares
nine. §1.4 cited that comment as independent confirmation. It is where the mistake
came from. **Its constant is nonetheless correct** (`TOKEN_CREATED_TOPIC =
"0x875522b0…"`), so the file *behaves* correctly and only its stated reason is
wrong — a comment fix, not a code fix, and it is now §6.10.

**4. The launch selector was one `jq` from the build output.**

```
$ jq -r '.methodIdentifiers|to_entries[]|select(.key|startswith("launch"))' out/ArgusPortal.sol/ArgusPortal.json
a3aeecb3  launch((string,string,uint256,uint256,uint256,(uint16,uint16,uint16,uint16,uint16,address,uint32,uint96)),(string,string,string,string),bytes32)
```

The guessed signature hashing to `0xbc66e59e` appears nowhere in the repo.

**5. The decisive counter, re-derived byte by byte.** Deployed runtime at the pin
against `contracts-ark/out/`:

| contract | nonce | artifact | chain | differing bytes |
|---|---|---|---|---|
| `ArgusFeeLocker` | 336 | 5,006 B | 5,006 B | **0 — identical, metadata included** |
| `ArgusDividendTracker` | 335 | 7,392 B | 7,392 B | **0 — identical** |
| `ArgusTaxToken` | 333 | 11,166 B | 11,166 B | 32, all in the CBOR hash |
| **`ArgusPortal` (the live pad)** | 337 | 16,176 B | 16,176 B | 460 in 30 runs — 29 inside declared `immutableReferences`, 1 the metadata hash, **0 unexplained** |

The immutables recovered from the deployed bytes are exactly the `eth_call` values:
`v3Factory 0xf0db7b58…`, `positionManager 0x39654a85…`, `treasury 0x934dea9a…`,
`tokenImpl 0x59466ac3…`, `processorImpl 0xe6300111…`, `trackerImpl 0x9ec65ea6…`,
`feeLockerImpl 0xc247e34b…`, `0x64`, `0x03e8`, `0x2710`.

**Controls on the differ, both firing.** Flipping one byte of the deployed code
outside every declared immutable span and outside the metadata trailer →
461 bytes / 31 runs / **1 unexplained**. The same artifact against the *other* pad
(16,048 B) → size mismatch, not a match. The differ can see an unexplained byte and
does not conflate two contracts.

**What was rewritten.** §1.4 now says: a hand-written signature is not evidence;
take selectors from the build output or from the chain. The *practice* survives on
its own merits. The divergence claim is withdrawn everywhere it was load-bearing:
§1's parenthetical, §3's opening, §6.4's stated reason. **§6.7 — "the `0x875522b0…`
preimage was not recovered" — is struck**, because the preimage is the source's own
nine-parameter declaration and was never missing. The audit did not name §6.7; it
follows directly from F2.

### F1 — §5 said "all three" where §1–§3 measured two. Measured on the missing one.

🔴 **Disposition: UPHELD. The claim is true and it is now carried by the body. §1.2,
§1.3, §3.1 and §3.3 extended to all three pads; §2.3 now says plainly that it
previously filled the gap with a conclusion.**

The missing pad was `0xBed9880A…246C` — the live one, the one `ark-web/lib/arc.ts`
serves, the one a stranger has already launched on, and a **different contract**:
16,176 bytes against the 16,048 that §1.2/§1.3/§3.1 actually tested. Nothing
transferred by bytecode identity.

Re-derived, all three pads, at the pin:

```
                                 n286            n323            n337
owner()                          revert          revert          revert
paused()                         revert          revert          revert
transferOwnership(0x…01)         revert          revert          revert
treasury()            <- control 0x934DEA9A…     0x934DEA9A…     0x934DEA9A…
tokenCount()          <- control 0               1               1
argusFeeBps()         <- control revert          100             100
arkFeeBps()           <- control 100             revert          revert
```

Selector scan on each runtime separately: `owner()`, `paused()`,
`transferOwnership`, `upgradeTo` **absent from all three**; `launch(...)`
`0xa3aeecb3` present on all three; the `argusFeeBps`/`arkFeeBps` split firing three
ways as the positive control.

Stranger replay — **3 pads × 2 strangers × 4 pins = 24 observations, no disagreement:**

```
                                    from 0x1111…1111        from 0x2222…2222
n286 0x31198FF0…5756                SUCCESS 0x…69b75df0     SUCCESS 0x…b6f9552b
n323 0x0F1C7Cb2…587A                SUCCESS 0x…61087439     SUCCESS 0x…c6b7df80
n337 0xBed9880A…246C                SUCCESS 0x…8b501818     SUCCESS 0x…15f4aada
```

at 19,124,883 · 19,250,000 · 19,394,800 · 19,426,000. Both strangers have nonce 0,
balance 0 and no code at the pin. The n286/n323 values reproduce the subject's
published figures exactly, which is what makes the n337 row admissible on the same
instrument.

**Three controls, all firing on all three pads.** (i) `totalSupply` zeroed →
`execution reverted, data: 0x35be3ac8` = `InvalidConfig()`, so a refusal on that
path is visible. (ii) The returned address moves with `msg.sender`, so the call is
executing the CREATE2 grind rather than returning a constant. (iii) **New:**
`predictToken(address,bytes32)` on the live pad returns
`0xbeC258e4C38710c062F1C1def27eF2eA8B501818` and
`0x08a7f160CaC9D09bF9DcC1b855f39C6315F4aAda` — exactly the two replay values, from a
function that does not run the launch at all.

Opcode scan, all three, naive and stripped, trailer validated by finding
`solc`/`ipfs` before removal:

| | n286 (15,923 B) | n323 (16,048 B) | n337 (16,176 B) |
|---|---|---|---|
| DELEGATECALL | 0 | 0 | 0 |
| SELFDESTRUCT (stripped) | 0 | 0 | 0 |
| SELFDESTRUCT (naive) | **1** — inside the CBOR trailer | 0 | 0 |

The subject's self-caught false SELFDESTRUCT reproduces on the same contract and
strips away. Detector unit controls all fire: a real `SELFDESTRUCT` body → 1; an
`0xff` inside PUSH1 data → 0; `0xf4` bytes inside PUSH32 data → 0; a hand-built
EIP-1167 body → DELEGATECALL 1. Live control: `0x3600…0000` → DELEGATECALL 1.

ERC-1967 slots: nine reads, nine zeros. **ZeppelinOS slots additionally read on all
three: six reads, six zeros** — with a real slot-convention positive control that
the subject said it lacked (the same reader returns `0xc6ad664a…` and
`0x9005e53e…` at those exact slots on the quote asset).

**§2.3 now states the failure explicitly** rather than quietly acquiring support:
its `launch stoppable? NO` and `owner: none exists` cells for `0xBed9880A…` were a
conclusion drawn from two other, differently-sized contracts, and that is recorded
in the document.

## 2. The two client-facing errors, plus the one the prompt flagged

### F3 — `collect()` does NOT pay him 10% of the token side. It is burned.

🔴 **Disposition: UPHELD and strengthened — proven from the chain, not only from the
source.**

`ArgusFeeLocker.collect()` (`src/ArgusFeeLocker.sol:308`) ends in two calls:
`_splitQuote(quoteUsdc6)` (`:348`), which splits **the quote side only**
`treasuryBps`/remainder; and `_burnTokenSide()` (`:413`), which transfers the
locker's **whole token balance** to `ArgusConstants.DEAD` =
`0x…dEaD` (`src/types/ArgusTypes.sol:142`). There is no branch in `_burnTokenSide`
that pays anyone. `treasuryBps` reads 1000 on both lockers.

**Measured on chain rather than argued.** Sweeping the ARGUS locker's events to
block 19,426,000, 0 uncovered ranges: **9 `FeesCollected`, 18 `QuotePaid`, 9
`TokenFeesBurned`.**

| | across the nine real collections |
|---|---|
| quote side collected | **583.78 USDC** |
| → `treasury` | 58.38 USDC — **10.00%** |
| → `creator` | 525.40 USDC — **90.00%** |
| → anyone else | **0** |
| token side collected | **6,984,246,765,518,076,185,592,772** base units |
| → burned to `0x…dEaD` | **6,984,246,765,518,076,185,592,772 — equal to the base unit** |
| → paid to anyone | **0** |

§5 now says the USDC side is split 10/90 and **the token side is burned outright —
sent to the dead address, not paid to you, to the creator, or to anyone else.**

### F4 — "4.63e22 ARGUS" is 46,255 ARGUS. Every magnitude in the paragraph re-derived.

🔴 **Disposition: UPHELD. All magnitudes rechecked, not just the one.**

`ARGUS.decimals()` = **18**; `ARGUS.totalSupply()` = **1e27 base units =
1,000,000,000 ARGUS**. At the pin `collect()` simulates to
`(88,616,600 , 46,255,262,341,808,890,506,673)`.

| figure in §5 | was | is |
|---|---|---|
| pending quote | 88.6 USDC | **88.62 USDC** (÷1e6) — was already converted, unchanged |
| pending token | "4.63e22 ARGUS" | **46,255.26 ARGUS** (÷1e18) |
| as a share of supply | not stated | **0.0046%** |
| treasury share of tax stream | 1% | **1%** — `argusFeeBps`/`arkFeeBps` = 100 bps on all three, confirmed |
| treasury share of LP fees | 10% | **10%** of the quote side — `lockerTreasuryBps` = 1000 on all three; 10.00% realised exactly across nine on-chain collections |
| positions | 6978, 7193 | unchanged, `ownerOf` confirms both |

"4.63e22 ARGUS" asserted 4.6×10¹³ times the entire supply, in the same clause as a
USDC figure that *had* been converted.

### The prompt's ⚠️ — does §5 say "paid"?

**Checked. It does not, and the distinction is now sharper rather than softer.**

The subject's §5 said `collect()` "pays out 10%…", followed immediately by the
disclaimer. The audit judged that acceptable. The corrected §5 keeps the disclaimer
verbatim — *"Our own reading of that figure was a read-only simulation — we
collected nothing and moved no money"* — and separates two things that were
previously blurred:

- **Our `eth_call`** proved the crank is open to any caller and that fees are
  pending. It moved nothing. Stated as such.
- **The chain separately records nine real collections that did move money**, two of
  them called by `0x54baabad1a2ccdd97dc72c9acd2e4d6077bbabdb` — an EOA that is
  neither the client nor his treasury, and whose nonce at the pin is **2**, so those
  two cranks are the only transactions it has ever sent on Arc.

That second fact is new in this remediation. It makes "permissionless" a
description of what has already happened rather than of what could. It is kept in
its own sentence so it cannot be read back onto our simulation.

## 3. F5 and the six below it

### F5 — a bare launch reverts if the factory or position manager is stubbed

🔴 **Disposition: UPHELD. The conclusion survives; the argument did not exist and now
does. §4.2b added; one clause added to §5.**

Same `eth_call` override instrument, all three pads:

| override | bare launch |
|---|---|
| quote asset → `0xfe` | **SUCCESS** ×3 |
| **v3Factory `0xf0dB7b58…` → `0xfe`** | **REVERT** ×3 |
| **positionManager `0x39654A85…` → `0xfe`** | **REVERT** ×3 |

Controls on every pad: overriding the pad's own code → `InvalidFEOpcode`; an empty
override object → the identical success value.

⚠️ **An instrument failure of mine, recorded.** Run from a zero-balance stranger,
*both* dev-buy cells returned `OutOfFunds` — the caller could not fund `value`
regardless of the quote asset, so that test could not have detected a dependency in
either direction. That is a failed control, not a result. Re-run with a balance
override, the split separates cleanly on all three pads: intact → SUCCESS ×3,
quote stubbed → REVERT ×3. This is recorded in §4.2 of the document as well.

**Who can reach those two contracts:**

- **`v3Factory`** — 24,535 B, DELEGATECALL 0, SELFDESTRUCT 0, all five proxy slots
  (three 1967 + two ZeppelinOS) zero. Selector surface is the canonical Uniswap V3
  factory: `owner`, `setOwner`, `enableFeeAmount`, `createPool`, `getPool`,
  `feeAmountTickSpacing`. **`pause`, `unpause`, `paused`, `setPaused`,
  `disableFeeAmount`, `renounceOwnership`, `transferOwnership`, `upgradeTo` are all
  absent from the runtime** — a sound absence, since a dispatch entry cannot exist
  without its 4-byte constant appearing in the code. `owner()` =
  `0x33F26c5d69E2c40956f22c6195B6A499cF4151E8`, 171 bytes of Gnosis Safe proxy, not
  the client. The pads use `POOL_FEE = 10_000` (`ArgusPortal.sol:140`) and
  `feeAmountTickSpacing(10000)` = **200** — enabled, with no function that can
  un-enable it.
- **`positionManager`** — 24,384 B, SELFDESTRUCT 0, all five proxy slots zero, and
  **no `owner()`, no `pause()`, no `setOwner`, no `upgradeTo`** anywhere in the
  runtime. Its one DELEGATECALL is `multicall(bytes[])`, which is not a proxy.

⚠️ **Not measured, and named rather than glossed:** the Safe's master copy, signer
set and threshold were never read. "A Safe" is established; "a multisig with N
signers" is not. §5 says "a Gnosis Safe contract, not any address of yours" for
that reason. Nothing in the argument depends on the number.

### F6 — nine files, not two, and three are live tools

⚠️ **Disposition: UPHELD, enumerated exactly, and the consequence measured rather
than asserted. §2.4 rewritten; §5 names the files and the fix.**

| pairing | files |
|---|---|
| **`{0x31198FF0…, 0x0F1C7Cb2…}`** — STALE, does not know the live pad exists | `contracts-ark/DEPLOYED.md` · **`tools/checkup.mjs`** · **`tools/measure/creation.mjs`** · **`tools/measure/tokens.mjs`** |
| `{0x0F1C7Cb2…, 0xBed9880A…}` | `ark-web/lib/arc.ts` · `ARGUS_INTEGRATION.md` · `argus-abi.json` · `tools/launch.mjs` · `tools/measure/aggregate.json` |

Nine files name exactly two pads; a further **eight** name exactly one; **the only
file naming all three is `ARC_OFF_SWITCH.md` itself.**

**What the stale tools break, measured:**

- `tools/measure/tokens.mjs` (`PADS`) and `tools/measure/creation.mjs` (`TARGETS`)
  enumerate launches and creation history from a hardcoded list that omits
  `0xBed9880A…`, so the third-party launch on the live pad cannot appear in either.
- `tools/checkup.mjs` — the buy-side report card — sets
  `creator = tx.to` for the launch transaction and resolves it against
  `KNOWN_LAUNCHPADS`, a two-entry table without the live pad. **Verified against the
  real transaction:** `0xe26d110e…9618` has `to = 0xbed9880a…246c`, which does not
  appear in `checkup.mjs`, so `KNOWN_LAUNCHPADS[creator] ?? null` yields `null` and
  the tool reports a token launched on the client's own newest pad with **no
  launchpad named** — the exact distinction that file's own comment calls "the whole
  point of section 1".

§5 names the four files and the specific variable in each.

### F7 — the front-end remedy does not do what it says

⚠️ **Disposition: UPHELD. §2.4 and §5 corrected.**

`ark-web/lib/arc.ts:190-193` reads
`NEXT_PUBLIC_ARGUS_PORTALS || NEXT_PUBLIC_ARGUS_PORTAL || NEXT_PUBLIC_ARK_PORTALS ||
NEXT_PUBLIC_ARK_PORTAL` and falls back to the hardcoded `DEPLOYED_PORTALS` **only
when all four are unset**, so deleting the constants is a no-op if any is set on the
deployed service. And `arc.ts:224` **throws at module load** when the resulting list
is empty, which stops the whole site rather than hiding the launch screen.

⚠️ **Named as undeterminable:** none of the four names is set anywhere in this repo
and there is no `ark-web/.env.local`, so **which one is in force on the deployed
service cannot be established from here.** The grep's positive control fires — it
finds the names in `arc.ts` itself. §5 therefore tells him to clear "whichever one
is actually in force" rather than asserting which.

### F8 — five privileged roles on the quote asset, not one

⚠️ **Disposition: UPHELD. §4.1 extended. The restraint is preserved verbatim and
explicitly extended to all five roles.**

Read live at the pin: proxy admin `0x9005e53e…16e0` (no code, nonce **0**);
`owner()` `0xf5a5658b…97F4` (nonce 3); `pauser()` `0x51FA31e0…5212` (nonce 0);
`blacklister()` `0x2A2b7FF3…8467` (nonce **423**); `masterMinter()`
`0x5a6e6899…40E3` (**5,346 B contract**); `rescuer()` unset; `paused()` **false**.
`version() = "2"`, `symbol() = "USDC"`, `decimals() = 6`. Both ZeppelinOS slot
preimages verified with `cast keccak`.

**This cannot weaken the conclusion and that is why it is safe to state**: §4.2's
override replaces the entire contract, which is strictly worse than pause, blacklist
or a hostile upgrade, and a bare launch survives it. §4.1's sentence about not
naming a key-holder is unchanged and now explicitly governs all five.

### F9 — §6.8 is wrong about pad 6, in the direction of understating

⚠️ **Disposition: UPHELD. §6.8 corrected; §2.1's cross-check count corrected from
five to six.**

`0xe18afd444d6e366459279d2caded3eda066a6fa7` **does** expose `tokenCount()` and it
reads **1**, matching its single swept log.

| pad | `tokenCount()` | sweep |
|---|---|---|
| `0xcad7ee36…` | 196 | 196 |
| `0x86f7ac9f…` | revert | 19 |
| `0x24196cd6…` | 11 | 11 |
| `0xcad2c404…` | revert | 4 |
| `0x3ca7bbd5…` | revert | 2 |
| **`0xe18afd44…`** | **1** | **1** |

Plus the client's three (1 / 1 / 0). **Six pads cross-checked, not five; the
single-instrument set is three, not four.**

### F10 — "changed only the salt" also zeroed `value`

⚠️ **Disposition: UPHELD. §1.3 and §5 corrected.**

§1.3 set the salt word **and** `value` to 0, removing the dev buy. Since §4.2 shows
the dev-buy path has an external dependency the bare path does not, the difference
is not cosmetic. §1.3 now names both changes and says why the second matters; §5
says "changed the salt and removed the dev buy".

### F11 — everything single-pin

⚠️ **Disposition: UPHELD. The decisive verdict is now four-pin; the rest are labelled
provisional; the volatile figure is quantified far beyond what the audit found.**

New §6.9 states that every figure other than the off-switch verdict rests on block
19,394,800 alone and should be read as provisional. The off-switch verdict is 24
observations across four pins.

The audit measured the pending-fee figure moving +12.8% in ~65 minutes. Sampled at
six pins it is worse than that:

| block | pending quote | pending token |
|---|---|---|
| 19,124,883 | 31.47 USDC | 252,644 ARGUS |
| 19,250,000 | **3.37 USDC** | 16,214 ARGUS |
| 19,356,000 | 13.74 USDC | 46,918 ARGUS |
| **19,394,800** *(the pin)* | **88.62 USDC** | **46,255 ARGUS** |
| 19,410,000 | 133.17 USDC | 126,014 ARGUS |
| 19,426,000 | **143.70 USDC** | 159,320 ARGUS |

**A 42.7× range on the quote side inside one day of chain**, and it falls as well as
rises, because a real collection resets it — the drop between the first two rows is
one of the nine on-chain collections. §5 states the swing and says the block number
is part of the figure.

## 4. What is re-derived, what is carried, and what is unmeasured

### Re-derived in this session, independently

Pin hash and chain id · both `TokenCreated` topics and the topic the chain emits ·
the 17-word payload discriminator · the launch selector from the build output ·
`launchDates.ts:30-45` · artifact-vs-runtime on four contracts **plus two controls
on the differ** · full dispatch surface on all three pads by call · selector scan on
all three runtimes · stranger replay 3×2×4 with three controls · `predictToken`
cross-check · opcode scan on all three, naive and stripped, with four unit controls
and a live proxy control · ERC-1967 **and** ZeppelinOS slots on all three, with a
firing slot-convention control · `ArgusFeeLocker` source (`collect`, `_splitQuote`,
`_burnTokenSide`, `DEAD`) · locker live params · ARGUS decimals/supply/symbol ·
`collect()` at six pins · **the nine on-chain collections, the QuotePaid split
totals, the TokenFeesBurned totals and the DEAD balance** · the third-party cranker's
identity and nonce · the three override tests on three pads with controls · the
funded dev-buy re-run · factory owner, its bytecode, selector surface, fee tiers and
slots · position manager selector surface and slots · the nine-file enumeration ·
`checkup.mjs`'s mislabelling proven against the real transaction · `arc.ts` in full ·
the five quote-asset roles and nonces · the v4 launch selector's absence with a
control · treasury nonce/balance · the third-party creator's nonce · the deployment
boundary (0 B at 19,056,396, 16,176 B at 19,056,397) and both UTC timestamps · the
six third-party pads' pause-family absence, DELEGATECALL/SELFDESTRUCT and 1967 slots ·
**an independent genesis→pin `TokenCreated` sweep: 1,940 ranges, 0 uncovered, 235
logs, 8 emitters, per-emitter counts identical to the subject's.**

### Carried from the audit, not re-derived here

Settled by the prompt and not re-run: the **pad count of three** and the width behind
it — the key's closed nonce range 0–354, the CREATE closure to level 2, all 355
transactions, all 1,048 addresses ever touched. The audit's 39-instance opcode sweep
totals. The blacklist event counts (421 `Blacklisted`, 2 `UnBlacklisted`, 419 frozen
at the pin) and the failed control behind them. The archive-depth controls.

*(My own sweep independently reproduces the emitter set and per-emitter counts, so
the population's log-side evidence is re-derived even though its CREATE-side evidence
is carried.)*

### Unmeasured, named as such

1. 🔴 **Whether Arc's quote-asset blacklister can prevent an address from transacting
   at all.** Arc's gas token *is* USDC, so the contract that can freeze an account is
   the contract holding the balance it pays gas from. **The audit's control failed
   and it stays failed: 420 of 421 blacklisted addresses had nonce 0 at their own
   blacklist block**, so "none transacted afterwards" cannot distinguish "blacklisting
   blocks gas" from "this population was never going to transact". **Deliberately NOT
   upgraded here.** §6.11. 🔴 **SUPERSEDED by the correction pass (2026-09-06): the
   on-chain route stays dead — and is worse than stated, since all 419 still-frozen
   addresses hold a zero balance — but a different instrument answered it. A
   simulated transaction from a frozen sender is refused, 25/25 against 0/25
   controls, block-precisely at the freeze boundary. See `ARC_OFF_SWITCH.md` §6.11a
   and `ARC_OFF_SWITCH_CORRECTION.md`.**
2. 🔴 **Whether Arc will sequence a transaction addressed to these contracts at all.**
   Everything in both documents is contract-scoped. Never measured by anyone. §6.12.
3. **Whether the six third-party pads can be stopped.** Their launch paths were not
   exercised. What *is* sound is an absence over the whole runtime: none carries a
   pause-family selector, none has DELEGATECALL or SELFDESTRUCT, all read zero at the
   1967 implementation slot. §6.1.
4. **Who holds any of the five quote-asset keys, or whether anyone does.** §4.1, §6.2.
5. **A pad deployed from a key that is not `0x7d613c63…`** and that this key has never
   touched. Not closable without a key list from the client. §6.3.
6. **The Safe's master copy, signer set and threshold.** §4.2b.
7. **Which of the four `NEXT_PUBLIC_*` names is set on the deployed service.** Not
   determinable from this repo. §2.4.
8. **`ArgusV4Portal`** — no bytecode exists on 5042 to check its source against. Its
   selector `0x38af7507` is absent from all three pads, with a firing control. §6.4.
9. **The three early clusters at deployer nonces 221–226, 244–249, 263–268** — nine
   live clones of his with no pad behind them, named in no file of the repo. §6.14.

### One instrument error of my own, recorded

My first pass computed the realised treasury share as `Number(t*10000n/tot)/100`,
which floors the integer division and printed **9.99% / 90.01%**. Recomputed in
floating point the realised split is **10.00000% / 90.00000%** — ~~exactly
`treasuryBps = 1000`, as the contract says it should be.~~ 🔴 **"Exactly" is
withdrawn (correction pass, 2026-09-06).** Re-derived from the nine on-chain
amounts: the quote side totals **583,777,201**, the treasury received
**58,377,717** and exact 10% is **58,377,720.1**, so `treasury × 10000 == total ×
1000` is **FALSE** and the realised aggregate is **9.9999994690% / 90.0000005310%**
— `_splitQuote` floors the treasury half per collection and hands the remainder to
the creator on purpose (`ArgusFeeLocker.sol:353-354`), and only 2 of the 9 amounts
are exact tenths. **The figure is correct at every precision it is printed at
(10.00%, 10.00000%) and the client's contract is not off by a basis point — but it
is a rounding, not an identity.** The truncated figure had
been written into both documents before it was caught, and would have told the
client his own contract was off by a basis point when it is not. Corrected in both.
The pending-fee swing was likewise 42.7×, not 43×.

### One thing found here that neither document had

**The `collect()` crank is not merely open — it has been used, nine times, and twice
by a stranger.** The subject and the audit both established permissionlessness by
`eth_call`. The chain records nine real `FeesCollected` transactions on the ARGUS
locker: six by the client's deployer, one by his treasury, and two by
`0x54baabad…babdb`, whose entire transaction history on Arc is those two calls. The
same sweep is what proves F3 from the chain rather than from the source, since
`TokenFeesBurned` equals the token side collected to the base unit across all nine.

## 5. Findings ledger

| # | finding | disposition |
|---|---|---|
| **F1** | §5 said "all three" where the body measured two | **UPHELD — closed by measuring the third pad.** §1.2/§1.3/§3.1/§3.3 extended; §2.3 states that it previously filled the gap with a conclusion. |
| **F2** | "source and bytecode diverge" is false | **UPHELD — closed.** §1.4 rewritten; claim removed from §1, §3, §6.4; §6.7 struck as a consequence. |
| **F3** | token side is burned, not split 10/90 | **UPHELD — corrected, and proven from the chain.** |
| **F4** | "4.63e22 ARGUS" is 46,255 ARGUS | **UPHELD — corrected; all magnitudes re-derived.** |
| **F5** | factory/position-manager dependency unexamined | **UPHELD — §4.2b added, clause added to §5.** |
| **F6** | nine files, not two; three are live tools | **UPHELD — enumerated; consequence measured; fix named per file.** |
| **F7** | the front-end remedy does not do what it says | **UPHELD — §2.4 and §5 corrected; the undeterminable part named.** |
| **F8** | five privileged roles, not one | **UPHELD — §4.1 extended; restraint preserved.** |
| **F9** | §6.8 wrong about pad 6 | **UPHELD — corrected; cross-check is six pads, not five.** |
| **F10** | "changed only the salt" also zeroed `value` | **UPHELD — §1.3 and §5 corrected.** |
| **F11** | everything single-pin | **UPHELD — verdict now four-pin; rest labelled provisional; volatility quantified at 42.7×.** |

**Nothing was dropped and nothing was downgraded.** No finding was disputed.

## 6. The corrected §5

The client paragraph as it now stands in `ARC_OFF_SWITCH.md` is reproduced there in
full. It differs from the version the audit proposed in five ways, all of them
consequences of measurements taken here rather than editorial preference:

1. **The stranger-launch fact carries its timing.** Not just "someone has already
   launched on your newest pad" but that the pad's code first appeared at
   03:50:20 UTC on 4 September and the stranger's launch landed at 13:28:08 UTC the
   same day — **nine hours and thirty-eight minutes**.
2. **The burn is stated as an observed history, not only as a rule.** Nine
   collections, 583.78 USDC moved, 6,984,247 ARGUS burned, two cranks by an outside
   address.
3. **The volatility is quantified from six pins** (42.7×, and falling as well as
   rising) rather than from two.
4. **The repo-hygiene paragraph names the specific variable in each specific file**
   the client must change, and says what the current state breaks.
5. **Two claims were weakened because the evidence did not reach them**: the factory
   owner is "a Gnosis Safe contract", not "a multisig" (signer set never read), and
   the position manager has "no owner, no pause and no upgrade path anywhere in its
   deployed code" rather than "no admin function of any kind".

Preserved deliberately and not to be loosened by a later edit: the restraint about
the quote-asset key-holders; "there is no transaction you can send that stops them";
the read-only disclaimer on our own `collect()` simulation, kept separate from the
nine real collections; and the two chain-scoped questions (§6.11, §6.12) held out of
the paragraph and left in §6 as unmeasured.
