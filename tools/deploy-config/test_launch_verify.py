"""Unit tests of launch_verify.py (runbook §5 item 4; offline; fixture in tools/deploy-config/fixtures/).

    python3 -m unittest discover -s tools/deploy-config -p 'test_*.py' -v

The fixture is the USDC canary launch of a local tools/portal9-rehearsal fork: every eth_call / eth_getLogs response
`collect` made, `cast abi-encode` of each part's constructor args (the reference encoder), and the plain build's
ArgusV6Locker with its deployed code. Every refusal is the real launch with exactly one response changed.
"""
import copy
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import launch_verify as lv  # noqa: E402
from rpc import selector  # noqa: E402

with open(os.path.join(HERE, "fixtures", "launch-verify-usdc-canary.json")) as _f:
    FX = json.load(_f)


def _four_lane(fx):
    """Lane removal (2026-10-10): the fixture was captured before it (five-lane `Launched`, 20 data words) and is
    PENDING REGENERATION with the next rehearsal (docs/portal9/LANE_REMOVAL.md). Until then its one recorded
    `Launched` log is re-shaped to today's ABI: topic0 of the `uint16[4]` signature, and the old LOCK share (alloc[4])
    folded into BURN (alloc[1]), the same rule the Solidity tests used. Every other recorded response is unchanged."""
    keys = [k for k in fx["rpc"] if '"eth_getLogs"' in k]
    assert len(keys) == 1, keys
    old = keys[0]
    logs = []
    for log in fx["rpc"].pop(old):
        w = lv.words(log["data"])
        assert len(w) == 20, "the recorded fixture is already four-lane: delete _four_lane"
        w[11] = lv.word(lv.as_uint(w[11]) + lv.as_uint(w[14]))
        del w[14]
        logs.append(dict(log, topics=[lv.LAUNCHED] + log["topics"][1:], data="0x" + b"".join(w).hex()))
    q = json.loads(old)
    q[1][0]["topics"][0] = lv.LAUNCHED
    fx["rpc"][json.dumps(q, sort_keys=True)] = logs
    return fx


def _with_launcher(fx):
    """AF-121 (v2.32, 2026-10-19): `Launched` appends `address launcher`. The fixture predates it (PENDING
    REGENERATION with the next rehearsal, like _four_lane); its launch is the Safe's own, so launcher = creator (topic
    2) is appended and topic0 moved to today's signature."""
    for k in [k for k in fx["rpc"] if '"eth_getLogs"' in k]:
        logs = []
        for log in fx["rpc"][k]:
            w = lv.words(log["data"])
            assert len(w) == 19, "the recorded fixture already has `launcher`: delete _with_launcher"
            logs.append(dict(log, topics=[lv.LAUNCHED] + log["topics"][1:],
                             data="0x" + b"".join(w).hex() + log["topics"][2][2:]))
        fx["rpc"][k] = logs
    return fx


FX = _with_launcher(_four_lane(FX))
STUB_CODE = "0x6080"  # collect only requires code to exist; the runtime proof is tested on the real Locker below


class FakeRpc:
    """Answers exactly the recorded calls; anything else is an error (so collect cannot read something unrecorded)."""

    def __init__(self, responses):
        self.responses = responses

    def call(self, method, params, cache=True):
        return self.responses[json.dumps([method, params], sort_keys=True)]

    def eth_call(self, to, data, block):
        return self.call("eth_call", [{"to": to, "data": data}, hex(block)])

    def code(self, addr, block):
        return STUB_CODE

    def logs(self, address, topics, frm, to):
        return self.call("eth_getLogs", [{"address": address, "topics": topics, "fromBlock": hex(frm),
                                          "toBlock": hex(to)}])


def run(responses=None):
    return lv.collect(FakeRpc(responses or FX["rpc"]), FX["portal"], FX["line"], FX["token"], FX["fromBlock"],
                      FX["block"])


def mutate(match, fn):
    """A copy of the recorded responses with every response whose key contains `match` replaced by fn(response)."""
    r = copy.deepcopy(FX["rpc"])
    keys = [k for k in r if match in k]
    assert keys, match
    for k in keys:
        r[k] = fn(r[k])
    return r


def call_key(sig):
    return f'"data": "{selector(sig)}'  # json.dumps(sort_keys) puts "data" before "to"; the selector is enough


def set_word(i, value):
    def f(data):
        w = lv.words(data)
        w[i] = lv.word(value)
        return "0x" + b"".join(w).hex()
    return f


def refusals(responses):
    try:
        run(responses)
    except lv.Refused as e:
        return e.failures
    raise AssertionError("not refused")


