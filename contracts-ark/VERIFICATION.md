# VERIFICATION.md

How to check that an Ark contract on chain is the source in this repo, and why
the explorer does not show a green tick.

Everything below was checked live on 2026-08-30 against Arc mainnet, Arc
testnet, Sourcify and arc-scan.org. Every claim that is a live observation says
so. Nothing was submitted anywhere.

---

## The short answer, for someone asking "why is your token not verified"

**Nothing on Arc mainnet can be verified today, by us or by anyone.**

arc-scan.org has no verification API at all. It has a human `/verifyContract`
page, and that page submits to Sourcify. Sourcify's chain list carries 423
chains. Chain **5042002, "Arc Testnet", is on it. Chain 5042, Arc mainnet, is
not.** Sourcify's own verify endpoint says so directly, given a complete and
well-formed request:

```
POST https://sourcify.dev/server/v2/verify/5042/0x...
{"customCode":"unsupported_chain","message":"Chain 5042 not found"}
```

So the missing tick is not something we declined to do. It is blocked upstream,
at Sourcify, and the explorer's own page cannot succeed either. See
[Getting 5042 onto Sourcify](#getting-5042-onto-sourcify) for who unblocks it.

What we publish instead is stronger than a tick, because it does not require
trusting an explorer: the exact compiler input we built from, and a tool that
anybody can run to compare our build against the bytes on chain.

---

## The second answer, which matters more than the first

**Nothing currently deployed on Arc mainnet was built from this repo's HEAD.**

Three `DeployArk` broadcasts landed on chain 5042. All nine implementation
contracts they created differ from what `forge build` produces today:

| Contract | Address | On chain | HEAD | Verdict |
|---|---|---|---|---|
| ArkTaxToken | `0xb5ed68cb2c99baabbe453a4435f9d69ab653bbaa` | 11029 B | 11085 B | mismatch |
| ArkTaxToken | `0x1f80bf773a0919d01f134f8158eb0b2bda28bd3f` | 10907 B | 11085 B | mismatch |
| ArkTaxToken | `0x71bfa08bcc75206aff51f7069f60dec4bc14f7bc` | 10907 B | 11085 B | mismatch |
| ArkTaxProcessor | `0x783ad59985a8f751230d5c073fe3fc4baa1191f5` | 7143 B | 7579 B | mismatch |
| ArkTaxProcessor | `0x8ee468f7850e06a3cce01d4aa71237667ad2899c` | 7143 B | 7579 B | mismatch |
| ArkTaxProcessor | `0xb648a796bf81510a18c133680fb1a6318f55eee3` | 7143 B | 7579 B | mismatch |
| ArkDividendTracker | `0xd65e17558779c389d53910f10967d484b8c929ea` | 4663 B | 5890 B | mismatch |
| ArkDividendTracker | `0x3cf741fc7e7811c1fd97f56cff1b791cd8681b29` | 4663 B | 5890 B | mismatch |
| ArkDividendTracker | `0xa831cf03653fb1bd2ee53b395768bec172216d73` | 4663 B | 5890 B | mismatch |

Reading across the three launches:

- Everything was **rebuilt between launch 1 and launch 2**, but only
  ArkTaxToken's executable code actually changed. Strip the metadata trailer and
  the processor is the same 7090 bytes of code in all three launches, and the
  tracker the same 4610, with launch 1 carrying one trailer and launches 2 and 3
  sharing another. So each of those has three deployments, two distinct on-chain
  bodies, and **one** executable. Launch 1 against launch 2 is itself a `match`
  pair in the vocabulary below: same code, different metadata.
- ArkTaxToken has **three distinct on-chain bodies**, but only **two distinct
  executables**. Launch 2 and launch 3 have identical executable code and
  different metadata trailers: the source changed somewhere solc records and
  the compiler does not emit, such as a comment or a NatSpec line. That is
  exactly the relationship the tool calls `match`. The tool itself
  compares a chain address against a local build rather than two deployments
  against each other, so this particular pair was established by running its
  normalisation over both sets of deployed bytes directly.
- HEAD's tracker is 1227 bytes larger than every deployed one. The gap is not
  cosmetic.

**The commit each of those was built from is recorded nowhere.** The broadcast
files under `broadcast/DeployArk.s.sol/5042/` carry addresses and timestamps and
no commit hash, and `broadcast/` is gitignored, so they are not history either.
Until somebody names the commit, the deployed implementations cannot be verified
against this repository at all. That is a finding, not a limitation of the tool.

Rebuilding an older tree is otherwise straightforward: `lib/` is gitignored but
`make setup` restores it, and OpenZeppelin is pinned there at v5.6.1, which is
the only dependency `src/` imports. Given the commit, build it and point the
tool at that build with `--out`.

The three clones those launches minted are a different story and do check out.
All three are byte-exact EIP-1167 minimal proxies over their implementations,
which the tool confirms as arithmetic rather than as a heuristic:
`0xb5505adb...`, `0x15e1c3cf...` and `0xbc217d07...` point at the three
ArkTaxToken implementations above, in order. It is only the implementation
behind them that does not match HEAD.

---

## The evidence

Each of these is one request, reproducible by anyone.

**1. Sourcify does not carry chain 5042.**

```
$ curl -s https://sourcify.dev/server/chains | \
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
      const j=JSON.parse(s);
      console.log(j.length, j.filter(c=>String(c.chainId).startsWith("5042"))
        .map(c=>c.chainId+" "+c.name).join(", "));})'
423 5042002 Arc Testnet
```

**2. Sourcify's verify endpoint refuses 5042 by name.** The body must be
complete first: Sourcify validates fields before the chain, so a 400 about a
missing field proves nothing about chain support. With all three required
fields present:

```
$ curl -s -X POST https://sourcify.dev/server/v2/verify/5042/0x0000000000000000000000000000000000000001 \
    -H 'content-type: application/json' \
    -d '{"stdJsonInput":{},"compilerVersion":"0.8.24+commit.e11b9ed9","contractIdentifier":"src/X.sol:X"}'
{"customCode":"unsupported_chain","message":"Chain 5042 not found","errorId":"..."}
```

The identical request against 5042002 gets past the chain check and falls over
on the deliberately empty input instead, which is the contrast that matters:

```
{"customCode":"invalid_parameter","message":"Standard JSON input must contain a language field.","errorId":"..."}
```

Nothing is verified by either request. An empty `stdJsonInput` cannot match any
contract, and the address is `0x...01`.

**3. arc-scan.org has no verification API.** Both the Etherscan-compatible
shape and the Blockscout v2 shape return the site's Next.js 404 page, which is
HTML, not JSON:

```
$ curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
    'https://arc-scan.org/api?module=contract&action=getsourcecode&address=0xb5ed68cb2c99baabbe453a4435f9d69ab653bbaa'
404 text/html; charset=utf-8
$ curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
    'https://arc-scan.org/api/v2/smart-contracts/0xb5ed68cb2c99baabbe453a4435f9d69ab653bbaa'
404 text/html; charset=utf-8
```

There is nothing to wrap, so `tools/verify.mjs` does not pretend otherwise.

---

## What we publish instead

### `tools/verify.mjs`

```
node tools/verify.mjs <address> [--contract NAME] [--chain 5042] [--rpc URL] [--out DIR]
node tools/verify.mjs --emit ArkTaxToken --dir ./verification [--address 0x..]
node tools/verify.mjs --sourcify [--chain 5042]
```

It does three things. It compares the runtime bytecode at an address against
this repo's build. It emits the exact standard-json-input solc was given, so a
third party can rebuild independently. And it asks Sourcify, in one request,
whether the chain has become verifiable yet, so the day 5042 is listed the tool
works with no code change. It never submits anything without `--submit`.

Exit status is `0` matched, `1` mismatched, `2` could not tell. Those last two
are different answers: an unreachable node is not a mismatch and is never
reported as one. Nor is an unreachable Sourcify: the verdict is settled by the
bytes, before the tool asks anybody anything.

**Which node it reads.** With no flags it tries the built-in list in turn and
prints the one that answered, because the endpoint this repo defaults to
elsewhere is the one that fails `eth_getCode` on an 11 KB contract. `ARC_RPC_URL`,
if set, is tried first and then that list. `--rpc` is used **alone**, with no
fallback, because someone naming a node on the command line is asking about that
node. Endpoints are printed with path and query redacted: a provider URL's path
is often an API key, and a verification run is exactly the output someone pastes
into an issue.

**Three verdicts.** Two of them are Sourcify's own status values, so the words
mean here what they mean on an explorer. Checked against Sourcify APIv2's
OpenAPI 2.1.0 document, where the status enum is exactly
`["match", "exact_match", null]`:

| Verdict | Meaning |
|---|---|
| `exact_match` | Sourcify's. The executable code and the metadata trailer are both ours. The only bytes that can differ are immutable slots, holding what the constructor wrote, and those are printed. |
| `match` | Sourcify's. Identical executable code; metadata trailers differ. The contract behaves as this source says, but was not built from this exact tree. |
| `mismatch` | **Ours, not theirs.** Sourcify expresses "no match" as `null`; a command line printing `VERDICT: NULL` reads as a bug, so this tool says `mismatch`. |

Raw byte equality is deliberately *not* the test for exactness. A contract with
immutables can never be raw-equal to its artifact, because solc leaves zeros in
the slots the constructor fills. Treating that as less than exact would report
every correctly deployed `ArkPortal` as second class. It is the metadata trailer
alone that separates `exact_match` from `match`.

**What is compared and what is not.** Two things legitimately differ between a
solc artifact and deployed code, and both are normalised and both are reported
with byte counts on every run:

- **The CBOR metadata trailer**, stripped from both sides. Only after checking
  the `solc` marker really sits where the trailer claims to end. Reading the
  last two bytes as a length and chopping blind would silently remove real
  instructions from a contract compiled without `appendCBOR` and could turn a
  mismatch green.
- **Immutables**, masked on both sides using the artifact's own
  `immutableReferences`, with the on-chain values printed rather than hidden.
  Caveat, stated in the tool's output too: `ArkPortal` is the only contract in
  `src/` with immutables and it has never been deployed, so that path has run
  only against a synthetic case. It is also unable to name the immutables,
  because that needs the AST, which this build does not emit.

Not compared at all: creation bytecode and constructor arguments. Runtime code
only.

**Clones get two verdicts.** Every Ark token a holder actually owns is an
EIP-1167 minimal proxy, not the implementation. The tool reports stage 1 (the
45-byte proxy is or is not the canonical clone of implementation X) and stage 2
(implementation X does or does not match the source) separately, and the
overall verdict is the weaker of the two. A green proxy line above a red
implementation line is not a verified token, and the tool will not print it as
one.

### The compiler-input bundle

```
node tools/verify.mjs --emit ArkTaxToken --dir ./verification --address 0x...
```

writes three files:

- `standard-json-input.json`, the exact input solc was given, sources inlined
- `sourcify-request.json`, that input wrapped in Sourcify's v2 verify body,
  ready to POST on any chain Sourcify lists
- `README.txt`, the settings and the commands, so the bundle stands alone

The input comes from `forge verify-contract --show-standard-json-input`, not
from reassembling the artifact metadata. Metadata carries source *hashes*, not
source *content*; rebuilding the input by reading files off disk would publish
whatever the working tree happens to hold at the time, which is exactly the
thing verification is supposed to rule out.

---

## Reproduction recipe

Anyone can run this. It does not need our cooperation, and it does not need an
explorer.

**Compiler settings**, read from the build rather than asserted here. The tool
prints them on every run; these are the current values:

| | |
|---|---|
| solc | `0.8.24+commit.e11b9ed9` |
| optimizer | enabled, 200 runs |
| evm version | `cancun` |
| via-IR | no |
| metadata bytecodeHash | `ipfs`, CBOR appended |
| libraries | none, nothing to link |

Remappings:

```
@openzeppelin/contracts/=lib/openzeppelin-contracts/contracts/
erc4626-tests/=lib/openzeppelin-contracts/lib/erc4626-tests/
forge-std/=lib/forge-std/src/
halmos-cheatcodes/=lib/openzeppelin-contracts/lib/halmos-cheatcodes/src/
openzeppelin-contracts/=lib/openzeppelin-contracts/
```

`evm_version = "cancun"` is load-bearing and not a default. It is set in
`foundry.toml`, whose comment records that it was checked against the node
rather than assumed: an `eth_call` with a state override running TSTORE, TLOAD
and MCOPY on Arc mainnet returned the expected value for all three. Building at
`shanghai` produces different bytecode and will not match.

**Rebuild and compare:**

```
git clone <this repo> && cd contracts-ark
git checkout <the commit the address was deployed from>
make setup          # restores lib/ at the pinned versions; lib/ is gitignored
forge build
node tools/verify.mjs <address> --contract ArkTaxToken
```

Route this through `forge`, not through a bare `solc`. Foundry manages the
compiler binary; `solc` is not necessarily on `PATH` (it is not on the machine
this document was written on), and a system solc at a different patch level
produces different bytecode.

To check the published bundle rather than the repo, feed
`standard-json-input.json` to solc `0.8.24+commit.e11b9ed9` directly and compare
`evm.deployedBytecode.object` for the contract named in
`settings.compilationTarget`.

**Metadata, straight from the chain.** The tool decodes each contract's CBOR
trailer into an IPFS CID, which is the metadata JSON solc produced for the code
that is actually deployed. It can be fetched from IPFS without asking us for
anything. For the three mainnet `ArkTaxToken` implementations, in deploy order
(every trailer above is 51 bytes plus its 2-byte length word):

```
QmRUUBH8hCJWi6zLSB94FQTSezYxP41g293HRd9q8yR2pX
QmeW5tfk9Ss5moaJ7hJCYAj2RUM1bwp1RFe4sZ5vNns3oU
QmaRTd4LnSSFvfxX7iCRyg3iduGfewsVzxDLFNfufKj8sS
```

Whether those objects were ever pinned is a separate question and not one we
control. A CID that resolves is proof; a CID that does not resolve is not
evidence of anything.

---

## Testnet is verifiable today

Chain 5042002 is on Sourcify and works end to end right now. A testnet deploy of
the same bytecode can carry a real green tick while mainnet cannot:

```
node tools/verify.mjs --sourcify --chain 5042002
node tools/verify.mjs <testnet address> --contract ArkTaxToken --chain 5042002
node tools/verify.mjs <testnet address> --contract ArkTaxToken --chain 5042002 --submit
```

The default testnet RPC is `https://rpc.testnet.arc.network`, taken from the
ethereum-lists/chains entry for 5042002 and checked once: `eth_chainId` returns
`0x4cef52`, which is 5042002. Override with `--rpc` if it moves.

Worth being clear about what this does and does not buy. A verified testnet
twin lets people read the source next to a compiler-checked bytecode hash. It
does **not** verify the mainnet address, and it must never be presented as
though it does.

---

## Getting 5042 onto Sourcify

Yes, this is pursuable, and the blocker is concrete.

Chain 5042 **is** already registered in ethereum-lists/chains, the canonical
chain registry Sourcify draws from. Checked on 2026-08-30 against
`https://chainid.network/chains.json`:

| chainId | name | rpc | explorers |
|---|---|---|---|
| 5042 | Arc | `[]` | `[]` |
| 5042002 | Arc Network Testnet | `https://rpc.testnet.arc.network` | `https://testnet.arcscan.app` |

That is the whole difference. The testnet entry carries a public RPC and an
explorer; **the mainnet entry carries neither.** Sourcify fetches deployed
bytecode itself in order to verify, so a chain with no public RPC in the
registry is a chain it cannot support, which is consistent with 5042002 being
listed and 5042 not.

So the sequence is:

1. **Add a public RPC and an explorer to the ethereum-lists/chains entry for
   5042.** A PR to that repository. This is the load-bearing step and the one
   that is currently missing. It wants an endpoint that is intended to be
   public and stable; `https://rpc.arc-scan.org` and
   `https://arc-mainnet-rpc.baracat.meme` both answer today, but publishing
   somebody else's endpoint into the canonical registry is the chain operator's
   call, not ours.
2. **Then open a Sourcify chain-support PR** for 5042. Confirm the current
   process against Sourcify's contributing docs before opening it; the shape of
   the requirement was inferred here from the two registry entries and from the
   endpoint's own error, not read out of their documentation on this pass.
3. Once 5042 appears in `GET /chains` with `supported: true`,
   `node tools/verify.mjs <address> --contract NAME --submit` works with no code
   change. The tool already gates on that flag and refuses to submit a build
   that does not match the chain.

Step 1 is best raised with whoever operates Arc mainnet. Nothing in steps 2 or 3
needs their permission, but step 1 effectively does, because the registry entry
should carry an endpoint its operator intends to serve.

---

## What a match proves, and what it does not

A verified match proves exactly one thing: the code executing at that address is
the source in this repository, compiled with the settings above.

It says nothing about whether that source is safe. It says nothing about who
holds the keys, whether the LP is locked, whether the deployer is tax-exempt, or
whether the token is a good idea. `AUDIT-MAINNET.md` is where those questions
live, and it answers several of them unfavourably. Read it before treating a
green tick, here or on any explorer, as reassurance.
