# Appendix B: where the portable logic lives in PR #144

Part of [`SITE_SPEC_FOR_POTATO.md`](SITE_SPEC_FOR_POTATO.md) §3. Paths are `[SITE]` = `origin/codex/argus-portal9-site`
at `b3fdee41`, under `ark-web/`. Read them with `git show origin/codex/argus-portal9-site:ark-web/<path>`. Line numbers
are on that ref and were read in this window (2026-10-12).

**"Port"** means the behavior moves to Potato's site (the port) as described. **"Change"** means the behavior must change against
the current contracts (spec §1 of the main file).

## B.1 Launch authorization (§3.1)

| Path | What it does | Port / change |
|---|---|---|
| `lib/portal9Authorization.ts:15-18` | Calls `ArgusV6LaunchMath.launchDigest` with the **library** selector `0xcd922998`. Libraries use the internal struct name: `cast sig "launchDigest(LaunchParams,address,address,uint256,uint256)"` = `0xcd922998`, re-checked in this window and again with viem on 2026-10-13 (`LaunchParams` is a file-level struct, so the library selector names it bare); the plain tuple selector reverts on the library. That tuple selector is **`0xada931b5`** for the current struct (`uint16[4]`, `DevLock` at field 15); `0xd757df6e`, given here before, is the pre-lane-removal struct's (`uint16[5]`, no `devLock`) (R2-S-9) | Port. The selector is name-based and unchanged; the encoded tuple changes (`uint16[4]`, `devLock`) |
| `lib/portal9Authorization.ts:66-100` (`portal9LaunchFingerprint`) | Checks: chain 5042; the terms hash; `maxSeedQuote ≥ seed`, `maxLaunchFee ≥ fee`; the deadline > 60 s away; the Portal, library and quote have code; a fresh `previewTerms`; the library digest equals a local recompute of `ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)` over `keccak256(abi.encode(p))`. Total: USDC `seed + openingBuyQuote + fee`, otherwise `maxSeedQuote + openingBuyQuote` (`:76-77`; `src/libraries/ArgusV6LaunchMath.sol:254-256`). **It also requires the fresh seed and fee to equal the prepared ones exactly** (`:83-85`), and `lib/portal9LaunchSubmit.ts:145` re-runs it at send | Port; re-encode `p` with the new struct. **Change (AF-30):** for a quote other than USDC, check `seed <= maxSeedQuote` and `fee <= maxLaunchFee`, not equality; the contract needs only that (`e1fac943:src/libraries/ArgusV6LaunchMath.sol:187-188`, `:254-256`; `e1fac943:src/ArgusV6Portal.sol:387`). **USDC keeps this equality at send** (AF-86, `P9_AUDIT_FINAL_CHANGES.md` §4.9): a seed or fee that differs from the signed one no longer matches the EIP-3009 amount, so refuse with "prepare again" (main §3.1 item 2) |
| `lib/portal9Authorization.ts:105-120` | USDC: EIP-3009 `ReceiveWithAuthorization`, domain `{name "USDC", version "2", chainId 5042, verifyingContract 0x3600000000000000000000000000000000000000}`, `to` = the Portal, `validAfter` 0, `validBefore` = the deadline, `nonce` = the digest | Port (matches `src/libraries/ArgusV6LaunchMath.sol:210-213`) |
| `lib/portal9Permit2.ts:24`, `:33-75` | Other quotes: a Permit2 `PermitWitnessTransferFrom` (the batch form with a USDC fee leg), witness `ArgusV6LaunchWitness(bytes32 launchDigest)`; checks the domain separator and the nonce bitmap | Port (matches `src/libraries/ArgusV6LaunchMath.sol:102-104`, `:221-252`) |
| `lib/portal9Preflight.ts:22-92` | Reads `wired()`, `quoteRegistry()`, `IdentityClaims.portal()`, `LineControl.launchesPaused()`, `previewTerms`, `predictToken`, `isReserved`, and for IDENTITY payouts `isProvider` and `migratedTo` (spec §8.1), and `isQuoteSymbol` | Port; add the dev-lock checks of main §2.1. `predictToken`'s first argument is the **address key** (the permit signer; the sending wallet for a `launch`), never the payout wallet (main §2.1, §3.1 item 1; AF-120) |
| `lib/portal9Execution.ts:8-14` | Gas ceiling `min(15,000,000, block gas limit / 2)` | Port. It still covers the dev-lock launch (≤ 13,277,446; spec §0.22 C), and the Zap floor of 2,300,000 for every Zap call, buys included (DR-C-95; spec §1.7), sits under it |
| `lib/portal9Execution.ts:20-44` | Simulates the **signed** `launchWithPermit` from the sending wallet (`relayer` = the user's `sender`, `lib/portal9LaunchSubmit.ts:156`): estimate under the ceiling, then `eth_call`, which must return the predicted token | Port (DR-S-15: the user's own wallet sends; no Argus relayer). **The same entry point** (main §3.1 item 5; run C6): the simulated call is the sent call, byte for byte; a contract wallet's `launch` (main §2.1) is simulated as `launch(p)` from that wallet, never as a `launchWithPermit`, and the predicted token is keyed on the address key (AF-120) |
| `lib/portal9LaunchReview.ts:32`, `:72`, `:285`, `:302` | The decoded launch preview (DR-S-21): `LAUNCH_TUPLE` from the ABI, `encodePortal9LaunchParams`, compare alloc and `minTokensOut` | Port; **add the four `devLock` fields** to the decoded preview and the comparison |
| `lib/portal9LaunchSubmit.ts:59-64`, `:160-173` | Sends `launchWithPermit` from the connected wallet; `PORTAL9_LAUNCH_ENABLED` | Port; new selector |
| `lib/fixtures/ArgusV6Portal.site.abi.json` | The Portal ABI the launch path uses (`launch`, `launchWithPermit`, `previewTerms`, `isReserved`, `launches`, `lineControl`, `predictToken`, `quoteRegistry`, `wired`) | **Replace** with the regenerated ABI (main §5). This one has `uint16[5]` and no `devLock` |

