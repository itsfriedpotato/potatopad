# What `ark-web` already does for Portal #5

**Branch** `measure/ark-web-portal-readiness`, cut from `origin/arc-chain` at
`224d608` (2026-09-09 11:35:12 -0500).
**Chain** Arc mainnet 5042, read live at head 20,001,410 against
`https://rpc.arc-scan.org`. `eth_chainId` answered `0x13b2` = 5042.
**Date** 2026-09-09.

🔴 **MEASUREMENT ONLY. NOT ONE FILE UNDER `ark-web/` WAS MODIFIED, and nothing was
broadcast on any network.** Every call made here was `eth_call`, `eth_getCode` or
`eth_blockNumber`. The only file this branch adds is this one. `ark-web` is the
client's product surface — 49 of the last 60 commits on this repository are his —
and everything below is a reading of it, not a change to it.

**Why this exists.** `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §8 — last touched
2026-09-07 — lists front-end work under "What a human still has to get right by
hand", items 4, 5 and 6. That list has not been checked against the code since it
was written, and the code moved. Telling the client to do work he has already
finished is worse than saying nothing, so this establishes what is actually true
before anything goes to him.

---

## 0. THE ANSWER, IN ONE PARAGRAPH

**Almost all of it is done.** All four items are built and three of them are
complete with nothing outstanding. Salt mining takes the Portal as a request
parameter and was proved this session to mine against BOTH live Portals with the
Portal agreeing, so re-pointing it is not a code change at all. Serving multiple
Portals is not merely supported, it is already load-bearing: four Portals across
three struct shapes are read today, and the shape is decided by asking the chain
rather than by a list anyone has to maintain. The creator claim button handles
both legs, scales the quote leg by 1e12 in one tested place, and renders nothing
at all when both legs are zero. The two-transaction launch flow is live and its
`launch` selector was confirmed present in the deployed Portal's runtime.
**What is genuinely still open is three things, and only one of them is real
work:** the creator-wallet probe asks the wrong question for a claim-only
splitter (the client has already written that down in his own file and
deliberately deferred it), `PORTAL_DEPLOY_BLOCKS` has no environment override so
an env-only re-point silently withholds the lifetime-payout block, and one
comment in `lib/arc.ts` cites the wrong splitter address for a conclusion that is
nevertheless correct. **A launch-day list handed to him today should be three
lines, not a page.**

---

## 1. WHAT WAS RUN

Everything in this document is one of these. Where a figure was reasoned rather
than measured it says so.

| instrument | result |
|---|---|
| `npx tsc --noEmit` in `ark-web` | **exit 0** |
| `npm test` in `ark-web` (`tsx --test`, 26 files) | **865 tests, 148 suites, 843 pass, 0 fail, 22 skipped**, 1.72 s |
| `eth_getCode` / `eth_call` on all four Portals in `DEPLOYED_PORTALS` | §3.1 |
| live hook-salt mine against Portal #4, then against Portal #3 | §2.2 |
| `decodeFunctionResult` against a synthetic eleven-word `launches` return | §3.3 |
| `lib/arc.ts` loaded under `NEXT_PUBLIC_ARGUS_PORTALS` / `..._CLAIM_ONLY_PORTALS` | §3.2 |

For reference, `ARC_OFF_SWITCH_VERIFICATION.md` §720 records this suite at **513
tests, 492 pass, 21 skipped**. It is now 865/843/22. The front end has grown by
352 tests since that reading; a document quoting the old figure is stale, not
wrong-at-the-time.

---

## 2. SALT MINING — **DONE**, and re-pointing is a CONFIG change

### 2.1 Where it lives, and what the Portal address is to it

`ark-web/app/api/hook-salt/route.ts`. The Portal is **a field of the request
body**, validated at `:104`, and it is threaded through every read and every
derivation from there:

* `:104` `if (!portal || !ADDRESS.test(portal)) return bad(...)`
* `:136-141` the three reads — `predictSplitter`, then `hookInitCodeHash` — taken
  **together on one endpoint** so a salt cannot be mined across two views of the
  chain
* `:143-147` `mineHookSalt({portal, creator, initCodeHash}, ...)`
* `:169-171` `predictHook` on that same Portal, and the answer is compared to the
  mined address
* `:180-183` a disagreement is a **409 with a sentence**, not an on-chain
  `HookDeployFailed()`

The caller supplies it from one constant: `app/create/page.tsx:1307`,
`portal: ARGUS_LAUNCH_PORTAL`, which is `lib/arc.ts:399`,
`ARGUS_PORTALS[0]`.

**There is no pre-mined salt anywhere in `ark-web`.** The whole tree was swept for
`hookSalt`/`hook-salt` and every hit is either this route, the miner it imports,
the create page's call to it, or the test that pins the copy. Nothing is cached:
`:56` `export const dynamic = "force-dynamic"`, with the reason given at `:53-55`
— the answer depends on chain state and on a random search origin, so a cached
salt could be one somebody already took. **So there is no store of stale salts for
a new Portal to invalidate.** That is the failure the §8.4 gate item was written
against, and it cannot happen here by construction.

### 2.2 Proved live, on both Portals, with the second as the control

Run this session against `rpc.arc-scan.org`, using `ark-web/lib/hookSalt/` exactly
as the route imports it, changing **nothing but the Portal address**:

| | Portal #4 `0xa36c443A…` | Portal #3 `0x7A17Ab01…` |
|---|---|---|
| `predictSplitter` | `0xdd6953ef…4e97` | `0x36d9b78d…81ca` |
| `hookInitCodeHash` | `0x1a216e0e…773b` | `0xdeb315c5…ab7a` |
| mined hook | `0x25deb7a8…a044` | `0xad3704ad…a044` |
| tries / elapsed | 23,788 / **273 ms** | 27,481 / **383 ms** |
| `predictHook` returns the same address | **yes** | **yes** |
| `predictHook().valid` | **true** | **true** |

**That second column is the positive control and it is the whole answer to the
question.** Every derived value moved, the mask held at `0x2044` in both, and both
Portals confirmed the address the miner reached. The Portal is genuinely a
parameter, not a constant with a parameter's shape.

The four selectors §8.4 names are pinned at `lib/hookSalt/portal-reads.mjs:32-35`
and all four were confirmed present in Portal #4's runtime bytecode:

```
predictSplitter(address,bytes32)                  0x249f9fe0   present
hookInitCodeHash(address,uint16,uint16)           0x806848b4   present
hookCreate2Salt(address,bytes32)                  0x170b292d   present
predictHook(address,bytes32,bytes32,uint16,uint16) 0x5ade5a25  present
```

⚠️ **One precision on §8.4, in the front end's favour.** The gate says the front
end must *call* all four. It calls three and **derives** `hookCreate2Salt`
locally (`hook-salt-miner.mjs:140`, `keccak256(abi.encode(creator, hookSalt))`) —
because mining requires re-deriving it per candidate and a network round trip per
candidate is not a miner. The reconstruction is then **checked against the
Portal's own answer** through `predictHook`, which is a stronger check than
calling `hookCreate2Salt` and trusting the composition. Measured `agree: true` on
both Portals above. **Nothing is owed here.**

### 2.3 The verdict on CONFIG-vs-CODE

**CONFIG, and it is one variable.** Re-pointing the miner requires no edit to
`route.ts`, to `hookSalt/`, or to `create/page.tsx` — see §3.2 for the measurement
of the variable itself.

🔴 **The one caveat, and it is about Next.js rather than about this code.**
`NEXT_PUBLIC_*` values are **inlined at build time**. "Config change" therefore
means *set the variable and redeploy*, not *restart the process*. On a launch day
that is a deploy, not an edit — minutes, not a scramble — but it is not zero and
it should not be described as a runtime flip. The alternative is the two-line
source edit in §3.4, which is the same deploy.

---

## 3. SERVING MULTIPLE PORTALS — **DONE**, and already load-bearing

### 3.1 What is on chain, measured, not transcribed

The published list is `lib/arc.ts:159` `DEPLOYED_PORTALS`, newest first. All four
were read live:

| # | address | code | `tokenCount` | `LAUNCH_STRUCT_WORDS()` | `splitterImpl()` | shape |
|---|---|---|---|---|---|---|
| 4 | `0xa36c443A…0862` | 24,324 B | **21** | **10** | `0x8557DF2c…` | bonded, 10 words |
| 3 | `0x7A17Ab01…8338` | 24,202 B | 1 | **reverts** | `0x0Bf404B3…` | hooked, 9 words |
| 2 | `0xBed9880A…246C` | 16,176 B | 1 | **reverts** | **reverts** | legacy, 10 words |
| 1 | `0x0F1C7Cb2…587A` | 16,048 B | 1 | **reverts** | **reverts** | legacy, 10 words |

**Both discriminators fire in both directions, which is what makes them
discriminators.** `splitterImpl()` answers on the two hooked Portals and reverts
on the two v3 ones; `LAUNCH_STRUCT_WORDS()` answers on the bonded Portal alone and
reverts on the other three. That is exactly the partition `lib/board.ts:387` and
`:392` build their sets from, confirmed against the chain rather than against the
comment above them.

The two abandoned hooked Portals — `0x056B278e…` and `0xfA6d6aB9…`, both
`tokenCount() == 0` per `DEPLOYED.md:209-210` — are correctly **absent** from the
list. Four hooked Portals exist, two are live, and the front end publishes exactly
the two live ones plus the two v3 ones.

**Nothing reads a single hardcoded Portal.** Every reader iterates:

* `lib/portals.ts:180` `resolveLaunch(pc, token, portals = ARGUS_PORTALS)` — one
  `aggregate3` fan-out, **three shapes asked of every Portal**
  (`:205-212`), stride pinned at `:77` `SHAPES_PER_PORTAL = 3`
* `lib/board.ts:340` `readBoardWith(pc, portals = ARGUS_PORTALS, …)` — the board,
  cap `MAX_ROWS = 60` at `:287` (24 tokens exist today across all four Portals)
* `lib/launchDates.ts:120` — `eth_getLogs` filtered on the whole Portal list
* `app/token/[address]/chain.ts:440` — the token page, through `resolveLaunch`
* `components/FeeClaimCard.tsx:467` — the claim card, through the same call

The one place that does **not** iterate is the launch target, and that is
deliberate and correct: `lib/arc.ts:392-399` separates `ARGUS_LAUNCH_PORTAL` from
`ARGUS_PORTALS` precisely so that a caller who reorders or filters the read list
for its own reasons cannot move where money is sent.

### 3.2 The re-point, measured

`lib/arc.ts` was loaded twice this session, once bare and once with the
environment set, and the values printed:

```
--- default (no env) ---
ARGUS_PORTALS:        [0xa36c443A…, 0x7A17Ab01…, 0xBed9880A…, 0x0F1C7Cb2…]
ARGUS_LAUNCH_PORTAL:  0xa36c443A797771Df82533B8B4A86F0AFfd970862
CLAIM_ONLY set:       []
portalIsClaimOnly(launch portal): false

