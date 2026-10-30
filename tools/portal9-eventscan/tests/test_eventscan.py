"""Unit tests for tools/portal9-eventscan (no network: a fake transport serves fixture logs).

Run from the repo root:  python3 -m unittest discover -s tools/portal9-eventscan/tests -v

The clean event list below is written by hand from the deploy sequence (stage A/B constructors and wiring, bundle 1,
bundle 2, step 9's signer set, the canary), NOT derived from `expected_state`, so a bug in the expected set cannot
cancel out in the comparison. `fixtures/clean_logs.json` freezes the encoded logs; a test re-encodes and compares.
"""
import copy
import json
import tempfile
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.dirname(HERE)
REPO = os.path.abspath(os.path.join(TOOL, "..", ".."))
sys.path.insert(0, TOOL)
import abi  # noqa: E402
import eventscan  # noqa: E402
import scan  # noqa: E402
from solevents import keccak256  # noqa: E402

FIX = os.path.join(HERE, "fixtures")
CONFIG = os.path.join(FIX, "config.json")
PREDICTED = os.path.join(FIX, "predicted.json")
CHAIN_HEX = hex(5042)
TABLE = eventscan.event_table()
with open(PREDICTED) as f:
    PRED = json.load(f)
C = {r: PRED["line"][r] for r in PRED["line"]}
C["Portal"] = PRED["portal"]["address"]


def a(h):
    return "0x" + h * 20


SAFE, PAUSER, BUYBACK, TEAM = a("5a"), a("9a"), a("b0"), a("7e")
DEPLOYER = a("de")
USDC, EURC, XAUM, ARGUS = "0x3600000000000000000000000000000000000000", a("e0"), a("aa"), a("a9")
F3, F2, PM = a("f3"), a("f2"), a("44")
P1, P2 = a("a1"), a("a2")
BASKET = a("bb")
ZERO = "0x" + "00" * 20
Z32 = "0x" + "00" * 32


def k32(s):
    return "0x" + s.encode().ljust(32, b"\0").hex()


def kecc(s):
    return "0x" + keccak256(s.encode()).hex()


V3, V4 = k32("UNI_V3_TWAP"), k32("UNI_V4_SPOT")


def pool(reader, cur, kind, addr, pid, q0, window, minl):
    return {"reader": reader, "currentPriceOnly": cur, "kind": kind, "pool": addr, "poolId": pid,
            "quoteIsToken0": q0, "usdDecimals": 6, "twapWindow": window, "minLiquidity": minl}


EURC_POOLS = [pool(C["UniV3TwapReader"], False, V3, P1, Z32, False, 600, 43694589724216),
              pool(C["UniV4SpotReader"], True, V4, PM, "0x" + "eb" * 32, False, 0, 2570616157231)]
ARGUS_POOLS = [pool(C["UniV3TwapReader"], False, V3, P2, Z32, True, 1200, 917962724001284736)]


def deploy_events():
    """Stage A and B: constructor events, then the deployer's one-shot wiring (Portal9PortalStage.sol)."""
    w = {"tokenFactory": C["TokenFactory"], "partsFactory": C["PartsFactory"], "hookFactory": C["HookFactory"],
         "laneExecutor": C["LaneExecutor"], "creatorRegistry": C["CreatorRegistry"],
         "takeoverDesk": C["TakeoverDesk"], "identityClaims": C["IdentityClaims"], "vestingVault": C["VestingVault"],
         "basketFactory": C["BasketFactory"], "zap": C["Zap"]}
    return [
        (100, "LineControl", "PauserSet", {"oldPauser": ZERO, "newPauser": PAUSER}),
        (100, "LineControl", "TreasuryBpsSet", {"oldBps": 0, "newBps": 3000}),
        # Delta D1 (I9): LineControl's constructor pauses launches and says so
        (100, "LineControl", "LaunchesPausedSet", {"oldPaused": False, "newPaused": True, "by": DEPLOYER}),
        (102, "FeeRouter", "WalletsSet", {"oldBuyback": ZERO, "oldTeam": ZERO, "newBuyback": BUYBACK,
                                          "newTeam": TEAM}),
        (102, "FeeRouter", "BuybackBpsSet", {"oldBps": 0, "newBps": 8000}),
        (104, "IdentityClaims", "ProviderAdded", {"provider": k32("x")}),
        (104, "IdentityClaims", "ProviderAdded", {"provider": k32("github")}),
        (120, "LaneExecutor", "PortalSet", {"portal": C["Portal"]}),
        (121, "IdentityClaims", "Wired", {"registry": C["CreatorRegistry"], "portal": C["Portal"]}),
        (122, "CreatorRegistry", "Wired", {"portal": C["Portal"], "takeoverDesk": C["TakeoverDesk"],
                                           "identityClaims": C["IdentityClaims"]}),
        (123, "TakeoverDesk", "Wired", {"portal": C["Portal"]}),
        (124, "TokenFactory", "PortalSet", {"portal": C["Portal"]}),
        (125, "PartsFactory", "PortalSet", {"portal": C["Portal"]}),
        (126, "HookFactory", "PortalSet", {"portal": C["Portal"]}),
        (127, "Portal", "Wired", {"w": w}),
    ]


def admit(block, quote, is_usd, dec, sym, mcr, flags, kind=0):
    return (block, "QuoteRegistry", "QuoteAdmitted", {"quote": quote, "kind": kind, "isUsd": is_usd, "decimals": dec,
                                                      "symbolHash": kecc(sym), "minCrankRaw": mcr, "flags": flags})


def pools_set(block, quote, pools, band):
    return (block, "QuoteRegistry", "PricePoolsSet", {
        "quote": quote, "oldPools": [], "oldMaxDeviationBps": 0, "oldPriceSourceHash": Z32, "newPools": pools,
        "newMaxDeviationBps": band, "newPriceSourceHash": "0x" + "77" * 32})


def bundle1_events():
    """Bundle 1, in Portal9SafeBundle.s.sol's `_configureTxs` order, all in one block."""
    b = 200
    return [
        (b, "LineControl", "LaunchesPausedSet", {"oldPaused": False, "newPaused": True, "by": SAFE}),
        (b, "QuoteRegistry", "PriceReaderSet", {"kind": V3, "oldReader": ZERO, "newReader": C["UniV3TwapReader"],
                                                "currentPriceOnly": False}),
        (b, "QuoteRegistry", "PriceVenueSet", {"factory": F3, "oldApproved": False, "oldKind": Z32,
                                               "newApproved": True, "newKind": V3}),
        (b, "QuoteRegistry", "PriceReaderSet", {"kind": V4, "oldReader": ZERO, "newReader": C["UniV4SpotReader"],
                                                "currentPriceOnly": True}),
        (b, "QuoteRegistry", "PriceVenueSet", {"factory": PM, "oldApproved": False, "oldKind": Z32,
                                               "newApproved": True, "newKind": V4}),
        (b, "QuoteRegistry", "PriceReadGasCapSet", {"oldCap": 150000, "newCap": 150000}),
        admit(b, USDC, True, 6, "USDC", 1000000, 0),
        admit(b, EURC, False, 6, "EURC", 888435, 0),
        admit(b, ARGUS, False, 18, "ARGUS", 62202229300080814174, 2),
        pools_set(b, EURC, EURC_POOLS, 25),
        pools_set(b, ARGUS, ARGUS_POOLS, 0),
        (b, "LineControl", "LaunchFeeSet", {"oldFee": 0, "newFee": 0}),
        (b, "LineControl", "TreasuryBpsSet", {"oldBps": 3000, "newBps": 3000}),
        (b, "LineControl", "DexFactoryAdded", {"factory": F3, "kind": 1}),
        (b, "LineControl", "DexFactoryAdded", {"factory": F2, "kind": 0}),
        (b, "QuoteRegistry", "BasketFactorySet", {"oldFactory": ZERO, "newFactory": C["BasketFactory"]}),
        (b, "FeeRouter", "BasketFactorySet", {"oldFactory": ZERO, "newFactory": C["BasketFactory"]}),
        (b, "Zap", "PoolWhitelistSet", {"pool": P1, "oldAllowed": False, "newAllowed": True}),
        (b, "Zap", "PoolWhitelistSet", {"pool": P2, "oldAllowed": False, "newAllowed": True}),
        (b, "FeeRouter", "WalletsSet", {"oldBuyback": BUYBACK, "oldTeam": TEAM, "newBuyback": BUYBACK,
                                        "newTeam": TEAM}),
    ]


