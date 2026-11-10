#!/usr/bin/env python3
"""Portal 9 deploy config (spec v2.18 §0 item 10b, §0.10): measure every R-QR-4 price pool on Arc and derive the values
the spec leaves to the builder, with the rules M approved in v2.18 §0.10: per pool `twapWindow` and `minLiquidity`, per quote `minCrankRaw`, the standard baskets'
unit amounts. READ-ONLY: eth_call / eth_getLogs / eth_getBlockByNumber / eth_getStorageAt / eth_getCode only (rpc.py refuses
anything else). Nothing is signed or sent.

Usage (from the repo root; Python 3 standard library only):

    python3 tools/deploy-config/measure.py                         # pin 23,926,200 + current head, print summary
    python3 tools/deploy-config/measure.py --write                 # ... and (re)write the config JSON
    python3 tools/deploy-config/measure.py --block 24500000        # P7: propose from another block
    python3 tools/deploy-config/measure.py --no-head               # pin only
    python3 tools/deploy-config/measure.py --safe-only --write     # only the safeChecks block (IA-R3b), nothing else
    python3 tools/deploy-config/measure.py --config <path> ...     # IA-R3d 2: read and write another config file
    python3 tools/deploy-config/measure.py --no-enumerate          # run A12: skip the factory enumeration (smoke runs)

Factory enumeration (run A12, M 2026-10-25): for every token quote the run enumerates EVERY QUOTE/USDC pool the venues
hold at the measuring block (Uniswap v3: getPool at every fee tier feeAmountTickSpacing enables; Aero Lite: getPool at
every tickSpacings() value; Uniswap v4: the hookless pools from the PoolManager's Initialize logs, kept in
docs/portal9/deploy/portal9-v4-pools.json with an incremental cursor so a re-run scans only new blocks), scores each with
measure() and propose(), and prints a per-quote admission table (`admission` in the measurements file). A pool with
cardinality <= 1, no initialized observation, zero liquidity, or an observation history under the 600 s window floor is
"not eligible", never a crash. ROUTES stays the committed selection: enumeration never changes a route by itself (the
operator chooses, runbook 6.5), and the run fails if a ROUTES pool is not among the enumerated live pools.

A HAND-RUN TOOL (v2.24 §0.16, IA-0 Q2), like tools/p4b-crank-replay, tools/portal8-baseline and tools/v4-pin (v2.23
§0.15 R16d Q4): CI and `make` never run it. Its RPCs (Tooling D1 I9a, M 2026-10-08): ARC_RPC_URL first if set, then
Arc's official https://rpc.mainnet.arc.io, nothing else (rpc.py refuses any other; AF-107: dRPC retired, M 2026-10-16);
a 429 backs off and retries the same endpoint, only a 5xx / network error moves on. The fork tests read ARC_RPC_URL
only (test/arc/ArcForkRpc.sol) and fail without it.

Env: ARC_RPC_URL (optional; tried first). Cache: $TMPDIR/portal9-deploy-config-cache (a re-run at the same block makes
no requests). The method, every model assumption and its limits: tools/deploy-config/README.md.

Run A18 item 8 (the official host's limits, run A16b): the RPC is read serially, one request a second by default
(`--max-rps`), and every eth_getLogs SENT covers at most 2,000 blocks (`--log-range`) and one address
(`--log-addresses`); measure.py still asks its 10,000-block, multi-address chunks (so a run from the cache hits the same
keys), and rpc.py splits a question it has not answered before into compliant queries and merges the answers in
chain order. Any failure that is not an answer backs off exponentially to a 10-minute cap. The paid node accepts more
(runbook §3.2: `--max-rps 20 --log-range 10000 --log-addresses 0`).
"""
import argparse
import json
import math
import os
import statistics
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rpc import OFFICIAL_ENDPOINTS, Rpc, RpcError, add_rpc_args, keccak256, rpc_arg, rpc_kwargs, selector, topic  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONFIG_PATH = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-deploy-config.json")
PIN_BLOCK = 23_926_200
CHAIN_ID = 5042

# ---------------------------------------------------------------- policy knobs (the proposal's rules; README §Rules)
TARGET_COST_USD = 10_000  # moving the price over the window must cost more than this
MOVE_BPS = 500  # the reference manipulation: hold the quote's price 5% off for the whole window
MIN_LIQ_FRACTION = 0.25  # v2.18 Q1: minLiquidity = 25% of the 7-day time-weighted median L, every pool, capped below
HEADROOM_FLAG = 1.5  # flag a pool whose current (or harmonic-over-window) L is under 1.5x its floor
WINDOW_FLOOR_S = 600  # never propose a shorter window (the P1a-P2b tested value; ~ the bond's 1,200-block interval)
WINDOW_STEP_S = 60  # windows are whole minutes
HISTORY_DAYS = 7
# rpc.mainnet.arc.io serves 10,000-block eth_getLogs ranges (measured 2026-10-25, run A11; it served 1,000 on 2026-10-10 and
# this was 1,000 until run A12). Chunks are aligned to multiples of it, so the pin and the head share the cache. A range the
# host refuses as too large is halved on the fly (_logs_split).
LOG_CHUNK = 10_000
MIN_CRANK_USD = 1  # §0 item 12 / R-QR-1: ~$1 of the quote
BASKET_USD_EACH = 0.5  # standard baskets: $0.50 of each constituent per whole basket (a $1 basket at the pin)

# ---------------------------------------------------------------- the Safe (IA3-005, v2.24 §0.16; IA-R3b Q1)
# The deploy gate and the checker refuse unless addresses.safe is a proxy of one of these (slot 0) and its VERSION() is
# the one recorded here for that singleton. M's IA-R3b Q1 answer admits Safe v1.4.1 AND v1.5.0, plain and L2; the gate
# also compiles in that version set, so a config listing any other version is refused. measure_safe() reads each
# singleton's VERSION() and runtime code on Arc and refuses unless VERSION() matches and keccak256(code) equals the
# canonical deployment's codeHash in safe-global/safe-deployments (src/assets/v1.4.1|v1.5.0/safe{,_l2}.json), so the
# config records what Arc serves at the proposal block, not what the documentation says.
# (name, address, VERSION(), runtime code hash)
SAFE_SINGLETONS = [
    ("Safe", "0x41675C099F32341bf84BFc5382aF534df5C7461a", "1.4.1",
     "0x1fe2df852ba3299d6534ef416eefa406e56ced995bca886ab7a553e6d0c5e1c4"),
    ("SafeL2", "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762", "1.4.1",
     "0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff"),
    ("Safe", "0xFf51A5898e281Db6DfC7855790607438dF2ca44b", "1.5.0",
     "0xdda019cbd7c867a533a2a86e5c53434fdc50b13122b5a5ddb4a8df61b31c20f2"),
    ("SafeL2", "0xEdd160fEBBD92E350D4D398fb636302fccd67C7e", "1.5.0",
     "0x180193227186ccb85316c94db1f0d156ed932b14712cfaac78901899178572dc"),
]
# IA-R3b Q2: the fallback handler is zero or the CompatibilityFallbackHandler of the Safe's version. They answer no
# VERSION(), so each is identified by its runtime code hash: the canonical deployment's in safe-deployments
# (src/assets/v1.4.1|v1.5.0/compatibility_fallback_handler.json).
SAFE_FALLBACK_HANDLERS = [
    ("CompatibilityFallbackHandler", "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99", "1.4.1",
     "0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9"),
    ("CompatibilityFallbackHandler", "0x3EfCBb83A4A7AfcB4F68D501E2c2203a38be77f4", "1.5.0",
     "0x3c6a85bcf7b563daa624b884b4e9a1b9fa5371edde7be945d998071a48f28bbc"),
]
SAFE_VERSIONS = ("1.4.1", "1.5.0")  # must equal the gate's compiled-in set (Portal9DeployBase._safeVersionAdmitted)
# IA-F3 (IA-V-A V-A-02): the gate also requires the Safe's OWN runtime code to be its version's SafeProxy.
# safe-deployments records no proxy code hash, only each SafeProxyFactory's (src/assets/v1.4.1|v1.5.0/
# safe_proxy_factory.json, canonical codeHash; chain 5042 is listed "canonical" for both). So measure_safe() ties the
# proxy hash to safe-deployments through the factory: (1) the factory on Arc has the canonical codeHash; (2) the runtime
# its proxyCreationCode() deploys (an eth_call contract creation, nothing sent), with each of the version's singletons
# as the constructor argument; (3) the code of real proxies that factory created on Arc (SAFE_PROXY_SAMPLES; each one's
# ProxyCreation log re-read). All must give one hash per version.
# (version, SafeProxyFactory, its canonical codeHash in safe-deployments)
SAFE_PROXY_FACTORIES = [
    ("1.4.1", "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67",
     "0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317"),
    ("1.5.0", "0x14F2982D601c9458F93bd70B218933A6f8165e7b",
     "0x967dae4cda22b0c9ef7f31b010bdc1ceb0af9904b0c3dc060b5302e4c18a4529"),
]
# IA-F3b: the canonical SafeToL2Setup of each version (safe-deployments src/assets/v1.4.1|v1.5.0/safe_to_l2_setup.json;
# chain 5042 listed "canonical" for both, fetched 2026-10-05). The Safe UI creates a Safe on the plain singleton with
# setup's (to, data) = (SafeToL2Setup, setupToL2(<that version's SafeL2>)), which moves slot 0 to SafeL2 (9 of the 13
# SAFE_PROXY_SAMPLES; tools/deploy-config/safe_creation.py --samples). safe_creation.py admits exactly that delegatecall
# target, besides none; measure_safe() requires its code hash on Arc to be the canonical one.
# (version, SafeToL2Setup, its canonical codeHash in safe-deployments)
SAFE_TO_L2_SETUPS = [
    ("1.4.1", "0xBD89A1CE4DDe368FFAB0eC35506eEcE0b1fFdc54",
     "0x2f25df28caf984366ee584e13241707e85dcd5a6ea0c14267928dafc1fd6274b"),
    ("1.5.0", "0x900C7589200010D6C6eCaaE5B06EBe653bc2D82a",
     "0xf6034d841bcbff8912aa55526b0f1609212536aaf60bb16f5e8a269a4ab38f18"),
]
# Real Safe proxies on Arc, found by scanning each factory's ProxyCreation / ProxyCreationL2 logs back from block
# 24,429,489 (IA-F3, 2026-10-05; 446 chunks of 1,000 blocks, down to 23,983,489): every proxy found. All postdate the
# 23,926,200 pin, so each is read at max(--block, its creation block); SafeProxy's runtime has no SELFDESTRUCT and no
# upgrade path, so its code cannot change after creation. Most were created on the Safe singleton and hold SafeL2 in
# slot 0, moved there by setup's delegatecall to SAFE_TO_L2_SETUPS (IA-F3b: decoded from each creation transaction by
# safe_creation.py --samples).
# (version, proxy, creation block)
SAFE_PROXY_SAMPLES = [
    ("1.4.1", "0x602b3617b56f43b99a53d164cc476f48376267e2", 24_389_810),  # Safe at creation, SafeL2 in slot 0
    ("1.4.1", "0x3c84978a2427c4056ea67265ab5e6e34d910cb0c", 24_196_100),  # SafeL2
    ("1.4.1", "0x8798245d1606712828731a238e5414eefbbbb59c", 23_984_392),  # SafeL2
    ("1.4.1", "0x544ebf74b3c00b5db21e365b5258a589451529e4", 23_984_396),  # SafeL2
    ("1.5.0", "0x9f1e49735b43af3ff923d186c57b3b43bc980768", 24_424_743),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x629513efef94b9e8c241b85dbd23a276ad9f8c66", 24_392_241),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0xc8790966c69b0c69839f0b394a03c3dd2b995ecb", 24_391_485),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x2d79174325d5b6560b3dfa640cccca37347003ef", 24_382_158),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x5905ef0d67cf4d3401623dcc9456e50dcfdc3652", 24_379_577),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x72bb8416eefe38fe76a4568ed826359ac5253db1", 24_373_084),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x54030de9e5ac2de5e9d1e073a914b527a314c7d3", 24_249_203),  # Safe at creation, SafeL2 in slot 0
    ("1.5.0", "0x81d228d042fe451e9b0fe63ad782d4f30f2f3259", 24_103_208),  # SafeL2
    ("1.5.0", "0x83c0608f4695e82b6658757f9a0b658001a73a73", 24_044_619),  # Safe
]

# ---------------------------------------------------------------- addresses (spec §6.8 R-QR-3 / R-QR-4, §6.7 R-LC-3)
USDC = "0x3600000000000000000000000000000000000000"
POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
UNI_V3_FACTORY = "0xf0db7b58379503491d857dB50AC9ece64c653918"
AERO_LITE_FACTORY = "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"
# Run A18 (M's run-A18 brief, 2026-10-27; AF-255): Aero's full-launch CL factory (Slipstream v1.1.0, created at block
# 27,050,844). A KNOWN venue of the AERO_LITE_TWAP kind (its pools are read by the same ArgusV6AeroLiteTwapReader), but
# a POST-DEPLOY one: never in bundle 1's priceVenues and never in ROUTES; the Safe approves it after the deploy (runbook
# 6.7, M's decision). Its pins (code hashes, pool implementation, tick spacings): arc_constants.py KNOWN_VENUES.
AERO_CL_FACTORY = "0x7F83235643181E440433400a027618Cd50879751"
UNI_V2_FACTORY = "0x89e5db8b5aa49aa85ac63f691524311aeb649eba"
ARGUS_TOKEN = "0xeCe5cA8bf9220718E5727754026757512212cb3c"

