#!/usr/bin/env python3
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from probe import *

LIVE = os.environ.get("ARC_RPC_URL", "https://rpc.arc-scan.org")
PINS = [18_050_000, 18_818_000, 18_985_000, 19_100_000, 19_120_000, 19_370_000]
ADDRS = [
    ("v3 REF_POOL",  "0x0AE60c489C8Fc238027A695897Ff209d1a402Eea"),
    ("v4 PoolMgr",   "0x8366a39CC670B4001A1121B8F6A443A643e40951"),
    ("EOA A",        "0x467F3ACD346A3Aa56F612820367023B94dC73d3f"),
]
print("live =", LIVE)
print(f"{'pin':>10}  {'address':<13} {'balanceOf (6dp)':>18} {'native (18dp)':>30}  bal==native/1e12")
for pin in PINS:
    for label, a in ADDRS:
        sb, b = balance_of(LIVE, a, hex(pin)); time.sleep(0.4)
        sn, n = native(LIVE, a, hex(pin)); time.sleep(0.4)
        rel = "YES" if (isinstance(b,int) and isinstance(n,int) and b == n//10**12) else "NO"
        print(f"{pin:>10}  {label:<13} {fmt(b) if sb=='OK' else sb+':'+str(b):>18} {fmt(n) if sn=='OK' else sn:>30}  {rel}")
