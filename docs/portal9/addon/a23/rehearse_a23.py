#!/usr/bin/env python3
"""Run A23's rehearsal drivers, LOCAL ANVIL ONLY (a loopback node is required; no key; nothing here reaches a real chain).
Not an audited path and not part of the deploy.

  addon-gates    --root R
      tools/portal9-broadcast addon-deploy's own command line: each refusal that needs no chain, recorded as refused.
  addon-deploy   --root R --rpc URL [--expect-refused TEXT]
      tools/portal9-broadcast's addon_main itself, simulate first, then the broadcast, on the fork. Three things differ from
      production and each is named in the output: the wallet flags are --unlocked (no key on a fork; signer_checks refuses a
      rehearsal config by design, DEPLOY-12), the config's approval (the forge gate's rehearsal branch applies), and the
      add-on's input files are the .anvil ones.
  launch         --root R --rpc URL --quote ADDR --name N --symbol S --creator ADDR
      Portal.launch from an EOA on any admitted quote, with terms from previewTerms and the hook salt mined. Prints JSON.
"""
import argparse
import json
import os
import subprocess
import sys
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

LAUNCH_SIG = ("launch((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[4],address,"
              "(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,"
              "(uint16,uint32,uint32,uint16),uint256,bytes32,uint256,uint256))(address)")
UINT_MAX = str((1 << 256) - 1)
ZERO = "0x" + "00" * 20
Z32 = "0x" + "00" * 32
ALLOC = [2000, 4000, 2000, 2000]
USDC = "0x3600000000000000000000000000000000000000"


def loopback(url):
    if not url.startswith("http://127.0.0.1:"):
        sys.exit("rehearse_a23: a loopback node only")
    return url


def load_broadcast(root):
    loader = SourceFileLoader("portal9_broadcast", os.path.join(root, "tools", "portal9-broadcast"))
    mod = module_from_spec(spec_from_loader("portal9_broadcast", loader))
    loader.exec_module(mod)
    return mod


def addon_gates(a):
    """The real command line, no chain. Each must be refused; the text is printed."""
    tool, deployer = os.path.join(a.root, "tools", "portal9-broadcast"), "0xDe91000000000000000000000000000000000DE9"
    anvil_cfg = os.path.join(a.root, "docs", "portal9", "deploy", "portal9-deploy-config.anvil.json")
    base = [tool, "addon-deploy", "--rpc-url", "http://127.0.0.1:9"]
    clean = {k: v for k, v in os.environ.items() if k not in ("PORTAL9_CONFIG", "PORTAL9_PREDICTED", "PORTAL9_CANARY_MANIFEST")}
    cases = [("a rehearsal config (DEPLOY-12)", base + ["--sender", deployer, "--account", "x", "--simulate"], dict(clean, PORTAL9_CONFIG=anvil_cfg)),
             ("raw key material in the environment (DEPLOY-13)", base + ["--sender", deployer, "--account", "x"], dict(clean, DEPLOYER_PRIVATE_KEY="1")),
             ("no wallet flag (DEPLOY-13)", base + ["--sender", deployer], clean),
             ("two wallet flags (DEPLOY-13)", base + ["--sender", deployer, "--ledger", "--trezor"], clean),
             ("a sender that is not addresses.deployer", base + ["--sender", "0x" + "11" * 20, "--ledger"], clean)]
    bad = 0
    for label, cmd, env in cases:
        p = subprocess.run(cmd, cwd=a.root, env=env, capture_output=True, text=True)
        msg = (p.stdout + p.stderr).strip().splitlines()
        print(f"{'refused' if p.returncode else 'NOT REFUSED'}\t{label}\t{msg[-1][:220] if msg else ''}", flush=True)
        bad += p.returncode == 0
    return 1 if bad else 0


def addon_deploy(a):
    url = loopback(a.rpc)
    os.environ["REHEARSAL_RPC"] = url
    os.environ.setdefault("PORTAL9_CONFIG", os.path.join(a.root, "docs/portal9/deploy/portal9-deploy-config.anvil.json"))
    pb = load_broadcast(a.root)
    pd = pb.pd
    with open(pd.CONFIG) as f:
        cfg = json.load(f)
    deployer = cfg["addresses"]["deployer"]
    addon = os.path.join(a.root, "docs/portal9/addon")
    anvil_env = lambda env: dict(env, ADDON_CONFIG=os.path.join(addon, "addon-config.anvil.json"),  # noqa: E731
                                 ADDON_PREDICTED=os.path.join(addon, "addon-predicted-addresses.anvil.json"),
                                 ADDON_LINE_PREDICTED=os.path.abspath(pd.PREDICTED), ADDON_LINE_CONFIG=os.path.abspath(pd.CONFIG))
    print("substituted, as a fork needs: signer_checks -> --unlocked; require_approved -> the forge gate's rehearsal branch; "
          "addon_env -> the .anvil files. Every other gate of addon_main runs as written.", flush=True)
    pb.signer_checks = lambda *_: ["--unlocked"]
    pb.require_approved = lambda *_: None
    pb.addon_env = anvil_env
    ns = argparse.Namespace(rpc_url=url, sender=deployer, ledger=False, trezor=False, account=None, simulate=True)
    try:
        rc = pb.addon_main(ns, cfg, dict(os.environ))
        print(f"addon_main --simulate: exit {rc}", flush=True)
        if rc == 0 and not a.simulate_only:
            ns.simulate = False
            rc = pb.addon_main(ns, cfg, dict(os.environ))
            print(f"addon_main broadcast: exit {rc}", flush=True)
    except pb.Refused as e:
        print(f"REFUSED: {e}", flush=True)
        if a.expect_refused and a.expect_refused in str(e):
            return 0
        return 1
    if a.expect_refused:
        print("NOT refused", flush=True)
        return 1
    return rc


