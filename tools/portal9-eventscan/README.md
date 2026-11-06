# tools/portal9-eventscan — Portal 9 post-deploy event scan

IA3-006's open item (`docs/portal9/audit/IA_R3_REPORT.md`, question 8: "the absence of anything extra").

The checker (`tools/portal9-deploy check`) reads views. It confirms every entry the config names, but it cannot show
that nothing else was added: admitted quotes, price venues, readers, DEX factories, baskets and Zap pools live in
mappings, and mappings cannot be enumerated. Only events show them. This tool reads every log the 17 deployed contracts
emitted over the deploy's block range. It rebuilds each registry's final state from them and compares that state with
the set the deploy config implies. It prints every **EXTRA** entry (on chain, not in the config), every **MISSING**
entry (in the config, not on chain), every **CHANGED** value, and every **UNKNOWN** log (a topic0 no src event of that
contract has).

**Read-only.** It sends `eth_chainId`, `eth_blockNumber`, `eth_getLogs` and `eth_getBlockByNumber` (the dev lock's
block timestamp, audit round 2 R2-T-9) and nothing else (anything else raises before a request). It uses no key and does no signing. It needs Python 3 and its standard library only; keccak-256 comes from
`tools/deploy-config/rpc.py`.

## Run

From the repo root:

```bash
# The event / topic0 table, derived from contracts-portal9/src (no network)
python3 tools/portal9-eventscan/eventscan.py --dry-run

# The scan (runbook §5.3, see below)
python3 tools/portal9-eventscan/eventscan.py \
  --from-block <stage A's first block> --to-block <block after the checker passed> --stage final \
  --rpc-url arc --report portal9-eventscan-report.json   # ARC_RPC_URL exported; never a URL on argv (AF-13)

# Tests (no network)
python3 -m unittest discover -s tools/portal9-eventscan/tests -v
```