def bundle2_and_signers():
    cs, us, h = [USDC, EURC], [500000, 444217], "0x" + "cd" * 32
    return [
        admit(300, BASKET, False, 18, "bUSDC-EURC", 1000000415625400885, 0, kind=1),
        (300, "QuoteRegistry", "BasketAdmitted", {"basket": BASKET, "compositionHash": h, "constituents": cs,
                                                  "unitAmounts": us}),
        (300, "BasketFactory", "BasketCreated", {"basket": BASKET, "constituents": cs, "unitAmounts": us,
                                                 "compositionHash": h, "name": "USDC/EURC 50/50",
                                                 "symbol": "bUSDC-EURC"}),
        (310, "IdentityClaims", "SignerSetChanged", {"signers": [a("51"), a("52"), a("53")], "threshold": 2}),
    ]


# Vesting vault V5: the EURC canary's dev lock (script/CanaryPortal9.s.sol DEV_LOCK_*): the opening buy's output, half
# locked in the vault for the Safe (7 daily tranches, the first 1 day after inclusion), half liquid to the Safe.
DEV_OUT, DEV_AT = 4_000_000 * 10 ** 18 + 1, 1_760_000_000


def dev_lock_events(blk, tok, lock_id=1, amount=DEV_OUT // 2, beneficiary=SAFE):
    return [
        (blk, "VestingVault", "Locked", {"id": lock_id, "token": tok, "beneficiary": beneficiary,
                                         "depositor": C["Portal"], "amount": amount, "firstUnlock": DEV_AT + 86400,
                                         "interval": 86400, "count": 7}),
        (blk, "Portal", "OpeningBuy", {"token": tok, "recipient": SAFE, "quoteIn": 52_000_000, "tokensOut": DEV_OUT}),
    ]


def canary_events():
    out, blk = [], 400
    for i, q in enumerate([USDC, EURC, ARGUS, BASKET]):
        tok = "0x" + ("%02x" % (0x70 + i)) * 20
        launched = {"token": tok, "creator": SAFE, "quote": q, "poolId": "0x" + "99" * 32, "hook": a("68"),
                    "escrow": a("e5"), "locker": a("10"), "positionId": 1 + i, "payoutMode": 0,
                    "payoutHash": "0x" + "88" * 32, "identityKey": Z32, "buyTax": 300, "sellTax": 300,
                    "alloc": [2000, 4000, 2000, 2000], "treasuryBps": 3000, "tickStart": -887220,
                    "tickBond": -600, "quotePriceUsd": 10 ** 18, "launchFee": 0, "launcher": SAFE}
        out += [
            (blk, "LineControl", "LaunchesPausedSet", {"oldPaused": True, "newPaused": False, "by": SAFE}),
            (blk, "QuoteRegistry", "BondPriceUpdated", {"quote": q, "price": 10 ** 18, "updatedAt": blk}),
            (blk, "Portal", "Launched", launched),
            (blk, "Portal", "SeedBurned", {"token": tok, "quoteIn": 10000, "tokensBurned": 5}),
        ] + (dev_lock_events(blk, tok) if q == EURC else []) + [
            (blk, "LineControl", "LaunchesPausedSet", {"oldPaused": False, "newPaused": True, "by": SAFE}),
        ]
        blk += 1
    return out


def all_events(stage="final"):
    evs = deploy_events() + bundle1_events() + bundle2_and_signers()
    return evs + (canary_events() if stage == "final" else [])


def encode_log(block, role, name, args, log_index, tx_index=0):
    ev = TABLE[role][name]
    topics = [ev["topic0"]]
    data = []
    for p in ev["params"]:
        if p["indexed"]:
            topics.append(abi.encode_topic(p["tree"], args[p["name"]]))
        else:
            data.append(p)
    blob = abi.encode([p["tree"] for p in data], [args[p["name"]] for p in data])
    return {"address": C[role], "topics": topics, "data": "0x" + blob.hex(), "blockNumber": hex(block),
            "blockHash": block_hash(block),
            "transactionHash": "0x" + keccak256(f"{block}:{tx_index}".encode()).hex(),
            "transactionIndex": hex(tx_index), "logIndex": hex(log_index), "removed": False}


def to_logs(events):
    out, per_block = [], {}
    for block, role, name, args in events:
        i = per_block.get(block, 0)
        per_block[block] = i + 1
        out.append(encode_log(block, role, name, args, i))
    return out


def block_hash(block):
    return "0x" + keccak256(str(block).encode()).hex()


def block_time(block):
    """The fixture chain's block timestamps: the EURC canary's dev lock (block 401) is at DEV_AT."""
    return DEV_AT + (block - 401)


class FakeChain:
    """A transport serving eth_chainId / eth_blockNumber / eth_getLogs / eth_getBlockByNumber from fixture logs."""

    def __init__(self, logs, head=10_000, max_range=1000, chain=CHAIN_HEX, rate_limit_first=0, duplicate=False,
                 drop=None):
        self.logs, self.head, self.max_range, self.chain = logs, head, max_range, chain
        self.rate_limit_left = rate_limit_first
        self.duplicate = duplicate
        self.drop = drop  # R2-T-9: a callable (from, to, n) -> logs to leave out of the n-th eth_getLogs answer
        self.calls = []

    def __call__(self, url, body, timeout):
        req = json.loads(body)
        m, params = req["method"], req["params"]
        self.calls.append((m, params))
        if self.rate_limit_left:
            self.rate_limit_left -= 1
            return 429, b"Too Many Requests"
        if m == "eth_chainId":
            return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": self.chain}).encode()
        if m == "eth_blockNumber":
            return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": hex(self.head)}).encode()
        if m == "eth_getLogs":
            q = params[0]
            frm, to = int(q["fromBlock"], 16), int(q["toBlock"], 16)
            if to - frm + 1 > self.max_range:
                return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "error": {
                    "code": -32005, "message": "Log response size exceeded. Maximum allowed number of requested "
                                               f"blocks is {self.max_range}"}}).encode()
            addrs = {x.lower() for x in q["address"]}
            got = [lg for lg in self.logs if frm <= int(lg["blockNumber"], 16) <= to and lg["address"] in addrs]
            if self.drop:
                n = sum(1 for c in self.calls if c[0] == "eth_getLogs")
                gone = self.drop(frm, to, n)
                got = [lg for lg in got if lg not in gone]
            if self.duplicate:
                got = got + got
            return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": got}).encode()
        if m == "eth_getBlockByNumber":
            n = int(params[0], 16)
            return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": {
                "number": hex(n), "hash": block_hash(n), "timestamp": hex(block_time(n))}}).encode()
        return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "error": {"code": -32601, "message": "nope"}}).encode()



def rpc_argv(*urls):
    """AF-13: the scan takes `--rpc-url arc` / `arc2` (ARC_RPC_URL / ARC_RPC_URL_2), never a URL on the command line;
    a loopback node may still be named by its URL. Sets the variables and returns the argv words."""
    out = []
    os.environ.pop("ARC_RPC_URL_2", None)
    for i, u in enumerate(urls):
        if eventscan.deploy_rpc.is_loopback(u):
            out += ["--rpc-url", u]
            continue
        alias, var = (("arc", "ARC_RPC_URL"), ("arc2", "ARC_RPC_URL_2"))[i]
        os.environ[var] = u
        out += ["--rpc-url", alias]
    return out

def run(events=None, stage="final", frm=1, to=1000, chunk=1000, chain=None, config=CONFIG, report=None, logs=None):
    if logs is None:
        logs = to_logs(events if events is not None else all_events(stage))
    chain = chain or FakeChain(logs)
    lines = []
    report = report or os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-eventscan-test-report.json")
    args = eventscan.parse_args(["--from-block", str(frm), "--to-block", str(to), "--stage", stage, "--config", config,
                                 "--predicted", PREDICTED, *rpc_argv("https://rpc.mainnet.arc.io"), "--chunk",
                                 str(chunk), "--report", report])
    code = eventscan.run(args, transport=chain, sleep=lambda s: None, log=lines.append)
    with open(report) as f:
        rep = json.load(f)
    return code, rep, lines, chain


def kinds(rep):
    return sorted((d["kind"], d["registry"]) for d in rep["differences"])


