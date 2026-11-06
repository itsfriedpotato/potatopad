# tools/deploy-config — Portal 9 deploy config measurement (spec v2.18 §0 item 10b, §0.10)

Measures every R-QR-4 price pool on Arc mainnet and derives, with the rules M approved in v2.18 §0.10, the deploy
values the spec leaves to the builder:
each price pool's `twapWindow` and `minLiquidity`, each quote's `minCrankRaw`, and the standard baskets' unit amounts.
It writes `docs/portal9/deploy/portal9-deploy-config.json`, which the deploy scripts (R17) read and
`contracts-portal9/test/deploy/fork/ArgusV6DeployConfig.t.sol` applies on a fork.

**Read-only.** `rpc.py` sends only `eth_call`, `eth_getLogs`, `eth_getBlockByNumber`, `eth_getStorageAt`,
`eth_getCode` (the Safe contracts' code hashes, IA-R3b), `eth_chainId` and `eth_blockNumber`, and refuses any other method before a request is made. No key, no signing.
Python 3 standard library only (`rpc.py` carries a pure-Python keccak-256 for the v4 pool-state slots).

## Run

From the repo root:

```bash
# Values at the pin (23,926,200) plus a re-check at the current head; prints the tables and the admission table
# (run A12: every QUOTE/USDC pool the venues hold), writes nothing but the v4 pool index's cursor
python3 tools/deploy-config/measure.py

# The committed file: pin 23,926,200, head fixed at 24,004,120 (byte-identical on a re-run from the cache)
python3 tools/deploy-config/measure.py --head-block 24004120 --write

# P7: propose from the head (or any block); the fork test then needs its PIN moved to the same block
python3 tools/deploy-config/measure.py --block <head> --no-head --write

# IA-R3d 2: --config <path> makes --write (and --safe-only --write) read and write that file, keeping its addresses
python3 tools/deploy-config/measure.py --config docs/portal9/deploy/portal9-deploy-config.anvil.json --safe-only --write

# IA-F3 (V-A-02): --safe-only also measures each version's SafeProxy runtime code hash (safeChecks.proxyCodeHashes)
python3 tools/deploy-config/measure.py --safe-only --write

# Check the written file on a fork (reads ARC_RPC_URL only, no fallback: v2.23 §0.15 R17d Q5)
cd contracts-portal9 && forge test --match-path test/deploy/fork/ArgusV6DeployConfig.t.sol -vv
```

- **Official endpoints only (Tooling D1 I9a, M 2026-10-08):** `ARC_RPC_URL`, if set, is tried first; then
  `https://rpc.mainnet.arc.io` (1,000-block getLogs, measured 2026-10-10). AF-107 (M, 2026-10-16): dRPC
  (`rpc.drpc.mainnet.arc.io`) is retired; `ARC_RPC_URL` / `ARC_RPC_URL_2` must be on `rpc.mainnet.arc.io` or a host the
  config pins in `rpc.paidNodeHosts`. `rpc.py` refuses any other endpoint (a loopback fork is allowed for the
  rehearsal) before a request; the preflight and `tools/portal9-deploy` refuse any other `--rpc-url`. Messages print
  the host only.
- Every response at a fixed block is cached under `$TMPDIR/portal9-deploy-config-cache`; a re-run at the same blocks
  makes one request (`eth_chainId`). Log chunks are aligned to 10,000-block boundaries (`LOG_CHUNK`, run A12; 1,000
  before it), so a head run reuses the pin's.
- 429s and rate-limit errors back off exponentially (1 s doubling to 60 s) and retry the **same** endpoint (I9a); only
  a 5xx / network error moves to the next official endpoint. **Measured 2026-10-25 (runs A11, A12):** the official
  host serves 10,000-block `eth_getLogs` ranges and rate-limits bursts (a 429 about every second request at the
  client's 0.15 s interval), so a run proceeds at roughly one request per second.
- **Limits per endpoint (run A21, T3; Andrew's round 7).** The three options set a non-official endpoint's limits (the
  paid node, a loopback fork). The official host keeps its own whatever is asked: at least 1 s between its requests,
  `eth_getLogs` of at most 2,000 blocks and one address, and the backoff, including when a 5xx moves the rest of a
  sweep to it from the paid node (each endpoint has its own clock; a piece that moves is split again by its caps).
- **The official host's limits, built in (run A18 item 8; run A16b needed its own client).** Under load the official
  host refuses bursts (`-32603 internal error`, 429) and wide log queries. `rpc.py` therefore reads a remote endpoint
  **serially by default**: one request a second (`--max-rps 1`), every `eth_getLogs` SENT at most 2,000 blocks
  (`--log-range`) and one address (`--log-addresses`), and every failure that is not an answer (a revert, a client
  error, a "too large" log query) backs off exponentially, 2 s doubling, each wait capped at 600 s, until an hour has
  passed for that request. `measure.py` still ASKS its 10,000-block, multi-address chunks, so a re-run hits the cache
  keys every earlier run wrote (the committed configs reproduce byte for byte); a question not answered before is split
  into compliant queries (aligned to 2,000-block boundaries, so later questions share the pieces), sent one by one and
  merged in chain order, and the merged answer is cached whole. `measure.py`, `remeasure.py` (`freshness`, `extend`)
  and `preflight.py` take the three options; a loopback rehearsal node is unthrottled unless asked. The paid node takes
  more: `--max-rps 20 --log-range 10000 --log-addresses 0` (runbook §3.2 gives both timings).
- A full 7-day run is ~240 `eth_getLogs` calls at the pin (120 chunks for the TWAP pools, 120 for the PoolManager) and
  ~16 more at a head ~75k blocks later (~2,400 and ~150 with 1,000-block chunks). The first run also scans the
  PoolManager's `Initialize` logs from its deployment block 1,948,056 to the head for the v4 pool index (~2,200 chunks
  once; later runs continue from the index's cursor).
- **Factory enumeration (run A12, M 2026-10-25).** For every token quote the run enumerates every QUOTE/USDC pool the
  venues hold at the measuring block: Uniswap v3 `getPool` at every fee tier `feeAmountTickSpacing` enables (100, 500,
  3000, 10000 on Arc), Aero Lite `getPool` at every `tickSpacings()` value, and the hookless Uniswap v4 pools from the
  PoolManager's `Initialize` logs (`docs/portal9/deploy/portal9-v4-pools.json`, with an incremental cursor: a re-run
  scans from the cursor, never from genesis; pools initialised after the measuring block are ignored for that block).
  Every pool is measured and scored like a route pool (the 7-day history, the proposed window and floor, the
  manipulation cost) and printed in a per-quote **admission table** (`admission` in the measurements file): the
  verdict per pool (eligible, or why not: cardinality <= 1 or no initialised observation, a window ceiling under the
  600 s floor, liquidity 0, a 7-day median of 0, balances under R-QR-4's $30,000; a v4 pool is a cross-check only), the
  winner (the eligible TWAP pool with the highest cost at its window), and whether the winner lies outside the
  committed route. **ROUTES stays the committed selection:** the table changes nothing; the run fails only if a
  ROUTES pool is not among the enumerated live pools. `remeasure.py routes --measurements <file>` prints the
  comparison as warnings (never a refusal); the operator brings a better pool to M (runbook §6.5). `--no-enumerate`
  skips it (smoke runs).
- **The cardinality guard (run A12; run A11 found the crash):** a pool with cardinality <= 1, an uninitialised oldest
  observation, or an observation history under the 600 s window floor gets no window proposal (the arithmetic divides
  by the window); it is "not eligible" in the table, and a ROUTES pool in that state is flagged `ROUTE POOL NOT
  ELIGIBLE`.
- **Known venues, deploy and post-deploy (run A18, M's brief 2026-10-27; AF-255).** `arc_constants.py` `KNOWN_VENUES`
  lists every factory the tooling knows, per kind, each pinned as measured on Arc at block 28,173,121 (read-only,
  serial): the factory's runtime code hash; for an Aero CL factory its `poolImplementation`, that implementation's code
  hash and `poolCodeHash` (every pool it creates is an EIP-1167 clone of the implementation, so all share one code hash);
  for Uniswap v3 the CREATE2 `poolInitCodeHash` (`0xe34f…8b54`, the standard one); the fee tiers or tick spacings; the
  reader of the kind. **`stage` DEPLOY** (Uniswap v3 `0xf0db…4918`, Aero Lite `0xb89D…1d03`, the v4 PoolManager) is
  bundle 1's `priceVenues`, exactly `measure.py` `VENUE`, unchanged; **`stage` POST_DEPLOY** is Aero's full-launch CL
  factory `0x7F83235643181E440433400a027618Cd50879751` (Slipstream v1.1.0, the AERO_LITE_TWAP kind, the same reader;
  implementation `0x1642634C8CB1C9f1B84c9a1a08534F8c3F4E89f8`, tick spacings 1, 10, 50, 100, 150, 200, 250), known to
  the tooling and **never sent at deploy**: the Safe approves it after the deploy (runbook §6.7, `venues.py`).
  `measure.py` enumerates **every** known TWAP factory of a kind (`ALL_VENUES`: Uniswap v3, Aero Lite, then `0x7F83` at
  its spacings; a factory with no code at the measuring block, `0x7F83` at the pin, is skipped), marks each candidate
  with its venue (`venueKey`, `factory`) and `approvedAtDeploy`, marks an Aero CL pool whose code is not the pinned clone
  not eligible, and names the winner among deploy venues only; the best eligible pool on a post-deploy venue is
  `postDeployWinner` (the table's `vkey` column marks it `*`; `remeasure.py routes` prints it as a NOTE, never a
  warning). **A post-deploy venue's pool is never a deploy route:** `measure.py` refuses a `ROUTES` entry on one before
  any request, `arc_constants.infra_problems` (the preflight, `tools/portal9-deploy`) refuses `0x7F83` in a config's
  `priceVenues` or route pools by name, `verify_batch.py` refuses it in the configure bundle, and the forge gate's
  `_requireMeasuredPins` refuses it (its `priceVenues()` is byte-identical; the new `postDeployVenues()` is read by no
  deploy script). A price-pools batch (runbook §6.4 / §6.5, after the deploy) accepts a pool on any known venue of its
  kind, deploy or post-deploy, and refuses an unknown factory or a kind mismatch (`price_pools.py check`,
  `verify_batch.py`).
- `--measurements <path>` keeps the raw per-pool numbers (default `$TMPDIR/portal9-deploy-measurements.json`).
- `--history-days` shortens the history (smoke runs only; the proposal uses 7).

## The preflight (runbook §2) and the freshness extension after bundle 1 (runbook §3.2)

`preflight.py` lists every reason the config is not ready for P7 (offline: the file; with `--rpc-url arc --rpc-url-2
arc2`: the chain, the code at the Safe, the Safe's shape, its `nonce()` and its creation transaction). It expects the
Safe's `nonce()` to be **0** (gate check 15: nothing executed since the creation transaction). **Run A14 (2026-10-26,
AF-202):** after bundle 1 the freshness extension (`remeasure.py extend`, then `approve --by M --extension`, AF-110)
is followed by the preflight again, and the Safe's `nonce()` is then 1 or more, so until run A14 that preflight could
never pass. `--safe-nonce N` (default 0) names the expected `nonce()`, with the meaning of `tools/portal9-deploy check
--safe-nonce N`: above 0 it is accepted **only** when the approval beside the config is an extension approval
(`approve --extension` wrote `extension`); the live `nonce()` must then equal N exactly (a Safe transaction executed
since the extension's nonce was read refuses, with its resume: read `nonce()` again and pass the live value). A normal
approval, no approval (a rehearsal config: DEPLOY-15 skips it) or an unreadable one keeps expecting 0 and refuses the
option by name, so nothing else loosens; every other live check is unchanged.

```bash
python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2                 # before bundle 1: nonce() 0
python3 tools/deploy-config/remeasure.py extend --rpc-url arc                           # after bundle 1 (AF-110)
python3 tools/deploy-config/remeasure.py approve --by M --extension
python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2 --safe-nonce <nonce()>   # PASSED again
```

Tests: `test_remeasure.py` `A14PreflightSafeNonce` (the extension passes at N; a normal approval at N > 0, a live
nonce that differs from N and a negative N are refused; nonce-0 behaviour unchanged); mutants
`tools/mutate/py-mutants/deploytools-a14.json`.

## The Safe's creation transaction (IA-F3b)

`safe_creation.py` verifies `addresses.safeCreationTx` off chain (read-only: `eth_getTransactionByHash`,
`eth_getTransactionReceipt`, `eth_getCode`, `eth_chainId`). Why: Safe's `setup` DELEGATECALLs its `(to, data)`, which
can write a module or owner entry that no view lists (`getModulesPaginated`, `getOwners` walk linked lists; mappings are
not enumerable). Such a Safe passes every on-chain check of the gate
(`contracts-portal9/test/deploy/fork/SafeSetupDelegatecallFork.t.sol`). The creation transaction must be exactly the
Safe UI's: `createProxyWithNonce` (or `createChainSpecificProxyWithNonce`) on the version's canonical factory, a listed
singleton of that version, `setup` with `(to, data)` = `(0, empty)` or `(SafeToL2Setup of that version,
setupToL2(that version's SafeL2))`, the handler zero or the version's, payment 0 and paymentToken 0, `ProxyCreation`
naming `addresses.safe`, and from the Safe only `SafeSetup` (+ one `ChangedMasterCopy` to SafeL2 with SafeToL2Setup).
Any other log refuses. The gate's check 15 (`nonce() == 0` at stages A and B) then proves nothing ran since.

```bash
python3 tools/deploy-config/safe_creation.py --samples        # the 13 SAFE_PROXY_SAMPLES creations, decoded: 13 / 13
python3 tools/portal9-deploy safe-creation --rpc-url arc            # the deploy check (ARC_RPC_URL exported); refuses while null
python3 -m unittest discover -s tools/deploy-config -p 'test_*.py'    # offline; fixtures/ (4 real Arc creations, the PoC)
```

- `safeChecks.toL2Setups` / `toL2SetupVersions` / `toL2SetupCodeHashes` come from `measure.py --safe-only`
  (SafeToL2Setup's code hash on Arc = safe-deployments' canonical one, both versions, at the pin and the head).
- One sample (`0x3c84…0cb0c`) carries 32 bytes after the call's arguments, `0x5afe00` + ASCII hex: a Safe{Wallet}
  on-chain identifier, inert. That shape alone (prefix `0x5afe`, ≤ 64 bytes, outer call only) is admitted and printed.
- `fixtures/poc-hidden-module-v141.json` is regenerated by `fixtures/make_poc_fixture.py` (needs `ARC_RPC_URL`); the
  fork test pins its calldata hash.

## Verifying a Safe batch before signing (Tooling D1 DEPLOY-1..4)

`verify_batch.py` rebuilds the one Safe transaction a Transaction Builder batch becomes (one call: CALL; more: one
DELEGATECALL to MultiSendCallOnly v1.4.1, the address `CanaryPortal9.s.sol` compiles in), computes its EIP-712 SafeTx
hash (pinned in `test_verify_batch.py` to a real Arc Safe's `getTransactionHash`), decodes every call against the
forge build's ABIs, and refuses a call to the Safe itself, a non-zero gas field on the proposed transaction, an anchor
mismatch, or (with `--rpc-url`) on-chain owners / threshold that differ from `addresses.safeOwners` /
`addresses.safeThreshold` (null until Potato supplies them: it refuses to run). `anchors` writes the sheet that goes to
the signers out of band; runbook §3.1 has the procedure.

```bash
python3 tools/deploy-config/verify_batch.py anchors --bundle <b.json> --nonce <n> --out <sheet.json>
python3 tools/deploy-config/verify_batch.py verify --bundle <b.json> --nonce <n> --anchors <sheet.json> \
    --safe-tx <proposed.json> --rpc-url arc    # ARC_RPC_URL exported; never a URL on argv (AF-13)
```

## Approving a price venue after deploy (run A18; runbook §6.7)

`venues.py` builds, offline, the Safe batch that approves a **known POST-DEPLOY price venue** (`arc_constants.py`
`KNOWN_VENUES` stage `POST_DEPLOY`: Aero's full-launch CL factory `0x7F83…9751`): ONE Safe transaction, ONE call,
`QuoteRegistry.setPriceVenue(<factory>, bytes32(<kind>), true)` to the predicted QuoteRegistry, `meta.name` `Portal 9
price venue approve <KEY> (runbook 6.7)`; a DEPLOY venue (bundle 1's) or an unknown factory is refused. The reverse,
`--withdraw` (`setPriceVenue(factory, kind, false)`, any known venue), reads every config quote the registry admits and
its live `pricePools` on chain first and refuses while a live route uses the venue (a TWAP pool's venue is its
`factory()`, a current-price-only pool's the PoolManager). Why its own tool and not a `price_pools.py` subcommand: a
venue is registry-wide, not a quote's route; its batch has one call and its own refusals, and `verify_batch.py` binds it
as its own kind (`venue-approve` / `venue-withdraw`): the call re-derived from the known list (any other factory, kind,
flag or target refused), and at a signer's `verify` the venue's pins re-read on chain (an approval) or the live routes
(a withdrawal). A price-pools batch's `verify` also requires every pool's venue approved on chain with its kind
(`priceVenues`), so a route change onto `0x7F83` passes only after the approval executed.

```bash
python3 tools/deploy-config/venues.py evidence --factory 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc
python3 tools/deploy-config/venues.py check    --factory 0x7F83235643181E440433400a027618Cd50879751
python3 tools/deploy-config/venues.py bundle   --factory 0x7F83235643181E440433400a027618Cd50879751 --out <b.json>
python3 tools/deploy-config/venues.py post-check --factory 0x7F83235643181E440433400a027618Cd50879751 --rpc-url arc \
    --quote EURC --pool 0x6f57b4c22155cef09f17184c954f227ff0493742 --twap-window <w> --min-liquidity 1
```

## The v4 quote add-on's Safe batches (run D3; `docs/portal9/addon/ADDON_CONTRACTS.md` §5 and §9)

**Everything here is after 12.11b and never on deploy day (design §7 item 6).** `verify_batch.py` refuses a batch that reaches the
add-on at a nonce before the canary manifest's `priceVenue.nonceAfter`, and, reading the chain, while the Safe's `nonce()` is below it
or launches are paused. Without a manifest it refuses too: nothing would show where 12.11b is. So bundles 1 and 2, the canary files,
the manifest, 12.11a and 12.11b are what they were. `KNOWN_VENUES` holds the recorder and the feed as `POST_DEPLOY` rows, one pair per
predicted file (a rehearsal's and, once the Safe exists, production's), each known only to its kind of config; `post_deploy_venues()`
stays the line's own, and every deploy-day check still refuses both kinds by name.

The **config** is the deploy config plus an `addon` block, in a temp file. Its `quotes` stay the committed ones (A21 T2), so a new asset
is named under `addon.assets`:

```json
"addon": {
  "keeper": "<the dedicated add-on keeper, role addon>",
  "keepers": {"<address>": true},
  "namedHooks": {"<address>": true},
  "assets": {
    "WETH": {"feed": {"key": {"currency0": "...", "currency1": "...", "fee": 2500, "tickSpacing": 25, "hooks": "0x00..."},
                      "minSpacing": 30, "maxAge": 150, "minSamples": 15, "minLiquidity": "..."},
             "band": {"lo": "...", "hi": "..."}},
    "NEW":  {"address": "0x...", "decimals": 18, "symbol": "NEW", "minCrankRaw": "...", "flags": 0, "maxDeviationBps": 0,
             "price": {"priceUsd1e18": "...", "expiry": 1800000000, "overrideMaxChange": false},
             "pricePools": [{"venue": "SAFE_SET_PRICE", "factory": "<the feed>", "pool": "0x...", "v4Key": {...zero...},
                             "twapWindow": 0, "minLiquidity": "1"}]}
  }
}
```

| Tool | Batch (`meta.name`) | Kind in `verify_batch.py` |
|---|---|---|
| `addon_batch.py bundle --op set-reader --subject <kind>` | `Portal 9 addon set-reader <kind> (ADDON_CONTRACTS 5)` | `addon-set-reader`: the two new kinds only, each with the predicted file's reader |
| `venues.py bundle --factory <recorder or feed> --config C` | `Portal 9 price venue approve RECORDER (runbook 6.7)` | `venue-approve`, `venue-withdraw` (`--withdraw`) |
| `addon_batch.py bundle --op keeper\|named-hook --subject <address>` | as above | `addon-keeper` (on only for `addon.keeper`, the dedicated key of DR-C-115: never the Safe, the deployer or the trader, and in production never the crank wallet `addresses.keeper`), `addon-named-hook` |
| `addon_batch.py bundle --op add-feed\|set-band\|set-feed-params\|remove-feed --subject <asset>` | as above | the recorder's |
| `addon_batch.py bundle --op set-price\|clear-price --subject <asset>` | as above | the feed's |
| `price_pools.py bundle --quote <asset> [--admit]` | `Portal 9 price pools <asset> (runbook 6.4\|6.5)` | `pricepools(-admit)` |

Then `verify_batch.py anchors` and `verify`, as every batch (runbook §3.1). Each batch is **re-derived from the config it names**
(`meta.portal9ConfigSha256`, A21 T2) and names the add-on's predicted file (`meta.portal9AddonPredictedSha256`, AF-93's rule), which every
build recomputes from the artifacts. The add-on's ABIs decode an add-on op only, and the recorder and feed are targets for one only, so no
deploy batch can carry their calls. At `verify`, a single-call batch that is the Safe's next transaction is simulated from the Safe.

**Refused in the tool first:**

- the contracts' floors: `minSpacing` 1 to 3,600, `maxAge` from `minSpacing` to 10 x `minSpacing`, `minSamples` 1 to 255, `minLiquidity` above
  0, a window of at least 600 s, and `WindowTooThin`. **Proposed defaults, as constants: 30 s, 150 s, 15 (round 8 C1, from 10), 600 s;**
- the hook rule: hookless; a Portal 9 TaxHook only as the asset's own launch's, read from the Portal; a named hook only if the recorder has it
  named, never with a return-delta flag or (round 8 C4) a swap callback, never on a dynamic-fee key, and named only when it has code
  (`--rpc-url`: naming pins the code hash). **Portal 7 and 8 hooks are M1 only** (M, 2026-11-01), by their bits, even if a key names one;
- the Safe price's limit (round 8 C2): 50% of `baselineOf`, the last price set, which `clearPrice` keeps; without the flag, one change
  per block (a baseline set in the head block is refused, and a batch holds one unflagged `setPrice` per asset);
- **the band ceiling,** `BAND_CEILING_HOOKLESS` 4, `BAND_CEILING_HOOKED` 2 in `addon_batch.py`: M's decision of 2026-11-02 (DR-C-115), on the
  ranges measured in `ADDON_CONTRACTS.md` §9.2. No config can raise one: a wider band is an edit, a diff, and a new audit binding. Once a feed exists its key is read on
  chain, so a config cannot call a hooked feed hookless;
- M1: an expiry at or before now or beyond the feed's maximum (read on chain); a change above the feed's 50% of the last price set, unless the
  batch carries `overrideMaxChange` true, which prints a WARNING at every step;
- a route: the registry's rules (1 to 3 pools, a non-current-price primary, the band), the readers' spec (`pool` = the asset, an empty key; a
  recorded window of at least 600 s, a Safe price's exactly 0), and at `verify` the venue approved, the feed and band or the price there.

`venues.py evidence` reads a venue's code hash and its reader's against the predicted file's pins, the Safe as owner, the reader's `venueKind`
and `currentPriceOnly`, and each config asset's feed. `venues.py post-check` runs `setPricePools` from the Safe, or the reader's `confirm` for an
asset not admitted yet, then `consult` and the reader's `read`. A withdrawal reads the live routes of the config's quotes and `addon.assets`;
**an asset admitted outside this config is not seen,** so the config must list every asset on the venue.

Afterwards: `tools/portal9-deploy check --stage post-unpause --after addon --safe-nonce <n>` and `eventscan.py --stage post-unpause --after addon
--config <the temp config>`. The contracts themselves deploy with `tools/portal9-broadcast addon-deploy`, under stage A's gates, simulate first,
and never before stage B.

## Measuring a recorded route (run D3, T5; DR-C-110 as design §6.5)

`measure.py --recorded-route <asset> --recorder <r> --portal <p> --rpc-url arc [--block N] [--window 600] [--floor N] [--out F]`
measures one route on the add-on's recorder, read-only, and nothing else of the tool runs. M decides on it (advisory, as
runbook 6.4's rule):

- **(a) at least 7 days of the recorder's own samples** (`Sampled` logs over the week, 2,000-block single-address queries; a
  re-added feed counts from its restart), with no gap over `RECORDED_MAX_GAP_S` (3,600 s, a reading of mine for M to see). The
  pool's own age does not count: the route's price exists only since the feed started.
- **(b) the 7-day minimum of the window's harmonic-mean liquidity at least 0.25 x the floor**, from the samples: each one's
  liquidity holds to the next, as the recorder's cumulative does. A sampled zero makes it 0.
- **(c) no position above 80% of the in-range liquidity-time**, with a position being (sender, salt, range), which tells a position
  manager's tokens apart. **A Portal 9 launch's own pool is exempt** (its hook is `Portal.launches(asset).hook` and the launch has a
  locker): the locker holds the position for good, and no one else may add (R-HOOK-12). Every other pool keeps (c).
- **For a hooked pool, the no-arbitrage push cost of design §5.2**: depth x (sqrt(1 + m) - 1) x (buy tax + sell tax), for 5% and for
  2x, with holding free. The taxes are the TaxHook's; a named hook's cost uses its LP fee and says so.

AF-329: `measure()` no longer asks for the PoolManager's logs when it measures no v4 pool.

## What is measured, per pool, at each block

| Field | How |
|---|---|
| venue kind, token order, fee, tick spacing | `token0()`, `token1()`, `fee()`, `tickSpacing()` (v4: the `PoolKey`) |
| observation cardinality / cardinalityNext | `slot0()` (v3 7 fields, Aero Lite 6 fields) |
| current in-range liquidity | `liquidity()`; v4: `eth_getStorageAt` on the PoolManager, pool state slot `keccak(id, 6)` + 3 |
| oldest observation's age | `observations((index + 1) % cardinality)` (slot 0 if that one is not initialised) vs the block timestamp |
| 7-day liquidity min / median / max | Reconstructed from logs: L and tick at the start block (`eth_call` at that block), then every `Swap` (sets L and tick), `Mint`/`Burn` (v4: `ModifyLiquidity`) whose range holds the current tick (changes L). Weighted by blocks (Arc blocks are ~0.507 s and near-uniform). The end value is compared with `liquidity()` at the block and the result is printed (`reconstructionMatches`) |
| harmonic-mean L over the proposed window, TWAP | `observe([w, 0])`, the same arithmetic as `ArgusV6TwapReaderBase.read` |
| swaps / swap blocks in 7 days | the same logs |

## Rules (v2.18 §0.10)

1. **`twapWindow` ceiling** = `min(cardinality − 1, oldest observation age)`, rounded down to whole minutes. The reader
   refuses `cardinality < twapWindow + 1`, and `observe` reverts `OLD` past the oldest observation. Arc block
   timestamps are whole seconds and blocks ~0.5 s, so a pool writes at most one observation per second: a window of
   `cardinality − 1` seconds can never be pushed past the oldest observation, even by dust swaps every block.
2. **`twapWindow`** = the shortest whole-minute window whose manipulation cost (below) exceeds `$10,000`, never below
   600 s (the value P1a–P2b tested on; ~ the bond's 1,200-block far interval), never above the ceiling. If even the
   ceiling does not reach $10,000 the pool is **flagged** and the ceiling is proposed.
3. **`minLiquidity`** (raw L) = `25%` of the pool's **7-day time-weighted median L, for every pool** (v2.18 Q1). For a
   TWAP pool it is never above the harmonic-mean L over the window at the measuring block (else the pool would fail
   its first read); for v4 never above current in-range L. "Time-weighted" is block-weighted: Arc blocks are ~0.507 s
   and near-uniform over the week (the tool measures the average over 200,000 blocks), so the two medians coincide to
   within one block's weight. The run-1 rule's value (25% of the 7-day minimum, same caps) is kept in
   `measured.altMinLiquidity25pctMin`. A 7-day minimum below 10% of the median (a transient drain) is **flagged**: the
   median floor makes the quote stop pricing during one (R-QR-3), which is the intent.
   - **Headroom** (`measured.headroomAtPin`, `headCheck.headroomOfPinFloors`): current L / floor and, for a TWAP pool,
     harmonic-mean L over the window / floor, at the pin and at the head. A pool whose smaller ratio is under **1.5×**
     is flagged.
4. **v4 cross-check pools**: `twapWindow = 0` (R-QR-3); `minLiquidity` by rule 3; no cost estimate (a v4 pool can be
   moved and restored inside one transaction, which is why it never prices alone). **Since Tooling D1 (PRICE-1, M,
   2026-10-08) no route has one:** ~~EURC and ARGUS are TWAP-only (one pool, band 0)~~ **run A12 (M, 2026-10-25,
   reversing PRICE-1 for EURC only): EURC prices from two TWAP pools, the Aero Lite pool (primary) and the Uniswap v3
   fee-500 pool `0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1`, band 25 bps; ARGUS stays TWAP-only (one pool, band 0).**
   **Run A17 (M, 2026-10-27): EURC is TWAP-only again, on that v3 pool alone, band 0** (the Aero Lite pool drained to
   0.044x its floor after Aero's full launch, run A16b, and the bond refresh reads the primary only; register DR-C-109).
   Never add a v4 route next to two TWAPs.
4a. **Admission at deploy**: each quote carries `admitAtDeploy`. **Tooling D1 I2 (M, 2026-10-07): all seven were
   `true`.** The v2.18 Q2 / Q3 exclusions of XAUM and GBPA (the $10k window test, the trade-count test) no longer
   gate admission; rule 2's $10k target still proposes windows and flags a pool whose ceiling misses it (advisory). The
   deploy scripts and the fork test admit only `admitAtDeploy` quotes; the checker expects the config's count.
   **Run A12 (M, 2026-10-25, reversing I2 for WETH only): WETH is `false`** with a `notAdmittedReason` (run A11 measured
   its only pool at 0.743x its committed floor at block 27,832,504, so `priceUsd(WETH)` is not ok, and no second
   WETH/USDC pool qualified on any venue); its route is still measured. **Six quotes at deploy; the Safe admits WETH
   later** (runbook §6.4: a read-only re-measure showing the pool passes R-QR-4 with at least 1.5x headroom, then one
   Safe batch `admitQuote` + `setPricePools` built by `price_pools.py bundle --quote WETH --admit` and verified by
   `verify_batch.py`).
   **Run A17 (M, 2026-10-27): GBPA is `false` too**, with a `notAdmittedReason` (run A16b, block 28,070,266: its Aero
   Lite route pool held about $17, 0.000263x its committed floor, after its liquidity moved to Aero's new CL factory
   `0x7F83235643181E440433400a027618Cd50879751`, a venue the registry cannot price from until the Safe approves it); its
   route is still measured. **Five quotes at deploy** (USDC, EURC, cirBTC, XAUM, ARGUS); the Safe admits GBPA later by
   the same runbook §6.4 (it has no basket).
5. **`minCrankRaw`** = `ceil($1 / price)` in raw units, at the price the registry computes from the proposed pools at
   the block (1 pool: its TWAP; two TWAPs: their mean; TWAP + v4: the TWAP). USDC = `1e6`.
6. **Baskets** (v2.18 Q4): **USDC/EURC and USDC/ARGUS only**, $0.50 of each constituent per whole basket at the
   measuring block's prices (a $1 basket), rounded to the nearest raw unit. (The run-1 "other candidates" list is no
   longer written.) Expected USD value and the registry's admission `minCrankRaw` (`ceil(1e36 / price)`) are recorded.

7. **History and concentration (run A18, M's brief 2026-10-27; advisory; the pass / fail is M's rule since run D3, AF-315).** A pool whose
   liquidity is one position cycled in and out (GBPA's pool on Aero's `0x7F83`, run A16b: one manager-run position
   burned and re-minted every few blocks) must never be admitted. Three rules, measured for every TWAP pool from the
   same 7-day history, shown in the admission table (`7d`, `hmin/fl`, `top pos`, `A18`; `a18Rules` in the measurements
   file) and **not part of `eligible`** (run A18's stop: see "At the pin" below):
   - **(a) 7 days of history:** the pool had code at the history's first block (`codeAtHistoryStart`). *Reliable:* one
     `eth_getCode` at that block, which `measure.py` already reads. It says nothing about how much liquidity the pool
     held; (b) does.
   - **(b) no stretch near zero:** the 7-day minimum of the harmonic-mean liquidity over the pool's window
     (`harmonicMinAtWindow7d`, the quantity the reader compares with `minLiquidity`) is at least
     `A18_HARMONIC_MIN_OVER_FLOOR` × the proposed floor (**0.25**, M's DR-C-110; run A18's first default was 1.0).
     *Reliable at block granularity:* the series is reconstructed from every `Swap`, `Mint` and `Burn` of the week and
     checked against `liquidity()` at the block (`reconstructionMatches`); a burn and a re-mint inside one block are
     invisible to it (as to the reader, which samples per second).
   - **(c) no dominant position:** the share of all in-range liquidity-time over the window held by the largest single
     position (each block weighs its in-range liquidity, so a stretch of dust weighs nothing and cannot dilute it) is at
     most `A18_MAX_POSITION_SHARE` (**0.80**, M's DR-C-110; run A18's first default was 0.5: the committed pools other than
     GBPA's read 0.03 to 0.32 at the pin). A
     position is the pool's own key, (owner, lower tick, upper tick), from the week's `Mint` / `Burn` logs.
     *Measurable, but only as a lower bound, and why:* (1) liquidity minted before the history's first block belongs to
     no position the logs of the week can name (`attributedShare`, the share the week's own positions explain, says how
     much is known: ~1 for a pool whose liquidity is cycled in and out, low for one with resting liquidity); a full
     census needs every `Mint` / `Burn` since the pool's creation (thousands of 2,000-block queries per pool on the
     official host, run A18 item 8); (2) positions held through a position manager share its address as the owner, so
     two NPM positions with the same range read as one (it overstates, never understates); telling NPM token ids apart
     needs the NPM's own `IncreaseLiquidity` / `DecreaseLiquidity` logs joined to the pool's by transaction, which the
     tool does not read. So (c) reliably flags the cycled pattern (every in-range unit opened in the week, one key at a
     time) and cannot prove a pool is NOT concentrated.
     **Run A21 (T5; Andrew's round 7):** a position live at the week's start and burned in it is now counted from the
     week's first block (each key starts holding at least what its own burns show it held then, `seededAtStart`; before,
     it started at 0 and was never counted). (b) and (c) compare the exact ratio and share; the JSON and the table carry
     4 decimals rounded toward the failing side (`floor4` for (b), `ceil4` for (c)): 0.24996 reads `0.2499`, never `0.25`.
   **At the pin (run A18; `measure.py --head-block 24004120` from the cache; the committed configs byte-identical):**

   | Pool | (a) | (b) harmonic min / floor | (c) largest position (attributed) | at run A18's first defaults (1.0, 0.5) |
   |---|---|---|---|---|
   | EURC v3 `0x6fd5…bFc1` (route) | yes | **0.48** | 0.32 (0.45) | fails (b) |
   | cirBTC v3 `0x8291…db41` (route) | yes | 3.86 | 0.03 (0.03) | passes |
   | cirBTC Aero Lite `0xd945…2782` (route) | yes | 2.23 | 0.22 (0.53) | passes |
   | XAUM v3 `0x5E82…8A52` (route) | yes | **0.993** | 0.28 (0.31) | fails (b) |
   | WETH Aero Lite `0x6F30…96FC` (route, not admitted) | yes | 2.52 | 0.19 (0.38) | passes |
   | ARGUS v3 `0x6A3b…1e02` (route) | yes | 3.25 | 0.14 (0.20) | passes |
   | GBPA Aero Lite `0x5e93…02AE` (route, not admitted) | yes | **0.0064** | **0.95** (0.95) | fails (b) and (c) |
   | EURC Aero Lite `0xbe08…B7fa` (candidate) | yes | 0.079 | 0.57 (0.85) | fails (b) and (c) |

   **So at M's literal threshold (b) fails two deploy routes (EURC's committed transient drain, flagged since run A17;
   XAUM's floor is its harmonic liquidity now, capped by rule 3, so any dip under it fails) and GBPA's**: by the brief's
   stop condition the rules are not switched into `eligible`. They are shown, and the runbook's admissions (§6.4) read
   them; M rules on the defaults (a threshold of 0.25 x the floor would pass both deploy routes and still fail GBPA's).

All knobs are constants at the top of `measure.py`.

**The Safe's proxy code (IA-F3, IA-V-A V-A-02).** `safeChecks.proxyCodeHashes` holds one SafeProxy runtime code hash
per admitted version. The deploy gate and the checker require `extcodehash(addresses.safe)` to equal the entry for its
singleton's version. safe-global/safe-deployments records no proxy code hash, only each SafeProxyFactory's. So
`measure_safe_proxies()` ties the hash to it through the factory, and the three must agree:

1. the factory on Arc has safe-deployments' canonical `codeHash` (`proxyFactoryCodeHashes`);
2. the runtime that factory's `proxyCreationCode()` deploys, through an `eth_call` contract creation with each of the
   version's singletons (nothing is sent);
3. the code of every real proxy that factory created on Arc (`SAFE_PROXY_SAMPLES` → `proxySamples`; each one's
   `ProxyCreation` log is re-read).

The samples postdate the pin, so each is read at its creation block when that is later than `--block`. SafeProxy's
runtime has no SELFDESTRUCT and no SSTORE, so its code cannot change after creation. Measured 2026-10-05:

| Version | Runtime code hash | Size |
|---|---|---|
| v1.4.1 | `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c` | 171 bytes |
| v1.5.0 | `0x4e381985ca68b3e5d27b4425fa581c19cf33146d3f887a3cfca96f55528ea46f` | 123 bytes |

The samples are 4 v1.4.1 and 9 v1.5.0 proxies.

**Deploy block (R17).** The file also carries `deploy`: the CREATE2 order (§10 step 3), one salt per contract
(`keccak256("argus.portal9.v1:<name>")`), USDC, and which addresses must be non-null / have code. The deploy scripts
(`contracts-portal9/script/`, `tools/portal9-deploy`) read only this file. The five input addresses (`safe`, `pauser`,
`deployer`, `buybackWallet`, `teamWallet`) are filled by M or the team; `--write` **keeps** whatever the file already
holds for them, so a P7 re-measure does not erase them. Since Vesting vault V5 (2026-10-12) there is no `lockVault`
input: the vesting vault is a stage-A contract (`deploy.order` item 4, salt `VestingVault`, constructor
`(addresses.safe)`), and the preflight and the forge loader refuse a config that still names `addresses.lockVault`.

## Cost model (and its limits)

Reference attack: hold the quote's USD price **5% off** for the whole window. In a constant-L range, one push of the
price from `P0` to `P1` costs the attacker, valued at `P0`, `loss = L(√P1 − √P0)² / √P1` (what arbitrage takes back)
plus the pool fee on the notional pushed. The cheaper direction is used. The price has to be re-pushed after every
arbitrage; arbitrage is assumed to happen as often as the pool traded over the 7 days (mean interval between blocks
with a swap). So `cost(W) = per-push × (1 + W / interval)`, with `L` = the 7-day **minimum** (the cheapest moment).
`costAtFloorUsd` repeats it at `L = minLiquidity` (the thinnest pool the registry would still accept). The window is
still sized at the 7-day **minimum** (v2.18: "Windows approved as proposed"); only the floor moved to the median.

Limits, stated: constant L across the 5% move (liquidity just outside the range is ignored, so a thin range edge makes
the real cost lower); arbitrage frequency is historical; an attacker could instead spike the price harder for part of
the window (the arithmetic-mean tick is linear in tick), which this model does not price; the 2-pool band
(`maxDeviationBps`) is not credited. It ranks pools and sizes windows; it is not a security proof.