QUOTES = {  # symbol -> (address, decimals are read live)
    "USDC": USDC,
    "EURC": "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1",
    "cirBTC": "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0",
    "XAUM": "0x178b01f61CBeA1D2a5581Fe1621Be607835EC349",
    "WETH": "0x128cC466B61f542da60c70e3aA11c10e19B84EDB",
    "ARGUS": ARGUS_TOKEN,
    "GBPA": "0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b",
}
QUOTE_ORDER = ["USDC", "EURC", "cirBTC", "XAUM", "WETH", "ARGUS", "GBPA"]  # §10 step 4's order
# Tooling D1 I2 (M's ruling 2026-10-07): all seven quotes were admitted at deploy. The v2.18 Q2 / Q3 exclusions of XAUM
# and GBPA (the $10k window test and the trade-count test) no longer gate admission; the window heuristic below still
# proposes windows and only FLAGS a pool whose ceiling does not reach TARGET_COST_USD (advisory, never a refusal).
# Run A12 (M's ruling 2026-10-25, reversing I2 for WETH only): WETH is NOT admitted at deploy. Run A11 (read-only, head
# block 27,832,504) measured its only pool, the Aero Lite WETH/USDC pool below, at 0.743x its committed liquidity floor,
# so priceUsd(WETH) is not ok, and no second WETH/USDC pool qualified on any venue. WETH stays a known quote with its
# route measured (admitAtDeploy false, notAdmittedReason below); the Safe admits it later (runbook 6.4) once a
# read-only re-measure shows the pool passes R-QR-4 with at least HEADROOM_FLAG headroom.
# Run A17 (M's ruling 2026-10-27): GBPA is NOT admitted at deploy either. Aero fully launched on Arc on 2026-10-21 with
# a new CL factory (0x7F83..., Slipstream v1.1.0) and GBPA's liquidity left its Aero Lite route pool for a pool there
# (runs A16 / A16b). GBPA stays a known quote with its route measured, like WETH; it has no basket.
NOT_AT_DEPLOY = {
    "WETH": "M, 2026-10-25 (run A12): its only pool, Aero Lite 0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC, was at 0.743x "
            "its committed liquidity floor at block 27,832,504 (run A11), so priceUsd(WETH) is not ok, and no second "
            "WETH/USDC pool qualifies on any venue; the Safe admits WETH later (runbook 6.4) once a re-measure shows the "
            "pool passes R-QR-4 with at least 1.5x headroom",
    "GBPA": "M, 2026-10-27 (run A17): its only route pool, Aero Lite 0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE, held "
            "about $17 (0.000263x its committed liquidity floor) at block 28,070,266 (run A16b), so priceUsd(GBPA) is "
            "not ok: its liquidity moved to Aero's full-launch CL factory 0x7F83235643181E440433400a027618Cd50879751 "
            "(pool 0xF343caBe8bF938a7E413824CAea37bFD7aFA9708, about $161k, one manager-run position burned and "
            "re-minted every few blocks, dust before block 27,957,486; harmonic liquidity 0.107x the committed floor "
            "over 840 s and 0.0017x over 86,400 s), a venue the registry cannot price from until the Safe approves it "
            "(run A18); the Safe admits GBPA later (runbook 6.4) once a pool on an approved venue has at least 7 days "
            "of history not dominated by one rebalancing position and passes R-QR-4 with at least 1.5x headroom",
}
# R-QR-4 routes. Two-pool band: R-QR-3 "0.25% for cirBTC". Tooling D1 (PRICE-1, M's ruling 2026-10-08): EURC and ARGUS
# are TWAP-only (one pool, band 0, as setPricePools requires for one pool); their v4 spot cross-checks (SPEC_V4_IDS) are
# no longer routes. Runbook rule: never add a v4 route next to two TWAPs.
# Run A12 (M's ruling 2026-10-25, reversing PRICE-1 for EURC only): EURC gets a second TWAP pool, the Uniswap v3 fee-500
# EURC/USDC pool (UNI_V3_FACTORY.getPool(EURC, USDC, 500), read 2026-10-25; it had code and cardinality 1,000 at the pin
# block, window ceiling 999 s), with maxDeviationBps 25. The Aero Lite pool stays primary (first). Run A11 measured the v3
# pool at $76k TVL, passing admission, and the two pools agreeing within 9 bps over 7 days. ARGUS stays TWAP-only. The
# rule "never a v4 route next to two TWAPs" still holds (test_arc_constants.py checks every route).
# Run A17 (M's ruling 2026-10-27): EURC prices from the Uniswap v3 fee-500 pool ALONE (band 0, as setPricePools requires
# for one pool); the Aero Lite pool is no longer a route pool. Run A16b (head 28,070,266) measured the Aero Lite pool at
# 0.044x its committed floor ($29k, under R-QR-4's $30,000) as liquidity moved to Aero's new CL factory 0x7F83... (not an
# approved venue), and the v3 pool at 17.4x ($97k). The registry still priced EURC from the v3 pool, but its bond refresh
# reads pricePools[0] only (ArgusV6QuoteRegistry _refreshBond), so EURC's bond refresh and bUSDC-EURC's basket bond
# failed while the primary was under its floor. The v3 pool had code and cardinality 1,000 at the pin (run A12), so the
# committed config is re-measured at the pin as before. EURC becomes a one-pool quote (the keeper's TWAP guard covers it
# with its own second venue, keeper run B14). PRICE-1 and "never a v4 route next to two TWAPs" stand.
ROUTES = {
    "WETH": {"pools": [("AERO", "0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC")], "maxDeviationBps": 0},
    "EURC": {"pools": [("V3", "0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1")], "maxDeviationBps": 0},
    "cirBTC": {"pools": [("V3", "0x82916bee18fCEF517B26C72d7Cb5F13694E1dB41"),
                         ("AERO", "0xd945cAEe4635BcD7FB8A9fA74dC1D0c4C1472782")], "maxDeviationBps": 25},
    "ARGUS": {"pools": [("V3", "0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02")], "maxDeviationBps": 0},
    "XAUM": {"pools": [("V3", "0x5E82892d361A6C680027A97da2280064B8FC8A52")], "maxDeviationBps": 0},
    "GBPA": {"pools": [("AERO", "0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE")], "maxDeviationBps": 0},
}
# The spec's v4 pool ids (R-QR-3 cross-checks). Since PRICE-1 no route uses them; kept for a v4 route's id check.
SPEC_V4_IDS = {"EURC": "0xeb0fd02fb8044d5514fb6e165ee134fd547eff0378bb33b76f4b81d8b03bd1ae",
               "ARGUS": "0xb3f441e8871840ecfcb284e5cbb5b9c21a50e961e1c50109bdced25e429f00cc"}
VENUE = {"V3": ("UNI_V3_TWAP", UNI_V3_FACTORY), "AERO": ("AERO_LITE_TWAP", AERO_LITE_FACTORY),
         "V4": ("UNI_V4_SPOT", POOL_MANAGER)}
# Run A18: VENUE is the DEPLOY venues (bundle 1's priceVenues, the only venues a ROUTES pool may name). The POST-DEPLOY
# venues are known to the tooling (enumerated, measured, shown in the admission table) but approved only after the
# deploy by a Safe batch (runbook 6.7); a pool on one is never a deploy route (route_venue_problems).
POST_DEPLOY_VENUE = {"AERO_CL": ("AERO_LITE_TWAP", AERO_CL_FACTORY)}
ALL_VENUES = {**VENUE, **POST_DEPLOY_VENUE}
FLAG_FEE_ON_TRANSFER = 2  # ArgusV6QuoteRegistry.FLAG_FEE_ON_TRANSFER; ARGUS is admitted by name (R-QR-6)
# v2.18 Q4: the v1 standard baskets are USDC/EURC and USDC/ARGUS only, each $1 at the measuring block (0.5 + 0.5).
STANDARD_BASKETS = [("USDC/EURC 50/50", "bUSDC-EURC", ["USDC", "EURC"]),
                    ("USDC/ARGUS 50/50", "bUSDC-ARGUS", ["USDC", "ARGUS"])]

# ---------------------------------------------------------------- factory enumeration (run A12, M 2026-10-25)
# Uniswap v3: the fee tiers probed through `feeAmountTickSpacing(fee)` (0 = the tier is not enabled on this factory; Arc's
# factory enables 100 / 1, 500 / 10, 3000 / 60, 10000 / 200, read 2026-10-25). Aero Lite: every `tickSpacings()` value.
V3_FEE_TIERS = (100, 500, 3_000, 10_000)
# The PoolManager's first block with code (eth_getCode binary search, 2026-10-25): the v4 Initialize scan starts here
# once; later runs continue from the index file's cursor.
POOL_MANAGER_FROM_BLOCK = 1_948_056
V4_POOL_INDEX_PATH = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-v4-pools.json")
# R-QR-4's admission measure: the spec's $30,000-$50,000 pool balances. A pool below the lower figure is "not eligible"
# in the admission table (advisory: a ROUTES pool below it is flagged, never refused; M rules on routes).
TVL_FLOOR_USD = 30_000
# Run A18 item 4 (M's brief, 2026-10-27): a pool whose liquidity is one position cycled in and out (GBPA's pool on Aero's
# 0x7F83, run A16b) must never be admitted. Three rules, each measured per pool from the same 7-day history (README
# "Rules", rule 7): (a) the pool existed for the whole history (code at its first block: A18_HISTORY_DAYS = the history,
# 7 days); (b) the 7-day minimum of the window's harmonic-mean liquidity (harmonicMinAtWindow7d) is at least
# A18_HARMONIC_MIN_OVER_FLOOR x the proposed floor (M's rule: above the floor, no stretch at near zero); (c) the
# liquidity-weighted share of in-range liquidity held by the largest single position opened in the window (a position
# = the pool's own key: Mint / Burn owner, lower and upper tick) is at most A18_MAX_POSITION_SHARE. They are ADVISORY
# (`a18Rules` in the table, never part of `eligible`). Run D3 (T5; AF-315): the pass / fail is now M's rule (M 2026-10-27,
# DR-C-110; runbook 6.4), 0.25 x the floor and 80%, in place of run A18's stricter defaults 1.0 and 0.5, under which the
# committed EURC, XAUM and GBPA route pools failed rule (b) at the pin (run A18, item 4).
A18_HARMONIC_MIN_OVER_FLOOR = 0.25
A18_MAX_POSITION_SHARE = 0.80
# Run D3 (T5): DR-C-110 for a recorded route (design §6.5). (a) is the recorder's own samples, at least RECORDED_HISTORY_DAYS,
# with no gap over RECORDED_MAX_GAP_S (my reading, for M: a week with a day's outage in it is not a week of history).
RECORDED_HISTORY_DAYS = 7
RECORDED_MAX_GAP_S = 3_600
RECORDED_SAMPLE_TIMES = 600  # block timestamps read per route: the others are interpolated between them (request budget)
T_SAMPLED = topic("Sampled(address,int24,uint128,uint32)")

# ---------------------------------------------------------------- deploy (R17, §10 steps 2-3)
# Every contract deployed through the CREATE2 deployer, in §10 step 3's order. Vesting vault V5 (design E15): the vesting
# vault is deployed at stage A (step 3 item 4, constructor (addresses.safe)); there is no lock-vault input any more.
# Salt = keccak256("<SALT_NAMESPACE>:<name>"). The deploy scripts (contracts-portal9/script/) read them here.
SALT_NAMESPACE = "argus.portal9.v1"
DEPLOY_ORDER = ["LineControl", "QuoteRegistry", "FeeRouter", "VestingVault", "LaneExecutor", "IdentityClaims",
                "CreatorRegistry",
                "TakeoverDesk", "TokenFactory", "PartsFactory", "HookFactory", "UniV3TwapReader", "AeroLiteTwapReader",
                "UniV4SpotReader", "BasketFactory", "Zap", "LaunchMath", "Portal"]
DEPLOY_COMMENT = ("R17 deploy scripts: every contract through addresses.create2Deployer, in this order (since Vesting "
                  "vault V5 the vesting vault is deployed here too, constructor (addresses.safe); there is no lockVault "
                  "input). salt = keccak256(saltNamespace ':' name).")
# Filled by M or the team (v2.18 Q6); a re-run keeps whatever the file already holds for these.
INPUT_ADDRESSES = ["safe", "pauser", "deployer", "buybackWallet", "teamWallet"]
# v2.22 R17c Q5: kept from the existing file on --write, like INPUT_ADDRESSES; required by the canary only
CANARY_ADDRESSES = ["canaryTrader", "keeper"]
# AF-144 (run A8): every address the preflight requires, the one list: --write puts it in deploy.requiredAddresses, and
# preflight.py's REQUIRED_ADDRESSES is this list, so the config's field and the preflight cannot drift (before run A8
# the field was INPUT_ADDRESSES, 5 of the 7).
REQUIRED_ADDRESSES = INPUT_ADDRESSES + CANARY_ADDRESSES
# IA-R3c 3: addresses.hotKeys, every EOA that signs operationally (canary trader, keeper or crank keys, desk ops). The
# deploy gate and the checker refuse any of them as a Safe owner. Empty here; M fills it; kept on --write. IA-R3d 1:
# the gate and the checker also refuse a non-null canaryTrader or keeper as an owner, listed here or not.
HOT_KEYS = "hotKeys"
# IA-F3b: the Safe's creation transaction (addresses.safeCreationTx), filled by the team; kept on --write like the above.
# (j) M's ruling 4: addresses.identityColdSigner, the cold (backup) identity signer key, one of the three independent
# services' keys (AF-70: not option A), filled by the team; kept
# on --write like the above (line.identitySigners.signers is not: it is reset to [], runbook §1 row 15).
COLD_SIGNER = "identityColdSigner"
# (j) M's ruling 3: an optional top-level measuredAtBlockMaxAge (blocks) that only lowers preflight's live freshness
# limit; kept on --write when the file has it.
MAX_AGE_KEY = "measuredAtBlockMaxAge"
# Round 10 (owner ruling 2026-11-09): the optional top-level `safePin`, the owner's existing Safe pinned as reviewed
# (safe_pin.py PIN_KEY; test_safe_pin holds the two equal). An input: kept on --write exactly as the file holds it.
SAFE_PIN = "safePin"
SAFE_CREATION_TX = "safeCreationTx"
# Tooling D1 DEPLOY-1..4: the Safe's expected owners and threshold (Potato's to supply), which verify_batch.py checks on
# chain before any batch is signed; null until supplied (verify_batch.py refuses to run while null); kept on --write.
SAFE_OWNERS, SAFE_THRESHOLD = "safeOwners", "safeThreshold"
# Tooling D1 DEPLOY-5..8: the treasury add-on (a contract outside this repo; module or guard, partial address
# 0x2b02...500D). Null until Potato supplies its full address and type; the add-on check is pending. Kept on --write.
TREASURY_ADD_ON = "treasuryAddOn"

# ---------------------------------------------------------------- ABI bits
SEL = {k: selector(v) for k, v in {
    "token0": "token0()", "token1": "token1()", "fee": "fee()", "tickSpacing": "tickSpacing()",
    "liquidity": "liquidity()", "slot0": "slot0()", "observations": "observations(uint256)",
    "observe": "observe(uint32[])", "decimals": "decimals()", "symbol": "symbol()",
    "balanceOf": "balanceOf(address)",
    # run A12: factory enumeration
    "feeAmountTickSpacing": "feeAmountTickSpacing(uint24)", "getPoolV3": "getPool(address,address,uint24)",
    "getPoolAero": "getPool(address,address,int24)", "tickSpacings": "tickSpacings()"}.items()}
T_SWAP = topic("Swap(address,address,int256,int256,uint160,uint128,int24)")
T_MINT = topic("Mint(address,address,int24,int24,uint128,uint256,uint256)")
T_BURN = topic("Burn(address,int24,int24,uint128,uint256,uint256)")
T_SWAP4 = topic("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")
T_MODLIQ = topic("ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)")
T_INIT4 = topic("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")  # run A12: v4 pool enumeration
V4_POOLS_SLOT = 6  # v4-core StateLibrary.POOLS_SLOT; liquidity at +3


def words(hexdata):
    h = hexdata[2:] if hexdata.startswith("0x") else hexdata
    return [int(h[i:i + 64], 16) for i in range(0, len(h), 64)]


def signed(x, bits):
    return x - (1 << bits) if x >> (bits - 1) else x


def addr_word(a):
    return bytes(12) + bytes.fromhex(a[2:])


def enc_uint(x):
    return (x % (1 << 256)).to_bytes(32, "big")


# ---------------------------------------------------------------- Uniswap TickMath (exact port)
def sqrt_ratio_at_tick(tick):
    a = abs(tick)
    r = 0xfffcb933bd6fad37aa2d162d1a594001 if a & 1 else 1 << 128
    for bit, m in [(0x2, 0xfff97272373d413259a46990580e213a), (0x4, 0xfff2e50f5f656932ef12357cf3c7fdcc),
                   (0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0), (0x10, 0xffcb9843d60f6159c9db58835c926644),
                   (0x20, 0xff973b41fa98c081472e6896dfb254c0), (0x40, 0xff2ea16466c96a3843ec78b326b52861),
                   (0x80, 0xfe5dee046a99a2a811c461f1969c3053), (0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4),
                   (0x200, 0xf987a7253ac413176f2b074cf7815e54), (0x400, 0xf3392b0822b70005940c7a398e4b70f3),
                   (0x800, 0xe7159475a2c29b7443b29c7fa6e889d9), (0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825),
                   (0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5), (0x4000, 0x70d869a156d2a1b890bb3df62baf32f7),
                   (0x8000, 0x31be135f97d08fd981231505542fcfa6), (0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9),
                   (0x20000, 0x5d6af8dedb81196699c329225ee604), (0x40000, 0x2216e584f5fa1ea926041bedfe98),
                   (0x80000, 0x48a170391f7dc42444e8fa2)]:
        if a & bit:
            r = (r * m) >> 128
    if tick > 0:
        r = ((1 << 256) - 1) // r
    return (r >> 32) + (1 if r % (1 << 32) else 0)


def usd_per_whole_token(sqrt_p, quote_is_token0, qdec, udec=6):
    """ArgusV6PriceMath.usdPerWholeToken, 1e18."""
    base = 10 ** (qdec + 18 - udec)
    if sqrt_p <= (1 << 128) - 1:
        rx = sqrt_p * sqrt_p
        return rx * base // (1 << 192) if quote_is_token0 else (1 << 192) * base // rx
    rx = sqrt_p * sqrt_p // (1 << 64)
    return rx * base // (1 << 128) if quote_is_token0 else (1 << 128) * base // rx