class TestClean(unittest.TestCase):
    def test_clean_final(self):
        code, rep, lines, _ = run()
        self.assertEqual(rep["differences"], [], "\n".join(lines))
        self.assertEqual(code, 0)
        self.assertEqual(rep["result"], "CLEAN")
        self.assertEqual(rep["logs"]["total"], len(all_events()))
        self.assertEqual(rep["logs"]["unknown"], 0)
        self.assertIn("Portal9 eventscan CLEAN", lines)
        self.assertEqual(rep["endpoints"], ["rpc.mainnet.arc.io"])  # Tooling D1 DEPLOY-9: hosts only, never a key

    def test_clean_configured(self):
        code, rep, lines, _ = run(stage="configured")
        self.assertEqual((code, rep["differences"]), (0, []), "\n".join(lines))

    def test_canary_launch_at_configured_stage_is_extra(self):
        code, rep, _, _ = run(events=all_events("final"), stage="configured")
        self.assertEqual(code, 1)
        # V5: the EURC canary's dev lock is a vault lock before the canary stage too
        self.assertEqual(kinds(rep), [("EXTRA", "devLocks")] + [("EXTRA", "launches")] * 4)

    def test_frozen_fixture_logs(self):
        """The committed encoded logs equal a fresh encoding (catches drift in the encoder or the event table)."""
        with open(os.path.join(FIX, "clean_logs.json")) as f:
            frozen = json.load(f)
        self.assertEqual(frozen, to_logs(all_events()))
        code, rep, _, _ = run(logs=frozen)
        self.assertEqual((code, rep["differences"]), (0, []))


class TestDifferences(unittest.TestCase):
    def test_extra_quote_not_admitted_in_config(self):
        code, rep, lines, _ = run(events=all_events() + [admit(500, XAUM, False, 18, "XAUM", 1, 0)])
        self.assertEqual(code, 1)
        self.assertEqual(kinds(rep), [("EXTRA", "quotes")])
        self.assertIn("XAUM: admitAtDeploy is false", rep["differences"][0]["note"])
        self.assertTrue(any(ln.startswith("EXTRA    quotes: " + XAUM) for ln in lines), lines)

    def test_extra_unknown_quote(self):
        code, rep, _, _ = run(events=all_events() + [admit(500, a("77"), False, 18, "EVIL", 1, 0)])
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "quotes")]))
        self.assertEqual(rep["differences"][0]["note"], "not in the config")

    def test_extra_dex_factory(self):
        extra = (500, "LineControl", "DexFactoryAdded", {"factory": a("fe"), "kind": 3})
        code, rep, _, _ = run(events=all_events() + [extra])
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "dexFactories")]))
        self.assertEqual(rep["differences"][0]["key"], a("fe"))

    def test_missing_zap_pool(self):
        evs = [e for e in all_events() if not (e[2] == "PoolWhitelistSet" and e[3]["pool"] == P2)]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "zapPools")]))
        self.assertEqual(rep["differences"][0]["key"], P2)

    def test_extra_zap_pool(self):
        extra = (500, "Zap", "PoolWhitelistSet", {"pool": a("a3"), "oldAllowed": False, "newAllowed": True})
        code, rep, _, _ = run(events=all_events() + [extra])
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "zapPools")]))
        self.assertEqual(rep["differences"][0]["key"], a("a3"))

    def test_zap_pool_removed_later_is_missing(self):
        off = (500, "Zap", "PoolWhitelistSet", {"pool": P1, "oldAllowed": True, "newAllowed": False})
        code, rep, _, _ = run(events=all_events() + [off])
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "zapPools")]))

    def test_missing_price_pools(self):
        evs = [e for e in all_events() if not (e[2] == "PricePoolsSet" and e[3]["quote"] == ARGUS)]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "pricePools")]))

    def test_changed_min_liquidity(self):
        bad = copy.deepcopy(ARGUS_POOLS)
        bad[0]["minLiquidity"] -= 1
        code, rep, _, _ = run(events=all_events() + [pools_set(500, ARGUS, bad, 0)])
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "pricePools")]))

    def test_replaced_reader_stays_extra(self):
        """isPriceReader never clears: a reader registered then replaced is still EXTRA."""
        rogue = (500, "QuoteRegistry", "PriceReaderSet", {"kind": V3, "oldReader": C["UniV3TwapReader"],
                                                          "newReader": a("66"), "currentPriceOnly": False})
        back = (501, "QuoteRegistry", "PriceReaderSet", {"kind": V3, "oldReader": a("66"),
                                                         "newReader": C["UniV3TwapReader"], "currentPriceOnly": False})
        code, rep, _, _ = run(events=all_events() + [rogue, back])
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "priceReaders")]))

    def test_extra_basket_and_extra_venue(self):
        evs = all_events() + [
            (500, "BasketFactory", "BasketCreated", {"basket": a("bc"), "constituents": [USDC, ARGUS],
                                                     "unitAmounts": [1, 2], "compositionHash": Z32, "name": "n",
                                                     "symbol": "s"}),
            (501, "QuoteRegistry", "PriceVenueSet", {"factory": a("fa"), "oldApproved": False, "oldKind": Z32,
                                                     "newApproved": True, "newKind": V3})]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "baskets"), ("EXTRA", "priceVenues")]))

    def test_dex_factory_kind_corrected_is_extra(self):
        """Tooling D1 (I9): DexFactoryKindCorrected is classified and replayed; no deploy step corrects a kind, so a
        correction is reported even when it lands on the config's kind."""
        fix = (500, "LineControl", "DexFactoryKindCorrected", {"factory": F3, "oldKind": 1, "newKind": 0})
        code, rep, _, _ = run(events=all_events() + [fix])
        self.assertEqual(code, 1)
        self.assertIn(("EXTRA", "dexFactories"), kinds(rep))
        self.assertTrue(any("DexFactoryKindCorrected 1 -> 0" in (x.get("note") or "") for x in rep["differences"]))
        self.assertEqual(TABLE["LineControl"]["DexFactoryKindCorrected"]["class"], eventscan.REGISTRY)

    def test_launches_left_unpaused(self):
        evs = all_events() + [(600, "LineControl", "LaunchesPausedSet",
                               {"oldPaused": True, "newPaused": False, "by": SAFE})]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "pause")]))

    def test_admin_action_and_foreign_launch(self):
        evs = all_events() + [(600, "IdentityClaims", "IdentityEmergencySweep",
                               {"token": USDC, "to": a("66"), "amount": 1})]
        launched = dict(canary_events()[2][3], token=a("71"), creator=a("66"), launcher=a("66"))
        evs.append((601, "Portal", "Launched", launched))
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "adminActions"), ("EXTRA", "launches")]))
        self.assertEqual([x["note"] for x in rep["differences"] if x["registry"] == "launches"],
                         ["a launch whose creator is not the Safe"])

    def test_impersonated_creator_launch(self):
        """AF-121 (v2.32): a contract's WALLET launch naming the Safe as creator of record is not a canary: `Launched`
        names the real launcher, and a launch the Safe did not make is reported even though `creator` is the Safe."""
        launched = dict(canary_events()[2][3], token=a("71"), creator=SAFE, launcher=a("66"))
        evs = all_events() + [(601, "Portal", "Launched", launched)]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "launches")]))
        x = next(x for x in rep["differences"] if x["registry"] == "launches")
        self.assertEqual(x["note"], "a launch naming the Safe as creator that the Safe did not launch")
        self.assertEqual(x["actual"]["launcher"], a("66"))

    def test_missing_canary(self):
        evs = [e for e in all_events() if not (e[2] == "Launched" and e[3]["quote"] == BASKET)]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "launches")]))

    def test_signer_set_differs(self):
        evs = [e for e in all_events() if e[2] != "SignerSetChanged"]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "identitySigners")] * 2))

    def test_unknown_topic(self):
        logs = to_logs(all_events())
        stray = dict(logs[0], topics=["0x" + "ab" * 32], logIndex="0x63")
        code, rep, _, _ = run(logs=logs + [stray])
        self.assertEqual((code, kinds(rep)), (1, [("UNKNOWN", "events")]))

    def test_desk_setting_changed_from_default(self):
        evs = all_events() + [(600, "TakeoverDesk", "FeeSet", {"oldValue": 250000000, "newValue": 1})]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "deskSettings")]))