--- NEXT_PUBLIC_ARGUS_PORTALS=0x…F5,0xa36c443A…,0x7A17Ab01…
    NEXT_PUBLIC_ARGUS_CLAIM_ONLY_PORTALS=0x…F5 ---
ARGUS_PORTALS:        [0x…F5, 0xa36c443A…, 0x7A17Ab01…]
ARGUS_LAUNCH_PORTAL:  0x00000000000000000000000000000000000000F5
CLAIM_ONLY set:       [0x…f5]
portalIsClaimOnly(launch portal): true
```

**Two environment variables move the launch target, every reader, and the
claim-only copy, with no source edit.** `:252-262` reads four names for the list
(`ARGUS_PORTALS`, `ARGUS_PORTAL`, and the two dead `ARK_` spellings kept
deliberately), `:368` reads the claim-only one, and both **replace** rather than
union — stated at `:245-251` and confirmed by the run above, where the two v3
Portals dropped out of the list.

`:287-292` throws at module load on an empty list. Deliberate, and the right
failure: a typo in the variable becomes a build that does not start rather than a
launch button pointing at `undefined`.

### 3.3 🔴 What actually breaks when a fifth SHAPE arrives

This is the one part of item 2 that is not simply green, and it is worth stating
precisely because the answer depends on which kind of Portal #5 it is.

**If Portal #5 is a bonded hooked Portal with a claim-only splitter** — which is
what "different creator-payment behaviour" describes — **nothing breaks.**
`CREATOR_CLAIM_ONLY.md` §4 records that the claim-only diff adds one event and one
private function and **no public getter**, so the two splitter builds are
identical across the whole ABI and the struct is unchanged. It decodes as the
bonded shape, the board shows it, `resolveLaunch` finds it, and the only knowledge
that has to be supplied from outside is the claim-only flag — which is §3.2's
second variable.

**If Portal #5 changes the `launches` struct, it breaks silently.**
`lib/board.ts:392` reads `LAUNCH_STRUCT_WORDS()` for **whether it answered**, never
for **what it answered**:

```ts
if (wordsRes?.status === "success") bondedPortals.add(portal.toLowerCase());
```

so a Portal returning `11` is classified bonded and decoded at `:469-473` with the
ten-output bonded ABI. Measured, rather than assumed — `decodeFunctionResult`
against a synthetic eleven-word return:

```
legacy(10)  THREW    -> Bytes value "187" is not a valid boolean
bonded(10)  DECODED  -> [creator, 500, true, locker, hook, splitter, 300, 300, 42, 1000]
hooked(9)   DECODED  -> [creator, 500, true, locker, hook, splitter, 300, 300, 42]

