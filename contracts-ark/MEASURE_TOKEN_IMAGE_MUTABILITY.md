# Can an Argus token's image be changed?

Measured 2026-09-10 against Arc mainnet (chain 5042) via `https://rpc.arc-scan.org`.
Read-only: every chain claim below is a `cast call`, `cast code`, or `cast logs`.
No transaction was sent and no source file was edited.

## The answer in four lines

| Question | Answer |
| --- | --- |
| Can $ARGUS's image be changed? | **No.** No code path exists. Not by the owner, not by the Portal, not by us. |
| Can a token launched today have its image changed? | **No.** The current token implementation has four state-changing functions and none is a setter. |
| Who holds a key that could change it? | **Nobody.** There is no such key on any of the five live token implementations. |
| Can the image stop *displaying*? | **Yes.** Whoever holds the Pinata account can let the pin lapse, and the site then draws a monogram. That is availability, not substitution. |

The three categories the question needs kept apart:

- **Cannot change**: the URI string in the token's storage, and the bytes at that CID. Both.
- **Can change but nobody holds the key**: nothing falls here. There is no dormant setter.
- **Can change by someone today**: nothing about the image. The *description* is in this
  category and is a separate string (`app/api/description/route.ts:14`, quoted below).

---

## 1. $ARGUS: `_logoURI` is provably write-once

### The token is an EIP-1167 clone with no admin

```
$ cast code 0xece5ca8bf9220718e5727754026757512212cb3c --rpc-url https://rpc.arc-scan.org
0x363d3d373d3d3d363d73122c82cfca7a3a2227285cc21f4522e8f551db3a5af43d82803e903d91602b57fd5bf3
```

That is the canonical 45-byte minimal proxy, byte for byte:
`363d3d373d3d3d363d73` + `<impl>` + `5af43d82803e903d91602b57fd5bf3`.
There is no admin slot, no beacon, no implementation slot, and no upgrade
function, because there is nowhere in 45 bytes to put one. The implementation
address `0x122c82cf...` is *in the runtime code*, and runtime code cannot be
rewritten. The proxy delegatecalls to that one address for the life of the chain.

### The one write to `_logoURI` is inside a guarded `initialize`

`src/ArgusTaxToken.sol` declares the field once, writes it once, reads it once:

- `src/ArgusTaxToken.sol:117` `string private _logoURI;`
- `src/ArgusTaxToken.sol:221` `_logoURI = p.logoURI;`
- `src/ArgusTaxToken.sol:342` `return _logoURI;`

Line 221 sits inside `initialize`, whose first two statements are the guard:

```solidity
// src/ArgusTaxToken.sol:195-197
function initialize(InitParams calldata p) external {
    if (_initialized) revert ArgusErrors.AlreadyInitialized();
    _initialized = true;
```

`_initialized` is set before any other work, so a second call reverts. Nothing
anywhere clears it: `grep -n "_initialized" src/ArgusTaxToken.sol` returns
exactly lines 148 (declaration), 185, 196, 197.

The implementation itself is locked in its constructor, so nobody can claim it:

```solidity
// src/ArgusTaxToken.sol:184-186
constructor() ERC20("", "") {
    _initialized = true;
}
```

### Verified on chain, not inferred

A full re-initialize was simulated as a staticcall from the owner's address:

```
$ cast call 0xece5ca8bf9220718e5727754026757512212cb3c \
  'initialize((string,string,string,uint256,address,address,address,address,address,address[],(uint16,uint16,uint16,uint16,uint16,address,uint32,uint96)))' \
  '("HACK","HACK","ipfs://EVIL",1000000000000000000000000,0x7d61...,0x7d61...,0x0F1C...,0x7d61...,0x0000...,[],(100,100,10000,0,0,0x7d61...,0,0))' \
  --from 0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4 --rpc-url https://rpc.arc-scan.org

Error: execution reverted, data: "0x0dc149f0"

$ cast sig "AlreadyInitialized()"
0x0dc149f0
```

The revert selector is `AlreadyInitialized()`. `initialize` is spent.

### The owner gate exists, is spelled inline, and does not reach the logo

The team lead's grep for `onlyOwner` found nothing because there is no modifier.
The gate is written out at each call site, twice and only twice in the file:

```solidity
// src/ArgusTaxToken.sol:798-799
function reduceTaxes(uint16 newBuyBps, uint16 newSellBps) external {
    if (msg.sender != owner) revert ArgusErrors.OnlyOwner();

// src/ArgusTaxToken.sol:810-811
function renounce() external {
    if (msg.sender != owner) revert ArgusErrors.OnlyOwner();
```