class TestChunking(unittest.TestCase):
    def test_chunk_boundary(self):
        """Events on the last block of one chunk and the first block of the next are each counted once."""
        evs = all_events()
        boundary = [(999, "QuoteRegistry", "BondPriceUpdated", {"quote": EURC, "price": 1, "updatedAt": 999}),
                    (1000, "QuoteRegistry", "BondPriceUpdated", {"quote": EURC, "price": 2, "updatedAt": 1000}),
                    (1001, "QuoteRegistry", "BondPriceUpdated", {"quote": EURC, "price": 3, "updatedAt": 1001})]
        code, rep, lines, chain = run(events=evs + boundary, frm=1, to=1001, chunk=500)
        self.assertEqual((code, rep["differences"]), (0, []), "\n".join(lines))
        self.assertEqual(rep["logs"]["total"], len(evs) + 3)
        self.assertEqual(rep["state"]["activity"]["QuoteRegistry.BondPriceUpdated"], 4 + 3)
        ranges = [(int(p[0]["fromBlock"], 16), int(p[0]["toBlock"], 16)) for m, p in chain.calls
                  if m == "eth_getLogs"]
        self.assertEqual(ranges, [(1, 500), (501, 1000), (1001, 1001)])

    def test_range_refusal_splits(self):
        """A chunk over the RPC's limit (a measured limit message) halves until it fits; nothing lost."""
        chain = FakeChain(to_logs(all_events()), max_range=300)
        code, rep, _, _ = run(chain=chain, frm=1, to=1000, chunk=1000)
        self.assertEqual((code, rep["differences"]), (0, []))
        self.assertGreater(rep["rpc"]["splits"], 0)
        ranges = [(int(p[0]["fromBlock"], 16), int(p[0]["toBlock"], 16)) for m, p in chain.calls
                  if m == "eth_getLogs" and int(p[0]["toBlock"], 16) - int(p[0]["fromBlock"], 16) < 300]
        covered = sorted(b for lo_, hi in ranges for b in range(lo_, hi + 1))
        self.assertEqual(covered, list(range(1, 1001)))

    def test_duplicates_dropped(self):
        chain = FakeChain(to_logs(all_events()), duplicate=True)
        code, rep, _, _ = run(chain=chain)
        self.assertEqual((code, rep["differences"]), (0, []))
        self.assertEqual(rep["rpc"]["duplicatesDropped"], len(all_events()))

    def test_rate_limit_backs_off(self):
        chain = FakeChain(to_logs(all_events()), rate_limit_first=3)
        code, rep, _, _ = run(chain=chain)
        self.assertEqual(code, 0)
        self.assertEqual(rep["rpc"]["retries"], 3)

    def test_wrong_chain_refused(self):
        chain = FakeChain([], chain=hex(1))
        lines = []
        args = eventscan.parse_args(["--from-block", "1", "--to-block", "10", "--stage", "final", "--config", CONFIG,
                                     "--predicted", PREDICTED, *rpc_argv("https://rpc.mainnet.arc.io")])
        with self.assertRaises(scan.RpcError):
            eventscan.run(args, transport=chain, sleep=lambda s: None, log=lines.append)
        self.assertTrue(any("DROPPED" in ln for ln in lines))

    def test_I9a_third_party_endpoint_refused(self):
        """Tooling D1 I9a: the scan uses only ARC_RPC_URL and Arc's official endpoints; another is refused before any
        request, host only in the message."""
        chain = FakeChain([])
        for u in ("https://5042.rpc.thirdweb.com", "https://arc.drpc.org/KEY5"):  # as ARC_RPC_URL (AF-13: unpinned)
            args = eventscan.parse_args(["--from-block", "1", "--to-block", "10", "--stage", "final", "--config",
                                         CONFIG, "--predicted", PREDICTED, *rpc_argv(u)])
            with self.assertRaises(eventscan.InputError) as cm:
                eventscan.run(args, transport=chain, sleep=lambda s: None, log=lambda s: None)
            self.assertIn("Tooling D1 I9a", str(cm.exception))
            self.assertNotIn("KEY5", str(cm.exception))
        self.assertEqual(chain.calls, [])

    def test_RA_T_5_block_timestamp_must_be_the_asked_block(self):
        """Re-audit RA-T-5: `block_timestamp` refuses an answer for another block number (a node behind or confused),
        not only another hash."""
        def transport(url, body, timeout):
            req = json.loads(body)
            if req["method"] == "eth_chainId":
                return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": CHAIN_HEX}).encode()
            asked = int(req["params"][0], 16)
            got = asked + 1 if asked == 50 else asked
            return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "result": {
                "number": hex(got), "timestamp": hex(1_000 + got), "hash": "0x" + "%064x" % got}}).encode()
        client = scan.Client(["https://rpc.mainnet.arc.io"], int(CHAIN_HEX, 16), transport=transport, sleep=lambda s: None,
                             log=lambda s: None)
        self.assertEqual(client.block_timestamp(49), 1_049)  # control
        with self.assertRaisesRegex(scan.RpcError, "no such block in the answer"):
            client.block_timestamp(50)

    def test_RA_T_3_loopback_only_with_a_rehearsal_config(self):
        """Re-audit RA-T-3: with the production config (no `_standIns`) a loopback node is refused before any request,
        like any other non-official endpoint; the rehearsal's config (`_standIns`) reads its local fork."""
        import tempfile
        with open(CONFIG) as f:
            c = json.load(f)
        prod, rehearsal = dict(c), dict(c, _standIns={"safe": "0x" + "5a" * 20})
        prod.pop("_standIns", None)
        d = tempfile.mkdtemp()
        for name, cfg, refused in (("prod.json", prod, True), ("rehearsal.json", rehearsal, False)):
            path = os.path.join(d, name)
            with open(path, "w") as f:
                json.dump(cfg, f)
            for u in ("http://127.0.0.1:8545", "http://[::1]:8545"):
                chain = FakeChain([])
                args = eventscan.parse_args(["--from-block", "1", "--to-block", "10", "--stage", "final", "--config",
                                             path, "--predicted", PREDICTED, "--rpc-url", u])
                if refused:
                    with self.assertRaises(eventscan.InputError) as cm:
                        eventscan.run(args, transport=chain, sleep=lambda s: None, log=lambda s: None)
                    self.assertIn("_standIns", str(cm.exception))
                    self.assertEqual(chain.calls, [], u)
                else:
                    try:
                        eventscan.run(args, transport=chain, sleep=lambda s: None, log=lambda s: None)
                    except eventscan.InputError as e:
                        self.assertNotIn("refusing RPC host", str(e))
                    except Exception:  # noqa: BLE001  (the empty fake chain may fail later; the host was accepted)
                        pass
                    self.assertTrue(chain.calls, u)

    def test_I9a_rate_limit_retries_the_same_endpoint(self):
        urls = []
        chain = FakeChain([], rate_limit_first=2)

        def transport(url, body, timeout):
            urls.append(url)
            return chain(url, body, timeout)
        c = scan.Client(["https://rpc.mainnet.arc.io", OFFICIAL_2], 5042, transport=transport,
                        sleep=lambda s: None, log=lambda s: None)
        c.head()
        self.assertEqual(set(urls), {"https://rpc.mainnet.arc.io"}, urls)

    def test_non_read_method_refused(self):
        c = scan.Client(["https://rpc.mainnet.arc.io"], 5042, transport=FakeChain([]), sleep=lambda s: None,
                        log=lambda s: None)
        with self.assertRaises(scan.RpcError):
            c.call("eth_sendRawTransaction", ["0x00"])

    def test_classify_measured_messages(self):
        self.assertEqual(scan.classify('{"code": -32005, "message": "Log response size exceeded. Maximum allowed '
                                       'number of requested blocks is 1000"}'), "range")
        self.assertEqual(scan.classify('{"message": "ranges over 10000 blocks are not supported on free plan", '
                                       '"code": 35}'), "range")
        self.assertEqual(scan.classify('{"message": "Too Many Requests"}'), "rate")


EURC_TOKEN = "0x" + "71" * 20  # canary_events' EURC canary token (i == 1)