# ---------------------------------------------------------------- reads
class Chain:
    def __init__(self, rpc):
        self.rpc = rpc
        self._dec = {}

    def call_words(self, to, data, block):
        return words(self.rpc.eth_call(to, data, block))

    def decimals(self, token, block):
        if token not in self._dec:
            self._dec[token] = self.call_words(token, SEL["decimals"], block)[0]
        return self._dec[token]

    def ts(self, block):
        return int(self.rpc.block(block)["timestamp"], 16)

    def has_code(self, address, block):
        """Run A18: whether `address` has code at `block` (a factory created after the pin has none there)."""
        return len(self.rpc.code(address, block)) > 2

    def code_hash(self, address, block):
        return "0x" + keccak256(bytes.fromhex(self.rpc.code(address, block)[2:])).hex()

    def v3_state(self, pool, kind, block):
        s = self.call_words(pool, SEL["slot0"], block)
        st = {"sqrtPriceX96": s[0], "tick": signed(s[1], 256), "observationIndex": s[2],
              "cardinality": s[3], "cardinalityNext": s[4],
              "liquidity": self.call_words(pool, SEL["liquidity"], block)[0]}
        return st

    def observation(self, pool, i, block):
        w = self.call_words(pool, SEL["observations"] + enc_uint(i).hex(), block)
        return {"blockTimestamp": w[0], "initialized": bool(w[3])}

    def observe(self, pool, seconds_agos, block):
        n = len(seconds_agos)
        data = SEL["observe"] + enc_uint(32).hex() + enc_uint(n).hex() + "".join(enc_uint(s).hex() for s in seconds_agos)
        w = self.call_words(pool, data, block)
        # (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)
        off_a, off_b = w[0] // 32, w[1] // 32
        ticks = [signed(w[off_a + 1 + i], 256) for i in range(w[off_a])]
        spl = [w[off_b + 1 + i] for i in range(w[off_b])]
        return ticks, spl

    def twap(self, pool, window, block):
        """(meanTick, harmonic-mean liquidity) exactly as ArgusV6TwapReaderBase.read."""
        ticks, spl = self.observe(pool, [window, 0], block)
        td = ticks[1] - ticks[0]
        sd = (spl[1] - spl[0]) % (1 << 160)
        hl = (1 << 256) - 1 if sd == 0 else (window * ((1 << 160) - 1)) // (sd << 32)
        mt = abs(td) // window * (1 if td >= 0 else -1)  # Solidity truncates toward zero ...
        if td < 0 and abs(td) % window != 0:
            mt -= 1  # ... then the reader floors
        return mt, hl

    def v4_state(self, pool_id, block):
        base = int.from_bytes(keccak256(bytes.fromhex(pool_id[2:]) + enc_uint(V4_POOLS_SLOT)), "big")
        s0 = self.rpc.storage(POOL_MANAGER, base, block)
        liq = self.rpc.storage(POOL_MANAGER, base + 3, block) & ((1 << 128) - 1)
        return {"sqrtPriceX96": s0 & ((1 << 160) - 1), "tick": signed((s0 >> 160) & 0xFFFFFF, 24), "liquidity": liq}


def v3_start_positions(ch, pool, events, block):
    """Round 8 (T12): each touched position's liquidity at `block` (the state the history starts from), or None (the
    window's own seeding, as before round 8) if the pool does not answer positions(bytes32)."""
    try:
        return start_positions_v3(lambda k: ch.call_words(pool, selector("positions(bytes32)") + k.hex(), block)[0], events)
    except (RpcError, IndexError, ValueError):
        return None


def v4_pool_id(quote, fee, spacing):
    a, b = sorted([USDC.lower(), quote.lower()])
    return "0x" + keccak256(addr_word(a) + addr_word(b) + enc_uint(fee) + enc_uint(spacing) + bytes(32)).hex(), a, b


# ---------------------------------------------------------------- factory enumeration (run A12)
def word_addr(w):
    """A 32-byte ABI word as a checksummed-free 0x address string (lower case)."""
    return "0x" + w.to_bytes(32, "big")[12:].hex()


def enumerate_factory_pools(ch, quote, block):
    """Every QUOTE/USDC pool the known TWAP factories hold at `block` (run A18: every factory of every TWAP kind,
    ALL_VENUES, deploy and post-deploy, in that order): a Uniswap v3 factory's `getPool` at every fee tier that
    `feeAmountTickSpacing` enables (V3_FEE_TIERS; 0 = disabled), an Aero CL factory's (Aero Lite, and Aero's full-launch
    factory 0x7F83) `getPool` at every `tickSpacings()` value. A factory with no code at `block` (0x7F83 before block
    27,050,844, so at the pin) holds no pool. Returns [(venue key, pool address, fee or tick spacing)] in probe order; a
    zero pool address is "no pool"."""
    out = []
    for key, (kind, factory) in ALL_VENUES.items():
        if kind not in ("UNI_V3_TWAP", "AERO_LITE_TWAP") or not ch.has_code(factory, block):
            continue
        if kind == "UNI_V3_TWAP":
            for fee in V3_FEE_TIERS:
                spacing = signed(ch.call_words(factory, SEL["feeAmountTickSpacing"] + enc_uint(fee).hex(), block)[0], 256)
                if spacing == 0:
                    continue
                w = ch.call_words(factory, SEL["getPoolV3"] + addr_word(quote).hex() + addr_word(USDC).hex()
                                  + enc_uint(fee).hex(), block)
                if w and w[0]:
                    out.append((key, word_addr(w[0]), fee))
            continue
        w = ch.call_words(factory, SEL["tickSpacings"], block)  # int24[]: offset, length, items
        spacings = [signed(x, 256) for x in w[2:2 + w[1]]] if len(w) >= 2 else []
        for sp in spacings:
            w = ch.call_words(factory, SEL["getPoolAero"] + addr_word(quote).hex() + addr_word(USDC).hex()
                              + enc_uint(sp).hex(), block)
            if w and w[0]:
                out.append((key, word_addr(w[0]), sp))
    return out


def route_venue_problems(routes=None):
    """Run A18: every ROUTES pool is on a DEPLOY venue (VENUE). A pool on a post-deploy venue (POST_DEPLOY_VENUE) is
    never a deploy route: the Safe approves that venue after the deploy (runbook 6.7) and a route moves onto it by 6.5's
    procedure, on a temp config, never by ROUTES. An unknown venue key is refused too."""
    p = []
    for q, r in (ROUTES if routes is None else routes).items():
        for kind, ref in r["pools"]:
            if kind in POST_DEPLOY_VENUE:
                p.append(f"ROUTES[{q}] names {ref} on the POST-DEPLOY venue {kind} ({POST_DEPLOY_VENUE[kind][1]}): never a "
                         "deploy route (the Safe approves that venue after the deploy, runbook 6.7; the route change is "
                         "6.5's, on a temp config)")
            elif kind in ("RECORDER", "SAFE_FEED"):  # run D3 (T2): arc_constants' add-on keys
                p.append(f"ROUTES[{q}] names {ref} on the add-on's venue {kind}: never a deploy route (the Safe enables the "
                         "add-on after 12.11b)")
            elif kind not in VENUE:
                p.append(f"ROUTES[{q}] names {ref} on an unknown venue {kind!r} (known deploy venues: {sorted(VENUE)})")
    return p


def load_v4_index(path=V4_POOL_INDEX_PATH):
    """The hookless-pool index with its cursor; empty (cursor POOL_MANAGER_FROM_BLOCK - 1) when the file is absent."""
    if os.path.exists(path):
        with open(path) as f:
            idx = json.load(f)
        if type(idx.get("cursorBlock")) is not int or not isinstance(idx.get("pools"), dict):
            raise SystemExit(f"measure.py: {path} is not a v4 pool index (cursorBlock, pools)")
        return idx
    return {"cursorBlock": POOL_MANAGER_FROM_BLOCK - 1, "pools": {}, "initializeLogsSeen": 0}


def decode_initialize(lg):
    """One PoolManager Initialize log -> {id, currency0, currency1, fee, tickSpacing, hooks, initializedAtBlock}."""
    t, d = lg["topics"], words(lg["data"])
    return {"id": t[1].lower(), "currency0": "0x" + t[2][26:].lower(), "currency1": "0x" + t[3][26:].lower(),
            "fee": d[0], "tickSpacing": signed(d[1], 256), "hooks": word_addr(d[2]),
            "initializedAtBlock": int(lg["blockNumber"], 16)}


def known_quote_of(c0, c1):
    """The config quote symbol a hookless USDC pair prices, or None (not a USDC pair, or not a known quote)."""
    if USDC.lower() not in (c0, c1):
        return None
    other = c1 if c0 == USDC.lower() else c0
    for sym, a in QUOTES.items():
        if sym != "USDC" and a.lower() == other:
            return sym
    return None


def scan_v4_pools(rpc, block, index):
    """Extend the index from its cursor to `block` with every hookless QUOTE/USDC pool initialised in between (the
    PoolManager's Initialize logs, LOG_CHUNK blocks at a time). Returns (index, scanned block count). A run at a block
    below the cursor scans nothing: enumerate_v4_pools filters by initializedAtBlock."""
    start = index["cursorBlock"] + 1
    if block <= index["cursorBlock"]:
        return index, 0
    logs = chunked_logs(rpc, POOL_MANAGER, [[T_INIT4]], start, block)
    index["initializeLogsSeen"] = index.get("initializeLogsSeen", 0) + len(logs)
    for lg in logs:
        p = decode_initialize(lg)
        q = known_quote_of(p["currency0"], p["currency1"])
        if q is None or int(p["hooks"], 16) != 0:
            continue
        p["quote"] = q
        index["pools"][p["id"]] = p
    index["cursorBlock"] = block
    index["_comment"] = ("Run A12: every hookless QUOTE/USDC Uniswap v4 pool initialised on Arc's PoolManager up to "
                         "cursorBlock, from its Initialize logs (tools/deploy-config/measure.py scan_v4_pools). A re-run "
                         "scans only from cursorBlock + 1 (never from genesis); pools initialised after the measuring "
                         "block are ignored for that block. Candidates only: no route is changed by this file.")
    return index, block - start + 1


def save_v4_index(index, path=V4_POOL_INDEX_PATH):
    with open(path, "w") as f:
        json.dump({"_comment": index.get("_comment", ""), "cursorBlock": index["cursorBlock"],
                   "initializeLogsSeen": index.get("initializeLogsSeen", 0),
                   "pools": dict(sorted(index["pools"].items()))}, f, indent=2)
        f.write("\n")


def enumerate_v4_pools(index, quote, block):
    """The index's hookless QUOTE/USDC pools initialised at or before `block`, as (pool id, fee, tick spacing)."""
    return [(p["id"], p["fee"], p["tickSpacing"]) for p in sorted(index["pools"].values(), key=lambda x: x["id"])
            if p.get("quote") == quote and p["initializedAtBlock"] <= block]


def route_key(q, kind, ref):
    """The measurement key of a ROUTES entry: the pool address (lower case) or the v4 pool id."""
    return v4_pool_id(QUOTES[q], *ref)[0] if kind == "V4" else ref.lower()


def enumerate_candidates(ch, block, v4_index):
    """key -> (quote, kind, ref, fee or tick spacing) for every live QUOTE/USDC pool of every token quote at `block`.
    Refuses (SystemExit) unless every ROUTES pool is among them."""
    cands = {}
    for q in QUOTE_ORDER:
        if q == "USDC":
            continue
        for kind, pool, fs in enumerate_factory_pools(ch, QUOTES[q], block):
            cands[pool.lower()] = (q, kind, pool, fs)
        for pid, fee, spacing in enumerate_v4_pools(v4_index, q, block):
            cands[pid] = (q, "V4", (fee, spacing), fee)
    missing = [f"{q} {kind} {ref}" for q, route in ROUTES.items() for kind, ref in route["pools"]
               if route_key(q, kind, ref) not in cands]
    if missing:
        raise SystemExit(f"measure.py: ROUTES pool(s) not among the factories' live QUOTE/USDC pools at block {block:,}: "
                         + "; ".join(missing))
    return cands