The source says so itself at `src/ArgusTaxToken.sol:790`:
`// - owner functions (there are exactly two) --`.

`setMainPool` and `graduate` are gated on the *Portal*, not the owner
(`src/ArgusTaxToken.sol:264`, `:289`: `if (msg.sender != portal) revert ArgusErrors.OnlyPortal();`),
and neither touches `_logoURI`.

`owner()` on chain is a live address, so this is not "renounced, therefore safe":

```
$ cast call 0xece5ca8bf9220718e5727754026757512212cb3c "owner()(address)" --rpc-url ...
0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4
```

That address can lower the tax and can renounce. It cannot touch the image.

---

## 2. No other write path

**No assembly, no delegatecall, no raw `sstore`, no selfdestruct.**
`grep -n "assembly\|delegatecall\|sstore\|selfdestruct" src/ArgusTaxToken.sol`
returns nothing, and the same grep across `src/` finds `selfdestruct` only inside
comments in the three Portal files, never in either token contract. The only
low-level entry point is `receive() external payable {}` at
`src/ArgusTaxToken.sol:839`, which has an empty body and no `fallback`.

Selfdestruct matters here specifically because a SELFDESTRUCT reachable in the
*implementation* would execute in the clone's context under delegatecall. It is
absent, and it would be inert regardless: `freeze-portal5.json:37` pins
`evm_version: cancun`, so under EIP-6780 code is only removed in the transaction
that created the contract, and CREATE2 to an occupied address reverts, so the
clone's address cannot be reclaimed and redeployed with different code. The
claim "no code path exists" therefore covers the code itself, not only the
function set.

**No proxy to upgrade.** See the 45-byte runtime above.

**The implementation pointer cannot be swapped, twice over.** First because it is
baked into the clone's runtime code. Second because the Portal that would have to
hold it declares it `immutable`:

```solidity
// src/ArgusPortal.sol:185
address public immutable tokenImpl;
```

Confirmed against the chain, and it is the same address the clone points at:

```
$ cast call 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A "tokenImpl()(address)" --rpc-url ...
0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A
```

**Which Portal launched $ARGUS, and does it have an admin.** Portal #1,
`0x0F1C7Cb26D6cD36BD4189E41947658b39437587A`, which `ark-web/lib/arc.ts:262-263`
names directly: *"The first, launched ARGUS at 0xeCe5cA8b... The Portal is
immutable with no owner."* Confirmed:

```
$ cast call 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A "owner()(address)" --rpc-url ...
Error: execution reverted
$ cast call 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A "admin()(address)" --rpc-url ...
Error: execution reverted
```

Neither function exists. The Portal has no privileged role at all.

**Storage collision.** `_logoURI` holds a 53-byte string, so it is a long string:
its slot holds the encoded length and the bytes live at `keccak256(slot)`. No
function writes there, and reaching it from a mapping would require producing a
keccak256 preimage. This is not a practical path, and there is no assembly in the
contract that could bypass the layout.

### The strongest single check: the deployed dispatch table

Every source claim above rests on `0x122c82cf...` actually being compiled
`ArgusTaxToken.sol`. That gap is closed by comparing the deployed selector table
against the selectors computed from the source's 33 public and external functions:

```
$ cast selectors $(cast code 0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A --rpc-url ...) \
    | awk '{print $1}' | sort > onchain.txt
$ <33 signatures from ArgusTaxToken.sol> | xargs -n1 cast sig | sort > fromsrc.txt
$ diff onchain.txt fromsrc.txt
EXACT MATCH   (33 selectors on chain, 33 from source, zero difference)
```

This is stronger than grepping for `setLogo`. It shows the deployed contract has
**no function the source lacks**. `logo()` is `0xfb7f21eb` and is `view`. The
eleven state-changing entry points on the deployed code are exactly:
`approve`, `transfer`, `transferFrom`, `setMainPool`, `graduate`, `swapBack()`,
`swapBack(uint256,uint256)`, `uniswapV3SwapCallback`, `reduceTaxes`, `renounce`,
and the spent `initialize`. There is no twelfth.

### The launch event and the getter agree, by construction

`ArgusPortal` reads `TokenMeta.imageURI` once and feeds both paths from it:

