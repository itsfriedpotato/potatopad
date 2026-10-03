import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rpc

T0 = time.time()
START, END = 22250000, 23926200
PORTAL = "0xeed7559b8a6abf64427dc41cb5cc6400109c5d93"
EXEC = ["0x917e6e0dec873b8ee8a8f183a43c397ee3fe527d", "0xdebebded037435ae0bfcb010840558a410c4ad0d", "0x52bf02bd941d246356bfa9ec9dc7afa7d42f5088"]
T_BURN = "0xad94da08392f3fbbc687c319d3f5d6ffb4fa6bf86b12df0f0ff0b197aecec1b7"
T_LIQ = "0xe8c3082f5cfb98cf33196f73ca07b31d35adbb564cacdcc18f39cd55e086285d"
T_LOCK = "0xe26be51ce9eacc186fa8697e955120c5027b428f4c568bd31176327cee1ca087"
T_PRIN = "0xdbc1a21e0b07eee7c76ba8b65bddb46b0a0f30256917b75485be64cebf7e3974"
T_HOOK = ["0x3c0e4e50fe4f6df27e2e086b4c492f4ae3b80628ceb13ebb8cb556112be930ea",
          "0xa8c06493900fa309566b7b0bd22a319b22b0ab9b994af1f873d54f7cf09049d8",
          "0x8814d8f4c97a690057e2c84624feae7f39849be91a28e77744ab81c0bc910031"]

cid = rpc.call("eth_chainId", [])
print("chainId", cid, flush=True)
assert cid == "0x13b2", cid
head = int(rpc.call("eth_blockNumber", []), 16)
print("head", head, flush=True)
assert head >= END

which = sys.argv[1:] or ["portal", "topics"]
if "portal" in which:
    L = rpc.scan({"address": PORTAL}, START, END)
    print("portal logs", len(L), flush=True)
if "topics" in which:
    # one topic0-only filter (no address) covering executor, hook and locker events; filtered by address afterwards
    L = rpc.scan({"topics": [[T_BURN, T_LIQ, T_LOCK] + T_HOOK + [T_PRIN]]}, START, END)
    print("topic logs", len(L), flush=True)

rpc.STATS["wall"] += time.time() - T0
rpc.save_stats()
print("done", rpc.STATS, flush=True)