class Encoding(unittest.TestCase):
    def test_each_part_matches_cast_abi_encode(self):
        e = FX["expect"]
        got = {
            "Token": lv.encode_strings(e["Token"]["argsDecoded"]["name"], e["Token"]["argsDecoded"]["symbol"]),
            "Hook": lv.encode_hook_config(e["Hook"]["argsDecoded"]["c"]),
            "Escrow": lv.encode_static(*(e["Escrow"]["argsDecoded"][k] for k in ("portal", "poolManager"))),
            "Locker": lv.encode_static(*(e["Locker"]["argsDecoded"][k]
                                         for k in ("portal", "positionManager", "laneExecutor"))),
        }
        for n, b in got.items():
            self.assertEqual("0x" + b.hex(), FX["castAbiEncode"][n], n)

    def test_hook_config_is_eleven_inline_words(self):
        self.assertEqual(len(lv.encode_hook_config(FX["expect"]["Hook"]["argsDecoded"]["c"])), 11 * 32)

    def test_strings_edge_cases(self):
        self.assertEqual(lv.encode_strings("", "").hex(),
                         lv.word(64).hex() + lv.word(96).hex() + lv.word(0).hex() + lv.word(0).hex())
        b = lv.encode_strings("é" * 16, "X")  # 32 UTF-8 bytes: exactly one body word, no padding
        self.assertEqual(lv.as_uint(b[64:96]), 32)
        self.assertEqual(lv.as_uint(b[32:64]), 64 + 32 + 32)

    def test_word_refuses_bad_values(self):
        for bad in ("0x1234", -1, 1 << 256, "0x" + "zz" * 20):
            with self.assertRaises(ValueError):
                lv.word(bad)
        with self.assertRaises(ValueError):
            lv.encode_hook_config(dict(FX["expect"]["Hook"]["argsDecoded"]["c"], buyTaxBps=1 << 16))


class Collect(unittest.TestCase):
    def test_rebuilds_the_recorded_launch(self):
        info = run()
        for n, want in FX["expect"].items():
            p = info["parts"][n]
            for k in ("address", "args", "argsDecoded", "factoryInitCodeHash"):
                self.assertEqual(p[k], want[k], f"{n}.{k}")
        self.assertEqual(info["launch"]["token"], FX["token"].lower())
        self.assertEqual(info["launch"]["buyTaxBps"], FX["expect"]["Hook"]["argsDecoded"]["c"]["buyTaxBps"])

    def test_refuses_no_launched_log(self):
        f = refusals(mutate('"eth_getLogs"', lambda r: []))
        self.assertTrue(f[0].startswith("0 Launched logs"), f)

    def test_refuses_two_launched_logs(self):
        f = refusals(mutate('"eth_getLogs"', lambda r: r + r))
        self.assertTrue(f[0].startswith("2 Launched logs"), f)

    def test_refuses_record_disagreeing_with_event(self):
        f = refusals(mutate(call_key("launches(address)"), set_word(0, "0x" + "11" * 20)))
        self.assertTrue(any(m.startswith("Launched.hook ") for m in f), f)

    def test_refuses_part_not_registered(self):
        f = refusals(mutate(call_key("isLaunchPart(address)"), set_word(0, 0)))
        self.assertEqual(sum(m.startswith("Portal.isLaunchPart(") for m in f), 3, f)

    def test_refuses_hook_immutable_disagreeing(self):
        f = refusals(mutate(call_key("sellTaxBps()"), set_word(0, 999)))
        self.assertTrue(any(m.startswith("hook.sellTaxBps() = 999") for m in f), f)

    def test_refuses_lane_executor_mismatch_and_lists_every_failure(self):
        f = refusals(mutate(call_key("laneExecutor()"), set_word(0, "0x" + "22" * 20)))
        # PartsFactory, the hook and the locker each report it: one refusal, all three failures
        self.assertTrue(any(m.startswith("PartsFactory.laneExecutor()") for m in f), f)
        self.assertTrue(any(m.startswith("hook.laneExecutor()") for m in f), f)
        self.assertTrue(any(m.startswith("locker.laneExecutor()") for m in f), f)

    def test_refuses_foreign_factory(self):
        f = refusals(mutate(call_key("portal()"), set_word(0, "0x" + "33" * 20)))
        self.assertTrue(any(m.startswith("TokenFactory ") for m in f), f)

    def test_PH_L3_refuses_a_token_of_another_portal(self):
        # Pre-handoff mutation run (L3 survived): only the TOKEN's portal() answer changes, the factories' stay.
        r = copy.deepcopy(FX["rpc"])
        keys = [k for k in r if selector("portal()") in k and FX["token"].lower() in k.lower()]
        self.assertEqual(len(keys), 1, keys)
        r[keys[0]] = set_word(0, "0x" + "33" * 20)(r[keys[0]])
        f = refusals(r)
        self.assertTrue(any(m.startswith("token.portal()") for m in f), f)

    def test_unrecorded_read_is_an_error(self):
        with self.assertRaises(KeyError):
            lv.collect(FakeRpc(FX["rpc"]), FX["portal"], FX["line"], FX["token"], FX["fromBlock"] + 1, FX["block"])

    def test_decode_launched_four_lanes(self):
        """Lane removal: `Launched` carries four alloc words (creator, burn, dividends, liquidity); with AF-121's
        `launcher`, 20 data words."""
        self.assertIn("uint16[4]", lv.LAUNCHED_SIG)
        self.assertNotIn("uint16[5]", lv.LAUNCHED_SIG)
        log = next(v for k, v in FX["rpc"].items() if '"eth_getLogs"' in k)[0]
        ev = lv.decode_launched(log)
        self.assertEqual(len(ev["alloc"]), 4)
        self.assertEqual(sum(ev["alloc"]), 10_000)
        self.assertEqual(len(lv.words(log["data"])), 20)

    def test_decode_launched_launcher(self):
        """AF-121 (v2.32): topic0 is the `cast sig-event` value (foundry 1.7.1, 2026-10-19) of the signature ending in
        `address launcher`; the last data word decodes as `launcher`, separate from the indexed `creator`."""
        self.assertEqual(lv.LAUNCHED, "0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73")
        self.assertTrue(lv.LAUNCHED_SIG.endswith("uint256,uint256,address)"))
        log = json.loads(json.dumps(next(v for k, v in FX["rpc"].items() if '"eth_getLogs"' in k)[0]))
        ev = lv.decode_launched(log)
        self.assertEqual(ev["launcher"], ev["creator"])  # the canary: the Safe launched and is its creator
        other = "0x" + "5a" * 20
        ev = lv.decode_launched(dict(log, data=log["data"][:-40] + other[2:]))
        self.assertEqual(ev["launcher"], other)
        self.assertNotEqual(ev["launcher"], ev["creator"])

    def test_decode_launched_refuses_other_shapes(self):
        log = json.loads(json.dumps(next(v for k, v in FX["rpc"].items() if '"eth_getLogs"' in k)[0]))
        with self.assertRaises(ValueError):
            lv.decode_launched(dict(log, topics=["0x" + "00" * 32] + log["topics"][1:]))
        with self.assertRaises(ValueError):
            lv.decode_launched(dict(log, data=log["data"][:-64]))