class TestDevLock(unittest.TestCase):
    """Vesting vault V5: at --stage final the vault holds exactly the EURC canary's dev lock, and nothing before."""

    def without_dev_lock(self):
        return [e for e in all_events() if e[2] not in ("Locked", "OpeningBuy")]

    def test_the_canary_dev_lock_is_clean(self):
        code, rep, lines, _ = run()
        self.assertEqual((code, rep["differences"]), (0, []), "\n".join(lines))
        self.assertEqual(len(rep["state"]["devLocks"]), 1)
        self.assertEqual(rep["expected"]["devLock"]["quote"], "EURC")
        self.assertIn("  devLocks           ok", lines)

    def test_missing_dev_lock(self):
        code, rep, _, _ = run(events=self.without_dev_lock())
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "devLocks")]))

    def test_a_lock_without_its_opening_buy(self):
        evs = [e for e in all_events() if e[2] != "OpeningBuy"]
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "devLocks")]))
        self.assertIn("no single OpeningBuy", rep["differences"][0]["note"])

    def test_wrong_amount_beneficiary_or_schedule(self):
        for change, want in ((dict(amount=DEV_OUT // 2 + 1), "amount"), (dict(beneficiary=a("66")), "beneficiary")):
            evs = self.without_dev_lock() + dev_lock_events(401, EURC_TOKEN, **change)
            code, rep, _, _ = run(events=evs)
            self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]), change)
            d = rep["differences"][0]
            self.assertNotEqual(d["expected"][want], d["actual"][want])
        ev = dev_lock_events(401, EURC_TOKEN)
        ev[0][3]["count"] = 6
        code, rep, _, _ = run(events=self.without_dev_lock() + ev)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]))

    def test_another_lock_before_the_final_unpause_is_extra(self):
        evs = all_events() + dev_lock_events(600, "0x" + "70" * 20, lock_id=2)[:1]  # a lock of the USDC canary token
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "devLocks")]))
        evs = all_events() + dev_lock_events(600, EURC_TOKEN, lock_id=2)[:1]  # a second lock of the EURC canary
        code, rep, _, _ = run(events=evs)
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "devLocks")]))

    def test_release_is_activity_and_a_sweep_is_an_admin_action(self):
        rel = (600, "VestingVault", "Released", {"id": 1, "token": EURC_TOKEN, "beneficiary": SAFE,
                                                  "amount": 1, "releasedTotal": 1})
        code, rep, _, _ = run(events=all_events() + [rel])
        self.assertEqual((code, rep["differences"]), (0, []))
        self.assertEqual(rep["state"]["activity"]["VestingVault.Released"], 1)
        sw = (601, "VestingVault", "SurplusSwept", {"token": EURC_TOKEN, "to": SAFE, "amount": 1, "lockedTotal": 0})
        code, rep, _, _ = run(events=all_events() + [sw])
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "adminActions")]))

    def test_a_lock_vault_input_is_refused(self):
        import tempfile
        with open(CONFIG) as f:
            c = json.load(f)
        c["addresses"]["lockVault"] = a("c1")
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(c, f)
        try:
            with self.assertRaises(eventscan.InputError):
                eventscan.load_inputs(f.name, PREDICTED)
        finally:
            os.remove(f.name)

    def test_canary_dev_lock_is_read_from_the_canary_script(self):
        self.assertEqual(eventscan.canary_dev_lock(), {"quote": "EURC", "lockBps": 5000, "firstUnlockAfter": 86400,
                                                      "interval": 86400, "count": 7})

    def test_launch_math_delegates_launched_to_the_portal(self):
        """V0: `Launched` is logged by ArgusV6LaunchMath (assembly log4, `IArgusV6Portal.Launched.selector`) inside the
        Portal's DELEGATECALL, so it is the Portal's event; the library's own address emits nothing."""
        self.assertEqual(TABLE["LaunchMath"], {})
        self.assertEqual(TABLE["Portal"]["Launched"]["class"], eventscan.LAUNCH)
        from solevents import Sources, SolParseError
        srcs = Sources(eventscan.SRC)
        self.assertIn("Launched", srcs.contract_events("ArgusV6LaunchMath"))  # resolved through the qualified name
        self.assertNotIn("Launched", srcs.contract_events("ArgusV6Portal"))  # not without its delegate
        with self.assertRaises(SolParseError):
            srcs.contract_events("ArgusV6Portal", ["ArgusV6Token"])  # a delegate must be a library


STRANGER, JUNK = a("ba"), a("cc")  # audit round 2: any wallet, and a token it deployed itself


def stranger_lock(blk, tok, amount, lock_id=2, beneficiary=None):
    return (blk, "VestingVault", "Locked", {"id": lock_id, "token": tok, "beneficiary": beneficiary or STRANGER,
                                            "depositor": STRANGER, "amount": amount, "firstUnlock": 10 ** 9,
                                            "interval": 0, "count": 1})


def run_multi(chains, events=None, stage="final", frm=1, to=1000, chunk=1000):
    """eventscan.run against several official endpoints, each served by its own FakeChain (url -> chain)."""
    logs = to_logs(events if events is not None else all_events(stage))
    for c in chains.values():
        c.logs = logs if c.logs is None else c.logs
    lines = []
    report = os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-eventscan-test-report.json")
    argv = ["--from-block", str(frm), "--to-block", str(to), "--stage", stage, "--config", CONFIG, "--predicted",
            PREDICTED, "--chunk", str(chunk), "--report", report]
    argv += rpc_argv(*chains)
    code = eventscan.run(eventscan.parse_args(argv), transport=lambda u, b, t: chains[u](u, b, t),
                         sleep=lambda s: None, log=lines.append)
    with open(report) as f:
        return code, json.load(f), lines


# AF-107 (M, 2026-10-16): dRPC is retired, so the cross-check's second endpoint is the paid node (ARC_RPC_URL_2 on a
# host pinned in rpc.paidNodeHosts): a stand-in host, pinned for this module.
OFFICIAL_1, OFFICIAL_2 = "https://rpc.mainnet.arc.io", "https://paid.example/v2/KEY2"
_PINNED = {}


def setUpModule():
    _PINNED["hosts"] = eventscan.deploy_rpc.paid_hosts
    eventscan.deploy_rpc.paid_hosts = lambda path=None: {"paid.example"}


def tearDownModule():
    eventscan.deploy_rpc.paid_hosts = _PINNED["hosts"]


class TestR2ThirdPartyLocks(unittest.TestCase):
    """Audit round 2 R2-T-1: the vault is permissionless, so only a Portal-deposited Locked is compared; any other is
    third-party activity, reported and never a difference, at --stage configured and final."""

    def test_R2_T_1_stranger_lock_of_an_unrelated_token_is_activity(self):
        for stage in ("final", "configured"):
            code, rep, lines, _ = run(events=all_events(stage) + [stranger_lock(650, JUNK, 1)], stage=stage)
            self.assertEqual((code, rep["differences"]), (0, []), (stage, lines))
            self.assertEqual([(x["token"], x["depositor"], x["amount"]) for x in rep["thirdPartyLocks"]],
                             [(JUNK, STRANGER, 1)])
            self.assertTrue(any(ln.startswith("third-party lock (activity, not compared): id 2 token " + JUNK)
                                for ln in lines), lines)
            self.assertIn("Portal9 eventscan CLEAN", lines)

    def test_R2_T_1_stranger_lock_of_the_canary_token_for_the_safe_is_activity(self):
        for stage in ("final", "configured"):
            ev = stranger_lock(650, EURC_TOKEN, 1, beneficiary=SAFE)  # 1 raw unit of the EURC canary, for the Safe
            code, rep, lines, _ = run(events=all_events(stage) + [ev], stage=stage)
            self.assertEqual((code, rep["differences"]), (0, []), (stage, lines))
            self.assertEqual(len(rep["thirdPartyLocks"]), 1)
            self.assertEqual(rep["thirdPartyLocks"][0]["beneficiary"], SAFE)

    def test_R2_T_1_a_portal_lock_that_differs_still_fails(self):
        changed = [e for e in all_events() if e[2] not in ("Locked", "OpeningBuy")] + \
            dev_lock_events(401, EURC_TOKEN, amount=DEV_OUT // 2 - 1)
        code, rep, _, _ = run(events=changed)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]))
        self.assertEqual(rep["thirdPartyLocks"], [])
        code, rep, _, _ = run(events=all_events() + dev_lock_events(650, JUNK, lock_id=2)[:1])  # the Portal, junk
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "devLocks")]))
        self.assertIn("Portal-deposited lock other than", rep["differences"][0]["note"])
        code, rep, _, _ = run(events=all_events("configured") + dev_lock_events(650, JUNK)[:1], stage="configured")
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "devLocks")]))
        self.assertIn("no Portal-deposited lock", rep["differences"][0]["note"])

    def test_R2_T_1_the_audit_proof_shape_is_now_clean(self):
        """The finding's proof (a stranger's 1-wei lock of a self-deployed token), at final and configured."""
        junk = (650, "VestingVault", "Locked", {"id": 2, "token": JUNK, "beneficiary": STRANGER,
                                                "depositor": STRANGER, "amount": 1, "firstUnlock": 10 ** 9,
                                                "interval": 0, "count": 1})
        for stage, base in (("final", all_events()), ("configured", all_events("configured"))):
            code, rep, lines, _ = run(events=base + [junk], stage=stage)
            self.assertEqual((code, kinds(rep)), (0, []), (stage, lines[-1]))

    def test_R2_T_1_the_canary_lock_and_a_planted_one_in_the_same_block(self):
        """A stranger's lock of the canary token for the Safe, in the dev lock's own block, with the canary's
        schedule and amount: still third-party (depositor), the dev lock still matches."""
        ev = (401, "VestingVault", "Locked", {"id": 2, "token": EURC_TOKEN, "beneficiary": SAFE, "depositor": STRANGER,
                                              "amount": DEV_OUT // 2, "firstUnlock": DEV_AT + 86400,
                                              "interval": 86400, "count": 7})
        code, rep, lines, _ = run(events=all_events() + [ev])
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual([x["id"] for x in rep["thirdPartyLocks"]], [2])