- `src/ArgusPortal.sol:413` `b.logoURI = meta.imageURI;`
- `src/ArgusPortal.sol:461,467` `emit TokenCreated(..., meta.imageURI, ...)`
- `src/ArgusPortal.sol:543` `logoURI: b.logoURI` into `InitParams`

Same struct field, both destinations, one transaction. Verified against the actual
launch log, block 18,819,901, tx
`0x0a1bf7818c3003f4d8975b764626fb8e732857e3679c86a186d5e85f2464581c`:

```
$ cast abi-decode --input "f(string,string,address,string,string,string,string)" <log data>
"Argus"
"ARGUS"
0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
"ipfs://QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww"
"" "" ""
```

Byte-identical to what `logo()` returns today. The record written at launch and
the value served now are the same string.

---

## 3. The other token lines, including a launch today

Five Portals are live. Every one was probed for an admin and for its `tokenImpl`,
and every `tokenImpl` had its dispatch table dumped.

| # | Portal | `tokenCount` | `tokenImpl` | admin/owner | Selectors | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 5 | `0x07a688a0` | 0 | `0xf55478e0` | **`admin()` = `0xf5A088fd`** | 20 | `ArgusV4LaunchToken.sol` |
| 4 | `0xa36c443A` | 22 | `0x0d8b98C3` | both revert | 20 | `ArgusV4LaunchToken.sol` |
| 3 | `0x7A17Ab01` | 1 | `0xF1d91a27` | both revert | 20 | `ArgusV4LaunchToken.sol` |
| 2 | `0xBed9880A` | 1 | `0x59466aC3` | both revert | 33 | `ArgusTaxToken.sol` |
| 1 | `0x0F1C7Cb2` | 1 | `0x122c82cf` | both revert | 33 | `ArgusTaxToken.sol` (this is $ARGUS) |

Portal #5 is where a launch goes today (`ark-web/lib/arc.ts:164-165`:
*"PORTAL #5, THE SETTABLE-POINTER PORTAL. Deployed 2026-09-10 at block 20,081,606
... EVERY NEW LAUNCH GOES HERE."*).

### Portal #5 has the first privileged role this line has ever had, and it cannot reach the image

```
$ cast call 0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E "admin()(address)" --rpc-url ...
0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
```

That admin is real. It is also explicitly not able to move `tokenImpl`. The
settable set is an enum with three members and no fourth:

```solidity
// src/ArgusV4HookedPortal.sol:456-469
/// @dev THREE, NOT FOUR. `tokenImpl` is deliberately absent and stays
///      immutable ...
///      AN ENUM RATHER THAN A `uint8`, so a fourth value cannot be named at
///      all: the ABI decoder refuses anything above 2 with `Panic(0x21)`
///      before a line of this contract runs.
enum Pointer {
    LOCKER_IMPL,
    SPLITTER_IMPL,
    HOOK_STORE
}
```

```solidity
// src/ArgusV4HookedPortal.sol:494
address public immutable tokenImpl;
```

So even the one Portal with an admin cannot change what token contract a future
launch is built from. And `ark-web/lib/arc.ts:176-178` states the further limit,
which is independently true of every clone: *"IT CANNOT REACH A TOKEN THAT HAS
ALREADY LAUNCHED ... All three pointers are read once, inside `launch()`."*

### The v4 token has no privileged function at all

`grep -n "msg.sender" src/ArgusV4LaunchToken.sol` returns exactly one hit, and it
is inside a comment (line 149). There is not one `msg.sender` check in the
contract. `grep -n "assembly\|delegatecall\|sstore\|fallback"` returns nothing.

`owner` on this line is a label, and the source says so:

```solidity
// src/ArgusV4LaunchToken.sol:165-172
/// @dev 🔴 A LABEL, NOT A ROLE. Nothing in this contract is gated on it:
///      there is no `onlyOwner`, no `reduceTaxes` (there are no taxes), no
///      `renounce` (there is nothing to renounce) and no mint.
```

The logo is written once, in the same guarded shape:

- `src/ArgusV4LaunchToken.sol:161` `string private _logoURI;`
- `src/ArgusV4LaunchToken.sol:267` `_logoURI = logoURI_;`
- `src/ArgusV4LaunchToken.sol:360-361` `function logo() ... return _logoURI;`

```solidity
// src/ArgusV4LaunchToken.sol:258-259, inside initialize() which opens at :248
if (_initialized) revert ArgusErrors.AlreadyInitialized();
_initialized = true;
```