class Proofs(unittest.TestCase):
    """The two proofs on the real Locker (plain build) and its deployed code at the canary launch."""

    L = FX["locker"]
    creation = bytes.fromhex(L["creation"][2:])
    runtime = bytes.fromhex(L["runtime"][2:])
    refs = L["immutableReferences"]

    def part(self, **kw):
        p = {"args": FX["expect"]["Locker"]["args"], "deployedCode": self.L["deployedCode"],
             "factoryInitCodeHash": FX["expect"]["Locker"]["factoryInitCodeHash"]}
        p.update(kw)
        return p

    def test_real_locker_passes_both(self):
        self.assertEqual(lv.check_part(self.part(), self.creation, self.runtime, self.refs),
                         {"initCodeHashEqual": True, "runtimeEqual": True})

    def test_deployed_code_differs_from_build_only_in_immutables(self):
        self.assertNotEqual(self.runtime.hex(), self.L["deployedCode"][2:])  # the immutables are filled in

    def test_wrong_args_fail_the_init_code_proof(self):
        args = FX["expect"]["Locker"]["args"]
        bad = args[:-2] + ("00" if args[-2:] != "00" else "01")
        self.assertFalse(lv.check_part(self.part(args=bad), self.creation, self.runtime, self.refs)["initCodeHashEqual"])

    def test_a_changed_code_byte_fails_the_runtime_proof(self):
        masked = {s["start"] + i for v in self.refs.values() for s in v for i in range(s["length"])}
        i = next(i for i in range(len(self.runtime)) if i not in masked)
        d = bytearray.fromhex(self.L["deployedCode"][2:])
        d[i] ^= 1
        r = lv.check_part(self.part(deployedCode="0x" + d.hex()), self.creation, self.runtime, self.refs)
        self.assertFalse(r["runtimeEqual"])

    def test_an_immutable_byte_is_masked(self):
        s = next(iter(self.refs.values()))[0]["start"]
        d = bytearray.fromhex(self.L["deployedCode"][2:])
        d[s + 31] ^= 1
        self.assertTrue(lv.check_part(self.part(deployedCode="0x" + d.hex()), self.creation, self.runtime,
                                      self.refs)["runtimeEqual"])

    def test_length_and_bad_refs(self):
        self.assertFalse(lv.runtime_matches(self.runtime, self.runtime + b"\x00", self.refs))
        with self.assertRaises(ValueError):
            lv.mask_immutables(b"\x00" * 10, {"1": [{"start": 8, "length": 32}]})


if __name__ == "__main__":
    unittest.main()