control, the same three against a genuine TEN-word return:
bonded(10)  DECODED  -> identical, byte for byte
```

**viem ignores the trailing word.** So an eleven-word Portal #5 that merely
*appends* a field decodes correctly and harmlessly. One that **reorders or
retypes** decodes into plausible garbage with no error anywhere — the exact
failure `lib/portals.ts:64-70` documents for the nine-vs-ten ambiguity, one level
up. The legacy decode threw here only because a field happened to land on an
invalid `bool`; that is luck, not a check.

**The fix, if the struct moves, is three edits and it is code, not config:** a
fourth ABI in `lib/portals.ts`, `SHAPES_PER_PORTAL` 3 → 4 at `:77` (the stride is
consumed at `:240-242`, and the file says a builder/consumer mismatch has broken
this codebase four times), and the `i * 3` stride plus the shape ladder in
`lib/board.ts:388-392, 469-473`. **Reading the value `LAUNCH_STRUCT_WORDS()`
already returns, instead of only its success, would turn that silent
misdecode into a refusal.** That is a one-line change and it is not made here.

### 3.4 The three lines an edit-based re-point touches

If the Portal is added in source rather than by environment:

1. `lib/arc.ts:159` `DEPLOYED_PORTALS` — **prepend**. `:161-163` warns that index
   0 is the launch target, and `:281-286` warns that *replacing* the array's
   contents rather than adding to them is the specific likely slip.
2. `lib/arc.ts:317` `PORTAL_DEPLOY_BLOCKS` — add the bisected first-code block.
3. `lib/arc.ts:364` `DEPLOYED_CLAIM_ONLY_PORTALS` — add the address **in the same
   commit**, per the instruction at `:361-363`.

🔴 **`PORTAL_DEPLOY_BLOCKS` IS THE ONE OF THE THREE WITH NO ENVIRONMENT OVERRIDE,
AND THAT MATTERS FOR AN ENV-ONLY RE-POINT.** `lib/payouts.ts:391-394` returns
`null` for a Portal with no floor, and `:415-416` returns `null` from the whole
walk. So a Portal #5 added by environment alone gets **no lifetime-payout figures
at all** on the fee card — "Paid" and "Still to be claimed" simply do not render.
That is the safe direction (the file's own rule: report nothing rather than a
smaller number), and the claim-only copy in `lib/fees.ts:478-495` still selects
correctly through the parked block, so nothing tells a creator a lie. **But the
env-only path is not fully equivalent to the source edit, and anyone planning to
re-point by variable on launch day should know the payout history goes quiet
until the one-line map entry lands.**

⚠️ Minor, harmless, worth knowing: `lib/padStats.ts:312` pins
`V4_GENESIS_BLOCK = 19_663_707n`, which is the *prose* deploy block for
`0x7A17Ab01…`. `lib/arc.ts:305-315` records that the chain says **19,674,154** and
that the chain is the authority. Since this constant is a **floor** and the
recorded value is ~10,000 blocks **too low**, it costs one extra page and cannot
truncate anything. Its own comment says it must be **lowered** if an earlier
hooked Portal is ever added; Portal #5 will be later, so it needs no change.

---

## 4. THE CREATOR CLAIM BUTTON — **DONE**, both legs, and correct when empty

`components/FeeClaimCard.tsx` exists and `claim()` is wired. Confirmed, and the
two-leg question is answered yes.

**Both legs are read**, at `:610-638`, and only on the hooked line:

* `claimableQuote6(creator)` on `found.hooked.splitter`, **scaled by
  `1_000_000_000_000n` at `:519`** so everything downstream reasons in native 18dp
* `claimableToken18(creator)` at `:532`, `.catch(() => null)` at `:538` — **null,
  not `0n`**, so a failed read never becomes "no tokens are waiting for you"
* the v3 branch at `:540-563` reads `claimableNative18` and passes
  `Promise.resolve(null)` for the token leg, because `ArgusFeeLocker` parks one
  currency and has no `claimableToken18` to ask

**Both legs are paid in one transaction.** `claimParked` at `:860-907` calls
`claim()` on the splitter with no arguments (`:882`), and the comment at `:898`
records why one reload settles both figures: `claim()` zeroes the quote mapping
and the token mapping together.

**The button's gate reads both legs, not one.** `lib/fees.ts:534`
`claimParkedButton`, and the decisive line is `:552`:

```ts
if ((parkedNative18 ?? 0n) <= 0n && (parkedToken18 ?? 0n) <= 0n) return hidden;
```

`&&`, not `||` — **a creator with only tokens waiting still gets the control**,
which is stated as rule 2 in the doc block at `:519-521`. `?? 0n` means a leg that
could not be *read* counts as nothing, which is the only direction that does not
cost the reader gas on a maybe.

**What it renders when both are zero: nothing.** Three independent absences, and
each is deliberate:

1. **The button is hidden, not disabled.** `:549` `const hidden = {show: false, …}`,
   and the reason is at `:511-517`: `claim()` pays `msg.sender`, so a stranger — or
   a creator with nothing — pressing it sends a transaction that reverts
   `NothingToClaim()` (selector `0x969bf728`, verified on chain from three
   addresses per the same comment) and costs gas to learn nothing. *"A button that
   cannot pay the person looking at it is that bug with a different label."*
2. **The parked block does not render.** `parkedRows` at `:449-455` returns
   `show: false` when neither side is above zero; `FeeClaimCard.tsx:1189` gates the
   whole section on it.
3. **The "Held here for your wallet" block does not render either.**
   `FeeClaimCard.tsx:1248`, `account && (yoursNative18 === null || yoursNative18 > 0n)`
   — a connected wallet with a known zero sees nothing, and a *failed read* still
   shows, with the figure withheld as `-` rather than printed as `0.00`.

**The claim-only copy is already in place and is already selected per Portal.**
`lib/fees.ts:478-495` `parkedNote` takes `claimOnly` and returns *"The creator's
share is credited here as it accrues, rather than sent out automatically"* instead
of the failure sentence, and the treasury row keeps the failure clause on every
build because the treasury is still pushed to. `FeeClaimCard.tsx:664` sets
`claimOnly: found.hooked !== null && portalIsClaimOnly(found.portal)` — **from the
Portal that answered**, which `lib/arc.ts:336-343` explains is the only place that
knowledge can live, since the two splitter builds are ABI-identical.

⚠️ **This work is on `arc-chain`, and the unmerged local branch
`fix/claim-only-payout-copy` (`a2f94b2`) is a stale copy of it.** `a2f94b2` is not
an ancestor of `origin/arc-chain`, but a two-dot diff of the five files it touches
shows **zero difference** — it landed under a different SHA. `arc-chain` is
strictly ahead (avatars, profiles, auth, board work). **Nothing on that branch is
owed.**

🔴 **ONE CORRECTION TO A COMMENT, NOT TO THE CONCLUSION IT SUPPORTS.**
`lib/arc.ts:349-353` says *"the only `ArgusV4HookedSplitter` implementation on
chain — `0xa5846F00C180c04Ad5f135b67F703a6f3eB318C3`, in `DEPLOYED.md` — was
deployed 2026-09-07"*. **There are three, and that is not either of the live
ones.** `DEPLOYED.md:332` puts `0xa5846F00…` on the **abandoned** Portal
`0x056B278e…`; `:613` and `:696` record `0x0Bf404B3…` and `0x8557DF2c…`, and those
two are what the live Portals answered when asked this session (§3.1).
**The conclusion `DEPLOYED_CLAIM_ONLY_PORTALS = []` is nevertheless correct, and
the correction makes it stronger:** the deploy blocks of the two live Portals
are 19,674,154 and 19,690,658, whose timestamps are **2026-09-07T18:42:37Z** and
**2026-09-07T21:01:54Z**, while claim-only merged on **2026-09-09** (`c107393`
08:27 CDT, `9c5142d` 10:24 CDT). Both live splitters predate the change by nearly
two days, so neither can be the claim-only build. **The citation names the wrong
address; the measurement it stands on holds.**

---

## 5. THE TWO-TRANSACTION LAUNCH FLOW — **DONE**, with one stated assumption

### 5.1 What `/create` does today, end to end

`app/create/page.tsx`, `handleSubmit` at `:1154`:

1. `:1170-1173` — wallet and chain first, `requestAddresses` then `ensureArc`,
   before anything irreversible or billable. `addr` is re-read from the wallet at
   the moment of signing rather than taken from context.
2. `:1191-1198` — **pin the image to IPFS.** Refuses to continue if it fails, and
   `:1188` gives the reason: `imageURI` is fixed at initialize, so "launch anyway"
   mints a permanently art-less token. Memoised in `pinned` so a retry does not
   re-pay.
3. `:1211-1232` — build `params` (flat, eleven fields, **including
   `bondFdvUsdc6`**) and `meta` (five fields including `description`), keyed by
   name so they cannot silently disagree with the ABI about position.
4. `:1238` — a **fresh random 32-byte token salt per attempt**, so a retry after
   `LaunchGriefed` or `PoolMispriced` does not reuse the seed that just lost.
5. `:1249-1285` — **TRANSACTION 1, CONDITIONAL.** Only when `dividendBps > 0`, and
   only when this creator's mode reads back `NONE`. The registry is **derived**,
   not named: `ARGUS_LAUNCH_PORTAL.tokenImpl()` → `.launchConfig()` → `configFor(creator)`,
   then `setConfig({mode: 1, minimumShareBalance})` and wait for the receipt. An
   existing mode is **not** overwritten (`:1268-1271`). Confirmed live this
   session: `tokenImpl() = 0x0d8b98C3…`, `launchConfig() = 0x9b7045a4…`.
6. `:1303-1323` — **mine the hook salt** through `/api/hook-salt`, sending
   `{portal, creator, tokenSalt, buyTaxBps, sellTaxBps}`. Both tax legs are sent
   because both enter the hook's creation code. A failure throws with the route's
   own sentence and **nothing is sent**.
7. `:1329-1348` — `simulateContract` with `account` set (the grind keys off
   `msg.sender`) and `value: devBuyNative18 ?? 0n` — the opening buy rides the
   simulation so the transaction and the quote cannot disagree.
8. `:1354` — **TRANSACTION 2**, `writeContract(sim.request)`, then a **120 s**
   receipt wait asked of the *wallet* first and the app's proxy second
   (`:1372-1374`). On timeout it refuses to guess and says so, because *"sending
   it twice would create two tokens"*.
9. `:1394-1411` — the token address from `TokenCreated`, filtered by **emitter**
   first rather than by try/catch over every log, falling back to `sim.result`.

**So it is two transactions at most and one in the common case** — the registry
write is once per wallet, and only for a dividend launch.

### 5.2 Confirmed against the deployed Portal

The `launch` signature in `portalAbi` (`:106`) flattens to selector **`0xdf0298a5`**,
and that selector is **present in Portal #4's runtime bytecode**. The two economic
immutables the screen quotes read back live: `TOTAL_FEE_FLOOR_BPS() = 100`,
`treasuryBps() = 1000`.

### 5.3 What it assumes about a single Portal — and it is right to

The screen targets `ARGUS_LAUNCH_PORTAL` at seven sites (`:793, :806, :807, :822,
:1253, :1307, :1331, :1396, :1501`). **That is the correct assumption and not a
defect:** a transaction goes to one address, and `lib/arc.ts:392-398` separates
this export from the read list for exactly that reason. Point the app at Portal #5
and every one of those sites follows, with no edit.

The fallback-terms guard at `:822` is already doing its designed job and has
already fired: `RECORDED_PORTAL` at `:53` is `0x7a17ab01…`, the launch Portal is
now `0xa36c443A…`, so the guard is **false today** and the screen falls back to
saying nothing about the fee split rather than quoting a previous Portal's
economics. `:70-76` predicted precisely this. **Nothing to do.**

### 5.4 🔴 The one thing that DOES assume a splitter behaviour

**The creator-wallet probe, `:878-942`.** It is `getCode` followed by
`call({to, data: "0x"})` — it asks whether an address can **receive**. On a
claim-only splitter the creator's quote is never sent, so the requirement on that
address moves from *can accept a transfer* to *can originate a call to
`claim()`*. **A contract with a payable `receive` and no way to make calls passes
this probe and is permanently unpayable**, and `creator` is written once with no
setter and no rescue.

🟢 **The client has already found this and written it down**, at `:2025-2035`, and
deliberately deferred it: *"it is not fixed here, because fixing it is a
behaviour change and this pass is copy."* The **copy** was fixed; the **test**
behind it still asks the old question. **This is the single genuinely open
front-end item for a claim-only Portal #5,** and it is his call whether it blocks
launch day — the exposure is limited to creators launching from a contract
address, which is rare, and the wallet field is `readOnly` and forced to the
connected account at `:761`, so the common path cannot reach it at all.

⚠️ Two nearby readings, neither of them a defect in the code:

* The note at `:2063-2066` reads *"The creator share is paid in USDC to the wallet
  that signs the launch"*. On a claim-only Portal that is credited, not paid. The
  fee card already distinguishes the two (§4); this sentence on `/create` does not.
  One sentence, if he wants it.
* The comment at `:1206-1212` says *"`bondFdvUsdc6`, `taxDuration` and
  `minimumShareBalance` are gone from the launch entirely: the first has no
  bonding on this line"*. **`bondFdvUsdc6` is in the ABI at `:105` and in `params`
  at `:1215`, and the selector containing it is on chain.** The comment was
  written for Portal #3 and not updated when the bonded Portal added the field
  back. **The code is right and the comment is wrong** — the opposite of the
  dangerous direction, but it is the kind of thing that gets believed later.

---

## 6. THE LAUNCH-DAY LIST, RECONCILED

`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §8, items 4-6, against the code as it stands at
`224d608`:

| gate item | verdict | evidence |
|---|---|---|
| **§8.4** front end mines the hook salt, no default, calls the Portal's own predictors | ✅ **DONE** | `app/api/hook-salt/route.ts`; mined live against both Portals, `predictHook` agreed both times (§2.2) |
| **§8.5** front end points at *this* registry, not the hookless line's | ✅ **DONE** | `app/create/page.tsx:1252-1266` derives `tokenImpl() → launchConfig()` from the Portal; live reads confirm the chain (§5.1) |
| **§8.6** front end decodes `DividendWithoutRewardTracker` / `RewardTrackerWithoutDividend` separately | ✅ **DONE** | both selectors are in `portalAbi` and both carry their own sentence at `app/create/page.tsx:151-170` |

**Already done, and should not be asked for again:**

* Salt mining, including the re-point (§2)
* Reading four Portals across three struct shapes, discriminated from the chain (§3.1)
* Both claim legs, the 1e12 scale, the hidden-when-empty rendering (§4)
* The claim-only copy, selected per Portal, with the correct default for an
  unknown Portal (§4)
* The whole two-transaction launch flow, with the `launch` selector confirmed on
  chain (§5)
* The single-Portal launch target — correct as designed, not a gap (§5.3)

**Genuinely still open. Three items, one of them real work:**