## B.2 The getLogs split (§3.2)

| Path | What it does | Port / change |
|---|---|---|
| `lib/portal9EventIndexer.ts:28-33` | `MAX_BLOCKS` 9,000 (Arc documents 10,000; spec §8.5), default page 2,000, `REORG_MARGIN` 32, `MAX_RESULTS` 20,000 (spec §8.5), `PORTAL9_EVENT_ADDRESS_CHUNK` 500 | Port |
| `lib/portal9EventIndexer.ts:186-199` | One getLogs per page; a range refusal throws "lower PORTAL9_EVENTS_PAGE_BLOCKS"; a page that reaches 20,000 results throws. There is **no automatic bisection or retry** | Port |
| `lib/portal9EventIndexer.ts:241-262` | Two queries per page: (1) the singletons by address; (2) launch parts and baskets by **topic only**. If (2) hits the cap or is refused, it falls back to the same topics filtered by address, in chunks of 500 (audit IX-M4, IX-R2-4). Only a capped answer from Argus's own emitters refuses the page | Port. The vault is a singleton, so it goes in query (1) |
| `lib/portal9EventIndexer.ts:288-299` (`portal9IsLogRangeLimit`) | A range-limit error is -32005 or `LimitExceededRpcError`; or -32602 / -32000 / unknown / HTTP 400 / 413 whose message matches `/range\|more than\|too many\|limit\|exceed\|too large\|size/i`, but not "header not found" | Port |
| `lib/portal9Indexer.ts:8-10`, `lib/portal9ExecutorIndexer.ts:31-33`, `lib/portal9LaunchCompanions.ts:13-15` | The same page constants in the launch, executor and companion runners | Port |
| `tools/portal9-indexer/events.ts:22-24`; `tools/portal9-service/config.ts:83-85` | `PORTAL9_EVENTS_PAGE_BLOCKS` 1–9,000; `PORTAL9_INDEX_MAX_PAGES` default 100 (1–1,000) | Port |
| `lib/portal9IndexHalt.ts:186-210` | Anchor and reorg checks (DR-S-05: a reorg behind the checkpoint halts; no rewind) | Port with DR-S-01…05 |

## B.3 The claim monitor (§3.3)