The implementation is locked in its constructor the same way, at
`src/ArgusV4LaunchToken.sol:225`. `grep -n "_initialized"` on that file returns
exactly four lines: 185, 225, 258, 259. Nothing clears it.

Confirmed against the deployed artifact for Portal #5's `tokenImpl`, selector
sets compared the same way as above:

```
$ diff <chain selectors of 0xf55478e0> <selectors from ArgusV4LaunchToken.sol>
EXACT MATCH   (20 and 20)
```

The complete list of state-changing functions on the token a launch gets today:

```
0x095ea7b3  approve(address,uint256)
0x23b872dd  transferFrom(address,address,uint256)
0xa9059cbb  transfer(address,uint256)
0xc4ee371e  initialize(string,string,string,uint256,address,address,address,address[])
```

Three ERC-20 methods and a one-shot initializer that is spent in the launch
transaction. Every other selector, `logo()` included, is `view` or `pure`.

Portal #2's implementation `0x59466aC3` also diffs to an exact match against
`ArgusTaxToken.sol` (33 and 33), so the middle of the range is the same answer
as $ARGUS: the two owner functions are `reduceTaxes` and `renounce`, and neither
touches the logo.

### The scope of this guarantee, stated plainly

This is a property of the five token implementations that exist, not an invariant
the Portals enforce. Nothing structural stops a Portal #6 from cloning a token
contract that ships a logo setter, and switching which Portal receives new
launches is a hand edit to a constants file: `ark-web/lib/arc.ts:160-162` says
*"NEWEST FIRST, and the order is not cosmetic: index 0 is what
ARGUS_LAUNCH_PORTAL takes, so moving an address up this list moves where every
new launch goes."*

So "a token launched today is immutable" is a statement about the code that
shipped, and it is true. It is not a promise binding on code that has not been
written. Whoever deploys the next Portal chooses its `tokenImpl`, and that choice
is the point at which this property would be kept or lost.

---

## 4. What the frontend displays

**It reads `logo()` from chain, every time, and there is no override.**

Two call sites, both staticcalls into the token, both resolved through one shared
function so they cannot disagree:

- `ark-web/lib/board.ts:151` `const logoAbi = parseAbi(["function logo() view returns (string)"]);`
- `ark-web/lib/board.ts:621` `{address, abi: logoAbi, functionName: "logo" as const}`
- `ark-web/lib/board.ts:720` `logo: resolveLogo(logoUri)`
- `ark-web/app/token/[address]/chain.ts:52,472,541` the same read for the token page, resolved by the same `resolveLogo` imported from `lib/board`

`resolveLogo` does one thing, and it is a string rewrite with no lookup:

```typescript
// ark-web/lib/board.ts:130-138
export function resolveLogo(uri: string | null | undefined): string | null {
  const raw = (uri ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("ipfs://")) {
    const cid = raw.slice("ipfs://".length).replace(/^ipfs\//, "");
    return cid ? IPFS_GATEWAY + cid : null;
  }
  return raw.startsWith("https://") ? raw : null;
}
```

**No image proxy.** `app/api/` contains exactly:
`auth`, `candles`, `description`, `holders`, `hook-salt`, `live-prices`,
`profile`, `rpc`, `trades`, `upload`. There is no image route, so nothing is
positioned to rewrite an image on the way to a viewer. `upload` writes a *new*
image to Pinata before a launch and never touches a launched token.

**No database column holds a token image.** The only `avatar_url` in the codebase
is on the user profile table (`ark-web/lib/profile/schema.sql:34`), consumed at
`ark-web/app/u/[handle]/page.tsx:193` for a person's face. Every token image on
the site traces back to a chain read: `KingOfTheHill.tsx:234` takes
`token.imageUrl`, which is `best.logo` from `ark-web/lib/board.ts:964`.

**The one thing the site does hold that the chain does not.** The description,
and the codebase flags it in exactly these terms:

```
// ark-web/app/api/description/route.ts:14-16
/// 🔴 IT IS OFF CHAIN AND WE CAN EDIT IT. Whoever holds the Pinata key can
/// change a description after launch, which is exactly what `imageURI` cannot
/// do. Callers must not present it the way they present the image.
```