class TestR2EndpointsAndSchedule(unittest.TestCase):
    """Audit round 2 R2-T-9: a lagging or short endpoint is refused; the canary lock's firstUnlock is checked."""

    def test_R2_T_9_first_unlock_is_checked(self):
        for delta in (1, -1, 86400):
            ev = dev_lock_events(401, EURC_TOKEN)
            ev[0][3]["firstUnlock"] += delta
            code, rep, _, _ = run(events=[e for e in all_events() if e[2] not in ("Locked", "OpeningBuy")] + ev)
            self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]), delta)
            d = rep["differences"][0]
            self.assertEqual(d["expected"]["firstUnlock"], DEV_AT + 86400)
            self.assertEqual(d["actual"]["firstUnlock"], DEV_AT + 86400 + delta)
        code, rep, _, chain = run()
        self.assertEqual(rep["state"]["devLocks"][0]["blockTimestamp"], DEV_AT)
        self.assertEqual([p for m, p in chain.calls if m == "eth_getBlockByNumber"], [[hex(401), False]])

    def test_R2_T_9_single_field_changes(self):
        base = [e for e in all_events() if e[2] not in ("Locked", "OpeningBuy")]
        for field, value in (("interval", 2 * 86400), ("count", 6)):
            ev = dev_lock_events(401, EURC_TOKEN)
            ev[0][3][field] = value
            code, rep, _, _ = run(events=base + ev)
            self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]), field)
            d = rep["differences"][0]
            self.assertEqual([k for k in d["expected"] if d["expected"][k] != d["actual"].get(k)], [field])
        ev = dev_lock_events(401, EURC_TOKEN)
        ev[1][3]["recipient"] = a("66")  # the opening buy's recipient alone
        code, rep, _, _ = run(events=base + ev)
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "devLocks")]))
        self.assertEqual(rep["differences"][0]["key"], "EURC.openingBuyRecipient")
        ev = dev_lock_events(401, EURC_TOKEN)
        ev[0][3]["depositor"] = STRANGER  # the depositor alone: no Portal dev lock, and a third-party lock
        code, rep, _, _ = run(events=base + ev)
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "devLocks")]))
        self.assertEqual(len(rep["thirdPartyLocks"]), 1)

    def test_R2_T_9_block_hash_must_match(self):
        chain = FakeChain(to_logs(all_events()))
        orig = chain.__call__

        class Forked(FakeChain):
            def __call__(self, url, body, timeout):
                st, raw = orig(url, body, timeout)
                if json.loads(body)["method"] == "eth_getBlockByNumber":
                    r = json.loads(raw)
                    r["result"]["hash"] = "0x" + "ee" * 32
                    raw = json.dumps(r).encode()
                return st, raw
        with self.assertRaises(scan.RpcError):
            run(chain=Forked(chain.logs))

    def test_R2_T_9_lagging_endpoint_refused(self):
        with self.assertRaises(scan.RpcError) as cm:
            run(chain=FakeChain(to_logs(all_events()), head=999), to=1000)
        self.assertIn("below --to-block 1000", str(cm.exception))
        lagging = FakeChain(None, head=999)
        code, rep, lines = run_multi({OFFICIAL_1: lagging, OFFICIAL_2: FakeChain(None)})
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual(rep["endpoints"], ["paid.example"])
        self.assertTrue(any("DROPPED, its head 999 is below --to-block 1000" in ln for ln in lines), lines)
        self.assertEqual([m for m, _ in lagging.calls if m == "eth_getLogs"], [])

    def test_R2_T_9_short_answer_refused_against_the_second_endpoint(self):
        logs = to_logs(all_events())
        locked = [lg for lg in logs if lg["address"] == C["VestingVault"]]
        short = FakeChain(None, drop=lambda frm, to, n: locked)  # a capped answer: the dev lock is missing
        code, rep, lines = run_multi({OFFICIAL_1: short, OFFICIAL_2: FakeChain(None)})
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual(rep["logs"]["total"], len(all_events()))
        self.assertEqual(rep["endpoints"], ["paid.example"])
        self.assertEqual(rep["rpc"]["crossChecked"], 1)
        self.assertTrue(any("DROPPED, it answered 1..1000 with" in ln for ln in lines), lines)
        # neither answer contains the other: an error (exit 2), never a guess
        other = [lg for lg in logs if lg["address"] == C["Zap"]]
        with self.assertRaises(scan.RpcError):
            run_multi({OFFICIAL_1: FakeChain(None, drop=lambda f, t, n: locked),
                       OFFICIAL_2: FakeChain(None, drop=lambda f, t, n: other)})

    def test_R2_T_9_an_endpoint_that_serves_no_logs_is_reported_not_trusted(self):
        class NoLogs(FakeChain):
            def __call__(self, url, body, timeout):
                if json.loads(body)["method"] == "eth_getLogs":
                    return 200, json.dumps({"jsonrpc": "2.0", "id": 1, "error": {
                        "code": 35, "message": "ranges over 10000 blocks are not supported on free plan"}}).encode()
                return super().__call__(url, body, timeout)
        code, rep, lines = run_multi({OFFICIAL_1: FakeChain(None), OFFICIAL_2: NoLogs(None)}, frm=1, to=1001,
                                     chunk=500)
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual(sum(1 for ln in lines if "not cross-checked by it" in ln), 1)  # asked once, then skipped

    def test_R2_T_9_one_endpoint_rereads_an_empty_chunk(self):
        evs = all_events()
        code, rep, lines, chain = run(events=evs, frm=1, to=3000, chunk=1000)  # 1001..3000 have no log
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual(rep["rpc"]["emptyRereads"], 2)
        ranges = [(int(p[0]["fromBlock"], 16), int(p[0]["toBlock"], 16)) for m, p in chain.calls
                  if m == "eth_getLogs"]
        self.assertEqual(ranges, [(1, 1000), (1001, 2000), (1001, 2000), (2001, 3000), (2001, 3000)])
        # an empty first answer that the re-read contradicts is an error
        chain = FakeChain(to_logs(evs), drop=lambda frm, to, n: to_logs(evs) if n == 1 else [])
        with self.assertRaises(scan.RpcError) as cm:
            run(chain=chain)
        self.assertIn("answered 1..1000 with no log, then with", str(cm.exception))

    def test_R2_T_9_a_head_that_falls_back_on_the_reread_is_refused(self):
        """One URL, a load-balanced pool behind it: the node that answers the re-read of an empty chunk is behind."""
        class Rotating(FakeChain):
            def __call__(self, url, body, timeout):
                if json.loads(body)["method"] == "eth_blockNumber":
                    self.heads = getattr(self, "heads", 0) + 1
                    self.head = 10_000 if self.heads <= 2 else 1_500
                return super().__call__(url, body, timeout)
        with self.assertRaises(scan.RpcError) as cm:
            run(chain=Rotating(to_logs(all_events())), frm=1, to=3000)
        self.assertIn("head 1500 is below 2000 on the re-read", str(cm.exception))

    def test_R2_T_10_a_non_list_answer_is_an_rpc_failure(self):
        class Null(FakeChain):
            def __call__(self, url, body, timeout):
                if json.loads(body)["method"] == "eth_getLogs":
                    return 200, b'{"jsonrpc": "2.0", "id": 1, "result": null}'
                return super().__call__(url, body, timeout)
        with self.assertRaises(scan.RpcError):
            run(chain=Null([]))