| Path | What it does | Port / change |
|---|---|---|
| `lib/portal9ClaimMonitor.ts:42-64` | Signer state: `claimsEnabled = wired && !paused && threshold ≥ 2 && signers ≥ threshold` | Port |
| `lib/portal9ClaimMonitor.ts:166-178` | The eight rules: `claim-without-identity-setup`, `claim-without-signer-setup`, `change-near-claim`, `amount-mismatch`, `payment-without-claim`, `duplicate-claim`, `large-claim`, `signer-log-unmatched` (DR-S-09) | Port. **Change (AF-34):** add `fresh-recipient-claim` (medium), `fresh-recipient-burst` (critical, 3 identities in any 3,600 s window, looked for both ways around each fresh claim: the keeper's rule, `849dc8d1`) and `cold-key-claim` (high), on the scale low < medium < high < critical; post every anomaly to the keeper's webhook through the site's own server-only copy of the webhook file (main §3.3 (b), (d)) |
| `lib/portal9ClaimMonitor.ts:200-206`, `:222-226` | Change window default 600,000 blocks, cap 1,000,000 (DR-S-11); `PORTAL9_CLAIM_LARGE_THRESHOLD_QUOTE_<quote>` raw units, the old prefix a config error (DR-S-10) | Port |
| `lib/portal9ClaimMonitor.ts:240-242` | The changes watched near a claim: registry `PayoutReassigned`, `PayoutMigrated`, `PayoutChangeApproved`, `PayoutRecovered`, `ClosedPayoutRecovered`, `CtoApplied`, `CreatorOfRecordChanged`; signer `SignerSetChanged`, `SignerPaused`, `ProviderAdded` | Port (after D1, `CtoApplied` cannot occur on an IDENTITY launch; harmless) |
| `lib/portal9ClaimMonitor.ts:324-411` | Per-claim checks and severities (high: signer setup, identity setup, migrated key, amount mismatch, payment without claim; medium: large, change near claim, duplicate; low: zero-amount identity setup) | Port |
| `lib/portal9ClaimApi.ts:89-90`, `:135-139` | `GET /api/portal9/claims/anomalies` reports `rules[].enabled` and `reconciliation: {enabled: false}`; an external poller advances to `judged.throughBlock` (DR-S-09) | Port with DR-S-12 / DR-S-13 access rules. **Change (AF-97):** the bearer is `PORTAL9_CLAIM_ANOMALIES_TOKEN`, not `PORTAL9_CLAIM_MONITOR_TOKEN` (main §3.7) |

## B.4 Signer-log reconciliation (§3.4)

| Path | What it does | Port / change |
|---|---|---|
| `lib/portal9SignerLogs.ts:15-25`, `:38-57` | The log entry `{service, signer, claim {provider, subject, recipient, tokens, nonce, expiry}, digest, signedAt}`, with a strict parser | Port |
| `lib/portal9SignerLogs.ts:35` | `PORTAL9_SIGNER_LOG_SOURCE = null`: off (DR-S-08) | Port as off until the three signing services supply the logs (G4 closed, AF-01) |
| `lib/portal9SignerLogs.ts:60-95` (`reconcilePortal9SignerLogs`) | Threshold ≥ 2. Each digest is recomputed (`portal9ClaimDigest`), and bad ones are dropped and counted. Each `Claimed` needs ≥ threshold distinct signer **addresses** that logged a claim with its provider, subject and recipient listing the token; otherwise a high `signer-log-unmatched`. Its own stated limits (`:62-65`): the digest is a public hash, not a signature; `Claimed` has no nonce, so one log entry vouches for later claims | Port; close the stated limits before enabling |
| `lib/fixtures/portal9SignerLog.fixture.json`; `app/portal9/claims/monitor/page.tsx:55` | Fixture; operator page | Port |

## B.5 DR-S-06, DR-S-27, DR-OPS-27 (§3.5–§3.7)

| Item | Path | Port / change |
|---|---|---|
| DR-S-06 | `lib/portal9EventCatalog.ts:59-200` (the per-role event lists), `:214` (`PORTAL9_EVENT_PAIR_COUNT`); `lib/portal9EventIndexer.ts:10` ("106 pairs over 18 contracts"); `lib/portal9EventCatalog.test.ts:21` pins the catalog to `../../contracts-portal9/src`, the ref's pre-lane-removal copy | **Change**: regenerate from the new ABIs (main §1.8); pin it to the regenerated ABIs, not to a sibling source tree |
| DR-S-27 | `app/create/portal9/Portal9LaunchForm.tsx:80` (`minTokens` "0", Funds L2); `next.config.js:5`, `:18` (CSP `'unsafe-inline'`); `PORTAL9_SITE_PRE_HANDOFF_AUDIT_2026-10-06.md` §4 | **Change (AF-95):** fix four in the port: `minTokensOut` = the quote less slippage, with or without a dev lock (AF-36, main §2.1); CSP with nonces, no `'unsafe-inline'`; HSTS on; no WalletConnect dependency (`package.json:23`, `:30`), so no `ws` High. Carry the other three as known Lows (main §3.6) |
| DR-OPS-27 | `tools/portal9-service/config.ts:72-87` (interval 60 s, 5–3,600, ≤ ⅓ max age; backoff 5 s → 300 s; timeout 600 s; grace 10 s; 100 pages); `tools/portal9-service/supervisor.ts:110`; `app/api/portal9/service-health/route.ts:10-16` (bearer, 200 / 503); `railway.json` (`startCommand`, `healthcheckPath "/"`); `DEPLOYING.md:258` (`RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`) | Port only if the port runs the indexers the same way (Railway, one volume: DR-OPS-26). It is Railway-specific. **Change (AF-97):** service health's detail is behind `PORTAL9_SERVICE_HEALTH_TOKEN`; without it, the public status code only (200 or 503, no body), cached for a few seconds (main §3.7) |

## B.6 Addresses and configuration in PR #144

- Per-request environment (`DEPLOYING.md:171-199`, the list at `:180-189`): `NEXT_PUBLIC_PORTAL9_ADDRESS`,
  `NEXT_PUBLIC_PORTAL9_TOKEN_FACTORY`, `NEXT_PUBLIC_PORTAL9_HOOK_FACTORY`, `NEXT_PUBLIC_PORTAL9_IDENTITY_CLAIMS`,
  `NEXT_PUBLIC_PORTAL9_QUOTE_REGISTRY`, `NEXT_PUBLIC_PORTAL9_LAUNCH_MATH` (unset = signing off),
  `NEXT_PUBLIC_PORTAL9_CREATOR_REGISTRY_ADDRESS`, `NEXT_PUBLIC_PORTAL9_EXECUTOR_ADDRESS`,
  `NEXT_PUBLIC_PORTAL9_TAKEOVER_DESK_ADDRESS`, `NEXT_PUBLIC_PORTAL9_ZAP_ADDRESS`. **There is no vault variable**, so one
  must be added: `NEXT_PUBLIC_PORTAL9_VESTING_VAULT_ADDRESS` (a proposed name in the same pattern; Potato may rename
  it; main §5 "The inputs this spec describes, by name", §7 X15).
  **Change (AF-31, AF-32, AF-86 (`P9_AUDIT_FINAL_CHANGES.md` §4.9)):** `NEXT_PUBLIC_PORTAL9_ADDRESS` must equal the manifest's `.portal.address`, whose
  code hash is checked (main §5); a bundle with any other address is refused. The RPC overrides
  (`NEXT_PUBLIC_ARC_RPC_URL`, `ARC_RPC_URL`) take official Arc hosts only, or the pinned paid-node host (main §5
  "Endpoints").
  (The Zap: every Zap call, buys included, is sent with at least 2,300,000 gas, `PORTAL9_ZAP_MIN_GAS`, DR-C-95; spec §1.7.)
- The indexer manifest (`PORTAL9_DEPLOYMENT_MANIFEST_JSON` or `PORTAL9_DEPLOYMENT_MANIFEST`) is parsed in
  `lib/portal9EventIndexer.ts:46-60`: `.portal.address`, `.line.<Name>`, and a **required `.lockVault`** (`:59`). The
  regenerated manifest has `.line.VestingVault` and no `lockVault`, which the line's tools refuse (`docs/portal9/V5.md`
  §2.3). See main §7.