| Flag | Meaning |
|---|---|
| `--from-block` | The block of stage A's **first** transaction. Nothing of the line can exist earlier (every address is a fresh CREATE2 target), so this range is complete. If it is set too late, the constructor and wiring events show as MISSING. |
| `--to-block` | The block when the scan runs, taken **after** the checker passed (`cast block-number --rpc-url arc`, with `FOUNDRY_CONFIG` set as in runbook §2). It must not be past the head. |
| `--stage configured` | After step 10 (bundles 1-2, signer set, checker), before the canary: **no** `Launched` and **no** vesting-vault `Locked` is expected. |
| `--stage final` | Step 12.11, after the canary: **exactly one** `Launched` per admitted quote and standard basket (9 with the committed config), each with the Safe as creator and (AF-121, v2.32) as `launcher`, and (Vesting vault V5) **exactly one** `Locked` deposited by the Portal: the dev-lock canary's (`devLocks` below). Audit round 2 R2-T-1: a `Locked` from any other depositor is third-party activity (printed `third-party lock (activity, not compared)`, listed in the report's `thirdPartyLocks`), never a difference, at either stage. |
| `--stage post-unpause --after 12.11\|12.11a\|12.11b` | Run A21 (T6, Andrew's round 7), after step 12.11's unpause: `final`'s set with `launchesPaused` **false**; with `--after 12.11a` also **exactly one** `DexFactoryAdded(factory, kind)` and the factory in `dexFactories`, with `--after 12.11b` also **exactly one** `PriceVenueSet(factory, false, 0, true, kind)` and the venue in `priceVenues`, the factory and kinds from the canary manifest's `dexFactory` / `priceVenue` (refused without them). A launch whose `launcher` is not the Safe (anyone may launch after the unpause), its Portal-deposited dev lock, and trades are activity: printed `third-party launch (activity, not compared)`, listed in the report's `thirdPartyLaunches` / `thirdPartyLocks`, never a difference. The Safe launching again is still `EXTRA launches`. |
| `--stage post-unpause --after addon` | Run D3 (T6), after the v4 quote add-on's steps: 12.11b's set, plus what `--config`'s `addon` block plans: `PriceReaderSet` and `PriceVenueSet` for the add-on's two kinds, `QuoteAdmitted` and `PricePoolsSet` for each asset with a route onto them (no canary launch on one), and the recorder's and the Safe feed's own events: its keepers, named hooks, feeds with their parameters, bands, and the assets the feed may price. Anything else there is `EXTRA`, anything planned and absent `MISSING`, `Sampled` is activity, and a price set with the override is printed, not a difference. Only this stage scans the add-on's contracts (`--addon-predicted`, default its file for this kind of config). |
| `--config` / `--predicted` | Default `docs/portal9/deploy/portal9-deploy-config.json` and `portal9-predicted-addresses.json` (written by `tools/portal9-deploy predict`). The config's `safe`, `pauser`, `buybackWallet` and `teamWallet` must be filled; `safe` must equal the predicted file's. A config or predicted file that still names a `lockVault` input predates Vesting vault V5 and is refused (exit 2): the vault is a stage-A contract, `line.VestingVault`. |
| `--rpc-url` | Repeatable. The default is `ARC_RPC_URL`, then the config's `rpc.endpoints`. Each endpoint must answer `eth_chainId` = the config's `chainId` before its first `eth_getLogs`, or it is dropped (printed). |
| `--chunk` | Blocks per `eth_getLogs` (default 1,000: what `rpc.mainnet.arc.io` serves, measured below). |
| `--report` | JSON report path (default `$TMPDIR/portal9-eventscan-<from>-<to>.json`). |

**Exit codes:** 0 means clean (`Portal9 eventscan CLEAN`). 1 means at least one difference (`Portal9 eventscan FAILED:
N difference(s)`; each one is printed with its block and transaction). 2 means bad input, an RPC failure, or a src event
this tool does not classify.

**The report** holds the inputs and their SHA-256s, the chain, the range, the head, the endpoints, the RPC statistics
(requests, chunks, splits, retries, duplicates dropped), the 18 addresses, the log counts by class, the expected set, the
replayed final state (including activity counts per event), and every difference.

## Where it goes in the runbook (`PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3)

**Added to the runbook by IA-M2** (M's answers): step 10 with `--stage configured` and step 12.11 with `--stage final`,
each run twice against two different RPCs with the same `--to-block`, both reports committed on deploy day. The
runbook's text is authoritative; the original proposal was:

- **Step 12.11**, between the checker and the Safe's `LineControl.unpause()`: run
  `python3 tools/portal9-eventscan/eventscan.py --from-block <stage A's first block> --to-block $(cast block-number --rpc-url arc) --stage final --rpc-url arc --report docs/portal9/deploy/portal9-eventscan-report.json`.
  It must print `Portal9 eventscan CLEAN`. Any difference means no unpause, the same rule as the checker. No Safe
  transaction may run between this scan and the unpause: the scan does not see blocks after `--to-block`.
- **Optionally after step 10** (the checker's first pass), with `--stage configured`, which catches an extra entry before
  the canary spends anything.

Stage A's first block is in Foundry's broadcast record of stage A. Foundry's standard path is
`contracts-portal9/broadcast/DeployPortal9Line.s.sol/5042/run-latest.json`; nothing has been broadcast yet, so this
path is not verified in this repo.

```bash
python3 -c "import json; r=json.load(open('contracts-portal9/broadcast/DeployPortal9Line.s.sol/5042/run-latest.json'))['receipts']; print(min(int(x['blockNumber'], 16) for x in r))"
```

## What it compares

The expected set comes from the config in the order of `Portal9SafeBundle.s.sol`'s bundle 1. The tool replays every
event below in log order, then compares the final state.

| Registry | Expected (config / predicted) | Flagged |
|---|---|---|
| quotes | `quotes.*` with `admitAtDeploy: true` (kind, isUsd, decimals, `symbolHash` = keccak(name), minCrankRaw after any `MinCrankRawSet`, flags, not revoked), plus each matched basket as kind BASKET | an admitted quote not in that set, including XAUM / GBPA (`admitAtDeploy: false`); a missing one; a changed field; a second `QuoteAdmitted` |
| pricePools | each admitted non-USD quote's `pricePools` (kind, pool or, for v4, the PoolManager with `poolId`, twapWindow, minLiquidity, the predicted reader of its kind) and `maxDeviationBps` | a quote with pools the config gives none; missing pools; any difference in the final route |
| priceVenues | `priceVenues` (factory → kind), approved | an approved venue not in the config; a missing or withdrawn one; a different kind |
| priceReaders | each venue kind → the predicted reader | a kind not in the config; a different reader; **any reader ever registered** that is not one of the three predicted (`isPriceReader` never clears, and `Portal.isReserved` uses it) |
| registrySettings | `priceReadGasCap` (seeded with `DEFAULT_PRICE_READ_GAS_CAP` from src) | a different final value |
| basketFactory | the predicted BasketFactory, once each on the QuoteRegistry and the FeeRouter | missing, different, or more than one |
| baskets | `baskets` matched by (constituents, unitAmounts); name, symbol; `BasketAdmitted` with the same composition hash | a basket the factory created that the config does not list; a missing one; `BasketAdmitted` with no `BasketCreated` |
| dexFactories | `line.dexFactories` (factory → kindId) | extra, missing or a different kind |
| lineSettings | `addresses.pauser`, `line.treasuryBps`, `line.launchFee` (launchFee seeded 0) | a different final value |
| pause | `launchesPaused` = true (the line stays paused until after the scan) | false |
| zapPools | `zapPoolWhitelist`, whitelisted | extra, missing, or later removed |
| routerSettings | `addresses.buybackWallet` / `teamWallet`, `line.buybackBps` | a different final value |
| deskSettings | `line.takeoverDesk` (seeded with the constructor's `_params` read from src; the constructor emits no event) | a different final value |
| identityProviders | `line.identityProviders` as ASCII bytes32 | extra or missing |
| identitySigners | `line.identitySigners.signers` (sorted) and `threshold`, not paused (no set expected while the config's list is empty) | a different set, threshold or pause |
| wiring | the eight one-shot wiring events with the predicted addresses (`Portal.Wired`'s `vestingVault` = `line.VestingVault`) | missing, different, or more than one |
| adminActions | none | any Safe action on a launch or the vault (`VestingVault.SurplusSwept`, `Approved`, `Rejected`, `Reassigned`, `IdentityMigrated`, `IdentityEmergencySweep`, `PayoutRecovered`, `ClosedPayoutRecovered`, `PayoutChangeApproved`, `CtoApplied`, `PayoutReassigned`, `PayoutMigrated`) before the final unpause |
| launches | `--stage` (above) | a launch at `configured`; at `final`, a non-Safe creator, a non-Safe `launcher` (AF-121: a contract naming the Safe as its creator of record), an unexpected quote, a second canary on one quote, or a missing canary |
| devLocks | Vesting vault V5: at `final`, one `VestingVault.Locked` deposited by the Portal, of the canary token on `DEV_LOCK_QUOTE` (EURC), read with the other terms from `script/CanaryPortal9.s.sol` (`canary_dev_lock`): beneficiary the Safe, interval and count the canary's, `firstUnlock` = the lock's block timestamp + `DEV_LOCK_FIRST_UNLOCK_AFTER` (R2-T-9), amount = floor(the same transaction's `OpeningBuy.tokensOut` x `DEV_LOCK_BPS` / 10,000), and that `OpeningBuy`'s recipient the Safe. Only Portal-deposited locks are compared (R2-T-1) | a Portal-deposited lock at `configured`; at `final`, any other Portal-deposited lock, a second one, a missing one, or a different term |
| events | every log has the topic0 of an event its contract's src can emit and decodes against it | anything else (UNKNOWN) |

Activity events (users, keepers, launches) are counted in the report, not compared: QuoteRegistry.BondPriceUpdated;
FeeRouter.Redeemed, Distributed, Withdrawn, NativeDustSwept, BasketUnwrapped, BasketUnwrapFailed; LaneExecutor.Cranked,
Burned, LiquidityAdded, CrankSkipped (the executor's Locked and LockDeferred went with the lock lane, 2026-10-10);
IdentityClaims.Claimed; CreatorRegistry.CreatorActivity,
CreatorOfRecordChanged, PayeeActive, PayoutBound, PayoutChangeRequested, PayoutChangeCancelled, PayoutChangeCleared;
TakeoverDesk.Applied, Cancelled, Expired, RefundCredited, RefundWithdrawn, RouterFeesWithdrawn; Zap.ZapBuy, ZapSell;
Portal.OpeningBuy (also read for `devLocks`), SeedBurned; VestingVault.Released (permissionless: anyone may push a vested
tranche to its fixed beneficiary).

## The event / topic0 table

These rows are derived at run time from `contracts-portal9/src` (`solevents.py`, with no compile). Each row is an
event the contract's own unit and its src ancestors can emit (`emit X(...)`, plus `X.selector` or `Unit.X.selector`
fed to an assembly `logN`), and the events of the linked libraries it runs by DELEGATECALL (`DELEGATES`): since the V0
size pass `ArgusV6LaunchMath.emitLaunched` logs the Portal's `Launched` (topic0 `IArgusV6Portal.Launched.selector`)
inside the Portal's frame, so the row is the Portal's. Enums become `uint8`, structs become tuples (scoped to the declaring
unit), and contract types become `address`. Every event in src must be classified in `eventscan.py`, or the tool exits
2. The table below is `--dry-run` without the 30 activity rows: 51 rows over the 18 contracts (V5: + the vesting vault's
`Locked` and `SurplusSwept`; `DexFactoryKindCorrected`, Delta D1, was missing here). The three readers emit nothing,
and LaunchMath nothing at its own address (its non-view public functions refuse a direct call).

**Cross-checks, 2026-10-05:** all 79 topic0s (48 + 31) equal the compiler's ABI events in `contracts-portal9/out/`.
(Audit round 2, 2026-10-13: this count predates Delta D1, the lane removal and V5; `--dry-run` today lists 82 events, 30
of them activity. The table below and `test_topics_match_cast` are current; the 79 is history.)
Those artifacts were read, not built; another session built them at 10:46 that day, and the only ABI events not
emitted are OpenZeppelin's `EIP712DomainChanged` on IdentityClaims and CreatorRegistry, which nothing emits.
`PricePoolsSet` and `Launched` were also checked with `cast sig-event` (pinned in the tests).

| Contract | Event | Class | Registry | topic0 |
|---|---|---|---|---|
| LineControl | `DexFactoryAdded(address,uint8)` | registry | dexFactories | `0xc8cad1e6e54fdf9735aefa03c2f76f4afec889341d566542acbfc28f37c9dd5a` |
| LineControl | `DexFactoryKindCorrected(address,uint8,uint8)` | registry | dexFactories | `0x20f7ed841b1137dc6b263f0dc180b84ad3491e90a14571952e613136448ac840` |
| LineControl | `LaunchFeeSet(uint256,uint256)` | registry | lineSettings | `0x0b655edfa260a8a66ae38fef7efcdac038a9d1a56581c0ca1ad4f1520018c8a9` |
| LineControl | `LaunchesPausedSet(bool,bool,address)` | registry | pause | `0x2333540fa69f903484383cd1c9bd793d090f9271988c613d6c4ff030586b7859` |
| LineControl | `PauserSet(address,address)` | registry | lineSettings | `0x5dcaa27e7d9a9fdd8d01662749f4c51d8a9d7933cc5c31bc05ce70aef865d004` |
| LineControl | `TreasuryBpsSet(uint16,uint16)` | registry | lineSettings | `0x99b90c3f61e8eb82cf5acaa34bcae3116128660e0b12e99cbd08cac91a2a27b2` |
| QuoteRegistry | `BasketAdmitted(address,bytes32,address[],uint256[])` | registry | baskets | `0x0e2220a7fe49cae1c1eac60620cdf56d989f052d9024e1d999208d4d203d4e25` |
| QuoteRegistry | `BasketFactorySet(address,address)` | registry | basketFactory | `0x5cb8740bc016bceea73ba4b212b30d225283410e5aac2799ce1d103d655b08c4` |
| QuoteRegistry | `MinCrankRawSet(address,uint256,uint256)` | registry | quotes | `0xe2f1786e0dd88c5773bcec8b090f4a28461735ee720118cdeed79850033dcb4b` |
| QuoteRegistry | `PricePoolsSet(address,(address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16,bytes32,(address,bool,bytes32,address,bytes32,bool,uint8,uint32,uint128)[],uint16,bytes32)` | registry | pricePools | `0x6c093067471a1699bb58c6414fe20817489bd3331707e4ac93796bfbab79fe01` |
| QuoteRegistry | `PriceReadGasCapSet(uint256,uint256)` | registry | registrySettings | `0x35fa1c27185ef401b70cd1fd884674f40cd9d1032c029b377cc4bf424c85ee57` |
| QuoteRegistry | `PriceReaderSet(bytes32,address,address,bool)` | registry | priceReaders | `0xc5acc20adad5331342e923b0472695208cd2e50558a89f628ae92542f51d9c58` |
| QuoteRegistry | `PriceVenueSet(address,bool,bytes32,bool,bytes32)` | registry | priceVenues | `0x1b018a86596f2f3299490de0385759d25c6cf116df8d1dbe3ad1287dbb1eb347` |
| QuoteRegistry | `QuoteAdmitted(address,uint8,bool,uint8,bytes32,uint256,uint8)` | registry | quotes | `0x76d1028eb3a32f9babff269f544a544569eacfaa3174d0d7d321d14beb8982f5` |
| QuoteRegistry | `QuoteRevokedSet(address,bool,bool)` | registry | quotes | `0x821c3990768f75196fde9ec040392b79909f3f722d3bcae4f836eda1b0095465` |
| FeeRouter | `BasketFactorySet(address,address)` | registry | basketFactory | `0x5cb8740bc016bceea73ba4b212b30d225283410e5aac2799ce1d103d655b08c4` |
| FeeRouter | `BuybackBpsSet(uint16,uint16)` | registry | routerSettings | `0xea4e25571b3814ba45c6afcc841a67be4b92ed3d24932a9e0b1a17be73526fbd` |
| FeeRouter | `WalletsSet(address,address,address,address)` | registry | routerSettings | `0x52b47f1ba26c2ee426fbf018dd47e477fc9dfbca9f4f4bd6448e8cb42cca80d9` |
| VestingVault | `SurplusSwept(address,address,uint256,uint256)` | admin | - | `0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd` |
| VestingVault | `Locked(uint256,address,address,address,uint256,uint64,uint32,uint16)` | devlock | devLocks | `0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043` |
| LaneExecutor | `PortalSet(address)` | wiring | wiring | `0xe68ed9a5f6775ff991348cdd6032abd92a64765a1e11ff58b28fa2b5ba0fe90a` |
| IdentityClaims | `ProviderAdded(bytes32)` | registry | identityProviders | `0xce9f5e65652799fae9cda174e649b1576d4054cb527f2e997ce5c4017518a1f1` |
| IdentityClaims | `SignerPaused(bool)` | registry | identitySigners | `0x0c56be45dabfd140b9760578a71f5965ebf6a2ffbc40b0c873d773f4ff39abc0` |
| IdentityClaims | `SignerSetChanged(address[],uint8)` | registry | identitySigners | `0x0e86766c411b7b4865fe770392c05237f75d937bd5f280429ad0a0e64e5e67b9` |
| IdentityClaims | `Wired(address,address)` | wiring | wiring | `0xce454530599629df9da536b647088db8c52b39355f210fa0b3016000433adff4` |
| IdentityClaims | `IdentityEmergencySweep(address,address,uint256)` | admin | - | `0x1806798b40c37953666227aebb3b1fe1787089c6e71b9617c32e3594ddd99d48` |
| IdentityClaims | `IdentityMigrated(bytes32,bytes32)` | admin | - | `0xaa0e84a594964d11515b61d3b93b5073bd03fe692fbef697c337959bc0037c61` |
| IdentityClaims | `Reassigned(address,bytes32)` | admin | - | `0x8bb09ecd15c93a52f6fee1d9236cc87836ce1f7e2d0c4ca1eead76d980f40b14` |
| CreatorRegistry | `Wired(address,address,address)` | wiring | wiring | `0x909da40a476e699e9b1275419501ea894c9f1e09165e866d3ddfbd0148c40d76` |
| CreatorRegistry | `ClosedPayoutRecovered(address,uint256,uint8,address,address)` | admin | - | `0xc7a4b1fccd8704c9f82f2e239800150f45e1080cb53420686fe3e4653c94701d` |
| CreatorRegistry | `CtoApplied(address,bytes32,address)` | admin | - | `0x9982f3edf5ce84c9a308df5197ca66c3a78e037e6d4bfa358e3262b5ae81fa44` |
| CreatorRegistry | `PayoutChangeApproved(address,uint8,address,address)` | admin | - | `0xda48503ac1b9ce0abf5b76f8ac509858539234f4bcd28009fa31459cd40e0593` |
| CreatorRegistry | `PayoutMigrated(address,bytes32,bytes32)` | admin | - | `0x71aeb203e409f948fc073258d1311d5445943f93ca88aa41471befdfc61293b8` |
| CreatorRegistry | `PayoutReassigned(address,bytes32,uint8,bytes32)` | admin | - | `0xc14c79c43f6260887075dc7b4d83f804bf5c3ebef549e0679285ef3e37331b02` |
| CreatorRegistry | `PayoutRecovered(address,uint8,address,address)` | admin | - | `0xa338f1294368567d1a2c49f26eec170f602c04ba17979157d00daa4dc0bcf00d` |
| TakeoverDesk | `BurnBpsSet(uint16,uint16)` | registry | deskSettings | `0x8223870f29a005044811ca7202e2a73bfa982cc4c7b93a1d20a0f9652ef2d91d` |
| TakeoverDesk | `FeeSet(uint256,uint256)` | registry | deskSettings | `0x74dbbbe280ef27b79a8a0c449d5ae2ba7a31849103241d0f98df70bbc9d03e37` |
| TakeoverDesk | `HoldBpsSet(uint16,uint16)` | registry | deskSettings | `0x9bbadc898dfe25cdf5b52d1eef5735e2d27505c97e2f88d8db0cabb25c1e5af4` |
| TakeoverDesk | `InactivityWindowSet(uint64,uint64)` | registry | deskSettings | `0xa272aba3a12ec7a5438bacd6c8954c57da868a7d358720e676da1bc76a4f6fd1` |
| TakeoverDesk | `LapseSet(uint64,uint64)` | registry | deskSettings | `0x4c803558f3af62069966433751bf884e46414ddffc587d0ff6bc3416818783f0` |
| TakeoverDesk | `MinAgeSet(uint64,uint64)` | registry | deskSettings | `0xc2f81e9d8f7dd95d86ba7ce84e2c74d0489d99a57c7898e3ead0c3794ac759e6` |
| TakeoverDesk | `Wired(address)` | wiring | wiring | `0xcb1e6893a94f1584f97cfe7bc5f6468faace93d3346fd4cc35f1243252ac1ffe` |
| TakeoverDesk | `Approved(address,uint256,address,uint256,uint256,uint256)` | admin | - | `0xcd3f2c1f116e40585e49cc09883f6419093917e10128b4e340f870313a8a2113` |
| TakeoverDesk | `Rejected(address,uint256)` | admin | - | `0xd1b7634754abb5b1c8114d54e3847f71a56f8e64676e51befd276ab5c4fd95c5` |
| TokenFactory | `PortalSet(address)` | wiring | wiring | `0xe68ed9a5f6775ff991348cdd6032abd92a64765a1e11ff58b28fa2b5ba0fe90a` |
| PartsFactory | `PortalSet(address)` | wiring | wiring | `0xe68ed9a5f6775ff991348cdd6032abd92a64765a1e11ff58b28fa2b5ba0fe90a` |
| HookFactory | `PortalSet(address)` | wiring | wiring | `0xe68ed9a5f6775ff991348cdd6032abd92a64765a1e11ff58b28fa2b5ba0fe90a` |
| BasketFactory | `BasketCreated(address,address[],uint256[],bytes32,string,string)` | registry | baskets | `0x2dc52d0dc7dffc7a4250893f7fab35e8930a71f8952a44f125d0d10a567a8391` |
| Zap | `PoolWhitelistSet(address,bool,bool)` | registry | zapPools | `0xeef74cf7dc8fda0b40d719f3d30c6b3b446cad6e8c12d7b52710d43cb363c16e` |
| Portal | `Wired((address,address,address,address,address,address,address,address,address,address))` | wiring | wiring | `0xd844574aedbbdaab62002387fd2f3622c2c91446e051de4c445665c24a2f2e0a` |
| Portal | `Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)` | launch | launches | `0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73` |

## Arc's USDC log rule

The Global Keeper rule in PRD v2.24 §8 says Arc USDC logs `Transfer` twice: once from `0x3600…0000` (6 decimals) and
once from `0xffff…fffe` (18 decimals). It does not apply here. The scan reads only the 18 Portal 9 addresses; neither
USDC address is one of them, and no `Transfer` is read. De-duplication here is by log identity (blockHash,
transactionHash, logIndex), so a chunk an RPC serves twice, or a retried chunk, never counts a log twice.

## RPC behaviour

**Tooling D1 I9a (M, 2026-10-08): official endpoints only.** The scan accepts `ARC_RPC_URL` / `ARC_RPC_URL_2` on Arc's
official host or a host the config pins in `rpc.paidNodeHosts`, and Arc's official `https://rpc.mainnet.arc.io`; any
other `--rpc-url` (or `rpc.endpoints` entry) is refused before a request, host only in the message. ~~and
`https://rpc.drpc.mainnet.arc.io`~~ (AF-107, M 2026-10-16: dRPC retired). A 429 or rate-limit message backs off and
retries the **same** endpoint; only a 5xx / network error rotates. Measured 2026-10-10 (one 1,000-block `eth_getLogs`):
`rpc.mainnet.arc.io` serves it; `rpc.drpc.mainnet.arc.io`'s free plan answered code 35 `"ranges over 10000 blocks are
not supported on free plan"` (history; retired). With two endpoints for the cross-check, the second is the paid node
(`arc2`), now that dRPC is gone.

Historical (2026-10-05, read-only; third-party endpoints the tooling no longer uses):

- **thirdweb** (`https://5042.rpc.thirdweb.com`): 1,000 blocks per `eth_getLogs`. Over that it answers HTTP 200 with
  `-32005 "Log response size exceeded. Maximum allowed number of requested blocks is 1000"`.
- **drpc** (`https://arc.drpc.org`, free plan): HTTP 400 `"ranges over 10000 blocks are not supported on free plan"`,
  even for 500 blocks of USDC logs. 100 blocks passed.
- A range refusal halves the range and retries both halves. A one-block refusal is an error. 429s, 5xx and rate-limit
  messages back off 1 s doubling to 60 s (since I9a a rate limit retries the same endpoint).
- **Live run.** The deployed line does not exist yet, so I mapped the anvil prediction's QuoteRegistry to native USDC
  (`0x3600…0000`) and scanned blocks 24,429,444..24,431,943 (2,500 blocks) of Arc mainnet:
  - thirdweb: 3 chunks, 0 splits, 11,773 logs;
  - drpc: 40 chunks, 37 splits, 11,773 logs;
  - `cast logs` over the same three ranges: 4,414 + 4,606 + 2,753 = 11,773.

  Every log was reported UNKNOWN (USDC is not the QuoteRegistry), and every config entry was reported MISSING, so the
  run exited 1. This run proves the RPC path on real data. It does not prove the comparison on a real deployment: no
  Portal 9 event exists on chain yet (n = 0 for the real population).

## Tests

`tests/test_eventscan.py` has 59 tests (45 at `59143672`; audit round 2 added 14) and uses no network: a fake transport
serves fixture logs and blocks and reproduces the measured 1,000-block refusal (the thirdweb message of 2026-10-05).

- **Audit round 2 (2026-10-13).** R2-T-1: a stranger's lock (of its own token, or of the canary token for the Safe) is
  third-party activity at both stages; a Portal-deposited lock that differs still fails. R2-T-9: an endpoint whose
  head is below `--to-block` is refused (`scan.Client.min_head`); with two or more endpoints each chunk is read from
  each and a strict-subset answer is refused (an incomparable one is an error; an endpoint that refuses even one block
  is reported once); with one, an empty chunk is read again after the head is re-checked; the canary lock's
  `firstUnlock` is checked against its block (whose hash must be the log's); R2-T-10: a non-list answer exits 2.

- **Clean events.** The clean list is written by hand from the deploy sequence: stage A/B constructors and wiring,
  bundle 1 in `_configureTxs` order, bundle 2, step 9's signer set, and four canaries with activity events. It is not
  derived from `expected_state`, so a bug in the expected set cannot cancel itself out. `fixtures/clean_logs.json`
  freezes the encoded logs.
- **Cases:** a clean run (both stages); an extra quote (XAUM, and an unknown one); an extra DEX factory; a missing Zap
  pool and a later-removed one; missing price pools; a changed `minLiquidity`; a replaced reader that stays EXTRA; an
  extra basket and venue; launches left unpaused; an admin action and a foreign launch; a missing canary; a signer-set
  difference; an unknown topic; a desk setting changed from its default.
- **Chunk boundaries.** Logs on blocks 999, 1,000 and 1,001 with 500-block chunks, asserting the exact ranges
  requested. Also a refusal that forces splits (asserting every block is covered once), duplicate RPC results, a 429
  backoff, a wrong-chain endpoint, a non-read method, and the two measured refusal messages.
- **Codec and table.** Decoding is checked against `cast abi-encode` vectors (`fixtures/*_cast.hex`: a `PricePool[]`
  route, `BasketCreated`, negative `int24`). The `--dry-run` table is checked. The committed mainnet config (addresses
  filled from the anvil config) must imply bundle 1's 5 quotes, 4 routes with 7 pools, 3 venues, 3 readers, 3 DEX
  factories, 2 Zap pools and 2 baskets. The src defaults are checked too.
- **Mutants.** Eight throwaway mutants, applied in memory, were all killed: compare returns nothing, Zap set ignored,
  readers-ever ignored, no de-dup, a chunk gap, no split, DEX extra ignored, launch creator unchecked.

## Limits

- **Events only.** A registry change that emits no event is invisible to this tool. In src, none of the 46 functions
  callable by the Safe or the deployer changes state without an event: `migrateTokens` emits through
  `CreatorRegistry.migrateIdentity` (`PayoutMigrated`), and `rejectAll` emits once per pending application. The values
  a constructor sets without an event are seeded from src, and the checker reads them as views:
  - TakeoverDesk `_params`;
  - QuoteRegistry `priceReadGasCap` and the immutable `feeOnTransferException`;
  - LineControl `launchFee` = 0 and `launchesPaused` = false;
  - IdentityClaims' empty signer set.
- **The range.** Events before `--from-block` cannot exist (fresh CREATE2 addresses), and a late `--from-block` shows
  as MISSING constructor and wiring events. Blocks after `--to-block` are not seen, so nothing may run between the
  scan and the unpause.
- **Only the line.** The scan covers the 18 contracts in the predicted file (V5: the vesting vault among them). Per-launch contracts are not scanned:
  tokens, hooks, escrows, lockers, and the baskets themselves.
- **The RPC is trusted for completeness.** The chain ID is asserted, and every log is checked to be inside the asked
  range and address set, but an RPC that omits logs cannot be detected from one source. For an independent second
  source, run the scan again with a different `--rpc-url` (for example M's own node) and compare the reports'
  `differences` and `logs.total`.
- **Baskets' `minCrankRaw` and decimals are not compared.** They are derived from the price at admission. The report
  keeps the on-chain value, and the config's `expectedMinCrankRaw` is a pin-time estimate.
- **The source is the checkout's.** Topics and defaults come from `contracts-portal9/src` in the working tree, so run
  the scan from the audited commit (the runbook's fresh clone). A new event added in src stops the tool (exit 2) until
  it is classified.
- **The code is not checked.** `eth_getCode` is not a method this tool sends; the checker owns code and immutables.