def cast(*args, url):
    extra = ["--timeout", "1800"] if args[0] == "send" else []  # a cold launch reads for minutes through the paced fork
    p = subprocess.run(["cast", *args, *extra, "--rpc-url", url], capture_output=True, text=True)
    if p.returncode:
        sys.exit(f"cast {' '.join(args)}: {p.stderr[-1500:]}")
    return p.stdout.strip()


def mine_salt(factory, init_hash, keccak):
    head = b"\xff" + bytes.fromhex(factory[2:])
    h = bytes.fromhex(init_hash[2:])
    for i in range(1 << 24):
        d = keccak(head + i.to_bytes(32, "big") + h)
        if int.from_bytes(d[-2:], "big") & 0x3FFF == 0x28EC:
            return "0x" + format(i, "064x")
    sys.exit("no hook salt")


def launch(a):
    url = loopback(a.rpc)
    sys.path.insert(0, os.path.join(a.root, "tools", "deploy-config"))
    from rpc import keccak256
    with open(os.path.join(a.root, "docs/portal9/deploy/portal9-predicted-addresses.anvil.json")) as f:
        pred = json.load(f)
    portal, hook_factory = pred["portal"]["address"], pred["line"]["HookFactory"]
    quote, creator = a.quote, a.creator
    alloc = "[" + ",".join(map(str, ALLOC)) + "]"
    cast("rpc", "evm_mine", url=url)  # an idle anvil's next block jumps by the wall clock: read the time after it, or a deadline from the old head has passed
    head = cast("block", "latest", "--json", url=url)
    now = int(json.loads(head)["timestamp"], 16)
    out = cast("call", portal, "previewTerms(address,uint16,uint16,uint16[4])(bytes32,uint256,uint16,uint256,uint256)", quote, "100", "100", alloc, url=url).splitlines()
    terms, seed, fee, used = out[0].split()[0], int(out[1].split()[0]), int(out[3].split()[0]), int(out[4].split()[0])
    salt_seed = f"a23.{a.symbol}.{now}".encode().hex()
    parts = "0x" + keccak256(b"parts." + salt_seed.encode()).hex()
    tok = "0x" + keccak256(b"token." + salt_seed.encode()).hex()
    init_hash = cast("call", portal, "hookInitCodeHash(address,bytes32,address,uint16,uint16)(bytes32)", creator, parts, quote, "100", "100", url=url)
    hook_salt = mine_salt(hook_factory, init_hash, keccak256)
    cast("rpc", "anvil_setBalance", creator, hex(10 ** 22), url=url)  # native is USDC on Arc: covers gas, the fee, and a USDC seed
    if quote.lower() != USDC:
        cast("rpc", "anvil_dealERC20", creator, quote, hex(seed * 3), url=url)
        cast("send", quote, "approve(address,uint256)", portal, UINT_MAX, "--from", creator, "--unlocked", url=url)
    cast("send", USDC, "approve(address,uint256)", portal, UINT_MAX, "--from", creator, "--unlocked", url=url)
    args = (f'("{a.name}","{a.symbol}",{tok},{hook_salt},{parts},100,100,{alloc},{quote},(0,{creator},[],{Z32},0),[],0,{ZERO},0,(0,0,0,0),'
            f'{UINT_MAX},{terms},{now + 86400},{UINT_MAX})')
    r = json.loads(cast("send", portal, LAUNCH_SIG.rsplit("(address)", 1)[0], args, "--from", creator, "--unlocked", "--gas-limit", "16000000", "--json", url=url))
    if r["status"] != "0x1":
        sys.exit(f"the launch reverted: {r['transactionHash']}")
    n = int(cast("call", portal, "launchCount()(uint256)", url=url).split()[0])
    token = cast("call", portal, "tokenAt(uint256)(address)", str(n - 1), url=url)
    print(json.dumps({"token": token, "tx": r["transactionHash"], "gasUsed": int(r["gasUsed"], 16), "seed": str(seed), "launchFee": str(fee),
                      "priceUsedByTerms": str(used), "launchCount": n}), flush=True)
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("addon-gates")
    p.add_argument("--root", required=True)
    p = sub.add_parser("addon-deploy")
    p.add_argument("--root", required=True)
    p.add_argument("--rpc", required=True)
    p.add_argument("--expect-refused")
    p.add_argument("--simulate-only", action="store_true")
    p = sub.add_parser("launch")
    p.add_argument("--root", required=True)
    p.add_argument("--rpc", required=True)
    p.add_argument("--quote", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--symbol", required=True)
    p.add_argument("--creator", required=True)
    a = ap.parse_args()
    return {"addon-gates": addon_gates, "addon-deploy": addon_deploy, "launch": launch}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