**The one operator in the display path.** The site is chain-truthful down to the
transport, and no further. `logo()` is read through the endpoint list in
`ark-web/lib/rpcEndpoints.ts:27-30` (`ARC_RPC_URL`, then
`https://arc-mainnet-rpc.baracat.meme`, then `https://rpc.arc-scan.org`) and
proxied same-origin by `ark-web/app/api/rpc/route.ts`, whose own header explains
why: *"Same-origin JSON-RPC proxy, so the browser can read Arc without ever
seeing the keyed endpoint."* Whoever controls that endpoint controls what the
site believes the chain said. No code in the site rewrites an image, so the trust
assumption sits in the transport rather than in the renderer. This is the same
category as the Pinata finding below: a nameable operator in the path, not a
mutation on chain.

So both claims hold, and they are separate claims: the chain is immutable here,
**and** the site shows what the chain says, subject to that one transport
assumption.

---

## 5. IPFS: the bytes cannot change, the availability can

The URI is `ipfs://QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww`. A CIDv0 is
the multihash of the content, so different bytes are a different CID. Nobody can
serve different art under that name.

The gateway is hardcoded in one place, `ark-web/lib/board.ts:128`:

```typescript
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";
```

so the path the site actually loads is
`https://gateway.pinata.cloud/ipfs/QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww`.

Live today, from Pinata and from an unrelated public gateway:

```
$ curl -sI https://gateway.pinata.cloud/ipfs/QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww
HTTP/1.1 200 OK
Content-Type: image/png
Content-Length: 1138544
ETag: "QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww"

$ curl -sI https://ipfs.io/ipfs/QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww
HTTP/1.1 200 OK
Content-Type: image/png
Content-Length: 1138544
```

We pin it: `ark-web/app/api/upload/route.ts:1` (*"Pins a launch image to IPFS via
Pinata"*) and `:275`, which posts to `https://api.pinata.cloud/pinning/pinFileToIPFS`
with a server-only `PINATA_JWT`.

**If the pin lapses**, the image does not become a different image. It stops
resolving, `usableSrc` returns nothing renderable, and `TokenAvatar` draws the
monogram disc instead (`ark-web/components/TokenAvatar.tsx:75`, feeding the
`TINTS` fallback in `ark-web/lib/logo.ts`; the enlarge affordance is gated the
same way at `ark-web/components/TokenLogoZoom.tsx:76` via
`hasRenderableLogo`, `ark-web/lib/logo.ts:147`). The failure is a blank, not a
swap.

**Name the actor**: whoever controls the Pinata account holding `PINATA_JWT`.
They can make the art stop loading on potato.fm's Argus site. They cannot change
what it is, and because `resolveLogo` only rewrites a prefix, anyone holding the
CID can still fetch the original bytes from any other gateway, as the `ipfs.io`
response above shows.

---

## What I could not determine

- **Source-to-bytecode is proven at the level of the dispatch table, not the full
  bytecode.** I did not recompile and compare runtime bytes, which would need the
  exact solc settings and lib pins. The selector diff proves the deployed
  implementation exposes no function the source lacks, which is what the question
  turns on, but it does not prove the *bodies* are identical. If that matters,
  `freeze-portal5.json` records the compiler pin
  (`0.8.24+commit.e11b9ed9`, cancun, optimizer 200, via-ir false) for a
  reproducible build of the current line.
- **I could not obtain a storage diff.** The selector diff proves no *extra*
  function exists on the deployed implementation, but not that an existing
  function body leaves the `_logoURI` slot alone. That is what a storage trace
  would settle, and `arc-scan.org` refuses the `debug_` namespace by policy:
  `debug_traceCall` returns `-32601 refused_by_policy`. What I could get is a
  call trace, which shows `reduceTaxes` from the owner producing exactly one
  event and nothing else:

  ```
  $ cast call --trace 0xece5ca8b... "reduceTaxes(uint16,uint16)" 100 100 \
      --from 0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4 --rpc-url ...
    [9209] ::reduceTaxes(100, 100)
      └─ [6534] ::reduceTaxes(100, 100) [delegatecall]
         ├─ emit TaxesReduced(buyTaxBps: 100, sellTaxBps: 100)
         └─ ← [Stop]
  Gas used: 30553
  ```

  That also confirms the owner key is live rather than stale: the call succeeds.
  The source at `src/ArgusTaxToken.sol:798-806` writes only `cfg.buyTaxBps` and
  `cfg.sellTaxBps`, and a 30,553 gas call is not one that rewrites a 53-byte
  string. Treat this as consistent with the source rather than as proof.

- **I did not verify the Safe at `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`
  is 2-of-3.** `ark-web/lib/arc.ts:173` claims it, and it does not change the
  answer either way, since that admin cannot reach `tokenImpl` at all.