class TestTableAndCodec(unittest.TestCase):
    def test_dry_run_table(self):
        import io
        buf = io.StringIO()
        eventscan.print_table(TABLE, buf)
        rows = [r for r in buf.getvalue().splitlines() if r.startswith("| ") and not r.startswith("| Contract")]
        self.assertEqual(len(rows), sum(len(v) for v in TABLE.values()))
        import contextlib
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(eventscan.main(["--dry-run"]), 0)
        self.assertEqual(out.getvalue(), buf.getvalue())

    def test_topics_match_cast(self):
        """Values from `cast sig-event` (foundry 1.7.1), 2026-10-05."""
        self.assertEqual(TABLE["QuoteRegistry"]["PricePoolsSet"]["topic0"],
                         "0x6c093067471a1699bb58c6414fe20817489bd3331707e4ac93796bfbab79fe01")
        # Lane removal (2026-10-10): `uint16[4] alloc`; AF-121 (v2.32, 2026-10-19): `address launcher` appended;
        # `cast sig-event` (foundry 1.7.1), 2026-10-19. Before AF-121: 0xbeab4017...dc24a4c.
        self.assertEqual(TABLE["Portal"]["Launched"]["topic0"],
                         "0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73")

    def test_every_event_classified_and_registry_events_named(self):
        for role, evs in TABLE.items():
            for name, ev in evs.items():
                if ev["class"] != eventscan.ACTIVITY and ev["class"] != eventscan.ADMIN:
                    self.assertIn(name, eventscan.REGISTRY_OF, f"{role}.{name}")

    def test_decode_matches_cast_vectors(self):
        """`cast abi-encode` output (fixtures/*_cast.hex) decodes to the values cast was given."""
        def load(n):
            with open(os.path.join(FIX, n)) as f:
                return bytes.fromhex(f.read().strip()[2:])
        pp = TABLE["QuoteRegistry"]["PricePoolsSet"]
        trees = [p["tree"] for p in pp["params"] if not p["indexed"]]
        got = abi.decode(trees, load("pricepools_cast.hex"))
        self.assertEqual(got[0], [])
        self.assertEqual(got[3][1], {"reader": a("11"), "currentPriceOnly": True, "kind": V3, "pool": a("22"),
                                     "poolId": Z32, "quoteIsToken0": True, "usdDecimals": 6, "twapWindow": 0,
                                     "minLiquidity": 12345})
        self.assertEqual((got[4], got[5]), (25, "0x" + "ab" * 32))
        bc = TABLE["BasketFactory"]["BasketCreated"]
        trees = [p["tree"] for p in bc["params"] if not p["indexed"]]
        got = abi.decode(trees, load("basketcreated_cast.hex"))
        self.assertEqual(got, [[USDC, "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1"], [500000, 444217],
                               "0x" + "cd" * 32, "USDC/EURC 50/50", "bUSDC-EURC"])
        got = abi.decode([("elem", "int24"), ("elem", "int24"), ("elem", "int256")], load("ints_cast.hex"))
        self.assertEqual(got, [-887220, 600, -5])
        bc_vals = [[USDC, "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1"], [500000, 444217], "0x" + "cd" * 32,
                   "USDC/EURC 50/50", "bUSDC-EURC"]
        self.assertEqual(abi.encode([p["tree"] for p in bc["params"] if not p["indexed"]], bc_vals),
                         load("basketcreated_cast.hex"))


class TestRealConfig(unittest.TestCase):
    def test_mainnet_config_expected_set_matches_bundle1(self):
        """The committed mainnet config (addresses filled from the anvil config) implies exactly bundle 1's entries:
        5 quotes (Tooling D1 I2 minus WETH, run A12, and GBPA, run A17), 4 setPricePools (5 pools: cirBTC's two, one
        each for EURC (its v3 pool alone since run A17), ARGUS, XAUM), 3 venues and readers, 3 DEX factories, 2 Zap pools, 2 baskets;
        WETH and GBPA are the quotes the config knows and does not admit."""
        dep = os.path.join(REPO, "docs", "portal9", "deploy")
        with open(os.path.join(dep, "portal9-deploy-config.json")) as f:
            cfg = json.load(f)
        with open(os.path.join(dep, "portal9-deploy-config.anvil.json")) as f:
            cfg["addresses"] = json.load(f)["addresses"]
        # The synthetic predicted fixture, not portal9-predicted-addresses.anvil.json: every assertion here is about the
        # config's entries, none about an address, and the anvil file predates V5 (no VestingVault in its line; it is
        # regenerated with the rehearsal, design F.3).
        contracts = {r: v.lower() for r, v in C.items()}
        exp = eventscan.expected_state(cfg, contracts, "final")
        self.assertEqual(sorted(q["name"] for q in exp["quotes"].values()), ["ARGUS", "EURC", "USDC", "XAUM", "cirBTC"])
        self.assertEqual(len(exp["pricePools"]), 4)
        self.assertEqual(sum(len(p["pools"]) for p in exp["pricePools"].values()), 5)  # PRICE-1: no v4; A17: EURC 1
        eurc = next(p for a, p in exp["pricePools"].items() if a == "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1")
        self.assertEqual((len(eurc["pools"]), eurc["maxDeviationBps"]), (1, 0))  # run A17: the v3 pool alone
        self.assertEqual((len(exp["priceVenues"]), len(exp["priceReaders"])), (3, 3))
        self.assertEqual(len(exp["dexFactories"]), 3)
        self.assertEqual(len(exp["zapPools"]), 2)
        self.assertEqual([b["symbol"] for b in exp["baskets"]], ["bUSDC-EURC", "bUSDC-ARGUS"])
        self.assertEqual(exp["notAdmittedInConfig"], {"0x128cc466b61f542da60c70e3aa11c10e19b84edb": "WETH",
                                                      "0xbbe6aab0ed76e90aea0d1cd978ec231c8adcdf8b": "GBPA"})
        self.assertEqual(exp["canaryExcluded"], [])

    def test_source_defaults(self):
        d = eventscan.source_defaults()
        self.assertEqual(d["desk"], {"holdBps": 1000, "burnBps": 500, "lapse": 1209600, "minAge": 0,
                                     "inactivityWindow": 259200, "fee": 250000000})
        self.assertEqual(d["priceReadGasCap"], 150000)
        self.assertIs(d["launchesPaused"], True)  # Delta D1 (I9): paused at construction
        self.assertEqual(d["launchFee"], 0)


if __name__ == "__main__":
    unittest.main()


class TestCanaryManifest(unittest.TestCase):
    """Run A12 (M, 2026-10-25): the canary manifest's skipped / dropped canaries have no launch at --stage final; the
    quotes stay admitted. Without the manifest the same scan is MISSING a launch."""

    def manifest(self, skipped=(), dropped=()):
        d = tempfile.mkdtemp(prefix="p9-a12-manifest-")
        p = os.path.join(d, "portal9-canary-manifest.json")
        with open(p, "w") as f:
            json.dump({"skipped": [{"name": n} for n in skipped], "dropped": [{"name": n} for n in dropped]}, f)
        return p

    def scan(self, events, manifest=None):
        logs = to_logs(events)
        chain = FakeChain(logs)
        lines = []
        report = os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-eventscan-test-manifest.json")
        argv = ["--from-block", "1", "--to-block", "1000", "--stage", "final", "--config", CONFIG, "--predicted",
                PREDICTED, *rpc_argv("https://rpc.mainnet.arc.io"), "--chunk", "1000", "--report", report]
        if manifest:
            argv += ["--canary-manifest", manifest]
        code = eventscan.run(eventscan.parse_args(argv), transport=chain, sleep=lambda s: None, log=lines.append)
        with open(report) as f:
            return code, json.load(f), lines

    def test_a_skipped_canary_has_no_launch_and_the_scan_is_clean(self):
        evs = [e for e in all_events() if not (e[2] in ("Launched", "SeedBurned") and e[3].get("token") == "0x" + "72" * 20)]
        code, rep, _ = self.scan(evs)  # ARGUS's canary (token 0x72..) missing, no manifest
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "launches")]))
        code, rep, lines = self.scan(evs, self.manifest(skipped=("ARGUS",)))
        self.assertEqual((code, rep["differences"]), (0, []), "\n".join(lines))
        code, rep, _ = self.scan(evs, self.manifest(dropped=("ARGUS",)))
        self.assertEqual((code, rep["differences"]), (0, []))
        # the manifest excludes the launch only: an ARGUS canary that still exists is an EXTRA
        code, rep, _ = self.scan(all_events(), self.manifest(skipped=("ARGUS",)))
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "launches")]))

    def test_helpers(self):
        self.assertEqual(eventscan.canary_manifest_excluded(None), ())
        self.assertEqual(eventscan.canary_manifest_excluded(self.manifest(("b", "a"), ("a",))), ("a", "b"))
        self.assertEqual(os.path.basename(eventscan.manifest_beside("/x/portal9-deploy-config.anvil.json")),
                         "portal9-canary-manifest.anvil.json")
        self.assertIsNone(eventscan.manifest_beside(CONFIG))
        p = self.manifest()
        with open(p, "w") as f:
            json.dump({"skipped": 1}, f)
        with self.assertRaises(eventscan.InputError):
            eventscan.canary_manifest_excluded(p)