# ---------------------------------------------------------------- 7-day liquidity history from logs
def chunked_logs(rpc, address, topics, frm, to):
    out = []
    start = (frm // LOG_CHUNK) * LOG_CHUNK
    n = 0
    total = (to - start) // LOG_CHUNK + 1
    while start <= to:
        end = min(start + LOG_CHUNK - 1, to)
        out.extend(_logs_split(rpc, address, topics, start, end))
        start = end + 1
        n += 1
        if n % 100 == 0:
            print(f"    logs {n}/{total} chunks ({rpc.requests} requests, {rpc.cache_hits} cached)", flush=True)
    return [l for l in out if frm <= int(l["blockNumber"], 16) <= to]


def v4_history_logs(rpc, ids, frm, to):
    """The measured v4 pools' Swap and ModifyLiquidity logs. Run D3 (T5; AF-329): none when no v4 pool is measured: an empty
    id list in a topic position matches every pool, so that query fetched the whole PoolManager's week to discard it."""
    return chunked_logs(rpc, POOL_MANAGER, [[T_SWAP4, T_MODLIQ], ids], frm, to) if ids else []


def _logs_split(rpc, address, topics, a, b):
    try:
        return rpc.logs(address, topics, a, b)
    except Exception as e:  # response too large: halve
        if b - a < 2:
            raise
        m = (a + b) // 2
        print(f"    split {a}-{b}: {str(e)[:80]}")
        return _logs_split(rpc, address, topics, a, m) + _logs_split(rpc, address, topics, m + 1, b)


def liquidity_series(start_l, start_tick, events, frm, to):
    """Piecewise-constant in-range L, weighted by blocks: [(L, blocks)] from `frm` to `to`. Events are already in
    chain order. Swap sets (L, tick); a Mint/Burn/ModifyLiquidity whose range holds the current tick changes L."""
    segs, l, tick, cur = [], start_l, start_tick, frm
    for ev in events:
        b = ev["block"]
        if b > cur:
            segs.append((l, b - cur))
            cur = b
        if ev["type"] == "swap":
            l, tick = ev["liquidity"], ev["tick"]
        elif ev["lower"] <= tick < ev["upper"]:
            l += ev["delta"]
    segs.append((l, to + 1 - cur))
    return segs, l


# Round 8 (T12; Andrew: "rule (c) still under-reads a rebalanced position", measure.py:640-660): run A21 seeded each position
# with the deepest its running sum went below zero, which is only what the window's own burns reveal. A position live at the
# start that is rebalanced in part (a burn of some of it, or a mint on top that is later trimmed) kept the rest of its
# liquidity out of the count, so the largest share read low. Now each position the window touches is seeded with its real
# liquidity at the window's start, read from the pool's state (`start_positions`), and never less than its burns show.
def v3_position_key(owner, lower, upper):
    """Uniswap v3 / Slipstream PositionKey.compute: keccak256(abi.encodePacked(owner, int24 lower, int24 upper))."""
    return keccak256(bytes.fromhex(owner[2:].rjust(40, "0")[-40:]) + (lower % (1 << 24)).to_bytes(3, "big")
                     + (upper % (1 << 24)).to_bytes(3, "big"))


def v4_position_key(owner, lower, upper, salt):
    """v4-core Position.calculatePositionKey: keccak256(abi.encodePacked(owner, int24 lower, int24 upper, bytes32 salt)).
    `owner` may be a 32-byte topic (the ModifyLiquidity sender); `salt` 64 hex digits."""
    return keccak256(bytes.fromhex(owner[2:][-40:]) + (lower % (1 << 24)).to_bytes(3, "big")
                     + (upper % (1 << 24)).to_bytes(3, "big") + bytes.fromhex(salt.removeprefix("0x").rjust(64, "0")))


V4_POSITIONS_OFFSET = 6  # v4-core StateLibrary.POSITIONS_OFFSET (Pool.State.positions)


def start_positions_v3(read, events):
    """{(owner, lower, upper): liquidity at the window's start} for every position key the window's events touch.
    `read(position_key_bytes) -> liquidity` (a v3 / Slipstream pool's positions(bytes32), first word)."""
    keys = {(e.get("owner"), e["lower"], e["upper"]) for e in events if e["type"] != "swap" and e.get("owner")}
    return {k: read(v3_position_key(*k)) for k in sorted(keys, key=str)}


def start_positions_v4(read, events):
    """As start_positions_v3 for v4 ModifyLiquidity events, whose owner is (sender topic, salt)."""
    keys = {(e.get("owner"), e["lower"], e["upper"]) for e in events if e["type"] != "swap" and e.get("owner")}
    return {k: read(v4_position_key(k[0][0], k[1], k[2], k[0][1])) for k in sorted(keys, key=str)}


def v4_position_slot(pool_id, position_key):
    """The PoolManager storage slot of pools[pool_id].positions[position_key] (its liquidity is the low 128 bits)."""
    base = int.from_bytes(keccak256(bytes.fromhex(pool_id[2:]) + enc_uint(V4_POOLS_SLOT)), "big")
    return int.from_bytes(keccak256(position_key + enc_uint(base + V4_POSITIONS_OFFSET)), "big")


def position_concentration(start_l, start_tick, events, frm, to, start_positions=None):
    """Run A18 item 4, rule (c): the share of in-range liquidity held by the largest single position, from the window's
    Mint / Burn logs. A position is the pool's own key (owner, lower tick, upper tick): exact for what the pool records,
    but (1) liquidity minted before the history's first block is not attributed to any position (`attributedMean` says
    how much of the in-range liquidity the window's own positions explain: a pool older than the window with resting
    liquidity reads low here, a pool whose liquidity is cycled in and out reads ~1), and (2) positions held through a
    position manager (one owner, the NPM) that share a range merge into one key (it overstates, never understates).
    Liquidity-weighted over [frm, to] (each block weighs its in-range liquidity, so a stretch of dust weighs nothing
    and cannot dilute the share: the measure is the largest position's share of all in-range liquidity-time). Returns
    the stats (None without any liquidity).
    Run A21 (T5; Andrew's round 7: rule (c) "under-reads a position that is live at the week's start", measure.py:658-660):
    a position minted before the window and burned inside it used to start at 0 and go negative at its burn, so it was
    never counted while it held the pool's liquidity (and a re-mint after the burn counted from below zero). Now each
    key starts the window holding at least what the window's own events show it held then (the deepest its running sum
    goes below zero, `seededAtStart`), so it counts from the window's first block; a position never touched in the
    window stays unattributed (the lower bound, `attributedMean`)."""
    pos, run, low = {}, {}, {}
    for ev in events:  # run A21 (T5): the liquidity each key must have held at the window's start
        if ev["type"] != "swap":
            k = (ev.get("owner"), ev["lower"], ev["upper"])
            run[k] = run.get(k, 0) + ev["delta"]
            low[k] = min(low.get(k, 0), run[k])
    for k, m in low.items():
        if m < 0:
            pos[k] = -m
    for k, v in (start_positions or {}).items():  # round 8 (T12): the real liquidity at the start, when read
        if v > pos.get(k, 0):
            pos[k] = v
    seeded = sum(1 for v in pos.values() if v > 0)
    l, tick, cur = start_l, start_tick, frm
    wsum = share_sum = attr_sum = high = 0

    def seg(blocks):
        nonlocal wsum, share_sum, attr_sum, high
        if blocks <= 0 or l <= 0:
            return
        inr = [v for (o, lo, up), v in pos.items() if v > 0 and lo <= tick < up]
        top = min(max(inr, default=0), l)
        wsum += blocks * l
        share_sum += top * blocks
        attr_sum += min(sum(inr), l) * blocks
        if top >= 0.9 * l:
            high += blocks
    opened = set()
    for ev in events:
        if ev["block"] > cur:
            seg(ev["block"] - cur)
            cur = ev["block"]
        if ev["type"] == "swap":
            l, tick = ev["liquidity"], ev["tick"]
            continue
        k = (ev.get("owner"), ev["lower"], ev["upper"])
        if ev["delta"] > 0:
            opened.add(k)
        pos[k] = pos.get(k, 0) + ev["delta"]
        if ev["lower"] <= tick < ev["upper"]:
            l += ev["delta"]
    seg(to + 1 - cur)
    if not wsum:
        return None
    return {"largestShareMean": ceil4(share_sum / wsum), "largestShareExact": share_sum / wsum,
            "attributedMean": round(attr_sum / wsum, 4), "blocksLargestOver90pct": int(high),
            "positionsOpened": len(opened), "seededAtStart": seeded,
            "seededFrom": "chain" if start_positions is not None else "window",
            "liquidityEvents": sum(1 for e in events if e["type"] == "mod")}


def floor4(x):
    """Run A21 (T5): 4 decimals toward the failing side of a ">= threshold" rule (rule (b)): 0.24996 reads 0.2499, never
    0.25. The comparison itself uses the exact value."""
    import math
    return math.floor(x * 10_000) / 10_000


def ceil4(x):
    """Run A21 (T5): 4 decimals toward the failing side of a "<= threshold" rule (rule (c)): 0.80001 reads 0.8001."""
    import math
    return math.ceil(x * 10_000) / 10_000


def a18_rules(p, row):
    """Run A18 item 4: the three rules' verdict for a TWAP pool (advisory; README "Rules", rule 7): (pass, the failed
    rules, the measured values)."""
    fails = []
    hist = p.get("codeAtHistoryStart")
    if hist is False:
        fails.append(f"(a) the pool did not exist at the history's first block: under {HISTORY_DAYS:g} days of history")
    floor, hmin = row.get("minLiquidity"), row.get("harmonicMinAtWindow7d")
    exact = None if not floor or hmin is None else hmin / int(floor)  # run A21 (T5): compared unrounded
    ratio = None if exact is None else floor4(exact)
    if exact is None:
        fails.append("(b) no 7-day harmonic minimum at the window (no window, or a history shorter than it)")
    elif exact < A18_HARMONIC_MIN_OVER_FLOOR:
        fails.append(f"(b) the 7-day minimum of the window's harmonic liquidity is {ratio:.4f}x the floor, under "
                     f"{A18_HARMONIC_MIN_OVER_FLOOR:g}x")
    conc = p.get("positions7d")
    share = None if not conc else conc["largestShareMean"]
    share_exact = None if not conc else conc.get("largestShareExact", share)
    if share_exact is not None and share_exact > A18_MAX_POSITION_SHARE:
        fails.append(f"(c) one position held {share:.4f} of the in-range liquidity-time over the window, above "
                     f"{A18_MAX_POSITION_SHARE:g}")
    return {"pass": not fails, "fails": fails, "historyAtStart": hist, "harmonicMinOverFloor": ratio,
            "largestPositionShare": share, "attributedShare": None if not conc else conc["attributedMean"]}


def weighted_stats(segs):
    segs = [(l, w) for l, w in segs if w > 0]
    tot = sum(w for _, w in segs)
    srt = sorted(segs)

    def pct(f):
        acc = 0
        for l, w in srt:
            acc += w
            if acc >= f * tot:
                return l
        return srt[-1][0]

    med = pct(0.5)
    below = sum(w for l, w in segs if l < 0.1 * med)
    return {"min": min(l for l, _ in segs), "p5": pct(0.05), "median": med, "max": max(l for l, _ in segs),
            "blocks": tot, "blocksBelow10pctOfMedian": below}


def harmonic_window_min(segs, window_blocks):
    """Minimum over the history of the harmonic-mean L over a sliding window of `window_blocks` (what the reader
    compares with minLiquidity), from the piecewise-constant series. Zero-L stretches give 0."""
    segs = [(l, w) for l, w in segs if w > 0]
    starts, acc = [], 0
    for _, w in segs:
        starts.append(acc)
        acc += w
    total = acc
    if total <= window_blocks:
        return None
    # inverse-L prefix sums; windows ending at each segment boundary bracket the minimum of a piecewise function
    inv = [(0 if l == 0 else 1 / l) for l, _ in segs]
    zero = [l == 0 for l, _ in segs]
    import bisect

    def integral(t):  # integral of 1/L from 0 to t (inf if a zero-L stretch is crossed)
        i = bisect.bisect_right(starts, t) - 1
        return pre[i] + (t - starts[i]) * inv[i] if not zero_pre[i + 1] and not (zero[i] and t > starts[i]) else math.inf

    pre, zero_pre = [0.0], [False]
    for k, (l, w) in enumerate(segs):
        pre.append(pre[-1] + w * inv[k])
        zero_pre.append(zero_pre[-1] or zero[k])
    best = math.inf
    pts = set()
    for st in starts + [total]:
        for t in (st, st + window_blocks):
            if window_blocks <= t <= total:
                pts.add(t)
    for t in pts:
        a, b = integral(t - window_blocks), integral(t)
        if math.isinf(b) or math.isinf(a):
            return 0
        h = window_blocks / (b - a) if b > a else math.inf
        best = min(best, h)
    return best


def decode_v3_events(logs):
    evs = []
    for lg in logs:
        t = lg["topics"]
        d = words(lg["data"])
        key = (int(lg["blockNumber"], 16), int(lg["logIndex"], 16))
        base = {"pool": lg["address"].lower(), "block": key[0], "key": key}
        if t[0] == T_SWAP:
            evs.append({**base, "type": "swap", "liquidity": d[3], "tick": signed(d[4], 256)})
        elif t[0] in (T_MINT, T_BURN):
            lo, up = signed(int(t[2], 16), 256), signed(int(t[3], 16), 256)
            amt = d[1] if t[0] == T_MINT else d[0]
            evs.append({**base, "type": "mod", "lower": lo, "upper": up, "delta": amt if t[0] == T_MINT else -amt,
                        "owner": "0x" + t[1][-40:].lower()})  # run A18: the position's owner (indexed in both events)
    evs.sort(key=lambda e: e["key"])
    return evs


def decode_v4_events(logs):
    evs = []
    for lg in logs:
        t = lg["topics"]
        d = words(lg["data"])
        key = (int(lg["blockNumber"], 16), int(lg["logIndex"], 16))
        base = {"pool": t[1].lower(), "block": key[0], "key": key}
        if t[0] == T_SWAP4:
            evs.append({**base, "type": "swap", "liquidity": d[3], "tick": signed(d[4], 256)})
        elif t[0] == T_MODLIQ:
            evs.append({**base, "type": "mod", "lower": signed(d[0], 256), "upper": signed(d[1], 256),
                        "delta": signed(d[2], 256)})
    evs.sort(key=lambda e: e["key"])
    return evs


# ---------------------------------------------------------------- a recorded route (run D3, T5; DR-C-110 as design §6.5)
def decode_sampled(logs):
    """The recorder's Sampled logs in order: (block, tick, liquidity, n)."""
    out = []
    for lg in sorted(logs, key=lambda x: (int(x["blockNumber"], 16), int(x["logIndex"], 16))):
        d = words(lg["data"])
        out.append((int(lg["blockNumber"], 16), signed(d[0], 256), d[1], d[2]))
    return out


def current_run(samples):
    """A re-added feed restarts: its ring and `n` start again at 1. Only the samples from the last n = 1 on are this feed's."""
    start = 0
    for i, s in enumerate(samples):
        if s[3] == 1:
            start = i
    return samples[start:]


def sample_times(rpc, blocks):
    """Each block's timestamp: read when there are few, else read at RECORDED_SAMPLE_TIMES of them and interpolated (a real
    chain's blocks are near-uniform; a rehearsal's warps are few enough to read)."""
    if not blocks:
        return {}
    step = max(1, (len(blocks) - 1) // RECORDED_SAMPLE_TIMES + 1)
    anchors = sorted(set(blocks[::step]) | {blocks[-1]})
    known = {b: int(rpc.block(b)["timestamp"], 16) for b in anchors}
    out, i = {}, 0
    for b in blocks:
        while anchors[i + 1:] and anchors[i + 1] <= b:
            i += 1
        a0 = anchors[i]
        a1 = anchors[i + 1] if anchors[i + 1:] else a0
        out[b] = known[a0] if a1 == a0 else known[a0] + (b - a0) * (known[a1] - known[a0]) / (a1 - a0)
    return out


def recorded_history(samples, times, now, frm_time):
    """DR-C-110 (a) on the recorder's own samples: the first sample's age (at least the scan's reach when the feed is older
    than the scan), the count, the largest gap, including the one up to now."""
    if not samples:
        return {"samples": 0, "ageS": 0, "maxGapS": None, "coversScan": False, "pass": False}
    ts = [times[s[0]] for s in samples]
    covers = samples[0][3] != 1  # no n = 1 in the scan: the feed is older than it
    first = frm_time if covers else ts[0]
    gaps = [b - a for a, b in zip(ts, ts[1:])] + [now - ts[-1]]
    age = now - first
    gap = max(gaps)
    return {"samples": len(samples), "ageS": round(age), "maxGapS": round(gap), "coversScan": covers,
            "pass": age >= RECORDED_HISTORY_DAYS * 86_400 and gap <= RECORDED_MAX_GAP_S}


def recorded_harmonic(samples, times, now, window, floor):
    """DR-C-110 (b), from the samples: each one's liquidity holds to the next, as the recorder's cumulative does. The
    minimum over the history of the window's harmonic mean, against the floor."""
    segs = []
    for s, nxt in zip(samples, samples[1:] + [None]):
        segs.append((s[2], (times[nxt[0]] if nxt else now) - times[s[0]]))
    hmin = harmonic_window_min(segs, window) if segs else None
    ratio = None if hmin is None or not floor else hmin / floor
    return {"harmonicMin": None if hmin is None else round(hmin),
            "harmonicMinOverFloor": None if ratio is None else floor4(ratio),
            "pass": ratio is not None and ratio >= A18_HARMONIC_MIN_OVER_FLOOR}


def no_arbitrage_push_cost_usd(usdc_depth_usd, move, buy_tax_bps, sell_tax_bps):
    """Design §5.2, a hooked pool with no outside arbitrage: pushing the price by `move` (1.0 = 2x) and unwinding on the same
    curve costs the two tax legs on the notional; holding is free, so no window helps. notional = y_v x (sqrt(1 + m) - 1),
    with y_v the in-range virtual USDC depth."""
    return usdc_depth_usd * (math.sqrt(1 + move) - 1) * (buy_tax_bps + sell_tax_bps) / 10_000


def usdc_depth_usd(liquidity, tick, usdc_is_token0, usdc_decimals):
    """y_v: the in-range virtual USDC depth at `tick`, in USD."""
    s = sqrt_ratio_at_tick(tick) / (1 << 96)
    return (liquidity / s if usdc_is_token0 else liquidity * s) / 10 ** usdc_decimals


def recorded_concentration(start_l, start_tick, logs, frm, to, locker_pool, read_slot=None, pool_id=None):
    """DR-C-110 (c). Design §6.5: a Portal 9 launch's own pool admits only its locker (R-HOOK-12), whose position can never be
    withdrawn, so (c)'s purpose does not apply: exempt. Any other pool: the largest position's share, where a position is
    (sender, salt, range), which tells a position manager's tokens apart, and M's 80%."""
    if locker_pool:
        return {"exempt": True, "why": "a Portal 9 launch's locker holds the position for good (R-HOOK-12; DR-C-110 as "
                                       "design §6.5)", "pass": True}
    evs = decode_v4_events(logs)
    by_key = {(int(lg["blockNumber"], 16), int(lg["logIndex"], 16)): lg for lg in logs}
    for e in evs:
        if e["type"] == "mod":
            lg = by_key[e["key"]]
            e["owner"] = (lg["topics"][2].lower(), lg["data"][-64:])
    start = None  # round 8 (T12): each touched position's liquidity at the start, from the PoolManager's storage
    if read_slot is not None and pool_id is not None:
        try:
            start = start_positions_v4(lambda k: read_slot(v4_position_slot(pool_id, k)) & ((1 << 128) - 1), evs)
        except (RpcError, ValueError):
            start = None
    conc = position_concentration(start_l, start_tick, evs, frm, to, start)
    if conc is None:
        return {"exempt": False, "largestPositionShare": None, "attributedShare": None, "pass": False}
    return {"exempt": False, "largestPositionShare": conc["largestShareMean"], "attributedShare": conc["attributedMean"],
            "pass": conc["largestShareExact"] <= A18_MAX_POSITION_SHARE}


def measure_recorded_route(rpc, recorder, portal, usdc, asset, block, window=600, floor=None, move_up=None, move_down=None):
    """Run D3 (T5): one recorded route at `block`: DR-C-110 (a), (b), (c) and, for a hooked pool, design §5.2's push cost. The
    logs are the recorder's own Sampled over the week and, for an unexempted (c), the pool's ModifyLiquidity. Read-only."""
    def call(to, sig, *args):
        return rpc.eth_call(to, selector(sig) + "".join(addr_word(a).hex() for a in args), block)

    f = words(call(recorder, "feed(address)", asset))  # eth_call's answers here are hex: `words` reads them
    if len(f) != 11 or not f[0]:
        raise SystemExit(f"measure.py: the recorder {recorder} has no feed for {asset}")
    pool_id = "0x" + f[0].to_bytes(32, "big").hex()
    spacing, max_age, min_samples, feed_floor, band_lo, band_hi, native = f[1], f[2], f[3], f[8], f[9], f[10], bool(f[7])
    floor = feed_floor if floor is None else floor
    k = words(call(recorder, "keyOf(address)", asset))
    c0, c1, fee, hooks = word_addr(k[0]), word_addr(k[1]), k[2], word_addr(k[4])
    block_time = 0.508
    frm = max(block - int((RECORDED_HISTORY_DAYS * 86_400 + 3_600) / block_time), 1)
    samples = current_run(decode_sampled(chunked_logs(rpc, recorder, [T_SAMPLED, "0x" + addr_word(asset).hex()], frm, block)))
    now = int(rpc.block(block)["timestamp"], 16)
    frm_time = int(rpc.block(frm)["timestamp"], 16)
    times = sample_times(rpc, [s[0] for s in samples])
    out = {"asset": asset, "recorder": recorder, "poolId": pool_id, "block": block, "feed": {
        "minSpacing": spacing, "maxAge": max_age, "minSamples": min_samples, "minLiquidity": feed_floor, "bandLo": band_lo,
        "bandHi": band_hi, "nativeCounter": native, "hooks": hooks, "fee": fee}}
    out["a"] = recorded_history(samples, times, now, frm_time)
    out["b"] = recorded_harmonic(samples, times, now, window, floor)
    launch = words(call(portal, "launches(address)", asset))
    locker_pool = bool(int(hooks, 16)) and len(launch) >= 3 and word_addr(launch[0]) == hooks and bool(launch[2])
    logs = []
    if not locker_pool:
        logs = v4_history_logs(rpc, [pool_id], frm + 1, block)
    start = samples[0] if samples else (0, 0, 0, 0)
    out["c"] = recorded_concentration(start[2], start[1], [lg for lg in logs if lg["topics"][0] in (T_SWAP4, T_MODLIQ)],
                                      start[0] or frm, block, locker_pool,
                                      lambda slot: rpc.storage(POOL_MANAGER, slot, frm), pool_id)
    if samples and int(hooks, 16):
        usdc_is_token0 = native or c0 == usdc.lower()
        depth = usdc_depth_usd(samples[-1][2], samples[-1][1], usdc_is_token0, 18 if native else 6)
        try:
            taxes = words(call(hooks, "buyTaxBps()")), words(call(hooks, "sellTaxBps()"))
        except RpcError:
            taxes = [], []
        if all(len(t) == 1 for t in taxes):
            buy, sell = taxes[0][0], taxes[1][0]
            source = "the TaxHook's buyTaxBps / sellTaxBps"
        else:  # a named hook: its LP fee both ways, the cheapest reading
            buy = sell = fee // 100 if fee < 0x800000 else 0
            source = "the key's LP fee (the hook does not answer buyTaxBps)"
        out["noArbitrage"] = {"usdcDepthUsd": round(depth, 2), "buyTaxBps": buy, "sellTaxBps": sell, "taxSource": source,
                              "push5pctUsd": round(no_arbitrage_push_cost_usd(depth, 0.05, buy, sell), 2),
                              "push100pctUsd": round(no_arbitrage_push_cost_usd(depth, 1.0, buy, sell), 2)}
    out["pass"] = out["a"]["pass"] and out["b"]["pass"] and out["c"]["pass"]
    return out


def print_recorded(r):
    a, b, c = r["a"], r["b"], r["c"]
    print(f"recorded route {r['asset']} on {r['recorder']} at block {r['block']:,} (pool {r['poolId']}; hooks "
          f"{r['feed']['hooks']})")
    print(f"  (a) {a['samples']} recorder samples over {a['ageS'] / 86_400:.2f} days (at least {RECORDED_HISTORY_DAYS}), largest "
          f"gap {a['maxGapS']} s (at most {RECORDED_MAX_GAP_S}): {'pass' if a['pass'] else 'FAIL'}")
    print(f"  (b) 7-day minimum of the window's harmonic liquidity {b['harmonicMin']} = {b['harmonicMinOverFloor']} x the "
          f"floor (at least {A18_HARMONIC_MIN_OVER_FLOOR:g}): {'pass' if b['pass'] else 'FAIL'}")
    if c["exempt"]:
        print(f"  (c) exempt: {c['why']}")
    else:
        print(f"  (c) largest position {c['largestPositionShare']} of in-range liquidity-time (at most "
              f"{A18_MAX_POSITION_SHARE:g}; a lower bound, attributed {c['attributedShare']}): "
              f"{'pass' if c['pass'] else 'FAIL'}")
    if r.get("noArbitrage"):
        n = r["noArbitrage"]
        print(f"  no-arbitrage push cost (design §5.2): depth ${n['usdcDepthUsd']:,}, taxes {n['buyTaxBps']} / "
              f"{n['sellTaxBps']} bps ({n['taxSource']}): 5% ${n['push5pctUsd']:,}, 2x ${n['push100pctUsd']:,}; holding is free")
    print(f"DR-C-110: {'passes' if r['pass'] else 'FAILS'} (advisory: M decides, runbook 6.4)")


def recorded_main(argv):
    """`measure.py --recorded-route ASSET --recorder 0x... --portal 0x... --rpc-url arc [--block N] [--window 600]
    [--floor N] [--out F]`: read-only, one recorded route (run D3, T5). A loopback URL only with --rehearsal."""
    ap = argparse.ArgumentParser(prog="measure.py --recorded-route")
    ap.add_argument("--recorded-route", required=True)
    ap.add_argument("--recorder", required=True)
    ap.add_argument("--portal", required=True)
    ap.add_argument("--rpc-url", required=True, type=rpc_arg)
    ap.add_argument("--rehearsal", action="store_true", help="a rehearsal's loopback fork")
    ap.add_argument("--block", type=int)
    ap.add_argument("--window", type=int, default=600)
    ap.add_argument("--floor", type=int)
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    rpc = Rpc(endpoints=[a.rpc_url], rehearsal=a.rehearsal)
    r = measure_recorded_route(rpc, a.recorder, a.portal, QUOTES["USDC"], a.recorded_route, a.block or rpc.head(),
                               a.window, a.floor)
    print_recorded(r)
    if a.out:
        with open(a.out, "w") as f:
            json.dump(r, f, indent=2)
            f.write("\n")
    return 0


# ---------------------------------------------------------------- manipulation-cost model (README §Cost model)
def round_cost_usd(L, sqrt_p, fee_ppm, quote_is_token0, move_bps, usd_per_token1_raw):
    """One push of the quote's USD price by move_bps in a constant-L range, in the cheaper direction.
    Returns (loss + fee, notional) in USD. loss = value the pool keeps after arbitrage restores the price."""
    best = None
    for up in (True, False):
        r = 1 + move_bps / 10_000 if up else 1 - move_bps / 10_000
        # quote price ~ P (token1/token0) if quote is token0, ~ 1/P otherwise
        p_ratio = r if quote_is_token0 else 1 / r
        s0 = sqrt_p / (1 << 96)
        s1 = s0 * math.sqrt(p_ratio)
        p0 = s0 * s0
        dy = L * (s1 - s0)  # pool token1 change
        dx = L * (1 / s1 - 1 / s0)  # pool token0 change
        loss = dy + dx * p0  # token1 raw, valued at P0
        notional = max(dy, 0) + max(dx, 0) * p0
        cost = (loss + notional * fee_ppm / 1e6) * usd_per_token1_raw
        if best is None or cost < best[0]:
            best = (cost, notional * usd_per_token1_raw)
    return best


# ---------------------------------------------------------------- measurement
def venue_pin(key):
    """Run A18: the pinned row of a venue key (arc_constants.py KNOWN_VENUES; imported here, not at the top: it imports
    this module)."""
    import arc_constants  # noqa: E402
    return arc_constants.known_venue_by_key(key)


def measure(rpc, block, log_progress=True, v4_index=None):
    """Every ROUTES pool and (run A12, when `v4_index` is given) every enumerated QUOTE/USDC candidate pool at `block`:
    state, 7-day liquidity history, balances. Each pool entry carries `route` (a ROUTES pool) and `index` (its position
    in the route, None for a candidate)."""
    bad = route_venue_problems()  # run A18: a post-deploy venue's pool is never a deploy route
    if bad:
        raise SystemExit("measure.py: " + "; ".join(bad))
    ch = Chain(rpc)
    ts = ch.ts(block)
    span = 200_000
    block_time = (ts - ch.ts(block - span)) / span
    hist_blocks = int(HISTORY_DAYS * 86_400 / block_time)
    frm = block - hist_blocks
    print(f"  block {block:,} ts {ts} avg block time {block_time:.4f}s; history {frm:,}..{block:,} "
          f"({hist_blocks:,} blocks = {HISTORY_DAYS} d)", flush=True)
    out = {"block": block, "timestamp": ts, "blockTimeS": round(block_time, 5), "historyFromBlock": frm,
           "historyBlocks": hist_blocks, "pools": {}, "quotes": {}}

    twap_pools, v4_pools = [], []
    for q, route in ROUTES.items():
        for i, (kind, ref) in enumerate(route["pools"]):
            if kind == "V4":
                pid, c0, c1 = v4_pool_id(QUOTES[q], *ref)
                if pid != SPEC_V4_IDS[q]:
                    raise SystemExit(f"measure.py: {(q, pid)}")
                v4_pools.append((q, i, pid, ref, c0, c1))
            else:
                twap_pools.append((q, i, kind, ref))
    if v4_index is not None:  # run A12: the enumerated candidates beside the routes (a route pool is never duplicated)
        routed = {route_key(q, kind, ref) for q, route in ROUTES.items() for kind, ref in route["pools"]}
        for key, (q, kind, ref, _fs) in enumerate_candidates(ch, block, v4_index).items():
            if key in routed:
                continue
            if kind == "V4":
                pid, c0, c1 = v4_pool_id(QUOTES[q], *ref)
                v4_pools.append((q, None, pid, ref, c0, c1))
            else:
                twap_pools.append((q, None, kind, ref))
        print(f"  enumerated {len(twap_pools) + len(v4_pools)} QUOTE/USDC pools ({len(routed)} routed)", flush=True)

    # history logs (shared, chunk-aligned)
    print("  fetching TWAP-pool logs ...", flush=True)
    # state is read at the END of block `frm`, so its events are already in it: logs start at frm + 1
    v3logs = chunked_logs(rpc, [p[3] for p in twap_pools], [[T_SWAP, T_MINT, T_BURN]], frm + 1, block)
    print("  fetching v4 logs ...", flush=True)
    v4logs = v4_history_logs(rpc, [p[2] for p in v4_pools], frm + 1, block)
    v3ev, v4ev = decode_v3_events(v3logs), decode_v4_events(v4logs)

    for q, i, kind, pool in twap_pools:
        key = pool.lower()
        t0 = "0x" + ch.call_words(pool, SEL["token0"], block)[0].to_bytes(32, "big")[12:].hex()
        t1 = "0x" + ch.call_words(pool, SEL["token1"], block)[0].to_bytes(32, "big")[12:].hex()
        fee = ch.call_words(pool, SEL["fee"], block)[0]
        spacing = signed(ch.call_words(pool, SEL["tickSpacing"], block)[0], 256)
        st = ch.v3_state(pool, kind, block)
        # Run A12 (the cardinality guard): a pool with cardinality 0 or an uninitialised oldest slot has no observation
        # history to read; it is recorded as such and propose() marks it "not eligible" instead of dividing by a zero
        # window (run A11 crashed propose() on a cardinality-1 pool).
        if st["cardinality"] == 0:
            ob = {"blockTimestamp": ts, "initialized": False}
        else:
            oldest_i = (st["observationIndex"] + 1) % st["cardinality"]
            ob = ch.observation(pool, oldest_i, block)
            if not ob["initialized"]:
                ob = ch.observation(pool, 0, block)
        bal0 = ch.call_words(t0, SEL["balanceOf"] + bytes(12).hex() + pool[2:].lower(), block)[0]
        bal1 = ch.call_words(t1, SEL["balanceOf"] + bytes(12).hex() + pool[2:].lower(), block)[0]
        # a candidate pool created after the history's first block has no state there: its series starts at L = 0
        existed = len(rpc.code(pool, frm)) > 2  # run A18 rule (a): the pool existed at the history's first block
        st0 = ch.v3_state(pool, kind, frm) if existed else {"liquidity": 0, "tick": st["tick"]}
        evs = [e for e in v3ev if e["pool"] == key]
        segs, l_end = liquidity_series(st0["liquidity"], st0["tick"], evs, frm, block)
        swaps = sorted({e["block"] for e in evs if e["type"] == "swap"})
        # Run A18: an Aero CL pool is an EIP-1167 clone of its factory's pinned pool implementation; its code hash is
        # that clone's (arc_constants KNOWN_VENUES poolCodeHash). Anything else is not eligible (unknown pool code).
        want_code = venue_pin(kind).get("poolCodeHash")
        code = {} if want_code is None else {"poolCodeHash": ch.code_hash(pool, block)}
        if code:
            code["poolCodeOk"] = code["poolCodeHash"] == want_code
        out["pools"][key] = {
            "quote": q, "index": i, "route": i is not None, "venue": ALL_VENUES[kind][0], "factory": ALL_VENUES[kind][1],
            "venueKey": kind, "approvedAtDeploy": kind in VENUE, **code, "codeAtHistoryStart": existed,
            "positions7d": position_concentration(st0["liquidity"], st0["tick"], evs, frm, block,
                                                  v3_start_positions(ch, pool, evs, frm) if existed else {}),
            "pool": pool, "token0": t0, "token1": t1, "quoteIsToken0": t0.lower() == QUOTES[q].lower(), "feePpm": fee,
            "tickSpacing": spacing, **st, "oldestObservationAgeS": ts - ob["blockTimestamp"],
            "observationInitialized": ob["initialized"],
            "balance0": bal0, "balance1": bal1,
            "liquidity7d": weighted_stats(segs), "reconstructedEndL": l_end, "_segs": segs,
            "reconstructionMatches": l_end == st["liquidity"], "swaps7d": sum(1 for e in evs if e["type"] == "swap"),
            "swapBlocks7d": len(swaps), "liquidityEvents7d": sum(1 for e in evs if e["type"] == "mod"),
        }
    for q, i, pid, (fee, spacing), c0, c1 in v4_pools:
        st = ch.v4_state(pid, block)
        st0 = ch.v4_state(pid, frm)
        evs = [e for e in v4ev if e["pool"] == pid]
        segs, l_end = liquidity_series(st0["liquidity"], st0["tick"], evs, frm, block)
        swaps = sorted({e["block"] for e in evs if e["type"] == "swap"})
        out["pools"][pid] = {
            "quote": q, "index": i, "route": i is not None, "venue": "UNI_V4_SPOT", "factory": POOL_MANAGER, "poolId": pid,
            "venueKey": "V4", "approvedAtDeploy": True,
            "v4Key": {"currency0": c0, "currency1": c1, "fee": fee, "tickSpacing": spacing, "hooks": "0x" + "00" * 20},
            "token0": c0, "token1": c1, "quoteIsToken0": c0 == QUOTES[q].lower(), "feePpm": fee, "tickSpacing": spacing,
            **st, "liquidity7d": weighted_stats(segs), "reconstructedEndL": l_end,
            "reconstructionMatches": l_end == st["liquidity"], "swaps7d": sum(1 for e in evs if e["type"] == "swap"),
            "swapBlocks7d": len(swaps), "liquidityEvents7d": sum(1 for e in evs if e["type"] == "mod"),
        }
    for q, a in QUOTES.items():
        out["quotes"][q] = {"address": a, "decimals": ch.decimals(a, block)}
    return out, ch


def propose(m, ch):
    """Apply the README's rules to one block's measurements. Returns (config pieces, per-pool table, flags)."""
    block = m["block"]
    flags = []
    pools_out = {}
    for key, p in m["pools"].items():
        q = p["quote"]
        fl = flags if p.get("route", True) else []  # run A12: a candidate's verdict is its table row, never a flag
        qdec = m["quotes"][q]["decimals"]
        spot = usd_per_whole_token(p["sqrtPriceX96"], p["quoteIsToken0"], qdec)
        # token1 raw -> USD: token1 is USDC (quote is token0) or the quote (quote is token1)
        usd_per_token1_raw = 1e-6 if p["quoteIsToken0"] else (spot / 1e18) / 10 ** qdec
        lmin, lmed = p["liquidity7d"]["min"], p["liquidity7d"]["median"]
        row = {"quote": q, "venue": p["venue"], "route": p.get("route", True), "spotUsd": spot / 1e18}
        if "balance0" in p:  # pool token balances in USD (R-QR-4's admission measure: $30,000-$50,000)
            qbal, ubal = (p["balance0"], p["balance1"]) if p["quoteIsToken0"] else (p["balance1"], p["balance0"])
            row["poolTvlUsd"] = round(qbal * spot / 1e18 / 10 ** qdec + ubal / 1e6, 2)
        row["eligible"], row["notEligible"] = eligibility(p, row)
        if not row["eligible"] and p["venue"] != "UNI_V4_SPOT" and not twap_readable(p):
            # Run A12: no observation history to propose a window from (cardinality <= 1, an uninitialised slot, or a
            # ceiling under the 600 s floor): the TWAP arithmetic below would divide by a zero window. A route pool in
            # this state is flagged; a candidate is simply not eligible.
            row.update({"cardinality": p.get("cardinality"), "cardinalityNext": p.get("cardinalityNext"),
                        "oldestObservationAgeS": p.get("oldestObservationAgeS"), "twapWindow": None,
                        "minLiquidity": None, "headroom": None, "feasible": False,
                        "reason": "not eligible: " + "; ".join(row["notEligible"])})
            if p.get("route", True):
                flags.append(f"{q} {p['venue']} {key}: ROUTE POOL NOT ELIGIBLE: {'; '.join(row['notEligible'])}")
            row["a18Rules"] = a18_rules(p, row)  # run A18 item 4 (advisory): rule (b) has no window here
            pools_out[key] = row
            continue
        if p["venue"] == "UNI_V4_SPOT":
            ml = min(int(lmed * MIN_LIQ_FRACTION), p["liquidity"])
            row.update({"altMinLiquidity25pctP5": min(int(p["liquidity7d"]["p5"] * MIN_LIQ_FRACTION), p["liquidity"]),
                        "altMinLiquidity25pctMin": min(int(lmin * MIN_LIQ_FRACTION), p["liquidity"]),
                        "harmonicMinAtWindow7d": None})
            row.update({"twapWindow": 0, "minLiquidity": ml, "reason": "v4 cross-check: window 0 (R-QR-3); "
                        f"minLiquidity = 25% of the 7-day median{' (capped at current L)' if ml == p['liquidity'] else ''}"})
        else:
            card = p["cardinality"]
            wmax = min(card - 1, p["oldestObservationAgeS"])
            wmax_step = (wmax // WINDOW_STEP_S) * WINDOW_STEP_S
            per_round, notional = round_cost_usd(lmin, p["sqrtPriceX96"], p["feePpm"], p["quoteIsToken0"], MOVE_BPS,
                                                 usd_per_token1_raw)
            t_arb = (m["historyBlocks"] * m["blockTimeS"]) / max(p["swapBlocks7d"], 1)
            rounds_needed = math.ceil(TARGET_COST_USD / per_round) if per_round > 0 else math.inf
            w_needed = 0 if rounds_needed <= 1 else (rounds_needed - 1) * t_arb  # rounds(W) = 1 + W / t_arb
            w_needed_step = math.ceil(w_needed / WINDOW_STEP_S) * WINDOW_STEP_S if math.isfinite(w_needed) else math.inf
            feasible = w_needed_step <= wmax_step
            window = min(max(w_needed_step, WINDOW_FLOOR_S), wmax_step) if feasible else wmax_step
            mt, hl = ch.twap(p["pool"], window, block)
            ml = min(int(lmed * MIN_LIQ_FRACTION), hl)  # v2.18 Q1: never above the harmonic-mean L over the window
            cost_at_window = per_round * (1 + window / t_arb)
            per_round_floor, _ = round_cost_usd(ml, p["sqrtPriceX96"], p["feePpm"], p["quoteIsToken0"], MOVE_BPS,
                                                usd_per_token1_raw)
            cost_at_floor = per_round_floor * (1 + window / t_arb)
            per_round_med, _ = round_cost_usd(lmed, p["sqrtPriceX96"], p["feePpm"], p["quoteIsToken0"], MOVE_BPS,
                                              usd_per_token1_raw)
            hmin = harmonic_window_min(p["_segs"], window / m["blockTimeS"])
            twap_usd = usd_per_whole_token(sqrt_ratio_at_tick(mt), p["quoteIsToken0"], qdec)
            row.update({
                "cardinality": card, "cardinalityNext": p["cardinalityNext"],
                "oldestObservationAgeS": p["oldestObservationAgeS"], "windowMaxS": wmax,
                "arbIntervalS": round(t_arb, 2), "roundCostUsd": round(per_round, 2), "roundNotionalUsd": round(notional, 2),
                "windowNeededS": None if not math.isfinite(w_needed) else round(w_needed, 1),
                "twapWindow": window, "harmonicLAtWindow": hl, "twapUsd": twap_usd / 1e18, "meanTick": mt,
                "costAtWindowUsd": round(cost_at_window, 2), "minLiquidity": ml, "costAtFloorUsd": round(cost_at_floor, 2),
                "costAtMedianLUsd": round(per_round_med * (1 + window / t_arb), 2),
                "harmonicMinAtWindow7d": None if hmin is None else int(hmin),
                "altMinLiquidity25pctP5": min(int(p["liquidity7d"]["p5"] * MIN_LIQ_FRACTION), p["liquidity"], hl),
                "altMinLiquidity25pctMin": min(int(lmin * MIN_LIQ_FRACTION), p["liquidity"], hl),
                "feasible": feasible,
                "reason": (f"cost ${per_round:,.0f}/push at 7-day-min L, arb every {t_arb:,.1f}s -> needs "
                           f"{w_needed:,.0f}s; floor {WINDOW_FLOOR_S}s; max {wmax}s (card-1 / oldest obs)")})
            if not feasible:
                fl.append(f"{q} {p['venue']} {key}: no window <= {wmax}s reaches ${TARGET_COST_USD:,} "
                          f"(needs ~{w_needed:,.0f}s at the 7-day minimum L); proposed the maximum {wmax_step}s")
            if cost_at_floor < TARGET_COST_USD:
                fl.append(f"{q} {p['venue']} {key}: at the minLiquidity floor the window costs only "
                          f"${cost_at_floor:,.0f} to move {MOVE_BPS / 100:.0f}%")
        row["headroom"] = headroom(p["liquidity"], row.get("harmonicLAtWindow"), row["minLiquidity"])
        if p["venue"] != "UNI_V4_SPOT":  # run A18 item 4: advisory, never part of `eligible`
            row["a18Rules"] = a18_rules(p, row)
        if not p.get("route", True):  # a candidate: its table row is what matters; no flag lines
            pools_out[key] = row
            continue
        if row["headroom"]["min"] < HEADROOM_FLAG:
            flags.append(f"{q} {p['venue']} {key}: headroom {row['headroom']['min']:.2f}x its floor (< {HEADROOM_FLAG}x)")
        if lmin < 0.1 * lmed:
            flags.append(f"{q} {p['venue']} {key}: 7-day minimum L {lmin:.3g} is <10% of the median {lmed:.3g} "
                         f"(a transient drain); the median floor pauses the quote during one")
        if not p["reconstructionMatches"]:
            flags.append(f"{q} {p['venue']} {key}: log-reconstructed end L {p['reconstructedEndL']} != "
                         f"liquidity() {p['liquidity']} (history stats approximate)")
        pools_out[key] = row
    return pools_out, flags


def twap_readable(p):
    """Run A12: whether a TWAP pool has an observation history a window can be proposed from: cardinality > 1, an
    initialised oldest observation and a ceiling (cardinality - 1, the oldest observation's age, whole minutes) of at
    least the 600 s floor. False means propose() must not run the window arithmetic (it divides by the window)."""
    card = p.get("cardinality") or 0
    if card <= 1 or not p.get("observationInitialized", True):
        return False
    wmax = min(card - 1, p.get("oldestObservationAgeS") or 0)
    return (wmax // WINDOW_STEP_S) * WINDOW_STEP_S >= WINDOW_FLOOR_S


def eligibility(p, row):
    """Run A12, the admission table's verdict for one pool: (eligible, reasons). A TWAP pool is eligible when it has a
    readable observation history (twap_readable), liquidity now and a 7-day median above 0, and pool balances of at
    least TVL_FLOOR_USD (R-QR-4). A v4 pool is never eligible as a route on its own (R-QR-3: a cross-check only, and
    PRICE-1's rule keeps it away from two TWAPs); it is listed with liquidity > 0 as "cross-check only"."""
    why = []
    if p["venue"] == "UNI_V4_SPOT":
        why.append("v4 spot: cross-check only (R-QR-3), never a route beside two TWAPs (PRICE-1)")
        if p["liquidity"] == 0:
            why.append("liquidity 0")
        return False, why
    card = p.get("cardinality") or 0
    if card <= 1:
        why.append(f"cardinality {card} <= 1: no observation history")
    elif not p.get("observationInitialized", True):
        why.append("the oldest observation slot is not initialised")
    elif not twap_readable(p):
        wmax = min(card - 1, p.get("oldestObservationAgeS") or 0)
        why.append(f"window ceiling {wmax}s (cardinality-1 / oldest observation) under the {WINDOW_FLOOR_S} s floor")
    if p.get("poolCodeOk") is False:  # run A18: an Aero CL pool that is not the pinned clone
        why.append(f"pool code {p.get('poolCodeHash')} is not the pinned clone of its venue's pool implementation "
                   "(arc_constants KNOWN_VENUES)")
    if p["liquidity"] == 0:
        why.append("liquidity 0 now")
    if p["liquidity7d"]["median"] == 0:
        why.append("7-day median L is 0")
    tvl = row.get("poolTvlUsd")
    if tvl is not None and tvl < TVL_FLOOR_USD:
        why.append(f"pool balances ${tvl:,.0f} under R-QR-4's ${TVL_FLOOR_USD:,}")
    return not why, why


def admission(m, pools):
    """Run A12: the per-quote admission table. For each token quote, every measured pool (the ROUTES pools and the
    enumerated candidates) with its verdict, and the winner: the eligible TWAP pool with the highest manipulation cost
    at its proposed window (ties: the larger balances). `winnerOutsideRoutes` says a better-qualifying pool exists
    outside the committed route; it changes nothing (the operator chooses, runbook 6.5; remeasure.py routes warns)."""
    out = {}
    for q in QUOTE_ORDER:
        if q == "USDC":
            continue
        cands = []
        for key, p in m["pools"].items():
            if p["quote"] != q:
                continue
            r = pools[key]
            cands.append({
                "key": key, "venue": r["venue"], "route": p.get("route", True), "index": p.get("index"),
                # run A18: the venue (its key and factory) and whether bundle 1 approves it (a DEPLOY venue)
                "venueKey": p.get("venueKey"), "factory": p.get("factory"), "approvedAtDeploy": p.get("approvedAtDeploy", True),
                "feeOrTickSpacing": p["feePpm"] if r["venue"] == "UNI_V3_TWAP" else p["tickSpacing"],
                "eligible": r["eligible"], "notEligible": r["notEligible"], "poolTvlUsd": r.get("poolTvlUsd"),
                "liquidityNow": str(p["liquidity"]), "liquidity7dMedian": str(p["liquidity7d"]["median"]),
                "swapBlocks7d": p["swapBlocks7d"], "cardinality": p.get("cardinality"),
                "oldestObservationAgeS": p.get("oldestObservationAgeS"), "twapWindow": r.get("twapWindow"),
                "minLiquidity": None if r.get("minLiquidity") is None else str(r["minLiquidity"]),
                "costAtWindowUsd": r.get("costAtWindowUsd"), "feasible": r.get("feasible"),
                "headroom": None if not r.get("headroom") else r["headroom"]["min"],
                # run A18 item 4: the three rules (advisory until M approves the defaults; never part of `eligible`)
                "a18Rules": r.get("a18Rules")})
        cands.sort(key=lambda c: (not c["eligible"], -(c["costAtWindowUsd"] or 0), -(c["poolTvlUsd"] or 0), c["key"]))
        elig = [c for c in cands if c["eligible"] and c["venue"] != "UNI_V4_SPOT"]
        # Run A18: the winner is the best eligible pool on a venue approved at deploy; the best on a post-deploy venue
        # (runbook 6.7 approves it first) is named apart and is never `winner`.
        deploy = [c for c in elig if c["approvedAtDeploy"]]
        post = [c for c in elig if not c["approvedAtDeploy"]]
        winner = deploy[0]["key"] if deploy else None
        routes = [c["key"] for c in sorted((c for c in cands if c["route"]), key=lambda c: c["index"])]
        out[q] = {"routes": routes, "winner": winner, "winnerOutsideRoutes": winner is not None and winner not in routes,
                  "postDeployWinner": post[0]["key"] if post else None, "candidates": cands}
    return out


def print_admission(tag, adm):
    print(f"\n== admission table, {tag} (run A12: every QUOTE/USDC pool the venues hold; ROUTES unchanged by this table; "
          "run A18: vkey * = a POST-DEPLOY venue, never a deploy route, runbook 6.7)")
    for q, a in adm.items():
        print(f"  {q}: route {a['routes']}; winner {a['winner']}"
              + ("  <- OUTSIDE THE COMMITTED ROUTE (the operator chooses, runbook 6.5)" if a["winnerOutsideRoutes"] else "")
              + (f"; best on a post-deploy venue {a['postDeployWinner']} (runbook 6.7 first)" if a.get("postDeployWinner")
                 else ""))
        print(f"    {'rt':2} {'venue':15} {'vkey':8} {'fee/sp':>7} {'pool / id':44} {'TVL $':>11} {'L now':>10} {'swapblk':>7} "
              f"{'card':>5} {'win':>5} {'$@win':>11} {'headrm':>6} {'7d':>3} {'hmin/fl':>7} {'top pos':>7} {'A18':>4}  verdict")
        for c in a["candidates"]:
            vk = (c.get("venueKey") or "-") + ("" if c.get("approvedAtDeploy", True) else "*")
            print(f"    {'R' if c['route'] else '-':2} {c['venue']:15} {vk:8} {c['feeOrTickSpacing']:>7} {c['key'][:44]:44} "
                  f"{(c['poolTvlUsd'] or 0):>11,.0f} {int(c['liquidityNow']):>10.3g} {c['swapBlocks7d']:>7} "
                  f"{(c['cardinality'] if c['cardinality'] is not None else '-'):>5} "
                  f"{(c['twapWindow'] if c['twapWindow'] is not None else '-'):>5} "
                  f"{(c['costAtWindowUsd'] or 0):>11,.0f} {(c['headroom'] if c['headroom'] is not None else '-'):>6} "
                  f"{a18_cols(c.get('a18Rules'))}  "
                  f"{'eligible' if c['eligible'] else 'not eligible: ' + '; '.join(c['notEligible'])}"
                  + ("" if not c.get("a18Rules") or c["a18Rules"]["pass"] else "; A18: " + "; ".join(c["a18Rules"]["fails"])))


def a18_cols(a):
    """Run A18 item 4: the table's four rule columns (history 7 days, harmonic minimum / floor, the largest position's
    share, the verdict); a v4 pool has none."""
    if not a:
        return f"{'-':>3} {'-':>7} {'-':>7} {'-':>4}"
    h = {True: "yes", False: "no", None: "-"}[a["historyAtStart"]]
    # run A21 (T5): 4 decimals, rounded toward the failing side (floor4 / ceil4), never `.3g` / `.0%`
    r = "-" if a["harmonicMinOverFloor"] is None else f"{a['harmonicMinOverFloor']:.4f}"
    s = "-" if a["largestPositionShare"] is None else f"{a['largestPositionShare']:.4f}"
    return f"{h:>3} {r:>7} {s:>7} {'ok' if a['pass'] else 'FAIL':>4}"


def headroom(l_now, h_window, floor):
    """L now / floor and (TWAP) harmonic-mean L over the window / floor; `min` is the smaller (the reader compares the
    harmonic value for a TWAP pool and current L for v4; current L leads the harmonic one down in a drain). Ratios are
    rounded to 4 decimals so the JSON is stable. A zero floor (a dead candidate pool) gives infinite ratios, never a
    division error (run A12)."""
    if floor == 0:
        return {"lNowOverFloor": math.inf, "harmonicOverFloor": None if h_window is None else math.inf, "min": math.inf}
    out = {"lNowOverFloor": round(l_now / floor, 4),
           "harmonicOverFloor": None if h_window is None else round(h_window / floor, 4)}
    out["min"] = min(v for v in (out["lNowOverFloor"], out["harmonicOverFloor"]) if v is not None)
    return out


def quote_prices(m, pools):
    """The registry's rule (R-QR-3) on the proposed config: 1 pool -> its TWAP; 2 TWAPs -> mean; TWAP + v4 -> TWAP."""
    prices = {"USDC": 10 ** 18}
    for q, route in ROUTES.items():
        twaps = [int(pools[k]["twapUsd"] * 1e18) for k, p in m["pools"].items()
                 if p["quote"] == q and p["venue"] != "UNI_V4_SPOT" and p.get("route", True)]
        prices[q] = sum(twaps) // len(twaps)
    return prices


def _code_hash(rpc, a, block):
    return "0x" + keccak256(bytes.fromhex(rpc.code(a, block)[2:])).hex()


def measure_safe_proxies(rpc, block):
    """IA-F3 (V-A-02): one SafeProxy runtime code hash per version, or an assertion error. See SAFE_PROXY_FACTORIES."""
    creation_topics = [topic("ProxyCreation(address,address)"), topic("ProxyCreationL2(address,address,bytes,uint256)")]
    out = []
    for ver, factory, fch in SAFE_PROXY_FACTORIES:
        if ver not in SAFE_VERSIONS:
            raise SystemExit(f"measure.py: factory {factory}: {ver} is not an admitted Safe version {SAFE_VERSIONS}")
        got = _code_hash(rpc, factory, block)
        if got != fch:
            raise SystemExit(f"measure.py: SafeProxyFactory v{ver} {factory}: code hash {got} at block {block}, not canonical {fch}")
        raw = bytes.fromhex(rpc.eth_call(factory, selector("proxyCreationCode()"), block)[2:])
        creation = raw[64:64 + int.from_bytes(raw[32:64], "big")]
        derived = set()
        for _, s, sv, _ in SAFE_SINGLETONS:  # the constructor argument only fills slot 0: one runtime per version
            if sv != ver:
                continue
            rt = rpc.call("eth_call", [{"data": "0x" + creation.hex() + addr_word(s).hex()}, hex(block)])
            derived.add("0x" + keccak256(bytes.fromhex(rt[2:])).hex())
        if len(derived) != 1:
            raise SystemExit(f"measure.py: v{ver}: the factory's proxy runtime differs by singleton: {derived}")
        h = derived.pop()
        print(f"  safe proxy     v{ver} factory {factory} code hash {got[:18]}... = canonical; its proxyCreationCode "
              f"deploys runtime {h}")
        singletons = {s.lower() for _, s, sv, _ in SAFE_SINGLETONS if sv == ver}
        samples = []
        for sver, proxy, created in SAFE_PROXY_SAMPLES:
            if sver != ver:
                continue
            logs = rpc.logs(factory, [creation_topics, "0x" + "00" * 12 + proxy[2:].lower()], created, created)
            if not logs:
                raise SystemExit(f"measure.py: v{ver} sample {proxy}: no ProxyCreation log from {factory} at block {created}")
            at = max(block, created)
            ph = _code_hash(rpc, proxy, at)
            s0 = "0x" + hex(rpc.storage(proxy, 0, at))[2:].rjust(40, "0")
            if ph != h:
                raise SystemExit(f"measure.py: v{ver} sample {proxy}: code hash {ph} at block {at}, not the factory's runtime {h}")
            if s0 not in singletons:
                raise SystemExit(f"measure.py: v{ver} sample {proxy}: slot 0 {s0} is not a v{ver} singleton")
            samples.append({"proxy": proxy, "singleton": s0, "createdAtBlock": created, "readAtBlock": at})
            print(f"    proxy {proxy} (created {created:,}, singleton {s0[:10]}...) code hash = {h[:18]}...")
        if not samples:
            raise SystemExit(f"measure.py: v{ver}: no real proxy sample to confirm the factory's runtime")
        out.append((ver, factory, fch, h, samples))
    return out


def measure_safe(rpc, block):
    """IA3-005 / IA-R3b: the config's safeChecks block. For each singleton, eth_call VERSION() and eth_getCode at
    `block` (read-only); refuses unless VERSION() is the recorded one and the code hash is the canonical deployment's.
    IA-F3 (V-A-02): and each version's SafeProxy runtime code hash (measure_safe_proxies)."""
    for name, a, ver, ch in SAFE_SINGLETONS:
        if ver not in SAFE_VERSIONS:
            raise SystemExit(f"measure.py: {name} {a}: {ver} is not an admitted Safe version {SAFE_VERSIONS}")
        raw = bytes.fromhex(rpc.eth_call(a, selector("VERSION()"), block)[2:])
        n = int.from_bytes(raw[32:64], "big") if len(raw) >= 64 else 0
        v = raw[64:64 + n].decode()
        if v != ver:
            raise SystemExit(f"measure.py: {name} {a}: VERSION() = {v!r} at block {block}, not {ver}")
        got = _code_hash(rpc, a, block)
        if got != ch:
            raise SystemExit(f"measure.py: {name} {a}: code hash {got} at block {block}, not the canonical v{ver} {ch}")
        print(f"  safe singleton {name:7} v{v} {a} code hash {got[:18]}... = canonical")
    for name, a, ver, ch in SAFE_FALLBACK_HANDLERS:
        if ver not in SAFE_VERSIONS:
            raise SystemExit(f"measure.py: {name} {a}: {ver} is not an admitted Safe version {SAFE_VERSIONS}")
        got = _code_hash(rpc, a, block)
        if got != ch:
            raise SystemExit(f"measure.py: {name} {a}: code hash {got} at block {block}, not the canonical v{ver} {ch}")
        print(f"  safe handler   v{ver} {a} code hash {got[:18]}... = canonical")
    for ver, a, ch in SAFE_TO_L2_SETUPS:  # IA-F3b
        if ver not in SAFE_VERSIONS:
            raise SystemExit(f"measure.py: SafeToL2Setup {a}: {ver} is not an admitted Safe version {SAFE_VERSIONS}")
        got = _code_hash(rpc, a, block)
        if got != ch:
            raise SystemExit(f"measure.py: SafeToL2Setup v{ver} {a}: code hash {got} at block {block}, not the canonical {ch}")
        print(f"  safe toL2Setup v{ver} {a} code hash {got[:18]}... = canonical")
    proxies = measure_safe_proxies(rpc, block)
    return {
        "_comment": "IA3-005 (v2.24 §0.16) and IA-R3b (M's Q1 answer): the deploy gate (_requireReady) and the checker "
                    "refuse unless addresses.safe is a Safe v1.4.1 or v1.5.0 proxy: slot 0 (its singleton) is one of "
                    "`singletons`, its VERSION() equals that singleton's `singletonVersions` entry (and is 1.4.1 or "
                    "1.5.0: the gate compiles in that set), getOwners() answers and excludes the deploy key, "
                    "threshold >= 2, no module (getModulesPaginated), no guard (GuardManager's slot), no module guard "
                    "(v1.5.0 ModuleManager's MODULE_GUARD_STORAGE_SLOT, empty on every version: IA-R3c), the pauser "
                    "and every addresses.hotKeys entry not an owner (IA-R3b, IA-R3c), nor addresses.canaryTrader or "
                    "addresses.keeper when non-null (hot keys without being listed; IA-R3d); and (M's Q2 answer) the "
                    "fallback handler (FallbackManager's slot) is zero or the `fallbackHandlers` entry whose version "
                    "is the Safe's. IA-R3c: extcodehash of the singleton, and of a non-zero handler, must equal its "
                    "`singletonCodeHashes` / `fallbackHandlerCodeHashes` entry. "
                    "Each singleton's VERSION() and every contract's runtime code hash were read on Arc at "
                    "measuredAtBlock by tools/deploy-config/measure.py (eth_call, eth_getCode, read-only); each code "
                    "hash equals the canonical deployment's in safe-global/safe-deployments (the handlers answer no "
                    "VERSION(); the hash is what identifies their version). IA-F3 (V-A-02): extcodehash of "
                    "addresses.safe itself must equal the `proxyCodeHashes` entry whose `proxyVersions` entry is its "
                    "singleton's version: the SafeProxy runtime, measured as the runtime each version's canonical "
                    "SafeProxyFactory (`proxyFactories`, code hash = safe-deployments' `proxyFactoryCodeHashes`) "
                    "deploys from its proxyCreationCode(), and equal to the code of every real proxy in "
                    "`proxySamples` (each one's ProxyCreation log from that factory re-read; read at its creation "
                    "block when that is after measuredAtBlock). IA-F3b: no view shows a module or owner that "
                    "setup's (to, data) delegatecall wrote without linking it, so tools/deploy-config/safe_creation.py "
                    "verifies addresses.safeCreationTx off chain (runbook §5.3): setup's `to` is zero with empty data, "
                    "or the `toL2Setups` entry of the Safe's version (code hash = safe-deployments' "
                    "`toL2SetupCodeHashes`) with data exactly setupToL2(that version's SafeL2 singleton).",
        "singletons": [a for _, a, _, _ in SAFE_SINGLETONS],
        "singletonNames": [n for n, _, _, _ in SAFE_SINGLETONS],
        "singletonVersions": [v for _, _, v, _ in SAFE_SINGLETONS],
        "singletonCodeHashes": [h for _, _, _, h in SAFE_SINGLETONS],
        "fallbackHandlers": [a for _, a, _, _ in SAFE_FALLBACK_HANDLERS],
        "fallbackHandlerNames": [n for n, _, _, _ in SAFE_FALLBACK_HANDLERS],
        "fallbackHandlerVersions": [v for _, _, v, _ in SAFE_FALLBACK_HANDLERS],
        "fallbackHandlerCodeHashes": [h for _, _, _, h in SAFE_FALLBACK_HANDLERS],
        "proxyVersions": [v for v, _, _, _, _ in proxies],
        "proxyCodeHashes": [h for _, _, _, h, _ in proxies],
        "proxyFactories": [f for _, f, _, _, _ in proxies],
        "proxyFactoryCodeHashes": [fh for _, _, fh, _, _ in proxies],
        "proxySamples": {v: s for v, _, _, _, s in proxies},
        "toL2Setups": [a for _, a, _ in SAFE_TO_L2_SETUPS],
        "toL2SetupVersions": [v for v, _, _ in SAFE_TO_L2_SETUPS],
        "toL2SetupCodeHashes": [h for _, _, h in SAFE_TO_L2_SETUPS],
        "measuredAtBlock": block,
    }


def build_config(pin, pin_pools, pin_flags, head, head_check, rpc_note, safe_checks):
    prices = quote_prices(pin, pin_pools)
    quotes = {}
    for q in QUOTE_ORDER:
        dec = pin["quotes"][q]["decimals"]
        price = prices[q]
        mcr = -(-MIN_CRANK_USD * 10 ** (dec + 18) // price)  # ceil($1 / price), raw units
        qo = {"address": QUOTES[q], "decimals": dec, "isUsd": q == "USDC", "kind": "TOKEN",
              "flags": FLAG_FEE_ON_TRANSFER if q == "ARGUS" else 0,
              "admitAtDeploy": q not in NOT_AT_DEPLOY,
              "priceUsd1e18AtPin": str(price), "minCrankRaw": str(mcr), "pricePools": [], "maxDeviationBps": 0}
        if q in NOT_AT_DEPLOY:
            qo["notAdmittedReason"] = NOT_AT_DEPLOY[q]
        if q != "USDC":
            qo["maxDeviationBps"] = ROUTES[q]["maxDeviationBps"]
            for key, p in sorted(((k, p) for k, p in pin["pools"].items() if p["quote"] == q and p.get("route", True)),
                                 key=lambda kp: kp[1]["index"]):
                r = pin_pools[key]
                e = {"venue": p["venue"], "factory": p["factory"], "twapWindow": r["twapWindow"],
                     "minLiquidity": str(r["minLiquidity"])}
                l7 = p["liquidity7d"]
                e["measured"] = {  # informative: what the values were proposed from (not applied by any script)
                    "cardinality": p.get("cardinality"), "cardinalityNext": p.get("cardinalityNext"),
                    "oldestObservationAgeS": p.get("oldestObservationAgeS"), "liquidityNow": str(p["liquidity"]),
                    "liquidity7dMin": str(l7["min"]), "liquidity7dP5": str(l7["p5"]),
                    "liquidity7dMedian": str(l7["median"]), "liquidity7dMax": str(l7["max"]),
                    "harmonicLAtWindow": None if "harmonicLAtWindow" not in r else str(r["harmonicLAtWindow"]),
                    "harmonicMinAtWindow7d": None if r.get("harmonicMinAtWindow7d") is None else str(r["harmonicMinAtWindow7d"]),
                    "swapBlocks7d": p["swapBlocks7d"], "poolTvlUsd": r.get("poolTvlUsd"),
                    "costAtWindowUsd": r.get("costAtWindowUsd"), "costAtFloorUsd": r.get("costAtFloorUsd"),
                    "costAtMedianLUsd": r.get("costAtMedianLUsd"), "feasible": r.get("feasible"),
                    "blocksBelow10pctOfMedian7d": l7["blocksBelow10pctOfMedian"],
                    "altMinLiquidity25pctP5": str(r["altMinLiquidity25pctP5"]),
                    "altMinLiquidity25pctMin": str(r["altMinLiquidity25pctMin"]),
                    "headroomAtPin": r["headroom"], "reason": r["reason"]}
                if p["venue"] == "UNI_V4_SPOT":
                    e.update({"pool": "0x" + "00" * 20, "poolId": p["poolId"], "v4Key": p["v4Key"]})
                else:
                    e.update({"pool": p["pool"], "poolId": "0x" + "00" * 32,
                              "v4Key": {"currency0": "0x" + "00" * 20, "currency1": "0x" + "00" * 20, "fee": 0,
                                        "tickSpacing": 0, "hooks": "0x" + "00" * 20}})
                qo["pricePools"].append(e)
        quotes[q] = qo
    baskets = []
    for name, sym, cs in STANDARD_BASKETS:
        units = []
        for c in cs:
            dec = pin["quotes"][c]["decimals"]
            units.append(str(round(BASKET_USD_EACH * 10 ** (dec + 18) / prices[c])))
        value = sum(int(u) * prices[c] // 10 ** pin["quotes"][c]["decimals"] for u, c in zip(units, cs))
        baskets.append({"name": name, "symbol": sym, "constituents": cs,
                        "constituentAddresses": [QUOTES[c] for c in cs], "unitAmounts": units,
                        "expectedUsd1e18": str(value),
                        "expectedMinCrankRaw": str(-(-10 ** 36 // value))})
    zap = []
    for _, _, cs in STANDARD_BASKETS:
        for c in cs:
            if c == "USDC":
                continue
            prim = next(p for p in pin["pools"].values() if p["quote"] == c and p.get("route", True) and p["index"] == 0)
            if prim["pool"] not in zap:
                zap.append(prim["pool"])
    return {
        "_comment": "Portal 9 deploy config (spec v2.18 §0 item 10b / §0.10, §10 steps 3-4), with the rules M approved "
                    "in v2.18 §0.10. Generated by tools/deploy-config/measure.py; do not hand-edit numbers, re-run it. "
                    "Raw uint values are decimal strings. Addresses marked null are M's or the team's to fill before "
                    "the deploy scripts run (v2.18 Q6: they refuse to run while any required one is null). Five quotes "
                    "are admitted at deploy (Tooling D1 I2 admitted all seven; run A12, M 2026-10-25: WETH is not; "
                    "run A17, M 2026-10-27: GBPA is not; see each one's notAdmittedReason; the Safe admits them later, "
                    "runbook 6.4). EURC prices from the "
                    "Uniswap v3 fee-500 pool alone (maxDeviationBps 0; run A17, M 2026-10-27; run A12 had two TWAP pools, "
                    "Aero Lite primary).",
        "spec": "ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md",
        "status": "APPROVED (v2.18 §0.10) - values re-measured at P7 and re-approved by M before the Safe applies them",
        "chainId": CHAIN_ID,
        "measuredAtBlock": pin["block"], "measuredAtTimestamp": pin["timestamp"],
        "headCheck": head_check,
        "rpc": rpc_note,
        "policy": {"targetCostUsd": TARGET_COST_USD, "moveBps": MOVE_BPS, "minLiquidityFraction": MIN_LIQ_FRACTION,
                   "windowFloorS": WINDOW_FLOOR_S, "windowStepS": WINDOW_STEP_S, "historyDays": HISTORY_DAYS,
                   "minCrankUsd": MIN_CRANK_USD, "basketUsdEachConstituent": BASKET_USD_EACH},
        "addresses": {
            # IA-F3b: the Safe's creation transaction hash, verified off chain by safe_creation.py; kept on --write.
            "safe": None, "safeCreationTx": None, "pauser": None, "deployer": None, "buybackWallet": None, "teamWallet": None,
            "create2Deployer": "0x4e59b44847b379578588920ca78fbf26c0b4956c",
            "poolManager": POOL_MANAGER, "positionManager": "0x6049c9a0e26405C0985f9E3685C87d0aE917f82B",
            "universalRouter": "0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1",
            "argusFeeOnTransferException": ARGUS_TOKEN,
            # v2.22 R17c Q5: the canary's trader (a team wallet M names) and keeper (the production keeper wallet);
            # null refuses at the canary (its scripts and Safe bundles), not at the deploy stages.
            "canaryTrader": None, "keeper": None,
            HOT_KEYS: [],
            COLD_SIGNER: None,
            SAFE_OWNERS: None, SAFE_THRESHOLD: None, TREASURY_ADD_ON: None,
        },
        "safeChecks": safe_checks,
        "priceVenues": [{"kind": "UNI_V3_TWAP", "factory": UNI_V3_FACTORY, "reader": "ArgusV6UniV3TwapReader"},
                        {"kind": "AERO_LITE_TWAP", "factory": AERO_LITE_FACTORY, "reader": "ArgusV6AeroLiteTwapReader"},
                        {"kind": "UNI_V4_SPOT", "factory": POOL_MANAGER, "reader": "ArgusV6UniV4SpotReader"}],
        "priceReadGasCap": 150_000,
        "quoteOrder": QUOTE_ORDER,
        "quotes": quotes,
        "baskets": baskets,
        "line": {
            "launchFee": 0, "treasuryBps": 3000,
            "dexFactories": [{"factory": UNI_V3_FACTORY, "kind": "V3_FEE", "kindId": 1},
                             {"factory": AERO_LITE_FACTORY, "kind": "CL_TICKSPACING", "kindId": 2},
                             {"factory": UNI_V2_FACTORY, "kind": "V2", "kindId": 0}],
            "identityProviders": ["x", "github"],
            "identitySigners": {"count": 3, "threshold": 2, "signers": [],
                                "note": "empty at deploy; the Safe calls setSignerSet before launches unpause (v2.14)"},
            "buybackBps": 8000,  # R-FR-2 / §6.12 default, the FeeRouter's constructor value (no call needed)
            # IA3-006 (v2.24 §0.16): the TakeoverDesk's R-CTO-2 parameters the checker asserts. The constructor's
            # defaults (src/ArgusV6TakeoverDesk.sol); no bundle sets them. lapse 14 days, inactivityWindow 3 days (s).
            "takeoverDesk": {"holdBps": 1000, "burnBps": 500, "lapse": 1_209_600, "minAge": 0,
                             "inactivityWindow": 259_200, "fee": "250000000"},
        },
        "zapPoolWhitelist": zap,
        "deploy": {
            "_comment": DEPLOY_COMMENT,
            "saltNamespace": SALT_NAMESPACE,
            "order": DEPLOY_ORDER,
            "salts": {n: "0x" + keccak256(f"{SALT_NAMESPACE}:{n}".encode()).hex() for n in DEPLOY_ORDER},
            "usdc": USDC,
            "requiredAddresses": REQUIRED_ADDRESSES,
            "requiredCode": ["safe"],
        },
        "flags": pin_flags,
    }


def summarize(tag, m, pools):
    print(f"\n== {tag}: block {m['block']:,} (ts {m['timestamp']})")
    print(f"{'quote':7} {'venue':15} {'rt':2} {'card':>5} {'next':>5} {'oldest':>7} {'L now':>11} {'L7 min':>11} "
          f"{'L7 med':>11} {'L7 max':>11} {'swapblk':>7} {'win':>5} {'minLiq':>11} {'$@win':>12} {'$@floor':>10} {'TVL $':>11}")
    for k, p in m["pools"].items():
        r = pools[k]
        l7 = p["liquidity7d"]
        win = r["twapWindow"] if r.get("twapWindow") is not None else "-"
        ml = f"{r['minLiquidity']:>11.3g}" if r.get("minLiquidity") is not None else f"{'-':>11}"
        print(f"{p['quote']:7} {p['venue']:15} {'R' if p.get('route', True) else '-':2} {p.get('cardinality', '-'):>5} "
              f"{p.get('cardinalityNext', '-'):>5} {p.get('oldestObservationAgeS', '-'):>7} {p['liquidity']:>11.3g} "
              f"{l7['min']:>11.3g} {l7['median']:>11.3g} {l7['max']:>11.3g} {p['swapBlocks7d']:>7} {win:>5} {ml} "
              f"{r.get('costAtWindowUsd') or 0:>12,.0f} {r.get('costAtFloorUsd') or 0:>10,.0f} {r.get('poolTvlUsd') or 0:>11,.0f}"
              f"{'' if p['reconstructionMatches'] else '  (recon!=)'}{'' if r['eligible'] else '  (not eligible)'}")


def keep_inputs(cfg, old_cfg):
    """--write: carry over what M or the team filled in (v2.18 Q6) from the file being replaced: the input, canary and
    hot-key addresses, the Safe's creation transaction, (j) the cold identity signer and a lowered freshness limit.
    line.identitySigners.signers is NOT kept (runbook §1 row 15)."""
    old = old_cfg.get("addresses", {})
    for k in INPUT_ADDRESSES + CANARY_ADDRESSES + [HOT_KEYS, SAFE_CREATION_TX, COLD_SIGNER, SAFE_OWNERS, SAFE_THRESHOLD,
                                                    TREASURY_ADD_ON]:
        if old.get(k):
            cfg["addresses"][k] = old[k]
    if MAX_AGE_KEY in old_cfg:  # (j): a lowered freshness limit survives a re-measure
        cfg[MAX_AGE_KEY] = old_cfg[MAX_AGE_KEY]
    if SAFE_PIN in old_cfg:  # round 10: the owner ruling's pinned Safe (safe_pin.py) is an input, kept as it is
        cfg[SAFE_PIN] = old_cfg[SAFE_PIN]
    hosts = (old_cfg.get("rpc") or {}).get("paidNodeHosts")
    if hosts:  # AF-13: the paid node's pinned host is an input, kept like the addresses
        cfg.setdefault("rpc", {})["paidNodeHosts"] = hosts
    if "_standIns" in old_cfg:  # run A12: a rehearsal config keeps its own header; the generated comment moves aside
        new = {"_comment": old_cfg["_comment"], "_standIns": old_cfg["_standIns"], "_committedComment": cfg["_comment"]}
        new.update({k: v for k, v in cfg.items() if k != "_comment"})
        new["status"] = old_cfg.get("status", new["status"])
        return new
    return cfg


def main():
    if "--recorded-route" in sys.argv:  # run D3 (T5): one recorded route; nothing else of this tool runs
        return recorded_main(sys.argv[1:])
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--block", type=int, default=PIN_BLOCK, help="block the proposal is computed at (default the pin)")
    ap.add_argument("--no-head", action="store_true", help="skip the current-head re-measurement")
    ap.add_argument("--head-block", type=int, help="fix the 'head' block (reproducible re-runs)")
    ap.add_argument("--config", default=CONFIG_PATH,
                    help=f"the config file --write reads and writes (default {os.path.relpath(CONFIG_PATH, REPO)})")
    ap.add_argument("--write", action="store_true", help="write the --config file")
    ap.add_argument("--measurements", default=os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-deploy-measurements.json"))
    ap.add_argument("--history-days", type=float, default=HISTORY_DAYS, help="liquidity history length (default 7)")
    ap.add_argument("--safe-only", action="store_true",
                    help="measure only the safeChecks block at --block; with --write, replace only that block")
    ap.add_argument("--no-enumerate", action="store_true",
                    help="run A12: skip the factory enumeration and the admission table (smoke runs only)")
    add_rpc_args(ap)  # run A18 item 8: serial, 2,000-block single-address logs, backoff (the official host's limits)
    ap.add_argument("--v4-index", default=V4_POOL_INDEX_PATH,
                    help=f"run A12: the hookless v4 pool index with its scan cursor (default "
                         f"{os.path.relpath(V4_POOL_INDEX_PATH, REPO)}); rewritten whenever the cursor advances")
    args = ap.parse_args()
    globals()["HISTORY_DAYS"] = args.history_days
    path = os.path.abspath(args.config)  # IA-R3d 2: --write reads and writes this file (its addresses kept as before)
    shown = os.path.relpath(path, REPO) if path.startswith(REPO + os.sep) else path

    rpc = Rpc(verbose=True, **rpc_kwargs(args))
    cid = int(rpc.call("eth_chainId", [], cache=False), 16)
    if cid != CHAIN_ID:
        raise SystemExit(f"measure.py: chain id {cid} != {CHAIN_ID}")
    t0 = time.time()
    if args.safe_only:
        print(f"measuring the Safe contracts at block {args.block:,}")
        sc = measure_safe(rpc, args.block)
        if args.write:  # every other key is kept byte-for-byte (the file is json.dump(indent=2) output)
            with open(path) as f:
                cfg = json.load(f)
            cfg["safeChecks"] = sc
            with open(path, "w") as f:
                json.dump(cfg, f, indent=2)
                f.write("\n")
            print(f"wrote safeChecks in {shown} ({os.path.getsize(path):,} bytes)")
        print(f"done in {time.time() - t0:.0f}s; {rpc.requests} requests, {rpc.cache_hits} cache hits")
        return
    hb = None if args.no_head else (args.head_block or rpc.head())
    v4_index = None
    if not args.no_enumerate:  # run A12: the v4 pool index scanned once up to the higher block
        v4_index = load_v4_index(args.v4_index)
        print(f"scanning the PoolManager's Initialize logs from block {v4_index['cursorBlock'] + 1:,} to "
              f"{max(args.block, hb or 0):,} (the v4 pool index; a re-run starts at the cursor)", flush=True)
        v4_index, scanned = scan_v4_pools(rpc, max(args.block, hb or 0), v4_index)
        if scanned:
            save_v4_index(v4_index, args.v4_index)
            print(f"  scanned {scanned:,} blocks; {len(v4_index['pools'])} hookless QUOTE/USDC pools in the index "
                  f"({v4_index.get('initializeLogsSeen', 0)} Initialize logs seen); wrote "
                  f"{os.path.relpath(args.v4_index, REPO) if os.path.abspath(args.v4_index).startswith(REPO) else args.v4_index}")
        else:
            print(f"  cursor {v4_index['cursorBlock']:,} already covers it; {len(v4_index['pools'])} pools in the index")
    print(f"measuring at the proposal block {args.block:,}")
    pin, pin_ch = measure(rpc, args.block, v4_index=v4_index)
    pin_pools, pin_flags = propose(pin, pin_ch)
    summarize("proposal block", pin, pin_pools)
    pin_adm = admission(pin, pin_pools) if v4_index is not None else None
    if pin_adm is not None:
        print_admission(f"block {args.block:,}", pin_adm)
    head_check, head, head_adm = None, None, None
    if not args.no_head:
        print(f"\nmeasuring at the head {hb:,}")
        head, head_ch = measure(rpc, hb, v4_index=v4_index)
        head_pools, head_flags = propose(head, head_ch)
        summarize("head (proposed values re-checked)", head, head_pools)
        head_adm = admission(head, head_pools) if v4_index is not None else None
        if head_adm is not None:
            print_admission(f"head {hb:,}", head_adm)
        # the proposal block's values must still hold at the head (the ROUTES pools; candidates are table rows only)
        problems, head_room = [], {}
        for k, p in head["pools"].items():
            if not p.get("route", True) or k not in pin_pools:
                continue
            r = pin_pools[k]
            hl = None
            if p["venue"] != "UNI_V4_SPOT":
                if r["twapWindow"] > p["cardinality"] - 1:
                    problems.append(f"{p['quote']} {k}: window {r['twapWindow']} > head cardinality-1 {p['cardinality'] - 1}")
                _, hl = head_ch.twap(p["pool"], r["twapWindow"], head["block"])
                if r["minLiquidity"] > hl:
                    problems.append(f"{p['quote']} {k}: minLiquidity {r['minLiquidity']} > head harmonic L {hl}")
            elif r["minLiquidity"] > p["liquidity"]:
                problems.append(f"{p['quote']} {k}: minLiquidity {r['minLiquidity']} > head L {p['liquidity']}")
            head_room[k] = {"quote": p["quote"], "venue": p["venue"], "liquidityNow": str(p["liquidity"]),
                            "harmonicLAtWindow": None if hl is None else str(hl),
                            **headroom(p["liquidity"], hl, r["minLiquidity"])}
        head_check = {"block": head["block"], "timestamp": head["timestamp"], "proposedValuesHold": not problems,
                      "problems": problems, "headroomOfPinFloors": head_room, "headProposalWouldBe": {
                          k: {"twapWindow": head_pools[k]["twapWindow"], "minLiquidity": str(head_pools[k]["minLiquidity"])}
                          for k in head_pools if head["pools"][k].get("route", True)}}
        print("\nhead check:", "proposed values hold" if not problems else problems)
    for mm in (pin, head):
        for pp in (mm or {}).get("pools", {}).values():
            pp.pop("_segs", None)
    with open(args.measurements, "w") as f:
        json.dump({"proposalBlock": pin, "proposal": pin_pools, "flags": pin_flags, "head": head,
                   "headCheck": head_check, "admission": pin_adm, "headAdmission": head_adm}, f, indent=1, default=str)
    print(f"\nmeasurements: {args.measurements}")
    print("flags:" if pin_flags else "flags: none")
    for fl in pin_flags:
        print("  -", fl)
    cfg = build_config(pin, pin_pools, pin_flags, head, head_check,
                       # Tooling D1 I9a / DEPLOY-9: the official endpoints only, never ARC_RPC_URL (it may carry a
                       # paid key, and this file is committed).
                       {"endpoints": list(OFFICIAL_ENDPOINTS), "methods": "eth_call, eth_getLogs, eth_getBlockByNumber, "
                        "eth_getStorageAt, eth_getCode, eth_chainId, eth_blockNumber (read-only)",
                        # AF-13: the paid node's host(s), an input (empty until Potato / M set it); keep_inputs keeps it
                        "paidNodeHosts": []},
                       measure_safe(rpc, args.block))
    print("\nquotes:")
    for q in QUOTE_ORDER:
        print(f"  {q:7} dec {cfg['quotes'][q]['decimals']:>2}  price ${int(cfg['quotes'][q]['priceUsd1e18AtPin']) / 1e18:,.6f}"
              f"  minCrankRaw {cfg['quotes'][q]['minCrankRaw']}"
              f"{'' if cfg['quotes'][q]['admitAtDeploy'] else '  NOT ADMITTED AT DEPLOY (notAdmittedReason)'}")
    for b in cfg["baskets"]:
        print(f"  basket {b['name']}: units {b['unitAmounts']} expected ${int(b['expectedUsd1e18']) / 1e18:.6f}")
    print(f"  zap whitelist {cfg['zapPoolWhitelist']}")
    if args.write:
        if os.path.exists(path):  # keep the input addresses M or the team filled in (v2.18 Q6)
            with open(path) as f:
                cfg = keep_inputs(cfg, json.load(f))  # run A12: a rehearsal config comes back re-headed
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            json.dump(cfg, f, indent=2)
            f.write("\n")
        print(f"wrote {shown} ({os.path.getsize(path):,} bytes)")
    print(f"done in {time.time() - t0:.0f}s; {rpc.requests} requests, {rpc.cache_hits} cache hits")


if __name__ == "__main__":
    main()
