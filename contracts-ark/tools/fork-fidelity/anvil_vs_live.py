#!/usr/bin/env python3
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from probe import *

LIVE = os.environ.get("ARC_RPC_URL", "https://rpc.arc-scan.org")
FORK = os.environ.get("FORK_RPC_URL", "http://127.0.0.1:8555")
PIN  = int(os.environ.get("PIN", "19481324"))
PIN_HEX = hex(PIN)

ADDRS = [
    ("EOA  sender A",   "0x467f3acd346a3aa56f612820367023b94dc73d3f"),
    ("EOA  sender B",   "0x2403099bbe0d2d340e1f461d63614568711bb537"),
    ("EOA  sender C",   "0xbd06241e272d05449a034abc0cfd558905c4ae3e"),
    ("EOA  sender D",   "0x9a007c9e89415900992cd69bb65a308976f0c9f7"),
    ("EOA  sender E",   "0x47c22ae232b8917c9db5cea36f0667ff69508f64"),
    ("EOA  sender F",   "0x8e3b02a3e335b0ef8f67cb1f0d7580a9efbafe77"),
    ("CTR  v3 REF_POOL","0x0AE60c489C8Fc238027A695897Ff209d1a402Eea"),
    ("CTR  v4 PoolMgr", "0x8366a39CC670B4001A1121B8F6A443A643e40951"),
    ("CTR  0xc1db5b45", "0xc1db5b459bbaf9aedb52e71937566856fee67c4a"),
    ("CTR  0x03a13352", "0x03a13352ef67977d1601ec1276e9bc27c0ee7b75"),
    ("CTL  0x...dEaD",  "0x000000000000000000000000000000000000dEaD"),
    ("CTL  never-used", "0x000000000000000000000000000000000000BEEF"),
]

print(f"live = {LIVE}")
print(f"fork = {FORK}")
print(f"pin  = {PIN} ({PIN_HEX})\n")

st, cid_l = rpc(LIVE, "eth_chainId", []); print("live chainId :", cid_l, int(cid_l,16) if st=="OK" else "")
st, cid_f = rpc(FORK, "eth_chainId", []); print("fork chainId :", cid_f, int(cid_f,16) if st=="OK" else "")
st, bn_f  = rpc(FORK, "eth_blockNumber", []); print("fork block   :", int(bn_f,16) if st=="OK" else bn_f)
print()

print("--- 0x3600 view-function parity, live@pin vs fork ---")
for name, sel in (("decimals()", SEL_DECIMALS), ("totalSupply()", SEL_TOTAL_SUPPLY)):
    sl, vl = call(LIVE, USDC, sel, PIN_HEX); time.sleep(0.4)
    sf, vf = call(FORK, USDC, sel, "latest")
    dl = int(vl,16) if sl=="OK" and vl not in (None,"0x") else f"{sl}:{vl}"
    df = int(vf,16) if sf=="OK" and vf not in (None,"0x") else f"{sf}:{vf}"
    print(f"  {name:<16} live={fmt(dl)}   fork={fmt(df)}")
print()

hdr = f"{'label':<17} {'balanceOf live@pin':>22} {'balanceOf fork':>22} {'native live@pin':>26} {'native fork':>26}  match"
print("--- balanceOf(addr) and eth_getBalance(addr) ---")
print(hdr); print("-"*len(hdr))
rows=[]
for label, a in ADDRS:
    sl, bl = balance_of(LIVE, a, PIN_HEX); time.sleep(0.35)
    sf, bf = balance_of(FORK, a, "latest")
    snl, nl = native(LIVE, a, PIN_HEX); time.sleep(0.35)
    snf, nf = native(FORK, a, "latest")
    bl = bl if sl=="OK" else f"{sl}:{str(bl)[:28]}"
    bf = bf if sf=="OK" else f"{sf}:{str(bf)[:28]}"
    m = "OK " if (isinstance(bl,int) and isinstance(bf,int) and bl==bf) else "*** DIFFERS"
    print(f"{label:<17} {fmt(bl):>22} {fmt(bf):>22} {fmt(nl):>26} {fmt(nf):>26}  {m}")
    rows.append((label,a,bl,bf,nl,nf))
print()

print("--- does balanceOf == floor(native/1e12)? (the ArgusUnits relation) ---")
for label,a,bl,bf,nl,nf in rows:
    okl = (isinstance(bl,int) and isinstance(nl,int) and bl == nl//10**12)
    okf = (isinstance(bf,int) and isinstance(nf,int) and bf == nf//10**12)
    print(f"  {label:<17} live={'YES' if okl else 'NO '}  fork={'YES' if okf else 'NO '}")
