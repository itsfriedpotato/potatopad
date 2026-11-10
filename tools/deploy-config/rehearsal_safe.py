#!/usr/bin/env python3
"""Local Anvil only: canonical two-owner Safe creation and approved-hash execution.

No private keys. Owners are unlocked local impersonations; real Safe validation,
nonce updates and execution logs run. Never accepts a non-loopback endpoint.
"""
import argparse
import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

ZERO = "0x" + "00" * 20
OWNERS = ["0x00000000000000000000000000000000000a11ce", "0x00000000000000000000000000000000000b0b01"]
OPERATOR = "0x1818000000000000000000000000000000001818"


def calldata(signature, *args):
    return subprocess.check_output(["cast", "calldata", signature, *map(str, args)], text=True).strip()


class Local:
    def __init__(self, url):
        u = urlparse(url)
        if u.scheme != "http" or u.hostname != "127.0.0.1" or not u.port or u.username or u.password or u.query or u.fragment or u.path not in ("", "/"):
            raise ValueError("rehearsal requires explicit http://127.0.0.1:port")
        self.url = url
        self.guard()

    def rpc(self, method, params):
        data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        req = urllib.request.Request(self.url, data, {"Content-Type": "application/json",
                                                      "User-Agent": "portal9-rehearsal-safe/1"})  # round 10 (B7)
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                raise ValueError("local rehearsal RPC redirects are refused")
        with urllib.request.build_opener(NoRedirect).open(req, timeout=120) as response:
            result = json.load(response)
        if "error" in result:
            raise RuntimeError(f"{method}: {result['error']}")
        return result["result"]

    def guard(self):
        if not self.rpc("web3_clientVersion", []).lower().startswith("anvil/") or int(self.rpc("eth_chainId", []), 16) != 5042:
            raise ValueError("not a local Anvil rehearsal chain5042")

    def call(self, to, data):
        return self.rpc("eth_call", [{"to": to, "data": data}, "latest"])

    def send(self, sender, to, data, gas=None):
        self.guard()
        request = {"from": sender, "to": to, "data": data}
        if gas is not None:
            request["gas"] = hex(gas)
        tx = self.rpc("eth_sendTransaction", [request])
        # Run D3: a fork behind rpc_pacer.py reads the host once a second, and anvil forwards a pending transaction's
        # receipt query there too, so a rehearsal through it polls slower and waits longer. The defaults are as before.
        poll = float(os.environ.get("REHEARSAL_RECEIPT_POLL_S", ".1"))
        for _ in range(int(float(os.environ.get("REHEARSAL_RECEIPT_TIMEOUT_S", "12")) / poll)):
            receipt = self.rpc("eth_getTransactionReceipt", [tx])
            if receipt:
                if int(receipt["status"], 16) != 1:
                    raise RuntimeError("local rehearsal transaction reverted")
                return receipt
            time.sleep(poll)
        raise RuntimeError("local receipt timeout")


def create(node, config, salt, state):
    if state.exists():
        raise ValueError(f"rehearsal Safe state already exists ({state}); preserve it and use a fresh rehearsal "
                         "directory, or run tools/portal9-rehearsal --fresh (it moves the file aside; AF-17)")
    c = json.loads(config.read_text())
    checks = c["safeChecks"]
    version = "1.4.1"
    factory = checks["proxyFactories"][checks["proxyVersions"].index(version)]
    singleton = checks["singletons"][next(i for i, v in enumerate(checks["singletonVersions"]) if v == version and checks["singletonNames"][i] == "Safe")]
    setup = calldata("setup(address[],uint256,address,bytes,address,address,uint256,address)", "[" + ",".join(OWNERS) + "]", 2, ZERO, "0x", ZERO, ZERO, 0, ZERO)
    receipt = node.send(OPERATOR, factory, calldata("createProxyWithNonce(address,bytes,uint256)", singleton, setup, salt))
    logs = [log for log in receipt["logs"] if log["address"].lower() == factory.lower()]
    topic = subprocess.check_output(["cast", "sig-event", "ProxyCreation(address,address)"], text=True).strip()
    if len(logs) != 1 or len(logs[0]["topics"]) != 2 or logs[0]["topics"][0].lower() != topic.lower():
        raise RuntimeError("missing canonical ProxyCreation")
    safe = "0x" + logs[0]["topics"][1][-40:]
    c["addresses"]["safe"] = safe
    c["addresses"]["safeCreationTx"] = receipt["transactionHash"]
    config.write_text(json.dumps(c, indent=2) + "\n")
    state.write_text(json.dumps({"safe": safe, "nonce": 0}) + "\n")
    return {"safe": safe, "creationTx": receipt["transactionHash"], "gasUsed": int(receipt["gasUsed"], 16)}


def execute(node, safe, to, value, data, operation, state):
    expected = json.loads(state.read_text())
    nonce = int(node.call(safe, calldata("nonce()")), 16)
    if expected["safe"].lower() != safe.lower() or expected["nonce"] != nonce:
        raise ValueError("Safe differs from recorded rehearsal nonce/address")
    digest = node.call(safe, calldata("getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256)", to, value, data, operation, 0, 0, 0, ZERO, ZERO, nonce))
    # v=1 means approved hash. Both owners approve explicitly; signatures sorted
    # by owner address satisfy Safe's ordering and threshold checks.
    approvals = []
    for owner in OWNERS:
        approvals.append(node.send(owner, safe, calldata("approveHash(bytes32)", digest))["transactionHash"])
    signatures = "0x" + "".join(owner[2:].rjust(64, "0") + "0" * 64 + "01" for owner in sorted(OWNERS, key=lambda a: int(a, 16)))
    # Anvil's estimate for a multi-call launch has proved too low for cirBTC.
    # This is a local-only fork; give execution the fork block's 30m gas limit.
    receipt = node.send(OWNERS[0], safe, calldata("execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)", to, value, data, operation, 0, 0, 0, ZERO, ZERO, signatures), gas=30_000_000)
    success = subprocess.check_output(["cast", "sig-event", "ExecutionSuccess(bytes32,uint256)"], text=True).strip().lower()
    failures = subprocess.check_output(["cast", "sig-event", "ExecutionFailure(bytes32,uint256)"], text=True).strip().lower()
    safe_logs = [l for l in receipt["logs"] if l["address"].lower() == safe.lower()]
    if any(l["topics"][0].lower() == failures for l in safe_logs) or not any(l["topics"][0].lower() == success and len(l["topics"]) == 2 and l["topics"][1].lower() == digest.lower() for l in safe_logs):
        raise RuntimeError("Safe execution lacked matching success proof")
    if int(node.call(safe, calldata("nonce()")), 16) != nonce + 1:
        raise RuntimeError("Safe nonce did not advance exactly once")
    state.write_text(json.dumps({"safe": safe, "nonce": nonce + 1}) + "\n")
    return {"hash": receipt["transactionHash"], "gasUsed": int(receipt["gasUsed"], 16), "nonce": nonce + 1, "approvals": approvals}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rpc", required=True)
    parser.add_argument("--state", type=Path, required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    c = commands.add_parser("create"); c.add_argument("config", type=Path); c.add_argument("--salt", type=int, default=20261006)
    e = commands.add_parser("exec")
    e.add_argument("safe"); e.add_argument("to"); e.add_argument("value", type=int); e.add_argument("data"); e.add_argument("operation", type=int, choices=(0, 1))
    args = parser.parse_args(); node = Local(args.rpc)
    result = create(node, args.config, args.salt, args.state) if args.command == "create" else execute(node, args.safe, args.to, args.value, args.data, args.operation, args.state)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