# ---- run A21 (T6, Andrew's round 7): the post-unpause stage
F7 = "0x7f83235643181e440433400a027618cd50879751"
AERO_LITE = k32("AERO_LITE_TWAP")


def post_manifest(**kw):
    m = {"skipped": [], "dropped": [], "dexFactory": {"step": "12.11a", "factory": F7, "kind": 2},
         "priceVenue": {"step": "12.11b", "factory": F7, "venueKind": "AERO_LITE_TWAP"}}
    m.update(kw)
    p = os.path.join(tempfile.mkdtemp(), "portal9-canary-manifest.json")
    with open(p, "w") as f:
        json.dump(m, f)
    return p


def post_events(after="12.11b"):
    evs = all_events() + [(500, "LineControl", "LaunchesPausedSet", {"oldPaused": True, "newPaused": False, "by": SAFE})]
    if after in ("12.11a", "12.11b"):
        evs.append((501, "LineControl", "DexFactoryAdded", {"factory": F7, "kind": 2}))
    if after == "12.11b":
        evs.append((502, "QuoteRegistry", "PriceVenueSet", {"factory": F7, "oldApproved": False, "oldKind": Z32,
                                                            "newApproved": True, "newKind": AERO_LITE}))
    return evs


def run_post(events, after, manifest=None):
    logs = to_logs(events)
    lines = []
    report = os.path.join(os.environ.get("TMPDIR", "/tmp"), "portal9-eventscan-test-post.json")
    args = eventscan.parse_args(["--from-block", "1", "--to-block", "1000", "--stage", "post-unpause", "--after", after,
                                 "--config", CONFIG, "--predicted", PREDICTED, "--canary-manifest",
                                 manifest or post_manifest(), *rpc_argv("https://rpc.mainnet.arc.io"), "--report",
                                 report])
    code = eventscan.run(args, transport=FakeChain(logs), sleep=lambda s: None, log=lines.append)
    with open(report) as f:
        return code, json.load(f), lines


class TestT6PostUnpause(unittest.TestCase):
    """Run A21 (T6): --stage final fails once 12.11 unpaused and reports 12.11a's factory as EXTRA (AF-333); the
    post-unpause stage expects the unpause, then exactly one DexFactoryAdded(0x7F83…, 2) after 12.11a and exactly one
    PriceVenueSet(0x7F83…, false, 0, true, AERO_LITE_TWAP) after 12.11b (from the canary manifest); launches by anyone
    but the Safe (with their dev locks) and trades are listed, never differences."""

    def test_T6_final_fails_after_the_unpause_and_12_11a(self):
        code, rep, _, _ = run(events=post_events("12.11a"))
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "pause"), ("EXTRA", "dexFactories")]))

    def test_T6_clean_after_each_step(self):
        for after in ("12.11", "12.11a", "12.11b"):
            code, rep, lines = run_post(post_events(after), after)
            self.assertEqual((code, rep["differences"]), (0, []), (after, lines))
            self.assertEqual(rep["inputs"]["after"], after)
            self.assertFalse(rep["expected"]["launchesPaused"])
        self.assertEqual(rep["expected"]["dexFactories"][F7], 2)
        self.assertEqual(rep["expected"]["priceVenues"][F7], AERO_LITE)

    def test_T6_a_step_missing_or_not_yet_expected(self):
        code, rep, _ = run_post(post_events("12.11a"), "12.11b")  # 12.11b expected, not executed
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "priceVenues"), ("MISSING", "priceVenues")]))
        code, rep, _ = run_post(post_events("12.11"), "12.11a")
        self.assertEqual((code, kinds(rep)), (1, [("MISSING", "dexFactories"), ("MISSING", "dexFactories")]))
        code, rep, _ = run_post(post_events("12.11b"), "12.11a")  # an approval not yet expected
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "priceVenues")]))
        code, rep, _ = run_post(all_events(), "12.11")  # still paused
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "pause")]))

    def test_T6_exactly_one_event_of_the_right_shape(self):
        evs = post_events("12.11b")
        evs[-2] = (501, "LineControl", "DexFactoryAdded", {"factory": F7, "kind": 1})
        code, rep, _ = run_post(evs, "12.11b")
        self.assertIn(("CHANGED", "dexFactories"), kinds(rep))
        self.assertTrue(any(x["key"] == f"{F7}.12.11a" for x in rep["differences"]))
        evs = post_events("12.11b") + [
            (503, "QuoteRegistry", "PriceVenueSet", {"factory": F7, "oldApproved": True, "oldKind": AERO_LITE,
                                                    "newApproved": False, "newKind": AERO_LITE}),
            (504, "QuoteRegistry", "PriceVenueSet", {"factory": F7, "oldApproved": False, "oldKind": AERO_LITE,
                                                    "newApproved": True, "newKind": AERO_LITE})]
        code, rep, _ = run_post(evs, "12.11b")  # withdrawn and approved again: the end state matches, the events do not
        self.assertEqual((code, kinds(rep)), (1, [("CHANGED", "priceVenues")]))
        evs = post_events("12.11b")
        evs.append((505, "LineControl", "DexFactoryKindCorrected", {"factory": F7, "oldKind": 2, "newKind": 2}))
        code, rep, _ = run_post(evs, "12.11b")
        self.assertIn(("CHANGED", "dexFactories"), kinds(rep))

    def test_T6_third_party_launches_locks_and_trades_are_listed(self):
        stranger = a("66")
        tok = a("81")  # not a canary token (those are 0x70…, 0x71…, 0x72…, 0x73…)
        launched = dict(canary_events()[2][3], token=tok, creator=stranger, launcher=stranger, quote=EURC)
        evs = post_events("12.11b") + [(600, "Portal", "Launched", launched)] + [
            (600, "VestingVault", "Locked", dict(dev_lock_events(600, tok)[0][3], beneficiary=stranger)),
            (601, "Zap", "ZapBuy", {k: 0 for k in []} or TABLE_ARGS("Zap", "ZapBuy"))]
        impersonated = dict(launched, token=a("82"), creator=SAFE, launcher=stranger)  # AF-121's shape, after unpause
        evs.append((602, "Portal", "Launched", impersonated))
        code, rep, lines = run_post(evs, "12.11b")
        self.assertEqual((code, rep["differences"]), (0, []), lines)
        self.assertEqual(sorted(x["token"] for x in rep["thirdPartyLaunches"]), sorted([tok, a("82")]))
        self.assertEqual([x["token"] for x in rep["thirdPartyLocks"]], [tok])
        self.assertTrue(any(ln.startswith("third-party launch (activity, not compared)") for ln in lines))
        # the Safe launching again after the unpause is still a difference
        again = dict(canary_events()[2][3], token=a("83"))
        code, rep, _ = run_post(post_events("12.11b") + [(603, "Portal", "Launched", again)], "12.11b")
        self.assertEqual((code, kinds(rep)), (1, [("EXTRA", "launches")]))

    def test_T6_arguments_and_the_manifest(self):
        base = ["--from-block", "1", "--to-block", "10", "--config", CONFIG]
        with self.assertRaises(SystemExit):
            eventscan.parse_args(base + ["--stage", "post-unpause"])
        with self.assertRaises(SystemExit):
            eventscan.parse_args(base + ["--stage", "final", "--after", "12.11a"])
        with self.assertRaisesRegex(eventscan.InputError, "no dexFactory / priceVenue"):
            eventscan.post_unpause_plan(post_manifest(dexFactory=None), "12.11a")
        with self.assertRaisesRegex(eventscan.InputError, "none beside the config"):
            eventscan.post_unpause_plan(None, "12.11a")
        self.assertEqual(eventscan.post_unpause_plan(post_manifest(), "12.11"),
                         {"after": "12.11", "dexFactory": None, "priceVenue": None})


def TABLE_ARGS(role, name):
    """Zero arguments for an event of the table (an ACTIVITY event: a trade)."""
    def zero(t):
        if t[0] == "elem":
            return {"address": ZERO, "bool": False}.get(t[1], 0 if not t[1].startswith("bytes") else
                                                        ("0x" if t[1] == "bytes" else "0x" + "00" * int(t[1][5:])))
        if t[0] == "array":
            return []
        return {k: zero(v) for k, v in t[1]}
    return {p["name"]: zero(p["tree"]) for p in TABLE[role][name]["params"]}