- Hard-coded: USDC `0x3600000000000000000000000000000000000000` (`lib/portal9Authorization.ts:9`), Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`
  (`lib/portal9Permit2.ts:7`; the same constant as `src/libraries/ArgusV6LaunchMath.sol:97`).
- Feature flags (DR-S-20): `PORTAL9_LAUNCH_ENABLED`, `PORTAL9_TRADING_ENABLED`, `PORTAL9_CLAIMS_ENABLED`,
  `PORTAL9_CLAIM_MONITOR_PAGE`, all off by default.

## B.7 The trade path (main §1.7, §3.1; AF-35, AF-37)

| Path | What it does | Port / change |
|---|---|---|
| `lib/portal9Trade.ts:116-167` (`loadPortal9Market`) | Reads the launch record, the pool key, `bonded`, the quote kind (basket or USD); refuses unless the Portal's `universalRouter()` is the site's (`:140`) | Port. The site's router is Arc's Universal Router, `0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1`: the deploy config's `addresses.universalRouter` (`docs/portal9/deploy/portal9-deploy-config.json:144` on `portal9/audit-final-1`, read at `3fe7f7b7`), the Portal's immutable `universalRouter()` (main §5 "The chain and Arc's fixed addresses"); chain ID 5042 |
| `lib/portal9Trade.ts:18-31` (header), `:347` (`previewPortal9Swap`), `:326-331` (`probePortal9Swap`) | A buy or sell through Arc's Universal Router: `V4_SWAP` with `SWAP_EXACT_IN_SINGLE`, `SETTLE_ALL`, `TAKE_ALL`, paid through Permit2; the quote is probed with `eth_call` before any Permit2 pull, so quoting needs no allowance | Port. **Change (AF-37):** the site builds the route itself, one or two hops, with the Portal 9 pool first or last; it never hands a launch-pool trade to an aggregator (main §1.7) |
| `lib/portal9Trade.ts:52-54`, `:272-281` | Slippage 0.1–10%, default 1% (DR-S-17); `portal9MinOut` = out less slippage | Port. The opening buy's `minTokensOut` follows the same rule (main §2.1 item 3; AF-36) |
| `lib/portal9Trade.ts:412-420` (`portal9Erc20Approval`, `portal9SwapApprovals`), `:526` (`submitPortal9Approval`) | The exact-amount ERC-20 approval to Permit2, then the Permit2 allowance to the router, expiring after 1,800 s (`:48-49`) | Port. The launch form needs the same approval step (main §3.1 item 3; AF-35) |
| `lib/portal9Trade.ts:389-398`, `:401` (`portal9GasLimit`) | Gas = `estimate × 12/10 +` headroom 660,000 on an unbonded non-USD launch, under the launch ceiling | **Change:** headroom 804,000, a named value (main §1.7, X8) |
| `lib/portal9Trade.ts:466` (`planPortal9Swap`), `:513` (`submitPortal9Trade`), `:560` (`confirmPortal9Swap`) | Fresh-preview check (60 s, `:51`), send from the connected wallet, receipt | Port |
| `lib/portal9Zap.ts:81` (`loadPortal9Basket`), `:250` (`portal9ZapBuyLegs`), `:276`, `:301` (estimates), `:372` (`portal9ZapApprovals`), `:428` (`planPortal9Zap`) | The Zap path for basket-quoted launches: per-leg minimums, approvals, plan | Port. **Change (DR-C-95; AF-37):** every Zap call, buys included, carries gas `max(estimate × 12/10 + headroom, PORTAL9_ZAP_MIN_GAS)`, 2,300,000; `:455` uses the ordinary formula today. Each Zap call is simulated through the exact function and arguments that will be sent (main §3.1 item 5; run C6) |
| `app/portal9/token/[address]/TradeControls.tsx` | The trade panel | Port; the protocol-fee disclosure (main §4, X9, X16) |
| `lib/swap.ts:583-672` (`encodeV4ExactInSwap`) | The one-hop encoder (`0x060c0f`) | Port for a holder of the quote. **Add (run C9, main §2.6.5):** the two-hop encoder (`0x070c0f`, `SWAP_EXACT_IN`) for USDC ↔ a v4 quote ↔ the launch; none for a native-counter leg |