1. 🔴 **The creator-wallet probe asks the wrong question for a claim-only
   splitter** (§5.4). Known, written down, deliberately deferred. **His call.**
2. ⚠️ **`PORTAL_DEPLOY_BLOCKS` has no environment override** (§3.4), so an
   env-only re-point withholds the lifetime-payout block until a one-line map
   entry lands. Decide before launch day whether the re-point is a variable or an
   edit; if it is a variable, this is the line that must follow it.
3. ⚠️ **`lib/arc.ts:349-353` cites the wrong splitter address** (§4). The
   conclusion is right and this session strengthened it. A comment fix.

**Worth knowing, not owed:** `LAUNCH_STRUCT_WORDS()`'s *value* is never read
(§3.3) — it only matters if Portal #5 changes the struct, and reading it would
turn a silent misdecode into a refusal for one line. Two stale comments (§5.4).
The chain-wide `/tokens` index, `contracts-ark/tools/arc-tokens.mjs`, is built
from Uniswap **v3** `PoolCreated` and has no Portal list at all — a fifth Portal
needs nothing from it, and hooked-line launches do not appear there **by design**,
because the pad's own board (`lib/board.ts`) is the Portal-driven surface that
serves them.

---

## 7. WHAT THIS DOCUMENT DID NOT ESTABLISH

Stated so nobody reads more into it than it earned.

* **Nothing was rendered.** No browser was opened and no page was screenshotted.
  Every claim about what appears on screen is read from the JSX and from the pure
  functions in `lib/fees.ts` that decide it, both of which have tests; none is a
  claim about pixels.
* **No launch was simulated end to end.** `eth_call` reads and a live salt mine
  were run; `launch` itself was never simulated against a real creator, because
  that needs a funded account and this pass sends nothing.
* **Portal #5 does not exist.** Every statement about it is conditional on which
  of the two shapes §3.3 describes it turns out to be, and §3.3 says which
  branch is which.
* **The claim-only splitter has never been read on chain**, because none is
  deployed. `DEPLOYED_CLAIM_ONLY_PORTALS = []` is confirmed correct by dates
  (§4), not by a read that could distinguish the two builds — and per
  `lib/arc.ts:336-343`, no such read exists.
